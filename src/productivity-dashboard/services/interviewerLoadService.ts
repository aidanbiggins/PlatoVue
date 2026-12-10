/**
 * interviewerLoad — who carries the interviewing, what it is doing to signal
 * quality, what is booked next, who could absorb it, and what it costs in
 * hours.
 *
 * Every figure is measured from the ATS's own interview and scorecard
 * records:
 *   INTERVIEW_COMPLETED   who sat the panel (interviewer_ids), the scheduled
 *                         slot (started_at/ended_at/duration_min), the kit
 *                         (interview_name), invite responses, reschedules
 *   INTERVIEW_SCHEDULED   the same, for interviews still on the calendar —
 *                         the booked load
 *   FEEDBACK_SUBMITTED    the scorecard: who owed it, when it landed, the
 *                         recommendation, and how many words it carried
 *
 * The master date range is the measurement window for volume, hours,
 * scorecard quality, concentration, fragility and the chasing list; "last 7
 * days" sits beside it for recency. Booked load looks four weeks ahead from
 * today whatever the range, and budget use is a trailing four-week capacity
 * measure — both say so. Without a range, the last 90 days.
 *
 * Hours (docs/unbooked-interviews-2026-10-11.md, R4, the owner's option 2):
 * an interview's booked slot length when it has one. An interview held with
 * no booked length (recorded by scorecard, or a booking with no slot length)
 * is priced per interviewer by interviewMinutes: the person's own median
 * booked length at that stage, else the org's median there. The medians come
 * from the whole loaded store (bookedLengthMedians over its classification,
 * never a source-filtered slice), so one person has one estimate on every
 * page. With neither, the length is unknown: the interview counts, its hours
 * are left out of every total and the caveat says how many, never 0 h. An
 * estimate never enters a truth field (durationMin, endedAt): every total
 * carries how much of it is estimated, and every ledger row its basis. No
 * prep or debrief allowance is added. Booked load ahead reads booked slot
 * lengths only. Budgets are the two configured defaults until a roster
 * exists, and every budget figure says "default".
 *
 * An interview recorded by scorecard alone (the Interview Calendar's
 * 'recorded' sitting: a card filed with no booking in Greenhouse,
 * docs/scorecard-only-interviews-2026-10-10.md) is one interview for its
 * interviewer, with an estimated length (unknown when nothing at that stage
 * was ever booked). Cards filed for one unbooked panel (same application,
 * stage and step) are one interview for the org, as a booked panel is. It is not in the
 * scorecard discipline figures: nothing was owed against a booking, so it is
 * neither owed nor submitted, carries no latency and is never chased. Its
 * day is a date, never a clock time. Settings turns the rule off
 * (countScorecardOnlyInterviews), and then none is counted.
 *
 * A booking the calendar calls 'held' (a panelist's scorecard was filed
 * against the slot, but Greenhouse never marked it done) is a completed
 * interview here, with its slot: counted, owed, chased and timed like one,
 * never "did not happen".
 *
 * Greenhouse has no cancelled state: a cancelled interview simply vanishes
 * from the list. A scheduled row whose end passed STALE_HOURS ago with no
 * completion is therefore reported as "did not happen (cancelled or never
 * marked)", never as "cancelled by X" — the ATS cannot say who.
 *
 * A hosted step (Settings › Interview steps, "Not an interview (no
 * scorecard)": a lunch, a meet and greet, a walk-out) is no interview here:
 * none of its records is in any volume, hours, booked, scorecard, chase,
 * reschedule or pass-rate figure. Its sittings the calendar calls held are
 * tallied per person apart, as "Hosted" (`hosted`, `volume[w].hosted`): the
 * record of who covered them.
 */

import { differenceInHours, format, startOfWeek, subDays, addWeeks } from 'date-fns';
import type { Candidate, Event, Requisition, User, MetricFilters } from '../types';
import { EventType, CandidateDisposition } from '../types';
import { reqMatchesFilters } from './filterUtils';
import { isOpenReq, isEffectiveHire } from './enrichment/selectors';
import { DEFAULT_INTERVIEWER_LOAD_CONFIG, type InterviewerLoadConfig } from './interviewerLoadConfig';
import { bookedKitsOf, classifyInterviewSittings, isCancelledBooking, isHeldStatus, isNoScorecardStepEvent, type CalendarStage, type ClassifiedSitting, type InterviewScorecard } from './interviewCalendarService';
import { bookedLengthMedians, interviewMinutes, interviewPersonKeyOf, lengthBasisText, type InterviewLengthEstimate } from './interviewLength';
import { buildRescheduleReport, type RescheduleReport } from './rescheduleReportService';
import { shadowRecordedOf } from './hmHeldInterviews';
import { calendarDays } from '../../shared/calendarDays';

export { DEFAULT_INTERVIEWER_LOAD_CONFIG } from './interviewerLoadConfig';
export type { InterviewerLoadConfig } from './interviewerLoadConfig';
/** How every surface names an interview recorded by scorecard alone. */
export { RECORDED_SITTING_LABEL } from './interviewCalendarService';

/** The two measurement windows every volume figure carries. */
export type LoadWindow = 'period' | 'last7';
export const LOAD_WINDOWS: LoadWindow[] = ['period', 'last7'];
export const DEFAULT_PERIOD_DAYS = 90;

/**
 * How long one interview took for one person on its panel
 * (interviewLength.interviewMinutes): the booked slot, else that person's
 * median booked length at the stage, else the org's, else unknown (minutes
 * null, never 0). Booked and lapsed rows carry their slot only.
 */
export interface InterviewerLength {
  interviewerId: string;
  minutes: number | null;
  basis: InterviewLengthEstimate['basis'];
  /** Booked interviews behind the number: 1 for a slot, the median's sample, 0 when unknown. */
  n: number;
  /** The stage the calendar places the interview at; null when it cannot (a CSV's raw stage name). */
  stage: CalendarStage | null;
  /** What the length is, in words: "45 min booked slot", "est. 30 min, org median of 380 booked HM screens", "length unknown". */
  basisText: string;
}

/** An estimated length (own or org median), not a booked one. */
export const isEstimatedLength = (l: Pick<InterviewerLength, 'basis'>): boolean => l.basis === 'own-median' || l.basis === 'org-median';

interface InterviewRecord {
  eventId: string;
  candidateId: string;
  reqId: string;
  kit: string | null;
  stepId: string | null;
  interviewerIds: string[];
  responses: Record<string, string>;
  rescheduleCount: number;
  /** The cancelled booking this one replaced (metadata.rebooked_from); null when none. */
  rebookedFrom: string | null;
  /** Greenhouse cancelled this booking (metadata.cancelled_at). */
  cancelled: boolean;
  startedAt: Date;
  endedAt: Date | null;
  durationMin: number | null;
  status: 'completed' | 'scheduled';
  /** A scorecard is the only record of it: never scheduled in Greenhouse. */
  recordedByScorecard: boolean;
  /** Recorded by scorecard, and the card names no interview day, so its date is the submission's. */
  startDatedBySubmission: boolean;
  /** One per interviewer, in interviewerIds order: how long it took for them. Filled once the records are classified. */
  lengths: InterviewerLength[];
}

interface ScorecardRecord {
  eventId: string;
  candidateId: string;
  interviewerId: string | null;
  stepId: string | null;
  recommendation: string | null;
  answerWords: number | null;
  submittedAt: Date;
}

export interface InterviewerVolume {
  interviews: number;
  /** Booked slot lengths plus estimated lengths (hoursEstimated of it). Unknown lengths are left out. */
  hours: number;
  /** The part of `hours` that is estimated: interviews held with no booked length, priced at a median booked length. */
  hoursEstimated: number;
  /** Interviews in the window whose length is unknown: no booked length and no booked interview at the stage to estimate from. Counted, left out of hours. */
  hoursUnknown: number;
  /** Interviews in the window recorded by scorecard only (counted, estimated or unknown length, no scorecard owed). */
  recordedByScorecard: number;
  /** Hosted sittings (a lunch, a walk-out: a step that expects no scorecard) this person covered in the window. Outside every other figure. */
  hosted: number;
  reqs: number;
  functions: number;
  /** This person's interviews ÷ everyone's, same window. */
  share: number | null;
}

