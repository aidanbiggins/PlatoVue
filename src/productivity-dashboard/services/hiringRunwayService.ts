/**
 * hiringRunway — will the screening we are doing produce the hires we need?
 *
 * The question a TA leader asks on Monday: "given how much screening the
 * team did, have we done enough?" Answering it takes five measured things
 * and one arithmetic step:
 *
 *   demand   openings still open across open requisitions
 *   supply   screens held per week, the same 3-full-week median the capacity
 *            model runs on. A screen is held when Greenhouse marked it done,
 *            a scorecard was filed against its booking, or (while
 *            scorecard-only interviews count) a scorecard is its only record;
 *            one per loop, as the weekly funnel's "Screens held" counts it
 *            (docs/unbooked-interviews-2026-10-11.md). Pace, lag, yield and
 *            the recruiter rows all read these screens.
 *   yield    screens per hire, from a cohort of screens old enough to have
 *            had their chance: of the screens run in a 180-day window that
 *            ended twice the typical screen→hire lag ago, how many led to a
 *            hire
 *   lag      median days from a candidate's screen to their hire
 *   in flight  candidates already past the screen, weighted by how often a
 *            candidate who reached their stage went on to be hired (from
 *            the same cohort), and counted inside a horizon only when the
 *            cohort's median time from that stage to a hire, less the time
 *            they have already spent there, fits inside it
 *
 *   without a screen  hires that arrived with no screen on record at all
 *            (no booking and no screen scorecard) — internal moves,
 *            referrals, screens never entered in the ATS —
 *            at the rate they arrived over the yield window
 *
 *   expected hires within the horizon
 *     = in-flight expected, due inside the horizon
 *     + screens/week × (horizon − lag) weeks ÷ screens per hire
 *     + hires without a screen per week × horizon
 *
 * Coverage is aggregate: openings summed over open reqs against hires summed
 * over the pipeline. It says nothing about a single opening with nobody
 * past the screen, so those are counted and named beside it.
 *
 * In flight excludes candidates stuck in a stage for ABANDONED_STAGE_DAYS or
 * more — the same rule the ghost-candidate detector applies — because a
 * candidate parked for months is not pipeline, whatever their stage says.
 *
 * Every input is observed. Where one cannot be measured the dependent number
 * is null and the caveat says why — nothing is defaulted to make the
 * projection look complete. Every line carries provenance for the drawer.
 */

import { addWeeks, startOfWeek, subWeeks, subDays } from 'date-fns';
import { calendarDays } from '../../shared/calendarDays';
import {
  Candidate,
  CanonicalStage,
  CandidateDisposition,
  Event,
  Requisition,
  User,
} from '../types/entities';
import type { DashboardConfig } from '../types/config';
import type { EvidenceRef } from '../types/evidence';
import type { ProvenanceStep } from '../types/workloadTypes';
import { normalizeStage } from './stageNormalization';
import { groupStageEntries } from './enrichment/stageEntry';
import { isOpenReq, isEffectiveHire, isPlaceholderRecruiterId, makeActionableRecruiterFilter } from './enrichment/selectors';
import { hiringRequisitions } from './requisitionPurpose';
import { heldScreenLoops, observeScreenLoad, type ScreenSittings } from './screenLoad';
import { screenJudgedFrom } from './metricsEngine';
import { ABANDONED_STAGE_DAYS } from './reqHealthService';
import { heldCountsAt, interviewStatusLabel, type CalendarVisit, type ClassifiedSitting } from './interviewCalendarService';
import { interviewContextOf } from './interviewContext';

/** Days of screens judged for yield. A window, not a threshold: it bounds the sample, it does not classify anything. */
export const RUNWAY_YIELD_WINDOW_DAYS = 180;
/** Full weeks of screens behind the pace figure — the capacity model's window, so the two never disagree. */
export const RUNWAY_PACE_WEEKS = 3;
export const RUNWAY_HORIZON_OPTIONS = [4, 8, 12, 26] as const;
export type RunwayHorizonWeeks = (typeof RUNWAY_HORIZON_OPTIONS)[number];

/** Stages a candidate can be sitting in after a screen and before a hire, in order. */
const POST_SCREEN_STAGES: CanonicalStage[] = [
  CanonicalStage.SCREEN,
  CanonicalStage.HM_SCREEN,
  CanonicalStage.ONSITE,
  CanonicalStage.FINAL,
  CanonicalStage.OFFER,
];
/** The pipeline today is shown from Applied on; Applied has no cohort rate. */
const TODAY_STAGES: CanonicalStage[] = [CanonicalStage.APPLIED, ...POST_SCREEN_STAGES];
const STAGE_RANK: Partial<Record<CanonicalStage, number>> = {
  [CanonicalStage.SCREEN]: 0,
  [CanonicalStage.HM_SCREEN]: 1,
  [CanonicalStage.ONSITE]: 2,
  [CanonicalStage.FINAL]: 3,
  [CanonicalStage.OFFER]: 4,
  [CanonicalStage.HIRED]: 5,
};

export interface RunwayDemand {
  openReqs: number;
  /** Openings still open, summed over open reqs. */
  openings: number;
  /** How many of those openings came from each source. */
  fromOpeningRecords: number;
  fromOpeningsCount: number;
  assumedOnePerReq: number;
  /** Openings on reqs with no actionable recruiter (placeholder or departed). Included in `openings`. */
  unassignedOpenings: number;
  /** The open reqs the openings sit on, and the active candidates on them — the rows behind the demand. */
  openReqIds: string[];
  openReqCandidateIds: string[];
  /** Open reqs with no in-flight candidate at all, and the openings on them. Aggregate coverage cannot speak for these. */
  reqsWithoutPipelineIds: string[];
  openingsWithoutPipeline: number;
}

export interface RunwaySupply {
  available: boolean;
  /** Median screens per full week across the team, all actors. Null when none in the window. */
  screensPerWeek: number | null;
  weeklyCounts: number[];
  windowWeeks: number;
  windowStart: Date;
  windowEnd: Date;
  /** The screens counted in `weeklyCounts` (one per screen held), each with its first sitting's time and how it was held. */
  screens: EvidenceRef[];
  /**
   * The screens counted, by how they were held: Greenhouse marked it done, a
   * scorecard was filed against the booking, or a scorecard is its only
   * record. Absent on measurements cached before unbooked screens counted.
   */
  byStatus?: { completed: number; held: number; recorded: number };
}

export interface RunwayReach {
  stage: CanonicalStage;
  /** Cohort candidates who reached this stage or further after their screen. */
  reached: number;
  /** Of those, how many were hired. */
  hired: number;
  /** hired / reached. Null when nobody reached the stage. */
  hireRate: number | null;
}

