// Metrics Calculation Engine for the Recruiter Productivity Dashboard

import type { EvidenceRef, EvidenceRow } from '../types/evidence';
import { differenceInHours, isWithinInterval, startOfDay, startOfWeek, endOfWeek, eachWeekOfInterval } from 'date-fns';
import { calendarDays } from '../../shared/calendarDays';
import { assignFeedbackByApplication } from './interviewFeedbackMatch';
import {
  Requisition,
  Candidate,
  Event,
  User,
  EventType,
  RequisitionStatus,
  CanonicalStage,
  CandidateDisposition,
  MetricFilters,
  OutcomeMetrics,
  ExecutionVolumeMetrics,
  ScreenYield,
  FunnelConversionMetrics,
  StageConversion,
  AgingMetrics,
  AgingBucket,
  TimeAttribution,
  TimeAttributionWait,
  WaitSamples,
  RecruiterSummary,
  OverviewMetrics,
  HMDecisionWait,
  HMUntimedDecision,
  WeeklyTrend,
  SourceEffectivenessMetrics,
  SourceMetrics,
  StageFunnelData
} from '../types';
import { DashboardConfig, InterviewStepMap, StageMappingConfig } from '../types/config';
import { NormalizedEvent, normalizeStage } from './stageNormalization';
import { candidateMatchesSources } from './sourceFilter';
import { isEffectiveHire, isRecruitedHire, isOpenReq, getNormalizedSource, isBenchmarkEligibleSource, getCandidateRecruiterId, makeRecruiterRowFilter, isPlaceholderRecruiterId } from './enrichment/selectors';
import { groupStageEntries, stageEnteredBy, visitCandidateStages, type StageEntry } from './enrichment/stageEntry';
import { SCREEN_CREDIT_REASON, recruiterFormOf, screenCreditOf, type ScreenCredit, type ScreenCreditBasis } from './enrichment/screenCredit';
import { bookedLengthMedians, interviewMinutes, interviewPersonKeyOf, lengthBasisText, type BookedLengthMedians, type InterviewLengthEstimate, type InterviewPersonKeyOf } from './interviewLength';
import { offerOutcomeOf } from './offerAnalysisService';
import { assessReqHealth } from './reqHealthService';
import { ReqHealthStatus, DEFAULT_HYGIENE_SETTINGS, reqHealthSettingsFor } from '../types/dataHygieneTypes';
import { summariseFillClock, timeToHireDays } from './fillClock';
import {
  heldCountsAt,
  bookedKitsOf,
  classifyInterviewSittings,
  groupLoops,
  interviewStagesRecorded,
  isHeldStatus,
  isNoScorecardStepEvent,
  RECORDED_SITTING_LABEL,
  sameKitSet,
  visitEvidenceRow,
  type CalendarVisit,
  type ClassifiedSitting,
  type EvidenceVisitInterview,
  type HeldSeriesStage,
  type InterviewStagesRecorded,
} from './interviewCalendarService';
import {
  decisionAfterLastHeld,
  hmHeldInterviewsOf,
  hmInterviewSourceOf,
  sittingRulesOf,
  type HMDecisionAfter,
  type HMHeldInterview,
  type HMInterviewSource,
} from './hmHeldInterviews';
import { anyHostedStep, interviewStepsFingerprint, sameInterviewSteps, stepMilestoneOf } from './interviewSteps';
import { heldLoopPanel, heldLoopRound, heldScorecardsOf, heldVerdictOf, type HeldScorecards, type HeldVerdict } from './panelScorecards';
import { median, matchesFilters, screenJudgedFrom, ADVANCED_PAST_SCREEN, screenAdvancedAfter, screenMaturityHoursFor } from './metricsFilterRules';


// ===== EVENT INDEX (O(1) lookup) =====

const EMPTY_EVENTS: readonly Event[] = [];
const EMPTY_UNITS: readonly ScreenUnit[] = [];
const EMPTY_CANDIDATES: Candidate[] = [];

export interface EventIndex {
  byCandidateId: Map<string, Event[]>;
  byReqId: Map<string, Event[]>;
}

export function buildEventIndex(events: Event[]): EventIndex {
  const byCandidateId = new Map<string, Event[]>();
  const byReqId = new Map<string, Event[]>();

  for (const e of events) {
    let candList = byCandidateId.get(e.candidate_id);
    if (!candList) {
      candList = [];
      byCandidateId.set(e.candidate_id, candList);
    }
    candList.push(e);

    let reqList = byReqId.get(e.req_id);
    if (!reqList) {
      reqList = [];
      byReqId.set(e.req_id, reqList);
    }
    reqList.push(e);
  }

  return { byCandidateId, byReqId };
}

// ===== UTILITY FUNCTIONS =====


function isInDateRange(date: Date | null, filter: MetricFilters): boolean {
  if (!date) return false;
  return isWithinInterval(date, { start: filter.dateRange.startDate, end: filter.dateRange.endDate });
}

/**
 * Candidate-level filter match: the req must pass every non-recruiter filter,
 * and the recruiter filter is checked against the candidate's credited
 * recruiter (falling back to the req's). See getCandidateRecruiterId.
 */
export function candidateMatchesFilters(c: Candidate, req: Requisition | undefined, filter: MetricFilters): boolean {
  if (!req) return false;
  if (!candidateMatchesSources(c, filter.sources)) return false;
  if (!matchesFilters(req, { ...filter, recruiterIds: undefined })) return false;
  if (filter.recruiterIds?.length) {
    const rid = getCandidateRecruiterId(c, req);
    if (!rid || !filter.recruiterIds.includes(rid)) return false;
  }
  return true;
}


// The cohort boundary used by every KPI on this page. Exported under
// unambiguous names (filterUtils and pipelineBenchmarkService export their
// own, looser, matchers; the hiring-manager rule is shared with both) so other surfaces — the Ask Fact Pack — can compute
// over exactly the same reqs and candidates the dashboard does.
export { screenJudgedFrom, ADVANCED_PAST_SCREEN, screenAdvancedAfter, screenMaturityHoursFor };
export {
  matchesFilters as reqMatchesMetricFilters,
  candidateMatchesFilters as candidateMatchesMetricFilters,
};

// getUserName removed — was unused

// ===== OUTCOME METRICS =====

export function calculateOutcomeMetrics(
  candidates: Candidate[],
  requisitions: Requisition[],
  filter: MetricFilters
): OutcomeMetrics {
  // Candidates attributed by their credited recruiter (req recruiter as fallback)
  const reqById = new Map(requisitions.map(r => [r.req_id, r]));
  const relevantCandidates = candidates.filter(c => candidateMatchesFilters(c, reqById.get(c.req_id), filter));

  // Hires in date range (uses enrichment is_hire flag, falls back to disposition)
  const hiresInRange = relevantCandidates.filter(c =>
    isEffectiveHire(c) &&
    isInDateRange(c.hired_at, filter)
  );

  // Offers extended in date range
  const offersInRange = relevantCandidates.filter(c =>
    isInDateRange(c.offer_extended_at, filter)
  );

  // Offers accepted / declined: only offers EXTENDED in the date range, so the
  // numerator and the denominator are the same cohort in the same window.
  // offerOutcomeOf is the shared definition (see offerAnalysisService).
  const offersAccepted: Candidate[] = [];
  const declinedOfferIds: string[] = [];
  for (const c of offersInRange) {
    const { outcome } = offerOutcomeOf(c);
    if (outcome === 'accepted') offersAccepted.push(c);
    else if (outcome === 'declined') declinedOfferIds.push(c.candidate_id);
  }
  const offersDeclined = declinedOfferIds.length;

  // Time to fill: calculate from hired candidates in date range
  // This matches what the drill-down shows and is more meaningful than req close dates.
  // The recruiter filter is deliberately stripped: relevantCandidates is already
  // scoped to the credited recruiter, and re-applying it here by req OWNER
  // dropped the TTF of every hire credited to someone who does not own the req.
  const reqMap = new Map(
    requisitions.filter(r => matchesFilters(r, { ...filter, recruiterIds: undefined })).map(r => [r.req_id, r])
  );

  // Time to fill starts at the opening the hire filled — the same start
  // Greenhouse's own Time to Fill report uses — not the job-level open date,
  // which ratchets forward as the opening set changes. See services/fillClock.ts
  // for the measurements behind that choice and the full source ladder.
  const fillCohort = relevantCandidates
    .filter(c => isEffectiveHire(c) && c.hired_at && isInDateRange(c.hired_at, filter))
    .map(c => ({ candidate: c, req: reqMap.get(c.req_id) }));
  const fill = summariseFillClock(fillCohort);
  const ttfValues = fill.days;
  // Application → hire. Computable from the candidate alone, so it survives
  // every requisition-date fault above.
  const timeToHireValues = fillCohort
    .map(h => timeToHireDays(h.candidate))
    .filter((v): v is number => v !== null);

  return {
    hires: hiresInRange.length,
    offersExtended: offersInRange.length,
    offersAccepted: offersAccepted.length,
    // Offer accept rate = accepted / (accepted + declined) among the offers
    // extended in this window. A still-open offer is not a decision, so it
    // belongs in neither half; counting it as a rejection reported 79% where
    // the team had actually won 86% of the decisions it got.
    offerAcceptanceRate: (() => {
      const decided = offersAccepted.length + offersDeclined;
      if (decided === 0) return null;
      return offersAccepted.length / decided;
    })(),
    timeToFillMedian: median(ttfValues),
    timeToFillSample: fill.measured,
    timeToFillExcluded: fill.notMeasurable,
    timeToFillStartedAfterApplied: fill.startedAfterApplied,
    timeToHireMedian: median(timeToHireValues),
    timeToHireSample: timeToHireValues.length,
    // The rows behind each count, so a tile opens what it counted and nothing else.
    ids: {
      hireIds: hiresInRange.map(c => c.candidate_id),
      offerIds: offersInRange.map(c => c.candidate_id),
      acceptedOfferIds: offersAccepted.map(c => c.candidate_id),
      declinedOfferIds,
      timeToFillMeasuredIds: fill.measuredIds,
      timeToFillExcludedIds: fill.notMeasurableIds,
    },
  };
}

// ===== EXECUTION VOLUME METRICS =====

/**
 * One screen held, as one performer's credit for it: a loop (groupLoops: one
 * application's SCREEN sittings that share a Greenhouse interview step or a
 * local day) of sittings the one held rule calls completed, held or recorded.
 * Every performer credited on the loop has a unit of their own, carrying the
 * sittings they sat in it (their screen's length is theirs).
 */
export interface ScreenUnit {
  /** The loop key (loopKeysOf): the same on every performer's unit, so a team total counts the screen once. */
  key: string;
  candidateId: string;
  reqId: string;
  /** The loop's first sitting start. A screen recorded by scorecard only is dated by the day its card names. */
  startedAt: Date;
  /** When advancement is judged from (screenJudgedFrom): the start, or the start of its day when the first sitting is recorded by scorecard only. */
  judgeFrom: Date;
  /** The rule that credited this performer: the highest over their own sittings. */
  basis: ScreenCreditBasis;
  /** Every sitting this performer sat in the loop is recorded by scorecard only (never booked in Greenhouse). */
  recorded: boolean;
  /** The sittings of the loop this performer sat (the team's unit: all of them). */
  sittings: ClassifiedSitting[];
}


const SCREEN_BASIS_RANK: Record<ScreenCreditBasis, number> = { none: 0, organizer: 1, interviewer: 2 };

/**
 * Who sat one screen sitting. A booking or a completed record: the screen
 * credit rule (screenCreditOf: every recorded interviewer, else the
 * organizer). A screen recorded by scorecard only: the card's interviewer,
 * read in the recruiter form (the card's event has no panel for
 * screenCreditOf to read), placeholders out, as recruiterProductivityService
 * credits it.
 */
function screenSittingCredit(s: ClassifiedSitting): ScreenCredit {
  if (s.status !== 'recorded') return screenCreditOf(s.event);
  const ids: string[] = [];
  for (const raw of s.interviewerIds) {
    const id = recruiterFormOf(raw.trim());
    if (!isPlaceholderRecruiterId(id) && !ids.includes(id)) ids.push(id);
  }
  return ids.length > 0 ? { performerIds: ids, basis: 'interviewer' } : { performerIds: [], basis: 'none' };
}

/**
 * The screens each recruiter performed in the window: held SCREEN loops
 * (screens held: booked and held, or recorded by scorecard alone), one
 * interview counted once, the same loops the Overview's weekly "Screens held"
 * and the Productivity page count. A loop is credited to everyone who sat one
 * of its sittings (screenSittingCredit) and is in the window when its first
 * sitting is. Every held screen sitting up to the clock is grouped, not only
 * those in the window, so a loop begun before the window is in no later one.
 *
 * On any requisition the filters allow, whoever owns it. Built once against
 * the FULL requisition set, so a recruiter's slice still holds the screens
 * they ran on someone else's req. The recruiter filter is not applied: it
 * picks rows, not whose req a screen sat on.
 *
 * The sittings are the run's classification (screenYieldClockFor), never a
 * re-read of SCREEN_COMPLETED: the stage is the sitting's own. A CSV's
 * completed screen with a raw or empty stage still counts (the calendar
 * places every SCREEN_COMPLETED it cannot otherwise place at SCREEN).
 */
export function collectScreensByPerformer(
  clock: Pick<ScreenYieldClock, 'asOf' | 'sittings'>,
  requisitions: Requisition[],
  filter: MetricFilters
): Map<string, ScreenUnit[]> {
  const byPerformer = new Map<string, ScreenUnit[]>();
  for (const loop of heldScreenLoops(clock, requisitions, filter)) {
    const judgeFrom = screenJudgedFrom(loop.startedAt, loop.first.status === 'recorded');
    // Each performer's own sittings, and the rule that credited them: one
    // person's unbooked card never labels another's booked screen.
    const sat = new Map<string, { sittings: ClassifiedSitting[]; basis: ScreenCreditBasis }>();
    for (const s of loop.interviews) {
      const credit = screenSittingCredit(s);
      for (const id of credit.performerIds) {
        const mine = sat.get(id);
        if (!mine) sat.set(id, { sittings: [s], basis: credit.basis });
        else {
          mine.sittings.push(s);
          if (SCREEN_BASIS_RANK[credit.basis] > SCREEN_BASIS_RANK[mine.basis]) mine.basis = credit.basis;
        }
      }
    }
    for (const [id, { sittings, basis }] of sat) {
      const unit: ScreenUnit = {
        key: loop.key, candidateId: loop.first.candidateId, reqId: loop.first.reqId, startedAt: loop.startedAt, judgeFrom,
        basis, recorded: sittings.every(s => s.status === 'recorded'), sittings,
      };
      const bucket = byPerformer.get(id);
      if (bucket) bucket.push(unit); else byPerformer.set(id, [unit]);
    }
  }
  return byPerformer;
}

/**
 * The held SCREEN loops in the window on the requisitions the filters allow
 * (recruiter filter aside), each once: every held screen sitting up to the
 * clock is grouped, so a loop begun before the window is in no later one.
 */
function heldScreenLoops(
  clock: Pick<ScreenYieldClock, 'asOf' | 'sittings'>,
  requisitions: Requisition[],
  filter: MetricFilters
): CalendarVisit<ClassifiedSitting>[] {
  const reqFilter = { ...filter, recruiterIds: undefined };
  const inScope = new Set<string>();
  for (const r of requisitions) if (matchesFilters(r, reqFilter)) inScope.add(r.req_id);
  const until = clock.asOf.getTime();
  const held: ClassifiedSitting[] = [];
  for (const s of clock.sittings) {
    if (s.stage !== 'SCREEN' || !isHeldStatus(s.status) || !inScope.has(s.reqId)) continue;
    if (heldCountsAt(s, until) <= until) held.push(s);
  }
  // A loop is in the window when it counts (heldCountsAt: a card naming
  // today counts from midnight, though its day sits at a placeholder noon).
  return groupLoops(held).filter(loop => isInDateRange(new Date(heldCountsAt(loop.first, until)), filter));
}

/**
 * The team's screens held: every held SCREEN loop on the requisitions the
 * filters allow, whoever sat it or nobody, each once. The count the
 * Overview's weekly "Screens held" and the Productivity page's team Screens
 * make; the recruiter rows added up drop the screens sat by people with no
 * row (a hiring manager, a departed or placeholder interviewer).
 */
export function collectTeamScreens(
  clock: Pick<ScreenYieldClock, 'asOf' | 'sittings'>,
  requisitions: Requisition[],
  filter: MetricFilters
): ScreenUnit[] {
  return heldScreenLoops(clock, requisitions, filter).map(loop => {
    let basis: ScreenCreditBasis = 'none';
    for (const s of loop.interviews) {
      const credit = screenSittingCredit(s);
      if (SCREEN_BASIS_RANK[credit.basis] > SCREEN_BASIS_RANK[basis]) basis = credit.basis;
    }
    return {
      key: loop.key, candidateId: loop.first.candidateId, reqId: loop.first.reqId, startedAt: loop.startedAt,
      judgeFrom: screenJudgedFrom(loop.startedAt, loop.first.status === 'recorded'),
      basis, recorded: loop.interviews.every(s => s.status === 'recorded'), sittings: loop.interviews,
    };
  });
}

/**
 * The team's screen yield over collectTeamScreens, at the run's clock. Each
 * sitting's length is its sitter's (the first person screenSittingCredit
 * names, else the org median), so every row says its basis. Hours do not
 * pool across people, so the team has none (as combineScreenYields).
 */
