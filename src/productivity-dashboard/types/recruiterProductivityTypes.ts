/**
 * Recruiter productivity: the report the Activity page ("Productivity") reads.
 *
 * The metrics worker builds it once per run (Phase 9g) and posts it in the
 * cc-data payload as `CCWorkerData.recruiterProductivity`; the page counts
 * nothing itself. Every count carries the ids it counted, so every number
 * opens its rows.
 *
 * Measures and credit (operator decisions, 2026-09-29):
 *   sourced      applications with a source credit (`getSourceCreditId`) on a channel that shows sourcing (`isSourcedCredit`), dated by applied_at
 *   screens      held visits at SCREEN, credited to whoever sat them (`screenCreditOf`, every row kind)
 *   hm_screens   held visits at HM_SCREEN
 *   full_loops   held visits at ONSITE or FINAL, together (FB's "Full loops"); no separate FINAL column
 *   offers       candidates with offer_extended_at in the range (after the clock too, as the Overview counts)
 *   hires        effective hires with hired_at in the range (after the clock too, as the Overview counts)
 *
 * HM screens, full loops, offers and hires are credited two ways:
 *   - a recruiter row counts them by the application's credited recruiter
 *     (`getCandidateRecruiterId`); null or no row goes to Unattributed, so
 *     recruiter rows + Unattributed = the team total;
 *   - a sourcer row counts them by the application's source credit
 *     (`getSourceCreditId`), on top of the recruiter's credit. A sourced
 *     candidate counts for both their sourcer and their recruiter; the team
 *     total counts each application or visit once.
 *
 * Outreach is not in the report: the page merges it on the main thread from
 * `useOutreach` (small weekly rows). The page passes back the PlatoVue people
 * Juicebox matched with outreach in the range (`sourcerIds`), so a sourcer
 * who qualifies only through outreach gets a report row of their own, and
 * those with outreach in the recent weeks (`recentSourcerIds`), which the
 * week-to-week rows read instead, whatever the range.
 *
 * Dates are epoch milliseconds so the report survives the worker hand-off and
 * the snapshot store unchanged. Ids only: no names, no emails. Display names
 * are resolved in the component so masking applies.
 */

import type { CalendarStage, CalendarStatus } from '../services/interviewCalendarService';
import type { ScreenCreditBasis } from '../services/enrichment/screenCredit';

// ─────────────────────────────────────────────────────────────
// Shared constants (one definition; recruiterActivityTypes re-exports them)
// ─────────────────────────────────────────────────────────────

/** The row key of the residual: work credited to someone without a row, or to no one. */
export const UNATTRIBUTED_ROW_KEY = '__unattributed__';

/**
 * Display bands and follow-up ages.
 *
 * `backlogDays` and `nudgeDays` decide which follow-ups are listed and
 * `scorecardGraceHours` when a scorecard is owed (the data contract: 48h).
 * The rest decide only what a cell looks like.
 */
export const ACTIVITY_BANDS = {
  /** An application in the APPLIED bin older than this is "waiting". */
  backlogDays: 7,
  /** Red once the oldest waiting application passes this age. */
  oldestWaitingRedDays: 14,
  /** A scorecard is only chased once the interview is this old (contract: 48h). */
  scorecardGraceHours: 48,
  /** Amber on the chase list once a scorecard has been owed this long. */
  scorecardOverdueDays: 3,
  /** An active candidate untouched this long needs a nudge. */
  nudgeDays: 14,
} as const;

/** Row caps. A chase or nudge list is read, not scrolled through in thousands. */
export const ACTIVITY_LIST_LIMIT = 100;

// ─────────────────────────────────────────────────────────────
// Measures
// ─────────────────────────────────────────────────────────────

/** Raw counts, or each count carrying its role's complexity score. The report carries both. */
export type ProductivityMode = 'raw' | 'weighted';

/** Measures counted from held interview visits. */
export type HeldMeasure = 'screens' | 'hm_screens' | 'full_loops';
/** Every measure the report counts (outreach is merged on the page). */
export type AtsMeasure = 'sourced' | HeldMeasure | 'offers' | 'hires';
/** Measures a sourcer row credits by source (`getSourceCreditId`) and a recruiter row by credited recruiter. */
export type DownstreamMeasure = 'hm_screens' | 'full_loops' | 'offers' | 'hires';
/** The item lists behind the measures that are not visits, and the "as of today" offer lines. */
export type ItemList = 'sourced' | 'offers' | 'hires' | 'waiting' | 'notSent';
export type ProductivityRowKind = 'recruiter' | 'sourcer' | 'unattributed';