export interface RunwayYield {
  cohortStart: Date;
  cohortEnd: Date;
  /** Screens held in the cohort (one per screen, its sittings counted once — a re-screen is another screen). */
  cohortScreens: number;
  /** Distinct candidates screened in the cohort. */
  cohortCandidates: number;
  /** Cohort candidates hired after their screen. */
  cohortHires: number;
  /** cohortScreens / cohortHires. Null when no cohort screen led to a hire. */
  screensPerHire: number | null;
  /** Each cohort candidate with their earliest cohort screen (`cohortCandidates` rows), and the hires among them. */
  cohortScreened: EvidenceRef[];
  cohortHireIds: string[];
  /** How far cohort candidates got, and how often each stage turned into a hire. */
  reach: RunwayReach[];
  /** The simple period ratio, shown beside the cohort figure so a disagreement is visible. */
  flowScreens: number;
  flowHires: number;
  flowScreensPerHire: number | null;
}

export interface RunwayLag {
  /** Median days from a hired candidate's first screen to their hire, over hires in the yield window. */
  medianDays: number | null;
  sample: number;
  /** Hires in the yield window, split by whether a screen was recorded before the hire. */
  hiresInWindow: number;
  hiresWithScreen: number;
  hiresWithoutScreen: number;
  /** The hires behind the two counts. */
  hiresWithScreenIds: string[];
  hiresWithoutScreenIds: string[];
}

export interface RunwayInFlightStage {
  stage: CanonicalStage;
  candidates: number;
  /** The candidates counted at this stage. */
  candidateIds: string[];
  hireRate: number | null;
  expectedHires: number | null;
}

/**
 * The pipeline as it stands today, one row per stage from Applied to Offer:
 * every active candidate on an open req at that stage, how many of them are
 * parked (30+ days in stage) or of unknown age, and the hires the live ones
 * should turn into at the cohort's rate for the stage. Feeds the "Today"
 * view of the Command Center funnel.
 */
export interface RunwayTodayStage {
  stage: CanonicalStage;
  /** Every active candidate at the stage, parked included. */
  active: number;
  /** Counted toward expected hires: active, aged under the parked rule. */
  inFlight: number;
  parked: number;
  unknownAge: number;
  candidateIds: string[];
  parkedCandidateIds: string[];
  /** Null before the screen (no cohort rate) or when no cohort candidate reached the stage. */
  hireRate: number | null;
  expectedHires: number | null;
}

/** One counted in-flight candidate: where they sit, and since when. The projection times them from this. */
export interface RunwayInFlightRef {
  candidateId: string;
  reqId: string;
  stage: CanonicalStage;
  at: Date;
}

export interface RunwayInFlight {
  candidates: number;
  /** The pipeline today, Applied through Offer. */
  today: RunwayTodayStage[];
  /** Every counted in-flight candidate with their stage and stage-entry (or last activity) date. */
  refs: RunwayInFlightRef[];
  /** Cohort median days from first reaching each stage to the hire, over cohort hires. Null when no cohort hire passed through the stage. */
  stageToHireMedianDays: Partial<Record<CanonicalStage, number | null>>;
  stageToHireSamples: Partial<Record<CanonicalStage, number>>;
  /** The in-flight candidates, and the parked ones left out. */
  candidateIds: string[];
  abandonedCandidateIds: string[];
  /** Active candidates past the screen left out because they have sat in their stage ABANDONED_STAGE_DAYS or more. */
  abandonedExcluded: number;
  /** Counted candidates whose stage-entry date the ATS did not supply, so their age could not be judged. */
  unknownAge: number;
  /** Open seats on each req with someone in flight: a req never counts for more hires than it has seats. */
  seatsByReq: Record<string, number>;
  /** Expected hires left out because a req's in-flight candidates added up to more than its open seats, and on how many reqs. */
  aboveSeats: number;
  reqsAboveSeats: number;
  byStage: RunwayInFlightStage[];
  /** Σ candidates × hire rate at their stage. Null when no stage has a measurable rate. */
  expectedHires: number | null;
}

export interface RunwayProjection {
  horizonWeeks: number;
  lagWeeks: number | null;
  /** Weeks inside the horizon in which a new screen can still become a hire: horizon − lag, floored at 0. */
  producingWeeks: number | null;
  hiresFromNewScreens: number | null;
  /** Expected hires from in-flight candidates DUE INSIDE the horizon by the cohort's stage-to-hire times. */
  hiresInFlight: number | null;
  /** Expected hires from in-flight candidates due after the horizon. hiresInFlight + hiresInFlightBeyond = the eventual in-flight expectation. */
  hiresInFlightBeyond: number | null;
  inFlightWithinIds: string[];
  inFlightBeyondIds: string[];
  /** In-flight candidates at a stage the cohort gives no timing for; counted inside every horizon. */
  inFlightUntimed: number;
  /** Hires arriving with no recorded screen, at the rate they did over the yield window, across the horizon. */
  hiresWithoutScreens: number | null;
  noScreenHiresPerWeek: number | null;
  expectedHires: number | null;
  demand: number;
  /** demand − expected, floored at 0. */
  gap: number | null;
  /** expected / demand. Null when demand is 0 or expected is unknown. */
  coverage: number | null;
  /** Screens per week that would close the gap inside the horizon. */
  requiredScreensPerWeek: number | null;
  /** required − current pace, floored at 0. */
  additionalScreensPerWeek: number | null;
  /** Σ recruiter headroom from the capacity model, when supplied. */
  headroomScreensPerWeek: number | null;
  /** additional ≤ headroom. Null when either is unknown. */
  fitsInHeadroom: boolean | null;
  /** lag + (demand − in flight) × screens per hire ÷ pace. Null when any input is unknown or pace is 0. */
  weeksToClearAtPace: number | null;
}

export interface RunwayRecruiterRow {
  recruiterId: string;
  recruiterName: string;
  openings: number;
  screensPerWeek: number | null;
  expectedInFlight: number | null;
  headroomScreens: number | null;
  /** The rows behind the row: active candidates on the recruiter's open reqs, their in-flight candidates, and the screens behind their pace. */
  openReqCandidateIds: string[];
  inFlightCandidateIds: string[];
  screens: EvidenceRef[];
}

export interface HiringRunway {
  asOf: Date;
  demand: RunwayDemand;
  supply: RunwaySupply;
  yield: RunwayYield;
  lag: RunwayLag;
  inFlight: RunwayInFlight;
  projection: RunwayProjection;
  recruiters: RunwayRecruiterRow[];
  steps: ProvenanceStep[];
  caveats: string[];
}

export interface RunwayMeasureInput {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config: DashboardConfig;
  now?: Date;
  /**
   * The run's classified interviews (the metrics Worker's interview context,
   * or a main-thread fallback's interviewSittingsForView): screens are the
   * held SCREEN loops among them. Omitted, `events` are classified here.
   */
  interviews?: ScreenSittings;
}