export function calculateTeamScreenYield(
  clock: ScreenYieldClock,
  requisitions: Requisition[],
  filter: MetricFilters,
  eventIndex: EventIndex | undefined,
  config: DashboardConfig
): ScreenYield {
  const y = calculateScreenYield(
    collectTeamScreens(clock, requisitions, filter), null, eventIndex, config,
    clock.screenMaturityHours, clock.asOf, clock.heldBookings, clock.lengthMedians
  );
  return {
    ...y,
    medianScreenMinutes: null,
    hoursPerAdvance: null,
    screeningHours: null,
    estimatedHours: null,
    lengthBasis: undefined,
    judgedLengthBasis: undefined,
  };
}

export function calculateExecutionVolumeMetrics(
  events: Event[],
  requisitions: Requisition[],
  recruiterId: string,
  filter: MetricFilters,
  config: DashboardConfig,
  eventIndex?: EventIndex,
  /**
   * Candidates credited to this recruiter. Used only to rescue events whose
   * actor the ATS never recorded (see below).
   */
  creditedCandidateIds?: ReadonlySet<string>,
  /**
   * Does the dataset contain ANY outreach event? Greenhouse never syncs
   * prospect outreach, so every recruiter scored a hard 0 on a column the org
   * simply cannot see. When this is false the count is null ("no data"), not
   * 0 ("nobody did any"). Omitted means "assume the org logs outreach".
   */
  datasetHasOutreachEvents?: boolean,
  /**
   * Hours a screen must be old before it is judged for yield: 2 × the org's
   * median screen→submittal time (screenMaturityHoursFor, at the same clock
   * and held set as `heldBookings`). Null means the org has no measurable
   * screen→submittal, so every screen stays pending.
   */
  screenMaturityHours?: number | null,
  /**
   * The screens held this recruiter performed, from collectScreensByPerformer
   * over the whole dataset. Omitted, they are collected from `events` and
   * `requisitions` (classified here at `asOf`, lengths estimated from them),
   * which is right only when those are the whole dataset.
   */
  performedScreens?: readonly ScreenUnit[],
  /**
   * The bookings (INTERVIEW_SCHEDULED) the Interview Calendar calls held, org
   * wide (heldBookingsOf). A booking reaches its stage only when it is in
   * this set; omitted, no booking counts as reaching one.
   */
  heldBookings?: ReadonlySet<Event>,
  /**
   * The clock screen yield judges at: the instant `heldBookings` and
   * `screenMaturityHours` were worked out for, so a screen's age, the held
   * set and the window read the same moment. Omitted, now.
   */
  asOf?: Date,
  /**
   * The store's booked-length medians (the clock's), for a screen with no
   * booked slot. Null: no estimate, so such a screen's length is unknown.
   * Read with `performedScreens`; omitted with them, built from `events`.
   */
  lengthMedians?: BookedLengthMedians | null
): ExecutionVolumeMetrics {
  // Strip recruiterIds from filter since we already filter by recruiterId explicitly
  const recruiterFilter = { ...filter, recruiterIds: undefined };
  // Get reqs assigned to this recruiter
  const recruiterReqIds = new Set(
    requisitions
      .filter(r => r.recruiter_id === recruiterId && matchesFilters(r, recruiterFilter))
      .map(r => r.req_id)
  );

  // Events on this recruiter's reqs, in the window, that this recruiter did.
  // Greenhouse leaves actor_user_id as a placeholder (gh-recruiter-unknown) on
  // ~83% of rows, which zeroed out Submittals for everyone. When the actor is
  // a placeholder, credit the work to the candidate's credited recruiter
  // instead of dropping the row. Screens are not read from here: they follow
  // the screen credit rule, below.
  const actedByRecruiter = (e: Event): boolean => {
    if (!isPlaceholderRecruiterId(e.actor_user_id)) return e.actor_user_id === recruiterId;
    return creditedCandidateIds?.has(e.candidate_id) ?? false;
  };
  const recruiterEvents = events.filter(e =>
    recruiterReqIds.has(e.req_id) &&
    actedByRecruiter(e) &&
    isInDateRange(e.event_at, filter)
  );

  // Outreach sent — null when the dataset has no outreach events at all.
  const outreachSent = datasetHasOutreachEvents === false
    ? null
    : recruiterEvents.filter(e => e.event_type === EventType.OUTREACH_SENT).length;

  // Screens held that this recruiter performed (sat it, as a recorded
  // interviewer or the card's interviewer, or organized it where no
  // interviewer was recorded) on any req in scope, and whether that time was
  // well spent. Never the candidate's credited recruiter: a screen nobody is
  // recorded on is nobody's.
  const clock = asOf ?? new Date();
  let screens: readonly ScreenUnit[];
  let medians: BookedLengthMedians | null;
  if (performedScreens) {
    screens = performedScreens;
    medians = lengthMedians ?? null;
  } else {
    const own = screenSittingsOf(events, EMPTY_CANDIDATES, clock, config);
    screens = collectScreensByPerformer({ asOf: clock, sittings: own.sittings }, requisitions, filter).get(recruiterId) ?? EMPTY_UNITS;
    medians = lengthMedians === undefined ? own.lengthMedians : lengthMedians;
  }
  const screensCompleted = screens.length;
  const screenYield = calculateScreenYield(screens, recruiterId, eventIndex, config, screenMaturityHours ?? null, clock, heldBookings, medians);

  // Submittals to HM: candidates who entered HM_SCREEN. Entry comes from any
  // event carrying that destination stage — ATS pulls record it as
  // INTERVIEW_COMPLETED / FEEDBACK_SUBMITTED and never write a STAGE_CHANGE —
  // and a candidate counts once per window however many events mark the stay.
  const submittedCandidateIds = new Set<string>();
  for (const e of recruiterEvents) {
    if (stageEnteredBy(e, config.stageMapping) === CanonicalStage.HM_SCREEN) {
      submittedCandidateIds.add(e.candidate_id);
    }
  }
  const submittals = submittedCandidateIds.size;

  // Interview loops scheduled. A step the admin ignored or hosted (a lunch, a
  // tour) is not an interview, here or in follow-up velocity below.
  const loopsScheduled = recruiterEvents.filter(e =>
    e.event_type === EventType.INTERVIEW_SCHEDULED &&
    !isNoScorecardStepEvent(e, config.interviewSteps)
  ).length;

  // Follow-up velocity (time from interview completed to feedback submitted)
  const interviewCompleted = events.filter(e =>
    recruiterReqIds.has(e.req_id) &&
    e.event_type === EventType.INTERVIEW_COMPLETED &&
    isInDateRange(e.event_at, filter) &&
    !isNoScorecardStepEvent(e, config.interviewSteps)
  );

  // Each interview's first scorecard by the shared matcher (firstScorecardLookup).
  const firstScorecard = firstScorecardLookup(eventIndex, config.interviewSteps);
  const followUpTimes: number[] = [];
  for (const ic of interviewCompleted) {
    const card = firstScorecard(ic);
    if (card) followUpTimes.push(hoursToScorecard(ic, card));
  }

  return {
    outreachSent,
    screensCompleted,
    submittalsToHM: submittals,
    interviewLoopsScheduled: loopsScheduled,
    followUpVelocityMedian: median(followUpTimes),
    screenYield
  };
}

/**
 * Each completed interview's first scorecard, by the shared matcher
 * (interviewFeedbackMatch.assignFeedbackByApplication), assigned for all of
 * an application's interviews at once so one card answers at most one
 * sitting, and the same sitting the HM metrics give it. Greenhouse's
 * interview id is the step, so two sittings of one step both fit a card; an
 * interview has a first card only when every consistent pairing agrees on
 * it. Otherwise it has none, rather than a wait measured from a card that
 * may be another sitting's.
 *
 * A sitting takes cards from when it started, while the waits here run from
 * its recorded end (Greenhouse's scheduled end): a card filed before that
 * end counts as no wait (`hoursToScorecard`).
 *
 * Follow-up velocity, HM feedback latency and the weekly trend all read one
 * dataset through one event index, so a candidate's cards are matched once
 * per index and kept beside it (only the first cards, not the working).
 *
 * With `interviewSteps`, a step the admin ignored or hosted (a lunch, a tour)
 * is not an interview, as the classifier keeps it out of `sittings`: its sittings and their
 * cards are left out before matching, so its card never answers a real
 * interview. Those first cards are kept apart, per mapping.
 */
const firstScorecardsByIndex = new WeakMap<EventIndex, Map<string, Map<Event, Event>>>();
const firstScorecardsIgnoringByIndex = new WeakMap<EventIndex, Map<string, Map<string, Map<Event, Event>>>>();

function firstScorecardLookup(eventIndex?: EventIndex, interviewSteps?: InterviewStepMap): (interview: Event) => Event | null {
  if (!eventIndex) return () => null;
  const ignoring = !!interviewSteps && (Object.keys(interviewSteps).some(kit => stepMilestoneOf(kit, interviewSteps) === 'ignore') || anyHostedStep(interviewSteps));
  let byCandidate: Map<string, Map<Event, Event>> | undefined;
  if (ignoring) {
    let byMapping = firstScorecardsIgnoringByIndex.get(eventIndex);
    if (!byMapping) {
      byMapping = new Map();
      firstScorecardsIgnoringByIndex.set(eventIndex, byMapping);
    }
    const mapping = interviewStepsFingerprint(interviewSteps);
    byCandidate = byMapping.get(mapping);
    if (!byCandidate) {
      byCandidate = new Map();
      byMapping.set(mapping, byCandidate);
    }
  } else {
    byCandidate = firstScorecardsByIndex.get(eventIndex);
    if (!byCandidate) {
      byCandidate = new Map();
      firstScorecardsByIndex.set(eventIndex, byCandidate);
    }
  }
  const cache = byCandidate;
  return interview => {
    let firsts = cache.get(interview.candidate_id);
    if (!firsts) {
      firsts = new Map();
      const records = eventIndex.byCandidateId.get(interview.candidate_id) ?? EMPTY_EVENTS;
      const answers = assignFeedbackByApplication(ignoring ? records.filter(e => !isNoScorecardStepEvent(e, interviewSteps)) : records);
      for (const [sitting, answer] of answers) if (answer.first) firsts.set(sitting, answer.first);
      cache.set(interview.candidate_id, firsts);
    }
    return firsts.get(interview) ?? null;
  };
}

/** Hours from an interview's recorded end to its scorecard; one filed before that end waited none. */
const hoursToScorecard = (interview: Event, scorecard: Event): number =>
  Math.max(0, differenceInHours(scorecard.event_at, interview.event_at));


/**
 * The bookings (INTERVIEW_SCHEDULED) the Interview Calendar calls held by
 * `now`: the only bookings that reached their stage. Only candidates with a
 * booking are classified. A set of bookings only: an interview recorded by
 * scorecard alone (status 'recorded') is a scorecard event, not a booking,
 * so the rule that makes those sittings is left off here and none joins.
 */
export function heldBookingsOf(events: readonly Event[], candidates: readonly Candidate[], now: Date = new Date(), interviewSteps?: InterviewStepMap): Set<Event> {
  const booked = new Set<string>();
  for (const e of events) if (e.event_type === EventType.INTERVIEW_SCHEDULED) booked.add(e.candidate_id);
  const held = new Set<Event>();
  if (booked.size === 0) return held;
  const byId = new Map(candidates.map(c => [c.candidate_id, c]));
  // Stage entries: the mapping never moves one, so an ignored step's held booking still reached its stage.
  return classifyInterviewSittings(events.filter(e => booked.has(e.candidate_id)), id => byId.get(id), now, undefined, { countScorecardOnly: false, interviewSteps }).heldBookings;
}

/** No medians: a screen with no booked slot has no estimate (its length is unknown). */
const NO_LENGTH_MEDIANS: BookedLengthMedians = { byPerson: new Map(), byStage: new Map(), keyOf: interviewPersonKeyOf() };

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Screen yield: of the screens held old enough to judge, how many moved the
 * candidate to HM Screen or beyond. A screen younger than the maturity
 * window is pending — the HM may simply not have reviewed yet — and is
 * never counted as a miss. A screen is dated, and judged from, its first
 * sitting's start.
 *
 * A screen's length is the performer's own sittings in it, each by
 * interviewMinutes (docs/unbooked-interviews-2026-10-11.md, R4): the booked
 * slot, else the performer's own median booked screen, else the org's, else
 * unknown. Hours per advance is the judged screens' hours over the advances;
 * it is null when any judged screen's length is unknown (never 0 h), and
 * `estimatedHours` says how much of it is estimated. Every evidence row says
 * who the screen was credited to and where its length comes from.
 */
function calculateScreenYield(
  screens: readonly ScreenUnit[],
  /** Whose screens; null for the team's, where each sitting is timed by its own sitter. */
  performerId: string | null,
  eventIndex: EventIndex | undefined,
  config: DashboardConfig,
  maturityHours: number | null,
  now: Date = new Date(),
  heldBookings?: ReadonlySet<Event>,
  lengthMedians?: BookedLengthMedians | null
): ScreenYield {
  // As the Productivity page's pass-through: an entry dated after the clock
  // has not happened, and a booking reached its stage only once held.
  const reachedStage = (e: Event): boolean => e.event_type !== EventType.INTERVIEW_SCHEDULED || !!heldBookings?.has(e);
  const medians = lengthMedians ?? NO_LENGTH_MEDIANS;
  let matured = 0;
  let advanced = 0;
  let pending = 0;
  const advancedScreens: EvidenceRef[] = [];
  const missedScreens: EvidenceRef[] = [];
  const pendingScreens: EvidenceRef[] = [];
  const lengths: number[] = [];
  const lengthBasis = { slot: 0, ownMedian: 0, orgMedian: 0, unknown: 0 };
  const judgedLengthBasis = { slot: 0, ownMedian: 0, orgMedian: 0, unknown: 0 };
  let maturedMinutes = 0;
  let maturedEstimatedMinutes = 0;
  let maturedUnknown = 0;
  for (const screen of screens) {
    const estimates: InterviewLengthEstimate[] = screen.sittings.map(s => interviewMinutes(s, performerId ?? screenSittingCredit(s).performerIds[0] ?? null, medians));
    let minutes: number | null = 0;
    let estimated = 0;
    for (const est of estimates) {
      if (est.minutes === null) { minutes = null; break; }
      minutes += est.minutes;
      if (est.basis !== 'slot') estimated += est.minutes;
    }
    const basisKey: keyof typeof lengthBasis = minutes === null ? 'unknown'
      : estimates.some(est => est.basis === 'org-median') ? 'orgMedian'
      : estimates.some(est => est.basis === 'own-median') ? 'ownMedian'
      : 'slot';
    lengthBasis[basisKey]++;
    if (minutes !== null) lengths.push(minutes);
    // The rows name the rule that credited the screen (a screen recorded by
    // scorecard alone is its card's interviewer's, so it says that instead)
    // and where its length comes from, and carry the loop's key so a total
    // across recruiters counts a screen two of them sat once.
    const reason = [
      screen.recorded ? RECORDED_SITTING_LABEL : SCREEN_CREDIT_REASON[screen.basis],
      estimates.map(lengthBasisText).join(' + '),
    ].join(' · ');
    const ref: EvidenceRef = { candidateId: screen.candidateId, at: screen.startedAt, reason, eventId: screen.key };
    const ageHours = differenceInHours(now, screen.startedAt);
    if (maturityHours === null || ageHours < maturityHours) {
      pending++;
      pendingScreens.push(ref);
      continue;
    }
    matured++;
    judgedLengthBasis[basisKey]++;
    if (minutes === null) maturedUnknown++;
    else { maturedMinutes += minutes; maturedEstimatedMinutes += estimated; }
    const later = eventIndex?.byCandidateId.get(screen.candidateId) ?? EMPTY_EVENTS;
    // An older payload's unit has no judgeFrom: its start.
    const moved = screenAdvancedAfter(later, screen.judgeFrom ?? screen.startedAt, config.stageMapping, now, reachedStage);
    if (moved) { advanced++; advancedScreens.push(ref); } else missedScreens.push(ref);
  }
  // Unknown is never 0 h: one judged screen of unknown length leaves the hours unknown.
  const hoursKnown = matured > 0 && maturedUnknown === 0 && maturedMinutes > 0;
  return {
    screens: screens.length,
    matured,
    advanced,
    pending,
    advancedScreens,
    missedScreens,
    pendingScreens,
    advanceRate: matured > 0 ? advanced / matured : null,
    maturityDays: maturityHours === null ? null : Math.round((maturityHours / 24) * 10) / 10,
    medianScreenMinutes: median(lengths),
    hoursPerAdvance: hoursKnown && advanced > 0 ? round1(maturedMinutes / 60 / advanced) : null,
    screeningHours: hoursKnown ? round1(maturedMinutes / 60) : null,
    estimatedHours: hoursKnown ? round1(maturedEstimatedMinutes / 60) : null,
    lengthBasis,
    judgedLengthBasis,
    // No medians for this run (its rows are a slice of the data and none
    // were kept): a screen with no booked time has no estimate here, which
    // is not the org having no booked screen to go by. Said only where a
    // length is unknown, the one place it explains anything.
    ...(!lengthMedians && lengthBasis.unknown > 0 ? { lengthEstimatesUnavailable: true } : {}),
  };
}

/**
 * Screen yield across several recruiters: the rate is recomputed from the
 * counts. A screen two recruiters sat is in both their yields but is one
 * screen, so when every part carries its screens the counts are taken from
 * them with each screen once (its loop key); an older cached payload without
 * them adds up.
 * A median of medians is not a median, so call length and hours per advance
 * are left null for the aggregate rather than approximated.
 */
