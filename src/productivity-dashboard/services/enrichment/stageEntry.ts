// Stage entry from any event type.
//
// CSV imports record pipeline movement as STAGE_CHANGE events. ATS pulls
// (Greenhouse) record interviews, offers, hires, rejections, and withdrawals
// as their own event types, each carrying the stage entered in `to_stage`,
// and never write a STAGE_CHANGE for OFFER or HIRED. Any metric that only
// reads STAGE_CHANGE therefore sees an empty offer stage for ATS tenants.
//
// These helpers are the single rule for "which stages did this candidate
// reach, and when": every event with a destination stage counts, plus the
// candidate's own current stage, offer / hire timestamps, and terminal
// disposition.

import { Candidate, CandidateDisposition, CanonicalStage, Event } from '../../types/entities';
import { StageMappingConfig } from '../../types/config';
import { normalizeStage } from '../stageNormalization';
import { isRecruitedHire } from './selectors';
import { calendarDays } from '../../../shared/calendarDays';

export interface StageEntry {
  stage: CanonicalStage;
  at: Date;
  event: Event;
}

// normalizeStage lowercases and looks up per call; benchmarks call it once
// per event per cohort (millions of calls on a large tenant). Cache per
// mapping object: a new mapping (user edits) gets a fresh cache.
const NORMALIZE_CACHE = new WeakMap<StageMappingConfig, Map<string, CanonicalStage | null>>();
function normalizeCached(raw: string, mapping: StageMappingConfig): CanonicalStage | null {
  let cache = NORMALIZE_CACHE.get(mapping);
  if (!cache) { cache = new Map(); NORMALIZE_CACHE.set(mapping, cache); }
  const hit = cache.get(raw);
  if (hit !== undefined) return hit;
  const v = normalizeStage(raw, mapping);
  cache.set(raw, v);
  return v;
}

/** Canonical stage entered by this event, or null when it records no destination stage. */
export function stageEnteredBy(e: Event, mapping: StageMappingConfig): CanonicalStage | null {
  if (!e.to_stage) return null;
  return normalizeCached(e.to_stage, mapping);
}

/**
 * Entry events grouped per candidate and sorted by time. Only events that
 * record a destination stage are kept.
 */
export function groupStageEntries(
  events: Event[],
  mapping: StageMappingConfig,
  opts?: { reqIds?: Set<string> }
): Map<string, StageEntry[]> {
  const byCandidate = new Map<string, StageEntry[]>();
  for (const event of events) {
    if (!event.candidate_id) continue;
    if (opts?.reqIds && !opts.reqIds.has(event.req_id)) continue;
    const stage = stageEnteredBy(event, mapping);
    if (!stage) continue;
    const list = byCandidate.get(event.candidate_id);
    const entry = { stage, at: event.event_at, event };
    if (list) list.push(entry); else byCandidate.set(event.candidate_id, [entry]);
  }
  for (const list of byCandidate.values()) list.sort((a, b) => a.at.getTime() - b.at.getTime());
  return byCandidate;
}

/**
 * The candidate row's half of the reached rule: its current stage, an offer
 * date (Offer), a recruited hire's hire date (Hired), and a terminal
 * disposition. `visit` is called once per stage the row records. Callers that
 * only need a union or a per-candidate flag pass one `visit` for the whole
 * pass, so no per-candidate Set is built.
 */
export function visitCandidateStages(
  c: Candidate,
  mapping: StageMappingConfig,
  visit: (candidateId: string, stage: CanonicalStage) => void
): void {
  const current = c.current_stage ? normalizeCached(c.current_stage, mapping) : null;
  if (current) visit(c.candidate_id, current);
  if (c.offer_extended_at) visit(c.candidate_id, CanonicalStage.OFFER);
  if (c.hired_at && isRecruitedHire(c)) visit(c.candidate_id, CanonicalStage.HIRED);
  if (c.disposition === CandidateDisposition.Rejected) visit(c.candidate_id, CanonicalStage.REJECTED);
  if (c.disposition === CandidateDisposition.Withdrawn) visit(c.candidate_id, CanonicalStage.WITHDREW);
}

