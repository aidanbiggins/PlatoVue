/**
 * hmHeldInterviews — the hiring-manager analytics' one reading of the
 * interviews held (docs/unbooked-interviews-2026-10-11.md, R1, R5, R6).
 *
 * An HM interview is held when the calendar's held rule says so
 * (classifyInterviewSittings: completed | held | recorded, isHeldStatus) at
 * HM_SCREEN, ONSITE or FINAL: the sitting's stage, never the record type. A
 * recruiter screen (stage SCREEN) is the recruiter's, not the manager's. With
 * the scorecard-only switch off the classification holds no recorded
 * sittings, so they drop out here too.
 *
 * R6: a completed interview record the calendar cannot place (a CSV's raw
 * stage name, a null to_stage) still counts, as it did before the rule: every
 * unplaced INTERVIEW_COMPLETED stands as a timed interview at its own
 * event_at. An unplaced booking never counts: nothing says it was held.
 *
 * When each happened (`at`):
 *   completed  the record's event_at (the scheduled end the sync writes), as before
 *   held       the booked slot's end (endedAt, else the record's event_at)
 *   recorded   the day the card names (startedAt), or the card's filing when
 *              it names none. Not timed: there is no slot.
 *
 * A second card on a held interview: a recorded sitting whose card the
 * held interview of the same application and stage could be answering but
 * for its panel (couldAnswer with anyPanel: same step, or same stage when
 * either names none; filed no earlier than a day before it started; naming
 * its day or the day beside it) is that interview's write-up from someone
 * off the panel, a shadow or a swapped-in interviewer. The HM analytics
 * leave it out (shadowRecordedOf): it is not a second, untimed interview.
 *
 * R5: a recorded sitting never anchors a latency. When a candidate's last
 * held interview is recorded, their decision wait is unknown: never measured,
 * and never measured from an earlier interview instead. A recorded sitting
 * dated by its interview day may have run at any hour of that day (the day
 * in the org's zone, the one the card names), so it is the last one whenever
 * that day ends at or after a timed interview. Whether a decision came is
 * still known: an offer or rejection after the earliest moment the interview
 * could have run means decided (wait unknown); none, and no withdrawal, means
 * still waiting (open, for at least the time since that day ended).
 *
 * Decision latency on the Recruiter page (time attribution), the Overview
 * and the HM friction page all read decisionAfterLastHeld, so the three
 * cannot disagree about the rule.
 */

import { EventType, type Candidate, type Event } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import { couldAnswer, isHeldStatus, type CalendarStage, type ClassifiedSitting, type SittingRuleOptions } from './interviewCalendarService';
import type { InterviewClassification } from './activityFollowUps';
import { productivityClassificationOf } from './recruiterProductivityService';
import { sittingRuleOptionsOf } from './interviewSteps';

/**
 * The classification the HM analytics read: held sittings and the records the
 * calendar could not place, and the org timezone the cards' days were read in
 * (a ClassificationEntry carries it; unset, the viewer's zone).
 */
export type HMInterviewSource = Pick<InterviewClassification, 'sittings' | 'unplacedEvents'> & { timezone?: string };

const EMPTY_CANDIDATES: Candidate[] = [];

/** The held rule's options from the org config (the switch is on unless set off). */
export function sittingRulesOf(
  config: Pick<DashboardConfig, 'countScorecardOnlyInterviews' | 'timezone' | 'interviewSteps'> | null | undefined,
  bookedKits?: ReadonlySet<string>,
): SittingRuleOptions {
  return sittingRuleOptionsOf(config, bookedKits);
}

/**
 * The caller's classification when it has one (the metrics Worker's run
 * context); else the held rule over the rows given, through the shared
 * classification cache (productivityClassificationOf, kept per events
 * array). Pass the store's arrays: a filtered slice misses the cache and
 * replaces the entry everyone else reuses.
 */
export function hmInterviewSourceOf(
  given: HMInterviewSource | null | undefined,
  events: Event[],
  candidates: readonly Candidate[] | null | undefined,
  asOf: Date,
  rules: SittingRuleOptions,
): HMInterviewSource {
  return given ?? productivityClassificationOf(events, (candidates ?? EMPTY_CANDIDATES) as Candidate[], asOf, rules);
}

