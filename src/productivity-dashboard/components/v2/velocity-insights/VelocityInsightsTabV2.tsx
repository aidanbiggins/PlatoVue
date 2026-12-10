'use client';

/**
 * VelocityInsightsTabV2 - Pipeline Velocity Analysis Tab
 * V2 Version - Uses Tailwind tokens and glass-panel styling
 *
 * Layout (optimized for fast verdict):
 * 1. Executive Header - Key Metrics KPIs at top for fast verdict
 * 2. Copilot Panel - Insights grouped by P0/P1/P2 severity (the deterministic
 *    quick analysis fills it on arrival when there is no AI key)
 * 3. Analysis - decay curves, cohort comparison, workload,
 *    open on arrival as ordinary sections
 *
 * Features:
 * - Stage timing gating based on data capability
 * - Evidence drilldown drawer with context
 * - Action deduplication for insights
 * - Mobile-responsive layout (375px+ tested)
 */

import React, { useState, useMemo, useCallback } from 'react';
import { VELOCITY_TILE_HELP } from '../kpiTileHelp';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  Cell
} from 'recharts';
import {
  AlertTriangle,
  Lightbulb,
  ArrowRightCircle,
  BarChart3,
  TrendingDown,
  Users,
  ListChecks,
  ArrowRight,
  RefreshCw,
  Minus
} from 'lucide-react';
import { VelocityMetrics, VelocityInsight, Requisition, Candidate, Event, User, HiringManagerFriction, MetricFilters } from '../../../types';
import { SuccessFactorComparison } from '../../../types/velocityTypes';
import { DashboardConfig } from '../../../types/config';
import { ActionItem } from '../../../types/actionTypes';
import { AiProviderConfig } from '../../../types/aiTypes';
import { VelocityCopilotPanelV2, AICopilotInsight } from './VelocityCopilotPanelV2';
import { SubViewHeader } from '../SubViewHeader';
import { VELOCITY_PAGE_HELP, VELOCITY_PANEL_HELP } from '../../../help/pageHelp';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import {
  MIN_OFFERS_FOR_DECAY,
  MIN_HIRES_FOR_FAST_VS_SLOW,
  MIN_REQS_FOR_REQ_DECAY,
  MIN_DENOM_FOR_PASS_RATE
} from '../../../services/velocityThresholds';
import { analyzeLoadVsPerformance, LoadVsPerformanceResult, LoadBucket } from '../../../services/loadVsPerformanceService';
import { candidateMatchesFilters } from '../../../services/metricsEngine';
import { useSoWhatRegister } from '../../../hooks/useSoWhat';
import type { PageFactPack } from '../../../types/soWhatTypes';
import { collectKeyPaths } from '../../../services/soWhatScrubber';
import { AnimatedEntry } from '../AnimatedEntry';
import { MobileKpiGrid } from '../MobileKpiGrid';
import { KPICardV2 } from '../KPICardV2';
import { NA, formatDateRange } from '../format';
import { Badge, GlassDrawer, BUTTON, Disclosure, Notice, type ControlTone } from '../../common';
import { useRetainedOverlayValue } from '../../common/overlay/useRetainedOverlayValue';
import { acceptRatePoints } from '../../common/qualityHelpContent';
import { CONFIDENCE_LABEL, CONFIDENCE_TONE, toConfidenceKey } from '../confidenceTone';
import { LabelTitle, PanelTitle, TinyLabel, EmptyStateTitle } from '../HeadingsV2';
import { DataTableV2, type DataTableColumn, type SortDirection } from '../table';
import { ChartSkeletonV2 } from '../ChartSkeletonV2';
import { CHART_AXIS_PROPS, CHART_GRID_PROPS } from '../../../services/chartTheme';
import { STATUS_COLORS } from '../../../chartColors';
import { useEvidence } from '../evidence';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { evidenceLookup, evidenceRowsForIds, evidenceSection, requisitionEvidenceSection } from '../../../services/evidenceRows';
import type { EvidenceRequest, EvidenceSectionSpec } from '../../../types/evidence';
import type { DecayDataPoint } from '../../../types/velocityTypes';
import { relatedPages } from '../pageMeta';
import { MovedToPageLine } from '../common/MovedToPageLine';

interface VelocityInsightsTabV2Props {
  metrics: VelocityMetrics;
  requisitions?: Requisition[];
  candidates?: Candidate[];
  events?: Event[];
  users?: User[];
  hmFriction?: HiringManagerFriction[];
  config?: DashboardConfig;
  filters?: MetricFilters;
  onUpdateConfig?: (config: DashboardConfig) => void;
  onAddToActionQueue?: (action: ActionItem) => void;
  aiConfig?: AiProviderConfig | null;
  /**
   * The metrics pass has not landed yet (hooks/useMetricsReadiness on
   * DiagnoseTabV2). "No offer data" / "No requisition data" are claims about
   * the data, so while this is true the charts pulse instead of making them.
   */
  computing?: boolean;
}

// Limited data banner component - only shows if there's meaningful data but not enough.
// Each entry names what its gate counts (`sample`, e.g. "8 decided offers with
// a known time in process"), so its number never reads as the decided offers
// or the reqs a tile beside it counts.
function LimitedDataBanner({ sections }: { sections: Array<{ name: string; n: number; threshold: number; sample: string }> }) {
  // Filter: only show sections that have SOME data but not enough (n > 0 but < threshold)
  // Skip sections with n=0 (no data at all - not useful to report)
  const limitedSections = sections.filter(s => s.n > 0 && s.n < s.threshold);
  if (limitedSections.length === 0) return null;

  return (
    <Notice tone="warning" role="none" compact title="Limited data" className="mb-4">
      {limitedSections.map((s, i) => (
        <span key={s.name}>
          {i > 0 && '; '}
          {s.name}: {s.sample}, {s.threshold} needed
        </span>
      ))}
    </Notice>
  );
}

/** "1 decided offer with a known time in process" / "8 decided offers with …": the decay's own sample, named. */
function decaySampleLabel(n: number): string {
  return `${n.toLocaleString()} decided ${n === 1 ? 'offer' : 'offers'} with a known time in process`;
}

/** Section header — one look for every block inside the overlay family. */
const EVIDENCE_SECTION_HEADER = 'mb-3 pb-2 border-b border-border/50';

/**
 * A decay bucket as a reader sees it: "0–14 days" with the en dash the app
 * writes every range with. Display only — the service's bucket keys
 * ("0-14 days") stay as they are, since charts and lookups match on them.
 */
export function bucketLabel(bucket: string): string {
  return bucket.replace(/(\d)-(\d)/g, '$1–$2');
}

/** A bucket under a chart, as a button, so a keyboard opens it too. */
const BUCKET_CHIP = 'inline-flex min-h-[44px] items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted/50 hover:text-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50';

/** A bucket bar inside the insight drawer: a button, so the bucket opens its rows. */
const BUCKET_BAR_BUTTON = 'flex w-full min-h-[44px] items-center gap-2 rounded-md px-1 text-left hover:bg-muted/50 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50';

