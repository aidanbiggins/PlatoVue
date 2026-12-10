/**
 * weeklyHiringUpdateService
 *
 * The "Weekly hiring update" a TA leader sends upward: what closed last
 * month, what closed last week, the roles that were filled, the work behind
 * them, and how many offers are live right now.
 *
 * Pure and deterministic. Every number comes from the same definitions the
 * dashboard already uses:
 *   - a hire is `isEffectiveHire(c)` with a real `hired_at` (no hired_at, no
 *     hire — a terminal disposition without a timestamp cannot be placed in
 *     a week or a month);
 *   - last week's activity is `calculateWeeklyTrends`, so the counts match
 *     the Overview funnel exactly;
 *   - offer state is `offerOutcomeOf`;
 *   - stage entries are `groupStageEntries` (any event with a to_stage).
 *
 * Windows are the report's own, NOT the dashboard's date-range filter: weeks
 * run Monday to Sunday (the convention `calculateWeeklyTrends` and the
 * Overview weekly charts use), months are calendar months. Every other
 * dimension filter (function, business unit, level, region, recruiter,
 * hiring manager) is honoured through `candidateMatchesMetricFilters` /
 * `reqMatchesMetricFilters`, the same cohort boundary the KPIs use.
 */

import {
  startOfWeek,
  endOfWeek,
  startOfMonth,
  subWeeks,
  subMonths,
  format,
} from 'date-fns';
import type { Candidate, Event, Requisition, User } from '../types/entities';
import { CandidateDisposition, CanonicalStage } from '../types/entities';
import type { MetricFilters } from '../types/metrics';
import type { DashboardConfig, InterviewStepMap } from '../types/config';
import {
  calculateWeeklyTrends,
  candidateMatchesMetricFilters,
  reqMatchesMetricFilters,
} from './metricsEngine';
import { isEffectiveHire, isOpenReq, getCandidateRecruiterId, isPlaceholderRecruiterId } from './enrichment/selectors';
import { offerOutcomeOf } from './offerAnalysisService';
import { groupStageEntries } from './enrichment/stageEntry';
import { reqDisplayId } from './reqDisplay';
import { headcountKindOf, HEADCOUNT_GROUP_LABEL, HEADCOUNT_KIND_ORDER, type HeadcountKind } from './headcountKind';
import type { OutreachSummary } from '../types/outreach';
import { weeklyOutreachFacts, weeklyUpdateOutreachLine, type OutreachReadTimes, type WeeklyOutreachFacts } from './weeklyOutreachLine';
import type { InterviewStagesRecorded } from './interviewCalendarService';

export { headcountKindOf, HEADCOUNT_GROUP_LABEL, HEADCOUNT_KIND_ORDER, type HeadcountKind };

// ===== WINDOW CONSTANTS =====
// Report windows, not metric thresholds. Each is the span the matching
// sentence names out loud, so the reader always sees what a number is
// compared against.

/** Weekly hires series, and the window the live-offer book is compared against. */
export const WEEKLY_SERIES_WEEKS = 26;
/** Long view: months of monthly hires shown as bars. */
export const MONTHLY_SERIES_MONTHS = 12;
/** "Since <month>" cumulative anchor: first month of the trailing 6-month window. */
export const SINCE_ANCHOR_MONTHS = 6;
/** A month is a "12-month high" only against a full set of 11 earlier months. */
export const TWELVE_MONTH_WINDOW = 12;
/** Pipeline pushes: minimum active candidates on a job title to be worth a line. */
export const PIPELINE_PUSH_MIN_ACTIVE = 5;
/** Pipeline pushes: complete weeks of stage entries behind each line. */
export const PIPELINE_PUSH_WEEKS = 4;
/** Pipeline pushes: how many titles the update lists. */
export const PIPELINE_PUSH_MAX_ROWS = 6;

// ===== TYPES =====

// Headcount kind (new, backfill, unbudgeted) is shared with the Leader view:
// see ./headcountKind.

export interface MonthlyHiresPoint {
  /** 'YYYY-MM' */
  month: string;
  /** 'Aug 2026' */
  label: string;
  hires: number;
  /** True on the month asOf falls in: its count is the month so far. */
  soFar?: boolean;
}

export interface WeeklyHiresPoint {
  weekStart: Date;
  /** 'Aug 16' */
  label: string;
  hires: number;
  isRecord: boolean;
}

export interface ClosedMonthSummary {
  month: string;
  label: string;
  /** 'August' — carries the year when it differs from the prior month's. */
  name: string;
  hires: number;
  priorMonth: string | null;
  priorMonthName: string | null;
  priorMonthHires: number | null;
  /** Earlier months available for the 12-month comparison (capped at 11). */
  priorMonthsCompared: number;
  /** Strictly above all 11 preceding months, and all 11 exist. */
  isTwelveMonthHigh: boolean;
  /** Consecutive all-time record months ending here. 0 when this month is not one. */
  consecutiveRecordMonths: number;
}

