/**
 * activityFollowUps — the work still owed on the Productivity page, as of the
 * report clock: scorecards owed, candidates nobody has touched, and
 * applications waiting to be reviewed.
 *
 * Lifted from the Activity page's service (recruiterActivityService) with one
 * change: scorecards are read for the sittings held in the page's range, not
 * a rolling 28 days. The definitions are otherwise the same:
 *
 *   Scorecards   Read against the held sittings (classifyInterviewSittings:
 *                completed, or booked with a card filed against it) that
 *                started in the range, on the reqs in scope. Cards are paired
 *                with sittings by the Interview Calendar's matcher: same
 *                application, same interviewer, same step when both record
 *                one, filed after the sitting started or up to 24 hours
 *                before it, one sitting per card. For each interviewer:
 *                  owed      no card matched and the sitting ended 48h+ ago
 *                            (overdue past `scorecardOverdueDays`);
 *                  not due   no card yet, still inside the 48h grace;
 *                  late      a card matched, filed more than 48h after the
 *                            sitting ended (it is in, so not owed).
 *                A sitting that names no interviewer, one whose missing card
 *                may be a card on the application that names nobody, and a
 *                completed interview the calendar cannot place on a stage
 *                are `unchecked`: their cards are neither owed nor in. A card
 *                filed after the clock is not in yet.
 *   Untouched    Active candidates on open in-scope reqs, past APPLIED, whose
 *                last logged action (the latest of an event, the stage entry
 *                and the application, none after the clock) is
 *                `nudgeDays` or more ago. An interview booked for after the
 *                clock is an appointment, never activity; the nudge row says
 *                when it is.
 *   Backlog      Active applications in APPLIED on open in-scope reqs,
 *                waiting (since applied_at, else the stage entry) more than
 *                `backlogDays`.
 *
 * Chasing a scorecard and working a candidate is the req owner's job, so with
 * the master Recruiters filter set the follow-ups are those on the reqs the
 * selected people own. Ids and epoch-ms dates only: the page resolves names,
 * so masking applies.
 *
 * The owed cards are also listed on every requisition given, before the
 * master filters cut the reqs (still in the range, by the same rule):
 * `owedRowsAllReqs`, for a page whose scope sets a filter aside (one hiring
 * manager, one role) and narrows the cards to its own roles and the member's
 * lock itself. No count reads that list.
 */

import { format } from 'date-fns';
import {
  CandidateDisposition,
  CanonicalStage,
  EventType,
  type Candidate,
  type Event,
  type Requisition,
} from '../types/entities';
import type { MetricFilters } from '../types/metrics';
import type { InterviewStepMap, StageMappingConfig } from '../types/config';
import {
  ACTIVITY_BANDS,
  ACTIVITY_LIST_LIMIT,
  type ActivityFollowUps,
  type BacklogReqRow,
  type NudgeRow,
  type ProductivityRef,
  type ScorecardChaseRow,
} from '../types/recruiterProductivityTypes';
import { classifyInterviewSittings, isCancelledBooking, isHeldStatus, type ClassifiedSitting, type SittingRuleOptions } from './interviewCalendarService';
import { matchesFilters as reqMatchesMetricFilters } from './metricsFilterRules';
import { normalizeStage } from './stageNormalization';
import { isOpenReq } from './enrichment/selectors';
import { calendarDays } from '../../shared/calendarDays';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** The interview records a completed sitting is made of; the ones the calendar cannot place are unchecked. */
const COMPLETED_TYPES = new Set<string>([EventType.SCREEN_COMPLETED, EventType.INTERVIEW_COMPLETED]);

export interface InterviewClassification {
  /** classifyInterviewSittings over the events, at the report clock. */
  sittings: ClassifiedSitting[];
  /** Interview records the calendar could not place on a stage. */
  unplacedEvents: Event[];
}