/**
 * Every canonical stage each candidate has reached: entry events of any
 * type, current stage, offer / hire timestamps, and terminal disposition.
 */
export function collectStagesReached(
  candidates: Candidate[],
  events: Event[],
  mapping: StageMappingConfig
): Map<string, Set<CanonicalStage>> {
  const reached = new Map<string, Set<CanonicalStage>>();
  const add = (id: string, stage: CanonicalStage | null) => {
    if (!stage) return;
    const set = reached.get(id);
    if (set) set.add(stage); else reached.set(id, new Set([stage]));
  };
  for (const event of events) {
    if (!event.candidate_id) continue;
    add(event.candidate_id, stageEnteredBy(event, mapping));
  }
  for (const c of candidates) visitCandidateStages(c, mapping, add);
  return reached;
}

/**
 * Same result as collectStagesReached, but from entries that were already
 * grouped (saves a second pass over every event).
 */
export function stagesReachedFromEntries(
  entriesByCandidate: Map<string, StageEntry[]>,
  candidates: Candidate[],
  mapping: StageMappingConfig
): Map<string, Set<CanonicalStage>> {
  const reached = new Map<string, Set<CanonicalStage>>();
  const add = (id: string, stage: CanonicalStage | null) => {
    if (!stage) return;
    const set = reached.get(id);
    if (set) set.add(stage); else reached.set(id, new Set([stage]));
  };
  for (const [id, entries] of entriesByCandidate) for (const e of entries) add(id, e.stage);
  for (const c of candidates) visitCandidateStages(c, mapping, add);
  return reached;
}

/**
 * Days spent in each stage, closed by the next entry into a different
 * stage (including terminal stages). Open stages are not counted. A run of
 * same-stage events (interview scheduled, feedback submitted, offer
 * accepted all carry the stage they happened in) keeps the first entry as
 * the anchor, so the duration is the whole stay, not the tail of it.
 */
export function stageDurationsFromEntries(
  entriesByCandidate: Map<string, StageEntry[]>,
  maxDays = 180
): Map<CanonicalStage, number[]> {
  const durations = new Map<CanonicalStage, number[]>();
  for (const [stage, stays] of stageStaysFromEntries(entriesByCandidate, maxDays)) {
    durations.set(stage, stays.map(s => s.days));
  }
  return durations;
}

/** One measured stay in a stage: who, when it began, and how long it lasted. */
export interface StageStay {
  candidateId: string;
  enteredAt: Date;
  days: number;
  /**
   * The exact length, in ms. `days` counts calendar days, so a same-day
   * stay reads 0; a comparison of stays (the risk model's pace) reads this.
   */
  ms: number;
}

/**
 * The stays behind `stageDurationsFromEntries`, one per observation and in the
 * same order, so a duration benchmark can carry the candidate and entry date
 * each of its samples came from. Same rule: a stage closes on the next entry
 * into a different stage; stays of `maxDays` or longer are not measured.
 */
export function stageStaysFromEntries(
  entriesByCandidate: Map<string, StageEntry[]>,
  maxDays = 180
): Map<CanonicalStage, StageStay[]> {
  const stays = new Map<CanonicalStage, StageStay[]>();
  for (const [candidateId, entries] of entriesByCandidate) {
    let last: StageEntry | null = null;
    for (const entry of entries) {
      if (last && entry.stage === last.stage) continue;
      if (last) {
        const ms = entry.at.getTime() - last.at.getTime();
        const days = calendarDays(entry.at, last.at);
        if (days >= 0 && days < maxDays) {
          const stay = { candidateId, enteredAt: last.at, days, ms };
          const list = stays.get(last.stage);
          if (list) list.push(stay); else stays.set(last.stage, [stay]);
        }
      }
      last = entry;
    }
  }
  return stays;
}