export interface SinceAnchorSummary {
  anchorMonth: string;
  anchorName: string;
  throughMonth: string;
  throughName: string;
  months: number;
  hires: number;
}

export interface RecordWeekSummary {
  weekStart: Date;
  label: string;
  hires: number;
  weeksCompared: number;
}

/**
 * Last week's activity. Screens, HM screens and onsites are interviews held
 * (the Interview Calendar's rule, via calculateWeeklyTrends); each is null
 * when the data records no interview at its stage. Beside each, the
 * candidates who entered the stage that week: different people from the ones
 * held, so the two are never divided.
 */
export interface WeeklyActivitySummary {
  recruiterScreens: number | null;
  /** HM screens held. */
  teamScreens: number | null;
  /** Onsites held. */
  interviews: number | null;
  /** Candidates entering each stage last week. */
  recruiterScreensEntered: number | null;
  teamScreensEntered: number | null;
  interviewsEntered: number | null;
  applicationsReceived: number | null;
}

/**
 * One hire. The row carries ids only: the new hire's name is never in the
 * pack. A permitted viewer sees it because the signed-in panel resolves the
 * ids on screen through the candidate name store and hands the names to the
 * view as a separate prop.
 */
export interface RoleFilledRow {
  candidateId: string;
  /** The ATS person id when the source recorded one; lets the screen deep-link. */
  atsCandidateId: string | null;
  reqId: string;
  reqNumber: string;
  reqTitle: string;
  hiringManagerName: string | null;
  recruiterName: string | null;
  kind: HeadcountKind;
  hiredAt: Date;
}

export interface RoleFilledGroup {
  kind: HeadcountKind;
  label: string;
  count: number;
  rows: RoleFilledRow[];
}

export interface OffersOutSummary {
  liveNow: number;
  weeksCompared: number;
  /** Largest live-offer book at any prior week-end in the window. */
  maxPriorWeeks: number | null;
  maxPriorWeekStart: Date | null;
  isHighestInWindow: boolean;
  /** Resolved offers with no resolution timestamp: they cannot be placed in a past week. */
  unplaceableOffers: number;
}

export interface PipelinePush {
  title: string;
  activeCandidates: number;
  recruiterScreens: number;
  teamScreens: number;
  offersExtended: number;
}

export interface WeeklyHiringUpdateNarrative {
  month: string | null;
  sinceAnchor: string | null;
  recordWeek: string | null;
  week: string;
  activity: string;
  offers: string;
  /** Last week's Juicebox outreach; absent or null when there is no line. */
  outreach?: string | null;
}

export interface WeeklyHiringUpdatePack {
  generatedAt: Date;
  window: {
    asOf: Date;
    lastWeekStart: Date;
    lastWeekEnd: Date;
    thisWeekStart: Date;
    /** 'Aug 30 – Sep 5' */
    lastWeekLabel: string;
  };
  hires: {
    /**
     * Every month on record, gaps filled with 0 — the long view. Starts at
     * the first whole month the hires are complete for (hiresCompleteFrom).
     */
    monthly: MonthlyHiresPoint[];
    /** Why the series start later than the hires on record; null when they do not. */
    historyNote?: string | null;
    lastClosedMonth: ClosedMonthSummary | null;
    sinceAnchor: SinceAnchorSummary | null;
    /** Trailing 26 complete weeks, oldest first. */
    weekly: WeeklyHiresPoint[];
    recordWeek: RecordWeekSummary | null;
    lastWeek: number;
    thisWeekToDate: number;
  };
  activity: WeeklyActivitySummary;
  rolesFilled: {
    total: number;
    rows: RoleFilledRow[];
    groups: RoleFilledGroup[];
  };
  offers: OffersOutSummary;
  pipelinePushes: PipelinePush[];
  narrative: WeeklyHiringUpdateNarrative;
  /**
   * Last week's Juicebox outreach, team totals only. Absent when no outreach
   * was given (and on links made before it existed).
   */
  outreach?: WeeklyOutreachFacts | null;
}

