/**
 * dataWindow — how far back the client loads, and the advice behind the choice.
 *
 * The client holds every event and candidate the tenant has ever synced.
 * That is fine until it is not: a large tenant is ~350 MB of objects in the
 * page and again in the metrics worker, past what a phone's tab may hold.
 * The window is the admin's decision. This module turns the tenant's own
 * row counts (from the `data_window_profile` function) into the facts they
 * need to make it: what each option keeps, what it costs in memory on each
 * kind of device, which reports it still covers, and what it gives up.
 *
 * A window is a set of candidates, not a date on events: everyone active
 * inside it (or on an open req) is loaded with their complete history. The
 * profile's event counts are counted that way too, so the memory estimate
 * is for what actually loads.
 *
 * Every number here is either counted from the tenant's rows or an estimate
 * that says so. Memory estimates are calibrated on a measured tenant:
 * a few hundred thousand events and candidates → a few hundred MB of objects.
 */

import { addDays, startOfDay } from 'date-fns';
import { calendarDays } from '../../shared/calendarDays';

export interface DataWindowOption {
  /** Days of history to load; null loads everything. */
  days: number | null;
  label: string;
}

export const DATA_WINDOW_OPTIONS: DataWindowOption[] = [
  { days: null, label: 'Everything' },
  { days: 730, label: '2 years' },
  { days: 548, label: '18 months' },
  { days: 400, label: '13 months' },
  { days: 180, label: '6 months' },
];

/** One row of `data_window_profile`: counts a window would keep. `windowDays` null = everything. */
export interface DataWindowProfileRow {
  windowDays: number | null;
  events: number;
  candidates: number;
  oldestEvent: Date | null;
  oldestApplication: Date | null;
  /** When the nightly job counted these rows; null when counted live for this call. */
  computedAt: Date | null;
}

/** What a report needs behind it to be complete, in days. */
export interface ReportLookback {
  report: string;
  needsDays: number;
  why: string;
}

/**
 * The real lookbacks the app's reports use. A window shorter than a
 * report's need does not break the report; it leaves the earliest part of
 * its range empty, and the option shows which.
 */
export const REPORT_LOOKBACKS: ReportLookback[] = [
  { report: 'Date picker: YTD', needsDays: 366, why: 'Year to date reaches back to 1 January — up to a year on 31 December.' },
  { report: 'Prior-period comparisons', needsDays: 732, why: 'Comparing a window to the one before it needs twice the window; YTD vs last YTD needs two years.' },
  { report: 'Interviewers: active on a kit', needsDays: 365, why: 'Someone is active on an interview kit after three interviews in twelve months.' },
  { report: 'Hiring runway', needsDays: 240, why: '180 days of screens judged after twice the screen-to-hire lag (about 23 days).' },
  { report: 'Overview, Command Center, Capacity', needsDays: 90, why: 'Default 90-day window; capacity uses the last 3 full weeks.' },
];

/**
 * Forecasting is not a lookback: its pass rates and stage durations are
 * built from every loaded candidate's history. A window keeps each kept
 * candidate's complete record, but fewer candidates, so the sample shrinks
 * and the benchmarks follow the population: a 13-month window can cut the
 * time-to-fill sample to a fraction of the full history and visibly move
 * HM screen conversion.
 */
export const FORECAST_SAMPLE_NOTE = 'Forecasting benchmarks use the loaded candidates’ complete journeys. A smaller window can change the sample size, stage conversion rates, and uncertainty. Choose the learning period for forecasting quality, not just device memory.';

/** Rough per-row sizes from a large test load. Estimates, and labelled as such. */
export const BYTES_PER_EVENT = 420;
export const BYTES_PER_CANDIDATE = 660;
/** The page holds the dataset and the metrics worker holds a second copy. */
export const COPIES_IN_MEMORY = 2;
/**
 * Bands for the total (page + worker) footprint. iOS Safari kills a tab
 * somewhere around a gigabyte on a recent phone and well under that on an
 * older one; a laptop tab has several times more. Comfortable means room for
 * the computations on top.
 */