export interface HMHeldInterview {
  candidateId: string;
  reqId: string;
  /** The sitting's stage; null for an unplaced completion. */
  stage: CalendarStage | null;
  /** The record behind it: the completion, the booking, or (recorded) the scorecard. */
  event: Event;
  status: 'completed' | 'held' | 'recorded' | 'unplaced';
  /** When it happened (see the module header). */
  at: Date;
  /** A booked slot or an unplaced completion. A recorded sitting is not timed. */
  timed: boolean;
  /**
   * The earliest it could have happened: `at`; the start of a recorded
   * sitting's interview day in the org's zone; null for a card that names no
   * day (the interview ran at some point before it was filed).
   */
  earliestAt: Date | null;
  /** The latest it could have happened: `at`, or the end of a recorded sitting's interview day in the org's zone. */
  latestAt: Date;
  /** The classified sitting; null for an unplaced completion. */
  sitting: ClassifiedSitting | null;
}

export interface HMHeldInterviews {
  all: readonly HMHeldInterview[];
  byCandidate: ReadonlyMap<string, readonly HMHeldInterview[]>;
  byReq: ReadonlyMap<string, readonly HMHeldInterview[]>;
}

/** Per classification (its sittings array), the HM interviews held. */
const HELD_CACHE = new WeakMap<readonly ClassifiedSitting[], HMHeldInterviews>();
/** Per classification (its sittings array), the recorded sittings that are a held interview's second card. */
const SHADOW_CACHE = new WeakMap<readonly ClassifiedSitting[], ReadonlySet<ClassifiedSitting>>();

const HM_STAGES = new Set<CalendarStage>(['HM_SCREEN', 'ONSITE', 'FINAL']);

/**
 * The recorded sittings that are a held interview's second card (see the
 * module header): a completed or held sitting of the same application at the
 * same stage could be answering the card but for its panel. Every stage, so
 * the fact tables' stage record reads the same set.
 */
export function shadowRecordedOf(sittings: readonly ClassifiedSitting[]): ReadonlySet<ClassifiedSitting> {
  const kept = SHADOW_CACHE.get(sittings);
  if (kept) return kept;
  const heldByApplication = new Map<string, ClassifiedSitting[]>();
  for (const s of sittings) {
    if (s.status !== 'completed' && s.status !== 'held') continue;
    const key = `${s.candidateId}\u0000${s.reqId}\u0000${s.stage}`;
    const list = heldByApplication.get(key);
    if (list) list.push(s); else heldByApplication.set(key, [s]);
  }
  const shadows = new Set<ClassifiedSitting>();
  for (const s of sittings) {
    if (s.status !== 'recorded') continue;
    const held = heldByApplication.get(`${s.candidateId}\u0000${s.reqId}\u0000${s.stage}`);
    if (!held) continue;
    // A recorded sitting's one card is its record.
    for (const card of s.scorecards?.values() ?? []) {
      if (card && held.some(p => couldAnswer(p, card, { anyPanel: true }))) shadows.add(s);
    }
  }
  SHADOW_CACHE.set(sittings, shadows);
  return shadows;
}

const ZONE_FORMATS = new Map<string, Intl.DateTimeFormat>();

/** The offset (ms) of `timeZone`'s wall clock from UTC at `instant`; throws on an unknown zone. */
function zoneOffsetMs(instant: number, timeZone: string): number {
  let format = ZONE_FORMATS.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    ZONE_FORMATS.set(timeZone, format);
  }
  const parts = format.formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find(x => x.type === type)?.value);
  const wall = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  return wall - Math.floor(instant / 1000) * 1000;
}

/**
 * The instant the calendar day `day` (as the classifier keeps a card's day:
 * that date's local noon) plus `addDays` begins in `timeZone`; in the
 * viewer's zone when none is set or the name is unknown, as the classifier
 * read the day.
 */
function startOfNamedDay(day: Date, addDays: number, timeZone: string | undefined): Date {
  const y = day.getFullYear(); const m = day.getMonth(); const d = day.getDate() + addDays;
  if (timeZone) {
    try {
      const wall = Date.UTC(y, m, d);
      let at = wall - zoneOffsetMs(wall, timeZone);
      // Once more at the instant found, for a day a clock change falls near.
      at = wall - zoneOffsetMs(at, timeZone);
      if (Number.isFinite(at)) return new Date(at);
    } catch { /* an unknown zone name: the viewer's zone below */ }
  }
  return new Date(y, m, d);
}

function heldInterviewOf(s: ClassifiedSitting, timeZone: string | undefined): HMHeldInterview | null {
  if (!HM_STAGES.has(s.stage) || !isHeldStatus(s.status)) return null;
  const base = { candidateId: s.candidateId, reqId: s.reqId, stage: s.stage, event: s.event, sitting: s };
  if (s.status === 'recorded') {
    const named = s.datedBy === 'interview_day';
    return {
      ...base,
      status: 'recorded',
      at: s.startedAt,
      timed: false,
      earliestAt: named ? startOfNamedDay(s.startedAt, 0, timeZone) : null,
      latestAt: named ? new Date(startOfNamedDay(s.startedAt, 1, timeZone).getTime() - 1) : s.startedAt,
    };
  }
  const at = s.status === 'held' ? (s.endedAt ?? s.event.event_at) : s.event.event_at;
  return { ...base, status: s.status === 'held' ? 'held' : 'completed', at, timed: true, earliestAt: at, latestAt: at };
}