export interface InterviewerRow {
  interviewerId: string;
  name: string;
  /** Owns at least one open requisition. Drives the default budget. */
  isHiringManager: boolean;
  volume: Record<LoadWindow, InterviewerVolume>;
  booked: {
    next14: { interviews: number; hours: number };
    next28: { interviews: number; hours: number };
    /** Hours per week for the next four weeks, this week first. */
    byWeek: number[];
  };
  reliability: {
    invites: number;
    declined: number;
    tentative: number;
    declineRate: number | null;
    reschedules: number;
    /**
     * Interviews on this person's panel, starting in the date range, that were
     * moved or rebooked (the reschedule report's count). Null (unknown, never
     * 0) when none of this person's interviews falls in a tracked week of the
     * range: every one starts before moves were tracked, or is still upcoming
     * (the report stops at today).
     */
    rescheduled: number | null;
    /** Scheduled interviews whose end passed with no completion recorded and no scorecard filed for them. */
    didNotHappen: number;
  };
  quality: {
    owed: number;
    submitted: number;
    completionRate: number | null;
    latencyMedianHours: number | null;
    withinGoodPct: number | null;
    overBadPct: number | null;
    depthMedianWords: number | null;
    depthSample: number;
    /** yes + strong_yes over decided scorecards. */
    passRate: number | null;
    decided: number;
    /** Other interviewers' pass rate on the same candidates. */
    panelPassRate: number | null;
    /** passRate − panelPassRate. Null below five decided or without a panel to compare to. */
    skew: number | null;
    /** How often the recommendation matched the final outcome, over candidates with one. */
    calibration: number | null;
    calibrationSample: number;
  };
  capacity: {
    budgetHours: number;
    budgetSource: 'default-ic' | 'default-hm';
    /** Mean weekly hours over the last four weeks ÷ budget. Null (unknown, never 0%) when every length in those weeks is unknown. */
    usedPct: number | null;
    /** The hours of the last four weeks behind usedPct (not per week), the part of them that is estimated, and the interviews whose length is unknown (left out of hours4). */
    hours4: number;
    hours4Estimated: number;
    hours4Unknown: number;
    /** Booked hours this week ÷ budget. */
    bookedThisWeekPct: number | null;
    daysSinceLast: number | null;
    kitsActive: string[];
  };
  /** Where this person sits on the period's interview distribution, 0–100. */
  percentile: number | null;
}

export interface FairnessSummary {
  interviewers: number;
  interviews: number;
  top10Share: number | null;
  gini: number | null;
  /** Gini per week for the 12 weeks ending at the period end, oldest first. Null weeks had no interviews. */
  giniTrend: Array<{ weekStart: Date; gini: number | null; interviews: number }>;
  byFunction: Array<{ fn: string; interviews: number; interviewers: number; top10Share: number | null }>;
}

export interface PanelFragility {
  reqId: string;
  reqTitle: string;
  kits: Array<{ kit: string; activeInterviewers: number; names: string[] }>;
  fragile: boolean;
}

export interface ChaseItem {
  interviewerId: string;
  interviewerName: string;
  candidateId: string;
  /** ATS person id when the candidate row has one; the screen resolves the name and the Greenhouse link from the ids. */
  atsCandidateId: string | null;
  reqId: string;
  reqTitle: string;
  recruiterId: string | null;
  recruiterName: string | null;
  kit: string | null;
  endedAt: Date;
  hoursOverdue: number;
  escalate: boolean;
}

export interface LedgerScorecard {
  interviewerId: string;
  interviewerName: string;
  /** Null while the scorecard is still owed. */
  submittedAt: Date | null;
  latencyHours: number | null;
  recommendation: string | null;
}

/**
 * One interview, as a row someone can click into: who sat it, for which
 * candidate and role, how long it was, and where each scorecard stands.
 * Completed interviews from the earliest window any tile reads (the date
 * range, the last four weeks, the twelve-week trend), plus what is booked
 * and what did not happen. Every tile and line on the screen resolves to a
 * subset of these rows.
 */
export interface InterviewLedgerRow {
  eventId: string;
  /** upcoming = still on the calendar; stale = end passed with no completion. */
  status: 'completed' | 'upcoming' | 'stale';
  candidateId: string;
  atsCandidateId: string | null;
  reqId: string;
  reqTitle: string;
  fn: string;
  recruiterId: string | null;
  recruiterName: string | null;
  kit: string | null;
  startedAt: Date;
  endedAt: Date | null;
  /** The booked slot length (truth): null when none was booked. An estimate is never written here; see lengths. */
  durationMin: number | null;
  interviewerIds: string[];
  interviewerNames: string[];
  /** One per interviewer, in interviewerIds order: the length the hours figures count for them, and its basis. */
  lengths: InterviewerLength[];
  /** One per interviewer on a completed interview; empty otherwise. */
  scorecards: LedgerScorecard[];
  /** A scorecard is the only record of it: never scheduled in Greenhouse. Its date is a day, never a time, and its scorecard has no latency. */
  recordedByScorecard: boolean;
  /** Recorded by scorecard and dated by the card's submission, because the card names no interview day. */
  startDatedBySubmission: boolean;
}

/**
 * One hosted sitting someone covered (a lunch, a meet and greet, a walk-out:
 * a step answered "Not an interview (no scorecard)"), held in the date range
 * or the last seven days: the rows behind the Hosted counts.
 */
export interface HostedSittingRow {
  eventId: string;
  candidateId: string;
  atsCandidateId: string | null;
  reqId: string;
  reqNumber: string | null;
  reqTitle: string;
  recruiterName: string | null;
  hiringManagerName: string | null;
  /** The milestone the step is mapped to. */
  stage: CalendarStage;
  kit: string | null;
  startedAt: Date;
  endedAt: Date | null;
  /** The moment the windows read: its end, else its completion record's date, else its start (as an interview is dated here). */
  at: Date;
  /** Who covered it: the panel, or on a booking Greenhouse cancelled, only those who filed a card on it. */
  interviewerIds: string[];
  interviewerNames: string[];
}

export interface OverBudgetAlert {
  interviewerId: string;
  name: string;
  weekStart: Date;
  bookedHours: number;
  budgetHours: number;
  /** Least-loaded people active on the same kits this person is booked for. */
  alternates: Array<{ interviewerId: string; name: string; bookedHours: number; sharedKits: string[] }>;
}

export interface InterviewerLoadReport {
  asOf: Date;
  /** The measurement window: the master date range, capped at today. */
  period: { start: Date; end: Date; days: number };
  org: {
    interviews: Record<LoadWindow, number>;
    /**
     * Interviews held by the Interview Calendar's rule that carry no
     * interviewer, so they sit in nobody's load and in none of the totals
     * above. Without this the page read "none took place" while the
     * calendar listed them. Recruiter screens stay out, as everywhere here.
     */
    noInterviewer: Record<LoadWindow, number>;
    /**
     * Interviews recorded by scorecard only: an interviewer filed a card but
     * nothing was scheduled in Greenhouse. One per unbooked panel, however
     * many of its panelists filed a card. Inside `interviews`, with an
     * estimated or unknown length, outside every scorecard figure.
     */
    recordedByScorecard: Record<LoadWindow, number>;
    /** Interviewer-hours: each panelist's length, summed (booked slots plus estimates). */
    hours: Record<LoadWindow, number>;
    /** The part of `hours` that is estimated. */
    hoursEstimated: Record<LoadWindow, number>;
    /** Interviewer-interviews in the window whose length is unknown (counted, left out of hours). */
    hoursUnknown: Record<LoadWindow, number>;
    activeInterviewers: number;
    scorecardCompletion: number | null;
    latencyMedianHours: number | null;
    /** The scorecards behind latencyMedianHours: interviews ended in the period with a scorecard filed. */
    latencyCount: number;
    overBadPct: number | null;
    bookedNext14Hours: number;
    bookedNext28Hours: number;
    overBudgetThisWeek: number;
    fragileReqs: number;
  };
  interviewers: InterviewerRow[];
  fairness: FairnessSummary;
  fragility: PanelFragility[];
  overBudget: OverBudgetAlert[];
  chase: ChaseItem[];
  /** Scorecards never written on candidates since closed. A rigor signal —
   *  nobody will file one now, so they are counted here, not chased. */
  skippedOnClosed: { count: number; candidateIds: string[] };
  /** The rows behind every tile and line. */
  ledger: InterviewLedgerRow[];
  /**
   * The interviews `org.noInterviewer.period` counts: held in the date range
   * with nobody named, so they sit outside `ledger` (no load, no scorecard
   * owed). Newest first.
   */
  noInterviewerLedger: InterviewLedgerRow[];
  /** The hosted sittings behind every `volume[w].hosted`, newest first. */
  hosted: HostedSittingRow[];
  /** Interview reschedules over the date range: rescheduleReportService. */
  reschedules: RescheduleReport;
  /** The same, without recruiter screens: what the Every interviewer table's Rescheduled column counts. */
  interviewerReschedules: RescheduleReport;
  caveats: string[];
  config: InterviewerLoadConfig;
}