export const DEVICE_BANDS = {
  phone: { comfortableMb: 320, borderlineMb: 480 },
  laptop: { comfortableMb: 1200, borderlineMb: 1800 },
} as const;

export type DeviceFit = 'comfortable' | 'borderline' | 'over';

export interface DataWindowAssessment {
  option: DataWindowOption;
  events: number;
  candidates: number;
  /** Share of the tenant's rows this option keeps, 0–1. */
  eventsShare: number | null;
  candidatesShare: number | null;
  /** Estimated MB of objects held in memory across page and worker. */
  estimatedMb: number;
  phone: DeviceFit;
  laptop: DeviceFit;
  /** Reports fully covered, and those whose earliest range would be empty. */
  covered: ReportLookback[];
  notCovered: ReportLookback[];
  /** Plain statements of what this option gives up. Empty for Everything. */
  givesUp: string[];
  /** The earliest date this option would load from. Null for Everything. */
  since: Date | null;
  recommended: boolean;
}

export interface DataWindowAdvice {
  assessments: DataWindowAssessment[];
  /** The option with the Recommended badge, and one sentence on why. */
  recommendation: { days: number | null; reason: string };
  /** Facts about the tenant's history the advice rests on. */
  facts: { events: number; candidates: number; oldestEvent: Date | null; oldestApplication: Date | null; historyDays: number | null; computedAt: Date | null };
}

function fit(totalMb: number, band: { comfortableMb: number; borderlineMb: number }): DeviceFit {
  if (totalMb <= band.comfortableMb) return 'comfortable';
  if (totalMb <= band.borderlineMb) return 'borderline';
  return 'over';
}

export function estimateMb(events: number, candidates: number): number {
  return Math.round(((events * BYTES_PER_EVENT + candidates * BYTES_PER_CANDIDATE) * COPIES_IN_MEMORY) / 1048576);
}

/**
 * Turn the tenant's profile into the advice. Pure; `now` is injectable.
 */