export interface WeeklyHiringUpdateInputs {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  config: DashboardConfig;
  filters: MetricFilters;
  /** "Now" for the report. The date-range filter is deliberately ignored. */
  asOf: Date;
  /** Juicebox outreach over WEEKLY_OUTREACH_WINDOW with the same filters; omit for none. */
  outreach?: OutreachSummary | null;
  /** When the snapshot behind `outreach` was read: last week gets a line only once it is final. */
  outreachRead?: OutreachReadTimes | null;
  /** Who reads the in-app note when there is no outreach line. */
  outreachAudience?: { isAdmin: boolean };
  /**
   * Which stages the loaded data, before the source filter, records
   * interviews at; omitted, the events passed in are asked. A channel with no
   * interview at a stage the data records held 0 there, not "not recorded".
   */
  interviewStages?: InterviewStagesRecorded;
  /** The interview kits ever booked (bookedKitsOf over the same data as `interviewStages`); omitted, the events passed in are asked. */
  bookedKits?: ReadonlySet<string>;
  /**
   * Every hire the tenant has recorded (the hires ledger merged with the
   * loaded rows), once it has been read. The hire series count from it; the
   * loaded rows alone stop at the data window, and a month before it would
   * read as no hires.
   */
  hireHistory?: Candidate[] | null;
  /**
   * The hires counted are complete from this moment on; null when they are
   * complete throughout. A month or week that starts before it would
   * undercount, so the hire series start at the first whole one after it.
   */
  hiresCompleteFrom?: Date | null;
}

// ===== DATE HELPERS =====

function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthKeyToDate(key: string): Date {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1);
}

function monthLabel(key: string): string {
  return format(monthKeyToDate(key), 'MMM yyyy');
}

/** 'August', or 'August 2025' when the year differs from the reference year. */
function monthName(key: string, referenceYear: number): string {
  const d = monthKeyToDate(key);
  return d.getFullYear() === referenceYear ? format(d, 'MMMM') : format(d, 'MMMM yyyy');
}

function weekLabel(d: Date): string {
  return format(d, 'MMM d');
}

function addMonthsToKey(key: string, months: number): string {
  const d = monthKeyToDate(key);
  return monthKey(new Date(d.getFullYear(), d.getMonth() + months, 1));
}

// ===== BUILD =====

export function buildWeeklyHiringUpdate(inputs: WeeklyHiringUpdateInputs): WeeklyHiringUpdatePack {
  const { requisitions, candidates, events, users, config, filters, asOf } = inputs;

  const thisWeekStart = startOfWeek(asOf);
  const lastWeekStart = subWeeks(thisWeekStart, 1);
  const lastWeekEnd = endOfWeek(lastWeekStart);

  const reqById = new Map(requisitions.map((r) => [r.req_id, r]));
  const userName = new Map(users.map((u) => [u.user_id, u.name]));

  // One cohort for the whole report: the candidates the dashboard's dimension
  // filters keep, with the date range deliberately dropped.
  const cohort = candidates.filter((c) => candidateMatchesMetricFilters(c, reqById.get(c.req_id), filters));
  const filteredReqs = requisitions.filter((r) => reqMatchesMetricFilters(r, filters));
  const filteredReqIds = new Set(filteredReqs.map((r) => r.req_id));

  const hires = cohort.filter((c): c is Candidate & { hired_at: Date } => isEffectiveHire(c) && c.hired_at != null);
  // The hire series read every hire on record when the history has been
  // read, through the same filters; the rest of the report reads the cohort.
  const hireSeries = inputs.hireHistory
    ? inputs.hireHistory.filter((c): c is Candidate & { hired_at: Date } =>
      isEffectiveHire(c) && c.hired_at != null && candidateMatchesMetricFilters(c, reqById.get(c.req_id), filters))
    : hires;
  const completeFrom = inputs.hiresCompleteFrom ?? null;

  // ── Monthly series ────────────────────────────────────────────────
  const monthly = buildMonthlySeries(hireSeries, asOf, completeFrom);
  const historyNote = completeFrom && hireSeries.some(c => c.hired_at < completeFrom) && monthly.length > 0
    ? `Hires before ${format(monthKeyToDate(monthly[0].month), 'MMMM yyyy')} are not all loaded here, so these charts start there.`
    : null;
  const monthlyByKey = new Map(monthly.map((p) => [p.month, p.hires]));
  const lastClosedMonthKey = monthKey(subMonths(startOfMonth(asOf), 1));
  const lastClosedMonth = buildClosedMonthSummary(monthly, lastClosedMonthKey);
  const sinceAnchor = buildSinceAnchor(monthlyByKey, monthly, asOf, lastClosedMonthKey);

  // ── Weekly series ─────────────────────────────────────────────────
  const weeklyCounts = new Map<number, number>();
  let thisWeekToDate = 0;
  for (const c of hireSeries) {
    const wk = startOfWeek(c.hired_at).getTime();
    weeklyCounts.set(wk, (weeklyCounts.get(wk) ?? 0) + 1);
    if (wk === thisWeekStart.getTime() && c.hired_at <= asOf) thisWeekToDate += 1;
  }

  const weekly: WeeklyHiresPoint[] = [];
  for (let i = WEEKLY_SERIES_WEEKS - 1; i >= 0; i -= 1) {
    const weekStart = subWeeks(lastWeekStart, i);
    // A week that starts before the hires are complete would undercount.
    if (completeFrom && weekStart < completeFrom) continue;
    weekly.push({
      weekStart,
      label: weekLabel(weekStart),
      hires: weeklyCounts.get(weekStart.getTime()) ?? 0,
      isRecord: false,
    });
  }
  const recordWeek = markRecordWeek(weekly);
  const lastWeek = weeklyCounts.get(lastWeekStart.getTime()) ?? 0;

  // ── Last week's activity (same numbers as the Overview funnel) ─────
  const activity = buildActivity(candidates, events, requisitions, filters, lastWeekStart, lastWeekEnd, asOf, inputs.interviewStages, config.countScorecardOnlyInterviews ?? true, config.timezone, inputs.bookedKits, config.interviewSteps);

  // ── Roles filled last week ────────────────────────────────────────
  const rolesFilled = buildRolesFilled(hires, reqById, userName, lastWeekStart, lastWeekEnd);

  // ── Offers out ────────────────────────────────────────────────────
  const offers = buildOffersOut(cohort, asOf, lastWeekStart);

  // ── Pipeline pushes ───────────────────────────────────────────────
  const pipelinePushes = buildPipelinePushes(cohort, events, filteredReqs, filteredReqIds, config, lastWeekStart, lastWeekEnd);

  const pack: Omit<WeeklyHiringUpdatePack, 'narrative'> = {
    generatedAt: asOf,
    window: {
      asOf,
      lastWeekStart,
      lastWeekEnd,
      thisWeekStart,
      lastWeekLabel: `${weekLabel(lastWeekStart)} – ${weekLabel(lastWeekEnd)}`,
    },
    hires: {
      monthly,
      historyNote,
      lastClosedMonth,
      sinceAnchor,
      weekly,
      recordWeek,
      lastWeek,
      thisWeekToDate,
    },
    activity,
    rolesFilled,
    offers,
    pipelinePushes,
  };

  return withWeeklyOutreach(
    { ...pack, narrative: buildNarrative(pack) },
    weeklyOutreachFacts(inputs.outreach, inputs.outreachRead, inputs.outreachAudience),
  );
}