export function combineScreenYields(parts: Array<ScreenYield | null | undefined>): ScreenYield | null {
  const present = parts.filter((p): p is ScreenYield => !!p);
  if (present.length === 0) return null;
  const seen = new Set<string>();
  const once = (refs: EvidenceRef[]) => refs.filter(r => {
    if (!r.eventId) return true;
    if (seen.has(r.eventId)) return false;
    seen.add(r.eventId);
    return true;
  });
  const advancedScreens = once(present.flatMap(p => p.advancedScreens ?? []));
  const missedScreens = once(present.flatMap(p => p.missedScreens ?? []));
  const pendingScreens = once(present.flatMap(p => p.pendingScreens ?? []));
  const itemised = present.every(p => p.advancedScreens && p.missedScreens && p.pendingScreens);
  const advanced = itemised ? advancedScreens.length : present.reduce((n, p) => n + p.advanced, 0);
  const matured = itemised ? advanced + missedScreens.length : present.reduce((n, p) => n + p.matured, 0);
  const pending = itemised ? pendingScreens.length : present.reduce((n, p) => n + p.pending, 0);
  return {
    screens: itemised ? matured + pending : present.reduce((n, p) => n + p.screens, 0),
    matured,
    advanced,
    pending,
    advanceRate: matured > 0 ? advanced / matured : null,
    maturityDays: present.find(p => p.maturityDays !== null)?.maturityDays ?? null,
    medianScreenMinutes: null,
    hoursPerAdvance: null,
    advancedScreens,
    missedScreens,
    pendingScreens,
  };
}


/**
 * The one clock the Recruiter page judges screens at: the instant, the
 * bookings held by then, the maturity window calibrated from what had
 * happened by then, the interview sittings the screens held are read from
 * and the store's booked-length medians their hours are estimated with.
 * Worked out once over the WHOLE dataset. A caller that computes one
 * recruiter from a slice (the detail pane of a recruiter with no leaderboard
 * row) must pass the leaderboard's clock, or the same screen is judged
 * against two windows, or against none.
 */
export interface ScreenYieldClock {
  asOf: Date;
  heldBookings: ReadonlySet<Event>;
  screenMaturityHours: number | null;
  /** The run's interview sittings at `asOf`, by the one held rule (classifyInterviewSittings). */
  sittings: readonly ClassifiedSitting[];
  /**
   * Booked-length medians over the store (bookedLengthMedians), for a screen
   * with no booked slot. Null when this run has none (a slice whose store's
   * were not kept): such a screen's length is then unknown, never 0.
   */
  lengthMedians: BookedLengthMedians | null;
}

/** The run's interview context a caller already holds (interviewContextOf): its sittings and the store's medians. */
export interface ScreenInterviewInputs {
  sittings: readonly ClassifiedSitting[];
  lengthMedians: BookedLengthMedians | null;
}

/**
 * The sittings and medians of `events` at `asOf`, for a caller that holds no
 * interview context (its rows are the whole data: a CSV import, a test, a
 * call without the run's clock). Kept per events array while the inputs and
 * the clock's held set stand, like the other classification caches.
 */
const screenSittingsCache = new WeakMap<readonly Event[], { candidates: readonly Candidate[]; countScorecardOnly: boolean; timezone: string | undefined; interviewSteps: InterviewStepMap | undefined; personKeyOf: InterviewPersonKeyOf; at: number; until: number; inputs: ScreenInterviewInputs }>();

/**
 * `users`, when given, key the medians as the run's context keys them
 * (interviewPersonKeyOf(users): email aliases are one person), so one person
 * gets one estimate whichever path built them.
 */
function screenSittingsOf(events: Event[], candidates: readonly Candidate[], asOf: Date, config: DashboardConfig, users?: readonly User[]): ScreenInterviewInputs {
  const at = asOf.getTime();
  const countScorecardOnly = config.countScorecardOnlyInterviews ?? true;
  const timezone = config.timezone;
  const interviewSteps = config.interviewSteps;
  const personKeyOf = interviewPersonKeyOf(users);
  const kept = screenSittingsCache.get(events);
  if (kept && kept.candidates === candidates && kept.countScorecardOnly === countScorecardOnly && kept.timezone === timezone && sameInterviewSteps(kept.interviewSteps, interviewSteps) && kept.personKeyOf === personKeyOf && at >= kept.at && at < kept.until) return kept.inputs;
  const byId = new Map(candidates.map(c => [c.candidate_id, c]));
  const { sittings, heldUntil } = classifyInterviewSittings(events, id => byId.get(id), asOf, undefined, { countScorecardOnly, timezone, interviewSteps });
  const inputs: ScreenInterviewInputs = { sittings, lengthMedians: bookedLengthMedians(sittings, personKeyOf) };
  screenSittingsCache.set(events, { candidates, countScorecardOnly, timezone, interviewSteps, personKeyOf, at, until: heldUntil, inputs });
  return inputs;
}

/**
 * The screen clock at `asOf`. `interviews` is the run's interview context
 * (the metrics Worker's and the main thread's interviewContextOf, at this
 * same clock); omitted, the rows given are classified here and their medians
 * built from them, which is right only when they are the whole data.
 */
export function screenYieldClockFor(
  events: Event[],
  candidates: readonly Candidate[],
  config: DashboardConfig,
  asOf: Date = new Date(),
  interviews?: ScreenInterviewInputs,
  /** Every user, for the medians' person key when `interviews` is omitted. */
  users?: readonly User[]
): ScreenYieldClock {
  const heldBookings = heldBookingsOf(events, candidates, asOf, config.interviewSteps);
  const { sittings, lengthMedians } = interviews ?? screenSittingsOf(events, candidates, asOf, config, users);
  return { asOf, heldBookings, screenMaturityHours: screenMaturityHoursFor(events, config, asOf, heldBookings), sittings, lengthMedians };
}

// ===== FUNNEL CONVERSION METRICS =====

/**
 * What the funnel reads besides stage-entry events. `candidates` may hold
 * more than the funnel's reqs (the rest are ignored); their current stage,
 * offer and hire dates count as reaching a stage, the one rule in
 * enrichment/stageEntry.ts. `recordedStages` is funnelStagesRecorded over the
 * WHOLE dataset: a pass into a stage outside it cannot be seen, so its rate
 * is null, never 0%.
 */
export interface FunnelContext {
  candidates: Candidate[];
  stageMapping: StageMappingConfig;
  recordedStages?: ReadonlySet<CanonicalStage>;
}

/**
 * One bit per canonical stage, so the stages a candidate reached are one
 * number rather than a Set per candidate (the funnel runs over every
 * candidate for the team, again for every row, and again for the prior rows).
 */
const STAGE_BIT = new Map<CanonicalStage, number>(
  (Object.values(CanonicalStage) as CanonicalStage[]).map((stage, i) => [stage, 1 << i])
);

/** What calculateStageConversion needs to decide whether an entrant passed. */
interface FunnelFacts {
  /** Stage entries per candidate from the funnel's events, sorted by time. */
  entries: Map<string, StageEntry[]>;
  /** Every stage each candidate reached (entry events plus candidate fields), as STAGE_BIT flags. */
  reached: Map<string, number>;
  candidateById: Map<string, Candidate>;
  stageMapping: StageMappingConfig | null;
  recordedStages: ReadonlySet<CanonicalStage> | null;
}

/**
 * The earliest dated fact that puts a candidate in `stage`: an entry event, or
 * the candidate field the reached rule read (current-stage entry date, offer
 * date, hire date, offer acceptance for Hired). Null when none is dated;
 * never a stand-in date.
 */
function firstReachedAt(candidateId: string, stage: CanonicalStage, facts: FunnelFacts): Date | null {
  const dates: (Date | null | undefined)[] = [];
  const entry = facts.entries.get(candidateId)?.find(e => e.stage === stage);
  if (entry) dates.push(entry.at);
  const c = facts.candidateById.get(candidateId);
  if (c) {
    if (c.current_stage && facts.stageMapping && normalizeStage(c.current_stage, facts.stageMapping) === stage) {
      dates.push(c.current_stage_entered_at);
    }
    if (stage === CanonicalStage.OFFER) dates.push(c.offer_extended_at);
    if (stage === CanonicalStage.HIRED) {
      if (c.hired_at && isRecruitedHire(c)) dates.push(c.hired_at);
      dates.push(c.offer_accepted_at);
    }
  }
  let first: Date | null = null;
  for (const d of dates) if (d && (first === null || d < first)) first = d;
  return first;
}

function calculateStageConversion(
  fromStage: CanonicalStage,
  toStage: CanonicalStage,
  /**
   * The cohort: each candidate's first entry into fromStage inside the
   * window, with the timestamp that put them in it (calculateFunnelConversionMetrics
   * collects all four in one pass over the events).
   */
  enteredAt: Map<string, Date>,
  facts: FunnelFacts
): StageConversion {
  // A pass is reaching toStage at any time, by the one reached rule: an event
  // into it, or the candidate's current stage, offer date or hire date. An
  // accepted offer has passed Offer before the start date lands as a hire
  // (pipelineBenchmarkService's rule). Reading events alone scored every hire
  // recorded only as a hire date as a loss: Offer → Hired read 0% on a page
  // whose Hires tile said 107. When the dataset records nobody reaching
  // toStage at all, a pass cannot be seen: the rate is unknown, not 0%.
  const destinationRecorded = facts.recordedStages ? facts.recordedStages.has(toStage) : undefined;
  const toBit = STAGE_BIT.get(toStage) ?? 0;
  const convertedRefs: EvidenceRef[] = [];
  if (destinationRecorded !== false) {
    for (const candidateId of enteredAt.keys()) {
      const acceptedOffer = toStage === CanonicalStage.HIRED && !!facts.candidateById.get(candidateId)?.offer_accepted_at;
      if (!acceptedOffer && ((facts.reached.get(candidateId) ?? 0) & toBit) === 0) continue;
      convertedRefs.push({ candidateId, at: firstReachedAt(candidateId, toStage, facts) });
    }
  }

  const entered = enteredAt.size;
  const converted = convertedRefs.length;

  return {
    fromStage,
    toStage,
    entered,
    converted,
    rate: entered > 0 && destinationRecorded !== false ? converted / entered : null,
    ...(destinationRecorded !== undefined ? { destinationRecorded } : {}),
    enteredRefs: [...enteredAt].map(([candidateId, at]) => ({ candidateId, at })),
    convertedRefs,
  };
}

/**
 * Stage conversion over one recruiter's reqs or, with `recruiterId` null,
 * every req the filters allow (the team funnel). The cohort is the candidates
 * whose entry event into a stage falls in the window; a pass is reaching the
 * next stage by the reached rule (calculateStageConversion). A next stage with
 * no record for the candidate (skipped or not logged) is not a pass. Without
 * `context` only events count, which misses every hire recorded as a date.
 */
export function calculateFunnelConversionMetrics(
  events: NormalizedEvent[],
  requisitions: Requisition[],
  recruiterId: string | null,
  filter: MetricFilters,
  context?: FunnelContext
): FunnelConversionMetrics {
  // One recruiter's reqs (recruiterId replaces the recruiter filter), or
  // every req the filters allow.
  const reqFilter = recruiterId ? { ...filter, recruiterIds: undefined } : filter;
  const reqIds = new Set(
    requisitions
      .filter(r => (!recruiterId || r.recruiter_id === recruiterId) && matchesFilters(r, reqFilter))
      .map(r => r.req_id)
  );

  // One pass over the events for two things. Entries from the stage each
  // event was normalized to, sorted per candidate as groupStageEntries sorts
  // them. And each step's cohort: every candidate's first entry into its
  // from-stage inside the window. Any event that lands a candidate in a stage
  // counts as entering it, not only STAGE_CHANGE: ATS pulls record offers as
  // OFFER_EXTENDED (to OFFER) and hires as OFFER_ACCEPTED (to HIRED), never as
  // stage changes, which left Onsite → Offer and Offer → Hired empty. Terminal
  // outcomes (rejected / withdrew / declined) never match a funnel stage here.
  // The cohorts took one pass each, every event's date tested four times:
  // most of the team funnel's time on a large tenant.
  const entries = new Map<string, StageEntry[]>();
  const screenEntered = new Map<string, Date>();
  const hmScreenEntered = new Map<string, Date>();
  const onsiteEntered = new Map<string, Date>();
  const offerEntered = new Map<string, Date>();
  const cohortOf: Partial<Record<CanonicalStage, Map<string, Date>>> = {
    [CanonicalStage.SCREEN]: screenEntered,
    [CanonicalStage.HM_SCREEN]: hmScreenEntered,
    [CanonicalStage.ONSITE]: onsiteEntered,
    [CanonicalStage.OFFER]: offerEntered,
  };
  for (const event of events) {
    if (!reqIds.has(event.req_id)) continue;
    const stage = event.canonicalToStage;
    if (!stage) continue;
    if (event.candidate_id) {
      const entry = { stage, at: event.event_at, event };
      const list = entries.get(event.candidate_id);
      if (list) list.push(entry); else entries.set(event.candidate_id, [entry]);
    }
    const cohort = cohortOf[stage];
    if (!cohort || event.event_type === EventType.OFFER_DECLINED || !isInDateRange(event.event_at, filter)) continue;
    const prev = cohort.get(event.candidate_id);
    if (!prev || event.event_at < prev) cohort.set(event.candidate_id, event.event_at);
  }
  for (const list of entries.values()) list.sort((a, b) => a.at.getTime() - b.at.getTime());

  // Every stage each candidate reached, by the one rule (stageEntry.ts): the
  // entries above, plus the candidate fields when the context supplies them.
  const reached = new Map<string, number>();
  const mark = (candidateId: string, stage: CanonicalStage) => {
    reached.set(candidateId, (reached.get(candidateId) ?? 0) | (STAGE_BIT.get(stage) ?? 0));
  };
  for (const [candidateId, list] of entries) for (const e of list) mark(candidateId, e.stage);
  const funnelCandidates = context ? context.candidates.filter(c => reqIds.has(c.req_id)) : EMPTY_CANDIDATES;
  if (context) for (const c of funnelCandidates) visitCandidateStages(c, context.stageMapping, mark);

  const facts: FunnelFacts = {
    entries,
    reached,
    candidateById: new Map(funnelCandidates.map(c => [c.candidate_id, c])),
    stageMapping: context?.stageMapping ?? null,
    recordedStages: context?.recordedStages ?? null,
  };

  return {
    screenToHmScreen: calculateStageConversion(CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, screenEntered, facts),
    hmScreenToOnsite: calculateStageConversion(CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, hmScreenEntered, facts),
    onsiteToOffer: calculateStageConversion(CanonicalStage.ONSITE, CanonicalStage.OFFER, onsiteEntered, facts),
    offerToHired: calculateStageConversion(CanonicalStage.OFFER, CanonicalStage.HIRED, offerEntered, facts),
  };
}

// ===== AGING METRICS =====

export { reqHealthSettingsFor };

export function calculateAgingMetrics(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  recruiterId: string,
  filter: MetricFilters,
  stalledDays: number = DEFAULT_HYGIENE_SETTINGS.stalledThresholdDays,
  eventIndex?: EventIndex
): AgingMetrics {
  const now = new Date();

  // Strip recruiterIds from filter since we already filter by recruiterId explicitly
  const recruiterFilter = { ...filter, recruiterIds: undefined };
  const recruiterReqs = requisitions.filter(r =>
    r.recruiter_id === recruiterId &&
    matchesFilters(r, recruiterFilter)
  );
  // Open reqs for this recruiter (enrichment-aware)
  const openReqs = recruiterReqs.filter(isOpenReq);

  // Calculate age buckets
  const buckets: AgingBucket[] = [
    { label: '0-30 days', min: 0, max: 30, count: 0, reqIds: [] },
    { label: '31-60 days', min: 31, max: 60, count: 0, reqIds: [] },
    { label: '61-90 days', min: 61, max: 90, count: 0, reqIds: [] },
    { label: '91-120 days', min: 91, max: 120, count: 0, reqIds: [] },
    { label: '120+ days', min: 121, max: null, count: 0, reqIds: [] }
  ];

  for (const req of openReqs) {
    if (!req.opened_at) continue;  // STRICT: skip reqs without opened_at
    const age = calendarDays(now, req.opened_at);
    for (const bucket of buckets) {
      if (age >= bucket.min && (bucket.max === null || age <= bucket.max)) {
        bucket.count++;
        bucket.reqIds.push(req.req_id);
        break;
      }
    }
  }

  // Stalled reqs come from reqHealthService — the same classifier that produces
  // the Overview "Stalled reqs" KPI and the Data Health tab. Last activity is
  // the latest candidate stage entry OR event on the req; 14-30 days is
  // STALLED, 30+ is ZOMBIE (a zombie is no longer stalled), and a long-open req
  // with a thin pipeline is AT_RISK. This column used to run its own rule
  // (last EVENT only, strictly more than 14 days, no zombie ceiling), so the
  // leaderboard could not sum to the KPI directly above it.
  //
  // The cohort is every req this recruiter owns that passes the filters, not
  // only the enrichment-open ones: assessReqHealth decides what "open" means
  // (status === Open) and the KPI asks it the same question, so the column sums.
  const idx = eventIndex ?? buildEventIndex(events);
  const healthSettings = reqHealthSettingsFor(stalledDays);
  const candidatesByReq = new Map<string, Candidate[]>();
  for (const c of candidates) {
    let bucket = candidatesByReq.get(c.req_id);
    if (!bucket) { bucket = []; candidatesByReq.set(c.req_id, bucket); }
    bucket.push(c);
  }

  const stalledReqIds: string[] = [];
  for (const req of recruiterReqs) {
    const health = assessReqHealth(
      req,
      candidatesByReq.get(req.req_id) ?? EMPTY_CANDIDATES,
      (idx.byReqId.get(req.req_id) ?? EMPTY_EVENTS) as Event[],
      healthSettings,
      now
    );
    if (health.status === ReqHealthStatus.STALLED) stalledReqIds.push(req.req_id);
  }

  return {
    openReqCount: openReqs.length,
    openReqIds: openReqs.map(r => r.req_id),
    agingBuckets: buckets,
    stalledReqs: {
      count: stalledReqIds.length,
      threshold: stalledDays,
      reqIds: stalledReqIds
    }
  };
}