export interface InterviewerLoadInput {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  /** Dimension filters scope the reqs; the date range is the measurement window. */
  filters?: MetricFilters;
  config?: Partial<InterviewerLoadConfig>;
  now?: Date;
  /** The tenant's Greenhouse host for deep links (config.greenhouseAppHost); the report runs in a worker with no access to config. */
  greenhouseAppHost?: string | null;
  /**
   * bookedKitsOf over the whole loaded store, before the source filter
   * (carried for the interview-steps mapping, docs/interview-steps-2026-10-11.md;
   * it no longer drops any card). Omitted, every event given is asked.
   */
  bookedKits?: ReadonlySet<string>;
  /**
   * The whole loaded store's events and candidates (before the source
   * filter), when `events` and `candidates` are a source-filtered slice. The
   * booked-length medians are built from the store only, never from a slice,
   * so one person has one estimated length on every page. Omitted: `events`
   * is the store.
   */
  storeEvents?: Event[];
  storeCandidates?: Candidate[];
}

const POSITIVE = new Set(['yes', 'strong_yes']);
const NEGATIVE = new Set(['no', 'definitely_not']);

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m];
}

/** Gini over non-negative counts. 0 = everyone equal, 1 = one person does everything. */
export function gini(counts: number[]): number | null {
  const xs = counts.filter(c => c >= 0).sort((a, b) => a - b);
  const n = xs.length;
  const total = xs.reduce((a, b) => a + b, 0);
  if (n < 2 || total === 0) return null;
  let weighted = 0;
  for (let i = 0; i < n; i++) weighted += (i + 1) * xs[i];
  return (2 * weighted) / (n * total) - (n + 1) / n;
}

function top10Share(counts: number[]): number | null {
  const xs = [...counts].sort((a, b) => b - a);
  const total = xs.reduce((a, b) => a + b, 0);
  if (xs.length === 0 || total === 0) return null;
  const k = Math.max(1, Math.ceil(xs.length * 0.1));
  return xs.slice(0, k).reduce((a, b) => a + b, 0) / total;
}

function parseMeta(e: Event): Record<string, unknown> {
  if (!e.metadata_json) return {};
  try { return JSON.parse(e.metadata_json) as Record<string, unknown>; } catch { return {}; }
}