/**
 * The report with its outreach line. Cheap: the app builds the report once
 * and attaches outreach separately, so a Juicebox sync landing while the
 * report is open never rebuilds the rest. Null facts leave the pack as it is.
 */
export function withWeeklyOutreach(pack: WeeklyHiringUpdatePack, facts: WeeklyOutreachFacts | null): WeeklyHiringUpdatePack {
  if (!facts) return pack;
  return {
    ...pack,
    outreach: facts,
    narrative: { ...pack.narrative, outreach: weeklyUpdateOutreachLine(facts, format(pack.window.lastWeekStart, 'yyyy-MM-dd')) },
  };
}

// ===== MONTHS =====

function buildMonthlySeries(allHires: Array<Candidate & { hired_at: Date }>, asOf: Date, completeFrom: Date | null = null): MonthlyHiresPoint[] {
  // A hire dated after asOf has not happened yet: the weekly series guards
  // the same way. The current month is a month so far.
  const hires = allHires.filter((c) => c.hired_at <= asOf);
  if (hires.length === 0) return [];

  const counts = new Map<string, number>();
  let earliest = hires[0].hired_at;
  for (const c of hires) {
    const key = monthKey(c.hired_at);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (c.hired_at < earliest) earliest = c.hired_at;
  }

  const points: MonthlyHiresPoint[] = [];
  const endKey = monthKey(asOf);
  let key = monthKey(earliest);
  // Before `completeFrom` the hires are not all loaded: start at the first
  // whole month on or after it, never at a partial one that reads low.
  if (completeFrom) {
    const firstWhole = startOfMonth(completeFrom).getTime() === completeFrom.getTime()
      ? monthKey(completeFrom)
      : addMonthsToKey(monthKey(completeFrom), 1);
    if (firstWhole > key) key = firstWhole;
  }
  if (key > endKey) return [];
  // Guard against a stray far-future or far-past hired_at producing an
  // unbounded series: 50 years of months is far past any real dataset.
  for (let guard = 0; guard < 600; guard += 1) {
    points.push({ month: key, label: monthLabel(key), hires: counts.get(key) ?? 0, ...(key === endKey ? { soFar: true } : {}) });
    if (key >= endKey) break;
    key = addMonthsToKey(key, 1);
  }
  return points;
}

