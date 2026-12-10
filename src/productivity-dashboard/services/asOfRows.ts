/**
 * The rows as they stood on a past day, built from today's rows, so a
 * prediction can be replayed as of that day and scored against what happened
 * next (owner decision 2026-10-22: every forecast shows how often it came
 * true). A replay at the load time reproduces nearly every live Open Req
 * projection and live forecast, and adding every later event changes no
 * replayed projection.
 *
 * An application keeps today's stage and status unless something changed after
 * the day: a stage move after it rolls the stage back to the last move on or
 * before it (or Applied); an outcome after it (accepted, rejected, withdrawn,
 * declined, transferred) makes it active again. A requisition is open if it
 * opened by the day and closed after it, and its openings are rebuilt from
 * their own opened and closed dates. `strict` also blanks every outcome date
 * after the day, for code that reads those dates without a cutoff of its own.
 * Nothing is invented: a date a row never had stays absent.
 */

import type { Candidate, Event, Requisition, User } from '../types/entities';
import { CandidateDisposition, EventType, RequisitionStatus } from '../types/entities';

const NOT_A_MOVE = new Set<string>([EventType.INTERVIEW_SCHEDULED, EventType.FEEDBACK_SUBMITTED]);
const TERMINAL_STAGE = new Set(['REJECTED', 'WITHDREW', 'WITHDRAWN', 'HIRED']);
const TERMINAL_EVENT = new Set<string>([EventType.REJECTION_SENT, EventType.CANDIDATE_WITHDREW, EventType.OFFER_DECLINED, EventType.OFFER_ACCEPTED]);
const OUTCOME_DATES = ['offer_accepted_at', 'offer_declined_at', 'rejected_at', 'withdrawn_at', 'transferred_at', 'hired_at', 'offer_extended_at', 'planned_start_at'] as const;

export interface Rows {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
}

const acceptedAt = (c: Candidate): Date | null => c.offer_accepted_at ?? c.hired_at ?? null;

/** Returns a function giving the rows as of any day; the indexes are built once. */
export function makeRowsAsOf(rows: Rows): (day: Date, options?: { strict?: boolean }) => Rows {
  const { requisitions, candidates, events, users } = rows;
  // An opening names the application that filled it by its ATS id: the trailing digits of ours.
  const byApplication = new Map<string, Candidate>();
  for (const c of candidates) { const m = String(c.candidate_id).match(/(\d+)$/); if (m) byApplication.set(m[1], c); }

  const requisitionAsOf = (r: Requisition, t: number): Requisition => {
    const raw = r.raw_data as { openings?: Array<Record<string, unknown>> } | null | undefined;
    const openings = Array.isArray(raw?.openings) ? raw!.openings
      .filter(o => !o.opened_at || new Date(String(o.opened_at)).getTime() <= t)
      .map(o => {
        if (o.closed_at && new Date(String(o.closed_at)).getTime() <= t) return o;
        const filledBy = o.application_id != null ? byApplication.get(String(o.application_id)) : undefined;
        const accepted = filledBy ? acceptedAt(filledBy) : null;
        return { ...o, status: 'open', closed_at: null, close_reason: null, application_id: accepted && accepted.getTime() <= t ? o.application_id : null };
      }) : raw?.openings;
    const open = !!r.opened_at && r.opened_at.getTime() <= t && (!r.closed_at || r.closed_at.getTime() > t);
    const wasOpenish = r.status === RequisitionStatus.Open || r.status === RequisitionStatus.OnHold;
    return {
      ...r,
      status: open ? RequisitionStatus.Open : wasOpenish ? RequisitionStatus.Closed : r.status,
      closed_at: open ? null : r.closed_at,
      raw_data: raw ? { ...raw, openings } : r.raw_data,
    };
  };

  return function rowsAsOf(day: Date, { strict = false } = {}): Rows {
    const t = day.getTime();
    const later = (d: Date | null | undefined) => !!d && d.getTime() > t;
    const before = new Map<string, Event[]>();
    const after = new Map<string, Event[]>();
    const kept: Event[] = [];
    for (const e of events) {
      if (!e.event_at) continue;
      const key = `${e.candidate_id}|${e.req_id}`;
      const bucket = e.event_at.getTime() > t ? after : before;
      const list = bucket.get(key);
      if (list) list.push(e); else bucket.set(key, [e]);
      if (e.event_at.getTime() <= t) kept.push(e);
    }
    const moves = (e: Event) => !!e.to_stage && e.to_stage !== e.from_stage && !NOT_A_MOVE.has(e.event_type) && !TERMINAL_STAGE.has(String(e.to_stage).toUpperCase());
    const out: Candidate[] = [];
    for (const c of candidates) {
      const key = `${c.candidate_id}|${c.req_id}`;
      if (c.applied_at ? c.applied_at.getTime() > t : !before.has(key)) continue;
      const evAfter = after.get(key) ?? [];
      const movedAfter = evAfter.some(moves);
      const accepted = acceptedAt(c);
      const undated = !accepted && !c.rejected_at && !c.withdrawn_at && !c.transferred_at;
      const endedAfter = later(accepted) || later(c.rejected_at) || later(c.withdrawn_at) || later(c.offer_declined_at) || later(c.transferred_at)
        || (undated && evAfter.some(e => TERMINAL_EVENT.has(e.event_type)) && !(before.get(key) ?? []).some(e => TERMINAL_EVENT.has(e.event_type)))
        || (c.disposition === CandidateDisposition.Transferred && !c.transferred_at && evAfter.length > 0);
      let row: Candidate = c;
      if (endedAfter || movedAfter) {
        let stage = c.current_stage;
        if (movedAfter) {
          const last = (before.get(key) ?? []).filter(moves).sort((a, b) => a.event_at.getTime() - b.event_at.getTime()).pop();
          stage = last?.to_stage ?? 'APPLIED';
        }
        row = { ...c, current_stage: stage, disposition: endedAfter ? CandidateDisposition.Active : c.disposition };
      }
      if (strict) {
        const blanked: Partial<Record<string, unknown>> = {};
        for (const field of OUTCOME_DATES) if (later(row[field] as Date | null | undefined)) blanked[field] = null;
        if (later(row.hired_at)) blanked.is_hire = false;
        if (row.stage_timestamps) {
          const stamps = Object.entries(row.stage_timestamps).map(([k, v]) => [k, later(v as Date | null) ? null : v]);
          blanked.stage_timestamps = Object.fromEntries(stamps);
        }
        if (Object.keys(blanked).length) row = { ...row, ...blanked } as Candidate;
      }
      out.push(row);
    }
    const reqs = requisitions.filter(r => r.opened_at && r.opened_at.getTime() <= t).map(r => requisitionAsOf(r, t));
    return { requisitions: reqs, candidates: out, events: kept, users };
  };
}