// ===== TIME ATTRIBUTION =====

/**
 * "Where time is going": five waits on a set of reqs, each a median in hours
 * over the waits that started and ended in the date range, with the waits
 * themselves beside it (`waits`), so every median opens its rows.
 *
 * `recruiterId` picks the reqs that recruiter owns, whatever the Recruiters
 * filter says (the row is theirs). Null picks every req the filters allow,
 * the Recruiters filter included: the team the page compares a recruiter
 * with, as the team funnel counts it.
 */
export function calculateTimeAttribution(
  events: Event[],
  candidates: Candidate[],
  requisitions: Requisition[],
  recruiterId: string | null,
  filter: MetricFilters,
  config: DashboardConfig,
  eventIndex?: EventIndex,
  /**
   * The run's classification of the store (hmHeldInterviews), for decision
   * latency's interviews held. Omitted, the held rule runs over `events` and
   * `candidates` here: pass it whenever those are a slice.
   */
  interviews?: HMInterviewSource | null
): TimeAttribution {
  const reqFilter = recruiterId === null ? filter : { ...filter, recruiterIds: undefined };
  const recruiterReqIds = new Set(
    requisitions
      .filter(r => (recruiterId === null || r.recruiter_id === recruiterId) && matchesFilters(r, reqFilter))
      .map(r => r.req_id)
  );

  // Every wait counts in the date range it started in. Lead to first action,
  // screen to submittal and offer to hire must also end in it, so the prior
  // period is measured as the current one is: a long wait still running at a
  // range's end counts in neither, and a recent range is not flattered by
  // leaving its slow waits out while the prior range keeps them. Feedback and
  // decision waits count as HM friction counts them, so the two pages agree:
  // an interview in the range, answered by a scorecard filed at any time; the
  // last interview held in the range, decided in it.
  const inRange = (start: Date, end: Date) => isInDateRange(start, filter) && isInDateRange(end, filter);
  const waits: Record<TimeAttributionWait, WaitSamples> = {
    leadToFirstAction: { candidateIds: [], endedAt: [], hours: [] },
    screenToSubmittal: { candidateIds: [], endedAt: [], hours: [] },
    feedbackLatency: { candidateIds: [], endedAt: [], hours: [] },
    decisionLatency: { candidateIds: [], endedAt: [], hours: [] },
    offerToHire: { candidateIds: [], endedAt: [], hours: [] },
  };
  const add = (wait: TimeAttributionWait, candidateId: string, endedAt: Date, hours: number) => {
    const w = waits[wait];
    w.candidateIds.push(candidateId);
    w.endedAt.push(endedAt.getTime());
    w.hours.push(hours);
  };

  // Recruiter-controlled: time from when candidate was added (applied/referred/sourced)
  // until any first action or disposition (stage change, rejection, etc.)
  const relevantCandidates = candidates.filter(c => recruiterReqIds.has(c.req_id));

  for (const cand of relevantCandidates) {
    const startDate = cand.applied_at || cand.first_contacted_at;
    // Out of the range before its events are read: most candidates are.
    if (!startDate || !isInDateRange(startDate, filter)) continue;

    // Earliest event after their start date that did something to them. A
    // single min scan: the previous filter+sort allocated two arrays per
    // candidate, which at 200K candidates was the dominant cost of this
    // function. An event that only puts them in Lead or Applied records their
    // arrival, not an action: Greenhouse's stage history logs the entry into
    // Application Review seconds after the application, and counting it read
    // 0 hours for most of one recruiter's leads.
    let firstActionAt: Date | null = null;
    for (const e of eventIndex?.byCandidateId.get(cand.candidate_id) ?? EMPTY_EVENTS) {
      if (e.event_at <= startDate) continue;
      const entered = stageEnteredBy(e, config.stageMapping);
      if (entered === CanonicalStage.LEAD || entered === CanonicalStage.APPLIED) continue;
      if (!firstActionAt || e.event_at < firstActionAt) firstActionAt = e.event_at;
    }

    if (firstActionAt && inRange(startDate, firstActionAt)) {
      add('leadToFirstAction', cand.candidate_id, firstActionAt, differenceInHours(firstActionAt, startDate));
    }
  }

  // Recruiter-controlled: first entry into SCREEN to the first entry into
  // HM_SCREEN after it. Stage entry comes from any event with a destination
  // stage, not STAGE_CHANGE alone, and entries arrive sorted by time so the
  // first match is the earliest one.
  if (recruiterReqIds.size > 0) {
    const stageEntriesByCandidate = groupStageEntries(events, config.stageMapping, { reqIds: recruiterReqIds });
    for (const [candidateId, entries] of stageEntriesByCandidate) {
      const screen = entries.find(e => e.stage === CanonicalStage.SCREEN);
      if (!screen) continue;
      const submittal = entries.find(e => e.stage === CanonicalStage.HM_SCREEN && e.at > screen.at);
      if (submittal && inRange(screen.at, submittal.at)) {
        add('screenToSubmittal', candidateId, submittal.at, differenceInHours(submittal.at, screen.at));
      }
    }
  }

  // HM-controlled: feedback latency. A step the admin ignored or hosted is not
  // an interview: neither its sittings nor its cards count.
  const interviewCompleted = events.filter(e =>
    recruiterReqIds.has(e.req_id) &&
    e.event_type === EventType.INTERVIEW_COMPLETED &&
    !isNoScorecardStepEvent(e, config.interviewSteps)
  );

  // Each interview's own first scorecard (firstScorecardLookup), never just
  // the next card on the candidate: that one may answer another sitting.
  const firstScorecard = firstScorecardLookup(eventIndex, config.interviewSteps);
  for (const ic of interviewCompleted) {
    const feedback = firstScorecard(ic);
    if (feedback && isInDateRange(ic.event_at, filter)) {
      add('feedbackLatency', ic.candidate_id, feedback.event_at, hoursToScorecard(ic, feedback));
    }
  }

  // HM-controlled: decision latency, from each candidate's last HM interview
  // held on these reqs (completed, held or recorded; decisionAfterLastHeld,
  // the rule the Overview and HM friction read) to the first offer or
  // rejection after it. A last interview recorded by scorecard alone has no
  // time: a candidate with a decision since is counted in decisionUntimed,
  // never measured from an earlier interview instead.
  let decisionUntimed = 0;
  if (recruiterReqIds.size > 0) {
    const held = hmHeldInterviewsOf(hmInterviewSourceOf(interviews, events, candidates, new Date(), sittingRulesOf(config)));
    const heldByCandidate = new Map<string, HMHeldInterview[]>();
    for (const reqId of recruiterReqIds) {
      for (const h of held.byReq.get(reqId) ?? []) {
        // The last interview held in the range, as HM friction and the Overview pick it.
        if (!isInDateRange(h.at, filter)) continue;
        const list = heldByCandidate.get(h.candidateId);
        if (list) list.push(h); else heldByCandidate.set(h.candidateId, [h]);
      }
    }
    for (const [candId, list] of heldByCandidate) {
      const { last, decision } = decisionAfterLastHeld(list, eventIndex?.byCandidateId.get(candId)) as HMDecisionAfter;
      if (!decision || !isInDateRange(decision.event_at, filter)) continue;
      if (last.timed) add('decisionLatency', candId, decision.event_at, differenceInHours(decision.event_at, last.at));
      else decisionUntimed++;
    }
  }

  // Ops-controlled: offer to hire latency (offer routed → hire date)
  const candidatesWithOffers = relevantCandidates.filter(c =>
    c.offer_extended_at && c.hired_at
  );

  for (const cand of candidatesWithOffers) {
    const latencyHours = differenceInHours(cand.hired_at!, cand.offer_extended_at!);
    if (latencyHours > 0 && inRange(cand.offer_extended_at!, cand.hired_at!)) {
      add('offerToHire', cand.candidate_id, cand.hired_at!, latencyHours);
    }
  }

  return {
    recruiterControlledTime: {
      leadToFirstAction: median(waits.leadToFirstAction.hours),
      screenToSubmittal: median(waits.screenToSubmittal.hours)
    },
    hmControlledTime: {
      feedbackLatency: median(waits.feedbackLatency.hours),
      decisionLatency: median(waits.decisionLatency.hours),
      decisionUntimed
    },
    opsControlledTime: {
      offerApprovalLatency: median(waits.offerToHire.hours),
      available: candidatesWithOffers.length > 0
    },
    waits,
  };
}

// ===== WEEKLY TRENDS =====

// Only resolves stages that are already canonical values; raw ATS names fall
// back to the substring patterns in trendEntryOf. Module-level so the
// normalize lookup cache keys on one stable mappings array.
const EMPTY_STAGE_CONFIG: DashboardConfig['stageMapping'] = { mappings: [], unmappedStages: [], isComplete: false };

const HM_STAGE_PATTERNS = ['hm screen', 'hm review', 'hiring manager review', 'submitted to hm'];
const ONSITE_STAGE_PATTERNS = ['onsite', 'on-site', 'interview', 'interview loop', 'first round', '1st round', 'virtual onsite'];

// The ENTERED series (screensEntered / submissionsEntered / onsitesEntered)
// count stage entries, and an entry is any event
// that carries a destination stage — ATS pulls record screens as
// SCREEN_COMPLETED, onsites as INTERVIEW_COMPLETED, and write no STAGE_CHANGE
// for them. Events that already carry a canonical stage (Greenhouse ingest,
// synthetic events) are matched exactly; raw ATS names fall back to the
// substring patterns above. `key` identifies the stage for run detection (an
// unrecognized raw name is still a distinct stage); `stages` is what the trend
// lines count.
interface TrendEntry { candidateId: string; reqId: string; key: string; stages: CanonicalStage[]; at: Date }

function trendEntryOf(e: Event): TrendEntry | null {
  if (!e.to_stage) return null;
  const base = { candidateId: e.candidate_id, reqId: e.req_id, at: e.event_at };
  const canonical = normalizeStage(e.to_stage, EMPTY_STAGE_CONFIG);
  if (canonical) {
    const counted = canonical === CanonicalStage.SCREEN ||
      canonical === CanonicalStage.HM_SCREEN ||
      canonical === CanonicalStage.ONSITE;
    return { ...base, key: canonical, stages: counted ? [canonical] : [] };
  }
  const lower = e.to_stage.toLowerCase();
  const stages: CanonicalStage[] = [];
  if (HM_STAGE_PATTERNS.some(s => lower.includes(s))) stages.push(CanonicalStage.HM_SCREEN);
  if (ONSITE_STAGE_PATTERNS.some(s => lower.includes(s))) stages.push(CanonicalStage.ONSITE);
  return { ...base, key: lower, stages };
}

/**
 * One entry per contiguous run of same-stage entries, in time order.
 *
 * The several events that mark one stay (stage change, screen completed,
 * feedback submitted) collapse to one; a candidate who moves on and later
 * re-enters the stage starts a new run and counts again, at the re-entry.
 * Same rule as stageDurationsFromEntries.
 *
 * Shared by the weekly trend counts and by collectWeekEvidence, so the rows
 * the drawer lists are the rows the chart counted — not a re-derivation that
 * could drift.
 */
function stageEntryRuns(events: Event[], filteredReqIds: Set<string>): TrendEntry[] {
  const byCandidate = new Map<string, TrendEntry[]>();
  for (const e of events) {
    if (!filteredReqIds.has(e.req_id)) continue;
    const entry = trendEntryOf(e);
    if (!entry) continue;
    const list = byCandidate.get(e.candidate_id);
    if (list) list.push(entry); else byCandidate.set(e.candidate_id, [entry]);
  }

  const runs: TrendEntry[] = [];
  for (const entries of byCandidate.values()) {
    entries.sort((a, b) => a.at.getTime() - b.at.getTime());
    let lastKey: string | null = null;
    for (const entry of entries) {
      if (entry.key === lastKey) continue;
      lastKey = entry.key;
      if (entry.stages.length > 0) runs.push(entry);
    }
  }
  return runs;
}

/** The weekly series each stage's held visits count toward. FINAL stays out of the chart. */
const HELD_SERIES: Record<HeldSeriesStage, 'screens' | 'submissions' | 'onsites'> = {
  SCREEN: 'screens',
  HM_SCREEN: 'submissions',
  ONSITE: 'onsites',
};

/** What the held interview series read beyond the rows; both default to the rows passed in and the clock. */
export interface HeldInterviewOptions {
  /**
   * Which stages the loaded data records interviews at
   * (interviewStagesRecorded over the FULL event set, before the source
   * filter). A caller that hands in a slice of the events must pass it: a
   * channel or group with no interview at a stage the data records held 0
   * there, which is not the same as unknown.
   */
  interviewStages?: InterviewStagesRecorded;
  /** The clock the held rule reads: a booked slot can be held only once it has started. */
  now?: Date;
  /**
   * Whether a scorecard no sitting could be answering counts as an interview
   * held (DashboardConfig.countScorecardOnlyInterviews). Unset means on: a
   * saved org config is not merged with the defaults.
   */
  countScorecardOnlyInterviews?: boolean;
  /** The organization's IANA timezone (DashboardConfig.timezone): a recorded sitting is placed on the day its card names in that zone. */
  timezone?: string;
  /** The admin's step mapping (DashboardConfig.interviewSteps). */
  interviewSteps?: InterviewStepMap;
  /**
   * The interview kits ever booked (bookedKitsOf over the FULL event set,
   * before the source filter). Carried for the interview-steps mapping
   * (docs/interview-steps-2026-10-11.md); it no longer drops any card.
   * Omitted, the rows given are asked.
   */
  bookedKits?: ReadonlySet<string>;
}

/**
 * What the weekly series and their drawer read of a held interview. Its
 * scorecards are plain arrays (HeldScorecards), never the classifier's Map.
 */
type HeldSitting = Pick<ClassifiedSitting, 'candidateId' | 'reqId' | 'stepId' | 'startedAt' | 'endedAt' | 'kit' | 'status' | 'interviewerIds' | 'datedBy'> & HeldScorecards & { stage: HeldSeriesStage };

/**
 * The held sittings of one event set, kept per events array: the metrics
 * worker keeps its rows across filter changes and the week drawer opens over
 * the same rows at the clock the chart was worked out with, so the metadata
 * parse runs once per load. A kept answer is reused only while it cannot have
 * changed: the same candidates, the same scorecard-only switch, and a clock
 * before the first start of a booked slot that a filed card could still make
 * held (classifyInterviewSittings' heldUntil). A clock set back, the
 * switch flipped, or another set of booked kits (compared by content) works
 * it out again. Only the fields read below are kept.
 */
const heldSittingsCache = new WeakMap<Event[], { candidates: Candidate[]; countScorecardOnly: boolean; timezone: string | undefined; interviewSteps: InterviewStepMap | undefined; bookedKits: ReadonlySet<string> | undefined; at: number; until: number; held: HeldSitting[] }>();

function heldSittingsOf(events: Event[], candidates: Candidate[], now: Date, countScorecardOnly: boolean, timezone: string | undefined, bookedKits: ReadonlySet<string> | undefined, interviewSteps?: InterviewStepMap): HeldSitting[] {
  const at = now.getTime();
  // The never-booked rule is asked only while scorecard-only interviews count.
  const kits = countScorecardOnly ? bookedKits ?? bookedKitsOf(events) : undefined;
  const kept = heldSittingsCache.get(events);
  if (kept && kept.candidates === candidates && kept.countScorecardOnly === countScorecardOnly && kept.timezone === timezone && sameInterviewSteps(kept.interviewSteps, interviewSteps) && sameKitSet(kept.bookedKits, kits) && at >= kept.at && at < kept.until) return kept.held;
  const candidateById = new Map(candidates.map(c => [c.candidate_id, c]));
  const { sittings, heldUntil } = classifyInterviewSittings(events, id => candidateById.get(id), now, undefined, { countScorecardOnly, timezone, bookedKits: kits, interviewSteps });
  const held: HeldSitting[] = [];
  for (const s of sittings) {
    if (s.stage === 'FINAL' || !isHeldStatus(s.status)) continue;
    held.push({ candidateId: s.candidateId, reqId: s.reqId, stepId: s.stepId, stage: s.stage, startedAt: s.startedAt, endedAt: s.endedAt, kit: s.kit, status: s.status, interviewerIds: s.interviewerIds, datedBy: s.datedBy, ...heldScorecardsOf(s.scorecards) });
  }
  heldSittingsCache.set(events, { candidates, countScorecardOnly, timezone, interviewSteps, bookedKits: kits, at, until: heldUntil, held });
  return held;
}

/**
 * Screens, HM screens and onsites HELD on in-scope requisitions, one
 * interview counted once (groupLoops: one candidate's sittings at a stage that
 * share a Greenhouse interview step or a local day, so a panel split over two
 * days is one onsite), made of the interviews classifyInterviewSittings calls
 * completed (Greenhouse marked it done), held (a scorecard was filed against
 * the booked slot) or, while `countScorecardOnly` is on, recorded (a
 * scorecard is the only record of it, dated by the day the card names). A
 * candidate moved into a stage with no interview held there is not counted,
 * and neither is a screen done with no Greenhouse record at all.
 *
 * Shared by the weekly counts and by collectWeekEvidence, so the rows the
 * drawer lists are the loops the chart counted — not a re-derivation that
 * could drift. `week` keeps the loops whose FIRST sitting is in that week: a
 * loop belongs to the week it began in, its later days included, so every
 * sitting is grouped before the week is picked.
 */