function buildClosedMonthSummary(monthly: MonthlyHiresPoint[], closedKey: string): ClosedMonthSummary | null {
  const index = monthly.findIndex((p) => p.month === closedKey);
  if (index < 0) return null;

  const point = monthly[index];
  const prior = index > 0 ? monthly[index - 1] : null;
  const referenceYear = monthKeyToDate(point.month).getFullYear();

  const window = monthly.slice(Math.max(0, index - (TWELVE_MONTH_WINDOW - 1)), index);
  const priorMonthsCompared = window.length;
  const isTwelveMonthHigh =
    priorMonthsCompared === TWELVE_MONTH_WINDOW - 1 && window.every((p) => point.hires > p.hires);

  return {
    month: point.month,
    label: point.label,
    name: monthName(point.month, referenceYear),
    hires: point.hires,
    priorMonth: prior?.month ?? null,
    priorMonthName: prior ? monthName(prior.month, referenceYear) : null,
    priorMonthHires: prior?.hires ?? null,
    priorMonthsCompared,
    isTwelveMonthHigh,
    consecutiveRecordMonths: countRecordStreak(monthly, index),
  };
}

/**
 * How many consecutive months ending at `index` each beat every month before
 * them. A month with nothing earlier to beat is not a record.
 */
function countRecordStreak(monthly: MonthlyHiresPoint[], index: number): number {
  let streak = 0;
  for (let i = index; i > 0; i -= 1) {
    const best = Math.max(...monthly.slice(0, i).map((p) => p.hires));
    if (monthly[i].hires > best) streak += 1;
    else break;
  }
  return streak;
}

function buildSinceAnchor(
  monthlyByKey: Map<string, number>,
  monthly: MonthlyHiresPoint[],
  asOf: Date,
  closedKey: string,
): SinceAnchorSummary | null {
  if (monthly.length === 0 || !monthlyByKey.has(closedKey)) return null;

  // The anchor is the first month of the trailing 6-month window ending with
  // the month asOf sits in; the total runs to the last CLOSED month so a
  // part-finished month never lands inside a cumulative figure.
  const anchorKey = addMonthsToKey(monthKey(asOf), -(SINCE_ANCHOR_MONTHS - 1));
  const firstKey = monthly[0].month;
  const effectiveAnchor = anchorKey < firstKey ? firstKey : anchorKey;
  if (effectiveAnchor > closedKey) return null;

  let total = 0;
  let months = 0;
  let key = effectiveAnchor;
  while (key <= closedKey) {
    total += monthlyByKey.get(key) ?? 0;
    months += 1;
    key = addMonthsToKey(key, 1);
  }

  const referenceYear = monthKeyToDate(closedKey).getFullYear();
  return {
    anchorMonth: effectiveAnchor,
    anchorName: monthName(effectiveAnchor, referenceYear),
    throughMonth: closedKey,
    throughName: monthName(closedKey, referenceYear),
    months,
    hires: total,
  };
}

// ===== WEEKS =====

/** Highest week in the series. Ties go to the most recent, and it is flagged in place. */
function markRecordWeek(weekly: WeeklyHiresPoint[]): RecordWeekSummary | null {
  let best = -1;
  let bestIndex = -1;
  weekly.forEach((w, i) => {
    if (w.hires >= best) {
      best = w.hires;
      bestIndex = i;
    }
  });
  if (bestIndex < 0 || best <= 0) return null;
  weekly[bestIndex].isRecord = true;
  const point = weekly[bestIndex];
  return { weekStart: point.weekStart, label: point.label, hires: point.hires, weeksCompared: weekly.length };
}

// ===== ACTIVITY =====

function buildActivity(
  candidates: Candidate[],
  events: Event[],
  requisitions: Requisition[],
  filters: MetricFilters,
  lastWeekStart: Date,
  lastWeekEnd: Date,
  asOf: Date,
  interviewStages: InterviewStagesRecorded | undefined,
  /** The org's scorecard-only switch (config.countScorecardOnlyInterviews; unset means on). */
  countScorecardOnlyInterviews: boolean,
  /** The org's IANA timezone (config.timezone): a recorded sitting is placed on the day its card names in that zone. */
  timezone?: string,
  bookedKits?: ReadonlySet<string>,
  interviewSteps?: InterviewStepMap,
): WeeklyActivitySummary {
  // The full candidate and event sets go in: calculateWeeklyTrends buckets
  // everything and only the returned weeks are narrowed, so a one-week range
  // returns exactly the row the Overview chart draws for that week.
  const trends = calculateWeeklyTrends(candidates, events, requisitions, {
    ...filters,
    dateRange: { startDate: lastWeekStart, endDate: lastWeekEnd },
  }, undefined, undefined, { now: asOf, interviewStages, countScorecardOnlyInterviews, timezone, bookedKits, interviewSteps });
  const week = trends.find((t) => t.weekStart.getTime() === lastWeekStart.getTime()) ?? null;
  if (!week) {
    return {
      recruiterScreens: null, teamScreens: null, interviews: null,
      recruiterScreensEntered: null, teamScreensEntered: null, interviewsEntered: null,
      applicationsReceived: null,
    };
  }
  return {
    recruiterScreens: week.screens,
    teamScreens: week.submissions,
    interviews: week.onsites,
    recruiterScreensEntered: week.screensEntered,
    teamScreensEntered: week.submissionsEntered,
    interviewsEntered: week.onsitesEntered,
    applicationsReceived: week.applicants,
  };
}