export interface HiringRunwayInput extends RunwayMeasureInput {
  horizonWeeks: number;
  /** Per-recruiter screen headroom from the capacity model, when it has run. */
  headroom?: ReadonlyMap<string, number | null>;
}

/**
 * Everything that costs something to compute — one pass over the dataset.
 * The metrics worker produces this; the main thread only projects it onto
 * a horizon. Plain data throughout so it survives structured clone and the
 * snapshot cache.
 */
export interface RunwayMeasurements {
  asOf: Date;
  demand: RunwayDemand;
  supply: RunwaySupply;
  lag: RunwayLag;
  yield: RunwayYield;
  inFlight: RunwayInFlight;
  /** 2 × median lag, days; null when lag is unmeasurable. */
  maturityDays: number | null;
  /** Recruiter rows before the capacity model's headroom is applied. */
  recruiters: Array<Omit<RunwayRecruiterRow, 'headroomScreens'>>;
  steps: ProvenanceStep[];
  caveats: string[];
}

/** How a screen loop was held, by its surest sitting: marked done, held against a booking, else recorded by scorecard only. */
function heldKindOf(loop: CalendarVisit<ClassifiedSitting>): 'completed' | 'held' | 'recorded' {
  if (loop.interviews.some(s => s.status === 'completed')) return 'completed';
  return loop.interviews.some(s => s.status === 'held') ? 'held' : 'recorded';
}

/** The evidence reason for a screen loop: the calendar's status label for how it was held. */
function heldReasonOf(loop: CalendarVisit<ClassifiedSitting>, now: Date): string {
  const kind = heldKindOf(loop);
  const sitting = loop.interviews.find(s => s.status === kind) ?? loop.first;
  return interviewStatusLabel(sitting, now);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m];
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Openings still open on a req, and where that number came from. */
export function openOpeningsOf(req: Requisition): { count: number; source: 'records' | 'count' | 'assumed' } {
  const raw = req.raw_data as { openings?: Array<{ status?: string | null }>; open_openings?: number } | null | undefined;
  if (Array.isArray(raw?.openings)) {
    return { count: raw!.openings!.filter(o => o?.status === 'open').length, source: 'records' };
  }
  // An imported file's own count of openings still to fill.
  if (typeof raw?.open_openings === 'number' && Number.isFinite(raw.open_openings)) {
    return { count: raw.open_openings, source: 'count' };
  }
  if (typeof req.openings_count === 'number' && Number.isFinite(req.openings_count)) {
    return { count: req.openings_count, source: 'count' };
  }
  return { count: 1, source: 'assumed' };
}

/** measure, then project onto the horizon. Tests and the main-thread fallback use this. */
export function computeHiringRunway(input: HiringRunwayInput): HiringRunway {
  return projectHiringRunway(measureHiringRunway(input), input.horizonWeeks, input.headroom);
}

/**
 * When a screen happened, for the runway's "before / after the screen"
 * checks (lag, cohort reach, stage to hire): the Recruiter page's and
 * Productivity's rule (screenJudgedFrom), so the three judge one screen
 * alike. A screen recorded by scorecard only is a day, not a time
 * (Greenhouse keeps a named day at a placeholder noon; a card naming none
 * was filed after the interview), so it is anchored at the start of that
 * day: a move to the next stage that morning still comes after it. Counts
 * and weeks keep the loop's own start.
 */
function screenAnchorOf(loop: CalendarVisit<ClassifiedSitting>): Date {
  return screenJudgedFrom(loop.startedAt, loop.first.status === 'recorded');
}