/** Classify the events at `asOf`, keeping the records the calendar cannot place; `options` is the held rule's switch (countScorecardOnly). */
export function classifyForFollowUps(events: readonly Event[], candidates: readonly Candidate[], asOf: Date, options: SittingRuleOptions = {}): InterviewClassification {
  const byId = new Map(candidates.map(c => [c.candidate_id, c]));
  const { sittings, ignoredEvents } = classifyInterviewSittings(events, id => byId.get(id), asOf, undefined, options);
  return { sittings, unplacedEvents: unplacedInterviewEvents(events, sittings, ignoredEvents) };
}

/** Interview records (completed or booked) that no sitting was made from; a step the admin ignored is not unplaced. */
export function unplacedInterviewEvents(events: readonly Event[], sittings: readonly ClassifiedSitting[], ignored?: ReadonlySet<Event>): Event[] {
  const placed = new Set<Event>(ignored);
  for (const s of sittings) placed.add(s.event);
  const out: Event[] = [];
  for (const e of events) {
    if (e.event_type !== EventType.SCREEN_COMPLETED && e.event_type !== EventType.INTERVIEW_COMPLETED && e.event_type !== EventType.INTERVIEW_SCHEDULED) continue;
    if (!placed.has(e)) out.push(e);
  }
  return out;
}

export interface ActivityFollowUpsInput {
  /** Every requisition; the scope is applied here. */
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  /** Dimension filters scope the reqs; recruiterIds narrows them to the reqs those people own. */
  filters: MetricFilters;
  asOf: Date;
  /** Scorecards are read for sittings that started in [start, end] (epoch ms); the end is capped at the clock. */
  range: { start: number; end: number };
  stageMapping: StageMappingConfig;
  /** The report's classification of `events` at `asOf`; omitted, it is worked out here. */
  classification?: InterviewClassification;
  /** Read only when `classification` is omitted: config.countScorecardOnlyInterviews (unset means on). */
  countScorecardOnlyInterviews?: boolean;
  /** Read only when `classification` is omitted: config.timezone, the zone a recorded sitting's day is placed in. */
  timezone?: string;
  /** Read only when `classification` is omitted: config.interviewSteps, the admin's step mapping. */
  interviewSteps?: InterviewStepMap;
  /** Events per candidate; omitted, grouped here. */
  eventsByCandidate?: Map<string, Event[]>;
}

/** Calendar days between two instants, never negative. */
function daysBetween(fromMs: number, toMs: number): number {
  return Math.max(0, calendarDays(new Date(toMs), new Date(fromMs)));
}