// Insight drawer content - the explanation behind a copilot insight. Every
// bucket and cohort figure in it opens its rows in the shared evidence drawer.
function EvidenceDrawerContent({
  insight,
  metrics,
  onOpenCandidateBucket,
  onOpenReqBucket,
  onOpenCohort,
}: {
  insight: VelocityInsight;
  metrics: VelocityMetrics;
  onOpenCandidateBucket: (dp: DecayDataPoint) => void;
  onOpenReqBucket: (dp: DecayDataPoint) => void;
  onOpenCohort: () => void;
}) {
  const { candidateDecay, reqDecay, cohortComparison } = metrics;

  // Only buckets that actually hold data get a bar. A bucket with n=0 has no
  // rate — drawing it as a red 0% reads as "nothing filled / nobody accepted".
  const reqBuckets = reqDecay.dataPoints.filter(dp => dp.count > 0).slice(0, 6);
  const candidateBuckets = candidateDecay.dataPoints.filter(dp => dp.count > 0).slice(0, 6);

  const evidence = insight.evidence?.toLowerCase() || '';
  const title = insight.title?.toLowerCase() || '';

  const isTTFInsight = evidence.includes('ttf') || evidence.includes('median') || title.includes('time-to-fill');
  const isFillRateInsight = evidence.includes('fill_rate') || title.includes('fill rate');
  const isAcceptanceInsight = evidence.includes('accept') || evidence.includes('offer') || title.includes('acceptance');
  const isDecayInsight = evidence.includes('decay') || title.includes('decay');
  const isCohortInsight = evidence.includes('cohort') || title.includes('fast') || title.includes('slow');

  const extractNumber = (text: string): string | null => {
    const match = text.match(/(\d+\.?\d*)\s*(days?|%|d\b)/i);
    return match ? match[1] + (match[2] === '%' ? '%' : 'd') : null;
  };
  const primaryValue = extractNumber(insight.description || '');

  const getStatusColor = () => {
    if (insight.type === 'warning') return 'text-warning';
    if (insight.type === 'success') return 'text-success';
    return 'text-primary';
  };

  return (
    <>
      {/* Headline number */}
      <div className="p-3 rounded-lg bg-muted/30 border border-border/50">
        <TinyLabel className="mb-1">Headline</TinyLabel>
        {primaryValue ? (
          <div className={`text-3xl font-bold tabular-nums ${getStatusColor()}`}>
            {primaryValue}
          </div>
        ) : (
          <div className="text-foreground text-sm font-medium">
            {insight.description}
          </div>
        )}
        {primaryValue && (
          <div className="text-xs text-muted-foreground mt-1">
            {insight.type === 'warning' ? 'Needs attention' : insight.type === 'success' ? 'Performing well' : 'For your awareness'}
          </div>
        )}
      </div>

      {/* Why This Matters */}
      {insight.soWhat && (
        <div>
          <LabelTitle className={`${EVIDENCE_SECTION_HEADER} flex items-center gap-2`}>
            <Lightbulb className="w-5 h-5 text-muted-foreground" aria-hidden="true" />
            Why this matters
          </LabelTitle>
          <p className="text-sm text-muted-foreground leading-relaxed">
            {insight.soWhat}
          </p>
        </div>
      )}

      {/* Recommended Action */}
      {insight.nextStep && (
        <div>
          <LabelTitle className={`${EVIDENCE_SECTION_HEADER} flex items-center gap-2`}>
            <ArrowRightCircle className="w-5 h-5 text-muted-foreground" aria-hidden="true" />
            Recommended action
          </LabelTitle>
          <p className="text-sm font-medium text-foreground leading-relaxed">{insight.nextStep}</p>
        </div>
      )}

      {/* TTF/Fill Rate Insight */}
      {(isTTFInsight || isFillRateInsight) && reqBuckets.length > 0 && (
        <div>
          <LabelTitle className={`${EVIDENCE_SECTION_HEADER} flex items-center gap-2`}>
            <BarChart3 className="w-5 h-5 text-muted-foreground" />
            Fill rate by days open
          </LabelTitle>
          <div className="flex flex-col gap-1">
            {reqBuckets.map((dp, idx) => {
              const fillPct = Math.round(dp.rate * 100);
              const barColorClass = fillPct >= 60 ? 'bg-success' : fillPct >= 40 ? 'bg-warning' : 'bg-destructive';
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onOpenReqBucket(dp)}
                  aria-label={`Open the ${dp.count} requisitions open ${bucketLabel(dp.bucket)}, ${fillPct}% filled`}
                  className={BUCKET_BAR_BUTTON}
                >
                  <div className="w-20 text-caption text-muted-foreground text-right">
                    {bucketLabel(dp.bucket)}
                  </div>
                  <div className="flex-1 h-4 bg-muted rounded-sm overflow-hidden">
                    <div className={`h-full ${barColorClass}`} style={{ width: `${fillPct}%` }} />
                  </div>
                  <div className="w-12 text-caption text-foreground tabular-nums">
                    {fillPct}%
                  </div>
                  <div className="w-8 text-micro text-muted-foreground">
                    n={dp.count}
                  </div>
                </button>
              );
            })}
          </div>
          <p className="text-xs text-muted-foreground mt-2">
            Fill rate drops as reqs stay open longer. Target: close within 45 days.
          </p>
        </div>
      )}

      {/* Acceptance/Decay Insight */}
      {(isAcceptanceInsight || isDecayInsight) && candidateBuckets.length > 0 && (
        <div>
          <LabelTitle className={`${EVIDENCE_SECTION_HEADER} flex items-center gap-2`}>
            <TrendingDown className="w-5 h-5 text-muted-foreground" aria-hidden="true" />
            Offer accept rate by time in process
          </LabelTitle>
          <div className="flex flex-col gap-1">
            {candidateBuckets.map((dp, idx) => {
              const acceptPct = Math.round(dp.rate * 100);
              const barColorClass = acceptPct >= 80 ? 'bg-success' : acceptPct >= 60 ? 'bg-warning' : 'bg-destructive';
              const isDecayPoint = candidateDecay.decayStartDay !== null && dp.minDays >= candidateDecay.decayStartDay;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => onOpenCandidateBucket(dp)}
                  aria-label={`Open the ${dp.count} decided offers to candidates ${bucketLabel(dp.bucket)} in process, ${acceptPct}% accepted`}
                  className={BUCKET_BAR_BUTTON}
                >
                  <div className={`w-20 text-caption text-right ${isDecayPoint ? 'text-warning' : 'text-muted-foreground'}`}>
                    {bucketLabel(dp.bucket)} {isDecayPoint && '!'}
                  </div>
                  <div className="flex-1 h-4 bg-muted rounded-sm overflow-hidden">
                    <div className={`h-full ${barColorClass}`} style={{ width: `${acceptPct}%` }} />
                  </div>
                  <div className="w-12 text-caption text-foreground tabular-nums">
                    {acceptPct}%
                  </div>
                  <div className="w-8 text-micro text-muted-foreground">
                    n={dp.count}
                  </div>
                </button>
              );
            })}
          </div>
          {candidateDecay.decayStartDay !== null && (
            <div className="p-3 mt-2 rounded-lg bg-warning/10 border border-warning/20">
              <span className="text-xs text-warning">
                {candidateDecay.decayStartDay === 0
                  ? 'Accept rate is below its peak from the first days in process.'
                  : `Decay begins at day ${candidateDecay.decayStartDay}. Aim to extend offers before this point.`}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Cohort Comparison */}
      {isCohortInsight && cohortComparison && (
        <div>
          <LabelTitle className={`${EVIDENCE_SECTION_HEADER} flex items-center gap-2`}>
            <Users className="w-5 h-5 text-muted-foreground" />
            Fast vs slow hire comparison
          </LabelTitle>
          <button
            type="button"
            onClick={onOpenCohort}
            aria-label={`Open the ${cohortComparison.fastHires.count} fast and ${cohortComparison.slowHires.count} slow requisitions and their hires`}
            className="flex w-full gap-2 mb-2 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {/* Neutral, like the table's cohort columns: the labels name the
                cohorts, and colour stays for status. */}
            <div className="grow p-3 rounded-lg bg-muted/30 border border-border/50 hover:bg-muted/50 transition-colors">
              <TinyLabel className="mb-1">Fast reqs ({cohortSizeLabel(cohortComparison.fastHires)})</TinyLabel>
              <div className="text-foreground text-xl font-bold tabular-nums">
                {Math.round(cohortComparison.fastHires.avgTimeToFill)}d
              </div>
            </div>
            <div className="grow p-3 rounded-lg bg-muted/30 border border-border/50 hover:bg-muted/50 transition-colors">
              <TinyLabel className="mb-1">Slow reqs ({cohortSizeLabel(cohortComparison.slowHires)})</TinyLabel>
              <div className="text-foreground text-xl font-bold tabular-nums">
                {Math.round(cohortComparison.slowHires.avgTimeToFill)}d
              </div>
            </div>
          </button>
          {/* The drawer has no column headers, so each value names its cohort. */}
          {cohortComparison.factors.slice(0, 4).map((factor, idx) => (
            <div
              key={idx}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 p-2 rounded-lg mb-1 bg-muted/30 border border-border/50"
            >
              <span className="text-muted-foreground text-xs">{factorLabel(factor.factor)}</span>
              <div className="flex items-center gap-3 text-xs tabular-nums">
                <span className="text-foreground">
                  <span className="text-muted-foreground">Fast</span> {factorValue(factor.fastHiresValue, factor.unit)}
                  {factor.fastCoverage && <span className="text-muted-foreground"> ({factor.fastCoverage})</span>}
                </span>
                <span className="text-foreground">
                  <span className="text-muted-foreground">Slow</span> {factorValue(factor.slowHiresValue, factor.unit)}
                  {factor.slowCoverage && <span className="text-muted-foreground"> ({factor.slowCoverage})</span>}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Contributing Items */}
      {insight.contributingItems && insight.contributingItems.length > 0 && (
        <div>
          <LabelTitle className={`${EVIDENCE_SECTION_HEADER} flex items-center gap-2`}>
            <ListChecks className="w-5 h-5 text-muted-foreground" />
            Contributing items ({insight.contributingItems.length})
          </LabelTitle>
          <div className="flex flex-col gap-1">
            {insight.contributingItems.slice(0, 8).map((item, idx) => (
              <div
                key={item.id}
                className="p-2 rounded-lg flex justify-between items-center gap-2 bg-muted/30 border border-border/50 text-xs"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-muted-foreground w-4 tabular-nums">{idx + 1}.</span>
                  <span className="text-foreground truncate">{item.title || item.id}</span>
                </div>
                {item.value !== undefined && (
                  <span className="text-muted-foreground tabular-nums flex-shrink-0">
                    {item.value}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Data Source */}
      <div className="pt-3 border-t border-border/50">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-muted-foreground">
            Based on {insight.sampleSize ?? reqDecay.totalReqs} records
          </span>
          <Badge tone={CONFIDENCE_TONE[toConfidenceKey(insight.confidence)]}>
            {CONFIDENCE_LABEL[toConfidenceKey(insight.confidence)]}
          </Badge>
        </div>
      </div>
    </>
  );
}

// Color scale for decay visualization
// ============================================
// Deep-dive table sorting (controlled sort, nulls last)
// ============================================

type SortValue = number | string | null | undefined;

/** Nulls last regardless of direction; numbers numerically, strings by locale. */
function compareSortValues(a: SortValue, b: SortValue, direction: SortDirection): number {
  const aNull = a === null || a === undefined;
  const bNull = b === null || b === undefined;
  if (aNull && bNull) return 0;
  if (aNull) return 1;
  if (bNull) return -1;
  let cmp: number;
  if (typeof a === 'number' && typeof b === 'number') cmp = a - b;
  else cmp = String(a).localeCompare(String(b), undefined, { numeric: true });
  return direction === 'asc' ? cmp : -cmp;
}

/** Cohort factor row: service output plus a stable key for the table. */
type CohortFactorRow = SuccessFactorComparison & { rowKey: string };

// Display ordinal for the impact column (high first when descending). Not a threshold.
const IMPACT_SORT_ORDER: Record<SuccessFactorComparison['impactLevel'], number> = {
  low: 0,
  medium: 1,
  high: 2,
};

function getCohortSortValue(row: CohortFactorRow, column: string): SortValue {
  switch (column) {
    case 'factor': return row.factor;
    case 'fastHiresValue': return row.fastHiresValue;
    case 'slowHiresValue': return row.slowHiresValue;
    case 'impactLevel': return IMPACT_SORT_ORDER[row.impactLevel];
    default: return IMPACT_SORT_ORDER[row.impactLevel];
  }
}

/** Load bucket row: service output plus its position in the service's load order (drives colouring). */
type LoadBucketRow = LoadBucket & { loadIndex: number };

function getLoadSortValue(row: LoadBucketRow, column: string): SortValue {
  switch (column) {
    case 'label': return row.minReqs;
    case 'medianTimeToHire': return row.medianTimeToHire;
    case 'avgTimeToHire': return row.avgTimeToHire;
    case 'hireCount': return row.hireCount;
    default: return row.minReqs;
  }
}

/** Acronyms the cohort factor names keep in capitals. */
const FACTOR_ACRONYMS = new Set(['HM', 'TTF']);

/**
 * The cohort service names its factors in Title Case ("Avg Time to Hire",
 * "Referral Source %"); the page is sentence case, so the name is recased
 * where it is shown.
 */
function factorLabel(factor: string): string {
  return factor
    .split(' ')
    .map((word, i) => {
      if (FACTOR_ACRONYMS.has(word)) return word;
      const lower = word.toLowerCase();
      return i === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
    })
    .join(' ');
}

/** A factor value with its unit: "15%", "17 days", "10.0 candidates/req". */
function factorValue(value: number | string, unit: string): string {
  return unit === '%' ? `${value}%` : `${value} ${unit}`;
}

/** A cohort is requisitions, each with its own hires: "n=18 · 27 hires". */
function cohortSizeLabel(stats: { count: number; hiredCandidateIds?: string[] }): string {
  const hires = stats.hiredCandidateIds?.length ?? 0;
  return `n=${stats.count.toLocaleString()} · ${hires.toLocaleString()} ${hires === 1 ? 'hire' : 'hires'}`;
}

/** A factor value in the table, with the share of the cohort it was measured on beneath it when that is not all of it. */
function FactorCell({ value, unit, coverage }: { value: number | string; unit: string; coverage?: string }) {
  return (
    <>
      {factorValue(value, unit)}
      {coverage && <span className="block text-micro text-muted-foreground">{coverage}</span>}
    </>
  );
}

const IMPACT_TONE: Record<SuccessFactorComparison['impactLevel'], ControlTone> = {
  high: 'destructive',
  medium: 'warning',
  low: 'neutral',
};

const IMPACT_LABEL: Record<SuccessFactorComparison['impactLevel'], string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

function getDecayColor(rate: number): string {
  if (rate >= 0.8) return STATUS_COLORS.good;
  if (rate >= 0.6) return STATUS_COLORS.good;
  if (rate >= 0.4) return STATUS_COLORS.warning;
  if (rate >= 0.2) return STATUS_COLORS.warning;
  return STATUS_COLORS.critical;
}

/**
 * Chart help: the kit's footnote disclosure, closed until asked for. The
 * footnote face is 36px tall, so on a phone the summary keeps a 44px tap
 * target, as the kit's small buttons do.
 */
function ChartHelp({ text }: { text: string }) {
  return (
    <Disclosure
      variant="inline"
      size="sm"
      summary="How to read this chart"
      className="mt-2"
      summaryClassName="min-h-11 md:min-h-9"
    >
      <p className="text-xs text-muted-foreground leading-relaxed">{text}</p>
    </Disclosure>
  );
}

export function VelocityInsightsTabV2({
  metrics,
  requisitions,
  candidates,
  events,
  users,
  hmFriction,
  config,
  filters,
  onUpdateConfig,
  onAddToActionQueue,
  aiConfig,
  computing = false
}: VelocityInsightsTabV2Props) {
  const { candidateDecay, reqDecay, insights, cohortComparison } = metrics;
  // Below md the decay charts are narrow: tilt their axis labels so they fit.
  const isMobile = useIsMobile();

  // Copilot insights state - lifted up for Decision Brief
  const [, setCopilotInsights] = useState<AICopilotInsight[]>([]);

  // Evidence drawer state
  const [evidenceDrawerOpen, setEvidenceDrawerOpen] = useState(false);
  const [selectedInsight, setSelectedInsight] = useState<VelocityInsight | null>(null);
  const retainedEvidence = useRetainedOverlayValue(selectedInsight ? { insight: selectedInsight, metrics } : null);

  // Data sufficiency checks: each section quotes its own gate's sample.
  const decaySample = candidateDecay.decaySampleSize ?? 0;
  const cohortSampleHires = metrics.cohortSampleHires ?? 0;
  const limitedDataSections = useMemo(() => [
    // The decay's own sample: decided offers with a time in process.
    { name: 'Candidate decay', n: decaySample, threshold: MIN_OFFERS_FOR_DECAY, sample: decaySampleLabel(decaySample) },
    { name: 'Requisition decay', n: reqDecay.totalReqs, threshold: MIN_REQS_FOR_REQ_DECAY, sample: `${reqDecay.totalReqs.toLocaleString()} ${reqDecay.totalReqs === 1 ? 'req' : 'reqs'}` },
    // The hires calculateCohortComparison gates on, never its requisitions.
    { name: 'Fast vs slow hires', n: cohortSampleHires, threshold: MIN_HIRES_FOR_FAST_VS_SLOW, sample: `${cohortSampleHires.toLocaleString()} ${cohortSampleHires === 1 ? 'hire' : 'hires'} with an application date` }
  ], [decaySample, reqDecay.totalReqs, cohortSampleHires]);

  // ── Evidence: every number opens the rows it was counted from ──
  // The props are the dashboard store's arrays (DiagnoseTabV2 passes
  // state.dataStore.* through), indexed once here.
  const { openEvidence } = useEvidence();
  const lookup = useMemo(() => evidenceLookup(requisitions ?? [], users ?? []), [requisitions, users]);
  const candidateById = useMemo(
    () => new Map((candidates ?? []).map(c => [c.candidate_id, c])),
    [candidates]
  );
  const candidateIdsByReq = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const c of candidates ?? []) {
      const list = map.get(c.req_id);
      if (list) list.push(c.candidate_id);
      else map.set(c.req_id, [c.candidate_id]);
    }
    return map;
  }, [candidates]);
  const rangeLabel = filters?.dateRange
    ? formatDateRange(filters.dateRange.startDate, filters.dateRange.endDate)
    : 'the selected period';

  /** The candidates on a set of requisitions, for a `reqSummary` section. */
  const rowsOnReqs = useCallback(
    (reqIds: string[]) => evidenceRowsForIds(reqIds.flatMap(id => candidateIdsByReq.get(id) ?? []), candidateById, lookup),
    [candidateIdsByReq, candidateById, lookup]
  );

  /** A bucket's decided offers, split into accepted and declined; both dated by the offer. */
  const offerSections = useCallback((ids: string[], acceptedIds: string[]): EvidenceSectionSpec[] => {
    const accepted = new Set(acceptedIds);
    return [
      evidenceSection('accepted', 'Accepted', evidenceRowsForIds(acceptedIds, candidateById, lookup, c => c.offer_extended_at), 'Offer extended'),
      evidenceSection('declined', 'Declined', evidenceRowsForIds(ids.filter(id => !accepted.has(id)), candidateById, lookup, c => c.offer_extended_at), 'Offer extended', 'reason'),
    ];
  }, [candidateById, lookup]);

  /** Requisitions, split into filled and not filled; the rows are the candidates on each. */
  const reqSections = useCallback((reqIds: string[], filledReqIds: string[]): EvidenceSectionSpec[] => {
    const filled = new Set(filledReqIds);
    const notFilledReqIds = reqIds.filter(id => !filled.has(id));
    return [
      requisitionEvidenceSection('filled', 'Filled requisitions', filledReqIds, lookup, rowsOnReqs(filledReqIds)),
      requisitionEvidenceSection('notFilled', 'Unfilled requisitions', notFilledReqIds, lookup, rowsOnReqs(notFilledReqIds)),
    ];
  }, [rowsOnReqs, lookup]);

  const BUCKET_NOTE = 'Buckets hold decided offers (accepted or declined) whose candidate has an application or first-contact date on or before the offer. Pending offers, and applications closed without a decision on the offer, are in no bucket.';
  const REQ_NOTE = 'Requisitions with no loaded candidate records remain listed with zero. Candidate totals include all loaded outcomes, including rejections and withdrawals; they are not hire counts.';

  const openTimeToFill = useCallback(() => {
    openEvidence({
      title: 'Median time to fill',
      subtitle: 'Pipeline velocity',
      description: `Hires with a hire date in ${rangeLabel}, on requisitions with an open date; time to fill runs from the requisition's open date to the hire date.`,
      sections: [evidenceSection('hires', 'Hires', evidenceRowsForIds(reqDecay.ttfCandidateIds ?? [], candidateById, lookup, c => c.hired_at), 'Hired on')],
      note: 'A hire on a requisition with no open date has no time to fill and is not listed.',
    });
  }, [openEvidence, rangeLabel, reqDecay.ttfCandidateIds, candidateById, lookup]);

  const openAcceptRate = useCallback(() => {
    const rows = (ids: string[] | undefined) => evidenceRowsForIds(ids ?? [], candidateById, lookup, c => c.offer_extended_at);
    const closedIds = candidateDecay.closedCandidateIds ?? [];
    openEvidence({
      title: 'Offer accept rate',
      subtitle: 'Pipeline velocity',
      description: `Offers extended in ${rangeLabel}: accepted over accepted plus declined. Pending offers, and applications closed without a decision on the offer, are listed but not in the rate.`,
      sections: [
        evidenceSection('accepted', 'Accepted', rows(candidateDecay.acceptedCandidateIds), 'Offer extended'),
        evidenceSection('declined', 'Declined', rows(candidateDecay.declinedCandidateIds), 'Offer extended', 'reason'),
        evidenceSection('pending', 'Pending', rows(candidateDecay.pendingCandidateIds), 'Offer extended'),
        ...(closedIds.length ? [evidenceSection('closed', 'Closed without a decision on the offer (not in the rate)', rows(closedIds), 'Offer extended')] : []),
      ],
      note: 'A withdrawal date on the application on or after the offer, with no acceptance and the offer never resolved in the ATS, counts as a decline. An application withdrawn with no withdrawal date, or one dated before the offer, is closed without a decision.',
    });
  }, [openEvidence, rangeLabel, candidateDecay.acceptedCandidateIds, candidateDecay.declinedCandidateIds, candidateDecay.pendingCandidateIds, candidateDecay.closedCandidateIds, candidateById, lookup]);

  const openFillRate = useCallback(() => {
    openEvidence({
      title: 'Fill rate',
      subtitle: 'Pipeline velocity',
      description: `${reqDecay.totalFilled.toLocaleString()} of ${reqDecay.totalReqs.toLocaleString()} eligible requisitions filled. A requisition is filled when the ATS closed it as filled or it has a hire; one closed without a hire is not. Fill rate counts requisitions, not candidates. These requisitions in ${rangeLabel} are closed, or have been open at least 30 days as of today.`,
      sections: reqSections(reqDecay.reqIds ?? [], reqDecay.filledReqIds ?? []),
      note: REQ_NOTE,
    });
  }, [openEvidence, rangeLabel, reqDecay.reqIds, reqDecay.filledReqIds, reqDecay.totalFilled, reqDecay.totalReqs, reqSections]);

  const openDecayStart = useCallback(() => {
    const day = candidateDecay.decayStartDay;
    const before = candidateDecay.dataPoints.filter(dp => day === null || dp.minDays < day);
    const from = day === null ? [] : candidateDecay.dataPoints.filter(dp => dp.minDays >= day);
    const idsOf = (points: DecayDataPoint[]) => points.flatMap(dp => dp.candidateIds ?? []);
    openEvidence({
      title: 'Decay start',
      subtitle: 'Pipeline velocity',
      description: day === null
        ? `Decided offers extended in ${rangeLabel}; no bucket's accept rate fell far enough below the peak to mark a decay start.`
        : `Decided offers extended in ${rangeLabel}, split at day ${day} of the candidate's time in process — the first bucket whose accept rate falls below the peak.`,
      sections: day === null
        ? [evidenceSection('offers', 'Decided offers', evidenceRowsForIds(idsOf(before), candidateById, lookup, c => c.offer_extended_at), 'Offer extended')]
        : [
            evidenceSection('before', `Before day ${day}`, evidenceRowsForIds(idsOf(before), candidateById, lookup, c => c.offer_extended_at), 'Offer extended'),
            evidenceSection('from', `From day ${day}`, evidenceRowsForIds(idsOf(from), candidateById, lookup, c => c.offer_extended_at), 'Offer extended'),
          ],
      note: BUCKET_NOTE,
    });
  }, [openEvidence, rangeLabel, candidateDecay.decayStartDay, candidateDecay.dataPoints, candidateById, lookup]);

  const openCandidateBucket = useCallback((dp: DecayDataPoint) => {
    openEvidence({
      title: `Candidate decay · ${bucketLabel(dp.bucket)}`,
      subtitle: 'Pipeline velocity',
      description: `Decided offers extended in ${rangeLabel} to candidates ${bucketLabel(dp.bucket)} into their process: accepted, and declined.`,
      sections: offerSections(dp.candidateIds ?? [], dp.acceptedCandidateIds ?? []),
      note: BUCKET_NOTE,
    });
  }, [openEvidence, rangeLabel, offerSections]);

  const openReqBucket = useCallback((dp: DecayDataPoint) => {
    openEvidence({
      title: `Requisition decay · ${bucketLabel(dp.bucket)}`,
      subtitle: 'Pipeline velocity',
      description: `Requisitions in ${rangeLabel} open ${bucketLabel(dp.bucket)}, split by whether they filled; each table counts the candidates on the requisitions.`,
      sections: reqSections(dp.reqIds ?? [], dp.filledReqIds ?? []),
      note: REQ_NOTE,
    });
  }, [openEvidence, rangeLabel, reqSections]);

  /** The fast and slow cohorts: their requisitions, with the hires on them. */
  const openCohort = useCallback((title = 'Fast vs slow hires') => {
    if (!cohortComparison) return;
    const fastDays = Math.round(cohortComparison.fastHires.avgTimeToFill);
    const slowDays = Math.round(cohortComparison.slowHires.avgTimeToFill);
    const hiresOn = (ids: string[]) => evidenceRowsForIds(ids, candidateById, lookup, c => c.hired_at);
    const request: EvidenceRequest = {
      title,
      subtitle: 'Pipeline velocity',
      description: `The fastest and slowest quartiles of requisitions with a hire in ${rangeLabel}, by time to hire (application to hire, the fastest hire on each requisition); each table counts the hires on the requisitions.`,
      sections: [
        evidenceSection('fast', `Fast (${fastDays}d)`, hiresOn(cohortComparison.fastHires.hiredCandidateIds ?? []), 'Hired on', 'reqSummary'),
        evidenceSection('slow', `Slow (${slowDays}d)`, hiresOn(cohortComparison.slowHires.hiredCandidateIds ?? []), 'Hired on', 'reqSummary'),
      ],
      note: 'Each factor is measured on these requisitions and their process history.',
    };
    openEvidence(request);
  }, [cohortComparison, candidateById, lookup, rangeLabel, openEvidence]);

  const openLoadBucket = useCallback((row: LoadBucketRow) => {
    openEvidence({
      title: row.label,
      subtitle: 'Workload vs. hiring speed',
      description: `Hires in ${rangeLabel} whose recruiter had ${row.label} open on the hire date, with a measurable application-to-hire clock.`,
      sections: [evidenceSection('hires', 'Hires', evidenceRowsForIds(row.hireCandidateIds ?? [], candidateById, lookup, c => c.hired_at), 'Hired on')],
      note: 'A hire whose dates run backwards, or longer than a year, is excluded.',
    });
  }, [openEvidence, candidateById, lookup, rangeLabel]);

  // Open the insight drawer
  const handleViewEvidence = useCallback((insight: VelocityInsight) => {
    setSelectedInsight(insight);
    setEvidenceDrawerOpen(true);
  }, []);

  // Close evidence drawer
  const handleCloseEvidence = useCallback(() => {
    setEvidenceDrawerOpen(false);
    setSelectedInsight(null);
  }, []);

  // Load vs Performance analysis - tests "do recruiters hire faster with fewer reqs?"
  // Hires dated in the master date range, on the candidates every master
  // filter keeps: the loaded rows are whatever the admin data window kept,
  // which is not a period or a scope anyone chose. Workload still counts
  // each recruiter's every req, in scope or not.
  const loadVsPerformance = useMemo((): LoadVsPerformanceResult | null => {
    if (!requisitions?.length || !candidates?.length) return null;
    const reqById = new Map(requisitions.map(r => [r.req_id, r]));
    const inScope = filters ? candidates.filter(c => candidateMatchesFilters(c, reqById.get(c.req_id), filters)) : candidates;
    return analyzeLoadVsPerformance(requisitions, inScope, filters?.dateRange ?? null);
  }, [requisitions, candidates, filters]);

  // Fast vs Slow cohort table: controlled sort, default highest impact first
  const [cohortSortColumn, setCohortSortColumn] = useState<string>('impactLevel');
  const [cohortSortDirection, setCohortSortDirection] = useState<SortDirection>('desc');

  const cohortRows = useMemo<CohortFactorRow[]>(() => {
    const factors = cohortComparison?.factors ?? [];
    const rows = factors.slice(0, 5).map((factor, idx): CohortFactorRow => ({
      ...factor,
      rowKey: `${idx}-${factor.factor}`,
    }));
    return rows.sort((a, b) =>
      compareSortValues(
        getCohortSortValue(a, cohortSortColumn),
        getCohortSortValue(b, cohortSortColumn),
        cohortSortDirection
      )
    );
  }, [cohortComparison, cohortSortColumn, cohortSortDirection]);

  const cohortColumns = useMemo<DataTableColumn<CohortFactorRow>[]>(() => {
    const fastDays = cohortComparison ? Math.round(cohortComparison.fastHires.avgTimeToFill) : 0;
    const slowDays = cohortComparison ? Math.round(cohortComparison.slowHires.avgTimeToFill) : 0;
    return [
      // The headers name the cohorts; the values stay plain, because a
      // factor where the slow cohort's number is higher is not always worse.
      {
        key: 'factor',
        header: 'Factor',
        sortable: true,
        cellClass: 'text-sm text-foreground',
        render: (row) => factorLabel(row.factor),
      },
      {
        key: 'fastHiresValue',
        header: `Fast (${fastDays}d)`,
        sortable: true,
        align: 'right',
        cellClass: 'text-sm text-foreground tabular-nums',
        render: (row) => <FactorCell value={row.fastHiresValue} unit={row.unit} coverage={row.fastCoverage} />,
      },
      {
        key: 'slowHiresValue',
        header: `Slow (${slowDays}d)`,
        sortable: true,
        align: 'right',
        cellClass: 'text-sm text-foreground tabular-nums',
        render: (row) => <FactorCell value={row.slowHiresValue} unit={row.unit} coverage={row.slowCoverage} />,
      },
      {
        key: 'impactLevel',
        header: 'Impact',
        sortable: true,
        align: 'right',
        render: (row) => <Badge tone={IMPACT_TONE[row.impactLevel]}>{IMPACT_LABEL[row.impactLevel]}</Badge>,
      },
    ];
  }, [cohortComparison]);

  // Workload vs Hiring Speed table: controlled sort, default lowest load first (service order)
  const [loadSortColumn, setLoadSortColumn] = useState<string>('label');
  const [loadSortDirection, setLoadSortDirection] = useState<SortDirection>('asc');

  const loadRows = useMemo<LoadBucketRow[]>(() => {
    const buckets = loadVsPerformance?.buckets ?? [];
    const rows = buckets.map((bucket, loadIndex): LoadBucketRow => ({ ...bucket, loadIndex }));
    return rows.sort((a, b) =>
      compareSortValues(
        getLoadSortValue(a, loadSortColumn),
        getLoadSortValue(b, loadSortColumn),
        loadSortDirection
      )
    );
  }, [loadVsPerformance, loadSortColumn, loadSortDirection]);

  const loadColumns = useMemo<DataTableColumn<LoadBucketRow>[]>(() => {
    const buckets = loadVsPerformance?.buckets ?? [];
    const baselineMedian = buckets[0]?.medianTimeToHire ?? null;
    const lastIndex = buckets.length - 1;
    return [
      {
        key: 'label',
        header: 'Concurrent reqs',
        sortable: true,
        cellClass: 'text-sm text-foreground font-medium',
        render: (row) => row.label,
      },
      {
        key: 'medianTimeToHire',
        header: 'Median time to hire',
        sortable: true,
        align: 'right',
        cellClass: 'text-sm tabular-nums',
        render: (row) =>
          row.medianTimeToHire !== null ? (
            <span className={
              row.loadIndex === 0 ? 'text-success' :
              row.loadIndex === lastIndex && row.medianTimeToHire && baselineMedian &&
              row.medianTimeToHire > baselineMedian * 1.2 ? 'text-destructive' :
              'text-foreground'
            }>
              {row.medianTimeToHire.toFixed(0)}d
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        key: 'avgTimeToHire',
        header: 'Avg time to hire',
        sortable: true,
        align: 'right',
        cellClass: 'text-sm tabular-nums text-muted-foreground',
        render: (row) => (row.avgTimeToHire !== null ? `${row.avgTimeToHire.toFixed(0)}d` : '—'),
      },
      {
        key: 'hireCount',
        header: 'Hires',
        sortable: true,
        align: 'right',
        cellClass: 'text-sm tabular-nums text-muted-foreground',
        render: (row) => (row.hireCount > 0 ? row.hireCount : '—'),
      },
      {
        key: 'visual',
        header: 'Median vs 60 days',
        cellClass: 'text-xs',
        render: (row) =>
          row.medianTimeToHire !== null && row.hireCount >= 3 ? (
            <div className="flex items-center gap-2">
              <div className="flex-1 h-2 bg-muted rounded-full overflow-hidden max-w-[100px]">
                <div
                  className={`h-full rounded-full ${
                    row.loadIndex === 0 ? 'bg-success' :
                    row.medianTimeToHire > (baselineMedian || 30) * 1.2 ? 'bg-destructive' :
                    'bg-primary'
                  }`}
                  style={{ width: `${Math.min((row.medianTimeToHire / 60) * 100, 100)}%` }}
                />
              </div>
            </div>
          ) : null,
      },
    ];
  }, [loadVsPerformance]);

  // "So what?" copilot — register fact pack for this page
  const soWhatFactPack = useMemo<PageFactPack | null>(() => {
    if (!metrics) return null;
    const data = {
      kpis: {
        median_ttf: reqDecay.medianDaysToFill,
        // Accepted over decided (the Offers page's rate), gated on its own denominator.
        accept_rate: candidateDecay.overallAcceptanceRate !== null &&
          candidateDecay.totalAccepted + (candidateDecay.totalDeclined ?? 0) >= MIN_DENOM_FOR_PASS_RATE
          ? acceptRatePoints(candidateDecay.overallAcceptanceRate)
          : null,
        fill_rate: reqDecay.totalReqs >= MIN_DENOM_FOR_PASS_RATE
          ? Math.round(reqDecay.overallFillRate * 100)
          : null,
        decay_start_day: candidateDecay.decayStartDay,
      },
      candidate_decay: candidateDecay.dataPoints.slice(0, 6).map(dp => ({
        bucket: dp.bucket,
        rate: Math.round(dp.rate * 100),
        count: dp.count,
      })),
      req_decay: reqDecay.dataPoints.slice(0, 6).map(dp => ({
        bucket: dp.bucket,
        rate: Math.round(dp.rate * 100),
        count: dp.count,
      })),
      // The cohorts are requisitions ranked by time to hire (application to
      // hire, the fastest hire on each), each with its own hires.
      cohort: cohortComparison ? {
        fast_avg_days_to_hire: Math.round(cohortComparison.fastHires.avgTimeToFill),
        fast_reqs: cohortComparison.fastHires.count,
        fast_hires: cohortComparison.fastHires.hiredCandidateIds?.length ?? 0,
        slow_avg_days_to_hire: Math.round(cohortComparison.slowHires.avgTimeToFill),
        slow_reqs: cohortComparison.slowHires.count,
        slow_hires: cohortComparison.slowHires.hiredCandidateIds?.length ?? 0,
      } : null,
      insights_count: insights?.length ?? 0,
    };
    return {
      page_id: 'diagnose-velocity',
      page_label: 'Velocity',
      generated_at: new Date().toISOString(),
      data,
      valid_key_paths: collectKeyPaths(data),
      filter_context: {
        date_range: filters?.dateRange ? {
          start: filters.dateRange.startDate.toISOString(),
          end: filters.dateRange.endDate.toISOString(),
        } : undefined,
        recruiters: filters?.recruiterIds,
        functions: filters?.functions,
      },
      data_quality: reqDecay.totalReqs > 20 ? 'HIGH' : reqDecay.totalReqs > 5 ? 'MEDIUM' : 'LOW',
      sample_sizes: {
        requisitions: reqDecay.totalReqs,
        offers: candidateDecay.totalOffers,
      },
    };
  }, [metrics, candidateDecay, reqDecay, cohortComparison, insights, filters]);
  useSoWhatRegister(soWhatFactPack);

  // KPI tiles: the same gates the tiles have always used, named once. Each
  // rate is gated on its own denominator: the accept rate on decided offers,
  // the decay on the decided offers with a time in process.
  const ttfKnown = reqDecay.totalFilled >= MIN_DENOM_FOR_PASS_RATE && reqDecay.medianDaysToFill !== null;
  const ttfHireCount = reqDecay.ttfCandidateIds?.length ?? 0;
  const offersDeclined = candidateDecay.totalDeclined ?? 0;
  const offersPending = candidateDecay.totalPending ?? 0;
  const offersClosed = candidateDecay.totalClosed ?? 0;
  const offersDecided = candidateDecay.totalAccepted + offersDeclined;
  const fillKnown = reqDecay.totalReqs >= MIN_DENOM_FOR_PASS_RATE;
  // Day 0 is a real decay point (the first bucket is already below the peak),
  // so the test is `!== null`, never truthiness.
  const decayDay = decaySample >= MIN_OFFERS_FOR_DECAY ? candidateDecay.decayStartDay : null;
  const decayBucketLabel = decayDay === null
    ? null
    : candidateDecay.dataPoints.find(dp => dp.minDays === decayDay)?.bucket ?? null;
  // Offers in range that no decay bucket holds, by why: the chart's empty
  // state names them rather than claim there are no offers (a window where
  // every offer is still pending once read "There are no offers").
  const decidedWithoutTime = Math.max(0, offersDecided - decaySample);
  const unplottedOffers = [
    decidedWithoutTime > 0 ? `${decidedWithoutTime.toLocaleString()} decided with no application or first-contact date on or before the offer` : null,
    offersPending > 0 ? `${offersPending.toLocaleString()} still pending` : null,
    offersClosed > 0 ? `${offersClosed.toLocaleString()} closed, no decision` : null,
  ].filter(Boolean).join(' · ');

  // Format chart data
  const candidateChartData = candidateDecay.dataPoints
    .filter(dp => dp.count > 0)
    .map(dp => ({
      name: dp.bucket,
      rate: Math.round(dp.rate * 100),
      count: dp.count,
      minDays: dp.minDays
    }));

  const reqChartData = reqDecay.dataPoints
    .filter(dp => dp.count > 0)
    .map(dp => ({
      name: dp.bucket,
      rate: Math.round(dp.rate * 100),
      count: dp.count,
      minDays: dp.minDays
    }));

  return (
    <div>
      {/* Page Header */}
      <SubViewHeader
        title="Velocity"
        related={relatedPages('diagnose:velocity')}
        navId="diagnose:velocity"
        helpContent={VELOCITY_PAGE_HELP}
      />

      {/* Key metrics. Each tile opens the rows it was counted from, and its
          subtitle is the population it counts (what the metric is, is in the
          tile's help). The offer accept rate itself lives on the Offers page;
          the line under the tiles points there. */}
      <MobileKpiGrid mobileVisible={3} desktopCols="md:grid-cols-3 md:gap-3" className="mb-4">
        <KPICardV2
          label="Median time to fill"
          helpText={VELOCITY_TILE_HELP.medianTimeToFill}
          value={ttfKnown ? `${reqDecay.medianDaysToFill}d` : NA}
          subtitle={ttfKnown
            ? (reqDecay.ttfHiresInRange ?? 0) > ttfHireCount
              // X of Y hires measured, and why the rest are out (the drawer's note).
              ? `${ttfHireCount.toLocaleString()} of ${(reqDecay.ttfHiresInRange ?? 0).toLocaleString()} hires measured`
              : `${ttfHireCount.toLocaleString()} ${ttfHireCount === 1 ? 'hire' : 'hires'}`
            : reqDecay.medianDaysToFill === null
              ? 'No hires in range on a req with an open date'
              : `${reqDecay.totalFilled.toLocaleString()} filled reqs, too few to call`}
          onClick={openTimeToFill}
        />
        <KPICardV2
          label="Fill rate"
          helpText={VELOCITY_TILE_HELP.fillRate}
          value={fillKnown ? `${Math.round(reqDecay.overallFillRate * 100)}%` : NA}
          // Which reqs count changes the denominator, so the scope stays.
          subtitle={reqDecay.totalReqs === 0
            ? 'No eligible reqs in range (closed, or open 30+ days as of today)'
            : `${reqDecay.totalFilled.toLocaleString()} of ${reqDecay.totalReqs.toLocaleString()} reqs filled · closed or open 30+ days${fillKnown ? '' : ' · too few to call'}`}
          onClick={openFillRate}
        />
        <KPICardV2
          label="Decay start"
          helpText={VELOCITY_TILE_HELP.decayStart}
          value={decayDay === null ? NA : decayDay === 0 ? 'First day' : `Day ${decayDay}`}
          subtitle={decayDay !== null
            ? `Accept rate below its peak from ${decayBucketLabel !== null ? bucketLabel(decayBucketLabel) : `day ${decayDay}`} in process`
            : decaySample < MIN_OFFERS_FOR_DECAY
              ? `${decaySampleLabel(decaySample)}, ${MIN_OFFERS_FOR_DECAY} needed`
              : 'No drop below the peak accept rate'}
          onClick={openDecayStart}
        />
      </MobileKpiGrid>
      <div className="mb-4">
        <MovedToPageLine navId="diagnose:offers" lead="The offer accept rate lives on" />
      </div>

      {/* AI Copilot Panel - P0 insights first */}
      {requisitions && candidates && events && filters && (
        <AnimatedEntry>
          <VelocityCopilotPanelV2
            metrics={metrics}
            requisitions={requisitions}
            candidates={candidates}
            events={events}
            filters={filters}
            aiConfig={aiConfig}
            onAddToActionQueue={onAddToActionQueue}
            onViewEvidence={handleViewEvidence}
            stageMapping={config?.stageMapping}
            onInsightsChange={setCopilotInsights}
          />
        </AnimatedEntry>
      )}

      {/* Limited Data Banner */}
      <LimitedDataBanner sections={limitedDataSections} />

      {/* The analysis the subtitle promises, open on arrival: the decay curves,
          the cohorts and workload. */}
      <AnimatedEntry>
      <div className="mb-4 space-y-4">
        {/* Pipeline health is the Overview's card; it is not repeated here. */}
        <MovedToPageLine navId="diagnose:overview" lead="Pipeline health lives on" />

        {/* Decay Curves */}
        <div>
          <SectionHeaderV2 title="Decay analysis" help={VELOCITY_PANEL_HELP.decayAnalysis} />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* Candidate Decay Curve. The line under the title says what the
                bars measure (the chart's key); how to read them is in its help. */}
            <div className="glass-panel glass-chart p-3 h-full min-w-0">
              <div className="mb-2">
                <PanelTitle>Candidate decay</PanelTitle>
                <p className="text-muted-foreground text-xs">Accept rate by days in process</p>
              </div>
              {candidateChartData.length > 0 ? (
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart data={candidateChartData} margin={{ top: 10, right: 10, left: -10, bottom: 5 }}>
                    <CartesianGrid {...CHART_GRID_PROPS} />
                    <XAxis {...CHART_AXIS_PROPS} dataKey="name" tickFormatter={bucketLabel} tick={{ ...CHART_AXIS_PROPS.tick, fontSize: 11 }} angle={isMobile ? -20 : 0} textAnchor={isMobile ? 'end' : 'middle'} height={isMobile ? 50 : 30} />
                    <YAxis {...CHART_AXIS_PROPS} domain={[0, 100]} tick={{ ...CHART_AXIS_PROPS.tick, fontSize: 11 }} tickFormatter={(v) => `${v}%`} />
                    <Tooltip content={({ active, payload }) => {
                      if (!active || !payload?.[0]) return null;
                      const d = payload[0].payload;
                      return (
                        <div className="recharts-default-tooltip p-2 text-xs">
                          <div className="text-foreground font-semibold">{bucketLabel(d.name)}</div>
                          <div style={{ color: getDecayColor(d.rate / 100) }}>{d.rate}% accept</div>
                          <div className="text-muted-foreground">{d.count} decided offers</div>
                        </div>
                      );
                    }} />
                    {decayDay !== null && (
                      <ReferenceLine x={candidateChartData.find(d => d.minDays >= decayDay)?.name} stroke={STATUS_COLORS.critical} strokeDasharray="5 5" />
                    )}
                    <Bar
                      dataKey="rate"
                      radius={[2, 2, 0, 0]}
                      className="cursor-pointer"
                      onClick={(entry) => {
                        const name = (entry.payload as { name?: string } | undefined)?.name;
                        const dp = candidateDecay.dataPoints.find(d => d.bucket === name);
                        if (dp) openCandidateBucket(dp);
                      }}
                    >
                      {candidateChartData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={getDecayColor(entry.rate / 100)} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              ) : computing ? (
                <ChartSkeletonV2 height={200} bars={4} />
              ) : candidateDecay.totalOffers === 0 ? (
                <div className="text-center py-6">
                  <EmptyStateTitle className="text-sm">No offer data</EmptyStateTitle>
                  <p className="text-xs text-muted-foreground">
                    There are no offers in this date range to plot.
                  </p>
                </div>
              ) : (
                // Offers exist, but none is decided with a known time in
                // process: say where they are, and open them.
                <div className="text-center py-6">
                  <EmptyStateTitle className="text-sm">No decided offers with a known time in process</EmptyStateTitle>
                  <button
                    type="button"
                    onClick={openAcceptRate}
                    className={BUCKET_CHIP}
                  >
                    {candidateDecay.totalOffers.toLocaleString()} {candidateDecay.totalOffers === 1 ? 'offer' : 'offers'} extended in range: {unplottedOffers}
                  </button>
                </div>
              )}
              {candidateChartData.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {candidateDecay.dataPoints.filter(dp => dp.count > 0).map(dp => (
                    <button
                      key={dp.bucket}
                      type="button"
                      onClick={() => openCandidateBucket(dp)}
                      aria-label={`Open the ${dp.count} decided offers to candidates ${bucketLabel(dp.bucket)} in process`}
                      className={BUCKET_CHIP}
                    >
                      <span>{bucketLabel(dp.bucket)}</span>
                      <span className="tabular-nums text-foreground">{dp.count}</span>
                    </button>
                  ))}
                </div>
              )}
              <ChartHelp text={`Each bar is the accept rate of decided offers (accepted over accepted plus declined), by the candidate's days in process when the offer went out. Pending offers are in no bar. Declining bars = candidate interest decay. Aim to extend offers before the decay starts. ${isMobile ? 'Tap' : 'Click'} a bar to open its offers.`} />
            </div>

            {/* Req Decay Curve */}
            <div className="glass-panel glass-chart p-3 h-full min-w-0">
              <div className="mb-2">
                <PanelTitle>Requisition decay</PanelTitle>
                <p className="text-muted-foreground text-xs">Fill rate by days open</p>
              </div>
              {reqChartData.length > 0 ? (
                <ResponsiveContainer width="100%" height={200}>
                  <AreaChart
                    data={reqChartData}
                    margin={{ top: 10, right: 10, left: -10, bottom: 5 }}
                    className="cursor-pointer"
                    onClick={(state) => {
                      const index = state?.activeTooltipIndex;
                      const name = typeof index === 'number' ? reqChartData[index]?.name : undefined;
                      const dp = reqDecay.dataPoints.find(d => d.bucket === name);
                      if (dp) openReqBucket(dp);
                    }}
                  >
                    <defs>
                      <linearGradient id="fillGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="hsl(var(--success))" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="hsl(var(--success))" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid {...CHART_GRID_PROPS} />
                    {/* Six bands: level 11px labels collide in the two-up layout (1024-1280), so they stay tilted at every width. */}
                    <XAxis {...CHART_AXIS_PROPS} dataKey="name" tickFormatter={bucketLabel} tick={{ ...CHART_AXIS_PROPS.tick, fontSize: 11 }} angle={-20} textAnchor="end" height={50} />
                    <YAxis {...CHART_AXIS_PROPS} domain={[0, 100]} tick={{ ...CHART_AXIS_PROPS.tick, fontSize: 11 }} tickFormatter={(v) => `${v}%`} />
                    <Tooltip content={({ active, payload }) => {
                      if (!active || !payload?.[0]) return null;
                      const d = payload[0].payload;
                      return (
                        <div className="recharts-default-tooltip p-2 text-xs">
                          <div className="text-foreground font-semibold">{bucketLabel(d.name)}</div>
                          <div className="text-accent">{d.rate}% fill rate</div>
                          <div className="text-muted-foreground">{d.count} reqs</div>
                        </div>
                      );
                    }} />
                    <ReferenceLine y={Math.round(reqDecay.overallFillRate * 100)} stroke={STATUS_COLORS.neutral} strokeDasharray="3 3" />
                    <Area type="monotone" dataKey="rate" stroke="hsl(var(--success))" strokeWidth={2} fill="url(#fillGradient)" activeDot={{ r: 4 }} />
                  </AreaChart>
                </ResponsiveContainer>
              ) : computing ? (
                <ChartSkeletonV2 height={200} bars={4} />
              ) : (
                <div className="text-center py-6">
                  <EmptyStateTitle className="text-sm">No requisition data</EmptyStateTitle>
                  <p className="text-xs text-muted-foreground">
                    There are no requisitions in this date range to plot.
                  </p>
                </div>
              )}
              {reqChartData.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {reqDecay.dataPoints.filter(dp => dp.count > 0).map(dp => (
                    <button
                      key={dp.bucket}
                      type="button"
                      onClick={() => openReqBucket(dp)}
                      aria-label={`Open the ${dp.count} requisitions open ${bucketLabel(dp.bucket)}`}
                      className={BUCKET_CHIP}
                    >
                      <span>{bucketLabel(dp.bucket)}</span>
                      <span className="tabular-nums text-foreground">{dp.count}</span>
                    </button>
                  ))}
                </div>
              )}
              <ChartHelp text={`Shows fill rate by days open. Declining curve = longer-open reqs are harder to fill. Consider interventions for stale reqs. ${isMobile ? 'Tap' : 'Click'} a point to open its requisitions.`} />
            </div>
          </div>
        </div>

        {/* Fast vs Slow Cohort */}
        {metrics.cohortComparison && (metrics.cohortComparison.fastHires.count > 0 || metrics.cohortComparison.slowHires.count > 0) && (
          <div>
            <SectionHeaderV2
              title="Fast vs slow hires"
              help={VELOCITY_PANEL_HELP.fastVsSlow}
              // The two cohorts and their sizes; how a req's time to hire is
              // taken is in the page's help.
              subtitle={`Fastest 25% of reqs (${cohortSizeLabel(metrics.cohortComparison.fastHires)}) against slowest 25% (${cohortSizeLabel(metrics.cohortComparison.slowHires)})`}
            />
            <div className="glass-panel p-0 overflow-hidden">
              <DataTableV2<CohortFactorRow>
                columns={cohortColumns}
                data={cohortRows}
                keyExtractor={(row) => row.rowKey}
                onRowClick={(row) => openCohort(factorLabel(row.factor))}
                sortColumn={cohortSortColumn}
                sortDirection={cohortSortDirection}
                onSort={(col, dir) => { setCohortSortColumn(col); setCohortSortDirection(dir); }}
                fixedLayout={false}
                mobileCards={{
                  titleKey: 'factor',
                  badgeKey: 'impactLevel',
                  primaryKeys: ['fastHiresValue', 'slowHiresValue'],
                }}
                minWidth="560px"
                caption="Fast vs slow hire factors"
              />
            </div>
          </div>
        )}

        {/* Load vs Performance: too few hires to read says so rather than vanishing. */}
        {loadVsPerformance && loadVsPerformance.sampleSize < 10 && (
          <div>
            <SectionHeaderV2
              title="Workload vs hiring speed"
              help={VELOCITY_PANEL_HELP.workload}
              subtitle={`Fewer than 10 hires in ${rangeLabel} have a measurable application-to-hire time, too few to compare workloads. Widen the date range.`}
            />
          </div>
        )}
        {loadVsPerformance && loadVsPerformance.sampleSize >= 10 && (
          <div>
            <SectionHeaderV2 title="Workload vs hiring speed" help={VELOCITY_PANEL_HELP.workload} />
            <div className="glass-panel p-4">
              {/* Insight Banner */}
              {/* The finding leads the panel as plain text: the icon carries
                  the direction, so it needs no tinted box inside the card.
                  Only a slower-when-busier finding carries figures under it;
                  the other two sentences only restated the finding. */}
              <div className="mb-3 flex items-start gap-2">
                {loadVsPerformance.correlation.direction === 'positive' ? (
                  <AlertTriangle className="w-4 h-4 text-warning mt-0.5" />
                ) : loadVsPerformance.correlation.direction === 'negative' ? (
                  <RefreshCw className="w-4 h-4 text-accent mt-0.5" />
                ) : (
                  <Minus className="w-4 h-4 text-muted-foreground mt-0.5" />
                )}
                <div>
                  <div className="font-medium text-foreground text-sm">
                    {loadVsPerformance.correlation.strength === 'none' ? 'Too few hires per workload group to compare' :
                     loadVsPerformance.correlation.direction === 'positive' ? 'Higher workload correlates with slower hiring' :
                     loadVsPerformance.correlation.direction === 'negative' ? 'Higher workload correlates with faster hiring' :
                     'No significant correlation found'}
                  </div>
                  {loadVsPerformance.correlation.direction === 'positive' && (
                    <div className="text-muted-foreground text-xs mt-1">
                      {loadVsPerformance.insight}
                    </div>
                  )}
                </div>
              </div>

              {/* Buckets Table */}
              <DataTableV2<LoadBucketRow>
                columns={loadColumns}
                data={loadRows}
                keyExtractor={(row) => row.label}
                onRowClick={openLoadBucket}
                sortColumn={loadSortColumn}
                sortDirection={loadSortDirection}
                onSort={(col, dir) => { setLoadSortColumn(col); setLoadSortDirection(dir); }}
                fixedLayout={false}
                mobileCards={{
                  titleKey: 'label',
                  primaryKeys: ['medianTimeToHire', 'avgTimeToHire', 'hireCount'],
                }}
                minWidth="600px"
                caption="Median time to hire by recruiter workload"
              />
              {/* The method is in the page's help. */}
            </div>
          </div>
        )}

        {/* What-if Simulator CTA */}
        <div className="glass-panel p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <PanelTitle>What-if analysis</PanelTitle>
          <a href="/plan/scenarios" className={`${BUTTON.secondary} no-underline`}>
            Open scenarios
            <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          </a>
        </div>
      </div>
      </AnimatedEntry>

      {/* Evidence Drawer */}
      {retainedEvidence && (
        <GlassDrawer
          open={evidenceDrawerOpen}
          title={retainedEvidence.insight.title}
          subtitle="Velocity insight"
          description="The evidence behind this insight, and what to do about it."
          onClose={handleCloseEvidence}
          size="md"
        >
          <EvidenceDrawerContent
            insight={retainedEvidence.insight}
            metrics={retainedEvidence.metrics}
            onOpenCandidateBucket={openCandidateBucket}
            onOpenReqBucket={openReqBucket}
            onOpenCohort={() => openCohort()}
          />
        </GlassDrawer>
      )}
    </div>
  );
}

// Backwards-compatible alias
export const VelocityInsightsTab = VelocityInsightsTabV2;

export default VelocityInsightsTabV2;