function push<K>(map: Map<K, HMHeldInterview[]>, key: K, value: HMHeldInterview) {
  const list = map.get(key);
  if (list) list.push(value); else map.set(key, [value]);
}

/** The HM interviews held in one classification, kept per classification. */
export function hmHeldInterviewsOf(source: HMInterviewSource): HMHeldInterviews {
  const kept = HELD_CACHE.get(source.sittings);
  if (kept) return kept;
  const all: HMHeldInterview[] = [];
  const shadows = shadowRecordedOf(source.sittings);
  for (const s of source.sittings) {
    if (shadows.has(s)) continue;
    const held = heldInterviewOf(s, source.timezone);
    if (held) all.push(held);
  }
  for (const e of source.unplacedEvents) {
    if (e.event_type !== EventType.INTERVIEW_COMPLETED) continue;
    all.push({ candidateId: e.candidate_id, reqId: e.req_id, stage: null, event: e, status: 'unplaced', at: e.event_at, timed: true, earliestAt: e.event_at, latestAt: e.event_at, sitting: null });
  }
  const byCandidate = new Map<string, HMHeldInterview[]>();
  const byReq = new Map<string, HMHeldInterview[]>();
  for (const h of all) {
    push(byCandidate, h.candidateId, h);
    push(byReq, h.reqId, h);
  }
  const result: HMHeldInterviews = { all, byCandidate, byReq };
  HELD_CACHE.set(source.sittings, result);
  return result;
}

/**
 * The last of these held interviews: the latest `latestAt`; on a tie the
 * recorded one, which may have run later the same day. Null when none.
 * The caller reads `timed`: an untimed last interview leaves the decision
 * wait unknown (R5), never measured from an earlier one.
 */
export function lastHeldInterview(interviews: Iterable<HMHeldInterview>): HMHeldInterview | null {
  let last: HMHeldInterview | null = null;
  for (const h of interviews) {
    if (!last) { last = h; continue; }
    const d = h.latestAt.getTime() - last.latestAt.getTime();
    if (d > 0 || (d === 0 && !h.timed && last.timed)) last = h;
  }
  return last;
}

/** The earliest offer or rejection after `after` (null: any) among `events` (and `include`), whatever their load order. */
export function earliestDecisionAfter(events: readonly Event[] | undefined, after: Date | null, include?: (e: Event) => boolean): Event | null {
  let earliest: Event | null = null;
  if (!events) return null;
  for (const e of events) {
    if (e.event_type !== EventType.OFFER_EXTENDED && e.event_type !== EventType.REJECTION_SENT) continue;
    if (after && e.event_at <= after) continue;
    if (include && !include(e)) continue;
    if (!earliest || e.event_at < earliest.event_at) earliest = e;
  }
  return earliest;
}

export interface HMDecisionAfter {
  /** The candidate's last interview held (lastHeldInterview). */
  last: HMHeldInterview;
  /**
   * When the wait for a decision began at the earliest: the last interview's
   * time when it is timed; for a recorded one, the earliest it could have
   * run and never before the last timed interview (the decision that ends
   * the wait came after both). Null: unbounded (a card naming no day, and no
   * timed interview).
   */
  since: Date | null;
  /** The earliest offer or rejection after `since`; null while none came. */
  decision: Event | null;
}

/**
 * The one decision-wait rule (R5): the last interview held and the first
 * offer or rejection after it. The caller reads `last.timed`: timed with a
 * decision is a measured wait (from `last.at`); untimed with a decision is
 * decided, wait unknown; no decision is still waiting (unless the candidate
 * withdrew or the offer closed, which the caller checks after `since`).
 */
export function decisionAfterLastHeld(
  interviews: readonly HMHeldInterview[],
  events: readonly Event[] | undefined,
  include?: (e: Event) => boolean,
): HMDecisionAfter | null {
  const last = lastHeldInterview(interviews);
  if (!last) return null;
  let since: Date | null = last.at;
  if (!last.timed) {
    since = last.earliestAt;
    for (const h of interviews) {
      if (h.timed && (!since || h.at.getTime() > since.getTime())) since = h.at;
    }
  }
  return { last, since, decision: earliestDecisionAfter(events, since, include) };
}