function heldInterviewVisits(
  events: Event[],
  candidates: Candidate[],
  filteredReqIds: Set<string>,
  now: Date,
  recorded: InterviewStagesRecorded,
  countScorecardOnly: boolean,
  timezone: string | undefined,
  bookedKits: ReadonlySet<string> | undefined,
  interviewSteps: InterviewStepMap | undefined,
  week?: { start: number; end: number }
): CalendarVisit<HeldSitting>[] {
  const loops = groupLoops(heldSittingsOf(events, candidates, now, countScorecardOnly, timezone, bookedKits, interviewSteps).filter(s => recorded[s.stage] && filteredReqIds.has(s.reqId)));
  if (!week) return loops;
  return loops.filter(v => {
    const start = v.startedAt.getTime();
    return start >= week.start && start <= week.end;
  });
}

type HeldSeriesKey = 'screens' | 'submissions' | 'onsites';

/**
 * The held loops of calculateWeeklyTrends' screens / submissions / onsites,
 * by the week holding each loop's first held start (startOfWeek ms). The
 * weekly counts are these lists' lengths, and calculateWeeklyHeldVerdicts
 * reads the same lists, so a week's verdicts always sum to its count.
 */
function heldLoopsByWeek(
  events: Event[],
  candidates: Candidate[],
  filteredReqIds: Set<string>,
  options: HeldInterviewOptions,
  recorded: InterviewStagesRecorded,
  countScorecardOnly: boolean,
): Map<number, Record<HeldSeriesKey, CalendarVisit<HeldSitting>[]>> {
  const byWeek = new Map<number, Record<HeldSeriesKey, CalendarVisit<HeldSitting>[]>>();
  if (!recorded.SCREEN && !recorded.HM_SCREEN && !recorded.ONSITE) return byWeek;
  for (const visit of heldInterviewVisits(events, candidates, filteredReqIds, options.now ?? new Date(), recorded, countScorecardOnly, options.timezone, options.bookedKits, options.interviewSteps)) {
    const wk = startOfWeek(visit.startedAt).getTime();
    let week = byWeek.get(wk);
    if (!week) { week = { screens: [], submissions: [], onsites: [] }; byWeek.set(wk, week); }
    week[HELD_SERIES[visit.first.stage]].push(visit);
  }
  return byWeek;
}

/** The weeks calculateWeeklyTrends reports: the filter's range, capped at two years. */
function trendWeeks(filter: MetricFilters): Date[] {
  // Cap date range to max 2 years to prevent runaway iteration
  const maxRangeMs = 2 * 365 * 24 * 60 * 60 * 1000;
  let effectiveStart = filter.dateRange.startDate;
  if (filter.dateRange.endDate.getTime() - effectiveStart.getTime() > maxRangeMs) {
    effectiveStart = new Date(filter.dateRange.endDate.getTime() - maxRangeMs);
  }
  return eachWeekOfInterval({
    start: effectiveStart,
    end: filter.dateRange.endDate
  });
}

/** The calendar's test for a closed application (an owed card is no longer chased): not Active, or hired. */
const candidateClosed = (c: Candidate | undefined): boolean => !!c && (c.disposition !== CandidateDisposition.Active || !!c.hired_at);

/** One week's held interviews, each as its panel's verdict; null where the series is unknown (null on the chart). */
export interface WeeklyHeldVerdicts {
  weekStart: Date;
  screens: HeldVerdict[] | null;
  submissions: HeldVerdict[] | null;
  onsites: HeldVerdict[] | null;
}

/**
 * The verdict of every held interview behind calculateWeeklyTrends' screens,
 * submissions and onsites, week by week: the same loops the counts are made
 * of (heldLoopsByWeek), in start order, so `screens.length` equals that
 * week's `screens`. Each verdict reads the loop's panel by the calendar's
 * rule (heldLoopPanel, heldVerdictOf); a card on an application that has
 * closed (not Active, or hired) is not owed. Same arguments as
 * calculateWeeklyTrends.
 */
export function calculateWeeklyHeldVerdicts(
  candidates: Candidate[],
  events: Event[],
  requisitions: Requisition[],
  filter: MetricFilters,
  options: HeldInterviewOptions = {}
): WeeklyHeldVerdicts[] {
  const weeks = trendWeeks(filter);
  if (weeks.length === 0) return [];
  const filteredReqIds = new Set(requisitions.filter(r => matchesFilters(r, filter)).map(r => r.req_id));
  const countScorecardOnly = options.countScorecardOnlyInterviews ?? true;
  const recorded = options.interviewStages ?? interviewStagesRecorded(events, { countScorecardOnly, timezone: options.timezone, bookedKits: options.bookedKits, interviewSteps: options.interviewSteps });
  const loopsByWeek = heldLoopsByWeek(events, candidates, filteredReqIds, options, recorded, countScorecardOnly);
  const now = options.now ?? new Date();
  const candidateById = new Map(candidates.map(c => [c.candidate_id, c]));
  const verdictOf = (loop: CalendarVisit<HeldSitting>): HeldVerdict => {
    const c = candidateById.get(loop.first.candidateId);
    return heldVerdictOf(heldLoopPanel(loop.interviews, candidateClosed(c), now).people);
  };
  return weeks.map(weekStart => {
    const loops = loopsByWeek.get(weekStart.getTime());
    return {
      weekStart,
      screens: recorded.SCREEN ? (loops?.screens ?? []).map(verdictOf) : null,
      submissions: recorded.HM_SCREEN ? (loops?.submissions ?? []).map(verdictOf) : null,
      onsites: recorded.ONSITE ? (loops?.onsites ?? []).map(verdictOf) : null,
    };
  });
}

export function calculateWeeklyTrends(
  candidates: Candidate[],
  events: Event[],
  requisitions: Requisition[],
  filter: MetricFilters,
  complexityScores?: Map<string, number>,
  eventIndex?: EventIndex,
  options: HeldInterviewOptions = {}
): WeeklyTrend[] {
  const weeks = trendWeeks(filter);
  if (weeks.length === 0) return [];

  const filteredReqIds = new Set(
    requisitions.filter(r => matchesFilters(r, filter)).map(r => r.req_id)
  );

  // Get filtered requisitions for open req calculations
  const filteredReqs = requisitions.filter(r => matchesFilters(r, filter));
  const reqByIdForWeeks = new Map(requisitions.map(r => [r.req_id, r]));

  // --- Pre-bucket candidates by week (single O(N) pass) ---
  const hiresByWeek = new Map<number, Candidate[]>();
  const offerCountByWeek = new Map<number, number>();
  const applicantCountByWeek = new Map<number, number>();
  const withdrawalCountByWeek = new Map<number, number>();
  const offerDeclineCountByWeek = new Map<number, number>();
  const transferCountByWeek = new Map<number, number>();

  for (const c of candidates) {
    // Candidate outcomes follow the credited recruiter, not the req owner.
    if (!candidateMatchesFilters(c, reqByIdForWeeks.get(c.req_id), filter)) continue;

    if (isEffectiveHire(c) && c.hired_at) {
      const wk = startOfWeek(c.hired_at).getTime();
      const list = hiresByWeek.get(wk);
      if (list) list.push(c); else hiresByWeek.set(wk, [c]);
    }
    if (c.offer_extended_at) {
      const wk = startOfWeek(c.offer_extended_at).getTime();
      offerCountByWeek.set(wk, (offerCountByWeek.get(wk) || 0) + 1);
    }
    if (c.applied_at) {
      const wk = startOfWeek(c.applied_at).getTime();
      applicantCountByWeek.set(wk, (applicantCountByWeek.get(wk) || 0) + 1);
    }

    // Moved to another req: its own series, never a loss.
    if (c.transferred_at) {
      const wk = startOfWeek(c.transferred_at).getTime();
      transferCountByWeek.set(wk, (transferCountByWeek.get(wk) || 0) + 1);
    }

    // Losses, split so the same candidate can never land in both series.
    // offerOutcomeOf is the app-wide definition of an offer's fate (shared
    // with the Command Center and the Offers tab), and it already treats a
    // withdrawal that lands after the offer went out as a decline — that is
    // the offer being turned down, not a pipeline withdrawal.
    const { outcome, resolvedAt } = offerOutcomeOf(c);
    if (outcome === 'declined' && resolvedAt) {
      const wk = startOfWeek(resolvedAt).getTime();
      offerDeclineCountByWeek.set(wk, (offerDeclineCountByWeek.get(wk) || 0) + 1);
    } else if (c.withdrawn_at) {
      // Only the explicit timestamp counts. A Withdrawn disposition with no
      // withdrawn_at is a withdrawal on an unknown date, so it belongs to no
      // week — never to the first one.
      const wk = startOfWeek(c.withdrawn_at).getTime();
      withdrawalCountByWeek.set(wk, (withdrawalCountByWeek.get(wk) || 0) + 1);
    }
  }

  // --- Pre-bucket events by week and type (single O(N) pass) ---
  const outreachByWeek = new Map<number, number>();
  const screensByWeek = new Map<number, number>();
  const stageChangesByWeek = new Map<number, number>();
  const submissionsByWeek = new Map<number, number>();
  const onsitesByWeek = new Map<number, number>();
  const interviewsByWeek = new Map<number, Event[]>();

  for (const e of events) {
    if (!filteredReqIds.has(e.req_id)) continue;

    const wk = startOfWeek(e.event_at).getTime();

    if (e.event_type === EventType.OUTREACH_SENT) {
      outreachByWeek.set(wk, (outreachByWeek.get(wk) || 0) + 1);
    } else if (e.event_type === EventType.INTERVIEW_COMPLETED && !isNoScorecardStepEvent(e, options.interviewSteps)) {
      const list = interviewsByWeek.get(wk);
      if (list) list.push(e); else interviewsByWeek.set(wk, [e]);
    } else if (e.event_type === EventType.STAGE_CHANGE) {
      stageChangesByWeek.set(wk, (stageChangesByWeek.get(wk) || 0) + 1);
    }
  }

  // Candidates ENTERING screen / HM screen / onsite: one count per contiguous
  // run of same-stage entries, in the week the run starts. `stageEntryRuns` is
  // the shared definition the evidence drawer reads too.
  const screensEnteredByWeek = new Map<number, number>();
  const submissionsEnteredByWeek = new Map<number, number>();
  const onsitesEnteredByWeek = new Map<number, number>();
  for (const run of stageEntryRuns(events, filteredReqIds)) {
    const wk = startOfWeek(run.at).getTime();
    for (const stage of run.stages) {
      const counts = stage === CanonicalStage.SCREEN ? screensEnteredByWeek
        : stage === CanonicalStage.HM_SCREEN ? submissionsEnteredByWeek
          : stage === CanonicalStage.ONSITE ? onsitesEnteredByWeek : null;
      if (counts) counts.set(wk, (counts.get(wk) || 0) + 1);
    }
  }

  // Screens / HM screens / onsites are interviews HELD, each interview once
  // (a Greenhouse interview step, else a day), in the week holding the
  // loop's first held start.
  // `heldInterviewVisits` is the shared definition the evidence drawer reads
  // too, so the rows it lists sum to these counts. Unknown is not zero, and it
  // is decided per series: a stage the data holds no interview record at (the
  // Ultimate demo writes no screens; a CSV from an ATS that exports none)
  // leaves its series null in every week while the others are counted.
  const countScorecardOnly = options.countScorecardOnlyInterviews ?? true;
  const recorded = options.interviewStages ?? interviewStagesRecorded(events, { countScorecardOnly, timezone: options.timezone, bookedKits: options.bookedKits, interviewSteps: options.interviewSteps });
  for (const [wk, loops] of heldLoopsByWeek(events, candidates, filteredReqIds, options, recorded, countScorecardOnly)) {
    screensByWeek.set(wk, loops.screens.length);
    submissionsByWeek.set(wk, loops.submissions.length);
    onsitesByWeek.set(wk, loops.onsites.length);
  }

  // HM latency: each interview's own first scorecard (firstScorecardLookup),
  // never just the next card on the candidate, which may answer another sitting.
  const firstScorecard = firstScorecardLookup(eventIndex, options.interviewSteps);

  // --- Build result per week: O(W) lookups instead of O(W×N) scans ---
  return weeks.map(weekStart => {
    const weekEnd = endOfWeek(weekStart);
    const wk = weekStart.getTime();

    const hiresThisWeek = hiresByWeek.get(wk) || [];
    const hires = hiresThisWeek.length;

    const weightedHires = hiresThisWeek.reduce((sum, c) => {
      return sum + (complexityScores?.get(c.req_id) || 1);
    }, 0);

    // Open reqs during this week (opened before week end, not closed before week start)
    const openReqCount = filteredReqs.filter(r => reqOpenDuringWeek(r, weekStart, weekEnd)).length;

    const productivityIndex = openReqCount > 0 ? weightedHires / openReqCount : null;
    const offers = offerCountByWeek.get(wk) || 0;

    // HM latency for this week
    const interviewsThisWeek = interviewsByWeek.get(wk) || [];
    const latencies: number[] = [];
    for (const ic of interviewsThisWeek) {
      const feedback = firstScorecard(ic);
      if (feedback) {
        latencies.push(hoursToScorecard(ic, feedback));
      }
    }

    return {
      weekStart,
      weekEnd,
      hires,
      offers,
      hmLatencyMedian: median(latencies),
      outreachSent: outreachByWeek.get(wk) || 0,
      screens: recorded.SCREEN ? screensByWeek.get(wk) || 0 : null,
      submissions: recorded.HM_SCREEN ? submissionsByWeek.get(wk) || 0 : null,
      screensEntered: screensEnteredByWeek.get(wk) || 0,
      submissionsEntered: submissionsEnteredByWeek.get(wk) || 0,
      onsitesEntered: onsitesEnteredByWeek.get(wk) || 0,
      stageChanges: stageChangesByWeek.get(wk) || 0,
      applicants: applicantCountByWeek.get(wk) || 0,
      onsites: recorded.ONSITE ? onsitesByWeek.get(wk) || 0 : null,
      withdrawals: withdrawalCountByWeek.get(wk) || 0,
      offerDeclines: offerDeclineCountByWeek.get(wk) || 0,
      transfers: transferCountByWeek.get(wk) || 0,
      weightedHires,
      openReqCount,
      productivityIndex,
      // The hires behind weightedHires and each one's weight (parallel), so a
      // week's point can open its rows.
      hireIds: hiresThisWeek.map(c => c.candidate_id),
      hireWeights: hiresThisWeek.map(c => complexityScores?.get(c.req_id) || 1),
    };
  });
}

/**
 * A req counts as open during a week when it was opened by the week's end,
 * not closed before the week's start, and not canceled. A req without
 * opened_at is never counted (STRICT). The rule behind WeeklyTrend.openReqCount.
 */
export function reqOpenDuringWeek(r: Requisition, weekStart: Date, weekEnd: Date): boolean {
  if (!r.opened_at) return false;
  const openedBefore = r.opened_at <= weekEnd;
  const notClosedYet = !r.closed_at || r.closed_at >= weekStart;
  return openedBefore && notClosedYet && r.status !== RequisitionStatus.Canceled;
}

/** The reqs behind one week's openReqCount in calculateWeeklyTrends. */
export function openReqIdsForWeek(requisitions: Requisition[], filter: MetricFilters, weekStart: Date): string[] {
  const start = startOfWeek(weekStart);
  const end = endOfWeek(weekStart);
  return requisitions
    .filter(r => matchesFilters(r, filter) && reqOpenDuringWeek(r, start, end))
    .map(r => r.req_id);
}

// ===== WEEK EVIDENCE (the rows behind one bar of the weekly funnel) =====

/** One candidate (or one held interview visit) behind a single week's count. */
/** The shared evidence row (types/evidence.ts); the week drawer renders it unchanged. */
export type WeekEvidenceRow = EvidenceRow;

export interface WeekEvidence {
  weekStart: Date;
  weekEnd: Date;
  /**
   * Which stages the loaded data records interviews at. A stage that is
   * false has its series unknown (null on the chart): its empty list here
   * means "not in this data", not "none held".
   */
  interviewStages: InterviewStagesRecorded;
  applicants: WeekEvidenceRow[];
  screens: WeekEvidenceRow[];
  submissions: WeekEvidenceRow[];
  onsites: WeekEvidenceRow[];
  /** Candidates entering each stage this week, dated by the entry. */
  screensEntered: WeekEvidenceRow[];
  submissionsEntered: WeekEvidenceRow[];
  onsitesEntered: WeekEvidenceRow[];
  /**
   * Of this week's entrants, the ones with an interview held at that stage
   * since, as of the clock the chart was worked out with ('so far'), dated
   * by the first such interview. Empty when the stage is unknown.
   */
  screensEnteredHeld: WeekEvidenceRow[];
  submissionsEnteredHeld: WeekEvidenceRow[];
  onsitesEnteredHeld: WeekEvidenceRow[];
  offers: WeekEvidenceRow[];
  hires: WeekEvidenceRow[];
  withdrawals: WeekEvidenceRow[];
  offerDeclines: WeekEvidenceRow[];
  transfers: WeekEvidenceRow[];
}

/**
 * The candidates behind one week of the Weekly Funnel Activity chart.
 *
 * Every predicate here is the one `calculateWeeklyTrends` uses, so
 * `collectWeekEvidence(...).withdrawals.length` equals that week's
 * `withdrawals` on the chart — same cohort, same window, same timestamps.
 *
 * Data truth: a row appears only when the relevant timestamp (or held
 * interview) actually falls in the week. A withdrawal with no `withdrawn_at`
 * belongs to no week and is listed nowhere; nothing is inferred to fill a gap.
 *
 * Screens / HM screens / onsites list one row per held visit (one candidate,
 * one stage, one day), as the Interview Calendar's drawer shows it, so a
 * section's rows sum to the chart's count for that week.
 */