export function measureHiringRunway(input: RunwayMeasureInput): RunwayMeasurements {
  const { requisitions, candidates, events, users, config } = input;
  const now = input.now ?? new Date();
  const steps: ProvenanceStep[] = [];
  const caveats: string[] = [];

  // ── Demand ───────────────────────────────────────────────────────────
  // A review queue is not a hiring role: an offer-approval req holding 400
  // "approved" applications is not 400 candidates at Offer, and it fills no
  // opening. The workspace marks those reqs in requisition purposes, and the
  // Leader View and Open Req Status already leave them out; this panel read
  // them as the whole Offer row.
  const openReqs = hiringRequisitions(requisitions, config).filter(isOpenReq);
  const openReqIds = new Set(openReqs.map(r => r.req_id));
  const actionable = makeActionableRecruiterFilter(users);
  const demand: RunwayDemand = {
    openReqs: openReqs.length, openings: 0, fromOpeningRecords: 0, fromOpeningsCount: 0, assumedOnePerReq: 0, unassignedOpenings: 0,
    openReqIds: openReqs.map(r => r.req_id), openReqCandidateIds: [], reqsWithoutPipelineIds: [], openingsWithoutPipeline: 0,
  };
  const openingsByRecruiter = new Map<string, number>();
  const openingsByReq = new Map<string, number>();
  for (const req of openReqs) {
    const { count, source } = openOpeningsOf(req);
    openingsByReq.set(req.req_id, count);
    demand.openings += count;
    if (source === 'records') demand.fromOpeningRecords += count;
    else if (source === 'count') demand.fromOpeningsCount += count;
    else demand.assumedOnePerReq += count;
    if (!actionable(req.recruiter_id)) demand.unassignedOpenings += count;
    else openingsByRecruiter.set(req.recruiter_id, (openingsByRecruiter.get(req.recruiter_id) ?? 0) + count);
  }
  steps.push({
    label: 'Openings to fill',
    formula: `${demand.fromOpeningRecords} from opening records + ${demand.fromOpeningsCount} from opening counts + ${demand.assumedOnePerReq} assumed one per req`,
    value: demand.openings,
    source: demand.assumedOnePerReq > 0 ? 'inferred' : 'observed',
    sourceDetail: `${demand.openReqs} open reqs; ${demand.unassignedOpenings} openings sit on reqs with no active recruiter`,
  });
  if (demand.assumedOnePerReq > 0) caveats.push(`${demand.assumedOnePerReq} openings are assumed (one per req) because the ATS supplied no opening records for those reqs.`);
  if (demand.unassignedOpenings > 0) caveats.push(`${demand.unassignedOpenings} openings are on reqs with no active recruiter; they count as demand but nobody's pace is producing for them.`);

  // ── Screens: held SCREEN loops, the one held rule ────────────────────
  // A screen is a sitting at stage SCREEN that Greenhouse marked done, that
  // a scorecard was filed against, or that a scorecard is the only record of
  // (while scorecard-only interviews count), one per loop: the weekly
  // funnel's "Screens held", the capacity model's screens, Productivity's.
  // Pace, lag, cohort and the recruiter rows all read these loops.
  const interviews: ScreenSittings = input.interviews ?? (() => {
    const context = interviewContextOf(events, candidates, now, {
      countScorecardOnly: config.countScorecardOnlyInterviews ?? true,
      timezone: config.timezone,
      interviewSteps: config.interviewSteps,
      users,
    });
    return { sittings: context.classification.sittings, lengthMedians: context.lengthMedians };
  })();
  const screenLoops = heldScreenLoops(interviews.sittings, now);

  // ── Supply: screens per week, team-wide ──────────────────────────────
  const windowEnd = startOfWeek(now);
  const windowStart = subWeeks(windowEnd, RUNWAY_PACE_WEEKS);
  const weekIndex = new Map<number, number>();
  for (let i = 0; i < RUNWAY_PACE_WEEKS; i++) weekIndex.set(addWeeks(windowStart, i).getTime(), i);
  const weeklyCounts = new Array<number>(RUNWAY_PACE_WEEKS).fill(0);
  const paceScreens: EvidenceRef[] = [];
  const byStatus = { completed: 0, held: 0, recorded: 0 };
  let screensInWindow = 0;
  for (const loop of screenLoops) {
    const at = loop.startedAt.getTime();
    if (at < windowStart.getTime() || at >= windowEnd.getTime()) continue;
    const week = weekIndex.get(startOfWeek(loop.startedAt).getTime());
    if (week === undefined) continue;
    screensInWindow++;
    weeklyCounts[week]++;
    const kind = heldKindOf(loop);
    byStatus[kind]++;
    paceScreens.push({ candidateId: loop.first.candidateId, at: loop.startedAt, eventId: loop.first.event.event_id, reason: heldReasonOf(loop, now) });
  }
  const supply: RunwaySupply = {
    available: screensInWindow > 0,
    screensPerWeek: screensInWindow > 0 ? median(weeklyCounts) : null,
    weeklyCounts,
    windowWeeks: RUNWAY_PACE_WEEKS,
    windowStart,
    windowEnd,
    screens: paceScreens,
    byStatus,
  };
  steps.push({
    label: 'Screens per week',
    formula: `median of [${weeklyCounts.join(', ')}] over ${RUNWAY_PACE_WEEKS} full weeks`,
    value: supply.screensPerWeek ?? 0,
    source: 'observed',
    sourceDetail: supply.available
      ? `Screens held, every recruiter, from the ATS: ${byStatus.completed} marked done in Greenhouse, ${byStatus.held} held against a booking, ${byStatus.recorded} recorded by scorecard only`
      : 'No held screen interviews recorded in the window',
  });
  if (!supply.available) caveats.push(`No held screen interviews are recorded in the last ${RUNWAY_PACE_WEEKS} full weeks, so there is no pace to project from.`);

  // ── Lag: first screen → hire, over hires in the yield window ─────────
  // Timing reads each screen's anchor (screenAnchorOf): a screen recorded by
  // scorecard names a day, not a time, so "before / after the screen" is
  // asked from the start of that day.
  const firstScreenAt = new Map<string, Date>();
  for (const loop of screenLoops) {
    const id = loop.first.candidateId;
    const at = screenAnchorOf(loop);
    const prev = firstScreenAt.get(id);
    if (!prev || at < prev) firstScreenAt.set(id, at);
  }
  // Only screened candidates are ever looked up by id; indexing all 200k
  // on a large tenant was a needless heap spike inside the worker.
  const candidateById = new Map<string, Candidate>();
  for (const c of candidates) if (firstScreenAt.has(c.candidate_id)) candidateById.set(c.candidate_id, c);
  const yieldWindowStart = subDays(now, RUNWAY_YIELD_WINDOW_DAYS);
  const lagDays: number[] = [];
  let hiresInWindow = 0;
  let hiresWithoutScreen = 0;
  const hiresWithScreenIds: string[] = [];
  const hiresWithoutScreenIds: string[] = [];
  for (const c of candidates) {
    if (!isEffectiveHire(c) || !c.hired_at) continue;
    if (c.hired_at < yieldWindowStart || c.hired_at > now) continue;
    hiresInWindow++;
    const screen = firstScreenAt.get(c.candidate_id);
    if (screen && screen <= c.hired_at) { lagDays.push(calendarDays(c.hired_at, screen)); hiresWithScreenIds.push(c.candidate_id); }
    else { hiresWithoutScreen++; hiresWithoutScreenIds.push(c.candidate_id); }
  }
  const flowHires = lagDays.length;
  const lag: RunwayLag = { medianDays: median(lagDays), sample: lagDays.length, hiresInWindow, hiresWithScreen: flowHires, hiresWithoutScreen, hiresWithScreenIds, hiresWithoutScreenIds };
  steps.push({
    label: 'Screen to hire',
    formula: `median days from first screen to hire, ${lag.sample} hires in the last ${RUNWAY_YIELD_WINDOW_DAYS} days`,
    value: lag.medianDays ?? 0,
    source: 'observed',
    sourceDetail: lag.medianDays === null ? 'No hire in the window has a screen on record' : 'Hires with a screen held before the hire date',
  });
  if (lag.medianDays === null) caveats.push(`No hire in the last ${RUNWAY_YIELD_WINDOW_DAYS} days has a screen on record before it, so screen-to-hire lag and screens per hire cannot be measured.`);
  if (hiresInWindow > 0 && hiresWithoutScreen > 0) {
    caveats.push(`${hiresWithoutScreen} of ${hiresInWindow} hires in the last ${RUNWAY_YIELD_WINDOW_DAYS} days (${Math.round((hiresWithoutScreen / hiresInWindow) * 100)}%) had no screen on record (no booking and no screen scorecard) — internal moves, referrals, or screens never entered in the ATS. They are projected at the rate they arrived, not from screening.`);
  }

  // ── Yield: a cohort of screens old enough to have had their chance ───
  // The cohort ends twice the median lag ago — the same "judge after 2×
  // the org's own median" rule screen yield uses — so a screen is not
  // scored a miss merely for being recent.
  const maturityDays = lag.medianDays === null ? null : lag.medianDays * 2;
  const cohortEnd = maturityDays === null ? now : subDays(now, maturityDays);
  const cohortStart = subDays(cohortEnd, RUNWAY_YIELD_WINDOW_DAYS);
  let cohortScreens = 0;
  let flowScreens = 0;
  const cohortScreenAt = new Map<string, Date>(); // candidate → earliest cohort screen
  for (const loop of screenLoops) {
    const at = loop.startedAt;
    // A card naming today counts from midnight (heldCountsAt), as the loops were admitted.
    const countedAt = heldCountsAt(loop.first, now.getTime());
    if (countedAt >= yieldWindowStart.getTime() && countedAt <= now.getTime()) flowScreens++;
    if (at < cohortStart || at >= cohortEnd) continue;
    cohortScreens++;
    const id = loop.first.candidateId;
    const anchor = screenAnchorOf(loop);
    const prev = cohortScreenAt.get(id);
    if (!prev || anchor < prev) cohortScreenAt.set(id, anchor);
  }
  // Furthest stage each cohort candidate reached after their screen. Only
  // the cohort's own events are grouped: grouping every candidate's stage
  // entries allocated an array per candidate — 200k of them on a large
  // tenant — and that burst was enough to kill the tab on a phone.
  const cohortEvents: Event[] = [];
  for (const e of events) if (cohortScreenAt.has(e.candidate_id)) cohortEvents.push(e);
  const entriesByCandidate = groupStageEntries(cohortEvents, config.stageMapping);
  const maxRank = new Map<string, number>();
  let cohortHires = 0;
  const cohortHireIds: string[] = [];
  for (const [candId, screenAt] of cohortScreenAt) {
    const cand = candidateById.get(candId);
    const hired = !!cand && isEffectiveHire(cand) && (!cand.hired_at || cand.hired_at >= screenAt);
    let rank = STAGE_RANK[CanonicalStage.SCREEN]!;
    for (const entry of entriesByCandidate.get(candId) ?? []) {
      if (entry.at < screenAt) continue;
      const r = STAGE_RANK[entry.stage];
      if (r !== undefined && r > rank) rank = r;
    }
    if (hired) { rank = STAGE_RANK[CanonicalStage.HIRED]!; cohortHires++; cohortHireIds.push(candId); }
    maxRank.set(candId, rank);
  }
  // How long a cohort hire took from first reaching each stage to the hire:
  // the timing the projection needs to say whether an in-flight candidate is
  // due inside a horizon, rather than counting every one of them in full.
  const stageToHireLists = new Map<CanonicalStage, number[]>();
  for (const candId of cohortHireIds) {
    const hiredAt = candidateById.get(candId)?.hired_at;
    const screenAt = cohortScreenAt.get(candId);
    if (!hiredAt || !screenAt) continue;
    const firstAt = new Map<CanonicalStage, Date>([[CanonicalStage.SCREEN, screenAt]]);
    for (const entry of entriesByCandidate.get(candId) ?? []) {
      if (entry.at < screenAt || STAGE_RANK[entry.stage] === undefined || entry.stage === CanonicalStage.HIRED) continue;
      const prev = firstAt.get(entry.stage);
      if (!prev || entry.at < prev) firstAt.set(entry.stage, entry.at);
    }
    for (const [stage, at] of firstAt) {
      const days = calendarDays(hiredAt, at);
      if (days < 0) continue;
      const list = stageToHireLists.get(stage) ?? [];
      list.push(days);
      stageToHireLists.set(stage, list);
    }
  }
  const stageToHireMedianDays: Partial<Record<CanonicalStage, number | null>> = {};
  const stageToHireSamples: Partial<Record<CanonicalStage, number>> = {};
  for (const stage of POST_SCREEN_STAGES) {
    const list = stageToHireLists.get(stage) ?? [];
    stageToHireMedianDays[stage] = median(list);
    stageToHireSamples[stage] = list.length;
  }
  const reach: RunwayReach[] = POST_SCREEN_STAGES.map(stage => {
    const threshold = STAGE_RANK[stage]!;
    let reached = 0;
    let hired = 0;
    for (const rank of maxRank.values()) {
      if (rank < threshold) continue;
      reached++;
      if (rank === STAGE_RANK[CanonicalStage.HIRED]) hired++;
    }
    return { stage, reached, hired, hireRate: reached > 0 ? hired / reached : null };
  });
  // Cohort hires are only meaningful once the lag is known; without it the
  // cohort would include screens that have not had their chance yet.
  const screensPerHire = maturityDays !== null && cohortHires > 0 ? cohortScreens / cohortHires : null;
  const yieldResult: RunwayYield = {
    cohortStart, cohortEnd, cohortScreens, cohortCandidates: cohortScreenAt.size, cohortHires, screensPerHire, reach,
    cohortScreened: [...cohortScreenAt].map(([candidateId, at]) => ({ candidateId, at })),
    cohortHireIds,
    // Period ratio over hires that HAD a screen, so it is apples to apples with the cohort.
    flowScreens, flowHires, flowScreensPerHire: flowHires > 0 ? flowScreens / flowHires : null,
  };
  steps.push({
    label: 'Screens per hire',
    formula: `${cohortScreens} screens ÷ ${cohortHires} hires from those screens`,
    value: screensPerHire === null ? 0 : r1(screensPerHire),
    source: 'observed',
    sourceDetail: maturityDays === null
      ? 'Not measurable without a screen-to-hire lag'
      : `Screens held between ${cohortStart.toDateString()} and ${cohortEnd.toDateString()} — each at least ${Math.round(maturityDays)} days old, twice the median lag`,
  });
  if (maturityDays !== null && cohortHires === 0) caveats.push('No screen in the judged cohort led to a hire, so screens per hire is not measurable.');
  if (yieldResult.flowScreensPerHire !== null && screensPerHire !== null && Math.abs(yieldResult.flowScreensPerHire - screensPerHire) / screensPerHire > 0.25) {
    caveats.push(`The simple period ratio (${r1(yieldResult.flowScreensPerHire)} screens per hire over the last ${RUNWAY_YIELD_WINDOW_DAYS} days) disagrees with the cohort figure by more than a quarter; screening volume has been changing.`);
  }

  // ── In flight: candidates already past the screen, on open reqs ──────
  const stageCounts = new Map<CanonicalStage, number>();
  const stageIds = new Map<CanonicalStage, string[]>();
  // Every active candidate at each stage today, before the parked rule runs.
  const todayIds = new Map<CanonicalStage, string[]>();
  const todayParkedIds = new Map<CanonicalStage, string[]>();
  const todayUnknown = new Map<CanonicalStage, number>();
  const push = (map: Map<CanonicalStage, string[]>, stage: CanonicalStage, id: string) => { const list = map.get(stage) ?? []; list.push(id); map.set(stage, list); };
  const stageCountsByRecruiter = new Map<string, Map<CanonicalStage, number>>();
  const inFlightIdsByRecruiter = new Map<string, string[]>();
  const inFlightRefsByRecruiter = new Map<string, RunwayInFlightRef[]>();
  const openReqCandidateIdsByRecruiter = new Map<string, string[]>();
  const abandonedCandidateIds: string[] = [];
  const inFlightRefs: RunwayInFlightRef[] = [];
  let inFlightCandidates = 0;
  let abandonedExcluded = 0;
  let unknownAge = 0;
  const reqById = new Map(requisitions.map(r => [r.req_id, r]));
  // When a candidate's stage-entry date is unknown (Greenhouse approval
  // stages rarely leave a verified stage visit), their last recorded
  // activity stands in for it. Counting them as fresh put hundreds of
  // offer-stage candidates parked for months into "in flight" and inflated
  // the expected hires.
  const lastActivityAt = new Map<string, Date>();
  for (const e of events) {
    const prev = lastActivityAt.get(e.candidate_id);
    if (!prev || e.event_at > prev) lastActivityAt.set(e.candidate_id, e.event_at);
  }
  for (const c of candidates) {
    if (!openReqIds.has(c.req_id)) continue;
    if (c.disposition && c.disposition !== CandidateDisposition.Active) continue;
    const rid = reqById.get(c.req_id)?.recruiter_id;
    const ownedByActionable = !!rid && actionable(rid);
    // The active pipeline the openings are being filled from.
    demand.openReqCandidateIds.push(c.candidate_id);
    if (ownedByActionable) {
      const ids = openReqCandidateIdsByRecruiter.get(rid!) ?? [];
      ids.push(c.candidate_id);
      openReqCandidateIdsByRecruiter.set(rid!, ids);
    }
    if (isEffectiveHire(c)) continue;
    const stage = normalizeStage(c.current_stage, config.stageMapping);
    if (!stage || stage === CanonicalStage.HIRED) continue;
    const todayStage = TODAY_STAGES.includes(stage);
    // Parked is not in flight: the ghost detector's own abandoned rule. With
    // no stage-entry date, the last activity is the age; with neither, the
    // candidate cannot be judged and is left out rather than counted as fresh.
    const age = c.current_stage_entered_at ?? lastActivityAt.get(c.candidate_id) ?? null;
    const parked = !!age && calendarDays(now, age) >= ABANDONED_STAGE_DAYS;
    if (todayStage) {
      if (parked) push(todayParkedIds, stage, c.candidate_id);
      else if (!age) todayUnknown.set(stage, (todayUnknown.get(stage) ?? 0) + 1);
      else push(todayIds, stage, c.candidate_id);
    }
    if (STAGE_RANK[stage] === undefined) continue;
    if (!age) { unknownAge++; continue; }
    if (parked) { abandonedExcluded++; abandonedCandidateIds.push(c.candidate_id); continue; }
    inFlightCandidates++;
    inFlightRefs.push({ candidateId: c.candidate_id, reqId: c.req_id, stage, at: age });
    stageCounts.set(stage, (stageCounts.get(stage) ?? 0) + 1);
    const ids = stageIds.get(stage) ?? [];
    ids.push(c.candidate_id);
    stageIds.set(stage, ids);
    if (ownedByActionable) {
      const m = stageCountsByRecruiter.get(rid!) ?? new Map<CanonicalStage, number>();
      m.set(stage, (m.get(stage) ?? 0) + 1);
      stageCountsByRecruiter.set(rid!, m);
      const list = inFlightIdsByRecruiter.get(rid!) ?? [];
      list.push(c.candidate_id);
      inFlightIdsByRecruiter.set(rid!, list);
      const refs = inFlightRefsByRecruiter.get(rid!) ?? [];
      refs.push(inFlightRefs[inFlightRefs.length - 1]);
      inFlightRefsByRecruiter.set(rid!, refs);
    }
  }
  const rateByStage = new Map(reach.map(r => [r.stage, r.hireRate]));

  // A req never counts for more hires than it has open seats: a bulk move of
  // hundreds of people into Screen on one 3-opening req read as dozens of hires.
  const seatsByReq: Record<string, number> = {};
  for (const ref of inFlightRefs) seatsByReq[ref.reqId] = openingsByReq.get(ref.reqId) ?? 0;
  const cappedFrom = (refs: RunwayInFlightRef[]): { expected: number | null; above: number; reqs: number } => {
    const byReq = new Map<string, number>();
    let any = refs.length === 0;
    for (const ref of refs) {
      const rate = rateByStage.get(ref.stage) ?? null;
      if (rate === null) continue;
      any = true;
      byReq.set(ref.reqId, (byReq.get(ref.reqId) ?? 0) + rate);
    }
    let expected = 0; let above = 0; let reqs = 0;
    for (const [reqId, sum] of byReq) {
      const seats = seatsByReq[reqId] ?? 0;
      expected += Math.min(sum, seats);
      if (sum > seats) { above += sum - seats; reqs++; }
    }
    return { expected: any ? expected : null, above, reqs };
  };
  const capped = cappedFrom(inFlightRefs);
  const today: RunwayTodayStage[] = TODAY_STAGES.map(stage => {
    const ids = todayIds.get(stage) ?? [];
    const parkedIds = todayParkedIds.get(stage) ?? [];
    const unknown = todayUnknown.get(stage) ?? 0;
    const rate = STAGE_RANK[stage] === undefined ? null : (rateByStage.get(stage) ?? null);
    return {
      stage, active: ids.length + parkedIds.length + unknown, inFlight: ids.length, parked: parkedIds.length, unknownAge: unknown,
      candidateIds: ids, parkedCandidateIds: parkedIds, hireRate: rate, expectedHires: rate === null ? null : ids.length * rate,
    };
  });
  // Openings nobody past the screen is working towards. Aggregate coverage
  // can read 120% while these sit at zero.
  const reqsWithInFlight = new Set(inFlightRefs.map(r => r.reqId));
  for (const req of openReqs) {
    if (reqsWithInFlight.has(req.req_id)) continue;
    demand.reqsWithoutPipelineIds.push(req.req_id);
    demand.openingsWithoutPipeline += openingsByReq.get(req.req_id) ?? 0;
  }
  if (demand.openingsWithoutPipeline > 0) caveats.push(`${demand.openingsWithoutPipeline} openings on ${demand.reqsWithoutPipelineIds.length} open reqs have nobody past the screen. Aggregate coverage says nothing about them.`);
  const inFlight: RunwayInFlight = {
    candidates: inFlightCandidates,
    today,
    refs: inFlightRefs,
    stageToHireMedianDays,
    stageToHireSamples,
    candidateIds: POST_SCREEN_STAGES.flatMap(stage => stageIds.get(stage) ?? []),
    abandonedCandidateIds,
    abandonedExcluded,
    unknownAge,
    byStage: POST_SCREEN_STAGES.map(stage => {
      const n = stageCounts.get(stage) ?? 0;
      const rate = rateByStage.get(stage) ?? null;
      return { stage, candidates: n, candidateIds: stageIds.get(stage) ?? [], hireRate: rate, expectedHires: rate === null ? null : n * rate };
    }),
    expectedHires: maturityDays === null ? null : capped.expected,
    seatsByReq,
    aboveSeats: capped.above,
    reqsAboveSeats: capped.reqs,
  };
  steps.push({
    label: 'Hires already in flight',
    formula: inFlight.byStage.filter(s => s.candidates > 0).map(s => `${s.candidates} at ${s.stage} × ${s.hireRate === null ? '?' : Math.round(s.hireRate * 100) + '%'}`).join(' + ') || 'no candidates past screen',
    value: inFlight.expectedHires === null ? 0 : r1(inFlight.expectedHires),
    source: 'observed',
    sourceDetail: `Active candidates on open reqs, weighted by how often a cohort candidate who reached that stage was hired, and never more than a req's open seats; ${abandonedExcluded} left out for sitting ${ABANDONED_STAGE_DAYS}+ days in their stage`,
  });
  if (capped.above > 0) caveats.push(`${r1(capped.above)} expected hires left out on ${capped.reqs} ${capped.reqs === 1 ? 'req' : 'reqs'} whose in-flight candidates add up to more hires than the req has open seats.`);
  if (abandonedExcluded > 0) caveats.push(`${abandonedExcluded} active candidates past the screen have sat ${ABANDONED_STAGE_DAYS}+ days in their stage (by stage-entry date, or last activity where the entry date is unknown) and are not counted as in flight. The cohort rates were measured over everyone who reached each stage, stalled or not, so the in-flight figure leans conservative.`);
  if (unknownAge > 0) caveats.push(`${unknownAge} active candidates past the screen carry neither a stage-entry date nor any recorded activity, so their age could not be judged; they are not counted.`);
  const unratedStages = inFlight.byStage.filter(s => s.candidates > 0 && s.hireRate === null);
  if (unratedStages.length > 0) caveats.push(`${unratedStages.reduce((n, s) => n + s.candidates, 0)} in-flight candidates sit at stages no cohort candidate reached (${unratedStages.map(s => s.stage).join(', ')}); they are not counted.`);

  // ── Per recruiter ────────────────────────────────────────────────────
  const observations = observeScreenLoad(interviews, RUNWAY_PACE_WEEKS, now);
  const userById = new Map(users.map(u => [u.user_id, u]));
  const recruiterIds = new Set<string>([...openingsByRecruiter.keys(), ...stageCountsByRecruiter.keys()]);
  for (const id of observations.byRecruiter.keys()) if (actionable(id)) recruiterIds.add(id);
  const recruiters: RunwayMeasurements['recruiters'] = [...recruiterIds]
    .filter(id => !isPlaceholderRecruiterId(id))
    .map(id => ({
      recruiterId: id,
      recruiterName: userById.get(id)?.name ?? id,
      openings: openingsByRecruiter.get(id) ?? 0,
      screensPerWeek: observations.available ? (observations.byRecruiter.get(id)?.screensPerWeek ?? 0) : null,
      expectedInFlight: maturityDays === null ? null : cappedFrom(inFlightRefsByRecruiter.get(id) ?? []).expected,
      openReqCandidateIds: openReqCandidateIdsByRecruiter.get(id) ?? [],
      inFlightCandidateIds: inFlightIdsByRecruiter.get(id) ?? [],
      screens: observations.available ? (observations.byRecruiter.get(id)?.screens ?? []) : [],
    }))
    .sort((a, b) => b.openings - a.openings || (b.screensPerWeek ?? 0) - (a.screensPerWeek ?? 0));

  return { asOf: now, demand, supply, lag, yield: yieldResult, inFlight, maturityDays, recruiters, steps, caveats };
}