export const HELD_MEASURES: readonly HeldMeasure[] = ['screens', 'hm_screens', 'full_loops'];
/** Table and tile order (funnel order). */
export const ATS_MEASURES: readonly AtsMeasure[] = ['sourced', 'screens', 'hm_screens', 'full_loops', 'offers', 'hires'];
export const DOWNSTREAM_MEASURES: readonly DownstreamMeasure[] = ['hm_screens', 'full_loops', 'offers', 'hires'];

/** Which held measure a visit at each calendar stage counts toward. Full loops = ONSITE + FINAL. */
export const HELD_MEASURE_OF_STAGE: Readonly<Record<CalendarStage, HeldMeasure>> = {
  SCREEN: 'screens',
  HM_SCREEN: 'hm_screens',
  ONSITE: 'full_loops',
  FINAL: 'full_loops',
};

// ─────────────────────────────────────────────────────────────
// Visits, items, cells
// ─────────────────────────────────────────────────────────────

export interface ProductivityInterview {
  eventId: string;
  startedAt: number;
  endedAt: number | null;
  kit: string | null;
  status: CalendarStatus;
  interviewerIds: string[];
}

/**
 * One interview counted once (interviewCalendarService loopKeysOf: one
 * application's sittings at a stage that share a Greenhouse interview step or
 * a local day), held (dated by its first held sitting) or booked ahead
 * (cadence weeks; a step already held is never also booked). `interviews`
 * lists every sitting, across days.
 */
export interface ProductivityVisit {
  key: string;
  candidateId: string;
  reqId: string;
  /** The calendar stage; ONSITE and FINAL both count as full loops. */
  stage: CalendarStage;
  /** The first sitting's start: what dates the loop. */
  startedAt: number;
  state: 'held' | 'booked';
  interviews: ProductivityInterview[];
  /** Screens: screenCreditOf over the interviews (union). Other stages: [getCandidateRecruiterId] or []. */
  creditIds: string[];
  creditBasis: ScreenCreditBasis | 'credited_recruiter';
  /** The application's source credit (getSourceCreditId), which a sourcer row counts HM screens and full loops by. */
  sourceCreditId: string | null;
  /** complexityScores.get(reqId) || 1, from the same metrics run. */
  weight: number;
}

export interface ProductivityItem {
  candidateId: string;
  reqId: string;
  /** The date that put it in its list (applied, offer extended, hired); null for the as-of-today lists without one. */
  at: number | null;
  /** getCandidateRecruiterId; for `sourced`, the source credit. */
  creditId: string | null;
  /** The application's source credit (getSourceCreditId), which a sourcer row counts offers and hires by. */
  sourceCreditId: string | null;
  weight: number;
}

/** `ids` index into report.visits (held measures) or report.items[list] (the rest). */
export interface ProductivityCell {
  count: number;
  weighted: number;
  ids: number[];
}

/** Held screens old enough to judge, and whether the candidate reached HM_SCREEN or later afterwards. Ids index into report.visits. */
export interface PassThrough {
  matured: number;
  advanced: number;
  pending: number;
  advancedIds: number[];
  missedIds: number[];
  pendingIds: number[];
}

// ─────────────────────────────────────────────────────────────
// Rows, weeks, cadence
// ─────────────────────────────────────────────────────────────

export interface ProductivityRow {
  /** User id, or UNATTRIBUTED_ROW_KEY. */
  key: string;
  /** Recruiter rows credit downstream measures by credited recruiter; sourcer rows by source credit. */
  kind: ProductivityRowKind;
  openReqsOwned: number;
  /** The reqs behind openReqsOwned. Absent on a report stored before it was kept. */
  openReqIds?: string[];
  cells: Record<AtsMeasure, ProductivityCell>;
  screenPassThrough: PassThrough;
  /**
   * Every PlatoVue record of the row's person (records sharing an email are
   * one person, keyed by their primary record), when there is more than one:
   * a list keyed by another record, such as the leaderboard by req owner,
   * finds the row through these. Absent on a single-record row and on a
   * report stored before rows were merged by person.
   */
  userIds?: string[];
}

