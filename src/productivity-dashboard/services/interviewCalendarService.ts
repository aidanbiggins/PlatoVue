/**
 * interviewCalendar — every interview on the ATS calendar: who is being
 * interviewed, for which role, by whom, how practised each interviewer is on
 * that kind of interview, and where each scorecard stands.
 *
 * Read from the records the interviewer load screen reads:
 *   SCREEN_COMPLETED      a recruiter screen that happened
 *   INTERVIEW_COMPLETED   an HM screen, onsite or final that happened
 *   INTERVIEW_SCHEDULED   one still on the calendar; Greenhouse marking it
 *                         done turns the same event into the completion
 *   FEEDBACK_SUBMITTED    the scorecards
 *
 * Greenhouse drops a cancelled interview from its list. The sync's bookings
 * sweep asks Greenhouse about every booked row and marks the ones it deleted
 * or skipped (metadata.cancelled_at): those are 'cancelled', unless a
 * scorecard no other sitting took says it was held (then 'held'). Before
 * the sweep sees it, a booked row whose end passed `staleScheduledHours` ago
 * with no completion "did not happen (cancelled or never marked)". The ATS cannot say who cancelled it. Two
 * booked rows say more than that, from records the ATS does hold: one with a
 * scorecard filed against it was held (Greenhouse never marked it complete),
 * and one whose candidate's application closed before the slot is shown as
 * that, with the date. That rule (classifyInterviewSittings) is also what the
 * Overview's weekly screens, HM screens and onsites held count.
 *
 * Experience is a proxy: completed interviews of the same kind (the same
 * interview name, any role, recruiter screens included) the person sat in the
 * `kitWindowDays` before this one, with `kitActiveMinInterviews` or more
 * counting as experienced. It uses the interviewer load screen's threshold,
 * not its scope (that screen counts the master-filtered roles over the past
 * year, without screens), so the two can differ. Greenhouse does not record
 * interviewer training. The loaded data keeps whole candidates from the data
 * window on, so history before the window's cutoff is partial: a count whose
 * year reaches past it is a floor, "experienced" still holds when the floor
 * reaches the threshold, and below it the answer is unknown, never "new".
 *
 * Times are the scheduled slot as the ATS recorded it. Nothing is defaulted:
 * an interview with no recorded end has no end and no length. A sitting
 * recorded only by its scorecard (status 'recorded') has no slot at all: it
 * is dated by the day the card names, which Greenhouse keeps at a placeholder
 * noon, so no surface prints a clock for it, and nobody scheduled it.
 */

import { addDays, addWeeks, differenceInHours, format, startOfDay, startOfWeek } from 'date-fns';
import type { Candidate, Event, Requisition, User } from '../types';
import { CandidateDisposition, EventType } from '../types';
import type { EvidenceRow } from '../types/evidence';
import { DEFAULT_INTERVIEWER_LOAD_CONFIG, type InterviewerLoadConfig } from './interviewerLoadConfig';
import type { InterviewStepMap } from '../types/config';
import { anyHostedStep, hasStepAnswers, isHostedStep, normalizeKitName, stepMilestoneOf } from './interviewSteps';
import { calendarDays } from '../../shared/calendarDays';

export type CalendarStage = 'SCREEN' | 'HM_SCREEN' | 'ONSITE' | 'FINAL';
export const CALENDAR_STAGES: CalendarStage[] = ['SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL'];
export const CALENDAR_STAGE_LABEL: Record<CalendarStage, string> = {
  SCREEN: 'Recruiter screen',
  HM_SCREEN: 'HM screen',
  ONSITE: 'Onsite',
  FINAL: 'Final',
};
const STAGE_SET = new Set<string>(CALENDAR_STAGES);

export type InviteResponse = 'accepted' | 'declined' | 'tentative' | 'needs_action';

/**
 * completed = Greenhouse marked it done; held = still booked in Greenhouse
 * but a scorecard was filed for it; booked = on the calendar; lapsed = its
 * end passed `staleScheduledHours` ago with no completion and no scorecard;
 * closed = the candidate's application closed before the slot; cancelled =
 * Greenhouse deleted or skipped the booking (the sync's bookings sweep saw it)
 * and no scorecard says it was held; recorded = never scheduled in
 * Greenhouse at all: a scorecard that no sitting could be answering is the
 * only record the interview happened (docs/scorecard-only-interviews-2026-10-10.md).
 */
export type CalendarStatus = 'completed' | 'held' | 'recorded' | 'booked' | 'lapsed' | 'closed' | 'cancelled';

/** How every surface names a recorded sitting. */
export const RECORDED_SITTING_LABEL = 'Recorded by scorecard, not scheduled in Greenhouse';

/** How every surface names a hosted sitting (a lunch, a meet and greet, a walk-out: InterviewStepDecision.scorecard false). */
export const HOSTED_SITTING_LABEL = 'No scorecard expected';

/**
 * Where a sitting's date comes from. A booking has its slot. A recorded
 * sitting has the day its scorecard's `interviewed_at` names (Greenhouse
 * stores that day at a placeholder noon, so it is a date, never a time), or
 * its submission when the card carries no interview day at all.
 */
export type SittingDatedBy = 'slot' | 'interview_day' | 'submission';

/** What the one held rule reads beyond the rows and the clock. */
export interface SittingRuleOptions {
  /**
   * Whether a scorecard no sitting could be answering stands as the interview
   * it records (status 'recorded'). Default true; Settings → Counting rules
   * turns it off (DashboardConfig.countScorecardOnlyInterviews).
   */
  countScorecardOnly?: boolean;
  /**
   * The organization's IANA timezone (DashboardConfig.timezone). A recorded
   * sitting's day is the day its card names in Greenhouse's account zone;
   * with the zone known, the sitting is placed on that calendar day for every
   * viewer. Unset: the viewer's own zone.
   */
  timezone?: string;
  /**
   * The interview kits ever booked (bookedKitsOf over the whole loaded data,
   * before any filter). It no longer changes what counts: the owner chose
   * (2026-10-11) that a scorecard for a never-booked kit counts at the stage
   * Greenhouse placed it until an admin maps the step
   * (docs/interview-steps-2026-10-11.md). It is carried so the steps that
   * need an answer are found from the whole store, not a slice.
   */
  bookedKits?: ReadonlySet<string>;
  /**
   * The admin's step mapping (DashboardConfig.interviewSteps): a mapped step
   * counts at its milestone, an ignored one nowhere, and an unmapped one at
   * Greenhouse's stage. Scorecards still match their sittings by Greenhouse's
   * own stage and step; the mapping places what the matching found.
   */
  interviewSteps?: Readonly<InterviewStepMap>;
}

/**
 * How a booking moved, as the sync recorded it. Moves are start-time changes
 * the sync saw between passes (tracked since RESCHEDULE_MOVES_TRACKED_SINCE);
 * a rebooking replaced a booking Greenhouse cancelled on the same
 * application and interview step (tracked once the bookings sweep runs).
 */
export interface RescheduleFacts {
  /** metadata.reschedule_count: moves of this booking plus those it inherited from a rebooked one. */
  count: number;
  /** The cancelled booking this one replaced (its event id); null when it replaced none. */
  rebookedFrom: string | null;
  /** The first start the sync saw for this interview; null when it was already moved before the sync kept it. */
  firstStartedAt: Date | null;
  /** The start before the latest move; null when not recorded. */
  previousStartedAt: Date | null;
  /** metadata.inherited_reschedules: the part of `count` a rebooking took from the booking it replaced. */
  inherited: number;
  /**
   * This booking's own moves, or its rebooking, came after an interviewer on
   * it had declined (a fact, never a cause). Null when unknown: a move was
   * counted before the sync recorded declines with each move
   * (metadata.decline_tracked_moves covers fewer moves than were made).
   * Moves inherited from a replaced booking are that booking's answer.
   */
  afterDecline: boolean | null;
}

/** The day the sync began counting moves of booked interviews (commit 2a90f391). */
export const RESCHEDULE_MOVES_TRACKED_SINCE = new Date(2026, 8, 10);

/** Greenhouse deleted or skipped this booking (metadata.cancelled_at, set by the sync's bookings sweep). */
export function isCancelledBooking(e: Event): boolean {
  if (e.event_type !== EventType.INTERVIEW_SCHEDULED || !e.metadata_json || !e.metadata_json.includes('cancelled_at')) return false;
  const m = parseMeta(e);
  return typeof m.cancelled_at === 'string' && m.cancelled_at !== '';
}

export interface ClosedBefore {
  kind: 'withdrew' | 'rejected' | 'hired' | 'transferred';
  at: Date;
}
const RESPONSES = new Set<string>(['accepted', 'declined', 'tentative', 'needs_action']);

export type CalendarConfig = Pick<InterviewerLoadConfig, 'kitActiveMinInterviews' | 'kitWindowDays' | 'staleScheduledHours' | 'chaseAfterHours'> & {
  /** Whether a scorecard no sitting could be answering counts as a held interview (DashboardConfig.countScorecardOnlyInterviews; default true). */
  countScorecardOnlyInterviews: boolean;
  /** The organization's IANA timezone (DashboardConfig.timezone): a recorded sitting is placed on the day its card names in that zone. */
  timezone?: string;
  /** The admin's step mapping (DashboardConfig.interviewSteps). */
  interviewSteps?: InterviewStepMap;
  /** False when none of the loaded interviews carries an interviewer: the "no interviewer" flag is then off. Undefined means on. */
  interviewersRecorded?: boolean;
};