function parseMeta(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** A scorecard that names no interviewer: the matcher cannot place it. */
interface UnnamedCard { atMs: number; stepId: string | null }

export function buildActivityFollowUps(input: ActivityFollowUpsInput): ActivityFollowUps {
  const { requisitions, candidates, events, filters, asOf, stageMapping } = input;
  const asOfMs = asOf.getTime();
  const selection = filters.recruiterIds?.length ? new Set(filters.recruiterIds) : null;
  const scopeFilter: MetricFilters = { ...filters, recruiterIds: undefined };
  const reqById = new Map<string, Requisition>();
  const allReqById = new Map<string, Requisition>();
  for (const r of requisitions) {
    allReqById.set(r.req_id, r);
    if (selection && !selection.has(r.recruiter_id)) continue;
    if (reqMatchesMetricFilters(r, scopeFilter)) reqById.set(r.req_id, r);
  }

  let eventsByCandidate = input.eventsByCandidate;
  if (!eventsByCandidate) {
    eventsByCandidate = new Map();
    for (const e of events) {
      const list = eventsByCandidate.get(e.candidate_id);
      if (list) list.push(e); else eventsByCandidate.set(e.candidate_id, [e]);
    }
  }
  const eventsOf = (id: string): readonly Event[] => eventsByCandidate!.get(id) ?? [];

  const stageCache = new Map<string, CanonicalStage | null>();
  const stageOf = (raw: string | null | undefined): CanonicalStage | null => {
    if (!raw) return null;
    let hit = stageCache.get(raw);
    if (hit === undefined) { hit = normalizeStage(raw, stageMapping); stageCache.set(raw, hit); }
    return hit;
  };

  // ── Scorecards ───────────────────────────────────────────
  const classification = input.classification ?? classifyForFollowUps(events, candidates, asOf, { countScorecardOnly: input.countScorecardOnlyInterviews ?? true, timezone: input.timezone, interviewSteps: input.interviewSteps });
  const graceMs = ACTIVITY_BANDS.scorecardGraceHours * HOUR_MS;
  const from = input.range.start;
  const until = Math.min(input.range.end, asOfMs);
  const scorecards: ActivityFollowUps['scorecards'] = {
    owed: 0, late: 0, notDue: 0, unchecked: 0, overdue: 0, oldestOwedDays: null, sittingsHeld: 0,
    interviewerMetadataAvailable: false, owedRefs: [], lateRefs: [], notDueRefs: [], uncheckedRefs: [], chase: [], owedRows: [], owedRowsAllReqs: [],
  };

  // A completed interview the calendar cannot place on a stage is matched to
  // nothing, so its cards cannot be read either; it still happened.
  for (const e of classification.unplacedEvents) {
    if (!COMPLETED_TYPES.has(e.event_type)) continue;
    const at = e.event_at.getTime();
    if (at < from || at > until || !reqById.has(e.req_id)) continue;
    scorecards.sittingsHeld += 1;
    scorecards.unchecked += 1;
    scorecards.uncheckedRefs.push({ candidateId: e.candidate_id, at, eventId: e.event_id });
  }

  /** Cards naming no interviewer, per application, filed by the clock; read only once a sitting could owe one. */
  const unnamedByCandidate = new Map<string, UnnamedCard[]>();
  const unnamedCardFits = (s: ClassifiedSitting): boolean => {
    let cards = unnamedByCandidate.get(s.candidateId);
    if (!cards) {
      cards = [];
      for (const e of eventsOf(s.candidateId)) {
        if (e.event_type !== EventType.FEEDBACK_SUBMITTED || e.event_at.getTime() > asOfMs) continue;
        const meta = parseMeta(e.metadata_json);
        if (typeof meta?.interviewer_id === 'string') continue;
        cards.push({ atMs: e.event_at.getTime(), stepId: meta?.gh_interview_id != null ? String(meta.gh_interview_id) : null });
      }
      unnamedByCandidate.set(s.candidateId, cards);
    }
    return cards.some(card => card.atMs >= s.startedAt.getTime() - DAY_MS && (!card.stepId || !s.stepId || card.stepId === s.stepId));
  };

  const chase: ScorecardChaseRow[] = [];
  const owedAnyReq: ScorecardChaseRow[] = [];
  for (const s of classification.sittings) {
    if (!isHeldStatus(s.status)) continue;
    const start = s.startedAt.getTime();
    if (start < from || start > until) continue;
    const req = allReqById.get(s.reqId);
    if (!req) continue;
    // In the filters: counted. Outside them: read only for owedRowsAllReqs.
    const inFilter = reqById.has(s.reqId);
    if (inFilter) scorecards.sittingsHeld += 1;
    const ref: ProductivityRef = { candidateId: s.candidateId, at: start, eventId: s.event.event_id, stage: s.stage };
    // No interviewer named: no card can be matched to it, so whether its
    // cards are in is unknown — never owed, never "in".
    if (s.interviewerIds.length === 0) {
      if (inFilter) {
        scorecards.unchecked += 1;
        scorecards.uncheckedRefs.push(ref);
      }
      continue;
    }
    if (inFilter) scorecards.interviewerMetadataAvailable = true;

    const endMs = (s.endedAt ?? s.startedAt).getTime();
    const owedBy: string[] = [];
    for (const interviewerId of s.interviewerIds) {
      const card = s.scorecards?.get(interviewerId) ?? null;
      // A card filed after the clock is not in yet.
      if (!card || card.submittedAt.getTime() > asOfMs) {
        owedBy.push(interviewerId);
      // A sitting recorded by scorecard only has no end to be late against:
      // its day is the card's own placeholder noon.
      } else if (inFilter && s.status !== 'recorded' && card.submittedAt.getTime() - endMs > graceMs) {
        scorecards.late += 1;
        scorecards.lateRefs.push({ candidateId: s.candidateId, at: card.submittedAt.getTime(), eventId: card.eventId, stage: s.stage });
      }
    }
    if (owedBy.length === 0) continue;
    // A card on the application that names nobody may be the missing one.
    if (unnamedCardFits(s)) {
      if (inFilter) {
        scorecards.unchecked += 1;
        scorecards.uncheckedRefs.push(ref);
      }
      continue;
    }
    // Inside the grace a missing card is not owed yet, and not proof it will come.
    if (asOfMs - endMs < graceMs) {
      if (inFilter) {
        scorecards.notDue += owedBy.length;
        for (let i = 0; i < owedBy.length; i++) scorecards.notDueRefs.push(ref);
      }
      continue;
    }
    const daysWaiting = daysBetween(endMs, asOfMs);
    for (const interviewerId of owedBy) {
      const row: ScorecardChaseRow = {
        candidateId: s.candidateId,
        reqId: s.reqId,
        eventId: s.event.event_id,
        stage: s.stage,
        interviewAt: start,
        daysWaiting,
        interviewerId,
        interviewName: s.kit,
        chaserId: req.recruiter_id || null,
      };
      owedAnyReq.push(row);
      if (!inFilter) continue;
      scorecards.owed += 1;
      if (daysWaiting > ACTIVITY_BANDS.scorecardOverdueDays) scorecards.overdue += 1;
      if (scorecards.oldestOwedDays === null || daysWaiting > scorecards.oldestOwedDays) scorecards.oldestOwedDays = daysWaiting;
      scorecards.owedRefs.push(ref);
      chase.push(row);
    }
  }
  chase.sort((a, b) => b.daysWaiting - a.daysWaiting);
  owedAnyReq.sort((a, b) => b.daysWaiting - a.daysWaiting);
  scorecards.owedRows = chase;
  scorecards.owedRowsAllReqs = owedAnyReq;
  scorecards.chase = chase.slice(0, ACTIVITY_LIST_LIMIT);

  // ── Untouched and backlog (as of the clock) ──────────────
  const buckets: ActivityFollowUps['untouched']['buckets'] = { lt7: [], d7to14: [], d14to30: [], d30plus: [] };
  const untouchedRefs: ProductivityRef[] = [];
  const nudges: NudgeRow[] = [];
  const backlogRefs: ProductivityRef[] = [];
  let oldestWaitingMs: number | null = null;
  const bins = new Map<string, BacklogReqRow & { oldestMs: number | null }>();

  for (const c of candidates) {
    if (c.disposition !== CandidateDisposition.Active) continue;
    const req = reqById.get(c.req_id);
    if (!req || !isOpenReq(req)) continue;
    const stage = stageOf(c.current_stage);

    if (stage === CanonicalStage.APPLIED) {
      let bin = bins.get(req.req_id);
      if (!bin) {
        bin = {
          reqId: req.req_id, appliedNow: 0, backlog: 0, oldestWaitingDays: null, oldestApplicationAt: null,
          oldestCandidateId: null, appliedNowRefs: [], backlogRefs: [], oldestMs: null,
        };
        bins.set(req.req_id, bin);
      }
      // Dated by when the application started waiting: the applied date, or
      // the stage entry when the ATS did not record one. Null stays null.
      const waitingSince = c.applied_at ? c.applied_at.getTime() : c.current_stage_entered_at ? c.current_stage_entered_at.getTime() : null;
      const ref: ProductivityRef = { candidateId: c.candidate_id, at: waitingSince };
      bin.appliedNow += 1;
      bin.appliedNowRefs.push(ref);
      if (waitingSince !== null && daysBetween(waitingSince, asOfMs) > ACTIVITY_BANDS.backlogDays) {
        bin.backlog += 1;
        bin.backlogRefs.push(ref);
        backlogRefs.push(ref);
        if (bin.oldestMs === null || waitingSince < bin.oldestMs) {
          bin.oldestMs = waitingSince;
          bin.oldestCandidateId = c.candidate_id;
        }
        if (oldestWaitingMs === null || waitingSince < oldestWaitingMs) oldestWaitingMs = waitingSince;
      }
      continue;
    }
    // The backlog owns APPLIED (and LEAD, which has not entered the pipeline).
    if (stage === CanonicalStage.LEAD) continue;

    // Nothing dated after the clock is activity: a booking for later is an
    // appointment, and the earliest one is named on the nudge row.
    let lastAt: number | null = null;
    let lastType: string | null = null;
    let nextBooking: number | null = null;
    for (const e of eventsOf(c.candidate_id)) {
      const at = e.event_at.getTime();
      if (at > asOfMs) {
        if (e.event_type === EventType.INTERVIEW_SCHEDULED && !isCancelledBooking(e) && (nextBooking === null || at < nextBooking)) nextBooking = at;
        continue;
      }
      if (lastAt === null || at > lastAt) { lastAt = at; lastType = e.event_type; }
    }
    const stamps = [
      lastAt,
      c.current_stage_entered_at ? c.current_stage_entered_at.getTime() : null,
      c.applied_at ? c.applied_at.getTime() : null,
    ].filter((v): v is number => v !== null && v <= asOfMs);
    // No timestamp at all (by the clock): there is no silence to measure.
    if (stamps.length === 0) continue;
    const lastMs = Math.max(...stamps);
    const days = daysBetween(lastMs, asOfMs);
    const ref: ProductivityRef = nextBooking === null
      ? { candidateId: c.candidate_id, at: lastMs }
      : { candidateId: c.candidate_id, at: lastMs, reason: `Interview scheduled for ${format(new Date(nextBooking), 'MMM d')}` };
    if (days < 7) buckets.lt7.push(ref);
    else if (days < ACTIVITY_BANDS.nudgeDays) buckets.d7to14.push(ref);
    else if (days < 30) buckets.d14to30.push(ref);
    else buckets.d30plus.push(ref);
    if (days >= ACTIVITY_BANDS.nudgeDays) {
      untouchedRefs.push(ref);
      nudges.push({
        candidateId: c.candidate_id,
        reqId: c.req_id,
        lastActivityAt: lastMs,
        daysSinceActivity: days,
        lastEventType: lastType,
        scheduledFor: nextBooking,
      });
    }
  }
  nudges.sort((a, b) => (b.daysSinceActivity ?? 0) - (a.daysSinceActivity ?? 0));

  const reqs: BacklogReqRow[] = [];
  for (const bin of bins.values()) {
    const { oldestMs, ...row } = bin;
    reqs.push({
      ...row,
      oldestWaitingDays: oldestMs === null ? null : daysBetween(oldestMs, asOfMs),
      oldestApplicationAt: oldestMs,
    });
  }
  reqs.sort((a, b) => b.backlog - a.backlog || b.appliedNow - a.appliedNow || a.reqId.localeCompare(b.reqId));

  return {
    asOf: asOfMs,
    scorecards,
    untouched: {
      count: untouchedRefs.length,
      refs: untouchedRefs,
      buckets,
      nudges: nudges.slice(0, ACTIVITY_LIST_LIMIT),
    },
    backlog: {
      count: backlogRefs.length,
      refs: backlogRefs,
      oldestWaitingDays: oldestWaitingMs === null ? null : daysBetween(oldestWaitingMs, asOfMs),
      reqs,
    },
  };
}