export interface ProductivityWeek {
  /** Local Monday. */
  start: number;
  end: number;
  /** Days of the week inside the range (7 unless an edge week). */
  daysInRange: number;
  cells: Record<AtsMeasure, ProductivityCell>;
  screenPassThrough: PassThrough;
}

/** How many weeks the week-to-week view looks back, this week included. */
export const RECENT_WEEKS = 8;

/**
 * One of the RECENT_WEEKS weeks ending this week, counted the way the range is
 * (same rows, same credit) but whatever range is selected, so a week-to-week
 * view has last week and before even when the range is this week. This week
 * is counted to the clock, as the tiles' "this week" is.
 */
/**
 * How many weeks the quality section (positive response rate, screen
 * pass-through) looks back, this week included, whatever the master range:
 * both rates need weeks old enough to judge, which "This week" never has.
 */
export const QUALITY_WEEKS = 12;

/** One of the QUALITY_WEEKS weeks ending this week: screen pass-through by screen week. */
export interface ProductivityQualityWeek {
  start: number;
  end: number;
  /** Days of the week counted: the data window can cut the first week short, the clock this one. */
  daysCounted: number;
  screenPassThrough: PassThrough;
}

export interface ProductivityRecentWeek {
  start: number;
  end: number;
  /** Days of the week counted: the data window can cut the first week short, the clock this one. */
  daysCounted: number;
  cells: Record<AtsMeasure, ProductivityCell>;
  /** What was counted as far into this week as the clock is into its own (the same weekday and time), for a fair week-on-week. */
  toDate: Record<AtsMeasure, ProductivityCell>;
  /** The same counts per row key (the Unattributed residual included). */
  rows: Record<string, Record<AtsMeasure, ProductivityCell>>;
}

export interface ProductivityCadence {
  thisWeek: {
    start: number;
    end: number;
    held: Record<HeldMeasure, ProductivityCell>;
    bookedAhead: Record<HeldMeasure, ProductivityCell>;
    offers: ProductivityCell;
    hires: ProductivityCell;
  };
  nextWeek: {
    start: number;
    end: number;
    booked: Record<HeldMeasure, ProductivityCell>;
  };
}

// ─────────────────────────────────────────────────────────────
// Follow-ups (as of the clock)
// ─────────────────────────────────────────────────────────────

/** A dated row behind a follow-up count; converted to an EvidenceRef on click. */
export interface ProductivityRef {
  candidateId: string;
  at: number | null;
  /** The event counted, when one event can sit on more than one row. */
  eventId?: string;
  stage?: string | null;
  reason?: string | null;
}

/** One scorecard owed: an interviewer on a sitting held in the range with no card matched, past the grace. */
export interface ScorecardChaseRow {
  candidateId: string;
  reqId: string;
  /** The sitting's interview event. */
  eventId: string;
  stage: CalendarStage;
  interviewAt: number;
  daysWaiting: number;
  /** Null renders as an em dash. */
  interviewerId: string | null;
  /** Interview name from metadata ("Onsite"), when present. */
  interviewName: string | null;
  /** Who chases the card: the requisition's recruiter. */
  chaserId: string | null;
}

/** One active candidate untouched for ACTIVITY_BANDS.nudgeDays or more. */
export interface NudgeRow {
  candidateId: string;
  reqId: string;
  lastActivityAt: number | null;
  daysSinceActivity: number | null;
  /** Event type of the last logged action, or null when none was logged. */
  lastEventType: string | null;
  /** The earliest interview booked for after the clock; an appointment, never activity. */
  scheduledFor: number | null;
}

/** One requisition's share of the applied bin. */
export interface BacklogReqRow {
  reqId: string;
  appliedNow: number;
  /** Of `appliedNow`, those waiting more than ACTIVITY_BANDS.backlogDays. */
  backlog: number;
  oldestWaitingDays: number | null;
  oldestApplicationAt: number | null;
  /** The application waiting longest, for the ATS link. */
  oldestCandidateId: string | null;
  appliedNowRefs: ProductivityRef[];
  backlogRefs: ProductivityRef[];
}