export interface CalendarInterviewer {
  id: string;
  name: string | null;
  /** The invite response Greenhouse holds; null when it recorded none. */
  response: InviteResponse | null;
  /** Completed interviews of this kind the person sat in the window before this one. */
  kitCount: number;
  /** Completed interviews of any kind in the same window. */
  windowCount: number;
  /** kitCount reached the threshold. A floor that reaches it is still experienced. */
  experienced: boolean;
  /** The counting window reaches back before `countsFrom`, so the counts are floors. */
  partial: boolean;
  /** Held interviews only (completed or held): the scorecard, or null while it is owed. */
  scorecard: { submittedAt: Date; recommendation: string | null } | null;
}

export interface CalendarInterview {
  eventId: string;
  status: CalendarStatus;
  /** 'slot' for a booking. A recorded sitting is dated by the day its scorecard names, or by the card's submission. */
  datedBy: SittingDatedBy;
  /** Set when status is 'closed': how and when the application closed. */
  closedBefore: ClosedBefore | null;
  /** The candidate's application is closed now (not active, or hired): an owed scorecard is not chased. */
  candidateClosed: boolean;
  stage: CalendarStage;
  /** The interview's name in the ATS ("Technical Interview"); null when none was recorded. */
  kit: string | null;
  startedAt: Date;
  endedAt: Date | null;
  durationMin: number | null;
  rescheduleCount: number;
  /** How it moved; see RescheduleFacts. */
  reschedule: RescheduleFacts;
  /** When the sync first saw Greenhouse had cancelled it; null otherwise. */
  cancelledAt: Date | null;
  candidateId: string;
  atsCandidateId: string | null;
  reqId: string;
  reqTitle: string | null;
  reqNumber: string | null;
  recruiterId: string | null;
  recruiterName: string | null;
  hiringManagerId: string | null;
  hiringManagerName: string | null;
  /** Who organised it in the ATS, often a coordinator. */
  scheduledByName: string | null;
  /** The organiser's user id in the ATS (the event's actor); null when none was recorded. */
  scheduledById: string | null;
  /**
   * Set only on a hosted sitting (ClassifiedSitting.hosted): shown, never an
   * interview. Its interviewers' `scorecard` is a card someone filed anyway,
   * else null, and null is not owed.
   */
  hosted?: true;
  interviewers: CalendarInterviewer[];
}

export interface InterviewCalendarData {
  asOf: Date;
  /** Every interview from `from` on, soonest first. */
  interviews: CalendarInterview[];
  /** The earliest week the calendar holds. */
  from: Date;
  /**
   * Where experience counts start: the later of the earliest completed
   * interview loaded and the data window's cutoff (history before the cutoff
   * is only there for candidates still in play, so it is partial).
   */
  countsFrom: Date | null;
  /** countsFrom is the data window's cutoff (true) or where the loaded interview history begins (false). */
  countsFromWindow: boolean;
  /** Interview records with no stage the calendar can place; not shown. */
  unplaced: number;
  config: CalendarConfig;
}

export interface InterviewCalendarInput {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config?: Partial<CalendarConfig>;
  now?: Date;
  /** Weeks of history the calendar keeps before this week. */
  weeksBack?: number;
  /** The data window's cutoff (dataWindowCutoff), when the org loads a window. */
  historyCutoff?: Date | null;
  /**
   * bookedKitsOf over the whole loaded store. Pass it when `events` are a
   * filtered view (the master Source filter), so steps are judged by the
   * whole data. Absent: worked out from `events`.
   */
  bookedKits?: ReadonlySet<string>;
}

/** The calendar keeps the last year of weeks; experience counts still read the whole loaded history. */
export const CALENDAR_WEEKS_BACK = 52;

const INTERVIEW_TYPES = new Set<string>([EventType.SCREEN_COMPLETED, EventType.INTERVIEW_COMPLETED, EventType.INTERVIEW_SCHEDULED]);
const CALENDAR_EVENT_TYPES = new Set<string>([...INTERVIEW_TYPES, EventType.FEEDBACK_SUBMITTED]);

/**
 * The part of the dataset the calendar reads: interview and scorecard events,
 * the candidates they mention, every requisition and user. The rest of the
 * store never crosses into the worker.
 */
export function slimInterviewCalendarInput(input: InterviewCalendarInput): InterviewCalendarInput {
  const events = input.events.filter(e => CALENDAR_EVENT_TYPES.has(e.event_type));
  const mentioned = new Set<string>();
  for (const e of events) mentioned.add(e.candidate_id);
  return { ...input, events, candidates: input.candidates.filter(c => mentioned.has(c.candidate_id)) };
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

const kitKey = (kit: string | null) => (kit ? kit.trim().toLowerCase() : null);

export { normalizeKitName };

const INTERVIEW_NAME_RE = /"interview_name"\s*:\s*"((?:[^"\\]|\\.)*)"/;
const BOOKED_KITS_CACHE = new WeakMap<readonly Event[], ReadonlySet<string>>();

/**
 * Every interview kit booked anywhere in `events` (metadata.interview_name,
 * normalized by normalizeKitName) on a SCREEN_COMPLETED, INTERVIEW_COMPLETED
 * or INTERVIEW_SCHEDULED record, whatever its status, cancelled included.
 * A scorecard whose kit is not here was never booked: an interview step an
 * admin may need to map (docs/interview-steps-2026-10-11.md). It still counts
 * at Greenhouse's stage. Kept per events array, so the same array always gives the same
 * set. Ask it of the whole loaded data, never of a filtered slice.
 */
export function bookedKitsOf(events: readonly Event[]): ReadonlySet<string> {
  const kept = BOOKED_KITS_CACHE.get(events);
  if (kept) return kept;
  const kits = new Set<string>();
  for (const e of events) {
    if (!INTERVIEW_TYPES.has(e.event_type) || !e.metadata_json) continue;
    // A pattern read, not a parse: this walks every interview record loaded.
    const match = INTERVIEW_NAME_RE.exec(e.metadata_json);
    if (!match) continue;
    let name: unknown = match[1];
    if (match[1].includes('\\')) {
      try { name = JSON.parse(`"${match[1]}"`); } catch { continue; }
    }
    const key = normalizeKitName(name);
    if (key) kits.add(key);
  }
  BOOKED_KITS_CACHE.set(events, kits);
  return kits;
}

/** Same kits (by content): what a cache keyed on the rule options compares. */
export function sameKitSet(a: ReadonlySet<string> | undefined, b: ReadonlySet<string> | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const kit of a) if (!b.has(kit)) return false;
  return true;
}

/** Index of the first value >= target in an ascending array. */
function lowerBound(sorted: number[], target: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < target) lo = mid + 1; else hi = mid;
  }
  return lo;
}

const countIn = (sorted: number[] | undefined, from: number, to: number) => (sorted ? lowerBound(sorted, to) - lowerBound(sorted, from) : 0);

/** A scorecard as the ATS filed it; `eventId` is its FEEDBACK_SUBMITTED event. */
export interface InterviewScorecard {
  eventId: string;
  interviewerId: string | null;
  stepId: string | null;
  recommendation: string | null;
  submittedAt: Date;
  /** The interview day the card names (metadata.interviewed_at); null when the sync has none for it. */
  interviewedAt: Date | null;
  /** The step's name as the card records it (metadata.interview_name), when the sync kept it. */
  kit: string | null;
  /** The stage the card was written for (the event's to_stage), when the calendar can place it. */
  stage: CalendarStage | null;
}

/**
 * One interview record placed on its stage, with the status the calendar
 * gives it. `classifyInterviewSittings` builds these; the calendar and the
 * weekly funnel's held series both read them, so the two cannot disagree
 * about which interviews were held.
 */
export interface ClassifiedSitting {
  event: Event;
  candidateId: string;
  reqId: string;
  stage: CalendarStage;
  kit: string | null;
  stepId: string | null;
  startedAt: Date;
  endedAt: Date | null;
  durationMin: number | null;
  interviewerIds: string[];
  responses: Record<string, unknown>;
  rescheduleCount: number;
  reschedule: RescheduleFacts;
  /** Greenhouse cancelled the booking (metadata.cancelled_at); never on a completed record. */
  cancelledAt: Date | null;
  /** Greenhouse marked it done (SCREEN_COMPLETED / INTERVIEW_COMPLETED). */
  completed: boolean;
  /** 'slot' for every booking; a recorded sitting says which card field dates it. */
  datedBy: SittingDatedBy;
  status: CalendarStatus;
  /** Set when status is 'closed'. */
  closedBefore: ClosedBefore | null;
  /**
   * Held sittings only (completed or held): each interviewer's scorecard,
   * null while it is owed. Null otherwise. A hosted sitting owes none: its
   * map holds only the cards filed on it anyway (no null entries), or is
   * null when there are none.
   */
  scorecards: Map<string, InterviewScorecard | null> | null;
  /**
   * Set only on a sitting of a hosted step (isHostedStep: a lunch, a meet and
   * greet, a walk-out). classifyInterviewSittings returns these apart, in
   * `hostedSittings`, never in `sittings`: no held count, owed scorecard,
   * feedback wait, vote or experience count sees one unless it asks.
   */
  hosted?: true;
}