export function collectWeekEvidence(
  candidates: Candidate[],
  events: Event[],
  requisitions: Requisition[],
  users: User[],
  filter: MetricFilters,
  weekStart: Date,
  options: HeldInterviewOptions = {}
): WeekEvidence {
  const wk = startOfWeek(weekStart).getTime();
  const weekEnd = endOfWeek(new Date(wk));

  const reqById = new Map(requisitions.map(r => [r.req_id, r]));
  const userNameById = new Map(users.map(u => [u.user_id, u.name]));
  const candidateById = new Map(candidates.map(c => [c.candidate_id, c]));
  const filteredReqIds = new Set(
    requisitions.filter(r => matchesFilters(r, filter)).map(r => r.req_id)
  );

  const rowOf = (c: Candidate, at: Date | null): WeekEvidenceRow => {
    const req = reqById.get(c.req_id);
    return {
      candidateId: c.candidate_id,
      atsCandidateId: c.ats_candidate_id ?? null,
      reqId: c.req_id,
      reqNumber: req?.req_number ?? null,
      reqTitle: req?.req_title ?? null,
      currentStage: c.current_stage ?? null,
      reason: c.rejection_reason ?? null,
      at,
      recruiterName: req ? (userNameById.get(getCandidateRecruiterId(c, req) ?? '') ?? null) : null,
      hiringManagerName: req ? (userNameById.get(req.hiring_manager_id) ?? null) : null,
    };
  };

  const inWeek = (d: Date | null | undefined): boolean =>
    !!d && startOfWeek(d).getTime() === wk;

  const countScorecardOnly = options.countScorecardOnlyInterviews ?? true;
  const timezone = options.timezone;
  const evidence: WeekEvidence = {
    weekStart: new Date(wk),
    weekEnd,
    interviewStages: options.interviewStages ?? interviewStagesRecorded(events, { countScorecardOnly, timezone, bookedKits: options.bookedKits, interviewSteps: options.interviewSteps }),
    applicants: [], screens: [], submissions: [], onsites: [],
    screensEntered: [], submissionsEntered: [], onsitesEntered: [],
    screensEnteredHeld: [], submissionsEnteredHeld: [], onsitesEnteredHeld: [],
    offers: [], hires: [], withdrawals: [], offerDeclines: [], transfers: [],
  };

  for (const c of candidates) {
    if (!candidateMatchesFilters(c, reqById.get(c.req_id), filter)) continue;

    if (isEffectiveHire(c) && inWeek(c.hired_at)) evidence.hires.push(rowOf(c, c.hired_at));
    if (inWeek(c.offer_extended_at)) evidence.offers.push(rowOf(c, c.offer_extended_at));
    if (inWeek(c.applied_at)) evidence.applicants.push(rowOf(c, c.applied_at));
    if (c.transferred_at && inWeek(c.transferred_at)) evidence.transfers.push(rowOf(c, c.transferred_at));

    // Losses, split so the same candidate can never land in both lists — a
    // withdrawal after the offer went out is the candidate declining it.
    const { outcome, resolvedAt } = offerOutcomeOf(c);
    if (outcome === 'declined' && resolvedAt) {
      if (inWeek(resolvedAt)) evidence.offerDeclines.push(rowOf(c, resolvedAt));
    } else if (c.withdrawn_at && inWeek(c.withdrawn_at)) {
      evidence.withdrawals.push(rowOf(c, c.withdrawn_at));
    }
  }

  // The week's entrants, one row per entry run, dated by the entry. Every
  // run's start is kept too: a candidate's next entry into the same stage
  // closes the window an earlier entry's interview is looked for in.
  const entered: { stage: HeldSeriesStage; c: Candidate; at: Date }[] = [];
  const entriesOf = new Map<string, number[]>();
  for (const run of stageEntryRuns(events, filteredReqIds)) {
    for (const stage of run.stages) {
      if (stage !== CanonicalStage.SCREEN && stage !== CanonicalStage.HM_SCREEN && stage !== CanonicalStage.ONSITE) continue;
      const key = `${run.candidateId}|${stage}`;
      const starts = entriesOf.get(key);
      if (starts) starts.push(run.at.getTime()); else entriesOf.set(key, [run.at.getTime()]);
      if (startOfWeek(run.at).getTime() !== wk) continue;
      const c = candidateById.get(run.candidateId);
      if (!c) continue;
      entered.push({ stage, c, at: run.at });
      evidence[`${HELD_SERIES[stage]}Entered`].push(rowOf(c, run.at));
    }
  }

  const recorded = evidence.interviewStages;
  if (!recorded.SCREEN && !recorded.HM_SCREEN && !recorded.ONSITE) return evidence;
  const now = options.now ?? new Date();

  // Of those entrants, the ones with an interview held at that stage from the
  // day of their entry until the day they next entered it again, as of `now`:
  // the first such interview dates the row. The windows of one candidate's
  // entries do not overlap, so one interview answers for one entry only.
  const heldAfter = new Map<string, Date[]>();
  for (const s of heldSittingsOf(events, candidates, now, countScorecardOnly, timezone, options.bookedKits, options.interviewSteps)) {
    if (!filteredReqIds.has(s.reqId)) continue;
    const key = `${s.candidateId}|${s.stage}`;
    const list = heldAfter.get(key);
    if (list) list.push(s.startedAt); else heldAfter.set(key, [s.startedAt]);
  }
  for (const e of entered) {
    if (!recorded[e.stage]) continue;
    const key = `${e.c.candidate_id}|${e.stage}`;
    const from = startOfDay(e.at).getTime();
    const next = (entriesOf.get(key) ?? []).filter(t => t > e.at.getTime()).sort((a, b) => a - b)[0];
    const until = next === undefined ? Infinity : startOfDay(new Date(next)).getTime();
    const since = (heldAfter.get(key) ?? [])
      .filter(d => d.getTime() >= from && d.getTime() < until)
      .sort((a, b) => a.getTime() - b.getTime())[0];
    if (since) evidence[`${HELD_SERIES[e.stage]}EnteredHeld`].push(rowOf(e.c, since));
  }

  // The held visits, as the calendar's drawer lists them. The recruiter is the
  // credited one, as on every other section of this drawer.
  const asEvidence = (s: HeldSitting): EvidenceVisitInterview => {
    const c = candidateById.get(s.candidateId);
    const req = reqById.get(s.reqId);
    return {
      candidateId: s.candidateId,
      stage: s.stage,
      startedAt: s.startedAt,
      endedAt: s.endedAt,
      kit: s.kit,
      status: s.status,
      datedBy: s.datedBy,
      closedBefore: null,
      atsCandidateId: c?.ats_candidate_id ?? null,
      reqId: s.reqId,
      reqNumber: req?.req_number ?? null,
      reqTitle: req?.req_title ?? null,
      recruiterName: c && req ? (userNameById.get(getCandidateRecruiterId(c, req) ?? '') ?? null) : null,
      hiringManagerName: req ? (userNameById.get(req.hiring_manager_id) ?? null) : null,
      interviewers: s.interviewerIds.map(id => ({ id, name: userNameById.get(id) ?? null })),
    };
  };
  // Each row carries its interview's panel (one round, one loop), as a
  // role's stage drawer reads one: each interviewer's latest card, owed until
  // the application closes.
  const nameOf = (id: string) => userNameById.get(id) ?? null;
  for (const visit of heldInterviewVisits(events, candidates, filteredReqIds, now, recorded, countScorecardOnly, timezone, options.bookedKits, options.interviewSteps, { start: wk, end: weekEnd.getTime() })) {
    const interviews = visit.interviews.map(asEvidence);
    const interviewRounds = [heldLoopRound(visit.stage, visit.interviews, candidateClosed(candidateById.get(visit.first.candidateId)), now, nameOf)];
    evidence[HELD_SERIES[visit.first.stage]].push({ ...visitEvidenceRow({ ...visit, interviews, first: interviews[0] }, now), interviewRounds });
  }

  return evidence;
}

// ===== RECRUITER SUMMARY =====

/**
 * Does this dataset record outreach at ALL? Asked once per dataset, never per
 * recruiter: Greenhouse never syncs prospect outreach, so when the answer is
 * false every recruiter's outreach is unknown ("—"), not zero. Callers that
 * compute a single recruiter outside calculateRecruiterSummaries must ask this
 * of the FULL event set, not their slice.
 */
export function datasetRecordsOutreach(events: Event[]): boolean {
  return events.some(e => e.event_type === EventType.OUTREACH_SENT);
}

/**
 * Which stages does this dataset record anyone reaching at all? Asked once
 * per dataset, like datasetRecordsOutreach, by the funnel's own reached rule:
 * entry events of any type, current stage, offer and hire dates, and accepted
 * offers for Hired. A funnel step into a stage outside the set cannot be seen
 * (no ATS stage maps to it, and no date records it), so its rate is unknown,
 * never 0%. Callers that compute one recruiter from a slice must ask this of
 * the FULL data.
 */
export function funnelStagesRecorded(
  candidates: Candidate[],
  events: Event[],
  mapping: StageMappingConfig
): Set<CanonicalStage> {
  // One Set for the whole dataset: a per-candidate Set only to take their
  // union was a transient allocation per candidate on every Worker run.
  const recorded = new Set<CanonicalStage>();
  for (const e of events) {
    const stage = stageEnteredBy(e, mapping);
    if (stage) recorded.add(stage);
  }
  const record = (_id: string, stage: CanonicalStage) => { recorded.add(stage); };
  for (const c of candidates) {
    visitCandidateStages(c, mapping, record);
    if (c.offer_accepted_at) recorded.add(CanonicalStage.HIRED);
  }
  return recorded;
}

/**
 * Candidates the ATS credits to one recruiter. `reqById` must cover every req
 * the candidates sit on — credit falls back to the req owner, so a missing req
 * silently drops the candidate.
 */
export function collectCreditedCandidateIds(
  candidates: Candidate[],
  reqById: Map<string, Requisition>,
  recruiterId: string
): Set<string> {
  const ids = new Set<string>();
  for (const c of candidates) {
    if (getCandidateRecruiterId(c, reqById.get(c.req_id)) === recruiterId) {
      ids.add(c.candidate_id);
    }
  }
  return ids;
}

/**
 * Does this req count toward its owner's active load for the filter's window?
 * It must pass the filters and have opened by the window's end (a req with no
 * opened_at is skipped, never dated), and must be open today, have no
 * closed_at, or have closed on or after the window's start.
 *
 * The open-today branch used to skip the opened-by-the-end test, so a past
 * window (the prior period, a custom range) divided by every req open today,
 * including reqs that did not exist yet: 61 of 85 prior-period rows on the
 * review fixture.
 */
export function isActiveReqInWindow(r: Requisition, filter: MetricFilters): boolean {
  if (!matchesFilters(r, filter)) return false;
  if (!r.opened_at || !(r.opened_at <= filter.dateRange.endDate)) return false;
  return isOpenReq(r) || !r.closed_at || r.closed_at >= filter.dateRange.startDate;
}

