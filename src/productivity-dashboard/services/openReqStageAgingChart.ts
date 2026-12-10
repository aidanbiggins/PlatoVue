// openReqStageAgingChart
//
// The geometry behind the stage-aging chart on a role's "next useful
// conversation": one row per flagged stage, each waiting application a dot at
// its current age, the usual time and the investigation ratio as a shaded
// zone. Pure arithmetic over what the finding already carries — no new
// threshold, no recomputed age.

import type { StageAgingEvidence } from './openReqStatusService';
import { openReqStageLabel } from './openReqScan';

/** Dots closer than this share of the track's width stack into another lane (a 10px dot on a ~300px phone track). */
const DOT_SPACING = 3.5;
/** Lanes a row may stack into, centre first, alternating above and below. */
const LANES = [0, -1, 1, -2, 2, -3, 3];
/**
 * A shared day axis lets the rows be compared at a glance. When one stage's
 * range is more than this many times another's, the short one would be
 * squeezed into a sliver, so each row gets its own axis instead.
 */
const SHARED_AXIS_SPREAD = 4;

export interface AgingDot {
  /** Position in the row's `applications`. */
  index: number;
  age: number;
  /** Stack lane: 0 on the baseline, negative above, positive below. */
  lane: number;
  /** Strictly past the investigation ratio, as the finding itself is. */
  pastThreshold: boolean;
}

export interface AgingRow {
  stage: string;
  label: string;
  usualDays: number;
  thresholdDays: number;
  ratio: number;
  medianAge: number;
  /** Median current age over the usual time, one decimal, as the sentence says it. */
  multiple: string;
  /** Applications waiting in the stage; null when neither the ages nor the finding say. */
  count: number | null;
  /** Applications whose stage entry is unknown: counted, never plotted as 0. */
  unknown: number;
  /** False when the build carried no per-application ages; the row then shows its median only. */
  agesLoaded: boolean;
  dots: AgingDot[];
  /** Deepest lane used, for the row's height. */
  depth: number;
  domainMax: number;
  ticks: number[];
  cohort: string;
  sampleSize: number;
  periodStart: string;
  periodEnd: string;
}

export interface AgingChartModel {
  rows: AgingRow[];
  /** True when every row reads off one day axis. */
  shared: boolean;
  /** The shared axis (empty when rows carry their own). */
  ticks: number[];
  domainMax: number;
  /** Where each comparison comes from, one short line per distinct cohort and period. */
  footing: string[];
}

/** A round axis for 0..extent: a 1, 2 or 5 step and about five intervals, with a little room past the last mark. */
export function niceAxis(extent: number): { domainMax: number; ticks: number[] } {
  const span = Math.max(1, extent * 1.05);
  const raw = span / 5;
  const magnitude = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = Math.max(1, [1, 2, 5, 10].map(factor => factor * magnitude).find(candidate => candidate >= raw) ?? 10 * magnitude);
  const domainMax = Math.ceil(span / step) * step;
  const ticks: number[] = [];
  for (let tick = 0; tick <= domainMax + 1e-9; tick += step) ticks.push(Math.round(tick * 100) / 100);
  return { domainMax, ticks };
}

/** Dots by age, stacked into lanes where two would overlap. Equal ages always stack. */
export function stackDots(ages: { index: number; age: number }[], domainMax: number, thresholdDays: number): { dots: AgingDot[]; depth: number } {
  const last = new Map<number, number>();
  let depth = 0;
  const dots = [...ages].sort((first, second) => first.age - second.age || first.index - second.index).map(({ index, age }) => {
    const at = domainMax > 0 ? age / domainMax * 100 : 0;
    let lane = LANES.find(candidate => !last.has(candidate) || at - (last.get(candidate) as number) >= DOT_SPACING);
    if (lane === undefined) lane = LANES.reduce((best, candidate) => (last.get(candidate) as number) < (last.get(best) as number) ? candidate : best, LANES[0]);
    last.set(lane, at);
    depth = Math.max(depth, Math.abs(lane));
    return { index, age, lane, pastThreshold: age > thresholdDays };
  });
  return { dots, depth };
}

const monthYear = (iso: string) => {
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }) : 'unknown';
};

/**
 * The chart for a role's stage-aging findings, rows in the findings' order.
 * `count` is the finding's own application count (the number in its sentence).
 */
export function stageAgingChartModel(input: { aging: StageAgingEvidence; count: number | null }[]): AgingChartModel {
  const findings = input.map(item => item.aging);
  const extents = findings.map(finding => {
    const known = (finding.applications ?? []).map(application => application.age).filter((age): age is number => age !== null);
    return Math.max(finding.medianAge, finding.usualDays * finding.ratio, finding.oldestAge ?? 0, ...known);
  });
  const shared = !extents.length || Math.max(...extents) <= SHARED_AXIS_SPREAD * Math.max(1e-9, Math.min(...extents));
  const sharedAxis = niceAxis(extents.length ? Math.max(...extents) : 1);
  const rows = findings.map((finding, at): AgingRow => {
    const axis = shared ? sharedAxis : niceAxis(extents[at]);
    const thresholdDays = finding.usualDays * finding.ratio;
    const applications = finding.applications ?? [];
    const known = applications.flatMap(application => application.age === null ? [] : [{ index: application.index, age: application.age }]);
    const { dots, depth } = stackDots(known, axis.domainMax, thresholdDays);
    return {
      stage: finding.stage, label: openReqStageLabel(finding.stage), usualDays: finding.usualDays, thresholdDays, ratio: finding.ratio,
      medianAge: finding.medianAge, multiple: (finding.medianAge / finding.usualDays).toFixed(1),
      count: finding.applications ? applications.length : input[at].count, unknown: applications.length - known.length, agesLoaded: !!finding.applications,
      dots, depth, domainMax: axis.domainMax, ticks: axis.ticks,
      cohort: finding.cohort, sampleSize: finding.sampleSize, periodStart: finding.periodStart, periodEnd: finding.periodEnd,
    };
  });
  // One line per cohort and period; each stage's own sample beside its name
  // when more than one stage shares the line.
  const groups = new Map<string, AgingRow[]>();
  for (const row of rows) {
    const key = JSON.stringify([row.cohort, monthYear(row.periodStart), monthYear(row.periodEnd)]);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const intervals = (count: number) => `${count.toLocaleString()} completed ${count === 1 ? 'interval' : 'intervals'}`;
  const footing = [...groups.values()].map(group => {
    const [row] = group;
    const period = `${monthYear(row.periodStart)} – ${monthYear(row.periodEnd)}`;
    if (group.length === 1) return `${rows.length > 1 ? `${row.label}: ` : ''}Usual time from ${row.cohort} · ${intervals(row.sampleSize)}, ${period}`;
    return `Usual times from ${row.cohort}, ${period} · ${group.map(item => `${item.label} ${intervals(item.sampleSize)}`).join(' · ')}`;
  });
  return { rows, shared, ticks: shared ? sharedAxis.ticks : [], domainMax: sharedAxis.domainMax, footing };
}
