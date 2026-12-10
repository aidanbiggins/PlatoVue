import React from 'react';
import { useChartScale, ScaleToggle, type ChartScale } from '../../hooks/useChartScale';
import { ArrowRight, TrendingUp, TrendingDown, Filter } from 'lucide-react';
import type { PipelineStage } from './types';
import type { PipelineBenchmarkConfig, StageBenchmark } from '../../types/pipelineTypes';
import { CanonicalStage } from '../../types/entities';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../components/ui/tooltip';
import { CHART_COLORS } from '../../chartColors';
import { CommandCenterSectionHeader } from './CommandCenterSectionHeader';
import { TARGET_STATES, TARGET_STATE_DOT, TARGET_STATE_LABEL, TARGET_STATE_MEANING, TARGET_STATE_TEXT, targetStateOf, type TargetState } from './targetVocabulary';
import { getPerformanceStatus } from '../../types/pipelineTypes';
import { EmptyStateV2 } from './EmptyStateV2';
import { ChartSkeletonV2 } from './ChartSkeletonV2';
import { NA } from './format';
import { Segmented } from '../common/controls';
import { CountShareSwitch, countOrShare, formatShare, useCountShare } from './CountShareSwitch';
import type { RunwayTodayStage } from '../../services/hiringRunwayService';

interface PipelineFunnelV2Props {
  stages: PipelineStage[];
  /** False when the data has no stage history: a stay in a stage cannot be measured, so none is shown. */
  showStageTimes?: boolean;
  benchmarks?: PipelineBenchmarkConfig | null;
  onStageClick?: (stageName: string, count: number) => void;
  /** Which candidates the funnel counts, e.g. "Applied Jun 7 – Sep 6, 2026". */
  cohortLabel?: string;
  /** Metrics pass still in flight — pulse instead of claiming an empty funnel. */
  computing?: boolean;
  /**
   * The second view: everyone at each stage right now and the hires the live
   * ones should turn into. Absent until the runway has been measured.
   */
  today?: RunwayTodayStage[] | null;
  onTodayStageClick?: (row: RunwayTodayStage) => void;
}

type FunnelView = 'cohort' | 'today';
const FUNNEL_VIEW_KEY = 'platovue.funnelView';
const TODAY_LABELS: Partial<Record<CanonicalStage, string>> = {
  [CanonicalStage.APPLIED]: 'Applied',
  [CanonicalStage.SCREEN]: 'Screen',
  [CanonicalStage.HM_SCREEN]: 'HM Screen',
  [CanonicalStage.ONSITE]: 'Onsite',
  [CanonicalStage.FINAL]: 'Final',
  [CanonicalStage.OFFER]: 'Offer',
};

function readFunnelView(): FunnelView {
  try { return localStorage.getItem(FUNNEL_VIEW_KEY) === 'today' ? 'today' : 'cohort'; } catch { return 'cohort'; }
}

// Below this share of the widest bar the count no longer fits inside; it is
// drawn beside the bar instead so the width stays truthful to the volume.
// This share is only the fallback before the track has been measured: on a
// phone 14% of the track is about 36px, narrower than "104" in text-lg, so
// once the track's width is known the count goes inside only when it fits.
const LABEL_INSIDE_MIN_PCT = 14;

// Tabular digits are about 0.62em wide; the padding is the label's own
// horizontal padding plus the bar's left border.
const DIGIT_EM = 0.62;
interface CountLabelMetrics { fontPx: number; padPx: number }
const COHORT_LABEL: CountLabelMetrics = { fontPx: 18, padPx: 24 + 4 }; // text-lg, px-3, border-l-4
const TODAY_LABEL: CountLabelMetrics = { fontPx: 14, padPx: 16 }; // text-sm, px-2

/** Whether a count's label fits inside its bar. */
export function countFitsInside(sharePct: number, trackPx: number | null, count: number, metrics: CountLabelMetrics): boolean {
  return labelFitsInside(sharePct, trackPx, count.toLocaleString(), metrics);
}

/** Whether a label ("1,140", "45%") fits inside its bar. */
function labelFitsInside(sharePct: number, trackPx: number | null, text: string, metrics: CountLabelMetrics): boolean {
  if (trackPx === null || trackPx <= 0) return sharePct >= LABEL_INSIDE_MIN_PCT;
  const textPx = text.length * DIGIT_EM * metrics.fontPx + metrics.padPx;
  return (sharePct / 100) * trackPx >= textPx;
}