function toDate(v: unknown): Date | null {
  if (typeof v !== 'string' || !v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function interviewRecord(e: Event, status: 'completed' | 'scheduled'): InterviewRecord | null {
  const m = parseMeta(e);
  const ids = Array.isArray(m.interviewer_ids) ? (m.interviewer_ids as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  if (ids.length === 0) return null;
  const startedAt = toDate(m.started_at) ?? e.event_at;
  const durationRaw = m.duration_min;
  return {
    eventId: e.event_id,
    candidateId: e.candidate_id,
    reqId: e.req_id,
    kit: typeof m.interview_name === 'string' ? m.interview_name : null,
    stepId: m.gh_interview_id != null ? String(m.gh_interview_id) : null,
    interviewerIds: ids,
    responses: m.responses && typeof m.responses === 'object' ? (m.responses as Record<string, string>) : {},
    rescheduleCount: typeof m.reschedule_count === 'number' ? m.reschedule_count : 0,
    rebookedFrom: typeof m.rebooked_from === 'string' ? m.rebooked_from : null,
    cancelled: status === 'scheduled' && typeof m.cancelled_at === 'string' && m.cancelled_at !== '',
    startedAt,
    endedAt: toDate(m.ended_at) ?? (status === 'completed' ? e.event_at : null),
    durationMin: typeof durationRaw === 'number' && durationRaw >= 0 ? durationRaw : null,
    status,
    recordedByScorecard: false,
    startDatedBySubmission: false,
    lengths: [],
  };
}

function scorecardRecord(e: Event): ScorecardRecord {
  const m = parseMeta(e);
  return {
    eventId: e.event_id,
    candidateId: e.candidate_id,
    interviewerId: typeof m.interviewer_id === 'string' ? m.interviewer_id : null,
    stepId: m.gh_interview_id != null ? String(m.gh_interview_id) : null,
    recommendation: typeof m.overall_recommendation === 'string' ? m.overall_recommendation : null,
    answerWords: typeof m.answer_words === 'number' ? m.answer_words : null,
    submittedAt: e.event_at,
  };
}

/** The event types the report reads. Everything else is dead weight on the wire. */
const LOAD_EVENT_TYPES = new Set<string>([EventType.INTERVIEW_COMPLETED, EventType.INTERVIEW_SCHEDULED, EventType.FEEDBACK_SUBMITTED]);

/**
 * The subset of the dataset the report needs: interview and scorecard
 * events, the candidates they mention, every requisition and user, and the
 * recruiter screens of applications with a scorecard (the page counts no
 * screens, but a screen can own a card, so the pairing reads them). Handing
 * a worker the whole store clones ~350 MB on a large tenant — a third copy
 * beside the page's and the metrics worker's — which is what kills a phone.
 * This is a few percent of that, and the result is identical.
 */
export function slimInterviewerLoadInput(input: InterviewerLoadInput): InterviewerLoadInput {
  // Recruiter screens cross too: they own scorecards in the pairing, and the
  // reschedule report counts every interview, screens included.
  const slim = (allEvents: Event[], allCandidates: Candidate[]) => {
    const events = allEvents.filter(isLoadInput);
    const mentioned = new Set<string>();
    for (const e of events) mentioned.add(e.candidate_id);
    return { events, candidates: allCandidates.filter(c => mentioned.has(c.candidate_id)) };
  };
  const { events, candidates } = slim(input.events, input.candidates);
  // The store crosses only when it is not the rows already given (a source
  // filter is on), and only its interview records: the medians read nothing else.
  if (!input.storeEvents || input.storeEvents === input.events) return { ...input, events, candidates, storeEvents: undefined, storeCandidates: undefined };
  const store = slim(input.storeEvents, input.storeCandidates ?? input.candidates);
  return { ...input, events, candidates, storeEvents: store.events, storeCandidates: store.candidates };
}

/** Interview and scorecard records, recruiter screens included: everything the report reads. */
const isLoadInput = (e: Event) => LOAD_EVENT_TYPES.has(e.event_type) || e.event_type === EventType.SCREEN_COMPLETED;

/**
 * Whether a scorecard is off this page: it answers a step that is no
 * interview (ignored, or hosted: a lunch, a walk-out). Decided by where the
 * calendar's classification put the card, since it pairs a card with a
 * sitting by Greenhouse's step id before the names, and a card can carry a
 * different step name from the sitting it answers:
 * - on an interview sitting (or standing as one): on the page, whatever its name;
 * - on a hosted sitting, or a recorded sitting of an ignored step: off;
 * - on no sitting: off when it names the step of an ignored or hosted record
 *   of the same application (a card the matching gave an ignored sitting,
 *   which the classification drops with it), or when its own step name is one.
 * With no ignored or hosted step, no card is off: the sets stay empty and
 * no name is either.
 */
function offPageCardsOf(
  classification: Pick<ReturnType<typeof classifyInterviewSittings>, 'sittings' | 'hostedSittings' | 'ignoredEvents'>,
  steps: InterviewerLoadConfig['interviewSteps'],
): (card: Event) => boolean {
  const onInterview = new Set<string>();
  for (const s of classification.sittings) {
    if (s.scorecards) for (const c of s.scorecards.values()) if (c) onInterview.add(c.eventId);
  }
  const off = new Set<string>();
  for (const s of classification.hostedSittings) {
    if (s.scorecards) for (const c of s.scorecards.values()) if (c) off.add(c.eventId);
  }
  // Ignored and hosted records: a recorded sitting's own card, and the
  // application's step of every dropped interview record.
  const droppedSteps = new Set<string>();
  for (const e of classification.ignoredEvents) {
    if (e.event_type === EventType.FEEDBACK_SUBMITTED) { off.add(e.event_id); continue; }
    const step = parseMeta(e).gh_interview_id;
    if (step != null) droppedSteps.add(`${e.candidate_id}#${String(step)}`);
  }
  return card => {
    if (off.has(card.event_id)) return true;
    if (onInterview.has(card.event_id)) return false;
    if (!droppedSteps.size) return isNoScorecardStepEvent(card, steps);
    const step = parseMeta(card).gh_interview_id;
    if (step != null && droppedSteps.has(`${card.candidate_id}#${String(step)}`)) return true;
    return isNoScorecardStepEvent(card, steps);
  };
}

export function computeInterviewerLoad(input: InterviewerLoadInput): InterviewerLoadReport {
  const config: InterviewerLoadConfig = { ...DEFAULT_INTERVIEWER_LOAD_CONFIG, ...(input.config ?? {}) };
  const now = input.now ?? new Date();
  const caveats: string[] = [];

  // ── Scope: the reqs the master dimension filters allow ────────────────
  const filters = input.filters;
  const reqById = new Map<string, Requisition>();
  for (const r of input.requisitions) {
    if (filters && !reqMatchesFilters(r, { ...filters, dateRange: { startDate: new Date(0), endDate: new Date(8.64e15) } })) continue;
    reqById.set(r.req_id, r);
  }
  const openReqs = [...reqById.values()].filter(isOpenReq);
  const hmIds = new Set(openReqs.map(r => r.hiring_manager_id).filter((x): x is string => !!x));
  const userById = new Map(input.users.map(u => [u.user_id, u]));
  const nameOf = (id: string) => userById.get(id)?.name ?? id;

  // ── The calendar's classification of the store ────────────────────────
  // Run before the records so a scorecard is this page's by where the
  // calendar put it, not by the step name on the card (see below).
  const storeEvents = input.storeEvents ?? input.events;
  const storeCandidates = input.storeCandidates ?? input.candidates;
  const classifiedCandidates = new Set<string>();
  for (const e of storeEvents) if (isLoadInput(e)) classifiedCandidates.add(e.candidate_id);
  const storeCandidateById = new Map<string, Candidate>();
  for (const c of storeCandidates) if (classifiedCandidates.has(c.candidate_id)) storeCandidateById.set(c.candidate_id, c);
  const storeClassification = classifyInterviewSittings(
    storeEvents, id => storeCandidateById.get(id), now, config.staleScheduledHours,
    { countScorecardOnly: config.countScorecardOnlyInterviews, timezone: config.timezone, interviewSteps: config.interviewSteps, bookedKits: config.countScorecardOnlyInterviews ? input.bookedKits ?? bookedKitsOf(storeEvents) : undefined },
  );
  const isOffPageCard = offPageCardsOf(storeClassification, config.interviewSteps);

  // ── Records ───────────────────────────────────────────────────────────
  const completed: InterviewRecord[] = [];
  // Every booking; the ones the calendar calls held move to `completed` below.
  const bookings: InterviewRecord[] = [];
  const scorecards: ScorecardRecord[] = [];
  for (const e of input.events) {
    if (!reqById.has(e.req_id)) continue;
    // A step the admin ignored is off the page with its card, as the calendar
    // drops it; a hosted one (a lunch) is no interview either: no load, no
    // card owed or filed. Its held sittings are tallied apart, below. An
    // interview record goes by its own step; a card by the sitting the
    // calendar gave it (offPageCardsOf).
    if (e.event_type === EventType.FEEDBACK_SUBMITTED ? isOffPageCard(e) : isNoScorecardStepEvent(e, config.interviewSteps)) continue;
    if (e.event_type === EventType.INTERVIEW_COMPLETED) {
      const r = interviewRecord(e, 'completed'); if (r) completed.push(r);
    } else if (e.event_type === EventType.INTERVIEW_SCHEDULED) {
      const r = interviewRecord(e, 'scheduled'); if (r) bookings.push(r);
    } else if (e.event_type === EventType.FEEDBACK_SUBMITTED) {
      scorecards.push(scorecardRecord(e));
    }
  }
  const periodEnd = filters?.dateRange?.endDate && filters.dateRange.endDate < now ? filters.dateRange.endDate : now;
  const periodStart = filters?.dateRange?.startDate ?? subDays(periodEnd, DEFAULT_PERIOD_DAYS);
  const period = { start: periodStart, end: periodEnd, days: Math.max(1, calendarDays(periodEnd, periodStart)) };
  const inPeriod = (d: Date) => d >= periodStart && d <= periodEnd;
  const inLast7 = (d: Date) => d >= subDays(now, 7) && d <= now;
  const inWin = (d: Date, w: LoadWindow) => (w === 'period' ? inPeriod(d) : inLast7(d));
  const inWindow = (d: Date, days: number) => d >= subDays(now, days) && d <= now;
  /** Booked load ahead reads booked slot lengths only: nothing ahead is estimated. */
  const bookedHoursOf = (r: InterviewRecord) => (r.durationMin ?? 0) / 60;

  // Scorecards per application, for the rest of the panel's verdicts.
  const cardsByCandidate = new Map<string, ScorecardRecord[]>();
  for (const c of scorecards) {
    const list = cardsByCandidate.get(c.candidateId); if (list) list.push(c); else cardsByCandidate.set(c.candidateId, [c]);
  }
  // Only the candidates an interview or scorecard mentions are looked up —
  // a few thousand, not the tenant's 200k. Indexing every candidate cost
  // ~60 MB of transient heap on a large tenant, inside a worker that
  // already holds a full copy of the dataset.
  const mentioned = new Set<string>();
  for (const r of completed) mentioned.add(r.candidateId);
  for (const r of bookings) mentioned.add(r.candidateId);
  for (const c of scorecards) mentioned.add(c.candidateId);
  // Recruiter screens and bookings with no panel: the reschedule report links their candidates too.
  for (const e of input.events) {
    if ((e.event_type === EventType.SCREEN_COMPLETED || e.event_type === EventType.INTERVIEW_SCHEDULED) && reqById.has(e.req_id)) mentioned.add(e.candidate_id);
  }
  const candidateById = new Map<string, Candidate>();
  const outcomeOf = new Map<string, 'hired' | 'rejected'>();
  for (const c of input.candidates) {
    if (!mentioned.has(c.candidate_id)) continue;
    candidateById.set(c.candidate_id, c);
    if (isEffectiveHire(c)) outcomeOf.set(c.candidate_id, 'hired');
    else if (c.rejected_at || c.disposition === CandidateDisposition.Rejected) outcomeOf.set(c.candidate_id, 'rejected');
  }

  // Which card backs which interview: the Interview Calendar's pairing, the
  // one Activity reads too. Same application, same interviewer, same step
  // when both record one, filed after the interview started (or up to 24 hours
  // before), and one interview per card. Recruiter screens go into the
  // pairing, since one can own a card, but stay off this page's counts.
  //
  // One classification of the whole store (R7): the rule works per
  // application, so the in-scope reqs' (and, under a source filter, the
  // slice's) sittings are the store's for those applications, and the
  // booked-length medians are built from the same sittings, never a slice.
  // (The store's classification itself runs first, above the records: it
  // decides which scorecards are this page's.)
  const storeSittings = storeClassification.sittings;
  const lengthMedians = bookedLengthMedians(storeSittings, interviewPersonKeyOf(input.users));
  const sliceCandidates = storeEvents === input.events ? null : new Set(input.events.map(e => e.candidate_id));
  const inScope = (s: ClassifiedSitting) => reqById.has(s.reqId) && (!sliceCandidates || sliceCandidates.has(s.candidateId));
  const classified: ClassifiedSitting[] = storeSittings.filter(inScope);
  // Hosted sittings the calendar calls held, with someone named on them
  // (recruiter screens stay off this page). On a booking Greenhouse
  // cancelled, only a panelist who filed a card is known to have covered it,
  // as for a held interview. Dated the way this page dates an interview.
  const hostedHeld: Array<{ sitting: ClassifiedSitting; ids: string[]; at: Date }> = [];
  for (const sitting of storeClassification.hostedSittings) {
    if (!inScope(sitting) || !isHeldStatus(sitting.status) || sitting.event.event_type === EventType.SCREEN_COMPLETED) continue;
    const ids = sitting.cancelledAt && !sitting.completed ? sitting.interviewerIds.filter(id => sitting.scorecards?.get(id)) : sitting.interviewerIds;
    if (ids.length === 0) continue;
    hostedHeld.push({ sitting, ids, at: sitting.endedAt ?? (sitting.completed ? sitting.event.event_at : sitting.startedAt) });
  }
  const pairings = new Map<string, Map<string, InterviewScorecard | null>>();
  // Held with nobody named. Recruiter screens are told apart by the record's
  // type, the same rule as LOAD_EVENT_TYPES above, not by the stage the
  // calendar files it at (a screen record can carry an Onsite stage).
  const noInterviewer: InterviewRecord[] = [];
  // The stage the calendar places each record at (its length is a median at that stage).
  const stageOf = new Map<string, CalendarStage>();
  // Bookings the calendar calls held: a panelist's card was filed against the
  // slot, never marked done. The value is the panel it credits: the whole
  // panel, except on a booking Greenhouse cancelled, where only a panelist
  // who filed a card is known to have sat it.
  const heldIds = new Map<string, string[] | null>();
  // Held recruiter screens: off this page, and never "did not happen".
  const heldScreenIds = new Set<string>();
  // Scorecard-only sittings, one list per panel: the same application, stage
  // and interview step (or, with no step, the same day and kit).
  const recordedPanels = new Map<string, ClassifiedSitting[]>();
  // A second card on a held interview (someone off the booked panel, a
  // shadow or a swapped-in interviewer, filing for the same step) is that
  // interview's write-up, not a second interview recorded by scorecard only:
  // the HM analytics' rule (shadowRecordedOf), so the two pages count one.
  const shadows = shadowRecordedOf(storeSittings);
  for (const sitting of classified) {
    if (shadows.has(sitting)) continue;
    stageOf.set(sitting.event.event_id, sitting.stage);
    if (sitting.scorecards) pairings.set(sitting.event.event_id, sitting.scorecards);
    // Recorded by scorecard alone: gathered into panels below. A recorded
    // recruiter screen (the calendar files the card at SCREEN) stays off
    // this page like every other screen: it is in no count, caveat, kit,
    // fairness or fragility figure here.
    if (sitting.status === 'recorded') {
      if (sitting.stage === 'SCREEN') continue;
      const key = sitting.stepId
        ? `${sitting.candidateId}|${sitting.stage}#${sitting.stepId}`
        : `${sitting.candidateId}|${sitting.stage}|${format(sitting.startedAt, 'yyyy-MM-dd')}|${(sitting.kit ?? '').trim().toLowerCase()}`;
      const panel = recordedPanels.get(key);
      if (panel) panel.push(sitting); else recordedPanels.set(key, [sitting]);
      continue;
    }
    // Held, with a panel: it took place. Its booking becomes a completed
    // interview below. A held booking at the Screen stage is a recruiter
    // screen Greenhouse never marked done (marked done, the sync writes it as
    // a screen record, which this page never counts): it stays off every
    // count here, but it is not "did not happen" either.
    if (sitting.status === 'held' && sitting.interviewerIds.length > 0 && sitting.event.event_type === EventType.INTERVIEW_SCHEDULED) {
      if (sitting.stage === 'SCREEN') heldScreenIds.add(sitting.event.event_id);
      else heldIds.set(sitting.event.event_id, sitting.cancelledAt ? sitting.interviewerIds.filter(id => sitting.scorecards?.get(id)) : null);
      continue;
    }
    if (sitting.interviewerIds.length === 0 && isHeldStatus(sitting.status) && sitting.event.event_type !== EventType.SCREEN_COMPLETED) {
      noInterviewer.push({
        eventId: sitting.event.event_id,
        candidateId: sitting.candidateId,
        reqId: sitting.reqId,
        kit: sitting.kit,
        stepId: sitting.stepId,
        interviewerIds: [],
        responses: {},
        rescheduleCount: sitting.rescheduleCount,
        rebookedFrom: sitting.reschedule.rebookedFrom,
        cancelled: false,
        startedAt: sitting.startedAt,
        // Dated the way this page dates an interview: its end, else the
        // completion record's date, else its start.
        endedAt: sitting.endedAt ?? (sitting.completed ? sitting.event.event_at : null),
        durationMin: sitting.durationMin,
        status: 'completed',
        recordedByScorecard: false,
        startDatedBySubmission: false,
        lengths: [],
      });
    }
  }

  // A panel recorded by scorecard alone is one completed interview, however
  // many of its panelists filed a card (R2: two cards for one unbooked
  // interview are one interview), the way a booked panel is one booking.
  // Each panelist is credited with it; it is keyed by its earliest card's
  // event, and its pairing holds every panelist's card. No end, no length
  // (none was recorded); its day is a date.
  for (const members of recordedPanels.values()) {
    // A card that names its interview day dates the panel before one dated by its submission.
    members.sort((a, b) => Number(a.datedBy === 'submission') - Number(b.datedBy === 'submission') || a.startedAt.getTime() - b.startedAt.getTime() || a.event.event_id.localeCompare(b.event.event_id));
    const first = members[0];
    const cards = new Map<string, InterviewScorecard | null>();
    for (const m of members) for (const id of m.interviewerIds) if (!cards.has(id)) cards.set(id, m.scorecards?.get(id) ?? null);
    pairings.set(first.event.event_id, cards);
    completed.push({
      eventId: first.event.event_id,
      candidateId: first.candidateId,
      reqId: first.reqId,
      kit: members.find(m => m.kit)?.kit ?? null,
      stepId: first.stepId,
      interviewerIds: [...cards.keys()],
      responses: {},
      rescheduleCount: 0,
      rebookedFrom: null,
      cancelled: false,
      startedAt: first.startedAt,
      endedAt: null,
      durationMin: null,
      status: 'completed',
      recordedByScorecard: true,
      startDatedBySubmission: first.datedBy === 'submission',
      lengths: [],
    });
  }

  // A held booking is a completed interview with its slot: counted, owed and
  // timed like one, never "did not happen". It leaves the bookings, so it is
  // one invite, not two. A cancelled one keeps its cancellation and credits
  // only the panelists whose card says they sat it: the rest are not owed a
  // card, chased, or given its hours.
  const completedIds = new Set(completed.map(r => r.eventId));
  for (const r of bookings) {
    if (!heldIds.has(r.eventId) || completedIds.has(r.eventId)) continue;
    const panel = heldIds.get(r.eventId);
    completed.push({ ...r, status: 'completed', interviewerIds: panel ?? r.interviewerIds });
  }
  const scheduled = bookings.filter(r => !heldIds.has(r.eventId));
  for (const r of completed) completedIds.add(r.eventId);
  // Scheduled rows past their end with no completion and no scorecard filed
  // for them: they did not happen.
  const stale = scheduled.filter(r => !completedIds.has(r.eventId) && !heldScreenIds.has(r.eventId) && r.endedAt !== null && differenceInHours(now, r.endedAt) >= config.staleScheduledHours);
  // A booking Greenhouse cancelled is not on the calendar, whatever its date.
  const upcoming = scheduled.filter(r => !completedIds.has(r.eventId) && !r.cancelled && r.startedAt > now);
  // A cancelled booking that was rebooked lives on in its rebooking, which
  // carries its reschedule count: count the interview once.
  const superseded = new Set<string>();
  for (const r of [...completed, ...scheduled]) if (r.rebookedFrom) superseded.add(r.rebookedFrom);

  // How long each interview took for each person on it. A completed one:
  // its slot, else the person's median booked length at the stage, else the
  // org's, else unknown. One the calendar cannot place (a CSV's raw stage
  // name) has its slot or nothing. A booking ahead or lapsed: its slot only.
  const lengthOf = (r: InterviewRecord, interviewerId: string, estimate: boolean): InterviewerLength => {
    const stage = stageOf.get(r.eventId) ?? null;
    if (stage && estimate) {
      const est = interviewMinutes({ stage, durationMin: r.durationMin }, interviewerId, lengthMedians);
      return { interviewerId, minutes: est.minutes, basis: est.basis, n: est.n, stage, basisText: lengthBasisText(est) };
    }
    const slot = r.durationMin !== null && Number.isFinite(r.durationMin) && r.durationMin > 0 ? r.durationMin : null;
    // (The words for a slot or an unknown length never read the stage.)
    return slot === null
      ? { interviewerId, minutes: null, basis: 'none', n: 0, stage, basisText: lengthBasisText({ minutes: null, basis: 'none', n: 0, stage: stage ?? 'ONSITE' }) }
      : { interviewerId, minutes: slot, basis: 'slot', n: 1, stage, basisText: lengthBasisText({ minutes: slot, basis: 'slot', n: 1, stage: stage ?? 'ONSITE' }) };
  };
  for (const r of completed) r.lengths = r.interviewerIds.map(id => lengthOf(r, id, true));
  for (const r of scheduled) r.lengths = r.interviewerIds.map(id => lengthOf(r, id, false));
  const lengthFor = (r: InterviewRecord, interviewerId: string): InterviewerLength | null => r.lengths.find(l => l.interviewerId === interviewerId) ?? null;
  /** Hours, estimated hours and unknown lengths over records, for one person or (no id) every panelist. */
  const sumHours = (records: InterviewRecord[], interviewerId?: string) => {
    let minutes = 0;
    let estimated = 0;
    let unknown = 0;
    for (const r of records) {
      const ls = interviewerId === undefined ? r.lengths : [lengthFor(r, interviewerId)];
      for (const l of ls) {
        if (!l || l.minutes === null) { unknown++; continue; }
        minutes += l.minutes;
        if (isEstimatedLength(l)) estimated += l.minutes;
      }
    }
    return { hours: minutes / 60, estimated: estimated / 60, unknown };
  };
  const round1 = (n: number) => Math.round(n * 10) / 10;

  const scorecardById = new Map(scorecards.map(c => [c.eventId, c]));
  const findCard = (r: InterviewRecord, interviewerId: string): ScorecardRecord | null => {
    const card = pairings.get(r.eventId)?.get(interviewerId);
    return card ? scorecardById.get(card.eventId) ?? null : null;
  };

  // ── Reschedules: the same sittings, over the date range ───────────────
  let rebooksTrackedSince: Date | null = null;
  for (const e of input.events) {
    if (!isCancelledBooking(e)) continue;
    const at = toDate(parseMeta(e).cancelled_at);
    if (at && (!rebooksTrackedSince || at < rebooksTrackedSince)) rebooksTrackedSince = at;
  }
  // A recorded sitting was never booked, so it is not in any booked
  // denominator and gives nobody a bucket (unknown stays unknown, never 0).
  const bookedSittings = classified.filter(sitting => sitting.status !== 'recorded');
  const reschedules = buildRescheduleReport({
    sittings: bookedSittings,
    requisitions: [...reqById.values()],
    users: input.users,
    atsCandidateIdOf: id => candidateById.get(id)?.ats_candidate_id ?? null,
    period: { start: periodStart, end: periodEnd },
    now,
    rebooksTrackedSince,
  });
  // The Every interviewer row counts interviews, not recruiter screens
  // (LOAD_EVENT_TYPES), so its Rescheduled column reads the same population:
  // the sittings without screens. Only a person with an interview in a
  // tracked week has a bucket; anyone else's count is unknown, not 0.
  const interviewerReschedules = buildRescheduleReport({
    sittings: bookedSittings.filter(sitting => sitting.event.event_type !== EventType.SCREEN_COMPLETED),
    requisitions: [...reqById.values()],
    users: input.users,
    atsCandidateIdOf: id => candidateById.get(id)?.ats_candidate_id ?? null,
    period: { start: periodStart, end: periodEnd },
    now,
    rebooksTrackedSince,
  });
  const rescheduledBy = new Map(interviewerReschedules.by.interviewer.map(b => [b.key, b.rescheduled]));

  // ── Per interviewer ───────────────────────────────────────────────────
  const ids = new Set<string>();
  for (const r of [...completed, ...scheduled]) for (const id of r.interviewerIds) ids.add(id);
  for (const c of scorecards) if (c.interviewerId) ids.add(c.interviewerId);
  // Each person's hosted sittings, once: the windows below read only theirs.
  const hostedAtBy = new Map<string, Date[]>();
  for (const h of hostedHeld) {
    for (const id of h.ids) {
      ids.add(id);
      const list = hostedAtBy.get(id); if (list) list.push(h.at); else hostedAtBy.set(id, [h.at]);
    }
  }

  const totalByWindow: Record<LoadWindow, number> = { period: 0, last7: 0 };
  for (const r of completed) for (const w of LOAD_WINDOWS) if (inWin(r.endedAt ?? r.startedAt, w)) totalByWindow[w] += r.interviewerIds.length;

  const thisWeek = startOfWeek(now);
  const rows: InterviewerRow[] = [];
  for (const id of ids) {
    const mine = completed.filter(r => r.interviewerIds.includes(id));
    const mineScheduled = upcoming.filter(r => r.interviewerIds.includes(id));
    const isHiringManager = hmIds.has(id);

    const volume = {} as Record<LoadWindow, InterviewerVolume>;
    for (const w of LOAD_WINDOWS) {
      const inW = mine.filter(r => inWin(r.endedAt ?? r.startedAt, w));
      // Booked slots plus estimates; an unknown length is counted, never 0 h.
      const sum = sumHours(inW, id);
      volume[w] = {
        interviews: inW.length,
        hours: round1(sum.hours),
        hoursEstimated: round1(sum.estimated),
        hoursUnknown: sum.unknown,
        recordedByScorecard: inW.filter(r => r.recordedByScorecard).length,
        hosted: (hostedAtBy.get(id) ?? []).reduce((n, at) => n + (inWin(at, w) ? 1 : 0), 0),
        reqs: new Set(inW.map(r => r.reqId)).size,
        functions: new Set(inW.map(r => reqById.get(r.reqId)?.function ?? null).filter(Boolean)).size,
        share: totalByWindow[w] > 0 ? inW.length / totalByWindow[w] : null,
      };
    }

    const byWeek = [0, 0, 0, 0];
    for (const r of mineScheduled) {
      const idx = Math.floor(calendarDays(r.startedAt, thisWeek) / 7);
      if (idx >= 0 && idx < 4) byWeek[idx] += bookedHoursOf(r);
    }
    const next = (days: number) => {
      const xs = mineScheduled.filter(r => r.startedAt <= addWeeks(now, days / 7));
      return { interviews: xs.length, hours: Math.round(xs.reduce((s, r) => s + bookedHoursOf(r), 0) * 10) / 10 };
    };

    // Reliability, over the period's invites plus what is still on the calendar.
    const invites = [...mine, ...scheduled.filter(r => r.interviewerIds.includes(id))].filter(r => inPeriod(r.startedAt) || r.startedAt > now);
    const responded = invites.filter(r => r.responses[id]);
    const declined = responded.filter(r => r.responses[id] === 'declined').length;
    const tentative = responded.filter(r => r.responses[id] === 'tentative').length;
    const reschedules = invites.filter(r => !superseded.has(r.eventId)).reduce((s, r) => s + r.rescheduleCount, 0);
    const didNotHappen = stale.filter(r => r.interviewerIds.includes(id) && inPeriod(r.startedAt)).length;

    // Quality, over the period's interviews this person sat. An interview
    // recorded by its scorecard owes nothing: no booking set a clock for the
    // card, so it is neither owed nor submitted and has no latency.
    const owedList = mine.filter(r => inPeriod(r.endedAt ?? r.startedAt) && !r.recordedByScorecard);
    const latencies: number[] = [];
    const depths: number[] = [];
    let submitted = 0;
    let decided = 0;
    let positive = 0;
    let panelDecided = 0;
    let panelPositive = 0;
    let calibrated = 0;
    let calibrationSample = 0;
    for (const r of owedList) {
      const card = findCard(r, id);
      if (!card) continue;
      submitted++;
      const ended = r.endedAt ?? r.startedAt;
      latencies.push(Math.max(0, (card.submittedAt.getTime() - ended.getTime()) / 3600000));
      if (card.answerWords !== null) depths.push(card.answerWords);
      const rec = card.recommendation;
      if (rec && (POSITIVE.has(rec) || NEGATIVE.has(rec))) {
        decided++;
        if (POSITIVE.has(rec)) positive++;
        // The rest of the panel on this candidate.
        for (const other of cardsByCandidate.get(r.candidateId) ?? []) {
          if (other.interviewerId === id || !other.recommendation) continue;
          if (POSITIVE.has(other.recommendation) || NEGATIVE.has(other.recommendation)) {
            panelDecided++;
            if (POSITIVE.has(other.recommendation)) panelPositive++;
          }
        }
        const outcome = outcomeOf.get(r.candidateId);
        if (outcome) {
          calibrationSample++;
          if ((outcome === 'hired' && POSITIVE.has(rec)) || (outcome === 'rejected' && NEGATIVE.has(rec))) calibrated++;
        }
      }
    }
    const passRate = decided > 0 ? positive / decided : null;
    const panelPassRate = panelDecided > 0 ? panelPositive / panelDecided : null;

    // Capacity.
    const last28 = sumHours(mine.filter(r => inWindow(r.endedAt ?? r.startedAt, 28)), id);
    const hoursPerWeek4 = last28.hours / 4;
    const budgetHours = isHiringManager ? config.budgetHoursHm : config.budgetHoursIc;
    const lastAt = mine.reduce<Date | null>((m, r) => { const d = r.endedAt ?? r.startedAt; return d <= now && (!m || d > m) ? d : m; }, null);
    const kitCounts = new Map<string, number>();
    for (const r of mine) {
      if (!r.kit || !inWindow(r.endedAt ?? r.startedAt, config.kitWindowDays)) continue;
      kitCounts.set(r.kit, (kitCounts.get(r.kit) ?? 0) + 1);
    }
    const kitsActive = [...kitCounts.entries()].filter(([, n]) => n >= config.kitActiveMinInterviews).map(([k]) => k).sort();

    rows.push({
      interviewerId: id,
      name: nameOf(id),
      isHiringManager,
      volume,
      booked: { next14: next(14), next28: next(28), byWeek: byWeek.map(h => Math.round(h * 10) / 10) },
      reliability: {
        invites: responded.length,
        declined,
        tentative,
        declineRate: responded.length > 0 ? declined / responded.length : null,
        reschedules,
        rescheduled: rescheduledBy.get(id) ?? null,
        didNotHappen,
      },
      quality: {
        owed: owedList.length,
        submitted,
        completionRate: owedList.length > 0 ? submitted / owedList.length : null,
        latencyMedianHours: median(latencies),
        withinGoodPct: latencies.length > 0 ? latencies.filter(h => h <= config.latencyGoodHours).length / latencies.length : null,
        overBadPct: latencies.length > 0 ? latencies.filter(h => h > config.latencyBadHours).length / latencies.length : null,
        depthMedianWords: median(depths),
        depthSample: depths.length,
        passRate,
        decided,
        panelPassRate,
        skew: passRate !== null && panelPassRate !== null && decided >= 5 ? passRate - panelPassRate : null,
        calibration: calibrationSample > 0 ? calibrated / calibrationSample : null,
        calibrationSample,
      },
      capacity: {
        budgetHours,
        budgetSource: isHiringManager ? 'default-hm' : 'default-ic',
        // Every length in the four weeks unknown: budget use is unknown, never 0%.
        usedPct: budgetHours > 0 && !(last28.hours === 0 && last28.unknown > 0) ? hoursPerWeek4 / budgetHours : null,
        hours4: round1(last28.hours),
        hours4Estimated: round1(last28.estimated),
        hours4Unknown: last28.unknown,
        bookedThisWeekPct: budgetHours > 0 ? byWeek[0] / budgetHours : null,
        daysSinceLast: lastAt ? calendarDays(now, lastAt) : null,
        kitsActive,
      },
      percentile: null,
    });
  }

  // Only people with something to say in this window: an interview in the
  // period or the last week, something booked, a scorecard owed, or a
  // hosted sitting covered. Everyone
  // who ever sat a panel would otherwise be a row of zeros — 900+ on a large
  // tenant — and the payload travels to the page and into the snapshot cache.
  const interviewing = (r: InterviewerRow) => r.volume.period.interviews > 0 || r.volume.last7.interviews > 0 || r.booked.next28.interviews > 0 || r.quality.owed > 0;
  const kept = rows.filter(r => interviewing(r) || r.volume.period.hosted > 0 || r.volume.last7.hosted > 0);
  rows.length = 0; rows.push(...kept);
  // Who counts on a panel: a row kept only for a lunch or greet it covered
  // moves no panel or cover figure.
  const panelRows = rows.filter(interviewing);

  // Percentile on the period's interviews, among people with at least one.
  const active90 = rows.filter(r => r.volume.period.interviews > 0);
  const sorted90 = [...active90].sort((a, b) => a.volume.period.interviews - b.volume.period.interviews);
  for (const r of active90) {
    const below = sorted90.filter(x => x.volume.period.interviews < r.volume.period.interviews).length;
    r.percentile = Math.round((below / sorted90.length) * 100);
  }
  rows.sort((a, b) => b.volume.period.interviews - a.volume.period.interviews || a.name.localeCompare(b.name));

  // ── Fairness ──────────────────────────────────────────────────────────
  const counts90 = active90.map(r => r.volume.period.interviews);
  const giniTrend: FairnessSummary['giniTrend'] = [];
  const trendAnchor = startOfWeek(periodEnd);
  for (let w = 12; w >= 1; w--) {
    const ws = addWeeks(trendAnchor, -w);
    const we = addWeeks(ws, 1);
    const per = new Map<string, number>();
    let n = 0;
    for (const r of completed) {
      const d = r.endedAt ?? r.startedAt;
      if (d < ws || d >= we) continue;
      for (const id of r.interviewerIds) { per.set(id, (per.get(id) ?? 0) + 1); n++; }
    }
    giniTrend.push({ weekStart: ws, gini: gini([...per.values()]), interviews: n });
  }
  const byFnMap = new Map<string, Map<string, number>>();
  for (const r of completed) {
    if (!inPeriod(r.endedAt ?? r.startedAt)) continue;
    const fn = reqById.get(r.reqId)?.function ?? 'Unknown';
    const per = byFnMap.get(fn) ?? new Map<string, number>();
    for (const id of r.interviewerIds) per.set(id, (per.get(id) ?? 0) + 1);
    byFnMap.set(fn, per);
  }
  const byFunction = [...byFnMap.entries()].map(([fn, per]) => {
    const xs = [...per.values()];
    return { fn, interviews: xs.reduce((a, b) => a + b, 0), interviewers: xs.length, top10Share: top10Share(xs) };
  }).sort((a, b) => b.interviews - a.interviews);
  const fairness: FairnessSummary = {
    interviewers: active90.length,
    interviews: counts90.reduce((a, b) => a + b, 0),
    top10Share: top10Share(counts90),
    gini: gini(counts90),
    giniTrend,
    byFunction,
  };

  // ── Panel fragility: per open req, per kit, who is active on it ────────
  const activeOnKit = new Map<string, InterviewerRow[]>();
  for (const r of panelRows) for (const k of r.capacity.kitsActive) {
    const list = activeOnKit.get(k); if (list) list.push(r); else activeOnKit.set(k, [r]);
  }
  const kitsByReq = new Map<string, Set<string>>();
  for (const r of [...completed, ...scheduled]) {
    if (!r.kit || !openReqs.some(q => q.req_id === r.reqId)) continue;
    if (!inPeriod(r.startedAt) && r.startedAt <= now) continue;
    const set = kitsByReq.get(r.reqId) ?? new Set<string>();
    set.add(r.kit);
    kitsByReq.set(r.reqId, set);
  }
  const fragility: PanelFragility[] = [];
  for (const req of openReqs) {
    const kits = [...(kitsByReq.get(req.req_id) ?? [])].sort().map(kit => {
      const people = activeOnKit.get(kit) ?? [];
      return { kit, activeInterviewers: people.length, names: people.map(p => p.name) };
    });
    if (kits.length === 0) continue;
    fragility.push({ reqId: req.req_id, reqTitle: req.req_title ?? req.req_id, kits, fragile: kits.some(k => k.activeInterviewers < config.kitActiveMinInterviews) });
  }
  fragility.sort((a, b) => Number(b.fragile) - Number(a.fragile) || (a.reqTitle ?? '').localeCompare(b.reqTitle ?? ''));

  // ── Coordinator: over budget this week, and who could absorb it ────────
  const overBudget: OverBudgetAlert[] = [];
  for (const r of rows) {
    const booked = r.booked.byWeek[0];
    if (booked <= r.capacity.budgetHours) continue;
    const myKits = new Set(upcoming.filter(x => x.interviewerIds.includes(r.interviewerId) && calendarDays(x.startedAt, thisWeek) < 7).map(x => x.kit).filter((k): k is string => !!k));
    const alternates = panelRows
      .filter(o => o.interviewerId !== r.interviewerId && o.capacity.kitsActive.some(k => myKits.has(k)))
      .map(o => ({ interviewerId: o.interviewerId, name: o.name, bookedHours: o.booked.byWeek[0], sharedKits: o.capacity.kitsActive.filter(k => myKits.has(k)) }))
      .sort((a, b) => a.bookedHours - b.bookedHours || b.sharedKits.length - a.sharedKits.length)
      .slice(0, 3);
    overBudget.push({ interviewerId: r.interviewerId, name: r.name, weekStart: thisWeek, bookedHours: booked, budgetHours: r.capacity.budgetHours, alternates });
  }
  overBudget.sort((a, b) => (b.bookedHours - b.budgetHours) - (a.bookedHours - a.budgetHours));

  // ── Scorecard chasing list ─────────────────────────────────────────────
  // Only candidates still in play are chased. A scorecard skipped on a
  // candidate since closed is a calibration miss worth counting, never a
  // to-do anyone will act on.
  const chase: ChaseItem[] = [];
  const skippedIds = new Set<string>();
  let skippedCount = 0;
  for (const r of completed) {
    // Its card is the record: nothing to chase, nothing skipped.
    if (r.recordedByScorecard) continue;
    const ended = r.endedAt ?? r.startedAt;
    if (!inPeriod(ended)) continue;
    const hours = differenceInHours(now, ended);
    if (hours < config.chaseAfterHours) continue;
    const req = reqById.get(r.reqId);
    const cand = candidateById.get(r.candidateId);
    const closed = !!cand && (cand.disposition !== CandidateDisposition.Active || !!cand.hired_at);
    const recruiterId = req?.recruiter_id ?? null;
    for (const id of r.interviewerIds) {
      if (findCard(r, id)) continue;
      if (closed) { skippedCount++; skippedIds.add(r.candidateId); continue; }
      chase.push({
        interviewerId: id,
        interviewerName: nameOf(id),
        candidateId: r.candidateId,
        atsCandidateId: cand?.ats_candidate_id ?? null,
        reqId: r.reqId,
        reqTitle: req?.req_title ?? r.reqId,
        recruiterId,
        recruiterName: recruiterId ? (userById.get(recruiterId)?.name ?? null) : null,
        kit: r.kit,
        endedAt: ended,
        hoursOverdue: hours - config.chaseAfterHours,
        escalate: hours >= config.escalateAfterHours,
      });
    }
  }
  chase.sort((a, b) => b.hoursOverdue - a.hoursOverdue);
  const skippedOnClosed = { count: skippedCount, candidateIds: Array.from(skippedIds) };

  // ── Ledger: the rows behind the tiles ─────────────────────────────────
  // Completed interviews back to the earliest date any tile reads: the date
  // range, the trailing four weeks (budget use) and the twelve-week trend.
  const ledgerStart = [periodStart, subDays(now, 28), addWeeks(trendAnchor, -12)].reduce((a, b) => (a < b ? a : b));
  const ledgerRow = (r: InterviewRecord, status: InterviewLedgerRow['status']): InterviewLedgerRow => {
    const req = reqById.get(r.reqId);
    const cand = candidateById.get(r.candidateId);
    const recruiterId = req?.recruiter_id ?? null;
    const ended = r.endedAt ?? r.startedAt;
    return {
      eventId: r.eventId,
      status,
      candidateId: r.candidateId,
      atsCandidateId: cand?.ats_candidate_id ?? null,
      reqId: r.reqId,
      reqTitle: req?.req_title ?? r.reqId,
      fn: req?.function ?? 'Unknown',
      recruiterId,
      recruiterName: recruiterId ? (userById.get(recruiterId)?.name ?? null) : null,
      kit: r.kit,
      startedAt: r.startedAt,
      endedAt: r.endedAt,
      durationMin: r.durationMin,
      interviewerIds: r.interviewerIds,
      interviewerNames: r.interviewerIds.map(nameOf),
      lengths: r.lengths,
      scorecards: status !== 'completed' ? [] : r.interviewerIds.map(id => {
        const card = findCard(r, id);
        return {
          interviewerId: id,
          interviewerName: nameOf(id),
          submittedAt: card?.submittedAt ?? null,
          // No booking, no clock: a recorded interview's card has no latency.
          latencyHours: card && !r.recordedByScorecard ? Math.max(0, (card.submittedAt.getTime() - ended.getTime()) / 3600000) : null,
          recommendation: card?.recommendation ?? null,
        };
      }),
      recordedByScorecard: r.recordedByScorecard,
      startDatedBySubmission: r.startDatedBySubmission,
    };
  };
  const ledger: InterviewLedgerRow[] = [];
  for (const r of completed) if ((r.endedAt ?? r.startedAt) >= ledgerStart) ledger.push(ledgerRow(r, 'completed'));
  for (const r of upcoming) if (r.startedAt < addWeeks(thisWeek, 4) || r.startedAt <= addWeeks(now, 4)) ledger.push(ledgerRow(r, 'upcoming'));
  for (const r of stale) if (inPeriod(r.startedAt)) ledger.push(ledgerRow(r, 'stale'));
  ledger.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  const noInterviewerLedger = noInterviewer
    .filter(r => inPeriod(r.endedAt ?? r.startedAt))
    .map(r => ledgerRow(r, 'completed'))
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  const hosted: HostedSittingRow[] = hostedHeld
    .filter(h => inPeriod(h.at) || inLast7(h.at))
    .map(({ sitting, ids: covered, at }) => {
      const req = reqById.get(sitting.reqId);
      const recruiterId = req?.recruiter_id ?? null;
      const hmId = req?.hiring_manager_id ?? null;
      return {
        eventId: sitting.event.event_id,
        candidateId: sitting.candidateId,
        atsCandidateId: storeCandidateById.get(sitting.candidateId)?.ats_candidate_id ?? null,
        reqId: sitting.reqId,
        reqNumber: req?.req_number ?? null,
        reqTitle: req?.req_title ?? sitting.reqId,
        recruiterName: recruiterId ? (userById.get(recruiterId)?.name ?? null) : null,
        hiringManagerName: hmId ? (userById.get(hmId)?.name ?? null) : null,
        stage: sitting.stage,
        kit: sitting.kit,
        startedAt: sitting.startedAt,
        endedAt: sitting.endedAt,
        at,
        interviewerIds: covered,
        interviewerNames: covered.map(nameOf),
      };
    })
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());

  // ── Org summary ───────────────────────────────────────────────────────
  const orgInterviews = {} as Record<LoadWindow, number>;
  const orgNoInterviewer = {} as Record<LoadWindow, number>;
  const orgRecorded = {} as Record<LoadWindow, number>;
  const orgHours = {} as Record<LoadWindow, number>;
  const orgHoursEstimated = {} as Record<LoadWindow, number>;
  const hoursUnknown = {} as Record<LoadWindow, number>;
  for (const w of LOAD_WINDOWS) {
    orgNoInterviewer[w] = noInterviewer.filter(r => inWin(r.endedAt ?? r.startedAt, w)).length;
    const xs = completed.filter(r => inWin(r.endedAt ?? r.startedAt, w));
    orgInterviews[w] = xs.length;
    orgRecorded[w] = xs.filter(r => r.recordedByScorecard).length;
    // Interviewer-hours: each panelist's own length, summed.
    const sum = sumHours(xs);
    orgHours[w] = round1(sum.hours);
    orgHoursEstimated[w] = round1(sum.estimated);
    hoursUnknown[w] = sum.unknown;
  }
  const recordedBySubmission = completed.filter(r => r.recordedByScorecard && r.startDatedBySubmission && inPeriod(r.startedAt)).length;
  const owed90 = rows.reduce((s, r) => s + r.quality.owed, 0);
  const submitted90 = rows.reduce((s, r) => s + r.quality.submitted, 0);
  const allLatencies: number[] = [];
  for (const r of completed) {
    if (r.recordedByScorecard) continue;
    const ended = r.endedAt ?? r.startedAt;
    if (!inPeriod(ended)) continue;
    for (const id of r.interviewerIds) {
      const card = findCard(r, id);
      if (card) allLatencies.push(Math.max(0, (card.submittedAt.getTime() - ended.getTime()) / 3600000));
    }
  }

  if (orgNoInterviewer.period > 0) caveats.push(`${orgNoInterviewer.period} interviews held in the period have no interviewer recorded in Greenhouse; they are in nobody's load and in none of the totals. The Interview Calendar lists them.`);
  if (orgHoursEstimated.period > 0) caveats.push(`${orgHoursEstimated.period} h of the ${orgHours.period} interviewer-hours in the period are estimated. An interview held with no booked length is counted at the interviewer's own median booked length at that stage, or the org's median when they have none. Each interview in the drawers says which.`);
  if (hoursUnknown.period > 0) caveats.push(`${hoursUnknown.period} interviewer-interviews in the period have no known length: no booked length, and no booked interview at that stage to estimate from. They count as interviews; their hours are left out of every total.`);
  if (orgRecorded.period > 0) {
    caveats.push(`${orgRecorded.period} interviews in the period are recorded by scorecard only: an interviewer filed a scorecard but no interview was scheduled in Greenhouse. They count as interviews. Their length is estimated from booked interviews at the same stage, or unknown when there are none.`
      + (recordedBySubmission > 0 ? ` ${recordedBySubmission} of them are dated by the scorecard submission because the card names no interview day.` : ''));
  }
  if (!config.countScorecardOnlyInterviews) caveats.push('Scorecard-only interviews are not counted (Settings › Counting rules).');
  caveats.push(`Volume, hours, scorecards, concentration, fragility and the chasing list are measured over the date range (${format(period.start, 'MMM d, yyyy')} – ${format(period.end, 'MMM d, yyyy')}). Booked load looks four weeks ahead from today; budget use is the trailing four weeks.`);
  if (stale.length > 0) caveats.push(`${stale.length} scheduled interviews passed their end time with no completion recorded and no scorecard filed for them. Greenhouse has no cancelled state, so these are "did not happen (cancelled or never marked)" — the ATS cannot say who cancelled.`);
  caveats.push('Hours are booked slot lengths, or an estimate from booked lengths where none was booked. No prep or debrief allowance is added. Booked load ahead counts booked slot lengths only.');
  caveats.push(`Budgets are defaults (${config.budgetHoursIc} h for individual contributors, ${config.budgetHoursHm} h for people who own an open req) until a roster sets them per person.`);
  caveats.push(`"Active on a kit" means ${config.kitActiveMinInterviews}+ interviews of that kit in ${config.kitWindowDays} days — a proxy for certification, which Greenhouse does not record.`);
  if (scorecards.every(c => c.answerWords === null)) caveats.push('Scorecard depth is not yet available: word counts arrive with the next scorecard sync.');

  return {
    asOf: now,
    period,
    org: {
      interviews: orgInterviews,
      noInterviewer: orgNoInterviewer,
      recordedByScorecard: orgRecorded,
      hours: orgHours,
      hoursEstimated: orgHoursEstimated,
      hoursUnknown,
      activeInterviewers: active90.length,
      scorecardCompletion: owed90 > 0 ? submitted90 / owed90 : null,
      latencyMedianHours: median(allLatencies),
      latencyCount: allLatencies.length,
      overBadPct: allLatencies.length > 0 ? allLatencies.filter(h => h > config.latencyBadHours).length / allLatencies.length : null,
      bookedNext14Hours: Math.round(rows.reduce((s, r) => s + r.booked.next14.hours, 0) * 10) / 10,
      bookedNext28Hours: Math.round(rows.reduce((s, r) => s + r.booked.next28.hours, 0) * 10) / 10,
      overBudgetThisWeek: overBudget.length,
      fragileReqs: fragility.filter(f => f.fragile).length,
    },
    interviewers: rows,
    fairness,
    fragility,
    overBudget,
    chase,
    skippedOnClosed,
    ledger,
    noInterviewerLedger,
    hosted,
    reschedules,
    interviewerReschedules,
    caveats,
    config,
  };
}