export interface ActivityFollowUps {
  asOf: number;
  scorecards: {
    /** Per interviewer owed, past the 48h grace. */
    owed: number;
    /** Filed more than 48h after the sitting ended. */
    late: number;
    /** Not in yet, still inside the grace. */
    notDue: number;
    /** Sittings whose cards cannot be checked (no interviewer recorded, or an unnamed card). */
    unchecked: number;
    /** Of `owed`, past ACTIVITY_BANDS.scorecardOverdueDays. */
    overdue: number;
    oldestOwedDays: number | null;
    /** Held sittings in the range the cards were checked against. */
    sittingsHeld: number;
    /** False when no held sitting names its interviewers, so `owed` is not a count of what is owed. */
    interviewerMetadataAvailable: boolean;
    owedRefs: ProductivityRef[];
    lateRefs: ProductivityRef[];
    notDueRefs: ProductivityRef[];
    uncheckedRefs: ProductivityRef[];
    /** Longest wait first, capped at ACTIVITY_LIST_LIMIT; `owed` is the count before the cap. */
    chase: ScorecardChaseRow[];
    /** Every owed card, longest wait first: `chase` before the cap, so a count per interviewer adds up to `owed`. */
    owedRows: ScorecardChaseRow[];
    /**
     * Every owed card on any requisition, before the master filters cut the
     * reqs (still in the range), longest wait first; no count reads it. For a
     * page whose scope sets a filter aside, which narrows it to its own roles.
     * Absent on a report stored before it existed.
     */
    owedRowsAllReqs?: ScorecardChaseRow[];
  };
  untouched: {
    /** Untouched ACTIVITY_BANDS.nudgeDays or more. */
    count: number;
    refs: ProductivityRef[];
    /** The distribution behind the count's drawer, by days since the last logged action. */
    buckets: { lt7: ProductivityRef[]; d7to14: ProductivityRef[]; d14to30: ProductivityRef[]; d30plus: ProductivityRef[] };
    /** Longest silence first, capped at ACTIVITY_LIST_LIMIT. */
    nudges: NudgeRow[];
  };
  backlog: {
    /** Applications in APPLIED older than ACTIVITY_BANDS.backlogDays. */
    count: number;
    refs: ProductivityRef[];
    oldestWaitingDays: number | null;
    /** Per requisition, most waiting first. */
    reqs: BacklogReqRow[];
  };
}

// ─────────────────────────────────────────────────────────────
// The report
// ─────────────────────────────────────────────────────────────

/**
 * The rows behind each footnote count, so every footnote opens them. Under the
 * Recruiters filter each list holds only the selected people's items, as the
 * counts do.
 */
export interface ProductivityNoteRefs {
  /** Offers accepted or declined in the period with no extended date, dated by the decision. */
  offersWithoutDate: ProductivityRef[];
  /** Sourced applications (credit on a sourcing channel) with no applied date (undated). */
  sourcedWithoutAddDate: ProductivityRef[];
  /** Applications on a sourcing channel added in the period with no source credit, dated by applied_at. */
  sourcedUncreditedChannelSourced: ProductivityRef[];
  /** Interview records in the period the calendar cannot place at a stage (eventId set). */
  unplacedInterviews: ProductivityRef[];
  /** Indexes into report.visits. */
  screensWithoutRowCredit: number[];
  screensMultiCredited: number[];
  /** The in-scope reqs that count as weight 1.0: no complexity score. */
  unscoredReqIds: string[];
}

export interface RecruiterProductivityNotes {
  offersWithoutDate: number;
  sourcedWithoutAddDate: number;
  unplacedInterviews: number;
  screensWithoutRowCredit: number;
  screensMultiCredited: number;
  sourcedUncreditedChannelSourced: number;
  /** Per downstream measure: team items also counted on a sourcer row (the recruiter row counts them too). */
  downstreamOnSourcerRows: Record<DownstreamMeasure, number>;
  /**
   * Offers and hires dated after the counted-through day: in the team and row
   * totals (they count through the range end), in no week row (the weeks run
   * through the counted-through day). Σ week rows + these = the team total.
   * Absent on a report stored before it was split out.
   */
  afterCountedThrough?: { offers: ProductivityCell; hires: ProductivityCell };
  /** The rows behind the counts above. Absent on a report stored before notes carried them. */
  refs?: ProductivityNoteRefs;
  /**
   * Does the loaded data carry a source credit (sourced by) on any
   * application? False: Sourced is unknown ("—"), not 0. Absent on a report
   * stored before it was asked (read as recorded).
   */
  sourceCreditRecorded?: boolean;
}