/** Completed (Greenhouse marked it done), held (a scorecard was filed against the booked slot) or recorded (a scorecard is the only record). */
export const isHeldStatus = (status: CalendarStatus): boolean => status === 'completed' || status === 'held' || status === 'recorded';

/**
 * The instant a held sitting counts at against a clock (ms). A sitting
 * recorded by a card that names its interview day is held from the start of
 * that day (the recorded pass's rule), though the day sits at Greenhouse's
 * placeholder noon: before noon on that day it counts at the clock, as the
 * Sourcers page dates it. Every other sitting counts at its start. Loop
 * builders that cut by a clock use this, so a same-day card is in the
 * Recruiter page, Productivity and screen load as it is in the weekly funnel.
 */
export function heldCountsAt(s: Pick<ClassifiedSitting, 'startedAt' | 'status' | 'datedBy'>, asOfMs: number): number {
  const start = s.startedAt.getTime();
  if (start > asOfMs && s.status === 'recorded' && s.datedBy === 'interview_day' && startOfDay(s.startedAt).getTime() <= asOfMs) return asOfMs;
  return start;
}

/** The stage an interview record sits at; null when the calendar cannot place it. */
function interviewStageOf(e: Event): CalendarStage | null {
  if (e.to_stage && STAGE_SET.has(e.to_stage)) return e.to_stage as CalendarStage;
  return e.event_type === EventType.SCREEN_COMPLETED ? 'SCREEN' : null;
}

/** A milestone the mapping gives a kit, when it gives one (not 'ignore', not silence). */
function mappedMilestoneOf(kit: string | null, steps: Readonly<InterviewStepMap> | undefined): CalendarStage | null {
  const milestone = stepMilestoneOf(kit, steps);
  return milestone && milestone !== 'ignore' ? milestone : null;
}

/**
 * The milestone a record counts at once the step mapping is applied: the
 * mapped milestone, else Greenhouse's stage; null when it counts nowhere (an
 * ignored step, or no stage and no mapping).
 */
function placedStageOf(e: Event, steps: Readonly<InterviewStepMap> | undefined): CalendarStage | null {
  if (!steps) return interviewStageOf(e);
  const name = parseMeta(e).interview_name;
  const milestone = stepMilestoneOf(typeof name === 'string' ? name : null, steps);
  if (milestone === 'ignore') return null;
  return milestone ?? interviewStageOf(e);
}

/**
 * Whether a record belongs to a step the admin marked "Not an interview"
 * (mapped to 'ignore'): a meet and greet, a lunch, a tour. The calendar drops
 * these sittings with their cards; every count that reads raw interview,
 * booking or scorecard records skips them the same way, so none is owed a
 * scorecard, waits on feedback or counts as an interview.
 */
export function isIgnoredStepEvent(e: Event, steps: Readonly<InterviewStepMap> | undefined): boolean {
  if (!steps || !e.metadata_json || !anyIgnored(steps)) return false;
  const name = recordKitName(e.metadata_json);
  return name !== null && stepMilestoneOf(name, steps) === 'ignore';
}

/**
 * Whether a record belongs to a hosted step (isHostedStep: "Not an interview
 * (no scorecard)"). Its sittings stay on the calendar, but every count that
 * reads raw interview, booking or scorecard records skips it the way it skips
 * an ignored step: no scorecard owed, no feedback wait, no interview.
 */
export function isHostedStepEvent(e: Event, steps: Readonly<InterviewStepMap> | undefined): boolean {
  if (!steps || !e.metadata_json || !anyHostedStep(steps)) return false;
  const name = recordKitName(e.metadata_json);
  return name !== null && isHostedStep(name, steps);
}

/** Ignored or hosted: a record no scorecard, wait or interview count reads. */
export function isNoScorecardStepEvent(e: Event, steps: Readonly<InterviewStepMap> | undefined): boolean {
  return isIgnoredStepEvent(e, steps) || isHostedStepEvent(e, steps);
}

/** A record's interview_name, read by pattern, not a parse: the callers walk every record loaded. */
function recordKitName(metadataJson: string): string | null {
  const match = INTERVIEW_NAME_RE.exec(metadataJson);
  if (!match) return null;
  let name = match[1];
  if (name.includes('\\')) { try { name = JSON.parse(`"${name}"`) as string; } catch { return null; } }
  return name;
}

const ANY_IGNORED = new WeakMap<object, boolean>();
/** Whether any step's answer resolves to 'ignore' (cached per mapping object). */
function anyIgnored(steps: Readonly<InterviewStepMap>): boolean {
  let known = ANY_IGNORED.get(steps);
  if (known === undefined) {
    known = Object.keys(steps).some(kit => stepMilestoneOf(kit, steps) === 'ignore');
    ANY_IGNORED.set(steps, known);
  }
  return known;
}

/** The stages the weekly funnel counts held interviews at. Final stays out of it. */
export type HeldSeriesStage = Exclude<CalendarStage, 'FINAL'>;
export const HELD_SERIES_STAGES: HeldSeriesStage[] = ['SCREEN', 'HM_SCREEN', 'ONSITE'];

/** Per stage: does the data hold an interview record the calendar places there? */
export type InterviewStagesRecorded = Record<HeldSeriesStage, boolean>;

/**
 * Which stages the data records interviews at: one record the calendar places
 * at the stage, whatever its status, is enough. A stage with none has unknown
 * held counts, not 0 (the Ultimate demo writes no screens; a CSV's raw stage
 * names may place nothing there). Asked of the loaded data before any filter,
 * never of a slice: a channel or a group with no interview at a stage the
 * data records held 0 there. While scorecard-only interviews count, a
 * scorecard the calendar places at a stage records that stage too.
 *
 * A hosted step's records (a lunch's booking, or a card filed on one) record
 * their stage too: the source keeps sittings there, so no interview held
 * there is a true 0, not unknown, and marking a step hosted never turns a
 * known 0 into unknown.
 */
export function interviewStagesRecorded(events: readonly Event[], options: SittingRuleOptions = {}): InterviewStagesRecorded {
  const recorded: InterviewStagesRecorded = { SCREEN: false, HM_SCREEN: false, ONSITE: false };
  const cardsCount = options.countScorecardOnly ?? true;
  let left = HELD_SERIES_STAGES.length;
  for (const e of events) {
    if (!INTERVIEW_TYPES.has(e.event_type)) {
      // A card records a stage only when it could stand as a sitting there: it names its interviewer.
      if (!cardsCount || e.event_type !== EventType.FEEDBACK_SUBMITTED || typeof parseMeta(e).interviewer_id !== 'string') continue;
    }
    const stage = placedStageOf(e, options.interviewSteps);
    if (!stage || stage === 'FINAL' || recorded[stage]) continue;
    recorded[stage] = true;
    if (--left === 0) break;
  }
  return recorded;
}

/**
 * Does the loaded data hold any interview or scorecard record at all? Asked
 * of the whole dataset, never a slice. False for an import whose files carry
 * no interviews (a CSV of applications and stages): an empty week or queue
 * there means "not recorded", never "none took place".
 */
export function hasInterviewRecords(events: readonly Event[]): boolean {
  return events.some(e => INTERVIEW_TYPES.has(e.event_type) || e.event_type === EventType.FEEDBACK_SUBMITTED);
}

/** Data that records activity but not one interview: the case an interview page must name. */
export function lacksInterviewRecords(events: readonly Event[] | undefined): boolean {
  return !!events && events.length > 0 && !hasInterviewRecords(events);
}

/** What an interview page says when the data has no interview records. */
export const NO_INTERVIEW_RECORDS = {
  title: 'No interviews in this data',
  description: 'The imported files hold no interview or scorecard records, so this cannot show who interviewed, when, or what feedback is due. Interviews come in through the Greenhouse connection.',
} as const;

/**
 * Does the data hold an interview record the calendar places at FINAL? The
 * Productivity page's full loops count onsites and finals together, so either
 * makes them known. Asked of the loaded data before any filter, like
 * interviewStagesRecorded.
 */
export function finalInterviewsRecorded(events: readonly Event[], options: Pick<SittingRuleOptions, 'interviewSteps'> = {}): boolean {
  for (const e of events) {
    if (INTERVIEW_TYPES.has(e.event_type) && placedStageOf(e, options.interviewSteps) === 'FINAL') return true;
  }
  return false;
}

/** The interviews a stage's held series counts, as "this data has no … interviews" names them. */
const HELD_STAGE_INTERVIEWS: Record<HeldSeriesStage, string> = {
  SCREEN: 'recruiter screen',
  HM_SCREEN: 'HM screen',
  ONSITE: 'onsite',
};