/**
 * The arithmetic: what the measured pace, yield, lag and in-flight pipeline
 * produce inside a horizon, against the openings. Cheap enough to run on
 * every horizon change.
 */
export function projectHiringRunway(
  m: RunwayMeasurements,
  horizonWeeksRaw: number,
  headroom?: ReadonlyMap<string, number | null>
): HiringRunway {
  const horizonWeeks = Math.max(1, horizonWeeksRaw);
  const { demand, supply, lag, inFlight } = m;
  const yieldResult = m.yield;
  const screensPerHire = yieldResult.screensPerHire;
  const hiresWithoutScreen = lag.hiresWithoutScreen;
  const steps = [...m.steps];
  const caveats = [...m.caveats];

  const lagWeeks = lag.medianDays === null ? null : lag.medianDays / 7;
  const producingWeeks = lagWeeks === null ? null : Math.max(0, horizonWeeks - lagWeeks);
  const pace = supply.screensPerWeek;
  const hiresFromNewScreens = producingWeeks !== null && pace !== null && screensPerHire !== null
    ? (pace * producingWeeks) / screensPerHire
    : null;
  // In flight, timed: a candidate is due inside the horizon when the cohort's
  // median stage-to-hire time for their stage, less the time already spent
  // there, fits. Counting every in-flight candidate in full read 120%
  // coverage of a 4-week horizon from candidates 90 days from a hire.
  const horizonDays = horizonWeeks * 7;
  const rateByStage = new Map(yieldResult.reach.map(r => [r.stage, r.hireRate]));
  let inFlightWithin = 0;
  let inFlightBeyond = 0;
  let inFlightUntimed = 0;
  const inFlightWithinIds: string[] = [];
  const inFlightBeyondIds: string[] = [];
  // Each req's in-flight total, so its share can be scaled to its open seats.
  const reqTotals = new Map<string, number>();
  for (const ref of inFlight.refs) { const r = rateByStage.get(ref.stage); if (r != null) reqTotals.set(ref.reqId, (reqTotals.get(ref.reqId) ?? 0) + r); }
  const seatScale = (reqId: string) => {
    const total = reqTotals.get(reqId) ?? 0;
    const seats = inFlight.seatsByReq?.[reqId];
    return seats === undefined || total <= seats ? 1 : total > 0 ? seats / total : 0;
  };
  for (const ref of inFlight.refs) {
    const raw = rateByStage.get(ref.stage) ?? null;
    if (raw === null) continue; // unrated stages were never counted
    const rate = raw * seatScale(ref.reqId);
    const medianDays = inFlight.stageToHireMedianDays[ref.stage] ?? null;
    if (medianDays === null) {
      inFlightUntimed++;
      inFlightWithin += rate;
      inFlightWithinIds.push(ref.candidateId);
      continue;
    }
    const remaining = Math.max(0, medianDays - calendarDays(m.asOf, ref.at));
    if (remaining <= horizonDays) { inFlightWithin += rate; inFlightWithinIds.push(ref.candidateId); }
    else { inFlightBeyond += rate; inFlightBeyondIds.push(ref.candidateId); }
  }
  const hiresInFlight = inFlight.expectedHires === null ? null : inFlightWithin;
  const hiresInFlightBeyond = inFlight.expectedHires === null ? null : inFlightBeyond;
  // Hires with no screen on record keep arriving at their own rate;
  // they fill openings too, and pretending otherwise would overstate the gap.
  const noScreenHiresPerWeek = hiresWithoutScreen / (RUNWAY_YIELD_WINDOW_DAYS / 7);
  const hiresWithoutScreens = noScreenHiresPerWeek * horizonWeeks;
  // The screen-driven path must be measurable for a projection to exist at all.
  const expectedHires = hiresFromNewScreens !== null && hiresInFlight !== null
    ? hiresFromNewScreens + hiresInFlight + hiresWithoutScreens
    : null;
  const gap = expectedHires === null ? null : Math.max(0, demand.openings - expectedHires);
  const coverage = expectedHires === null || demand.openings === 0 ? null : expectedHires / demand.openings;
  const stillNeeded = Math.max(0, demand.openings - (hiresInFlight ?? 0) - hiresWithoutScreens);
  const requiredScreensPerWeek = producingWeeks !== null && producingWeeks > 0 && screensPerHire !== null
    ? (stillNeeded * screensPerHire) / producingWeeks
    : null;
  const additionalScreensPerWeek = requiredScreensPerWeek === null || pace === null
    ? null
    : Math.max(0, requiredScreensPerWeek - pace);
  let headroomScreensPerWeek: number | null = null;
  if (headroom) {
    let sum = 0;
    let any = false;
    for (const v of headroom.values()) {
      if (v === null) continue;
      any = true;
      sum += v;
    }
    headroomScreensPerWeek = any ? sum : null;
  }
  const fitsInHeadroom = additionalScreensPerWeek === null || headroomScreensPerWeek === null
    ? null
    : additionalScreensPerWeek <= headroomScreensPerWeek;
  // Weeks until in-flight (every candidate, however long they take) +
  // no-screen flow + screen flow (which only starts producing after one
  // lag) reach the openings. A pace figure, not a horizon figure.
  let weeksToClearAtPace: number | null = null;
  if (lagWeeks !== null && screensPerHire !== null && pace !== null && inFlight.expectedHires !== null) {
    const screenHiresPerWeek = pace / screensPerHire;
    const remaining = Math.max(0, demand.openings - inFlight.expectedHires);
    if (remaining === 0) weeksToClearAtPace = 0;
    else if (noScreenHiresPerWeek * lagWeeks >= remaining) weeksToClearAtPace = remaining / noScreenHiresPerWeek;
    else if (screenHiresPerWeek + noScreenHiresPerWeek > 0) weeksToClearAtPace = lagWeeks + (remaining - noScreenHiresPerWeek * lagWeeks) / (screenHiresPerWeek + noScreenHiresPerWeek);
  }

  const projection: RunwayProjection = {
    horizonWeeks, lagWeeks, producingWeeks, hiresFromNewScreens, hiresInFlight, hiresInFlightBeyond, inFlightWithinIds, inFlightBeyondIds, inFlightUntimed, hiresWithoutScreens, noScreenHiresPerWeek, expectedHires,
    demand: demand.openings, gap, coverage, requiredScreensPerWeek, additionalScreensPerWeek,
    headroomScreensPerWeek, fitsInHeadroom, weeksToClearAtPace,
  };
  steps.push({
    label: `Hires from new screens within ${horizonWeeks} weeks`,
    formula: pace === null || producingWeeks === null || screensPerHire === null
      ? 'not measurable'
      : `${pace} screens/wk × ${r1(producingWeeks)} producing weeks (${horizonWeeks} − ${r1(lagWeeks!)} lag) ÷ ${r1(screensPerHire)} screens per hire`,
    value: hiresFromNewScreens === null ? 0 : r1(hiresFromNewScreens),
    source: 'observed',
    sourceDetail: 'A screen run this week becomes a hire about one lag later; screens run inside the last lag of the horizon land after it',
  });
  steps.push({
    label: `In flight, due inside ${horizonWeeks} weeks`,
    formula: hiresInFlight === null
      ? 'not measurable'
      : `${r1(hiresInFlight)} of ${r1(inFlight.expectedHires ?? 0)} expected from candidates past the screen; ${inFlightBeyondIds.length} candidates due later by the cohort's stage-to-hire times${inFlightUntimed > 0 ? `; ${inFlightUntimed} at stages with no timing, counted in full` : ''}`,
    value: hiresInFlight === null ? 0 : r1(hiresInFlight),
    source: 'observed',
    sourceDetail: 'Median days from first reaching a stage to the hire, over cohort hires, less the days already spent in the stage',
  });
  steps.push({
    label: 'Hires with no screen on record',
    formula: `${hiresWithoutScreen} in ${RUNWAY_YIELD_WINDOW_DAYS} days ÷ ${r1(RUNWAY_YIELD_WINDOW_DAYS / 7)} weeks × ${horizonWeeks} weeks`,
    value: r1(hiresWithoutScreens),
    source: 'observed',
    sourceDetail: 'Internal moves, referrals, and screens with neither a booking nor a scorecard, arriving at the rate they did',
  });
  steps.push({
    label: 'Expected hires within horizon',
    formula: `${hiresInFlight === null ? '?' : r1(hiresInFlight)} in flight + ${hiresFromNewScreens === null ? '?' : r1(hiresFromNewScreens)} from new screens + ${r1(hiresWithoutScreens)} without a screen`,
    value: expectedHires === null ? 0 : r1(expectedHires),
    source: 'observed',
    sourceDetail: `Against ${demand.openings} openings${coverage === null ? '' : ` — ${Math.round(coverage * 100)}% covered`}`,
  });
  steps.push({
    label: 'Screens per week to close the gap',
    formula: requiredScreensPerWeek === null
      ? 'not measurable'
      : `(${demand.openings} openings − ${hiresInFlight === null ? 0 : r1(hiresInFlight)} in flight − ${r1(hiresWithoutScreens)} without a screen) × ${r1(screensPerHire!)} ÷ ${r1(producingWeeks!)} producing weeks`,
    value: requiredScreensPerWeek === null ? 0 : Math.ceil(requiredScreensPerWeek),
    source: 'observed',
    sourceDetail: additionalScreensPerWeek === null
      ? undefined
      : `${Math.ceil(additionalScreensPerWeek)} more than today's pace${headroomScreensPerWeek === null ? '' : `; the capacity model finds room for ${Math.round(headroomScreensPerWeek)}`}`,
  });
  if (producingWeeks !== null && producingWeeks === 0) caveats.push(`The horizon (${horizonWeeks} weeks) is shorter than the median screen-to-hire lag (${r1(lagWeeks!)} weeks): nothing screened from now on can land inside it. Only in-flight candidates count.`);
  if (hiresInFlightBeyond !== null && inFlightBeyondIds.length > 0) caveats.push(`${inFlightBeyondIds.length} in-flight candidates (${r1(inFlightBeyond)} expected hires) are not due inside ${horizonWeeks} weeks by the cohort's stage-to-hire times; they are left out of this horizon and land in a longer one.`);
  if (inFlightUntimed > 0) caveats.push(`${inFlightUntimed} in-flight candidates sit at stages no cohort hire passed through, so their timing is unknown; they are counted inside every horizon.`);


  const recruiters: RunwayRecruiterRow[] = m.recruiters.map(r => ({ ...r, headroomScreens: headroom?.get(r.recruiterId) ?? null }));

  return { asOf: m.asOf, demand, supply, yield: yieldResult, lag, inFlight, projection, recruiters, steps, caveats };
}