/**
 * Width of the first bar track under `container` (every track in one view is
 * the same width), kept current as the card resizes. Null until measured, or
 * where there is no ResizeObserver (tests).
 */
function useTrackWidth(container: React.RefObject<HTMLElement>, selector: string, deps: unknown[]): number | null {
  const [width, setWidth] = React.useState<number | null>(null);
  React.useEffect(() => {
    const root = container.current;
    if (!root || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const track = root.querySelector<HTMLElement>(selector);
      setWidth(track && track.clientWidth > 0 ? track.clientWidth : null);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    return () => observer.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [container, selector, ...deps]);
  return width;
}

// Bar width scale. Linear is honest about volume but squeezes every stage
// after Applied into slivers; log keeps the shape readable. Remembered per
// browser; default is log.
type FunnelScale = ChartScale;
const FUNNEL_SCALE_KEY = 'platovue.funnelScale';

function widthPct(count: number, maxCount: number, scale: FunnelScale): number {
  if (maxCount <= 0 || count <= 0) return 0;
  if (scale === 'linear') return (count / maxCount) * 100;
  // log1p so a count of 1 still gets a visible bar and the top stage is 100%.
  return (Math.log1p(count) / Math.log1p(maxCount)) * 100;
}

/** A stage name inside a sentence: "Total hired", but "Total HM Screen" keeps its acronym. */
const inSentence = (name: string) => (name.length > 1 && name[1] === name[1].toLowerCase() ? name[0].toLowerCase() + name.slice(1) : name);

// Map stage names to canonical stages for benchmark lookup
const stageNameToCanonical: Record<string, CanonicalStage> = {
  'Applied': CanonicalStage.APPLIED,
  'Screen': CanonicalStage.SCREEN,
  'HM Screen': CanonicalStage.HM_SCREEN,
  'Onsite': CanonicalStage.ONSITE,
  'Offer': CanonicalStage.OFFER,
  'Hired': CanonicalStage.HIRED,
};

function getBenchmarkForStage(
  stageName: string,
  benchmarks?: PipelineBenchmarkConfig | null
): StageBenchmark | undefined {
  if (!benchmarks) return undefined;
  const canonical = stageNameToCanonical[stageName];
  if (!canonical) return undefined;
  return benchmarks.stages.find(b => b.stage === canonical);
}

/**
 * The state of a pass rate against its target: getPerformanceStatus, the same
 * grading Pipeline health uses, named in the shared target vocabulary so the
 * funnel and the card say the same four words in the same four colours.
 */
function getPassRateState(actualRate: number, benchmark: StageBenchmark): TargetState {
  const actual = actualRate / 100; // Convert from percentage to decimal
  return targetStateOf(getPerformanceStatus(actual, benchmark.targetPassRate, benchmark.minPassRate, true)) ?? 'critical';
}

export function PipelineFunnelV2({ stages, benchmarks, onStageClick, cohortLabel, computing = false, today = null, onTodayStageClick, showStageTimes = true }: PipelineFunnelV2Props) {
  const maxCount = Math.max(...stages.map(s => s.count), 1);
  const hasBenchmarks = benchmarks && benchmarks.stages.length > 0;
  const [scale, changeScale] = useChartScale(FUNNEL_SCALE_KEY);
  const [view, setView] = React.useState<FunnelView>(readFunnelView);
  const changeView = (next: FunnelView) => {
    setView(next);
    try { localStorage.setItem(FUNNEL_VIEW_KEY, next); } catch { /* per-browser convenience */ }
  };
  const showToday = view === 'today' && today !== null;
  // Today only: each candidate is at one stage, so the stages are a mix. The cohort counts are "reached at least", never a share.
  const [todayMode, setTodayMode] = useCountShare();
  const cohortListRef = React.useRef<HTMLDivElement>(null);
  const todayListRef = React.useRef<HTMLDivElement>(null);
  const cohortTrackPx = useTrackWidth(cohortListRef, '[data-testid="funnel-track"]', [showToday, stages.length]);
  const todayTrackPx = useTrackWidth(todayListRef, '[data-testid="funnel-today-track"]', [showToday, today?.length ?? 0]);
  const todayRows = today ?? [];
  const todayMax = Math.max(...todayRows.map(r => r.active), 1);
  const todayLive = todayRows.reduce((n, r) => n + r.inFlight, 0);
  const todayParked = todayRows.reduce((n, r) => n + r.parked, 0);
  const todayUnknown = todayRows.reduce((n, r) => n + r.unknownAge, 0);
  const todayTotal = todayRows.reduce((n, r) => n + r.active, 0);
  const todayExpected = todayRows.some(r => r.expectedHires !== null)
    ? todayRows.reduce((n, r) => n + (r.expectedHires ?? 0), 0)
    : null;

  return (
    <div className="h-full">
      <CommandCenterSectionHeader
        icon={Filter}
        title="Pipeline funnel"
        help={(
          <>
            <p>How far candidates got through each stage, and the share that passed to the next. Switch between the cohort that applied in the range and everyone in the pipeline today.</p>
            <p className="mt-2">Today: parked means 30+ days in the stage; parked and undated candidates are not counted toward hires. Rates come from the cohort of candidates screened long enough ago to have had their chance; Applied has no rate. The % view shows each stage's share of everyone at a stage today, parked and undated included.</p>
          </>
        )}
      />
    <div className="glass-panel h-full">
      {/* Toolbar: who the funnel counts, and its view and scale controls.
          Whether a pass rate is graded against a target is the legend's. */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-border">
        <div>
          {showToday
            ? <p className="text-xs text-muted-foreground">Active candidates on open reqs</p>
            : cohortLabel && <p className="text-xs text-muted-foreground">{cohortLabel}</p>}
        </div>
        {/* Wraps on the narrowest phones: at 320px the view switch and the
            scale switch are wider than the card. */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          {today && (
            <Segmented
              ariaLabel="Funnel view"
              size="sm"
              options={[{ value: 'cohort', label: 'Cohort' }, { value: 'today', label: 'Today' }]}
              value={showToday ? 'today' : 'cohort'}
              onChange={changeView}
            />
          )}
          <ScaleToggle scale={scale} onChange={changeScale} logHint="Bar width on a log scale (shape stays readable)" />
          {/* Today only: the cohort's counts are "reached at least", not a mix. */}
          {/* Hidden on Cohort but holding its place, so flipping Cohort/Today never moves the controls. */}
          <CountShareSwitch value={todayMode} onChange={setTodayMode} ariaLabel="Show today's pipeline as" shareDisabled={!showToday} />
        </div>
      </div>

      {/* The pipeline today: who is at each stage, and the hires that should follow */}
      {showToday && (
        <div className="p-4" data-testid="funnel-today">
          {todayRows.every(r => r.active === 0) && (
            <EmptyStateV2 size="sm" title="No active candidates on open reqs" />
          )}
          <div ref={todayListRef} className="space-y-4">
            {todayRows.filter(r => r.active > 0).map(row => {
              const sharePct = widthPct(row.active, todayMax, scale);
              const barWidth = Math.max(sharePct, 0.75);
              const shown = countOrShare(todayMode, row.active, todayTotal);
              // Inside or beside is decided on the longer of the two labels, so switching # / % never moves a label.
              const longer = [row.active.toLocaleString(), formatShare(row.active, todayTotal)].sort((a, b) => b.length - a.length)[0];
              const labelInside = labelFitsInside(sharePct, todayTrackPx, longer, TODAY_LABEL);
              const label = TODAY_LABELS[row.stage] ?? row.stage;
              const expected = row.expectedHires === null ? null : Math.round(row.expectedHires * 10) / 10;
              return (
                <div key={row.stage}>
                  <div className="flex items-center gap-3">
                    <span className="w-20 shrink-0 text-sm text-foreground">{label}</span>
                    <div className="relative flex-1 h-8" data-testid="funnel-today-track">
                      <button
                        type="button"
                        onClick={() => onTodayStageClick?.(row)}
                        aria-label={todayMode === 'share'
                          ? `View ${row.active.toLocaleString()} of ${todayTotal.toLocaleString()} candidates at ${label} today, ${formatShare(row.active, todayTotal)}`
                          : `View ${row.active} candidates at ${label} today`}
                        className="h-full rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-[width] duration-500"
                        style={{ width: `${barWidth}%`, backgroundColor: CHART_COLORS[0], opacity: 0.85 }}
                      >
                        {labelInside && <span className="px-2 tabular-nums text-sm font-semibold text-primary-foreground">{shown}</span>}
                      </button>
                      {!labelInside && (
                        <span className="absolute top-1/2 -translate-y-1/2 tabular-nums text-sm font-semibold text-foreground" style={{ left: `calc(${barWidth}% + 8px)` }}>
                          {shown}
                        </span>
                      )}
                    </div>
                    <span className="w-28 shrink-0 text-right text-sm tabular-nums text-foreground" title={row.hireRate === null ? 'No cohort hire rate for this stage' : `${Math.round(row.hireRate * 100)}% of cohort candidates who reached ${label} were hired`}>
                      {expected === null ? <span className="text-muted-foreground">{NA}</span> : `≈${expected.toLocaleString()} hires`}
                    </span>
                  </div>
                  {(row.parked > 0 || row.unknownAge > 0) && (
                    <p className="mt-1 pl-[5.75rem] text-xs text-muted-foreground">
                      {row.parked > 0 && `${row.parked.toLocaleString()} parked`}
                      {row.parked > 0 && row.unknownAge > 0 && ' · '}
                      {row.unknownAge > 0 && `${row.unknownAge.toLocaleString()} undated`}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
          {todayRows.some(r => r.active > 0) && (
            <div className="mt-6 pt-4 border-t border-border grid grid-cols-1 sm:grid-cols-3 gap-4 text-center">
              <div className="p-2">
                <p className="tabular-nums text-lg font-semibold text-foreground">{todayLive.toLocaleString()}</p>
                <p className="text-xs text-muted-foreground">Live candidates counted</p>
              </div>
              <div className="p-2">
                <p className="tabular-nums text-lg font-semibold text-foreground">{todayExpected === null ? NA : `≈${(Math.round(todayExpected * 10) / 10).toLocaleString()}`}</p>
                <p className="text-xs text-muted-foreground">Hires they should become</p>
              </div>
              <div className="p-2">
                <p className="tabular-nums text-lg font-semibold text-foreground">{(todayParked + todayUnknown).toLocaleString()}</p>
                <p className="text-xs text-muted-foreground">Parked or undated, not counted</p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Funnel Visualization */}
      <div className="p-4" hidden={showToday}>
        {stages.length === 0 && (
          computing ? (
            <ChartSkeletonV2 height={200} bars={6} />
          ) : (
            <EmptyStateV2
              size="sm"
              title="No pipeline stages in range"
              description="No candidate reached a tracked stage inside the current filters."
            />
          )
        )}
        <div ref={cohortListRef} className="space-y-4">
          {stages.map((stage, index) => {
            // A hairline floor keeps a zero-ish stage clickable.
            const sharePct = widthPct(stage.count, maxCount, scale);
            const barWidth = Math.max(sharePct, 0.75);
            const labelInside = countFitsInside(sharePct, cohortTrackPx, stage.count, COHORT_LABEL);
            const benchmark = getBenchmarkForStage(stage.name, benchmarks);
            // The Offer rate (accepted / decided) does not need a Hired step after it.
            const hasConversion = (index < stages.length - 1 || stage.decidedCount !== undefined) && stage.conversionRate !== undefined;

            // A stage no event records an entry into (explicitCount 0) is
            // filled in from the stages after it: its count is real, but it
            // has no pass rate of its own to grade. The first stage counts
            // from the applied date, not from an entry event.
            const inferred = index > 0 && stage.explicitCount === 0;
            const showConversion = hasConversion && !inferred;
            const isLast = index === stages.length - 1;

            // The Offer rate is accepted / decided: with nothing decided it is
            // unknown, never 0%.
            const isOffer = stage.name === 'Offer';
            const noDecidedOffers = isOffer && (stage.decidedCount ?? 1) === 0;

            // Calculate the pass rate's state if we have benchmarks
            let passState: TargetState | null = null;
            let variance: number | null = null;

            if (showConversion && !noDecidedOffers && benchmark) {
              passState = getPassRateState(stage.conversionRate, benchmark);
              variance = stage.conversionRate - (benchmark.targetPassRate * 100);
            }

            // Fall back to simple low conversion check if no benchmarks
            const isLowConversion = !benchmark && stage.conversionRate < 40 && showConversion && !noDecidedOffers;

            return (
              <div key={stage.name}>
                {/* Every row splits its width the same way: label, a track
                    the bar alone owns, and a fixed column for the conversion
                    (empty on the last stage). A bar's % used to resolve
                    against a row it shared with the conversion text, so
                    flex-shrink cut each bar by its neighbour's length and
                    Hired could draw wider than Screen. On a phone the label
                    and conversion sit on one line over a full-width track. */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 md:flex-nowrap">
                  {/* Stage Label */}
                  <div className="min-w-0 flex-1 md:w-[100px] md:flex-none md:shrink-0">
                    <p className={`text-sm font-medium truncate ${inferred ? 'text-muted-foreground' : 'text-foreground'}`} title={stage.name}>{stage.name}</p>
                    {inferred ? (
                      <p className="text-xs text-muted-foreground">inferred, no recorded entries</p>
                    ) : !isLast && showStageTimes && (
                      // The median stay in the stage; a stage with no measured stay shows a dash, and a median of 0 days is still shown.
                      <p className="text-xs text-muted-foreground" title="Median days candidates stayed in this stage">
                        {stage.avgDays === null ? NA : `${stage.avgDays}d median`}
                      </p>
                    )}
                  </div>

                  {/* Bar — stage identity is carried by the label, so the bar is
                      one token colour: its length is the only encoding. */}
                  <div className="relative order-last h-10 min-w-0 basis-full md:order-none md:flex-1 md:basis-auto" data-testid="funnel-track">
                    <button
                      type="button"
                      onClick={() => onStageClick?.(stage.name, stage.count)}
                      className={`h-full min-w-[6px] rounded-lg bg-primary/15 border-l-4 border-primary transition-[width] duration-500 relative cursor-pointer hover:bg-primary/25 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 flex items-center ${inferred ? 'opacity-60' : ''}`}
                      style={{ width: `${barWidth}%` }}
                      aria-label={`View ${stage.count} candidates in ${stage.name}`}
                    >
                      {labelInside && (
                        <span className="relative z-10 px-3 tabular-nums text-lg font-semibold text-foreground whitespace-nowrap">
                          {stage.count.toLocaleString()}
                        </span>
                      )}
                    </button>
                    {!labelInside && (
                      <span className="pointer-events-none absolute top-1/2 -translate-y-1/2 tabular-nums text-lg font-semibold text-foreground whitespace-nowrap" style={{ left: `calc(${barWidth}% + 8px)` }}>
                        {stage.count.toLocaleString()}
                      </span>
                    )}
                  </div>

                  <div className="flex w-20 shrink-0 flex-col justify-center items-end md:w-28 md:items-start">
                    {/* Conversion Arrow with Target Comparison */}
                    {showConversion && !noDecidedOffers && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <div className={`flex items-center gap-1.5 text-xs font-medium cursor-help ${
                            passState
                              ? TARGET_STATE_TEXT[passState]
                              : isLowConversion
                                ? 'text-warning'
                                : 'text-muted-foreground'
                          }`}>
                            <ArrowRight className="w-3.5 h-3.5" />
                            <span>{Math.round(stage.conversionRate)}%</span>
                            {variance !== null && (
                              <span className="flex items-center gap-0.5">
                                {variance >= 0 ? (
                                  <TrendingUp className="w-3 h-3" />
                                ) : (
                                  <TrendingDown className="w-3 h-3" />
                                )}
                              </span>
                            )}
                          </div>
                        </TooltipTrigger>
                        <TooltipContent side="right" className="max-w-[200px]">
                          {benchmark && passState ? (
                            <div className="text-xs space-y-1">
                              <div className={`font-medium ${TARGET_STATE_TEXT[passState]}`}>{TARGET_STATE_LABEL[passState]}</div>
                              <div className="flex justify-between gap-4">
                                <span className="text-muted-foreground">Actual:</span>
                                <span className="tabular-nums">{Math.round(stage.conversionRate)}%</span>
                              </div>
                              <div className="flex justify-between gap-4">
                                <span className="text-muted-foreground">Target:</span>
                                <span className="tabular-nums">{Math.round(benchmark.targetPassRate * 100)}%</span>
                              </div>
                              <div className="flex justify-between gap-4">
                                <span className="text-muted-foreground">Variance:</span>
                                <span className={`tabular-nums ${variance! >= 0 ? 'text-success' : 'text-destructive'}`}>
                                  {variance! >= 0 ? '+' : ''}{Math.round(variance!)}pp
                                </span>
                              </div>
                              <div className="pt-1 mt-1 border-t border-border text-muted-foreground">
                                Min threshold: {Math.round(benchmark.minPassRate * 100)}%
                              </div>
                            </div>
                          ) : (
                            <p className="text-xs">
                              {Math.round(stage.conversionRate)}% pass rate to next stage
                            </p>
                          )}
                        </TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                </div>
                {/* The Offer rate is accepted out of decided offers (accepted +
                    declined), the Offer accept rate rule. Offers still waiting
                    and offers closed with no candidate decision are in neither
                    half, so they are named with it: one line under the bar,
                    where a stacked note in the rate column made this row twice
                    the height of the others. It reads this funnel's applicants,
                    so it can differ from the Offer accept rate tile (offers
                    extended in the period) for that reason alone. */}
                {showConversion && isOffer && (
                  <p
                    className="mt-1 text-xs text-muted-foreground md:pl-[116px]"
                    title="Accepted divided by decided offers (accepted + declined), for the applicants in this funnel. The Offer accept rate tile reads offers extended in the period, so the two can differ for that reason alone."
                  >
                    {[
                      stage.decidedCount === undefined ? 'Accepted of decided offers' : stage.decidedCount > 0 ? `Accepted of ${stage.decidedCount.toLocaleString()} decided` : 'No decided offers',
                      (stage.pendingCount ?? 0) > 0 ? `${stage.pendingCount!.toLocaleString()} pending` : null,
                      (stage.closedCount ?? 0) > 0 ? `${stage.closedCount!.toLocaleString()} closed, no decision` : null,
                    ].filter(Boolean).join(' · ')}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        {/* Summary Stats — labelled by the actual first/last stage in view,
            since the funnel can be filtered to a subset of stages. */}
        {stages.length > 0 && (() => {
          const firstStage = stages[0];
          const lastStage = stages[stages.length - 1];
          return (
            <div className="mt-6 pt-4 border-t border-border grid grid-cols-1 sm:grid-cols-3 gap-4">
              <button
                type="button"
                onClick={() => onStageClick?.(firstStage.name, firstStage.count)}
                className="text-center p-2 min-h-[44px] rounded-lg transition-colors hover:bg-muted/30 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                aria-label={`View ${firstStage.count} ${firstStage.name} candidates`}
              >
                <p className="tabular-nums text-lg font-semibold text-foreground">
                  {firstStage.count.toLocaleString()}
                </p>
                <p className="text-xs text-muted-foreground">Total {inSentence(firstStage.name)}</p>
              </button>
              {/* "Of them": the funnel's own applicants, hired whenever the hire
                  happened. The Hires panel counts hires dated in the range,
                  whenever those people applied, so the two differ either way
                  and this must not read as a second total. */}
              <button
                type="button"
                onClick={() => onStageClick?.(lastStage.name, lastStage.count)}
                className="text-center p-2 min-h-[44px] rounded-lg transition-colors hover:bg-muted/30 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                aria-label={lastStage.name === 'Hired' ? `View the ${lastStage.count} of them hired` : `View the ${lastStage.count} of them who reached ${inSentence(lastStage.name)}`}
                title={lastStage.name === 'Hired' ? 'Applicants in this funnel who were hired, whenever the hire happened. The Hires panel counts hires dated in the range, whenever those people applied.' : undefined}
              >
                <p className="tabular-nums text-lg font-semibold text-foreground">
                  {lastStage.count.toLocaleString()}
                </p>
                <p className="text-xs text-muted-foreground">{lastStage.name === 'Hired' ? 'Of them, hired' : `Of them, reached ${inSentence(lastStage.name)}`}</p>
              </button>
              <div className="text-center p-2">
                <p className="tabular-nums text-lg font-semibold text-foreground">
                  {firstStage.count > 0
                    ? (() => {
                        // 40 of 10,000 is 0.4%, not "0%": a rate under 1% keeps a decimal.
                        const pct = (lastStage.count / firstStage.count) * 100;
                        return `${pct > 0 && pct < 1 ? pct.toFixed(1) : Math.round(pct)}%`;
                      })()
                    : NA}
                </p>
                <p className="text-xs text-muted-foreground">Overall conversion</p>
              </div>
            </div>
          );
        })()}

        {/* Legend (only show when benchmarks are active): the same four states, words and colours as Pipeline health. */}
        {hasBenchmarks && (
          <div className="mt-4 pt-4 border-t border-border">
            <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
              <span className="font-medium">Pass rate vs target:</span>
              {TARGET_STATES.map(state => (
                <div key={state} className="flex items-center gap-1" title={TARGET_STATE_MEANING[state]}>
                  <span className={`w-2 h-2 rounded-full ${TARGET_STATE_DOT[state]}`} />
                  <span>{TARGET_STATE_LABEL[state]}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
    </div>
  );
}