const lowerFirst = (text: string) => (/^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text);
const listed = (items: string[], last: string) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} ${last} ${items[items.length - 1]}`;

/**
 * Why a surface's held series are unknown, naming only those that are:
 * "Screens held are unknown: this data has no recruiter screen interviews."
 * `labels` names each series the surface shows, by stage; a stage it does not
 * show is left out. Null when every series shown is known.
 */
export function heldUnknownReason(
  recorded: InterviewStagesRecorded,
  labels: Partial<Record<HeldSeriesStage, string>>,
): string | null {
  const unknown = HELD_SERIES_STAGES.filter(stage => labels[stage] && !recorded[stage]);
  if (!unknown.length) return null;
  const names = unknown.map((stage, index) => (index === 0 ? labels[stage]! : lowerFirst(labels[stage]!)));
  return `${listed(names, 'and')} are unknown: this data has no ${listed(unknown.map(stage => HELD_STAGE_INTERVIEWS[stage]), 'or')} interviews.`;
}

const countOf = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/** The reschedule facts an interview event's metadata records (see RescheduleFacts). */
function rescheduleFactsOf(m: Record<string, unknown>): RescheduleFacts {
  const count = countOf(m.reschedule_count);
  const rebookedFrom = typeof m.rebooked_from === 'string' ? m.rebooked_from : null;
  const inherited = rebookedFrom ? Math.min(count, countOf(m.inherited_reschedules)) : 0;
  const own = count - inherited;
  // Every own move carries a decline answer only when the sync recorded it with the move.
  const ownKnown = countOf(m.decline_tracked_moves) >= own;
  const afterDecline = m.moved_after_decline === true || (rebookedFrom !== null && m.rebooked_after_decline === true)
    ? true
    : ownKnown ? false : null;
  return {
    count,
    rebookedFrom,
    firstStartedAt: toDate(m.first_started_at),
    previousStartedAt: toDate(m.previous_started_at),
    inherited,
    afterDecline,
  };
}

/**
 * The calendar day `instant` falls on in `timezone` (the viewer's own zone
 * when none is given), as that day's local noon: a day, placed so every
 * viewer formats it as the same date and `startOfDay` is its midnight.
 */
/** One formatter per zone: building one per card was most of a whole-store classification's time. */
const DAY_FORMATS = new Map<string, Intl.DateTimeFormat>();

function dayOf(instant: Date, timezone: string | undefined): Date {
  if (timezone) {
    try {
      let format = DAY_FORMATS.get(timezone);
      if (!format) {
        format = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
        DAY_FORMATS.set(timezone, format);
      }
      const parts = format.formatToParts(instant);
      const get = (type: string) => Number(parts.find(x => x.type === type)?.value);
      const y = get('year'); const mo = get('month'); const d = get('day');
      if (Number.isFinite(y) && Number.isFinite(mo) && Number.isFinite(d)) return new Date(y, mo - 1, d, 12);
    } catch { /* an unknown zone name: the viewer's zone below */ }
  }
  return new Date(instant.getFullYear(), instant.getMonth(), instant.getDate(), 12);
}

function scorecardOf(e: Event, timezone?: string, steps?: Readonly<InterviewStepMap>): InterviewScorecard {
  const m = parseMeta(e);
  const interviewedAt = toDate(m.interviewed_at);
  const kit = typeof m.interview_name === 'string' && m.interview_name.trim() ? m.interview_name.trim() : null;
  return {
    eventId: e.event_id,
    interviewerId: typeof m.interviewer_id === 'string' ? m.interviewer_id : null,
    stepId: m.gh_interview_id != null ? String(m.gh_interview_id) : null,
    recommendation: typeof m.overall_recommendation === 'string' ? m.overall_recommendation : null,
    submittedAt: e.event_at,
    // Greenhouse keeps the day the card names at a placeholder noon in the
    // account's zone: read as a day, never as a time.
    interviewedAt: interviewedAt ? dayOf(interviewedAt, timezone) : null,
    kit,
    // Greenhouse's stage, which the matching compares; a card with none
    // takes its step's mapped milestone, so a mapped step can be placed.
    stage: e.to_stage && STAGE_SET.has(e.to_stage) ? (e.to_stage as CalendarStage) : mappedMilestoneOf(kit, steps),
  };
}

/**
 * Could `sitting` be the interview `card` answers? Asked only of a card no
 * sitting took in the owner matching, so a card is never both a sitting's
 * scorecard and a sitting of its own. Same step when both name one, else the
 * same stage; the interviewer on the recorded panel (a sitting with no panel
 * recorded has room for anyone); started no later than a day after the card
 * was filed; and, when the card names its interview day, a sitting on that
 * day or the day beside it (a second interview weeks later is its own). The
 * clock plays no part, so the recorded set does not change as time passes.
 *
 * `anyPanel` drops the panel test (the HM analytics ask it of a recorded
 * sitting: a second card on a held interview from someone off its panel is
 * that interview's write-up, not an interview of its own).
 */
export function couldAnswer(
  sitting: { stepId: string | null; stage: CalendarStage; interviewerIds: string[]; startedAt: Date },
  card: InterviewScorecard,
  options: { anyPanel?: boolean } = {},
): boolean {
  if (card.stepId && sitting.stepId) {
    if (card.stepId !== sitting.stepId) return false;
  } else if (card.stage && card.stage !== sitting.stage) return false;
  if (!options.anyPanel && sitting.interviewerIds.length > 0 && !sitting.interviewerIds.includes(card.interviewerId as string)) return false;
  if (sitting.startedAt.getTime() - 86400000 > card.submittedAt.getTime()) return false;
  if (card.interviewedAt) {
    if (Math.abs(calendarDays(sitting.startedAt, card.interviewedAt)) > 1) return false;
  }
  return true;
}

/**
 * May `card` be `sitting`'s scorecard in the owner matching? Same step when
 * both name one; when neither names a step, the same stage (a card naming a
 * step may still go to a stepless sitting of another stage, so one interview
 * is never also counted as its card's recorded sitting).
 *
 * The interview day a card names is not a test here. Many cards with a
 * booking of their step name a day more than one day from every such
 * booking, most often the day they were filed:
 * Greenhouse's interview day is often just the filing day. Requiring it would
 * split those interviews into extra recorded ones. The owner chose to leave
 * matching as it is (2026-10-11).
 */
function canOwn(sitting: { stepId: string | null; stage: CalendarStage }, card: InterviewScorecard): boolean {
  if (card.stepId && sitting.stepId) return card.stepId === sitting.stepId;
  if (!card.stepId && !sitting.stepId && card.stage && card.stage !== sitting.stage) return false;
  return true;
}

/**
 * Every interview record, placed on its stage and given its status: the one
 * held rule. A record Greenhouse marked done is 'completed'. A booked record
 * whose slot has started is 'held' when a scorecard was filed against it,
 * under the card-to-sitting matching below. A booking Greenhouse cancelled
 * is 'cancelled' unless a card no other sitting took (its step, someone on its
 * panel, filed after it started) says it was held. Otherwise a booked record is
 * 'closed' when the application closed before the slot, 'lapsed' once its end
 * is `staleScheduledHours` gone, and 'booked' until then. Records with no
 * stage the calendar can place are counted in `unplaced` and not returned.
 *
 * Last, while `countScorecardOnly` is on (the default), a scorecard with an
 * interviewer that no sitting of its candidate could be answering
 * (couldAnswer) is the only record of an interview that was never scheduled
 * in Greenhouse: it is returned as a sitting with status 'recorded', dated
 * by the day the card names (`datedBy` 'interview_day') or, when the card
 * has none, by its submission ('submission'), with no end, no duration, the
 * card's interviewer as its panel and the card as that interviewer's
 * scorecard. A card the calendar cannot place at a stage makes no sitting.
 * A card for a kit nobody ever booked counts at the stage Greenhouse placed
 * it, like any other, until an admin maps that step
 * (docs/interview-steps-2026-10-11.md).
 *
 * A hosted step's sittings (isHostedStep: a lunch, a meet and greet, a
 * walk-out) are classified like any other, then returned apart, in
 * `hostedSittings` (each with `hosted: true`), never in `sittings`. Unless a
 * card names the same Greenhouse step as the sitting, a card of a hosted step
 * goes only to a hosted sitting and a hosted sitting takes only such a card:
 * so a card filed on a lunch stays with it, never answers an interview, and
 * never stands as a recorded sitting; and an interview's card is never taken,
 * nor made "answered", by a lunch. Their records join `ignoredEvents`, so none
 * is "unplaced" either.
 *
 * `heldUntil` (epoch ms, Infinity when never) is the first moment a later
 * clock could hold a different set of held sittings; before it, classifying
 * again gives the same ones. Recorded sittings never depend on the clock.
 */
export function classifyInterviewSittings(
  events: readonly Event[],
  candidateOf: (candidateId: string) => Candidate | undefined,
  now: Date,
  staleScheduledHours: number = DEFAULT_INTERVIEWER_LOAD_CONFIG.staleScheduledHours,
  options: SittingRuleOptions = {},
): { sittings: ClassifiedSitting[]; hostedSittings: ClassifiedSitting[]; unplaced: number; heldUntil: number; heldBookings: Set<Event>; ignoredEvents: Set<Event> } {
  type Parsed = Omit<ClassifiedSitting, 'status' | 'closedBefore' | 'scorecards'>;
  const parsed: Parsed[] = [];
  const countScorecardOnly = options.countScorecardOnly ?? true;
  const steps = hasStepAnswers(options.interviewSteps) ? options.interviewSteps : undefined;
  const cardOf = (e: Event) => scorecardOf(e, options.timezone, steps);
  // Hosted steps: a card and a sitting pair only when both are hosted or
  // neither is, unless both name the same Greenhouse step (the raw step
  // decides first). Asked only when some step is hosted.
  const hostedOn = anyHostedStep(steps);
  const hostedByKit = new Map<string | null, boolean>();
  const hostedKit = (kit: string | null) => {
    let hosted = hostedByKit.get(kit);
    if (hosted === undefined) { hosted = hostedOn && isHostedStep(kit, steps); hostedByKit.set(kit, hosted); }
    return hosted;
  };
  const hostedClash = (p: { kit: string | null; stepId: string | null }, card: InterviewScorecard) =>
    hostedKit(p.kit) !== hostedKit(card.kit) && !(card.stepId && p.stepId && card.stepId === p.stepId);
  // Scorecards are read per candidate: matched to the candidate's sittings,
  // and (while scorecard-only interviews count) standing as sittings of
  // their own where none could be theirs.
  const cardEventsByCandidate = new Map<string, Event[]>();
  // Records of a step the admin ignored, and (after the matching) of a hosted
  // step: no interview sitting, and never "unplaced".
  const ignoredEvents = new Set<Event>();
  let unplaced = 0;
  for (const e of events) {
    if (e.event_type === EventType.FEEDBACK_SUBMITTED) {
      const list = cardEventsByCandidate.get(e.candidate_id);
      if (list) list.push(e); else cardEventsByCandidate.set(e.candidate_id, [e]);
      continue;
    }
    if (!INTERVIEW_TYPES.has(e.event_type)) continue;
    const m = parseMeta(e);
    const kit = typeof m.interview_name === 'string' && m.interview_name.trim() ? m.interview_name.trim() : null;
    // Greenhouse's stage, which the matching compares; a record with none
    // is placed by its step's mapped milestone, when the step has one.
    const stage = interviewStageOf(e) ?? mappedMilestoneOf(kit, steps);
    if (!stage) {
      // A record Greenhouse gives no stage, of a step the admin ignored, is
      // ignored, not unplaced: the unplaced list feeds follow-ups and the
      // HM view, and an ignored step must reach neither (external review,
      // 2026-10-11). Ignored records with a stage are dropped after matching.
      if (steps && stepMilestoneOf(kit, steps) === 'ignore') ignoredEvents.add(e); else unplaced++;
      continue;
    }
    const duration = m.duration_min;
    parsed.push({
      event: e,
      candidateId: e.candidate_id,
      reqId: e.req_id,
      stage,
      kit,
      stepId: m.gh_interview_id != null ? String(m.gh_interview_id) : null,
      startedAt: toDate(m.started_at) ?? e.event_at,
      endedAt: toDate(m.ended_at),
      durationMin: typeof duration === 'number' && duration >= 0 ? duration : null,
      interviewerIds: Array.isArray(m.interviewer_ids) ? [...new Set((m.interviewer_ids as unknown[]).filter((x): x is string => typeof x === 'string'))] : [],
      responses: m.responses && typeof m.responses === 'object' ? (m.responses as Record<string, unknown>) : {},
      rescheduleCount: typeof m.reschedule_count === 'number' ? m.reschedule_count : 0,
      reschedule: rescheduleFactsOf(m),
      cancelledAt: e.event_type === EventType.INTERVIEW_SCHEDULED ? toDate(m.cancelled_at) : null,
      completed: e.event_type !== EventType.INTERVIEW_SCHEDULED,
      datedBy: 'slot',
    });
  }
  // Every sitting of a candidate, whatever its status or date: the recorded
  // rule asks whether any of them could be a card's.
  const parsedByCandidate = new Map<string, Parsed[]>();
  if (countScorecardOnly) {
    for (const p of parsed) {
      const list = parsedByCandidate.get(p.candidateId);
      if (list) list.push(p); else parsedByCandidate.set(p.candidateId, [p]);
    }
  }
  const recorded: ClassifiedSitting[] = [];
  let recordedUntil = Infinity;
  const recordSitting = (candidateId: string, card: InterviewScorecard, e: Event) => {
    if (!card.stage) return;
    // A card naming a day still ahead of the clock records nothing held yet
    // (a typed date in Greenhouse); it joins at the start of that day. The
    // day is a day: a card for this morning's interview counts from midnight,
    // not from Greenhouse's placeholder noon.
    const start = card.interviewedAt ?? card.submittedAt;
    const from = card.interviewedAt ? startOfDay(card.interviewedAt) : start;
    if (from > now) { recordedUntil = Math.min(recordedUntil, from.getTime()); return; }
    const interviewerId = card.interviewerId as string;
    recorded.push({
      event: e,
      candidateId,
      reqId: e.req_id,
      stage: card.stage,
      kit: card.kit,
      stepId: card.stepId,
      startedAt: card.interviewedAt ?? card.submittedAt,
      endedAt: null,
      durationMin: null,
      interviewerIds: [interviewerId],
      responses: {},
      rescheduleCount: 0,
      reschedule: rescheduleFactsOf({}),
      cancelledAt: null,
      completed: false,
      datedBy: card.interviewedAt ? 'interview_day' : 'submission',
      status: 'recorded',
      closedBefore: null,
      scorecards: new Map([[interviewerId, card]]),
    });
  };

  // Each scorecard backs one sitting, and each sitting takes at most one card
  // per interviewer. Greenhouse's interview id on a card is the job's
  // interview step, not the sitting, so a cancelled booking left behind and
  // its re-booking share it. Cards go to sittings in passes, most certain
  // first: a completed sitting that had started when the card was filed
  // (latest first), a completed sitting starting within a day after it, then
  // the same two for booked sittings. A booked slot after the application
  // closed was not held and takes no card. Cards naming a step go first (they
  // fit fewer sittings), each in filing order. A booked row is held only when
  // it owns a card, and no card is shown on two interviews.
  // A booking Greenhouse cancelled sits out these passes. Afterwards it may
  // take a card no other sitting took, when the card names its step, comes
  // from someone on its panel and was filed after it started: the scorecard
  // says it was held, so it is held (the conflict shows in its label), never
  // a filed card with no sitting.
  const rowsByCandidate = new Map<string, Parsed[]>();
  const cancelledByCandidate = new Map<string, Parsed[]>();
  for (const p of parsed) {
    // A later slot sits out until it starts.
    if (!p.completed && p.startedAt > now) continue;
    const into = !p.completed && p.cancelledAt ? cancelledByCandidate : rowsByCandidate;
    const list = into.get(p.candidateId);
    if (list) list.push(p); else into.set(p.candidateId, [p]);
  }
  const owned = new Map<Parsed, Map<string, InterviewScorecard>>();
  const ownedCards = new Set<InterviewScorecard>();
  const take = (owner: Parsed, interviewerId: string, card: InterviewScorecard) => {
    const mine = owned.get(owner) ?? new Map<string, InterviewScorecard>();
    mine.set(interviewerId, card);
    owned.set(owner, mine);
    ownedCards.add(card);
  };
  // Per candidate, the cards (with an interviewer) no completed sitting took:
  // the only ones a booked slot can own.
  const bookableCards = new Map<string, InterviewScorecard[]>();
  for (const [candidateId, cardEvents] of cardEventsByCandidate) {
    const all = rowsByCandidate.get(candidateId) ?? [];
    const cancelledRows = cancelledByCandidate.get(candidateId) ?? [];
    const cards = cardEvents.map(cardOf);
    const candidate = candidateOf(candidateId);
    const rows = all.filter(p => p.completed || !closedBeforeSlot(candidate, p.startedAt));
    let left = cards.filter(c => c.interviewerId)
      .sort((a, b) => (a.stepId ? 0 : 1) - (b.stepId ? 0 : 1) || a.submittedAt.getTime() - b.submittedAt.getTime());
    // A candidate with no sitting has nothing to match; every card is free (the
    // heldUntil loop below reads that), and may stand as a sitting of its own.
    if (all.length > 0 || cancelledRows.length > 0) {
      for (const [completed, before] of [[true, true], [true, false], [false, true], [false, false]] as const) {
        if (!completed && before) bookableCards.set(candidateId, left);
        const next: InterviewScorecard[] = [];
        for (const card of left) {
          const interviewerId = card.interviewerId as string;
          const filed = card.submittedAt.getTime();
          let owner: Parsed | null = null;
          for (const p of rows) {
            if (p.completed !== completed || !p.interviewerIds.includes(interviewerId)) continue;
            // The card must be able to answer the sitting at all (external
            // review, 2026-10-11): a card for Oct 1 went to a repeat on Oct 8,
            // and an HM card with no step to a recruiter screen.
            if (!canOwn(p, card)) continue;
            if (hostedOn && hostedClash(p, card)) continue;
            if (owned.get(p)?.has(interviewerId)) continue;
            const start = p.startedAt.getTime();
            if (before ? start > filed : start <= filed || start - 86400000 > filed) continue;
            if (!owner || (before ? start > owner.startedAt.getTime() : start < owner.startedAt.getTime())) owner = p;
          }
          if (!owner) { next.push(card); continue; }
          take(owner, interviewerId, card);
        }
        left = next;
      }
      // Last: a card left over may say a cancelled booking was held.
      const cancelledOpen = cancelledRows.filter(p => !closedBeforeSlot(candidate, p.startedAt));
      for (const card of left) {
        const interviewerId = card.interviewerId as string;
        if (!card.stepId) continue;
        const filed = card.submittedAt.getTime();
        let owner: Parsed | null = null;
        for (const p of cancelledOpen) {
          if (p.stepId !== card.stepId || !p.interviewerIds.includes(interviewerId)) continue;
          if (!canOwn(p, card)) continue;
          if (hostedOn && hostedClash(p, card)) continue;
          if (owned.get(p)?.has(interviewerId)) continue;
          const start = p.startedAt.getTime();
          if (start > filed) continue;
          if (!owner || start > owner.startedAt.getTime()) owner = p;
        }
        if (!owner) continue;
        take(owner, interviewerId, card);
      }
    }
    // Last of all: a card no sitting took, that no sitting of the candidate
    // could be answering, is the only record of its interview. A cancelled
    // booking could answer it only as the pass above allows (started before
    // the card was filed); a booked slot the application closed before was
    // not held and answers nothing.
    if (countScorecardOnly) {
      const every = (parsedByCandidate.get(candidateId) ?? []).filter(p => p.completed || !closedBeforeSlot(candidate, p.startedAt));
      cards.forEach((card, i) => {
        if (!card.interviewerId || ownedCards.has(card)) return;
        // A hosted step's card is never an interview of its own.
        if (hostedOn && hostedKit(card.kit)) return;
        const filed = card.submittedAt.getTime();
        const answerable = every.some(p => (p.completed || !p.cancelledAt || p.startedAt.getTime() <= filed) && couldAnswer(p, card) && !(hostedOn && hostedClash(p, card)));
        if (!answerable) recordSitting(candidateId, card, cardEvents[i]);
      });
    }
  }

  const sittings: ClassifiedSitting[] = parsed.map(p => {
    // A booked slot that has started may have been held: a scorecard filed
    // against it says so, though Greenhouse never marked it complete. Later
    // slots sit out the matching, so a booked slot that owns a card had started.
    const mine = owned.get(p);
    const held = !p.completed && !!mine && mine.size > 0;
    const closedBefore = p.completed || held ? null : closedBeforeSlot(candidateOf(p.candidateId), p.startedAt);
    const status: CalendarStatus = p.completed ? 'completed'
      : held ? 'held'
      : p.cancelledAt ? 'cancelled'
      : closedBefore ? 'closed'
      : liveStatus(p.endedAt ?? p.startedAt, now, { staleScheduledHours });
    // A hosted sitting owes no card: only those filed on it anyway.
    const scorecards = hostedOn && hostedKit(p.kit) ? (mine && mine.size > 0 ? new Map<string, InterviewScorecard | null>(mine) : null)
      : isHeldStatus(status) ? new Map(p.interviewerIds.map(id => [id, mine?.get(id) ?? null])) : null;
    return { ...p, status, closedBefore, scorecards };
  });
  for (const r of recorded) sittings.push(r);
  // The step mapping places what the matching found: a mapped step counts at
  // its milestone, an ignored one nowhere, a hosted one apart. Applied after
  // the matching, so a card of an ignored step stays with its sitting and
  // goes with it, rather than standing as a recorded interview of its own.
  const hostedSittings: ClassifiedSitting[] = [];
  const placed = steps ? placeByStep(sittings, steps, ignoredEvents, hostedOn ? hostedSittings : null) : sittings;

  // The clock changes the held set only through the slots it lets into the
  // matching: a booked slot joins when it starts. It can then take a card
  // that names one of its interviewers (and its step, when both carry one),
  // was filed no more than a day before it, and no completed sitting took —
  // a card left over, or one filed after it started that an earlier booked
  // slot holds. A slot no card fits never turns held, so only the earliest
  // start of a slot some card fits bounds the answer.
  let heldUntil = recordedUntil;
  for (const p of parsed) {
    if (p.completed || p.cancelledAt || p.startedAt <= now) continue;
    const start = p.startedAt.getTime();
    if (start >= heldUntil) continue;
    let cards = bookableCards.get(p.candidateId);
    if (!cards) {
      // No sitting of this candidate was in the matching: every card is free.
      const cardEvents = cardEventsByCandidate.get(p.candidateId);
      if (!cardEvents) continue;
      cards = cardEvents.map(cardOf).filter(c => c.interviewerId);
      bookableCards.set(p.candidateId, cards);
    }
    const fits = cards.some(card => p.interviewerIds.includes(card.interviewerId as string)
      && (!card.stepId || !p.stepId || card.stepId === p.stepId)
      && start - 86400000 <= card.submittedAt.getTime()
      && !(hostedOn && hostedClash(p, card)));
    if (fits && !closedBeforeSlot(candidateOf(p.candidateId), p.startedAt)) heldUntil = start;
  }
  // Bookings a scorecard shows were held reached their stage in Greenhouse,
  // whatever the step mapping says: the mapping never moves a stage entry.
  const heldBookings = new Set<Event>();
  for (const s of sittings) if (s.status === 'held') heldBookings.add(s.event);
  return { sittings: placed, hostedSittings, unplaced, heldUntil, heldBookings, ignoredEvents };
}

/**
 * Sittings at their mapped milestone; an ignored step's records go to
 * `ignored`, counted nowhere and never "unplaced". A hosted step's sittings
 * go to `hosted`, flagged and at their milestone, and their records to
 * `ignored` too: none is an interview sitting, and none is unplaced.
 */
function placeByStep(sittings: ClassifiedSitting[], steps: Readonly<InterviewStepMap>, ignored: Set<Event>, hosted: ClassifiedSitting[] | null): ClassifiedSitting[] {
  const out: ClassifiedSitting[] = [];
  for (const s of sittings) {
    const milestone = stepMilestoneOf(s.kit, steps);
    if (milestone === 'ignore') { ignored.add(s.event); continue; }
    if (hosted && isHostedStep(s.kit, steps)) {
      ignored.add(s.event);
      hosted.push({ ...s, stage: milestone ?? s.stage, hosted: true });
      continue;
    }
    out.push(milestone && milestone !== s.stage ? { ...s, stage: milestone } : s);
  }
  return out;
}

/**
 * The organizer of a booking, only where the source records one. The
 * Greenhouse sync writes a booking's (and its completion's) organizer as the
 * event's actor, `gh-recruiter-<n>`, and `gh-recruiter-unknown` when the
 * booking has none. Any other actor is whoever logged the event (an import,
 * a person acting in the app), not who scheduled the interview: null.
 */
export function organizerOf(e: Pick<Event, 'actor_user_id'>): string | null {
  const actor = e.actor_user_id;
  return actor && actor.startsWith('gh-recruiter-') && actor !== 'gh-recruiter-unknown' ? actor : null;
}

export function buildInterviewCalendar(input: InterviewCalendarInput): InterviewCalendarData {
  const config: CalendarConfig = {
    kitActiveMinInterviews: DEFAULT_INTERVIEWER_LOAD_CONFIG.kitActiveMinInterviews,
    kitWindowDays: DEFAULT_INTERVIEWER_LOAD_CONFIG.kitWindowDays,
    staleScheduledHours: DEFAULT_INTERVIEWER_LOAD_CONFIG.staleScheduledHours,
    chaseAfterHours: DEFAULT_INTERVIEWER_LOAD_CONFIG.chaseAfterHours,
    countScorecardOnlyInterviews: true,
    ...(input.config ?? {}),
  };
  const now = input.now ?? new Date();
  const from = addWeeks(startOfWeek(now), -(input.weeksBack ?? CALENDAR_WEEKS_BACK));
  const reqById = new Map(input.requisitions.map(r => [r.req_id, r]));
  const nameById = new Map(input.users.map(u => [u.user_id, u.name]));
  const nameOf = (id: string | null | undefined) => (id ? nameById.get(id) ?? null : null);
  const candidateById = new Map(input.candidates.map(c => [c.candidate_id, c]));
  const { sittings, hostedSittings, unplaced } = classifyInterviewSittings(input.events, id => candidateById.get(id), now, config.staleScheduledHours, { countScorecardOnly: config.countScorecardOnlyInterviews, timezone: config.timezone, bookedKits: input.bookedKits, interviewSteps: config.interviewSteps });

  // Completed interviews per person, by kind, as sorted start times. Hosted
  // sittings (a lunch) are no interview, so no experience either.
  const history = new Map<string, { all: number[]; byKit: Map<string, number[]> }>();
  let earliest: Date | null = null;
  for (const p of sittings) {
    // Recorded sittings count: the person demonstrably sat that interview.
    if (!p.completed && p.status !== 'recorded') continue;
    if (!earliest || p.startedAt < earliest) earliest = p.startedAt;
    const key = kitKey(p.kit);
    for (const id of p.interviewerIds) {
      let h = history.get(id);
      if (!h) { h = { all: [], byKit: new Map() }; history.set(id, h); }
      h.all.push(p.startedAt.getTime());
      if (key) {
        const list = h.byKit.get(key);
        if (list) list.push(p.startedAt.getTime()); else h.byKit.set(key, [p.startedAt.getTime()]);
      }
    }
  }
  for (const h of history.values()) {
    h.all.sort((a, b) => a - b);
    for (const list of h.byKit.values()) list.sort((a, b) => a - b);
  }

  const cutoff = input.historyCutoff ?? null;
  const countsFrom = earliest && cutoff && cutoff > earliest ? cutoff : earliest;
  const windowMs = config.kitWindowDays * 86400000;
  const interviews: CalendarInterview[] = [];
  // Hosted sittings are listed too, flagged: the record of who covered them.
  for (const p of hostedSittings.length ? [...sittings, ...hostedSittings] : sittings) {
    if (p.startedAt < from) continue;
    const req = reqById.get(p.reqId);
    const candidate = candidateById.get(p.candidateId);
    const start = p.startedAt.getTime();
    const key = kitKey(p.kit);
    const partial = !!countsFrom && countsFrom.getTime() > start - windowMs;
    interviews.push({
      eventId: p.event.event_id,
      status: p.status,
      datedBy: p.datedBy,
      closedBefore: p.closedBefore,
      candidateClosed: !!candidate && (candidate.disposition !== CandidateDisposition.Active || !!candidate.hired_at),
      stage: p.stage,
      kit: p.kit,
      startedAt: p.startedAt,
      endedAt: p.endedAt,
      durationMin: p.durationMin,
      rescheduleCount: p.rescheduleCount,
      reschedule: p.reschedule,
      cancelledAt: p.cancelledAt,
      candidateId: p.candidateId,
      atsCandidateId: candidate?.ats_candidate_id ?? null,
      reqId: p.reqId,
      reqTitle: req?.req_title ?? null,
      reqNumber: req?.req_number ?? null,
      recruiterId: req?.recruiter_id || null,
      recruiterName: nameOf(req?.recruiter_id),
      hiringManagerId: req?.hiring_manager_id || null,
      hiringManagerName: nameOf(req?.hiring_manager_id),
      // A recorded sitting's event is the scorecard, whose actor is the
      // interviewer who filed it: nobody scheduled it, so nobody is named.
      scheduledByName: p.status === 'recorded' ? null : nameOf(organizerOf(p.event)),
      scheduledById: p.status === 'recorded' ? null : organizerOf(p.event),
      ...(p.hosted ? { hosted: true as const } : {}),
      interviewers: p.interviewerIds.map(id => {
        const h = history.get(id);
        const kitCount = key ? countIn(h?.byKit.get(key), start - windowMs, start) : 0;
        const response = p.responses[id];
        const card = p.scorecards?.get(id) ?? null;
        return {
          id,
          name: nameOf(id),
          response: typeof response === 'string' && RESPONSES.has(response) ? (response as InviteResponse) : null,
          kitCount,
          windowCount: countIn(h?.all, start - windowMs, start),
          experienced: kitCount >= config.kitActiveMinInterviews,
          partial,
          scorecard: card ? { submittedAt: card.submittedAt, recommendation: card.recommendation } : null,
        };
      }),
    });
  }
  interviews.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || a.eventId.localeCompare(b.eventId));
  // Some sources carry no interviewer names at all: then "no interviewer"
  // says nothing about any one interview, and the panel checks are off.
  if (interviews.length > 0 && !interviews.some(iv => iv.interviewers.length > 0)) config.interviewersRecorded = false;
  return { asOf: now, interviews, from, countsFrom, countsFromWindow: !!countsFrom && countsFrom === cutoff, unplaced, config };
}

const liveStatus = (lastMoment: Date, now: Date, config: Pick<CalendarConfig, 'staleScheduledHours'>): 'booked' | 'lapsed' =>
  differenceInHours(now, lastMoment) >= config.staleScheduledHours ? 'lapsed' : 'booked';

/** How the candidate's application closed before `slot`, from the dates the ATS recorded; null when it did not. */
function closedBeforeSlot(c: Candidate | undefined, slot: Date): ClosedBefore | null {
  if (!c) return null;
  const dates: ClosedBefore[] = [];
  if (c.withdrawn_at) dates.push({ kind: 'withdrew', at: c.withdrawn_at });
  if (c.rejected_at) dates.push({ kind: 'rejected', at: c.rejected_at });
  if (c.hired_at) dates.push({ kind: 'hired', at: c.hired_at });
  if (c.transferred_at) dates.push({ kind: 'transferred', at: c.transferred_at });
  const before = dates.filter(d => d.at < slot).sort((a, b) => a.at.getTime() - b.at.getTime());
  return before[0] ?? null;
}

/**
 * The status on the page's clock. The list is built once per data load; a
 * booked interview whose end passes the stale mark while the page stays open
 * turns 'lapsed' here, the same rule the build applies.
 */
export function withLiveStatus(iv: CalendarInterview, now: Date, config: CalendarConfig): CalendarInterview {
  return iv.status === 'booked' && liveStatus(iv.endedAt ?? iv.startedAt, now, config) === 'lapsed' ? { ...iv, status: 'lapsed' } : iv;
}

// ── On the page: arithmetic over the built list ────────────────────────────

/** Interviews starting in [start, end), from a list sorted by start. */
export function interviewsInRange(sorted: CalendarInterview[], start: Date, end: Date): CalendarInterview[] {
  const at = (target: number) => {
    let lo = 0;
    let hi = sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid].startedAt.getTime() < target) lo = mid + 1; else hi = mid;
    }
    return lo;
  };
  return sorted.slice(at(start.getTime()), at(end.getTime()));
}

/** What a visit is grouped by: one candidate, one stage, one local day. */
export type VisitMember = Pick<CalendarInterview, 'candidateId' | 'stage' | 'startedAt' | 'endedAt'>;

/** One candidate's interviews at one stage on one day (groupVisits: what the calendar draws as one block), or one loop (groupLoops: what a held count counts once). */
export interface CalendarVisit<T extends VisitMember = CalendarInterview> {
  key: string;
  /** The local day of the first start. */
  day: Date;
  stage: CalendarStage;
  startedAt: Date;
  /** The latest recorded end; null when no interview on the visit recorded one. */
  endedAt: Date | null;
  interviews: T[];
  /** Candidate and role facts, shared by every interview on the visit. */
  first: T;
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Members grouped by `keyOf`, each group dated by its earliest start (on `dayOf`'s clock, else the viewer's); sorted by start. */
function groupByKey<T extends VisitMember>(members: readonly T[], keyOf: (m: T) => string, dayOf?: (m: T) => Date): CalendarVisit<T>[] {
  const byKey = new Map<string, CalendarVisit<T>>();
  for (const iv of members) {
    const key = keyOf(iv);
    const visit = byKey.get(key);
    if (!visit) {
      byKey.set(key, { key, day: iv.startedAt, stage: iv.stage, startedAt: iv.startedAt, endedAt: iv.endedAt, interviews: [iv], first: iv });
      continue;
    }
    visit.interviews.push(iv);
    if (iv.startedAt < visit.startedAt) { visit.startedAt = iv.startedAt; visit.first = iv; }
    if (iv.endedAt && (!visit.endedAt || iv.endedAt > visit.endedAt)) visit.endedAt = iv.endedAt;
  }
  const visits = [...byKey.values()];
  for (const v of visits) {
    v.day = dayOf ? dayOf(v.first) : startOfDay(v.startedAt);
    v.interviews.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  }
  return visits.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || a.key.localeCompare(b.key));
}

/**
 * The calendar's blocks: one candidate's interviews at one stage on one local
 * day. `dayOf` puts each interview on another clock's day (the calendar's
 * office time: the viewer's local midnight of the office's date); without it,
 * the viewer's day. The held-count rule (groupLoops) always keeps the viewer's.
 */
export function groupVisits<T extends VisitMember = CalendarInterview>(interviews: T[], dayOf?: (iv: T) => Date): CalendarVisit<T>[] {
  return groupByKey(interviews, iv => `${iv.candidateId}|${iv.stage}|${dayKey(dayOf ? dayOf(iv) : iv.startedAt)}`, dayOf);
}

/** What a loop is grouped by: a visit's fields and the Greenhouse interview step the record carries. */
export type LoopMember = VisitMember & { stepId: string | null };

/**
 * The counting rule for held screens, HM screens and full loops: one
 * interview counted once, however many sittings or days it took. One
 * candidate's records at one stage are one loop when they share a Greenhouse
 * interview step (`gh_interview_id`, the job's interview, which every sitting
 * of a panel split over two days carries) or a local day (the calendar's
 * visit, so records with no step keep the per-day rule, and two interviews of
 * one onsite day are still one onsite). Different steps on different days
 * stay separate loops, and so do different stages. No time limit joins or
 * splits a step: its sittings are one loop however far apart.
 *
 * A loop is dated by its first sitting, and its key is the calendar visit
 * key of that first sitting's day, so a one-day loop keeps the visit's key.
 * Ask it of every record a count can see at once (held and booked together),
 * then group each set with groupLoops over the same keys: a booked sitting of
 * a step already held carries the held loop's key.
 */
export function loopKeysOf<T extends LoopMember>(members: readonly T[]): Map<T, string> {
  const parent = members.map((_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; }
    return i;
  };
  const firstWith = new Map<string, number>();
  const link = (key: string, i: number) => {
    const j = firstWith.get(key);
    if (j === undefined) { firstWith.set(key, i); return; }
    const a = find(j);
    const b = find(i);
    if (a !== b) parent[b] = a;
  };
  members.forEach((m, i) => {
    const base = `${m.candidateId}|${m.stage}`;
    link(`${base}|${dayKey(m.startedAt)}`, i);
    if (m.stepId) link(`${base}#${m.stepId}`, i);
  });
  const earliest = new Map<number, T>();
  members.forEach((m, i) => {
    const root = find(i);
    const e = earliest.get(root);
    if (!e || m.startedAt < e.startedAt) earliest.set(root, m);
  });
  const keys = new Map<T, string>();
  members.forEach((m, i) => {
    const e = earliest.get(find(i)) as T;
    keys.set(m, `${e.candidateId}|${e.stage}|${dayKey(e.startedAt)}`);
  });
  return keys;
}

