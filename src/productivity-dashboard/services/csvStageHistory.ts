/**
 * csvStageHistory — a stage-history export read as the dataset's events
 * (owner 2026-10-25: CSV-only organizations).
 *
 * Without the date each application entered each stage, a CSV import has two
 * stage records per candidate (applied, current), and pace alerts, the
 * runway's screen yield, stage conversion and time in stage cannot be
 * measured. With the full stage history in a file, pace, the funnel and
 * stage dates match the API path; without it pace and the runway forecast
 * cannot be measured.
 *
 * Accepted shape, one row per stage an application entered:
 *   application id · stage · date entered   (optional: job id, date exited)
 * — Greenhouse's BI Connector `application_stages` table (application_id,
 * stage_name, entered_on, exited_on) and status-history reports from other
 * ATSs (iCIMS Recruiting Workflow History) export this shape.
 *
 * Each row becomes a STAGE_CHANGE into that stage, from the application's
 * previous one. Offers, hires, rejections and withdrawals come from the
 * applications file's own dated columns, so the import carries every
 * transition a metric reads; nothing is dated that the files did not date.
 */

import Papa from 'papaparse';
import type { Candidate, Event } from '../types/entities';
import { CandidateDisposition, CanonicalStage, EventType } from '../types/entities';
import { normalizeHeaderKey, parseISODate, stripImportNamespace } from './icimsCsvShared';
import type { ParseResult } from './csvParser';

const APPLICATION = ['application_id', 'app_id', 'candidate_id', 'person_id', 'person_system_id', 'opportunity_id', 'submittal_id'];
const JOB = ['job_id', 'req_id', 'requisition_id'];
const STAGE = ['stage_name', 'stage', 'to_stage', 'new_stage', 'status', 'new_status', 'to_status', 'workflow_status', 'step'];
const ENTERED = ['entered_on', 'entered_at', 'entered', 'stage_entered_date', 'date_entered', 'entered_date', 'history_updated_date', 'status_date', 'changed_at', 'date'];

function pick(headers: string[], names: string[]): string | null {
  for (const name of names) {
    const hit = headers.find(h => normalizeHeaderKey(h) === name);
    if (hit) return hit;
  }
  return null;
}

/** A stage-history file: an application, a stage and the date entered, and not an events file (no event type). */
export function isStageHistoryFile(rawHeaders: string[]): boolean {
  const keys = rawHeaders.map(normalizeHeaderKey);
  if (keys.includes('event_type') || keys.includes('activity_type')) return false;
  return !!pick(rawHeaders, APPLICATION) && !!pick(rawHeaders, STAGE) && !!pick(rawHeaders, ENTERED);
}

export function parseStageHistory(csv: string, candidates: Candidate[]): ParseResult<Event> {
  const parsed = Papa.parse<Record<string, string>>(csv, { header: true, skipEmptyLines: true });
  const headers = parsed.meta.fields || [];
  const appCol = pick(headers, APPLICATION)!;
  const jobCol = pick(headers, JOB);
  const stageCol = pick(headers, STAGE)!;
  const enteredCol = pick(headers, ENTERED)!;

  // The parser keys an application by its own id, or `<person>:<req>` for a
  // person on more than one req (applicationKeyer).
  const byKey = new Map<string, Candidate>();
  for (const c of candidates) byKey.set(stripImportNamespace(c.candidate_id), c);

  const visits = new Map<Candidate, Array<{ stage: string; at: Date }>>();
  let unmatched = 0;
  let undated = 0;
  for (const row of parsed.data) {
    const app = row[appCol]?.trim();
    const stage = row[stageCol]?.trim();
    if (!app || !stage) continue;
    const job = jobCol ? row[jobCol]?.trim() : '';
    const candidate = byKey.get(app) ?? (job ? byKey.get(`${app}:${job}`) : undefined);
    if (!candidate) { unmatched++; continue; }
    const at = parseISODate(row[enteredCol] ?? '');
    if (!at) { undated++; continue; }
    const list = visits.get(candidate) ?? [];
    list.push({ stage, at });
    visits.set(candidate, list);
  }

  const events: Event[] = [];
  for (const [candidate, list] of visits) {
    list.sort((a, b) => a.at.getTime() - b.at.getTime());
    list.forEach((visit, i) => {
      events.push({
        event_id: `stg_${candidate.candidate_id}_${i}_${visit.at.toISOString()}`,
        candidate_id: candidate.candidate_id,
        req_id: candidate.req_id,
        event_type: EventType.STAGE_CHANGE,
        from_stage: i > 0 ? list[i - 1].stage : null,
        to_stage: visit.stage,
        actor_user_id: 'system',
        event_at: visit.at,
        metadata_json: null,
      });
    });
  }
  events.push(...outcomeEvents(candidates));

  const warnings = [
    ...(unmatched ? [{ row: 0, field: 'stage_history', message: `${unmatched.toLocaleString()} stage rows name an application that is not in the applications file — left out`, value: '' }] : []),
    ...(undated ? [{ row: 0, field: 'stage_history', message: `${undated.toLocaleString()} stage rows have no date entered — left out`, value: '' }] : []),
  ];
  return { data: events, errors: [], warnings, rowCount: parsed.data.length, successCount: events.length };
}

/** Offer, hire and exit transitions, each from the applications file's own dated column. */
function outcomeEvents(candidates: Candidate[]): Event[] {
  const out: Event[] = [];
  const add = (c: Candidate, type: EventType, from: string | null, to: string, at: Date | null | undefined, tag: string) => {
    if (!at) return;
    out.push({ event_id: `out_${tag}_${c.candidate_id}`, candidate_id: c.candidate_id, req_id: c.req_id, event_type: type, from_stage: from, to_stage: to, actor_user_id: 'system', event_at: at, metadata_json: null });
  };
  for (const c of candidates) {
    add(c, EventType.OFFER_EXTENDED, null, CanonicalStage.OFFER, c.offer_extended_at, 'offer');
    add(c, EventType.OFFER_ACCEPTED, CanonicalStage.OFFER, CanonicalStage.OFFER, c.offer_accepted_at, 'accept');
    if (c.disposition === CandidateDisposition.Hired) add(c, EventType.STAGE_CHANGE, CanonicalStage.OFFER, CanonicalStage.HIRED, c.hired_at, 'hire');
    if (c.disposition === CandidateDisposition.Rejected) add(c, EventType.STAGE_CHANGE, null, CanonicalStage.REJECTED, c.rejected_at, 'reject');
    if (c.disposition === CandidateDisposition.Withdrawn) {
      if (c.offer_declined_at) add(c, EventType.OFFER_DECLINED, CanonicalStage.OFFER, CanonicalStage.WITHDREW, c.offer_declined_at, 'decline');
      else add(c, EventType.CANDIDATE_WITHDREW, null, CanonicalStage.WITHDREW, c.withdrawn_at, 'withdraw');
    }
  }
  return out;
}