// ===== ROLES FILLED =====

function buildRolesFilled(
  hires: Array<Candidate & { hired_at: Date }>,
  reqById: Map<string, Requisition>,
  userName: Map<string, string>,
  lastWeekStart: Date,
  lastWeekEnd: Date,
): WeeklyHiringUpdatePack['rolesFilled'] {
  const resolveName = (id: string | null | undefined): string | null => {
    if (isPlaceholderRecruiterId(id)) return null;
    const name = userName.get(id as string)?.trim();
    return name && name.length > 0 ? name : null;
  };

  const rows: RoleFilledRow[] = [];
  for (const c of hires) {
    if (c.hired_at < lastWeekStart || c.hired_at > lastWeekEnd) continue;
    const req = reqById.get(c.req_id);
    rows.push({
      candidateId: c.candidate_id,
      atsCandidateId: c.ats_candidate_id ?? null,
      reqId: c.req_id,
      reqNumber: req ? reqDisplayId(req) : c.req_id,
      reqTitle: req?.req_title ?? c.req_id,
      hiringManagerName: resolveName(req?.hiring_manager_id),
      recruiterName: resolveName(getCandidateRecruiterId(c, req)),
      kind: headcountKindOf(req),
      hiredAt: c.hired_at,
    });
  }
  rows.sort((a, b) => a.reqTitle.localeCompare(b.reqTitle));

  const groups: RoleFilledGroup[] = [];
  for (const kind of HEADCOUNT_KIND_ORDER) {
    const groupRows = rows.filter((r) => r.kind === kind);
    if (groupRows.length === 0) continue;
    groups.push({ kind, label: HEADCOUNT_GROUP_LABEL[kind], count: groupRows.length, rows: groupRows });
  }

  return { total: rows.length, rows, groups };
}

// ===== OFFERS OUT =====

/**
 * When an offer stopped being live, from the first terminal timestamp at or
 * after it went out. Null means the ATS never dated the resolution.
 */
function offerResolvedAt(c: Candidate): Date | null {
  const extended = c.offer_extended_at;
  if (!extended) return null;
  const stamps = [c.offer_accepted_at, c.offer_declined_at, c.withdrawn_at, c.rejected_at, c.hired_at];
  let earliest: Date | null = null;
  for (const t of stamps) {
    if (!t || t < extended) continue;
    if (!earliest || t < earliest) earliest = t;
  }
  return earliest;
}

const TERMINAL_DISPOSITIONS: ReadonlySet<CandidateDisposition> = new Set([
  CandidateDisposition.Hired,
  CandidateDisposition.Rejected,
  CandidateDisposition.Withdrawn,
  CandidateDisposition.Transferred,
]);

/**
 * An offer still waiting on an answer. A terminal disposition ends the offer
 * even when the ATS never dated it — the outcome is known, only its date is
 * not, so it must not swell the live book.
 */
function isLiveOfferAt(c: Candidate, asOf: Date): boolean {
  if (!c.offer_extended_at || c.offer_extended_at > asOf) return false;
  if (c.hired_at || c.rejected_at || c.withdrawn_at) return false;
  if (isEffectiveHire(c)) return false;
  if (TERMINAL_DISPOSITIONS.has(c.disposition)) return false;
  return offerOutcomeOf(c).outcome === 'pending';
}

function buildOffersOut(cohort: Candidate[], asOf: Date, lastWeekStart: Date): OffersOutSummary {
  const withOffers = cohort.filter((c) => c.offer_extended_at != null);
  const liveNow = withOffers.filter((c) => isLiveOfferAt(c, asOf)).length;

  let unplaceable = 0;
  const placeable: Array<{ extended: Date; resolved: Date | null }> = [];
  for (const c of withOffers) {
    const resolved = offerResolvedAt(c);
    if (resolved == null && !isLiveOfferAt(c, asOf)) {
      unplaceable += 1;
      continue;
    }
    placeable.push({ extended: c.offer_extended_at as Date, resolved });
  }

  let maxPrior: number | null = null;
  let maxPriorWeekStart: Date | null = null;
  for (let i = 0; i < WEEKLY_SERIES_WEEKS; i += 1) {
    const weekStart = subWeeks(lastWeekStart, i);
    const weekEnd = endOfWeek(weekStart);
    let count = 0;
    for (const o of placeable) {
      if (o.extended > weekEnd) continue;
      if (o.resolved != null && o.resolved <= weekEnd) continue;
      count += 1;
    }
    if (maxPrior == null || count > maxPrior) {
      maxPrior = count;
      maxPriorWeekStart = weekStart;
    }
  }

  return {
    liveNow,
    weeksCompared: WEEKLY_SERIES_WEEKS,
    maxPriorWeeks: maxPrior,
    maxPriorWeekStart,
    isHighestInWindow: maxPrior != null && liveNow > maxPrior,
    unplaceableOffers: unplaceable,
  };
}