/** Loops (loopKeysOf), dated by their first sitting. Pass `keys` worked out over a wider set to group a part of it. */
export function groupLoops<T extends LoopMember>(members: T[], keys: Map<T, string> = loopKeysOf(members)): CalendarVisit<T>[] {
  return groupByKey(members, m => keys.get(m) as string);
}

export interface VisitFlags {
  /** Interviews with a panel and no one on it experienced in that interview. */
  inexperienced: number;
  /** Booked invites an interviewer declined. */
  declined: number;
  /** Booked invites still awaiting a reply. */
  awaitingReply: number;
  /** Scorecards owed longer than chaseAfterHours after a held interview, on candidates still in play. */
  overdueScorecards: number;
  /** Booked interviews whose end passed with no completion. */
  lapsed: number;
  rescheduled: number;
  /** Interviews with no interviewer recorded. */
  noInterviewers: number;
}

export function visitFlags(visit: Pick<CalendarVisit, 'interviews'>, now: Date, config: CalendarConfig): VisitFlags {
  const flags: VisitFlags = { inexperienced: 0, declined: 0, awaitingReply: 0, overdueScorecards: 0, lapsed: 0, rescheduled: 0, noInterviewers: 0 };
  for (const iv of visit.interviews) {
    // A hosted sitting (a lunch, a walk-out) is no interview and never needs
    // a look: no scorecard, panel, experience, lapse or invite-reply check.
    // Its people are shown on it; a declined invite there flags nothing.
    if (iv.hosted) continue;
    if (iv.status === 'lapsed') { flags.lapsed++; continue; }
    if (iv.status === 'closed' || iv.status === 'cancelled') continue;
    // A recorded sitting's panel is the one interviewer who ran it, and its
    // card is the record: no one else was owed one, and the panel is not
    // judged for experience on an interview Greenhouse never booked.
    if (iv.status === 'recorded') continue;
    if (iv.interviewers.length === 0) { if (config.interviewersRecorded !== false) flags.noInterviewers++; }
    // Unknown is not "new": a panel whose history is partial is not flagged
    // unless someone on it already reaches the threshold (then it is fine).
    else if (iv.kit && !iv.interviewers.some(p => p.experienced) && !iv.interviewers.some(p => p.partial)) flags.inexperienced++;
    if (iv.rescheduleCount > 0) flags.rescheduled++;
    if (iv.status === 'booked') {
      flags.declined += iv.interviewers.filter(p => p.response === 'declined').length;
      flags.awaitingReply += iv.interviewers.filter(p => p.response === 'needs_action').length;
    } else if (!iv.candidateClosed && differenceInHours(now, iv.endedAt ?? iv.startedAt) >= config.chaseAfterHours) {
      // Only candidates still in play are chased, as on Interviewers.
      flags.overdueScorecards += iv.interviewers.filter(p => !p.scorecard).length;
    }
  }
  return flags;
}

