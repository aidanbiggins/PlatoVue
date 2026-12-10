// Time on interviews for one recruiter, read from what the metrics worker
// already sent (no pass over the store here):
// - screens a week and screen hours a week: the screen load the capacity
//   model observed (services/screenLoad.ts → RecruiterWorkloadSummary.screenLoad
//   in ccWorkerData.workloadAnalysis), the figures Capacity's table shows;
// - screens, HM screens and onsites (full loops) week by week: the
//   Productivity report's recent weeks for this person's recruiter row
//   (recruiterProductivityService), held by the Calendar rule.
// There is no measure of a recruiter's own hours in onsites: onsite time
// belongs to the interviewers, and none is made up here.

import type { RecruiterScreenLoad, RecruiterWorkloadSummary } from '../../../types/workloadTypes';
import type { HeldMeasure, ProductivityCell, RecruiterProductivityReport } from '../../../types/recruiterProductivityTypes';
import { measureUnknownReason } from '../activity/productivityRows';
import { median } from '../../../services/metricsFilterRules';

export type ScreenLoadRead =
  | { load: RecruiterScreenLoad & { source: 'observed'; screensPerWeek: number }; reason: null }
  | { load: null; reason: string };

/** The worker's workload analysis as cc-data carries it (typed loosely there). */
interface WorkloadAnalysisLike {
  blocked?: boolean;
  blockReason?: string | null;
  recruiterSummaries?: RecruiterWorkloadSummary[];
}

/** This recruiter's observed screen load, or why there is none to show. */
export function screenLoadOf(workloadAnalysis: unknown, recruiterId: string): ScreenLoadRead {
  const analysis = workloadAnalysis as WorkloadAnalysisLike | null | undefined;
  if (!analysis || !Array.isArray(analysis.recruiterSummaries)) {
    return { load: null, reason: 'Screen load comes from the metrics run, which has not sent it for this view.' };
  }
  if (analysis.blocked) return { load: null, reason: analysis.blockReason || 'The capacity model could not run on this data.' };
  const summary = analysis.recruiterSummaries.find(r => r.recruiterId === recruiterId);
  if (!summary) return { load: null, reason: 'The capacity model has no row for this recruiter: they own no open role it counts.' };
  const load = summary.screenLoad;
  if (!load) return { load: null, reason: 'This screen load was saved before screens were measured.' };
  if (load.source !== 'observed' || load.screensPerWeek === null) {
    return { load: null, reason: `No screens held by anyone in the last ${load.windowWeeks} full weeks, so there is nothing to measure.` };
  }
  return { load: { ...load, source: 'observed', screensPerWeek: load.screensPerWeek }, reason: null };
}

/**
 * The team's typical screen load: the median of each recruiter's own observed
 * figures in the capacity model (one per person, so a heavy screener counts
 * once), theirs included. Null with fewer than two people measured: no one in
 * view to compare with.
 */
export function teamScreenLoadOf(workloadAnalysis: unknown): { screensPerWeek: number; hoursPerWeek: number; people: number } | null {
  const analysis = workloadAnalysis as WorkloadAnalysisLike | null | undefined;
  if (!analysis || analysis.blocked || !Array.isArray(analysis.recruiterSummaries)) return null;
  const loads = analysis.recruiterSummaries
    .map(r => r.screenLoad)
    .filter((l): l is RecruiterScreenLoad & { screensPerWeek: number } => !!l && l.source === 'observed' && l.screensPerWeek !== null);
  if (loads.length < 2) return null;
  return {
    screensPerWeek: median(loads.map(l => l.screensPerWeek)) as number,
    hoursPerWeek: median(loads.map(l => l.hoursPerWeek)) as number,
    people: loads.length,
  };
}

/** The Productivity row key that is this recruiter (a person's records are one row, keyed by their primary record). */
export function productivityKeyOf(report: RecruiterProductivityReport, recruiterId: string): string | null {
  const row = report.rows.find(r => r.kind === 'recruiter' && (r.key === recruiterId || (r.userIds ?? []).includes(recruiterId)));
  if (row) return row.key;
  return report.recentRowKinds?.[recruiterId] === 'recruiter' ? recruiterId : null;
}

export const WEEK_MEASURES: readonly HeldMeasure[] = ['screens', 'hm_screens', 'full_loops'];

export interface InterviewWeek {
  start: number;
  end: number;
  /** Days of the week counted: the clock cuts this week, the data window can cut the first. */
  daysCounted: number;
  /** The week the clock is in, counted so far. */
  current: boolean;
  /** Per held measure: the cell, or null when the data records no interviews at that stage. */
  cells: Record<HeldMeasure, ProductivityCell | null>;
}

const EMPTY: ProductivityCell = { count: 0, weighted: 0, ids: [] };

/** This person's recent weeks, newest first; null when the report has no recent weeks or no recruiter row for them. */
export function interviewWeeks(report: RecruiterProductivityReport, key: string | null): InterviewWeek[] | null {
  const recent = report.recentWeeks;
  if (!recent || !key) return null;
  const known = Object.fromEntries(WEEK_MEASURES.map(m => [m, measureUnknownReason(report, m) === null])) as Record<HeldMeasure, boolean>;
  return [...recent].reverse().map(week => {
    const own = week.rows[key];
    return {
      start: week.start,
      end: week.end,
      daysCounted: week.daysCounted,
      current: report.asOf >= week.start && report.asOf < week.end,
      cells: Object.fromEntries(WEEK_MEASURES.map(m => [m, known[m] ? own?.[m] ?? EMPTY : null])) as Record<HeldMeasure, ProductivityCell | null>,
    };
  });
}