export function assessDataWindows(profile: DataWindowProfileRow[], now: Date = new Date()): DataWindowAdvice {
  const all = profile.find(r => r.windowDays === null);
  const totalEvents = all?.events ?? 0;
  const totalCandidates = all?.candidates ?? 0;
  const oldestEvent = all?.oldestEvent ?? null;
  const oldestApplication = all?.oldestApplication ?? null;
  const oldest = [oldestEvent, oldestApplication].filter((d): d is Date => !!d).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
  const historyDays = oldest ? Math.max(0, calendarDays(now, oldest)) : null;

  const assessments: DataWindowAssessment[] = DATA_WINDOW_OPTIONS.map(option => {
    const row = option.days === null ? all : profile.find(r => r.windowDays === option.days);
    const events = row?.events ?? 0;
    const candidates = row?.candidates ?? 0;
    const estimatedMb = estimateMb(events, candidates);
    const covered: ReportLookback[] = [];
    const notCovered: ReportLookback[] = [];
    for (const r of REPORT_LOOKBACKS) {
      if (option.days === null || option.days >= r.needsDays) covered.push(r); else notCovered.push(r);
    }
    const since = option.days === null ? null : new Date(now.getTime() - option.days * 86400000);
    const givesUp: string[] = [];
    if (option.days !== null) {
      if (historyDays !== null && option.days < historyDays) {
        givesUp.push(`All-time totals: counts include only retained candidates, not every candidate since ${oldest!.toLocaleDateString()}. Their journeys can still include events before ${since!.toLocaleDateString()}.`);
        givesUp.push(`Comparisons before ${since!.toLocaleDateString()} may be incomplete because candidates outside the window are omitted.`);
      }
      for (const r of notCovered) givesUp.push(`${r.report}: its earlier range may be incomplete (${r.why})`);
      givesUp.push(FORECAST_SAMPLE_NOTE);
    }
    return {
      option, events, candidates,
      eventsShare: totalEvents > 0 ? events / totalEvents : null,
      candidatesShare: totalCandidates > 0 ? candidates / totalCandidates : null,
      estimatedMb,
      phone: fit(estimatedMb, DEVICE_BANDS.phone),
      laptop: fit(estimatedMb, DEVICE_BANDS.laptop),
      covered, notCovered, givesUp, since,
      recommended: false,
    };
  });

  // Recommendation: the smallest window that keeps every report except
  // two-year prior-period comparisons and fits a phone comfortably; failing a
  // phone, the smallest that keeps those reports at all. When the tenant's
  // history is shorter than the window, Everything is the same thing and the
  // honest answer.
  const core = (a: DataWindowAssessment) => a.notCovered.every(r => r.needsDays > 400);
  const byDaysAsc = [...assessments].filter(a => a.option.days !== null).sort((a, b) => (a.option.days as number) - (b.option.days as number));
  let pick: DataWindowAssessment | undefined;
  let reason: string;
  if (historyDays !== null && historyDays <= 400) {
    pick = assessments.find(a => a.option.days === null);
    reason = `This organization has ${historyDays} days of history. A 13-month or longer window would change nothing; a shorter window may still omit candidates.`;
  } else {
    pick = byDaysAsc.find(a => core(a) && a.phone === 'comfortable');
    if (pick) reason = `${pick.option.label} covers the listed core operational lookbacks at an estimated ${pick.estimatedMb} MB. Longer comparisons and forecasting samples still change; phone memory use is an estimate, not a guarantee.`;
    else {
      pick = byDaysAsc.find(core);
      if (pick) reason = `${pick.option.label} covers the listed core operational lookbacks, but no option fits a phone within our lower-risk estimate at this volume (${pick.estimatedMb} MB). Longer comparisons and forecasting samples still change. Server-side aggregates are the next step to reduce device load.`;
      else { pick = assessments.find(a => a.option.days === null); reason = 'No profiled window covers the listed core operational lookbacks.'; }
    }
  }
  if (pick) pick.recommended = true;

  return {
    assessments,
    recommendation: { days: pick?.option.days ?? null, reason: reason! },
    facts: { events: totalEvents, candidates: totalCandidates, oldestEvent, oldestApplication, historyDays, computedAt: all?.computedAt ?? null },
  };
}

/** Parse the RPC's rows (dates arrive as strings). */
export function parseProfileRows(rows: Array<{ window_days: number | null; events: number | string; candidates: number | string; oldest_event: string | null; oldest_application: string | null; computed_at?: string | null }>): DataWindowProfileRow[] {
  return rows.map(r => ({
    windowDays: r.window_days,
    events: Number(r.events),
    candidates: Number(r.candidates),
    oldestEvent: r.oldest_event ? new Date(r.oldest_event) : null,
    oldestApplication: r.oldest_application ? new Date(r.oldest_application) : null,
    computedAt: r.computed_at ? new Date(r.computed_at) : null,
  }));
}

/** The cutoff the loader applies for a window, or null for everything. */
export function dataWindowCutoff(days: number | null | undefined, now: Date = new Date()): Date | null {
  if (!days || days <= 0) return null;
  return new Date(now.getTime() - days * 86400000);
}

/**
 * The first whole local day inside the window: the day after the cutoff's
 * day, or the cutoff's own day when the cutoff falls exactly at midnight.
 * Every day from here on is loaded in full, so the master date range starts
 * no earlier than this. Null when the org loads everything, and for CSV and
 * demo data, which set no window.
 */
export function dataWindowStart(days: number | null | undefined, now: Date = new Date()): Date | null {
  const cutoff = dataWindowCutoff(days, now);
  if (!cutoff) return null;
  const day = startOfDay(cutoff);
  return day.getTime() === cutoff.getTime() ? day : addDays(day, 1);
}