export interface RecruiterProductivityReport {
  version: 1;
  /** The run's heldAsOf: nothing dated after it is held or an add (offers and hires count through the range end). */
  asOf: number;
  /** The master range; countedThrough = min(end, end of the clock's day). */
  range: { start: number; end: number; countedThrough: number };
  /** Per held measure: does the data record interviews there? full_loops is true when ONSITE or FINAL is. */
  recorded: Record<HeldMeasure, boolean>;
  /** heldSeriesUnknownNote wording, or null when every held measure is known. */
  unknownNote: string | null;
  /**
   * The people the report narrowed rows to, by their row key (the person's
   * primary record; picking any record of a person picks them); null with no
   * Recruiters filter.
   */
  selection: string[] | null;
  /**
   * Every PlatoVue record of the selected people: what a list keyed by user
   * id (team goals) narrows by. Absent on a report stored before rows were
   * merged by person.
   */
  selectionUserIds?: string[] | null;
  /**
   * The master filters, by label, that narrowed this run's counts and not
   * Juicebox outreach (Function, Level, ...): the page hides the ATS goal
   * lines by them, so they describe the same run as the counts. Absent on a
   * report stored before it was recorded.
   */
  atsNarrowedBy?: string[];
  /**
   * The values of those filters, as this run used them (functions, levels,
   * ...), keyed by filter: so a description of the run names what it was
   * narrowed to, not what the live filters moved to since. Absent on a
   * report stored before it was recorded.
   */
  atsNarrowedValues?: Partial<Record<string, string[]>>;
  /** People rows by name; the Unattributed residual last. */
  rows: ProductivityRow[];
  /** Distinct items: each visit or application once, however many rows credit it. */
  team: Record<AtsMeasure, ProductivityCell>;
  weeks: ProductivityWeek[];
  /** Null unless the range includes asOf. */
  cadence: ProductivityCadence | null;
  /** The RECENT_WEEKS weeks ending this week, oldest first. Absent on reports cached before it existed. */
  recentWeeks?: ProductivityRecentWeek[];
  /** The QUALITY_WEEKS weeks ending this week, oldest first, for the quality section. Absent on cached reports. */
  qualityWeeks?: ProductivityQualityWeek[];
  /** Who has a row in the recent weeks and as what, by the recent weeks' own window (absent on cached reports). */
  recentRowKinds?: Record<string, Exclude<ProductivityRowKind, 'unattributed'>>;
  /** Open reqs in the filters by owner (the person's primary record), every owner with or without a row (absent on cached reports). */
  openReqIdsByOwner?: Record<string, string[]>;
  offersNow: { waiting: ProductivityCell; notSent: ProductivityCell };
  visits: ProductivityVisit[];
  items: Record<ItemList, ProductivityItem[]>;
  maturityDays: number | null;
  unscoredReqsInScope: number;
  notes: RecruiterProductivityNotes;
  followUps: ActivityFollowUps;
  /**
   * The Juicebox-matched user ids the main thread passed (people with
   * outreach in the range); those actionable and without a recruiter row got
   * a sourcer row. Absent when none were passed.
   */
  sourcerIds?: string[];
  /**
   * The Juicebox-matched user ids with outreach in the recent weeks, which
   * only the recent weeks' rows read (so they never move with the range).
   * Absent when none were passed.
   */
  recentSourcerIds?: string[];
}

/**
 * Can the scorecards owed be claimed? Only when a sitting held in the range
 * was checked against named interviewers; otherwise owed is unknown ("—"),
 * never 0. The page and its pack read it.
 */
export function scorecardsOwedKnown(scorecards: Pick<ActivityFollowUps['scorecards'], 'sittingsHeld' | 'interviewerMetadataAvailable'>): boolean {
  return scorecards.sittingsHeld > 0 && scorecards.interviewerMetadataAvailable;
}

/**
 * The report a screen reads: the metrics Worker's (in the cc-data payload),
 * else the one the main thread worked out when there is no Worker
 * (development) or it fell back. One rule for every reader.
 */
export function productivityReportOf(state: {
  ccWorkerData: { recruiterProductivity?: RecruiterProductivityReport } | null;
  productivityReport?: RecruiterProductivityReport | null;
}): RecruiterProductivityReport | null {
  return state.ccWorkerData?.recruiterProductivity ?? state.productivityReport ?? null;
}