// ===== PIPELINE PUSHES =====

function buildPipelinePushes(
  cohort: Candidate[],
  events: Event[],
  filteredReqs: Requisition[],
  filteredReqIds: Set<string>,
  config: DashboardConfig,
  lastWeekStart: Date,
  lastWeekEnd: Date,
): PipelinePush[] {
  const openReqIds = new Set(filteredReqs.filter(isOpenReq).map((r) => r.req_id));
  if (openReqIds.size === 0) return [];

  const titleByReq = new Map(filteredReqs.map((r) => [r.req_id, r.req_title?.trim() || r.req_id]));

  const activeByTitle = new Map<string, number>();
  const candidateTitle = new Map<string, string>();
  for (const c of cohort) {
    if (!openReqIds.has(c.req_id)) continue;
    const title = titleByReq.get(c.req_id);
    if (!title) continue;
    candidateTitle.set(c.candidate_id, title);
    if (c.disposition !== CandidateDisposition.Active) continue;
    if (c.hired_at || c.rejected_at || c.withdrawn_at) continue;
    activeByTitle.set(title, (activeByTitle.get(title) ?? 0) + 1);
  }

  const titles = new Set(
    Array.from(activeByTitle.entries())
      .filter(([, n]) => n >= PIPELINE_PUSH_MIN_ACTIVE)
      .map(([title]) => title),
  );
  if (titles.size === 0) return [];

  const windowStart = subWeeks(lastWeekStart, PIPELINE_PUSH_WEEKS - 1);
  const entriesByCandidate = groupStageEntries(events, config.stageMapping, { reqIds: openReqIds });

  const screens = new Map<string, number>();
  const teamScreens = new Map<string, number>();
  const offersOut = new Map<string, number>();

  for (const [candidateId, entries] of entriesByCandidate) {
    const title = candidateTitle.get(candidateId);
    if (!title || !titles.has(title)) continue;
    // One count per contiguous run of same-stage entries, the same rule
    // calculateWeeklyTrends and stageDurationsFromEntries use.
    let lastStage: CanonicalStage | null = null;
    for (const entry of entries) {
      if (entry.stage === lastStage) continue;
      lastStage = entry.stage;
      if (entry.at < windowStart || entry.at > lastWeekEnd) continue;
      if (entry.stage === CanonicalStage.SCREEN) screens.set(title, (screens.get(title) ?? 0) + 1);
      else if (entry.stage === CanonicalStage.HM_SCREEN) teamScreens.set(title, (teamScreens.get(title) ?? 0) + 1);
      else if (entry.stage === CanonicalStage.OFFER) offersOut.set(title, (offersOut.get(title) ?? 0) + 1);
    }
  }

  return Array.from(titles)
    .map((title) => ({
      title,
      activeCandidates: activeByTitle.get(title) ?? 0,
      recruiterScreens: screens.get(title) ?? 0,
      teamScreens: teamScreens.get(title) ?? 0,
      offersExtended: offersOut.get(title) ?? 0,
    }))
    .sort((a, b) => b.activeCandidates - a.activeCandidates || a.title.localeCompare(b.title))
    .slice(0, PIPELINE_PUSH_MAX_ROWS);
}

// ===== NARRATIVE =====

const NA = '—';

function num(value: number | null): string {
  return value == null ? NA : value.toLocaleString();
}

/** "1 hire" / "8 hires" / "— hires" — an unknown count keeps the plural noun. */
function counted(value: number | null, singular: string, plural: string): string {
  return `${num(value)} ${value === 1 ? singular : plural}`;
}