export function calculateRecruiterSummary(
  recruiterId: string,
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  normalizedEvents: NormalizedEvent[],
  users: User[],
  filter: MetricFilters,
  config: DashboardConfig,
  complexityScores: Map<string, number>,
  hmWeights: Map<string, number>,
  eventIndex?: EventIndex,
  /** See calculateExecutionVolumeMetrics — dataset-wide, not this slice. */
  datasetHasOutreachEvents?: boolean,
  /**
   * Candidates the ATS credits to this recruiter, resolved against the FULL
   * requisition set. Callers that hand this function a per-recruiter slice
   * (the recruiter-detail fallback) must pass it, otherwise credit that
   * depends on a req outside the slice cannot be resolved and the
   * placeholder-actor rescue silently drops rows.
   */
  creditedCandidateIdsOverride?: ReadonlySet<string>,
  /** See calculateExecutionVolumeMetrics — org-wide, computed once by the caller. */
  screenMaturityHours?: number | null,
  /**
   * The screens held this recruiter performed (collectScreensByPerformer over
   * the FULL dataset). Callers that hand this function a per-recruiter slice
   * must pass it: the slice holds only events on the recruiter's own reqs,
   * and a screen they sat on someone else's req is theirs too.
   */
  performedScreensOverride?: readonly ScreenUnit[],
  /**
   * The funnel's inputs from outside this slice: the stages the FULL dataset
   * records (funnelStagesRecorded), and, when `candidates` above is only the
   * credited set, every candidate on this recruiter's reqs. Taken from this
   * call's own inputs when absent.
   */
  funnelInputs?: { recordedStages: ReadonlySet<CanonicalStage>; candidates?: Candidate[] },
  /** See calculateExecutionVolumeMetrics: org-wide, worked out once by the caller; omitted, from this call's own inputs. */
  heldBookingsOverride?: ReadonlySet<Event>,
  /** See calculateExecutionVolumeMetrics: the clock the held set and window were worked out at. Omitted, now. */
  asOf?: Date,
  /** See calculateExecutionVolumeMetrics: the screen clock's booked-length medians, read with `performedScreensOverride`. */
  lengthMedians?: BookedLengthMedians | null,
  /** See calculateTimeAttribution: the store's interview classification; pass it with a slice. */
  interviews?: HMInterviewSource | null
): RecruiterSummary {
  const recruiter = users.find(u => u.user_id === recruiterId);
  const reqByIdForSummary = new Map(requisitions.map(r => [r.req_id, r]));
  // One instant for the held set and screen yield when the caller gave none.
  const clock = asOf ?? new Date();
  // No screens given: this call's rows are the whole data, so its screens
  // held and their medians are read from them.
  let performedScreens = performedScreensOverride;
  let screenMedians = lengthMedians ?? null;
  if (!performedScreens) {
    const own = screenSittingsOf(events, candidates, clock, config, users);
    performedScreens = collectScreensByPerformer({ asOf: clock, sittings: own.sittings }, requisitions, filter).get(recruiterId) ?? EMPTY_UNITS;
    screenMedians = own.lengthMedians;
  }

  const outcomes = calculateOutcomeMetrics(candidates, requisitions, {
    ...filter,
    recruiterIds: [recruiterId]
  });

  // Candidates the ATS credits to this recruiter. Execution volume uses them
  // to attribute events whose actor the ATS left as a placeholder.
  const creditedCandidateIds = creditedCandidateIdsOverride ?? collectCreditedCandidateIds(
    candidates,
    reqByIdForSummary,
    recruiterId
  );

  const executionVolume = calculateExecutionVolumeMetrics(
    events,
    requisitions,
    recruiterId,
    filter,
    config,
    eventIndex,
    creditedCandidateIds,
    datasetHasOutreachEvents,
    screenMaturityHours,
    performedScreens,
    heldBookingsOverride ?? heldBookingsOf(events, candidates, clock, config.interviewSteps),
    clock,
    screenMedians
  );

  const funnelConversion = calculateFunnelConversionMetrics(
    normalizedEvents,
    requisitions,
    recruiterId,
    filter,
    {
      candidates: funnelInputs?.candidates ?? candidates,
      stageMapping: config.stageMapping,
      recordedStages: funnelInputs?.recordedStages ?? funnelStagesRecorded(candidates, events, config.stageMapping),
    }
  );

  const aging = calculateAgingMetrics(
    requisitions,
    candidates,
    events,
    recruiterId,
    filter,
    config.thresholds.stalledReqDays,
    eventIndex
  );

  const timeAttribution = calculateTimeAttribution(
    events,
    candidates,
    requisitions,
    recruiterId,
    filter,
    config,
    eventIndex,
    interviews
  );

  // Calculate weighted metrics
  const recruiterReqs = requisitions.filter(r => r.recruiter_id === recruiterId);
  // Outcomes belong to the credited recruiter, not whoever owns the req today.
  const summaryFilter: MetricFilters = { ...filter, recruiterIds: [recruiterId] };
  const hiredCandidates = candidates.filter(c =>
    isEffectiveHire(c) &&
    isInDateRange(c.hired_at, filter) &&
    candidateMatchesFilters(c, reqByIdForSummary.get(c.req_id), summaryFilter)
  );

  const offeredCandidates = candidates.filter(c =>
    isInDateRange(c.offer_extended_at, filter) &&
    candidateMatchesFilters(c, reqByIdForSummary.get(c.req_id), summaryFilter)
  );

  let weightedHires = 0;
  const hireWeights: Record<string, number> = {};
  for (const hire of hiredCandidates) {
    const weight = complexityScores.get(hire.req_id) || 1;
    hireWeights[hire.candidate_id] = weight;
    weightedHires += weight;
  }

  let weightedOffers = 0;
  for (const offer of offeredCandidates) {
    weightedOffers += (complexityScores.get(offer.req_id) || 1) * config.thresholds.offerMultiplier;
  }

  const activeReqLoad = recruiterReqs.filter(r => isActiveReqInWindow(r, filter)).length;

  // Productivity index
  const productivityIndex = (weightedHires + weightedOffers * 0.5) / (activeReqLoad + 1);

  // Convert ID to display name if user not found (e.g., "emma_smith_abc1" -> "Emma Smith")
  const formatIdAsName = (id: string): string => {
    // Remove session suffix (last underscore segment if it looks like a hash)
    const parts = id.split('_');
    if (parts.length >= 2 && parts[parts.length - 1].length <= 6) {
      parts.pop(); // Remove session hash
    }
    // Capitalize each word
    return parts
      .map(p => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
      .join(' ');
  };

  return {
    recruiterId,
    recruiterName: recruiter?.name || formatIdAsName(recruiterId),
    team: recruiter?.team || null,
    outcomes,
    executionVolume,
    funnelConversion,
    aging,
    weighted: {
      weightedHires,
      weightedOffers,
      offerMultiplier: config.thresholds.offerMultiplier,
      hireIds: hiredCandidates.map(c => c.candidate_id),
      offerIds: offeredCandidates.map(c => c.candidate_id),
      hireWeights,
      complexityScores: Array.from(complexityScores.entries())
        .filter(([reqId]) => recruiterReqs.some(r => r.req_id === reqId))
        .map(([reqId, score]) => ({
          reqId,
          levelWeight: 1,
          marketWeight: 1,
          nicheWeight: 1,
          hmWeight: hmWeights.get(requisitions.find(r => r.req_id === reqId)?.hiring_manager_id || '') || 1,
          totalScore: score
        }))
    },
    timeAttribution,
    productivityIndex,
    activeReqLoad
  };
}

// ===== RECRUITER ROWS (leaderboard) =====

/**
 * The row that carries outcomes nobody displayable can be credited with: the
 * ATS credited no recruiter (the req's owner joined after the outcome), or it
 * credited someone who has since been disabled. Without this row the Overview
 * leaderboard summed to fewer hires than the KPI above it.
 */
export const UNATTRIBUTED_RECRUITER_ID = '__unattributed__';
export const UNATTRIBUTED_RECRUITER_NAME = 'Unattributed';

/**
 * Does a recruiter row sit on the board for its window: a hire, an offer,
 * active req load or outreach there? The current board and the prior
 * period's board both use this, so the Productivity index and its prior
 * figure average the same kind of population.
 */
export function isOnRecruiterBoard(s: RecruiterSummary): boolean {
  return s.outcomes.hires > 0 ||
    s.outcomes.offersExtended > 0 ||
    s.activeReqLoad > 0 ||
    (s.executionVolume.outreachSent ?? 0) > 0;
}

/**
 * The Productivity index tile: the mean of each board row's index, never the
 * Unattributed row (it is nobody's work and has no req load). Null, not 0,
 * when no recruiter is left to average.
 */
export function averageProductivityIndex(board: RecruiterSummary[]): number | null {
  const people = board.filter(s => s.recruiterId !== UNATTRIBUTED_RECRUITER_ID);
  if (people.length === 0) return null;
  return people.reduce((sum, s) => sum + s.productivityIndex, 0) / people.length;
}

/** Does this candidate have a hire or an offer inside the window? */
function hasOutcomeInRange(c: Candidate, filter: MetricFilters): boolean {
  return (isEffectiveHire(c) && isInDateRange(c.hired_at, filter)) || isInDateRange(c.offer_extended_at, filter);
}

/**
 * Which recruiters get a row on the Overview leaderboard.
 *
 * A req belongs to its owner, but an OUTCOME belongs to the recruiter the ATS
 * credits on the application (getCandidateRecruiterId). Building the row list
 * from req OPEN owners alone therefore dropped every hire credited to a
 * recruiter whose reqs are all closed — the leaderboard summed to less than
 * the KPI above it. The list is the union of both populations, then
 * makeRecruiterRowFilter for display: the ATS credits an application to
 * whoever sourced it, which is routinely a referring employee or a hiring
 * manager, and only owning a requisition evidences that someone recruits.
 * Their outcomes move to the Unattributed row, so the board still sums to
 * the KPI.
 *
 * Req owners join by what is open TODAY, whatever the window: a recruiter
 * whose reqs were active in the window but have since closed or gone on
 * hold, with no hire or offer credited to them there, has no row, so their
 * measured 0 is not in the Productivity index average (8 recruiters on the
 * review fixture; including them moves the tile from 0.92 to 0.84). Whether
 * they belong on the board is the owner's decision; until then the tile's
 * help text says who is averaged.
 *
 * These are rows, not yet the board: isOnRecruiterBoard keeps a row with a
 * hire, offer, req load or outreach in the window. So the board is the
 * recruiters credited with a hire or offer there, and owners of a req open
 * today who had a req active there or sent outreach in it; an owner whose
 * reqs all opened after a past window is not on that window's board.
 */
export function collectRecruiterRowIds(
  requisitions: Requisition[],
  candidates: Candidate[],
  users: User[],
  filter: MetricFilters
): string[] {
  const isRecruiterRow = makeRecruiterRowFilter(users, requisitions);
  const reqById = new Map(requisitions.map(r => [r.req_id, r]));
  const ids = new Set<string>();

  // Owners of open reqs in scope — they belong on the board even with no
  // outcome this window (their load and aging are the point).
  for (const r of requisitions) {
    if (!isOpenReq(r)) continue;
    if (!matchesFilters(r, filter)) continue;
    if (isRecruiterRow(r.recruiter_id)) ids.add(r.recruiter_id);
  }

  // Every recruiter credited with a hire or an offer inside the window.
  for (const c of candidates) {
    const req = reqById.get(c.req_id);
    if (!candidateMatchesFilters(c, req, filter)) continue;
    if (!hasOutcomeInRange(c, filter)) continue;
    const rid = getCandidateRecruiterId(c, req);
    if (rid && isRecruiterRow(rid)) ids.add(rid);
  }

  return Array.from(ids);
}

/**
 * The residual row: outcomes in the window whose credited recruiter is null or
 * has no row of their own — departed, placeholder, or someone who owns no
 * requisition (a referring employee, a hiring manager). It uses the same
 * predicate as collectRecruiterRowIds, so every outcome lands in exactly one
 * row. Only outcome fields are real —
 * an unattributed outcome has no req load, no execution volume and no aging,
 * and inventing zeros there would be a claim we cannot make.
 */
function buildUnattributedSummary(
  requisitions: Requisition[],
  candidates: Candidate[],
  users: User[],
  filter: MetricFilters,
  config: DashboardConfig
): RecruiterSummary | null {
  const isRecruiterRow = makeRecruiterRowFilter(users, requisitions);
  const reqById = new Map(requisitions.map(r => [r.req_id, r]));

  const residual = candidates.filter(c => {
    const req = reqById.get(c.req_id);
    if (!candidateMatchesFilters(c, req, filter)) return false;
    if (!hasOutcomeInRange(c, filter)) return false;
    const rid = getCandidateRecruiterId(c, req);
    return !rid || !isRecruiterRow(rid);
  });
  if (residual.length === 0) return null;

  // Strip the recruiter filter: the cohort is already the residual set, and
  // calculateOutcomeMetrics would otherwise re-derive credit and drop it all.
  const outcomes = calculateOutcomeMetrics(residual, requisitions, { ...filter, recruiterIds: undefined });
  if (outcomes.hires === 0 && outcomes.offersExtended === 0) return null;

  const emptyConversion = (fromStage: CanonicalStage, toStage: CanonicalStage): StageConversion => ({
    fromStage, toStage, entered: 0, converted: 0, rate: null, enteredRefs: [], convertedRefs: []
  });

  return {
    recruiterId: UNATTRIBUTED_RECRUITER_ID,
    recruiterName: UNATTRIBUTED_RECRUITER_NAME,
    team: null,
    outcomes,
    executionVolume: {
      // Not zero: an unattributed outcome has no recruiter whose outreach we
      // could have counted. The leaderboard renders these columns as "—".
      outreachSent: null,
      screensCompleted: 0,
      submittalsToHM: 0,
      interviewLoopsScheduled: 0,
      followUpVelocityMedian: null,
      screenYield: null
    },
    funnelConversion: {
      screenToHmScreen: emptyConversion(CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN),
      hmScreenToOnsite: emptyConversion(CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE),
      onsiteToOffer: emptyConversion(CanonicalStage.ONSITE, CanonicalStage.OFFER),
      offerToHired: emptyConversion(CanonicalStage.OFFER, CanonicalStage.HIRED)
    },
    aging: {
      openReqCount: 0,
      agingBuckets: [],
      stalledReqs: { count: 0, threshold: config.thresholds.stalledReqDays, reqIds: [] }
    },
    weighted: {
      weightedHires: 0,
      weightedOffers: 0,
      offerMultiplier: config.thresholds.offerMultiplier,
      complexityScores: [],
      hireIds: [],
      offerIds: []
    },
    timeAttribution: {
      recruiterControlledTime: { leadToFirstAction: null, screenToSubmittal: null },
      hmControlledTime: { feedbackLatency: null, decisionLatency: null },
      opsControlledTime: { offerApprovalLatency: null, available: false }
    },
    productivityIndex: 0,
    activeReqLoad: 0
  };
}

/**
 * All recruiter rows for a window, pre-grouped so each summary scans only its
 * own slice instead of the whole dataset (was O(recruiters x candidates)).
 *
 * A recruiter's slice is their own reqs PLUS the reqs their credited
 * candidates sit on, otherwise a hire credited to them on someone else's req
 * has no req to match against and silently disappears.
 */
export function calculateRecruiterSummaries(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  normalizedEvents: NormalizedEvent[],
  users: User[],
  filter: MetricFilters,
  config: DashboardConfig,
  complexityScores: Map<string, number>,
  hmWeights: Map<string, number>,
  eventIndex?: EventIndex,
  /** funnelStagesRecorded over these rows, when the caller already has it. */
  funnelRecordedStages?: ReadonlySet<CanonicalStage>,
  /**
   * screenYieldClockFor over these rows, when the caller already has it. The
   * Worker and the main thread work it out once and keep it, so the detail
   * pane of a recruiter with no row judges screens at the same clock and
   * against the same window as the rows.
   */
  screenClock?: ScreenYieldClock,
  /**
   * The run's interview classification of these rows (the metrics Worker's
   * interview context); omitted, the held rule runs once over them here.
   * Every row reads it: rows hold only their own reqs' events.
   */
  interviews?: HMInterviewSource | null
): RecruiterSummary[] {
  const idx = eventIndex ?? buildEventIndex(events);
  const reqById = new Map(requisitions.map(r => [r.req_id, r]));
  // One dataset-wide question, asked once: does this ATS record outreach at
  // all? If it never does, every recruiter's outreach is unknown, not zero.
  const datasetHasOutreachEvents = datasetRecordsOutreach(events);
  // Same for the funnel: a stage nobody is recorded reaching has no pass rate.
  const recordedStages = funnelRecordedStages ?? funnelStagesRecorded(candidates, events, config.stageMapping);
  // One clock for which bookings were held, which entries calibrate the
  // maturity window and how old each screen is, so all three read the same
  // moment.
  const clock = screenClock ?? screenYieldClockFor(events, candidates, config, undefined, undefined, users);
  const { asOf, heldBookings, screenMaturityHours, lengthMedians } = clock;
  const screensByPerformer = collectScreensByPerformer(clock, requisitions, filter);
  const interviewSource = hmInterviewSourceOf(interviews, events, candidates, asOf, sittingRulesOf(config));
  const rowIds = collectRecruiterRowIds(requisitions, candidates, users, filter);
  const rowIdSet = new Set(rowIds);

  const reqIdsByRow = new Map<string, Set<string>>();
  const addReq = (rid: string, reqId: string) => {
    let bucket = reqIdsByRow.get(rid);
    if (!bucket) { bucket = new Set(); reqIdsByRow.set(rid, bucket); }
    bucket.add(reqId);
  };
  for (const r of requisitions) {
    if (rowIdSet.has(r.recruiter_id)) addReq(r.recruiter_id, r.req_id);
  }

  const candidatesByRow = new Map<string, Candidate[]>();
  const pushCandidate = (rid: string, c: Candidate) => {
    let bucket = candidatesByRow.get(rid);
    if (!bucket) { bucket = []; candidatesByRow.set(rid, bucket); }
    bucket.push(c);
  };
  for (const c of candidates) {
    const req = reqById.get(c.req_id);
    const credited = getCandidateRecruiterId(c, req);
    const owner = req?.recruiter_id;
    if (credited && rowIdSet.has(credited)) {
      pushCandidate(credited, c);
      addReq(credited, c.req_id);
    }
    // Candidates on a recruiter's own reqs feed their time attribution even
    // when the outcome is credited elsewhere.
    if (owner && owner !== credited && rowIdSet.has(owner)) pushCandidate(owner, c);
  }

  const eventsByRow = new Map<string, Event[]>();
  for (const e of events) {
    const owner = reqById.get(e.req_id)?.recruiter_id;
    if (!owner || !rowIdSet.has(owner)) continue;
    let bucket = eventsByRow.get(owner);
    if (!bucket) { bucket = []; eventsByRow.set(owner, bucket); }
    bucket.push(e);
  }

  const normalizedEventsByRow = new Map<string, NormalizedEvent[]>();
  for (const ne of normalizedEvents) {
    const owner = reqById.get(ne.req_id)?.recruiter_id;
    if (!owner || !rowIdSet.has(owner)) continue;
    let bucket = normalizedEventsByRow.get(owner);
    if (!bucket) { bucket = []; normalizedEventsByRow.set(owner, bucket); }
    bucket.push(ne);
  }

  const EMPTY_NORMALIZED: NormalizedEvent[] = [];
  const summaries = rowIds.map(rid => {
    const reqIds = reqIdsByRow.get(rid);
    const rowReqs = reqIds ? requisitions.filter(r => reqIds.has(r.req_id)) : [];
    return calculateRecruiterSummary(
      rid,
      rowReqs,
      candidatesByRow.get(rid) ?? [],
      eventsByRow.get(rid) ?? [],
      normalizedEventsByRow.get(rid) ?? EMPTY_NORMALIZED,
      users,
      filter,
      config,
      complexityScores,
      hmWeights,
      idx,
      datasetHasOutreachEvents,
      undefined,
      screenMaturityHours,
      screensByPerformer.get(rid) ?? EMPTY_UNITS,
      // The row's candidates already hold everyone on the rows' own reqs.
      { recordedStages },
      heldBookings,
      asOf,
      lengthMedians,
      interviewSource
    );
  });

  const unattributed = buildUnattributedSummary(requisitions, candidates, users, filter, config);
  if (unattributed) summaries.push(unattributed);
  return summaries;
}

// ===== OVERVIEW METRICS =====

export function calculateOverviewMetrics(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[],
  normalizedEvents: NormalizedEvent[],
  users: User[],
  filter: MetricFilters,
  config: DashboardConfig,
  complexityScores: Map<string, number>,
  hmWeights: Map<string, number>,
  eventIndex?: EventIndex,
  options?: {
    skipRecruiterSummaries?: boolean;
    /**
     * The run's interview classification of these rows (the metrics Worker's
     * interview context), for the HM decision wait; omitted, the held rule
     * runs over them here at the current clock.
     */
    interviews?: HMInterviewSource | null;
  }
): OverviewMetrics {
  // Build index once for all sub-calls if not provided
  const idx = eventIndex ?? buildEventIndex(events);
  const outcomes = calculateOutcomeMetrics(candidates, requisitions, filter);

  // Lightweight all-time scan for data range detection (no second full calc)
  const filteredReqIdsForRange = new Set(
    requisitions.filter(r => matchesFilters(r, filter)).map(r => r.req_id)
  );
  const relevantForRange = candidates.filter(c => filteredReqIdsForRange.has(c.req_id));
  let earliestHire: Date | null = null;
  let latestHire: Date | null = null;
  let earliestOffer: Date | null = null;
  let latestOffer: Date | null = null;
  let allTimeHires = 0;
  let allTimeOffers = 0;
  for (const c of relevantForRange) {
    if (isEffectiveHire(c) && c.hired_at) {
      allTimeHires++;
      if (!earliestHire || c.hired_at < earliestHire) earliestHire = c.hired_at;
      if (!latestHire || c.hired_at > latestHire) latestHire = c.hired_at;
    }
    if (c.offer_extended_at) {
      allTimeOffers++;
      if (!earliestOffer || c.offer_extended_at < earliestOffer) earliestOffer = c.offer_extended_at;
      if (!latestOffer || c.offer_extended_at > latestOffer) latestOffer = c.offer_extended_at;
    }
  }
  const dataDateRange = { earliestHire, latestHire, earliestOffer, latestOffer, allTimeHires, allTimeOffers };


  // Calculate weighted totals — use Set for O(1) req lookup instead of O(reqs) per candidate
  let totalWeightedHires = 0;
  const filteredReqIds = new Set(
    requisitions.filter(r => matchesFilters(r, filter)).map(r => r.req_id)
  );
  // Same cohort as outcomes.hires: attributed to the candidate's credited
  // recruiter, not the req's current owner, so the weighted and unweighted
  // hire counts on the same card cannot disagree.
  const reqByIdForOverview = new Map(requisitions.map(r => [r.req_id, r]));
  const hiredCandidates = candidates.filter(c =>
    isEffectiveHire(c) &&
    isInDateRange(c.hired_at, filter) &&
    candidateMatchesFilters(c, reqByIdForOverview.get(c.req_id), filter)
  );

  const hireWeights: Record<string, number> = {};
  for (const hire of hiredCandidates) {
    const weight = complexityScores.get(hire.req_id) || 1;
    hireWeights[hire.candidate_id] = weight;
    totalWeightedHires += weight;
  }

  // Median HM decision latency, windowed on the interview and scoped to the
  // filtered reqs. Reading every interview ever recorded made this card
  // disagree with the date range above it. The interviews are the ones held
  // (completed, held or recorded HM screens, onsites and finals, and
  // completions the calendar cannot place; lastHeldInterview, the rule the
  // Recruiter and HM pages read: decisionAfterLastHeld). A last interview
  // recorded by scorecard alone has no time: a candidate with a decision
  // since is listed in hmDecisionUntimed, never measured from an earlier
  // interview instead.
  const heldInWindow = new Map<string, HMHeldInterview[]>();
  const heldInterviews = hmHeldInterviewsOf(hmInterviewSourceOf(options?.interviews, events, candidates, new Date(), sittingRulesOf(config)));
  for (const reqId of filteredReqIds) {
    for (const h of heldInterviews.byReq.get(reqId) ?? []) {
      if (!isInDateRange(h.at, filter)) continue;
      const list = heldInWindow.get(h.candidateId);
      if (list) list.push(h); else heldInWindow.set(h.candidateId, [h]);
    }
  }

  const decisionLatencies: number[] = [];
  const hmDecisionWaits: HMDecisionWait[] = [];
  const hmDecisionUntimed: HMUntimedDecision[] = [];
  for (const [candId, held] of heldInWindow) {
    // The candidate's event list is in load order: the earliest decision
    // after the interview, not whichever one comes first.
    const { last, decision } = decisionAfterLastHeld(held, idx.byCandidateId.get(candId)) as HMDecisionAfter;
    if (!decision) continue;
    if (!last.timed) {
      hmDecisionUntimed.push({ candidateId: candId, reqId: decision.req_id, interviewAt: last.at });
      continue;
    }
    const hours = differenceInHours(decision.event_at, last.at);
    decisionLatencies.push(hours);
    hmDecisionWaits.push({ candidateId: candId, interviewAt: last.at, decisionAt: decision.event_at, hours });
  }

  // Stalled req count. ONE definition, owned by reqHealthService and shared
  // with the Data Health / Diagnose tab: last activity = the latest candidate
  // stage entry or event on the req; >= 14 days is STALLED and >= 30 days is
  // ZOMBIE (a zombie is no longer counted as stalled). This engine used to run
  // its own rule — open by inferred_status, last EVENT only, strictly more
  // than 14 days, no zombie ceiling — and reported 5 stalled reqs on the
  // Overview tab where Diagnose reported 1 stalled and 2 zombie for the very
  // same org. Events come from the shared index, so nothing is re-bucketed.
  const now = new Date();
  const candidatesByReqForHealth = new Map<string, Candidate[]>();
  for (const c of candidates) {
    let bucket = candidatesByReqForHealth.get(c.req_id);
    if (!bucket) { bucket = []; candidatesByReqForHealth.set(c.req_id, bucket); }
    bucket.push(c);
  }
  const overviewHealthSettings = reqHealthSettingsFor(config.thresholds.stalledReqDays);
  let stalledCount = 0;
  const stalledReqIds: string[] = [];
  for (const req of requisitions) {
    if (!matchesFilters(req, filter)) continue;
    const health = assessReqHealth(
      req,
      candidatesByReqForHealth.get(req.req_id) ?? EMPTY_CANDIDATES,
      (idx.byReqId.get(req.req_id) ?? EMPTY_EVENTS) as Event[],
      overviewHealthSettings,
      now
    );
    if (health.status === ReqHealthStatus.STALLED) { stalledCount++; stalledReqIds.push(req.req_id); }
  }

  // Calculate summaries for each recruiter (skippable for external batching;
  // a caller that skips them sets the team funnel beside its own rows).
  const recordedStages = options?.skipRecruiterSummaries ? null : funnelStagesRecorded(candidates, events, config.stageMapping);
  // One clock for the rows and the team's screens held.
  const screenClock = !recordedStages ? null : screenYieldClockFor(events, candidates, config, undefined, undefined, users);
  const recruiterSummaries = !recordedStages || !screenClock ? [] : calculateRecruiterSummaries(
    requisitions,
    candidates,
    events,
    normalizedEvents,
    users,
    filter,
    config,
    complexityScores,
    hmWeights,
    idx,
    recordedStages,
    screenClock,
    options?.interviews
  );
  const teamScreenYield = screenClock ? calculateTeamScreenYield(screenClock, requisitions, filter, idx, config) : undefined;
  const funnelConversion = !recordedStages ? undefined : calculateFunnelConversionMetrics(
    normalizedEvents, requisitions, null, filter,
    { candidates, stageMapping: config.stageMapping, recordedStages }
  );
  // The team's waits, set with the rows and over the team funnel's reqs.
  const teamTimeAttribution = !recordedStages ? undefined : calculateTimeAttribution(
    events, candidates, requisitions, null, filter, config, idx, options?.interviews
  );

  return {
    totalHires: outcomes.hires,
    totalWeightedHires,
    totalOffers: outcomes.offersExtended,
    totalOfferAcceptanceRate: outcomes.offerAcceptanceRate,
    medianTTF: outcomes.timeToFillMedian,
    medianTTFSample: outcomes.timeToFillSample,
    medianTTFExcluded: outcomes.timeToFillExcluded,
    medianTTFStartedAfterApplied: outcomes.timeToFillStartedAfterApplied,
    medianTimeToHire: outcomes.timeToHireMedian,
    medianTimeToHireSample: outcomes.timeToHireSample,
    medianHMDecisionLatency: median(decisionLatencies),
    hmDecisionWaits,
    hmDecisionUntimed,
    outcomeIds: outcomes.ids,
    hireWeights,
    stalledReqCount: stalledCount,
    stalledReqIds,
    recruiterSummaries: recruiterSummaries.filter(isOnRecruiterBoard),
    ...(funnelConversion ? { funnelConversion } : {}),
    ...(teamTimeAttribution ? { teamTimeAttribution } : {}),
    ...(teamScreenYield ? { teamScreenYield } : {}),
    dataDateRange,
  };
}

// ===== SOURCE EFFECTIVENESS =====

export type SourceGrouping = 'category' | 'source';

/** Grouping key for source metrics: the normalized bucket, or the ATS's specific source name. */
function sourceKeyFor(c: Candidate, grouping: SourceGrouping): string {
  if (grouping === 'source') {
    const raw = (c.raw_source ?? (typeof c.source === 'string' ? c.source : '')).trim();
    return raw || 'Unknown';
  }
  return getNormalizedSource(c);
}

/** Minimum candidates before a source's conversion rate is treated as a finding. */
export const MIN_SOURCE_RATE_SAMPLE = 10;

export function calculateSourceEffectiveness(
  candidates: Candidate[],
  requisitions: Requisition[],
  events: NormalizedEvent[],
  filter: MetricFilters,
  grouping: SourceGrouping = 'category'
): SourceEffectivenessMetrics {

  // Filter candidates to matching reqs who ENTERED the pipeline within date range
  // Use the EARLIEST known date to avoid bias toward recently-active candidates
  const reqByIdForSources = new Map(requisitions.map(r => [r.req_id, r]));
  const relevantCandidates = candidates.filter(c => {
    // Credited recruiter first, req owner as fallback (see candidateMatchesFilters)
    if (!candidateMatchesFilters(c, reqByIdForSources.get(c.req_id), filter)) return false;

    // Find the earliest date from stage_timestamps or standard fields
    let earliestDate: Date | null = c.applied_at || c.first_contacted_at;

    // Check stage_timestamps for earlier dates (if available)
    if (c.stage_timestamps) {
      const st = c.stage_timestamps;
      const allDates: Date[] = [];

      if (st.screen_at) allDates.push(st.screen_at);
      if (st.hm_screen_at) allDates.push(st.hm_screen_at);
      if (st.onsite_at) allDates.push(st.onsite_at);
      if (st.final_at) allDates.push(st.final_at);
      if (st.offer_at) allDates.push(st.offer_at);
      if (st.interviews) {
        st.interviews.forEach(i => allDates.push(i.date));
      }

      if (allDates.length > 0) {
        const minDate = new Date(allDates.reduce((earliest, date) => Math.min(earliest, date.getTime()), Infinity));
        if (!earliestDate || minDate < earliestDate) {
          earliestDate = minDate;
        }
      }
    }

    // Fallback to current_stage_entered_at only if we have no earlier date
    if (!earliestDate) {
      earliestDate = c.current_stage_entered_at;
    }

    return earliestDate ? isInDateRange(earliestDate, filter) : false;
  });

  // Group candidates by normalized source category (enrichment-aware), or by
  // the specific ATS source when the caller asks for detail.
  const candidatesBySource = new Map<string, Candidate[]>();
  for (const c of relevantCandidates) {
    const source = sourceKeyFor(c, grouping);
    if (!candidatesBySource.has(source)) {
      candidatesBySource.set(source, []);
    }
    candidatesBySource.get(source)!.push(c);
  }

  // Calculate metrics per source
  const bySource: SourceMetrics[] = [];

  // Define funnel stages in order
  const funnelStages = [
    CanonicalStage.SCREEN,
    CanonicalStage.HM_SCREEN,
    CanonicalStage.ONSITE,
    CanonicalStage.OFFER,
    CanonicalStage.HIRED
  ];

  for (const [source, sourceCandidates] of candidatesBySource) {
    const total = sourceCandidates.length;
    const sourceCandidateIds = new Set(sourceCandidates.map(c => c.candidate_id));

    // Hires: only recruited hires count for source effectiveness.
    // Non-recruited hires (acquisitions, internal transfers) aren't attributable
    // to a recruiting source channel and would distort efficiency metrics.
    const hires = sourceCandidates.filter(c => isRecruitedHire(c));

    // Offers. Accepted is a subset of offered: candidates carrying
    // offer_accepted_at with no offer_extended_at (the ATS only stamped the
    // acceptance) otherwise pushed the accept rate past 100%.
    // The accept rate is decided-only — accepted / (accepted + declined) —
    // the same definition the Command Center and the Offers tab use. An offer
    // still out is not a decision, and counting it as a loss made this table
    // disagree with both of them.
    const offered = sourceCandidates.filter(c => c.offer_extended_at !== null);
    // Accepted is offerOutcomeOf's 'accepted': an acceptance date, or a hire.
    // A hire with no acceptance date is an accepted offer everywhere else in
    // the app (Offers, Command Center), so it is one here; counting it only
    // in `decided` read the rate low.
    // Decided by the candidate. A company-closed offer is neither an
    // acceptance nor a decline, so it stays out of the denominator here as
    // it does on the Command Center and the Offers tab.
    const accepted = offered.filter(c => offerOutcomeOf(c).outcome === 'accepted');
    const decided = accepted.length + offered.filter(c => offerOutcomeOf(c).outcome === 'declined').length;

    // Time to hire
    const timeToHireDays = hires
      .filter(c => c.hired_at && (c.applied_at || c.first_contacted_at))
      .map(c => {
        const startDate = c.applied_at || c.first_contacted_at!;
        return calendarDays(c.hired_at!, startDate);
      });

    // Full funnel per source. "Entered" = reached the stage or any later
    // one; "passed" = reached a later stage. Derived from the furthest stage
    // each candidate reached: the destination stage of any event (ATS pulls
    // record screens, interviews, offers and hires as their own event types
    // and never write a STAGE_CHANGE for them) plus offer / hire fields.
    const stageIndex = new Map<CanonicalStage, number>();
    funnelStages.forEach((st, i) => stageIndex.set(st, i));
    const furthest = new Map<string, number>();
    const bump = (id: string, idx: number | undefined) => {
      if (idx === undefined) return;
      const prev = furthest.get(id);
      if (prev === undefined || idx > prev) furthest.set(id, idx);
    };
    for (const event of events) {
      if (!sourceCandidateIds.has(event.candidate_id)) continue;
      if (event.canonicalToStage) bump(event.candidate_id, stageIndex.get(event.canonicalToStage));
    }
    for (const c of sourceCandidates) {
      if (c.offer_extended_at) bump(c.candidate_id, stageIndex.get(CanonicalStage.OFFER));
      if (isRecruitedHire(c) && c.hired_at) bump(c.candidate_id, stageIndex.get(CanonicalStage.HIRED));
    }
    const reachedAtLeast = new Array<number>(funnelStages.length).fill(0);
    const reachedIds: string[][] = funnelStages.map(() => []);
    for (const [id, idx] of furthest) {
      for (let i = 0; i <= idx; i++) { reachedAtLeast[i]++; reachedIds[i].push(id); }
    }

    const candidateOf = new Map(sourceCandidates.map(c => [c.candidate_id, c]));
    const funnel: StageFunnelData[] = funnelStages.map((stage, i) => {
      const entered = reachedAtLeast[i];
      let passed = i + 1 < funnelStages.length ? reachedAtLeast[i + 1] : entered;
      const enteredIds = reachedIds[i];
      let passedIds = i + 1 < funnelStages.length ? reachedIds[i + 1] : enteredIds;
      const stageName = stage === CanonicalStage.SCREEN ? 'Screen' :
        stage === CanonicalStage.HM_SCREEN ? 'HM Screen' :
          stage === CanonicalStage.ONSITE ? 'Onsite' :
            stage === CanonicalStage.OFFER ? 'Offer' :
              stage === CanonicalStage.HIRED ? 'Hired' : stage;
      let passRate: number | null = stage === CanonicalStage.HIRED ? 1 : entered > 0 ? passed / entered : null;
      let offerSplit: Pick<StageFunnelData, 'decided' | 'declinedIds' | 'pendingIds' | 'closedIds'> | undefined;
      if (stage === CanonicalStage.OFFER) {
        // The Offer step is accepted / decided (accepted + declined), the
        // accept-rate rule (offerOutcomeOf). Offers still out and offers
        // closed with no candidate decision are in neither half; they are
        // kept as ids beside the rate. Only candidates with an offer count.
        const acceptedIds: string[] = [];
        const declinedIds: string[] = [];
        const pendingIds: string[] = [];
        const closedIds: string[] = [];
        for (const id of enteredIds) {
          const c = candidateOf.get(id);
          if (!c || (!c.offer_extended_at && !c.offer_accepted_at && !isEffectiveHire(c))) continue;
          const outcome = offerOutcomeOf(c).outcome;
          if (outcome === 'accepted') acceptedIds.push(id);
          else if (outcome === 'declined') declinedIds.push(id);
          else if (outcome === 'closed') closedIds.push(id);
          else pendingIds.push(id);
        }
        const decided = acceptedIds.length + declinedIds.length;
        passed = acceptedIds.length;
        passedIds = acceptedIds;
        passRate = decided > 0 ? acceptedIds.length / decided : null;
        offerSplit = { decided, declinedIds, pendingIds, closedIds };
      }
      return {
        stage: stageName,
        entered,
        passed,
        passRate,
        enteredIds,
        passedIds,
        ...(offerSplit ?? {}),
      };
    });

    const screenIdx = stageIndex.get(CanonicalStage.SCREEN)!;
    const onsiteIdx = stageIndex.get(CanonicalStage.ONSITE)!;
    const screenPassRate = reachedAtLeast[screenIdx] > 0 ? reachedAtLeast[screenIdx + 1] / reachedAtLeast[screenIdx] : null;
    const onsitePassRate = reachedAtLeast[onsiteIdx] > 0 ? reachedAtLeast[onsiteIdx + 1] / reachedAtLeast[onsiteIdx] : null;

    bySource.push({
      source,
      totalCandidates: total,
      hires: hires.length,
      hireRate: total > 0 ? hires.length / total : null,
      offers: offered.length,
      offerAcceptRate: decided > 0 ? accepted.length / decided : null,
      medianTimeToHire: median(timeToHireDays),
      screenPassRate,
      onsitePassRate,
      funnel,
      candidateIds: sourceCandidates.map(c => c.candidate_id),
      offerIds: offered.map(c => c.candidate_id),
      hireIds: hires.map(c => c.candidate_id),
    });
  }

  // Sort by hire rate descending (sources with hires first)
  bySource.sort((a, b) => {
    if (a.hireRate === null && b.hireRate === null) return 0;
    if (a.hireRate === null) return 1;
    if (b.hireRate === null) return -1;
    return b.hireRate - a.hireRate;
  });

  // Source distribution - calculate first so we can use totalCandidates
  const totalCandidates = relevantCandidates.length;
  const totalHires = bySource.reduce((sum, s) => sum + s.hires, 0);

  // Find best and worst performing sources (benchmark-eligible only).
  // Unknown and Internal are excluded — they're not investable recruiting channels.
  const minVolumeThreshold = totalCandidates < 50 ? 1 : 5;
  const sourcesWithVolume = bySource.filter(s => s.totalCandidates >= minVolumeThreshold);
  const eligibleSources = sourcesWithVolume.filter(s => isBenchmarkEligibleSource(s.source));
  const eligibleWithHireRate = eligibleSources.filter(s => s.hireRate !== null);

  // Best source = most hires by volume among eligible sources
  const sourcesSortedByHires = [...eligibleSources].sort((a, b) => b.hires - a.hires);
  const bestSource = sourcesSortedByHires.length > 0
    ? {
        name: sourcesSortedByHires[0].source,
        hireRate: totalHires > 0 ? sourcesSortedByHires[0].hires / totalHires : 0, // % of total hires
        hires: sourcesSortedByHires[0].hires,
        totalCandidates: sourcesSortedByHires[0].totalCandidates
      }
    : null;

  // Worst source = lowest conversion rate (hire rate) among eligible sources
  // with a meaningful sample. 8 candidates and 0 hires is noise, not a
  // finding; MIN_SOURCE_RATE_SAMPLE matches the mirage rule's floor.
  const sourcesSortedByRate = [...eligibleWithHireRate]
    .filter(s => s.totalCandidates >= MIN_SOURCE_RATE_SAMPLE)
    .sort((a, b) => (a.hireRate || 0) - (b.hireRate || 0));
  const worstSource = sourcesSortedByRate.length > 0
    ? {
        name: sourcesSortedByRate[0].source,
        hireRate: sourcesSortedByRate[0].hireRate!, // actual conversion rate
        hires: sourcesSortedByRate[0].hires,
        totalCandidates: sourcesSortedByRate[0].totalCandidates
      }
    : null;
  const sourceDistribution = bySource.map(s => ({
    source: s.source,
    percentage: totalCandidates > 0 ? (s.totalCandidates / totalCandidates) * 100 : 0
  }));

  return {
    bySource,
    bestSource,
    worstSource,
    totalCandidates,
    totalHires,
    sourceDistribution
  };
}