export const hasFlags = (f: VisitFlags) => f.inexperienced + f.declined + f.overdueScorecards + f.lapsed + f.noInterviewers > 0;

/** The seven days of a week, Monday first. */
export function weekDays(weekStart: Date): Date[] {
  return Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
}

export function visitsByStage(visits: CalendarVisit[]): Record<CalendarStage, CalendarVisit[]> {
  const out = { SCREEN: [], HM_SCREEN: [], ONSITE: [], FINAL: [] } as Record<CalendarStage, CalendarVisit[]>;
  for (const v of visits) out[v.stage].push(v);
  return out;
}

export const sameDay = (a: Date, b: Date) => dayKey(a) === dayKey(b);

/** The status a person reads for one interview, from the ATS's own state and the clock. */
const CLOSED_VERB: Record<ClosedBefore['kind'], string> = {
  withdrew: 'Candidate withdrew',
  rejected: 'Candidate was rejected',
  hired: 'Candidate was hired',
  transferred: 'Candidate moved to another role',
};

/**
 * `datedBy` is read for a recorded sitting (a row built elsewhere may not
 * carry it: then the label says it is recorded, not how it is dated).
 */
export function interviewStatusLabel(iv: Pick<CalendarInterview, 'status' | 'startedAt' | 'endedAt' | 'closedBefore'> & { cancelledAt?: Date | null; datedBy?: SittingDatedBy }, now: Date): string {
  if (iv.status === 'completed') return 'Completed';
  if (iv.status === 'recorded') return iv.datedBy === 'submission' ? `${RECORDED_SITTING_LABEL}, dated by scorecard submission` : RECORDED_SITTING_LABEL;
  if (iv.status === 'held' && iv.cancelledAt) return 'Held · a scorecard was filed, though Greenhouse shows it cancelled';
  if (iv.status === 'held') return 'Held · not marked complete in Greenhouse';
  if (iv.status === 'closed' && iv.closedBefore) return `${CLOSED_VERB[iv.closedBefore.kind]} ${format(iv.closedBefore.at, 'MMM d')}, before this slot`;
  if (iv.status === 'lapsed') return 'Did not happen (cancelled or never marked)';
  if (iv.status === 'cancelled') return 'Cancelled in Greenhouse';
  if (iv.startedAt > now) return 'Booked';
  if (iv.endedAt && iv.endedAt > now) return 'In progress';
  return 'Not marked complete yet';
}