function buildNarrative(pack: Omit<WeeklyHiringUpdatePack, 'narrative'>): WeeklyHiringUpdateNarrative {
  const { lastClosedMonth, sinceAnchor, recordWeek, lastWeek, thisWeekToDate } = pack.hires;

  let month: string | null = null;
  if (lastClosedMonth) {
    const high = lastClosedMonth.isTwelveMonthHigh ? ', a 12-month high' : '';
    let vsPrior = '';
    if (lastClosedMonth.priorMonthHires != null && lastClosedMonth.priorMonthName) {
      const delta = lastClosedMonth.hires - lastClosedMonth.priorMonthHires;
      const direction = delta > 0 ? 'up' : delta < 0 ? 'down' : 'level with';
      vsPrior = `, ${direction} ${direction === 'level with' ? '' : 'from '}${lastClosedMonth.priorMonthHires} in ${lastClosedMonth.priorMonthName}`;
    }
    const streak =
      lastClosedMonth.consecutiveRecordMonths >= 2
        ? ` That is ${lastClosedMonth.consecutiveRecordMonths} record months in a row.`
        : '';
    month = `${lastClosedMonth.name} closed at ${counted(lastClosedMonth.hires, 'hire', 'hires')}${high}${vsPrior}.${streak}`;
  }

  const sinceAnchorLine = sinceAnchor
    ? `Since ${sinceAnchor.anchorName}: ${counted(sinceAnchor.hires, 'hire', 'hires')} through ${sinceAnchor.throughName}.`
    : null;

  const recordWeekLine = recordWeek
    ? `Record week in the last ${recordWeek.weeksCompared} weeks: ${recordWeek.label} at ${counted(recordWeek.hires, 'hire', 'hires')}.`
    : null;

  const week = `Last week closed at ${counted(lastWeek, 'hire', 'hires')}. This week is at ${thisWeekToDate} so far.`;

  const a = pack.activity;
  // Each stage: the candidates who entered it and the interviews held there.
  // Held is unknown, not zero, at a stage the data records no interview at:
  // it says so and the entered count stands.
  const stage = (name: string, entered: number | null | undefined, held: number | null) =>
    `${name} ${entered ?? 0} entered, ${held == null ? 'held not recorded' : `${held} held`}`;
  const activity = `Last week: ${stage('recruiter screens', a.recruiterScreensEntered, a.recruiterScreens)}; ` +
    `${stage('HM screens', a.teamScreensEntered, a.teamScreens)}; ` +
    `${stage('onsites', a.interviewsEntered, a.interviews)}; ` +
    `${counted(a.applicationsReceived, 'application', 'applications')} received.`;

  const o = pack.offers;
  let offersComparison = '';
  if (o.maxPriorWeeks != null) {
    if (o.isHighestInWindow) offersComparison = `, the most in ${o.weeksCompared} weeks`;
    else if (o.liveNow === o.maxPriorWeeks) offersComparison = `, level with the ${o.weeksCompared}-week high of ${o.maxPriorWeeks}`;
    else offersComparison = `, below the ${o.weeksCompared}-week high of ${o.maxPriorWeeks}`;
  }
  const offers = `Offers out: ${o.liveNow} live now${offersComparison}.`;

  return { month, sinceAnchor: sinceAnchorLine, recordWeek: recordWeekLine, week, activity, offers };
}

// ===== PLAIN TEXT (email-ready) =====

/** The footer every copied or downloaded text ends with. */
export const NAMES_NOT_IN_TEXT = 'Candidate names are not included in copied or downloaded text.';

/**
 * The same content the panel renders, as plain text for an email body. The
 * pack carries no candidate names, so the text cannot either; the footer says
 * so once rather than leaving a blank per hire.
 */
export function formatWeeklyHiringUpdateText(pack: WeeklyHiringUpdatePack, orgName?: string): string {
  const lines: string[] = [];
  const title = orgName ? `Weekly hiring update — ${orgName}` : 'Weekly hiring update';
  lines.push(title);
  lines.push(`Week of ${pack.window.lastWeekLabel}, as of ${format(pack.window.asOf, 'MMM d, yyyy')}`);
  lines.push('');

  for (const line of [pack.narrative.month, pack.narrative.sinceAnchor, pack.narrative.recordWeek]) {
    if (line) lines.push(line);
  }
  lines.push('');
  lines.push(pack.narrative.week);
  lines.push(pack.narrative.activity);
  if (pack.narrative.outreach) lines.push(pack.narrative.outreach);
  lines.push('');

  lines.push(`Roles filled last week (${pack.rolesFilled.total})`);
  if (pack.rolesFilled.total === 0) {
    lines.push('None.');
  } else {
    for (const group of pack.rolesFilled.groups) {
      lines.push(`${group.label} (${group.count})`);
      for (const row of group.rows) {
        lines.push(`• ${row.reqTitle} - ${row.hiringManagerName ?? NA}`);
      }
    }
  }
  lines.push('');
  lines.push(pack.narrative.offers);

  if (pack.pipelinePushes.length > 0) {
    lines.push('');
    lines.push(`Pipeline pushes (last ${PIPELINE_PUSH_WEEKS} weeks)`);
    for (const push of pack.pipelinePushes) {
      lines.push(
        `• ${push.title} (${push.activeCandidates} active): recruiter screens ${push.recruiterScreens} → ` +
          `team screens ${push.teamScreens} → offers out ${push.offersExtended}`,
      );
    }
  }

  lines.push('');
  lines.push(NAMES_NOT_IN_TEXT);

  return lines.join('\n');
}

/** The last complete Monday-to-Sunday week before `asOf`. */
export function lastCompleteWeek(asOf: Date): { start: Date; end: Date } {
  const start = subWeeks(startOfWeek(asOf), 1);
  return { start, end: endOfWeek(start) };
}