/** What a drawer row reads from a visit's interviews. */
export type EvidenceVisitInterview = VisitMember
  & Pick<CalendarInterview, 'kit' | 'status' | 'closedBefore' | 'atsCandidateId' | 'reqId' | 'reqNumber' | 'reqTitle' | 'recruiterName' | 'hiringManagerName'>
  & Partial<Pick<CalendarInterview, 'datedBy'>>
  & { interviewers: Array<Pick<CalendarInterviewer, 'id' | 'name'>> };

/** The drawer row for a visit: the candidate, the role, and the interview facts. */
export function visitEvidenceRow(visit: CalendarVisit<EvidenceVisitInterview>, now: Date): EvidenceRow {
  const iv = visit.first;
  // One entry per person; a name the ATS did not give stays null (the
  // drawer prints it as unknown, never as a masked pseudonym).
  const byId = new Map<string, string | null>();
  for (const x of visit.interviews) for (const p of x.interviewers) byId.set(p.id, p.name);
  const statuses = new Set(visit.interviews.map(x => interviewStatusLabel(x, now)));
  // A loop held over several days lists each day: its first start and last end.
  // A recorded sitting's start is a day at a placeholder noon, so a booked
  // slot on the same day sets the day's time and the recorded one never does.
  const days: Array<{ startedAt: Date; endedAt: Date | null; dateOnly?: boolean }> = [];
  for (const x of visit.interviews) {
    const day = days[days.length - 1];
    const slot = x.status !== 'recorded';
    if (!day || !sameDay(day.startedAt, x.startedAt)) { days.push({ startedAt: x.startedAt, endedAt: x.endedAt, ...(slot ? {} : { dateOnly: true }) }); continue; }
    if (slot && day.dateOnly) { day.startedAt = x.startedAt; delete day.dateOnly; }
    if (x.endedAt && (!day.endedAt || x.endedAt > day.endedAt)) day.endedAt = x.endedAt;
  }
  const dateOnly = days.every(day => day.dateOnly);
  // The row's date: the first start a slot recorded; a recorded day stands in only when no day is timed.
  const at = days.find(day => !day.dateOnly)?.startedAt ?? visit.startedAt;
  return {
    candidateId: iv.candidateId,
    atsCandidateId: iv.atsCandidateId,
    reqId: iv.reqId,
    reqNumber: iv.reqNumber,
    reqTitle: iv.reqTitle,
    currentStage: CALENDAR_STAGE_LABEL[visit.stage],
    reason: null,
    at,
    recruiterName: iv.recruiterName,
    hiringManagerName: iv.hiringManagerName,
    interview: {
      stage: CALENDAR_STAGE_LABEL[visit.stage],
      kits: [...new Set(visit.interviews.map(x => x.kit).filter((k): k is string => !!k))],
      interviewers: [...byId.values()],
      endsAt: visit.endedAt,
      days,
      ...(dateOnly ? { dateOnly } : {}),
      status: [...statuses].join(' · '),
    },
  };
}
