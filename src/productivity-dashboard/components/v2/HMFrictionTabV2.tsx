'use client';

// HMFrictionTabV2 - V0 Design Language
// Hiring Manager Latency Analysis with Time Tax metrics

import React, { useState, useMemo, useCallback } from 'react';
import { HM_FRICTION_TILE_HELP } from './kpiTileHelp';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  ScatterChart, Scatter, ZAxis, ReferenceLine
} from 'recharts';
import {
  AlertTriangle,
  ChevronDown, ChevronRight, Download, Info
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { SubViewHeader } from './SubViewHeader';
import { AnimatedEntry } from './AnimatedEntry';
import { KPICardV2 } from './KPICardV2';
import { LabelTitle } from './HeadingsV2';
import { EmptyStateV2 } from './EmptyStateV2';
import { ChartSkeletonV2 } from './ChartSkeletonV2';
import { useMetricsReadiness } from '../../hooks/useMetricsReadiness';
import { DataTableV2, type DataTableColumn } from './table';
import {
  HM_WEIGHT_BANDS, HMViewPicker, HMWeightMark, HMWeightValue, hmWeightDefaultNotes,
  timeTaxGapKind, timeTaxGaps, timeTaxGapSummary, type TimeTaxGapKind,
} from './hmShared';
import { SectionHeaderV2 } from './SectionHeaderV2';
import { MobileKpiGrid } from './MobileKpiGrid';
import { MobileSection } from './MobileSection';
import { Button, InfoTip } from '../common/controls';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useMask } from '../../contexts/DataMaskingContext';
import { useChartScale, ScaleToggle } from '../../hooks/useChartScale';
import { MIN_SAMPLE } from '../../services/expectedHiresService';
import { useSoWhatRegister } from '../../hooks/useSoWhat';
import type { PageFactPack } from '../../types/soWhatTypes';
import { collectKeyPaths } from '../../services/soWhatScrubber';
import { HiringManagerFriction, HMTimeComposition, matchesDimensionFilter } from '../../types';
import { exportHMFrictionCSV } from '../../services';
import { completedWaitMedians, medianHours, cycleHoursFromComposition, STAGE_TIME_LIMIT_HOURS } from '../../services/complexityScoring';
import { HMTimeTaxEvidenceDrawer } from './hm-friction/HMTimeTaxEvidenceDrawer';
import { useRetainedOverlayValue } from '../common/overlay/useRetainedOverlayValue';
import { useIsMobile } from '../../hooks/useIsMobile';
import { NA, formatDateRange, formatLatency, formatWaitHours, sentenceStart } from './format';
import { useEvidence } from './evidence';
import { evidenceLookup, evidenceSection } from '../../services/evidenceRows';
import type { EvidenceSectionSpec } from '../../types/evidence';
import type { HMWaitObservation } from '../../types';
import {
  getChartColor,
  getHiringCycleColors,
  useChartDefaults,
  CHART_AXIS_PROPS,
  CHART_GRID_PROPS,
} from '../../services/chartTheme';
import { relatedPages } from './pageMeta';
import { HM_FRICTION_PAGE_HELP } from '../../help/pageHelp';
import { HM_LATENCY_BANDS, TIME_TAX_BANDS } from './hm-friction/hmFrictionBands';
import { EntityLink } from './common/EntityLink';
import { waitRow } from './hiring-manager/hmWaitRows';
import { personLineProps, useReportingLinesOn } from './common/personLine';

/**
 * A time tax reading. Null means an input is missing — no timed stage move to
 * build the cycle from, or a feedback or decision wait never measured — and
 * renders as an em dash, never 0%, with the missing inputs in its tooltip.
 */
function TimeTaxValue({ f }: { f: HiringManagerFriction }) {
  const percent = f.composition.timeTaxPercent;
  if (percent === null) {
    const gaps = timeTaxGaps(f);
    const why = `Time tax not measured: ${gaps.length > 0 ? gaps.join('; ') : 'no cycle to measure against'}`;
    return <span className="text-muted-foreground" title={why}>{NA}</span>;
  }
  return (
    <span className={percent > TIME_TAX_BANDS.red ? 'text-destructive font-bold' : percent > TIME_TAX_BANDS.amber ? 'text-warning' : ''}>
      {percent}%
    </span>
  );
}

/**
 * Collapsible weight legend. Rendered straight from `HM_WEIGHT_BANDS` with
 * `HMWeightMark`, the same table and mark every weight cell uses, so the
 * legend and the cells under it can never disagree.
 */
function WeightLegendV2({ minLoops }: { minLoops: number }) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="mt-4">
      <button
        type="button"
        aria-expanded={isOpen}
        className="glass-panel w-full flex items-center gap-2 min-h-[44px] px-4 py-3 text-sm text-left text-muted-foreground hover:text-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        onClick={() => setIsOpen(!isOpen)}
      >
        {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        <Info className="w-4 h-4" />
        <span>Understanding HM weight</span>
      </button>
      {isOpen && (
        <div className="bg-muted/30 border border-border/50 rounded-lg mt-2 p-4">
          <p className="text-sm text-muted-foreground mb-3">
            HM weight measures how a hiring manager's decision speed compares to the median.
            It affects the complexity score of their requisitions:
          </p>
          <div className="flex flex-wrap gap-3">
            {[...HM_WEIGHT_BANDS].reverse().map(band => (
              <div key={band.label} className="flex items-center gap-2">
                <HMWeightMark variant={band.variant}>{band.label}</HMWeightMark>
                <span className="text-sm text-muted-foreground">{band.description}</span>
              </div>
            ))}
          </div>
          <p className="text-sm text-muted-foreground mt-3 mb-1">
            A grey weight marked “default” is the default 1.00x, not a reading. A hiring manager gets it for any of these:
          </p>
          <ul className="list-disc pl-5 text-sm text-muted-foreground space-y-0.5">
            {hmWeightDefaultNotes(minLoops).map(note => (
              <li key={note}>{note.charAt(0).toUpperCase() + note.slice(1)}</li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground mt-3">
            A grey weight followed by a count of decisions is a reading from fewer than {MIN_SAMPLE} decisions: too few to call a pattern.
          </p>
        </div>
      )}
    </div>
  );
}

/** One empty state for every panel on this tab: one icon size, one heading, one sentence. */
function HMEmptyState({
  icon: Icon = AlertTriangle,
  title,
  body,
}: {
  icon?: LucideIcon;
  title: string;
  body: string;
}) {
  return (
    <EmptyStateV2 icon={Icon} title={title} description={body} />
  );
}

/** Rows per page of the all-hiring-managers table. */
const ALL_HM_PAGE_SIZE = 25;

/** Row identity and accessible name shared by every HM table on this tab. */
const hmKey = (f: HiringManagerFriction) => f.hmId;
const evidenceRowLabel = (f: HiringManagerFriction) => `Show why ${f.hmName} adds time tax`;

/** The HM name cell: truncated, with the full name available on hover. */
function hmNameCell(f: HiringManagerFriction, linesOn: boolean) {
  return (
    <span className="block max-w-[180px] truncate text-sm font-medium text-foreground" title={f.hmName} {...personLineProps(f.hmId, linesOn)}>
      {f.hmName}
    </span>
  );
}

/**
 * The same cell on the page's own tables, where the name opens that hiring
 * manager's page (the row still opens their waits). Tables inside the
 * evidence drawer keep the plain cell: the drawer stays open over a page
 * a link opens.
 */
function hmNameLinkCell(f: HiringManagerFriction) {
  return (
    <span className="block max-w-[180px] truncate text-sm font-medium text-foreground" title={f.hmName}>
      <EntityLink kind="hm" id={f.hmId} from="HM friction">{f.hmName}</EntityLink>
    </span>
  );
}

/**
 * How to read a chart on a phone: the "?" on the fold's title row
 * (MobileSection headerExtra), the same text the desktop header's `help`
 * shows. It opens on a tap, so its sentences say tap, not click.
 */
function ChartHelp({ text, label, phone = false }: { text: string; label: string; phone?: boolean }) {
  return <InfoTip content={<p className="text-xs">{phone ? text.replace(/\bClick\b/g, 'Tap') : text}</p>} label={label} />;
}

const STAGE_LIMIT_DAYS = STAGE_TIME_LIMIT_HOURS / 24;
const CYCLE_HELP = `Median time each hiring manager’s candidates spend at each step. Sourcing: lead or application to screen. Screening: screen to HM screen. HM review: HM screen to onsite. Interview: onsite and final. Feedback wait: interview to scorecard. Decision wait: last interview to offer or rejection. A stage is timed when it lasted between an hour and ${STAGE_LIMIT_DAYS} days. Time tax is the feedback and decision wait as a share of the whole cycle, so it needs both waits and a timed stage. A step with no measured move is left out; a manager with no timed stage shows a bar of waits only, with no cycle or time tax. Bars rank by length. Click a bar for the candidates behind it.`;
const DECAY_HELP = 'One dot per hiring manager with both waits measured: median feedback plus median decision wait across, the offer accept rate up. Bigger dots interviewed more candidates. Top left is best: quick decisions, offers accepted. The dashed line averages every hiring manager with an offer, dot or not. Click a dot for that manager’s candidates.';
const HEATMAP_HELP = `Median feedback and decision wait per hiring manager, with the number of waits behind each. Green: feedback within ${HM_LATENCY_BANDS.feedback.fast}h, decision within ${HM_LATENCY_BANDS.decision.fast}h. Amber: feedback within ${HM_LATENCY_BANDS.feedback.slow}h, decision within ${HM_LATENCY_BANDS.decision.slow}h. Red: longer. Grey: fewer than ${MIN_SAMPLE} waits, too few to call a pattern. Total wait adds the two medians; a manager missing either has no total. The ten longest are listed: a manager with no total comes after those with one, longest measured wait first. Click a row for the candidates behind the waits.`;
/** The per-HM rate on this page is not the app-wide offer accept rate; say what it divides. */
const ACCEPTED_EXTENDED_HELP = 'Accepted ÷ (accepted + declined) among offers extended on this manager’s reqs in the window: the same offer accept rate shown elsewhere. A hire counts as accepted and offers still waiting are left out. A dash means no offer was decided.';

const CYCLE_SERIES: { key: keyof ReturnType<typeof getHiringCycleColors>; label: string; hint?: string }[] = [
  { key: 'sourcing', label: 'Sourcing' },
  { key: 'screening', label: 'Screening' },
  // Stage time, not a count: other pages call the stage "HM screen" (the
  // Recruiter chart's "Entered HM screen", Productivity's "HM screens"), so the
  // segment names the stage it times.
  { key: 'hmReview', label: 'HM review', hint: 'Time in the HM screen stage, from HM screen to onsite.' },
  { key: 'interview', label: 'Interview' },
  { key: 'feedback', label: 'Feedback wait' },
  { key: 'decision', label: 'Decision wait' },
];

/** The key for the steps the chart actually draws: a step no bar has is not listed. */
export function CycleLegend({ keys }: { keys: string[] }) {
  const c = getHiringCycleColors();
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {CYCLE_SERIES.filter(sr => keys.includes(sr.key)).map(sr => (
        <span key={sr.key} className="inline-flex items-center gap-1.5" title={sr.hint}>
          <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: c[sr.key] }} aria-hidden="true" />
          {sr.label}
        </span>
      ))}
    </div>
  );
}

/**
 * How slow a median wait is, on the bands this page has always used:
 * feedback fast within 24h and slow within 48h; a decision fast within 48h
 * and slow within 72h; longer is very slow. Three tints that read apart, one
 * for the heatmap cells, its legend and the table's text.
 */
type LatencyKind = 'feedback' | 'decision';
type LatencyTone = 'fast' | 'slow' | 'verySlow';
const LATENCY_BANDS: Record<LatencyKind, { fast: number; slow: number }> = HM_LATENCY_BANDS;
function latencyTone(hours: number, kind: LatencyKind): LatencyTone {
  const band = LATENCY_BANDS[kind];
  return hours <= band.fast ? 'fast' : hours <= band.slow ? 'slow' : 'verySlow';
}
const LATENCY_CELL: Record<LatencyTone, string> = {
  fast: 'bg-success/15 text-success',
  slow: 'bg-warning/20 text-warning',
  verySlow: 'bg-destructive/20 text-destructive',
};
/** In a table the fast ones stay plain: only a slow wait earns colour. */
const LATENCY_TEXT: Record<LatencyTone, string> = {
  fast: '',
  slow: 'text-warning font-medium',
  verySlow: 'text-destructive font-medium',
};
const LATENCY_LABEL: Record<LatencyTone, string> = { fast: 'Fast', slow: 'Slow', verySlow: 'Very slow' };

/** The cell look for a median resting on too few waits to call a pattern (and for no median). */
const FEW_SAMPLE_CELL = 'bg-muted/30 text-muted-foreground';

/**
 * A heatmap cell: the median wait, tinted by how slow it is, with the number
 * of waits behind it. Under MIN_SAMPLE waits it reads grey, as the All-HMs
 * table greys the same median: one 80-day wait is not a pattern.
 */
function heatmapCell(hours: number | null, kind: LatencyKind, sample: number) {
  const tone = hours === null ? null : latencyTone(hours, kind);
  const few = sample < MIN_SAMPLE;
  const noun = kind === 'feedback'
    ? (sample === 1 ? 'scorecard' : 'scorecards')
    : (sample === 1 ? 'decision' : 'decisions');
  const title = tone && hours !== null
    ? few
      ? `Only ${sample} ${noun}; not enough to call a pattern (${Math.round(hours).toLocaleString()} hours)`
      : `${LATENCY_LABEL[tone]}: ${Math.round(hours).toLocaleString()} hours over ${sample} ${noun}`
    : undefined;
  return (
    <span
      className={`inline-block w-full rounded-md px-2 py-1 tabular-nums font-medium ${tone && !few ? LATENCY_CELL[tone] : FEW_SAMPLE_CELL}`}
      title={title}
    >
      {formatLatency(hours)}
      {hours !== null && <span className="text-xs font-normal"> ({sample})</span>}
    </span>
  );
}

/** A hiring manager's name on the cycle chart: one line, cut to the gutter, the full name on hover. */
function HmNameTick(props: { x?: number | string; y?: number | string; payload?: { value?: unknown }; gutter: number; fontSize: number }) {
  const name = String(props.payload?.value ?? '');
  const fit = Math.max(6, Math.floor((props.gutter - 10) / (props.fontSize * 0.56)));
  const shown = name.length > fit ? `${name.slice(0, fit - 1)}…` : name;
  return (
    <text x={Number(props.x)} y={Number(props.y)} dy="0.35em" textAnchor="end" fontSize={props.fontSize} fill="hsl(var(--muted-foreground))">
      <title>{name}</title>
      {shown}
    </text>
  );
}

/** Round ticks for an axis of hours: whole days once the longest bar is two days or more. */
function latencyAxis(maxHours: number): { ticks: number[]; format: (hours: number) => string } {
  const inDays = maxHours >= 48;
  const unit = inDays ? 24 : 1;
  const max = Math.max(maxHours / unit, 1);
  const steps = [1, 2, 5, 10, 15, 20, 25, 50, 100, 200, 250, 500, 1000];
  const step = steps.find(st => max / st <= 5) ?? Math.ceil(max / 5);
  const top = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top; v += step) ticks.push(v * unit);
  return { ticks, format: (hours: number) => (hours === 0 ? '0' : inDays ? `${Math.round(hours / 24)}d` : `${Math.round(hours)}h`) };
}

/**
 * The length of a manager's bar on the cycle chart: every step it stacks,
 * each only where it was measured. Geometry for ranking the bars — an
 * unmeasured step is simply not drawn — never a number shown as a total.
 */
function drawnBarHours(c: HMTimeComposition): number {
  const b = c.stageBreakdown;
  return [b.sourcingHours, b.screeningHours, b.hmReviewHours, b.interviewHours, b.feedbackHours, b.decisionHours]
    .reduce<number>((sum, h) => sum + (h ?? 0), 0);
}

/** A median of completed waits, with how many. A median over no waits is unknown, not "0h". */
function waitedCell(hours: number | null, count: number) {
  if (count === 0 || hours === null) return NA;
  return (
    <>
      {formatWaitHours(hours)}
      <span className="text-xs font-normal text-muted-foreground"> ({count})</span>
    </>
  );
}

/** Why the managers left out of the time tax average are out, counted by reason. */
function unmeasuredReasons(gaps: Record<TimeTaxGapKind, number>): string {
  const parts: string[] = [];
  if (gaps.no_stage_moves > 0) parts.push(`${gaps.no_stage_moves} with no candidate entering and leaving a stage before offer`);
  if (gaps.untimed_stage_moves > 0) parts.push(`${gaps.untimed_stage_moves} whose moves out of stages before offer all fall outside the timed range (an hour to ${STAGE_LIMIT_DAYS} days)`);
  if (gaps.no_stage_time > 0) parts.push(`${gaps.no_stage_time} with no measured stage time`);
  if (gaps.wait_unmeasured > 0) parts.push(`${gaps.wait_unmeasured} missing a feedback or decision wait`);
  return parts.length > 0 ? parts.join('; ') : 'no cycle to measure a time tax against';
}

/** Lightweight sort hook for drill-down tables */
function useTableSort<T extends string>(defaultCol: T, defaultDir: 'asc' | 'desc' = 'desc') {
  const [col, setCol] = useState<T>(defaultCol);
  const [dir, setDir] = useState<'asc' | 'desc'>(defaultDir);
  const toggle = useCallback((column: string) => {
    const c = column as T;
    if (col === c) {
      setDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setCol(c);
      setDir('desc');
    }
  }, [col]);
  return { col, dir, toggle } as const;
}

/** Generic null-safe comparator for sortable table data */
function compareValues(a: unknown, b: unknown, dir: 'asc' | 'desc'): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  if (typeof a === 'string' && typeof b === 'string') {
    return dir === 'asc' ? a.localeCompare(b) : b.localeCompare(a);
  }
  if ((a as number) < (b as number)) return dir === 'asc' ? -1 : 1;
  if ((a as number) > (b as number)) return dir === 'asc' ? 1 : -1;
  return 0;
}

/** Rows per page of a hiring-manager table inside the evidence drawer. */
const EVIDENCE_HM_PAGE_SIZE = 10;

/**
 * A hiring-manager table inside the shared evidence drawer. The drawer keeps
 * the request it was opened with, so the table owns its sort and page: it
 * sorts while the drawer is open. Every manager the tile counted has a row,
 * a page at a time; a row opens that manager's waits.
 */
function HMEvidenceTable({
  rows, columns, accessor, initialSort, mobileCards, caption, onSelect,
}: {
  rows: HiringManagerFriction[];
  columns: DataTableColumn<HiringManagerFriction>[];
  accessor: (f: HiringManagerFriction, col: string) => unknown;
  initialSort: { col: string; dir: 'asc' | 'desc' };
  mobileCards: React.ComponentProps<typeof DataTableV2<HiringManagerFriction>>['mobileCards'];
  caption: string;
  onSelect: (f: HiringManagerFriction) => void;
}) {
  const sort = useTableSort<string>(initialSort.col, initialSort.dir);
  const [page, setPage] = useState(0);
  const sorted = useMemo(
    () => [...rows].sort((a, b) => compareValues(accessor(a, sort.col), accessor(b, sort.col), sort.dir)),
    [rows, accessor, sort.col, sort.dir]
  );
  const pageCount = Math.max(1, Math.ceil(sorted.length / EVIDENCE_HM_PAGE_SIZE));
  const pageIndex = Math.min(page, pageCount - 1);
  return (
    <DataTableV2
      columns={columns}
      data={sorted.slice(pageIndex * EVIDENCE_HM_PAGE_SIZE, (pageIndex + 1) * EVIDENCE_HM_PAGE_SIZE)}
      keyExtractor={hmKey}
      rowLabel={evidenceRowLabel}
      sortColumn={sort.col}
      sortDirection={sort.dir}
      onSort={(col) => { sort.toggle(col); setPage(0); }}
      onRowClick={onSelect}
      fixedLayout={false}
      density="compact"
      mobileCards={mobileCards}
      caption={caption}
      pagination={sorted.length > EVIDENCE_HM_PAGE_SIZE
        ? { page: pageIndex, pageSize: EVIDENCE_HM_PAGE_SIZE, totalItems: sorted.length, onPageChange: setPage }
        : undefined}
    />
  );
}

/** `title`: the page it sits in names it (Hiring managers); on its own it is HM friction. */
export function HMFrictionTabV2({ title = 'HM friction' }: { title?: string } = {}) {
  const { state } = useDashboard();
  const { computing } = useMetricsReadiness(state);
  const linesOn = useReportingLinesOn();
  const { dataStore, filters, hmFriction } = state;
  const { requisitions } = dataStore;
  // complexityScoring records on each row whether its weight is the default
  // 1.0 and why (`hmWeightDefaultReason`); the tables say so rather than
  // print it as a reading. The minimum is only for the reason's wording.
  const minLoops = dataStore.config.thresholds.minLoopsForHMWeight;

  const isMobile = useIsMobile();
  // A phone shows the top 5 HMs; twelve stacked bars in 390px are slivers.
  const MAX_COMPOSITION_BARS = isMobile ? 5 : 12;

  const [selectedHM, setSelectedHM] = useState<string | null>(null);
  const [sortColumn, setSortColumn] = useState<keyof HiringManagerFriction>('decisionLatencyMedian');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
  const [allHMPage, setAllHMPage] = useState(0);

  // Sort state for the heatmap (the KPI drawers' tables sort themselves)
  const heatmapSort = useTableSort<string>('total', 'desc');

  // Use friction data from dashboard state (already computed).
  // Person names are masked at the source so every derived table, chart,
  // tooltip, accessible label and CSV export on this tab inherits it.
  const { mask, isMasked } = useMask();
  const friction = useMemo(() => {
    const rows = hmFriction || [];
    return isMasked ? rows.map(f => ({ ...f, hmName: mask(f.hmName, 'name') })) : rows;
  }, [hmFriction, mask, isMasked]);
  const [cycleScale, setCycleScale] = useChartScale('platovue.hmCycleScale', 'linear');

  // Filter requisitions based on master filters
  const filteredRequisitions = useMemo(() => {
    return requisitions.filter(r => {
      if (filters?.recruiterIds?.length && !filters.recruiterIds.includes(r.recruiter_id || '')) return false;
      if (!matchesDimensionFilter(r.function as string | null, filters?.functions)) return false;
      if (!matchesDimensionFilter(r.business_unit, filters?.businessUnits)) return false;
      if (!matchesDimensionFilter(r.cost_center ?? null, filters?.costCenters)) return false;
      if (!matchesDimensionFilter(r.job_family, filters?.jobFamilies)) return false;
      if (!matchesDimensionFilter(r.level, filters?.levels)) return false;
      if (!matchesDimensionFilter(r.location_region, filters?.regions)) return false;
      if (filters?.hiringManagerIds?.length && !filters.hiringManagerIds.includes(r.hiring_manager_id || '')) return false;
      return true;
    });
  }, [requisitions, filters]);

  // Get HM IDs that have matching requisitions
  const hmIdsWithData = useMemo(() => {
    return new Set(filteredRequisitions.map(r => r.hiring_manager_id).filter(Boolean));
  }, [filteredRequisitions]);

  // Filter friction data
  const filteredFriction = useMemo(() => {
    if (filters?.hiringManagerIds?.length) {
      return friction.filter(f => filters.hiringManagerIds!.includes(f.hmId));
    }
    return friction.filter(f => hmIdsWithData.has(f.hmId));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [friction, filters, hmIdsWithData]);

  const handleSort = (column: keyof HiringManagerFriction) => {
    if (sortColumn === column) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortColumn(column);
      setSortDirection('desc');
    }
    setAllHMPage(0);
  };

  const sortedFriction = [...filteredFriction].sort((a, b) => {
    const aVal = sortColumn === 'openDecisions' ? a.openDecisions.count : sortColumn === 'missingFeedback' ? a.missingFeedback.count : a[sortColumn];
    const bVal = sortColumn === 'openDecisions' ? b.openDecisions.count : sortColumn === 'missingFeedback' ? b.missingFeedback.count : b[sortColumn];
    if (aVal == null && bVal == null) return 0;
    if (aVal == null) return 1;
    if (bVal == null) return -1;
    if (aVal < bVal) return sortDirection === 'asc' ? -1 : 1;
    if (aVal > bVal) return sortDirection === 'asc' ? 1 : -1;
    return 0;
  });
  // Pages of 25: the whole list is one page scroll, never a 50-row wall.
  const allHMPageCount = Math.max(1, Math.ceil(sortedFriction.length / ALL_HM_PAGE_SIZE));
  const allHMPageIndex = Math.min(allHMPage, allHMPageCount - 1);
  const allHMPageRows = sortedFriction.slice(allHMPageIndex * ALL_HM_PAGE_SIZE, (allHMPageIndex + 1) * ALL_HM_PAGE_SIZE);

  // Accessor helpers for drill-down table sorting (nested fields)
  const overviewAccessor = useCallback((f: HiringManagerFriction, col: string): unknown => {
    switch (col) {
      case 'hmName': return f.hmName;
      case 'reqsInRange': return f.reqsInRange;
      case 'loopCount': return f.loopCount;
      case 'avgLatency': return f.composition.totalLatencyHours;
      case 'timeTaxPercent': return f.composition.timeTaxPercent;
      case 'hmWeight': return f.hmWeight;
      default: return null;
    }
  }, []);

  const timeTaxAccessor = useCallback((f: HiringManagerFriction, col: string): unknown => {
    switch (col) {
      case 'hmName': return f.hmName;
      case 'timeTaxPercent': return f.composition.timeTaxPercent;
      case 'feedbackLatencyMedian': return f.feedbackLatencyMedian;
      case 'decisionLatencyMedian': return f.decisionLatencyMedian;
      default: return null;
    }
  }, []);

  // The completed waits behind each manager's evidence drawer, as medians. The
  // Median wait tile, its table and each row's drawer all read these.
  const waitMedians = useMemo(() => {
    const byHM = new Map<string, ReturnType<typeof completedWaitMedians>>();
    const all: number[] = [];
    for (const f of filteredFriction) {
      byHM.set(f.hmId, completedWaitMedians(f));
      for (const w of [...(f.evidence?.feedbackWaits ?? []), ...(f.evidence?.decisionWaits ?? [])]) all.push(w.hours);
    }
    return { byHM, medianHours: medianHours(all), count: all.length };
  }, [filteredFriction]);

  const latencyAccessor = useCallback((f: HiringManagerFriction, col: string): unknown => {
    const t = waitMedians.byHM.get(f.hmId);
    switch (col) {
      case 'hmName': return f.hmName;
      case 'medianWaitHours': return t?.medianHours ?? null;
      case 'feedbackWaitHours': return t?.feedbackMedianHours ?? null;
      case 'decisionWaitHours': return t?.decisionMedianHours ?? null;
      default: return null;
    }
  }, [waitMedians]);

  const fastAccessor = useCallback((f: HiringManagerFriction, col: string): unknown => {
    switch (col) {
      case 'hmName': return f.hmName;
      case 'hmWeight': return f.hmWeight;
      case 'feedbackLatencyMedian': return f.feedbackLatencyMedian;
      case 'decisionLatencyMedian': return f.decisionLatencyMedian;
      case 'timeTaxPercent': return f.composition.timeTaxPercent;
      case 'offerAcceptanceRate': return f.offerAcceptanceRate;
      default: return null;
    }
  }, []);

  // Chart data. The bars rank by the length the chart draws — every measured
  // step, stacked — so the top 5 on a phone are the five longest bars. They
  // used to rank by the full cycle, which is unknown for a manager with no
  // timed stage, so the cut fell alphabetically.
  const compositionChartData = useMemo(() =>
    [...filteredFriction]
      .map(f => ({ f, barHours: drawnBarHours(f.composition) }))
      .filter(({ barHours }) => barHours > 0)
      .sort((a, b) => b.barHours - a.barHours || a.f.hmName.localeCompare(b.f.hmName))
      .slice(0, MAX_COMPOSITION_BARS)
      .map(({ f, barHours }) => ({
        name: f.hmName,
        fullName: f.hmName,
        hmId: f.hmId,
        sourcing: f.composition.stageBreakdown.sourcingHours,
        screening: f.composition.stageBreakdown.screeningHours,
        hmReview: f.composition.stageBreakdown.hmReviewHours,
        interview: f.composition.stageBreakdown.interviewHours,
        feedback: f.composition.stageBreakdown.feedbackHours,
        decision: f.composition.stageBreakdown.decisionHours,
        activeTime: f.composition.activeTimeHours,
        totalLatency: f.composition.totalLatencyHours,
        timeTax: f.composition.timeTaxPercent,
        cycleHours: cycleHoursFromComposition(f.composition),
        barHours,
        // No timed stage: the bar is the measured waits alone, not a cycle.
        waitsOnly: f.composition.activeTimeHours === null,
        weight: f.hmWeight
      })),
    [filteredFriction, MAX_COMPOSITION_BARS]
  );
  const waitsOnlyBars = compositionChartData.filter(d => d.waitsOnly).length;

  // KPI calculations. Null when there is nothing to average — no HM in scope
  // is not "0% time tax" / "0 days lost", and rendering 0 read as a clean team.
  // Averages every HM in scope whose time tax was measured, the same managers
  // its distribution panel buckets. An HM with no stage data has no time tax;
  // folding them in as 0 dragged the team average down. It reads every HM,
  // not the cycle chart's bars, which stop at the top 12 (5 on a phone).
  const avgTimeTax = useMemo<number | null>(() => {
    const measured = filteredFriction
      .map(f => f.composition.timeTaxPercent)
      .filter((t): t is number => t !== null);
    if (measured.length === 0) return null;
    return Math.round(measured.reduce((sum, t) => sum + t, 0) / measured.length);
  }, [filteredFriction]);

  // The median of every completed feedback and decision wait in scope: the
  // rows the managers' evidence drawers list. None measured is unknown, not 0.
  const medianWaitSubtitle = waitMedians.count > 0
    ? `${waitMedians.count.toLocaleString()} completed ${waitMedians.count === 1 ? 'wait' : 'waits'}`
    : filteredFriction.length === 0 ? 'No hiring managers in scope' : 'No completed feedback or decision wait';

  const fastHMs = useMemo(() =>
    filteredFriction.filter(f => f.hmWeight < 0.9).sort((a, b) => a.hmWeight - b.hmWeight),
    [filteredFriction]
  );
  // Fast weights read from too few decisions: the drill-down greys each one
  // (HMWeightValue), so the tile and the fact pack say how many. Whether they
  // should count at all is the owner's call; the count is unchanged.
  const fastHMsLowSample = useMemo(() =>
    fastHMs.filter(f => f.hmWeightDefaultReason === null && f.decisionSampleSize < MIN_SAMPLE).length,
    [fastHMs]
  );

  // Managers with a measured feedback or decision wait, slowest first: the
  // latency heatmap's rows and the fact pack's slowest managers, one ranking.
  // A manager missing either wait has no total and sorts after every total;
  // among those, the longer measured wait first (ordering only, never shown
  // as a total), then by name, so no cut is left to list order. A manager
  // with no measured wait is not ranked at all: nothing says they are slow.
  const hmsBySlowestWait = useMemo(() =>
    filteredFriction
      .filter(f => f.feedbackLatencyMedian !== null || f.decisionLatencyMedian !== null)
      .sort((a, b) =>
        compareValues(a.composition.totalLatencyHours, b.composition.totalLatencyHours, 'desc') ||
        ((b.feedbackLatencyMedian ?? 0) + (b.decisionLatencyMedian ?? 0)) - ((a.feedbackLatencyMedian ?? 0) + (a.decisionLatencyMedian ?? 0)) ||
        a.hmName.localeCompare(b.hmName)),
    [filteredFriction]
  );

  // "So what?" copilot — register fact pack for this page
  const soWhatFactPack = useMemo<PageFactPack | null>(() => {
    if (filteredFriction.length === 0) return null;
    const data = {
      kpis: {
        total_hms: filteredFriction.length,
        avg_time_tax_pct: avgTimeTax,
        median_wait_hours: waitMedians.medianHours,
        completed_wait_count: waitMedians.count,
        fast_hm_count: fastHMs.length,
        fast_hm_low_sample_count: fastHMsLowSample,
      },
      // The heatmap's first five rows, in its order.
      top_slow_hms: hmsBySlowestWait
        .slice(0, 5)
        .map((f, i) => ({
          hm_label: `HM ${i + 1}`,
          time_tax_pct: f.composition?.timeTaxPercent ?? null,
          feedback_latency_hrs: f.feedbackLatencyMedian,
          decision_latency_hrs: f.decisionLatencyMedian,
          // How many waits each median rests on, and no weight where it is the
          // default rather than a reading.
          feedback_waits: f.feedbackSampleSize,
          decision_waits: f.decisionSampleSize,
          weight: f.hmWeightDefaultReason ? null : f.hmWeight,
          weight_default_reason: f.hmWeightDefaultReason ?? null,
        })),
      top_fast_hms: fastHMs.slice(0, 3).map((f, i) => ({
        hm_label: `Fast HM ${i + 1}`,
        weight: f.hmWeight,
        decisions: f.decisionSampleSize,
      })),
    };
    return {
      page_id: 'diagnose-hm-friction',
      page_label: 'HM friction',
      generated_at: new Date().toISOString(),
      data,
      valid_key_paths: collectKeyPaths(data),
      filter_context: {
        recruiters: filters?.recruiterIds,
        functions: filters?.functions,
      },
      data_quality: filteredFriction.length > 5 ? 'HIGH' : 'MEDIUM',
      sample_sizes: { hiring_managers: filteredFriction.length },
    };
  }, [filteredFriction, avgTimeTax, waitMedians.medianHours, waitMedians.count, fastHMs, fastHMsLowSample, hmsBySlowestWait, filters]);
  useSoWhatRegister(soWhatFactPack);

  const hmsByLatencyImpact = useMemo(() =>
    [...filteredFriction]
      .filter(f => (waitMedians.byHM.get(f.hmId)?.count ?? 0) > 0)
      .sort((a, b) => (waitMedians.byHM.get(b.hmId)?.medianHours ?? 0) - (waitMedians.byHM.get(a.hmId)?.medianHours ?? 0)),
    [filteredFriction, waitMedians]
  );

  const timeTaxDistribution = useMemo(() => {
    const buckets = [
      { label: '0-10%', min: 0, max: 10, count: 0, hms: [] as HiringManagerFriction[] },
      { label: '10-20%', min: 10, max: 20, count: 0, hms: [] as HiringManagerFriction[] },
      { label: '20-30%', min: 20, max: 30, count: 0, hms: [] as HiringManagerFriction[] },
      { label: '30-40%', min: 30, max: 40, count: 0, hms: [] as HiringManagerFriction[] },
      { label: '40-50%', min: 40, max: 50, count: 0, hms: [] as HiringManagerFriction[] },
      { label: '50%+', min: 50, max: 100, count: 0, hms: [] as HiringManagerFriction[] }
    ];
    let unmeasured = 0;
    const gaps: Record<TimeTaxGapKind, number> = { no_stage_time: 0, no_stage_moves: 0, untimed_stage_moves: 0, wait_unmeasured: 0 };
    for (const f of filteredFriction) {
      const tax = f.composition.timeTaxPercent;
      // No measured cycle or wait → no time tax. Bucketing them as "0-10%"
      // told the reader those HMs were fast; they are simply unmeasured.
      if (tax === null) {
        unmeasured++;
        const kind = timeTaxGapKind(f);
        if (kind) gaps[kind]++;
        continue;
      }
      const bucket = buckets.find(b => tax >= b.min && tax < b.max) || buckets[buckets.length - 1];
      bucket.count++;
      bucket.hms.push(f);
    }
    return { buckets, unmeasured, gaps };
  }, [filteredFriction]);

  // The four tiles open the shared evidence drawer. Their numbers count
  // hiring managers (or sum their waits), so the drawer's summary lists the
  // managers it counted, each opening that manager's waits; Median wait
  // also lists every completed wait it summed, as candidate rows.
  const { openEvidence, closeEvidence } = useEvidence();
  const evidenceIndex = useMemo(() => evidenceLookup(dataStore.requisitions, dataStore.users), [dataStore.requisitions, dataStore.users]);
  const candidateById = useMemo(() => new Map(dataStore.candidates.map(c => [c.candidate_id, c])), [dataStore.candidates]);
  const rangeLabel = filters?.dateRange ? formatDateRange(filters.dateRange.startDate, filters.dateRange.endDate) : 'the selected period';
  const openHM = useCallback((f: HiringManagerFriction) => {
    // Close first: two overlays never stack, and the manager's drawer opens alone.
    closeEvidence();
    setSelectedHM(f.hmId);
  }, [closeEvidence]);

  const handleKPIClick = (kpi: 'totalHMs' | 'avgTimeTax' | 'medianWait' | 'fastHMs') => {
    // With a single HM in scope the "average" IS that manager, so the honest
    // drill-down is their evidence, not a one-row distribution.
    if (kpi === 'avgTimeTax' && filteredFriction.length === 1) {
      setSelectedHM(filteredFriction[0].hmId);
      return;
    }
    const subtitle = 'HM friction';
    if (kpi === 'totalHMs') {
      openEvidence({
        title: 'Total hiring managers',
        subtitle,
        description: `The ${filteredFriction.length.toLocaleString()} hiring managers with a requisition in the current filters, ${rangeLabel}. Open one for the waits behind their numbers.`,
        sections: [],
        summary: (
          <HMEvidenceTable
            rows={filteredFriction}
            columns={overviewColumns}
            accessor={overviewAccessor}
            initialSort={{ col: 'hmWeight', dir: 'desc' }}
            mobileCards={{ titleKey: 'hmName', primaryKeys: ['reqsInRange', 'avgLatency', 'timeTaxPercent', 'hmWeight'] }}
            caption="Hiring managers with their reqs, latency, time tax and weight"
            onSelect={openHM}
          />
        ),
      });
      return;
    }
    if (kpi === 'avgTimeTax') {
      const measured = filteredFriction.filter(f => f.composition.timeTaxPercent !== null);
      openEvidence({
        title: 'Avg time tax',
        subtitle,
        description: measured.length > 0
          ? `The average time tax of the ${measured.length.toLocaleString()} hiring managers whose cycle was timed: the share of their hiring cycle spent waiting on them. Open one for their waits.`
          : 'No hiring manager in scope has a timed cycle, so there is no time tax to average.',
        sections: [],
        summary: (
          <div className="space-y-3">
            <div className="grid grid-cols-3 md:grid-cols-6 gap-2">
              {timeTaxDistribution.buckets.map(bucket => (
                <div key={bucket.label} data-time-tax-bucket={bucket.label} className="rounded-lg border border-border/50 bg-card p-2 text-center">
                  <div className="text-xs text-muted-foreground">{bucket.label}</div>
                  <div data-bucket-count className="tabular-nums text-lg font-semibold text-foreground">{bucket.count.toLocaleString()}</div>
                </div>
              ))}
            </div>
            {timeTaxDistribution.unmeasured > 0 && (
              <p className="text-xs text-muted-foreground">
                {timeTaxDistribution.unmeasured} hiring manager{timeTaxDistribution.unmeasured === 1 ? '' : 's'} not shown and not in the average: {unmeasuredReasons(timeTaxDistribution.gaps)}.
              </p>
            )}
            {measured.length > 0 && (
              <HMEvidenceTable
                rows={measured}
                columns={timeTaxColumns}
                accessor={timeTaxAccessor}
                initialSort={{ col: 'timeTaxPercent', dir: 'desc' }}
                mobileCards={{ titleKey: 'hmName', primaryKeys: ['timeTaxPercent', 'feedbackLatencyMedian', 'decisionLatencyMedian'] }}
                caption="Hiring managers in the average, with their time tax"
                onSelect={openHM}
              />
            )}
          </div>
        ),
      });
      return;
    }
    if (kpi === 'medianWait') {
      const rowsOf = (pick: (f: HiringManagerFriction) => HMWaitObservation[]) => filteredFriction.flatMap(f =>
        pick(f).flatMap(w => { const row = waitRow(w, candidateById, evidenceIndex); return row ? [row] : []; }));
      const sections: EvidenceSectionSpec[] = [
        { ...evidenceSection('feedback', 'Feedback waits', rowsOf(f => f.evidence?.feedbackWaits ?? []), 'Scorecard on'), measureHeader: 'Wait' },
        { ...evidenceSection('decision', 'Decision waits', rowsOf(f => f.evidence?.decisionWaits ?? []), 'Decided on'), measureHeader: 'Wait' },
      ];
      openEvidence({
        title: 'Median wait',
        subtitle,
        description: `${waitMedians.count.toLocaleString()} completed ${waitMedians.count === 1 ? 'wait' : 'waits'} from interview to scorecard, or from last interview to offer or rejection, with a median of ${formatWaitHours(waitMedians.medianHours)}. Candidates still waiting have no end yet, and a decision after a last interview with no recorded time is not a measured wait; neither is in it.`,
        sections,
        summary: hmsByLatencyImpact.length > 0 ? (
          <HMEvidenceTable
            rows={hmsByLatencyImpact}
            columns={latencyImpactColumns}
            accessor={latencyAccessor}
            initialSort={{ col: 'medianWaitHours', dir: 'desc' }}
            mobileCards={{ titleKey: 'hmName', primaryKeys: ['medianWaitHours', 'feedbackWaitHours', 'decisionWaitHours'] }}
            caption="Hiring managers ranked by the median of their completed feedback and decision waits"
            onSelect={openHM}
          />
        ) : undefined,
      });
      return;
    }
    openEvidence({
      title: 'Fast HMs',
      subtitle,
      description: fastHMs.length > 0
        ? `The ${fastHMs.length.toLocaleString()} hiring managers who decide more than 10% faster than the median (weight under 0.9), which lowers the complexity score of their requisitions.`
        : `No hiring manager qualifies yet. Qualifying needs at least ${minLoops} candidates interviewed and a weight under 0.9.`,
      sections: [],
      summary: fastHMs.length > 0 ? (
        <HMEvidenceTable
          rows={fastHMs}
          columns={fastHMColumns}
          accessor={fastAccessor}
          initialSort={{ col: 'hmWeight', dir: 'asc' }}
          mobileCards={{ titleKey: 'hmName', badgeKey: 'hmWeight', primaryKeys: ['feedbackLatencyMedian', 'decisionLatencyMedian', 'offerAcceptanceRate'] }}
          caption="Hiring managers whose decisions are more than 10% faster than the median"
          onSelect={openHM}
        />
      ) : undefined,
      note: fastHMs.length > 0 ? undefined : 'Nothing is listed because no manager has a weight under 0.9 yet.',
    });
  };

  const handleBarClick = useCallback((data: unknown) => {
    const item = data as { hmId?: string };
    if (item?.hmId) setSelectedHM(item.hmId);
  }, []);

  const activeHMData = useMemo(
    () => (selectedHM ? filteredFriction.find(f => f.hmId === selectedHM) ?? null : null),
    [selectedHM, filteredFriction]
  );
  const selectedHMData = useRetainedOverlayValue(activeHMData);

  // Decay curve data
  const decayCurveData = useMemo(() => {
    return filteredFriction
      .flatMap(f => {
        const total = f.composition.totalLatencyHours;
        if (f.offerAcceptanceRate === null || total === null) return [];
        return [{
          hmName: f.hmName,
          hmId: f.hmId,
          latencyDays: Math.round(total / 24),
          acceptanceRate: Math.round(f.offerAcceptanceRate * 100),
          loopCount: f.loopCount
        }];
      })
      .sort((a, b) => a.latencyDays - b.latencyDays);
  }, [filteredFriction]);

  // Chart geometry. Both charts here plot a value on the x axis, so only the
  // height comes from the shared defaults — tick thinning is for a category
  // axis and would drop readings off a numeric one.
  const cycleChart = useChartDefaults(compositionChartData.length, { tall: true });
  const decayChart = useChartDefaults(decayCurveData.length);
  // Skeleton heights mirror the live charts so the layout does not jump when data lands.
  const mainChartHeight = cycleChart.height;
  const smallChartHeight = decayChart.height;

  // Null when no HM has a measurable offer acceptance rate. Averaging an empty
  // cohort to 0% claimed every offer was declined.
  const avgAcceptanceRate = useMemo<number | null>(() => {
    const withOffers = filteredFriction.filter(f => f.offerAcceptanceRate !== null);
    if (withOffers.length === 0) return null;
    return Math.round(withOffers.reduce((sum, f) => sum + (f.offerAcceptanceRate ?? 0) * 100, 0) / withOffers.length);
  }, [filteredFriction]);

  // Heatmap data: the ten slowest by measured wait (hmsBySlowestWait).
  const heatmapData = useMemo(() =>
    hmsBySlowestWait
      .slice(0, 10)
      .map(f => ({
        fullName: f.hmName,
        hmId: f.hmId,
        // A zero-hour median is a measured zero, not unknown.
        feedback: f.feedbackLatencyMedian !== null ? f.feedbackLatencyMedian : null,
        decision: f.decisionLatencyMedian !== null ? f.decisionLatencyMedian : null,
        feedbackSample: f.feedbackSampleSize,
        decisionSample: f.decisionSampleSize,
        total: f.composition.totalLatencyHours
      })),
    [hmsBySlowestWait]
  );

  // Sorted heatmap (Table 5)
  const sortedHeatmap = useMemo(() =>
    [...heatmapData].sort((a, b) => {
      const aVal = a[heatmapSort.col as keyof typeof a] ?? null;
      const bVal = b[heatmapSort.col as keyof typeof b] ?? null;
      return compareValues(aVal, bVal, heatmapSort.dir);
    }),
    [heatmapData, heatmapSort.col, heatmapSort.dir]
  );

  // The steps the cycle chart draws, and a linear axis in round days.
  const cycleKeys = useMemo(
    () => CYCLE_SERIES.map(sr => sr.key).filter(k => compositionChartData.some(d => typeof d[k] === 'number' && (d[k] as number) > 0)),
    [compositionChartData]
  );
  const cycleAxis = useMemo(() => {
    const longest = compositionChartData.reduce((max, d) => Math.max(max, cycleKeys.reduce((sum, k) => sum + ((d[k] as number | null) ?? 0), 0)), 0);
    return latencyAxis(longest);
  }, [compositionChartData, cycleKeys]);

  const handleExport = () => {
    exportHMFrictionCSV(filteredFriction);
  };

  // ---- Table column definitions -------------------------------------------
  // Every table on this tab is a DataTableV2, so header spacing, sort icons,
  // row hover, keyboard rows and the empty state come from one place.

  const overviewColumns = useMemo<DataTableColumn<HiringManagerFriction>[]>(() => [
    { key: 'hmName', header: 'Hiring manager', sortable: true, render: f => hmNameCell(f, linesOn) },
    { key: 'reqsInRange', header: 'Reqs', sortable: true, align: 'right', cellClass: 'tabular-nums', render: f => f.reqsInRange.toLocaleString() },
    { key: 'loopCount', header: 'Interviewed', sortable: true, align: 'right', cellClass: 'tabular-nums', title: 'Unique candidates with at least one completed interview', render: f => f.loopCount.toLocaleString() },
    { key: 'avgLatency', header: 'Total wait', sortable: true, align: 'right', cellClass: 'tabular-nums', title: 'Median feedback wait plus median decision wait; a manager missing either has no total', render: f => formatWaitHours(f.composition.totalLatencyHours) },
    { key: 'timeTaxPercent', header: 'Time tax', sortable: true, align: 'right', render: f => <TimeTaxValue f={f} /> },
    { key: 'hmWeight', header: 'Weight', sortable: true, align: 'right', render: f => <HMWeightValue weight={f.hmWeight} defaultReason={f.hmWeightDefaultReason} minLoops={minLoops} decisions={f.decisionSampleSize} minSample={MIN_SAMPLE} /> },
  ], [minLoops, linesOn]);

  // Every manager in the average, so the time tax reads plainly, not in red.
  const timeTaxColumns = useMemo<DataTableColumn<HiringManagerFriction>[]>(() => [
    { key: 'hmName', header: 'Hiring manager', sortable: true, render: f => hmNameCell(f, linesOn) },
    { key: 'timeTaxPercent', header: 'Time tax', sortable: true, align: 'right', render: f => <TimeTaxValue f={f} /> },
    { key: 'feedbackLatencyMedian', header: 'Feedback wait', sortable: true, align: 'right', cellClass: 'tabular-nums', title: 'Median wait from interview completion to feedback submitted', render: f => formatWaitHours(f.feedbackLatencyMedian) },
    { key: 'decisionLatencyMedian', header: 'Decision wait', sortable: true, align: 'right', cellClass: 'tabular-nums', render: f => formatWaitHours(f.decisionLatencyMedian) },
  ], [linesOn]);

  const latencyImpactColumns = useMemo<DataTableColumn<HiringManagerFriction>[]>(() => [
    { key: 'hmName', header: 'Hiring manager', sortable: true, render: f => hmNameCell(f, linesOn) },
    {
      key: 'medianWaitHours', header: 'Median wait', sortable: true, align: 'right', cellClass: 'tabular-nums font-semibold',
      title: 'Median of this manager’s completed feedback and decision waits, with how many',
      render: f => {
        const t = waitMedians.byHM.get(f.hmId);
        return t ? waitedCell(t.medianHours, t.count) : NA;
      },
    },
    {
      key: 'feedbackWaitHours', header: 'Feedback', sortable: true, align: 'right', cellClass: 'tabular-nums',
      title: 'Median of completed feedback waits (interview to scorecard), with how many',
      render: f => {
        const t = waitMedians.byHM.get(f.hmId);
        return t ? waitedCell(t.feedbackMedianHours, t.feedbackCount) : NA;
      },
    },
    {
      key: 'decisionWaitHours', header: 'Decision', sortable: true, align: 'right', cellClass: 'tabular-nums',
      title: 'Median of completed decision waits (last interview to offer or rejection), with how many',
      render: f => {
        const t = waitMedians.byHM.get(f.hmId);
        return t ? waitedCell(t.decisionMedianHours, t.decisionCount) : NA;
      },
    },
  ], [waitMedians, linesOn]);

  const fastHMColumns = useMemo<DataTableColumn<HiringManagerFriction>[]>(() => [
    { key: 'hmName', header: 'Hiring manager', sortable: true, render: f => hmNameCell(f, linesOn) },
    { key: 'hmWeight', header: 'Weight', sortable: true, align: 'right', render: f => <HMWeightValue weight={f.hmWeight} defaultReason={f.hmWeightDefaultReason} minLoops={minLoops} decisions={f.decisionSampleSize} minSample={MIN_SAMPLE} /> },
    { key: 'feedbackLatencyMedian', header: 'Feedback wait', sortable: true, align: 'right', cellClass: 'tabular-nums', render: f => formatWaitHours(f.feedbackLatencyMedian) },
    { key: 'decisionLatencyMedian', header: 'Decision wait', sortable: true, align: 'right', cellClass: 'tabular-nums', title: 'Median wait from last interview to offer extended or rejection sent', render: f => formatWaitHours(f.decisionLatencyMedian) },
    { key: 'timeTaxPercent', header: 'Time tax', sortable: true, align: 'right', render: f => <TimeTaxValue f={f} /> },
    { key: 'offerAcceptanceRate', header: 'Offer accept rate', sortable: true, align: 'right', title: ACCEPTED_EXTENDED_HELP, cellClass: 'tabular-nums', render: f => f.offerAcceptanceRate !== null ? `${Math.round(f.offerAcceptanceRate * 100)}%` : NA },
  ], [minLoops, linesOn]);

  const heatmapColumns = useMemo<DataTableColumn<typeof heatmapData[number]>[]>(() => [
    {
      key: 'fullName', header: 'Hiring manager', sortable: true,
      render: row => <span className="block min-w-[140px] max-w-[220px] truncate text-sm font-medium text-foreground" title={row.fullName}><EntityLink kind="hm" id={row.hmId} from="HM friction">{row.fullName}</EntityLink></span>,
    },
    { key: 'feedback', header: 'Feedback wait', sortable: true, align: 'center', render: row => heatmapCell(row.feedback, 'feedback', row.feedbackSample) },
    { key: 'decision', header: 'Decision wait', sortable: true, align: 'center', render: row => heatmapCell(row.decision, 'decision', row.decisionSample) },
    { key: 'total', header: 'Total wait', sortable: true, align: 'right', cellClass: 'tabular-nums font-semibold', title: 'Median feedback wait plus median decision wait; a manager missing either has no total', render: row => formatWaitHours(row.total) },
  ], []);

  const allHMColumns = useMemo<DataTableColumn<HiringManagerFriction>[]>(() => [
    { key: 'hmName', header: 'Hiring manager', sortable: true, render: hmNameLinkCell },
    { key: 'reqsInRange', header: 'Reqs', sortable: true, align: 'right', cellClass: 'tabular-nums', render: f => f.reqsInRange.toLocaleString() },
    {
      key: 'loopCount', header: 'Interviewed', sortable: true, align: 'right', cellClass: 'tabular-nums',
      title: "Unique candidates with at least one completed interview on this HM's reqs",
      render: f => f.loopCount.toLocaleString(),
    },
    {
      key: 'feedbackLatencyMedian', header: 'Feedback wait', sortable: true, align: 'right',
      title: 'Median wait from interview completion to feedback submitted',
      render: f => f.feedbackLatencyMedian === null ? NA : (
        <span className={`tabular-nums ${f.feedbackSampleSize < MIN_SAMPLE ? 'text-muted-foreground' : LATENCY_TEXT[latencyTone(f.feedbackLatencyMedian, 'feedback')]}`} title={`${f.feedbackSampleSize} feedback ${f.feedbackSampleSize === 1 ? 'submission' : 'submissions'}`}>
          {formatWaitHours(f.feedbackLatencyMedian)}
          <span className="text-xs font-normal text-muted-foreground"> ({f.feedbackSampleSize})</span>
        </span>
      ),
    },
    {
      key: 'decisionLatencyMedian', header: 'Decision wait', sortable: true, align: 'right',
      title: `Median wait from last interview to offer extended or rejection sent. Greyed under ${MIN_SAMPLE} resolved decisions.`,
      render: f => f.decisionLatencyMedian === null ? NA : (
        <span
          className={`tabular-nums ${f.decisionSampleSize < MIN_SAMPLE ? 'text-muted-foreground' : LATENCY_TEXT[latencyTone(f.decisionLatencyMedian, 'decision')]}`}
          title={f.decisionSampleSize < MIN_SAMPLE ? `Only ${f.decisionSampleSize} resolved ${f.decisionSampleSize === 1 ? 'decision' : 'decisions'}; not enough to call a pattern` : `${f.decisionSampleSize} resolved decisions`}
        >
          {formatWaitHours(f.decisionLatencyMedian)}
          <span className="text-xs font-normal text-muted-foreground"> ({f.decisionSampleSize} of {f.loopCount})</span>
        </span>
      ),
    },
    {
      key: 'missingFeedback', header: 'Missing feedback', sortable: true, align: 'right',
      title: "Completed interviews past the feedback SLA with no scorecard submitted, out of all completed interviews on this HM's reqs",
      // A plain count: nearly every manager owes a scorecard, so a tint on
      // every non-zero row said nothing. The latency columns carry the colour.
      render: f => f.missingFeedback.count > 0 ? (
        <span
          className="tabular-nums text-foreground"
          title={
            f.missingFeedback.medianDaysOverdue !== null && f.missingFeedback.medianDaysOverdue !== undefined
              ? `Median ${Math.round(f.missingFeedback.medianDaysOverdue)} days past the feedback SLA`
              : 'Days past the feedback SLA not available'
          }
        >
          {f.missingFeedback.count}
          <span className="text-xs text-muted-foreground"> of {f.missingFeedback.ofInterviews}</span>
        </span>
      ) : <span className="text-muted-foreground">0</span>,
    },
    {
      key: 'openDecisions', header: 'Awaiting decision', sortable: true, align: 'right',
      title: 'Interviewed candidates with no offer, rejection, or withdrawal since their last interview, and how long they have waited',
      render: f => f.openDecisions.count > 0 ? (
        <span
          className={(f.openDecisions.maxWaitDays ?? 0) > 14 ? 'text-warning font-medium' : ''}
          title={
            f.openDecisions.maxWaitDays !== null && f.openDecisions.maxWaitDays !== undefined
              ? `Longest wait ${Math.round(f.openDecisions.maxWaitDays)} days`
              : 'Longest wait not available'
          }
        >
          {f.openDecisions.count}
          <span className="text-xs text-muted-foreground">
            {' · '}
            {f.openDecisions.medianWaitDays !== null && f.openDecisions.medianWaitDays !== undefined
              ? `${Math.round(f.openDecisions.medianWaitDays)}d median`
              : `${NA} median`}
          </span>
        </span>
      ) : <span className="text-muted-foreground">0</span>,
    },
    {
      key: 'offerAcceptanceRate', header: 'Offer accept rate', sortable: true, align: 'right', cellClass: 'tabular-nums',
      title: ACCEPTED_EXTENDED_HELP,
      render: f => f.offerAcceptanceRate !== null ? `${Math.round(f.offerAcceptanceRate * 100)}%` : NA,
    },
    {
      key: 'hmWeight', header: 'HM weight', sortable: true, align: 'right',
      title: `Decision speed against the median manager. A weight marked “default” is the default 1.00x, not a reading; a grey weight with a count rests on fewer than ${MIN_SAMPLE} decisions. See Understanding HM weight below.`,
      // The detail on its own line keeps the table inside the panel at 1440.
      render: f => <HMWeightValue weight={f.hmWeight} defaultReason={f.hmWeightDefaultReason} minLoops={minLoops} decisions={f.decisionSampleSize} minSample={MIN_SAMPLE} stacked />,
    },
  ], [minLoops]);

  // The metrics pass has not produced HM friction yet. Every panel below reads
  // `friction`, so an empty one here is a gap, not a finding: pulse the four
  // tiles and the charts instead of claiming "No hiring managers in scope".
  const skeleton = computing && friction.length === 0;

  // On a phone the export is a ⋯ item, built inside the tap (Safari blocks a
  // download started after the menu has closed); the card keeps it from md up.
  const header = (
    <SubViewHeader
      title={title}
      guideArticle="page-hm-friction"
      related={relatedPages('diagnose:hiring-managers')}
      navId="diagnose:hm-friction"
      helpContent={HM_FRICTION_PAGE_HELP}
      moreItems={skeleton ? [] : [{ label: 'Export hiring managers (CSV)', icon: <Download className="h-4 w-4" aria-hidden="true" />, onSelect: handleExport, immediate: true }]}
    />
  );

  if (skeleton) {
    return (
      <div className="space-y-4">
        {header}
        <HMViewPicker />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="glass-panel p-4 animate-pulse space-y-3" role="status" aria-label="Loading hiring manager metrics">
              <div className="h-3 w-2/3 rounded bg-muted" />
              <div className="h-8 w-1/2 rounded bg-muted" />
            </div>
          ))}
        </div>
        <div className="glass-panel p-4">
          <ChartSkeletonV2 height={mainChartHeight} bars={6} />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="glass-panel p-4"><ChartSkeletonV2 height={smallChartHeight} bars={4} /></div>
          <div className="glass-panel p-4"><ChartSkeletonV2 height={smallChartHeight} bars={4} /></div>
        </div>
      </div>
    );
  }

  // On a phone a fold is a bare row, as on Overview and Offers, and what it
  // opens is the card; wider screens keep the panel around the section.
  const panelClass = (desktop: string) => (isMobile ? 'min-w-0' : desktop);
  const foldCard = (className: string, body: React.ReactNode) => (isMobile ? <div className={className}>{body}</div> : body);

  return (
    <div className="space-y-4">
      {header}
      {/* On a phone, the page's one view picker (null from 768px up). */}
      <HMViewPicker />

      {/* KPI Cards */}
      <MobileKpiGrid mobileVisible={4} desktopCols="md:grid-cols-4 md:gap-3">
        {/* A stripe only where the number carries a verdict: the time tax,
            on the bands its table cells already use (over 30% red, over 15%
            amber). A count of people or of days lost is not good or bad. */}
        <KPICardV2
          label="Total hiring managers"
          helpText={HM_FRICTION_TILE_HELP.totalHiringManagers}
          value={filteredFriction.length}
          subtitle="With a req in range"
          onClick={() => handleKPIClick('totalHMs')}
        />
        <KPICardV2
          label="Avg time tax"
          helpText={HM_FRICTION_TILE_HELP.avgTimeTax}
          value={avgTimeTax === null ? NA : `${avgTimeTax}%`}
          // A dash on its own reads as broken; say what is missing. The time
          // tax is a share of the stage cycle, and no stage was timed. What a
          // time tax is, is in the tile's "?".
          subtitle={avgTimeTax !== null
            ? undefined
            : filteredFriction.length === 0 ? 'No hiring managers in scope' : sentenceStart(timeTaxGapSummary(filteredFriction))}
          accent={avgTimeTax === null ? undefined : avgTimeTax > TIME_TAX_BANDS.red ? 'destructive' : avgTimeTax > TIME_TAX_BANDS.amber ? 'warning' : undefined}
          onClick={() => handleKPIClick('avgTimeTax')}
        />
        <KPICardV2
          label="Median wait"
          helpText={HM_FRICTION_TILE_HELP.medianWait}
          value={formatWaitHours(waitMedians.medianHours)}
          subtitle={medianWaitSubtitle}
          onClick={() => handleKPIClick('medianWait')}
        />
        <KPICardV2
          label="Fast HMs"
          helpText={HM_FRICTION_TILE_HELP.fastHMs}
          value={fastHMs.length}
          // Who counts as fast is in the tile's "?"; the line is only the
          // ones read from too few decisions.
          subtitle={fastHMsLowSample > 0
            ? `${fastHMsLowSample.toLocaleString()} of them from fewer than ${MIN_SAMPLE} decisions`
            : undefined}
          onClick={() => handleKPIClick('fastHMs')}
        />
      </MobileKpiGrid>

      {/* Hiring Cycle Breakdown Chart */}
      <AnimatedEntry><div className={panelClass('glass-panel glass-chart p-4')}>
        <div className="hidden md:block">
          <SectionHeaderV2
            title="Hiring cycle breakdown"
            help={CYCLE_HELP}
            helpLabel="What the cycle chart shows"
            actions={
              <div className="flex flex-col md:flex-row md:items-center gap-3">
                <CycleLegend keys={cycleKeys} />
                <ScaleToggle scale={cycleScale} onChange={setCycleScale} logHint="A log axis so short cycles stay readable next to long ones" />
              </div>
            }
          />
        </div>
        <MobileSection
          id="hm-friction-cycle"
          title="Hiring cycle breakdown"
          headerExtra={<ChartHelp text={CYCLE_HELP} label="What the cycle chart shows" phone />}
          summary={compositionChartData.length === 0
            ? 'no measured cycle'
            : `top ${compositionChartData.length} HMs${waitsOnlyBars === compositionChartData.length ? ', waits only' : ''}`}
        >
        {foldCard('glass-panel glass-chart p-4', <>
        <div className="md:hidden mb-3 flex flex-wrap items-center gap-2">
          <CycleLegend keys={cycleKeys} />
          <ScaleToggle scale={cycleScale} onChange={setCycleScale} logHint="A log axis so short cycles stay readable next to long ones" />
        </div>
        {compositionChartData.length === 0 ? (
          <HMEmptyState
            title="No hiring cycle data"
            body="The selected hiring managers have no timed stage and no measured wait in this window."
          />
        ) : (
          <ResponsiveContainer width="100%" height={cycleChart.height}>
            <BarChart data={compositionChartData} layout="vertical">
              <CartesianGrid {...CHART_GRID_PROPS} />
              {cycleScale === 'log' ? (
                // Stacked segments on a log axis: the axis is honest, segment
                // widths are not additive. The tooltip carries exact hours.
                <XAxis type="number" {...CHART_AXIS_PROPS} scale="log" domain={[1, 'dataMax']} allowDataOverflow tickFormatter={(v: number) => formatLatency(v)} />
              ) : (
                <XAxis type="number" {...CHART_AXIS_PROPS} domain={[0, cycleAxis.ticks[cycleAxis.ticks.length - 1]]} ticks={cycleAxis.ticks} tickFormatter={cycleAxis.format} />
              )}
              {/* One line per name, cut to the gutter: a wrapped
                  "Hiring Manager / 31" doubled every row's height. */}
              <YAxis
                type="category"
                dataKey="name"
                width={cycleChart.isMobile ? 84 : 148}
                {...CHART_AXIS_PROPS}
                interval={0}
                tick={<HmNameTick gutter={cycleChart.isMobile ? 84 : 148} fontSize={cycleChart.xAxisProps.tick.fontSize} />}
              />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || !payload[0]) return null;
                  const d = payload[0].payload;
                  const cc = getHiringCycleColors();
                  const totalCycle: number | null = d.cycleHours;
                  const hrs = (v: number | null) => formatLatency(v);
                  return (
                    <div className="recharts-default-tooltip p-3 min-w-[180px] md:min-w-[240px]">
                      <div className="font-bold mb-2">{d.fullName}</div>
                      <div className="text-xs opacity-70 mb-2">Median wait per candidate, by step</div>
                      {d.waitsOnly && (
                        <div className="text-xs font-semibold mb-2">Waits only: no timed stage, so no cycle or time tax</div>
                      )}
                      <div className="space-y-1 text-sm">
                        {([
                          ['Sourcing', cc.sourcing, d.sourcing],
                          ['Screening', cc.screening, d.screening],
                          ['HM review', cc.hmReview, d.hmReview],
                          ['Interview', cc.interview, d.interview],
                          ['Feedback wait', cc.feedback, d.feedback],
                          ['Decision wait', cc.decision, d.decision],
                        ] as [string, string, number | null][]).map(([label, color, value]) => (
                          <div key={label} className="flex justify-between gap-4">
                            {/* The series colour is a dot; the label reads in the tooltip's own ink. */}
                            <span className="inline-flex items-center gap-2 opacity-80"><span className="inline-block w-2 h-2 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />{label}</span>
                            <strong className="tabular-nums">{hrs(value)}</strong>
                          </div>
                        ))}
                      </div>
                      <div className="border-t border-current/20 mt-2 pt-2 space-y-1 text-sm">
                        <div className="flex justify-between gap-4"><span className="font-semibold">Median candidate cycle</span><strong className="tabular-nums">{formatLatency(totalCycle)}</strong></div>
                        <div className="flex justify-between gap-4">
                          <span className="font-semibold">Time tax</span>
                          <strong className={`tabular-nums ${d.timeTax === null ? '' : d.timeTax > TIME_TAX_BANDS.red ? 'text-destructive' : d.timeTax > TIME_TAX_BANDS.amber ? 'text-warning' : 'text-success'}`}>{d.timeTax === null ? NA : `${d.timeTax}%`}</strong>
                        </div>
                      </div>
                      <div className="text-xs opacity-70 mt-2">{isMobile ? 'Tap' : 'Click'} for the candidates behind these waits</div>
                    </div>
                  );
                }}
              />
              {cycleKeys.map((key, i) => (
                <Bar
                  key={key}
                  dataKey={key}
                  stackId="a"
                  fill={getHiringCycleColors()[key]}
                  radius={i === cycleKeys.length - 1 ? [0, 4, 4, 0] : undefined}
                  onClick={handleBarClick}
                  cursor="pointer"
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        )}
        {/* What a waits-only bar is, is in the chart's "?". */}
        {waitsOnlyBars > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            {waitsOnlyBars === compositionChartData.length
              ? 'Every bar is waits only'
              : `${waitsOnlyBars} of ${compositionChartData.length} bars are waits only`}
            : no stage was timed.
          </p>
        )}
        </>)}
        </MobileSection>
      </div></AnimatedEntry>

      {/* Advanced Visualizations Row */}
      <AnimatedEntry><div className="grid grid-cols-1 md:grid-cols-2 md:items-stretch gap-4">
        {/* Candidate Decay Curve */}
        <div className={panelClass('glass-panel glass-chart p-4 min-w-0 flex flex-col')}>
          <div className="hidden md:block">
            <SectionHeaderV2
              title="Candidate decay curve"
              help={DECAY_HELP}
              helpLabel="What the decay chart shows"
            />
          </div>
          <MobileSection
            id="hm-friction-decay"
            title="Candidate decay curve"
            headerExtra={<ChartHelp text={DECAY_HELP} label="What the decay chart shows" phone />}
            summary={decayCurveData.length === 0
              ? 'no offer data'
              : `${decayCurveData.length} HMs`}
          >
          {foldCard('glass-panel glass-chart p-4', <>
          {decayCurveData.length > 0 ? (
            // Fills the card beside the heatmap, never shorter than the standard chart.
            <div className="flex-1 min-h-0" style={{ minHeight: decayChart.height }}>
            <ResponsiveContainer width="100%" height="100%" minHeight={decayChart.height}>
              <ScatterChart margin={{ top: 20, right: 20, bottom: 20, left: 20 }}>
                <CartesianGrid {...CHART_GRID_PROPS} />
                <XAxis
                  type="number"
                  dataKey="latencyDays"
                  name="Total wait"
                  {...CHART_AXIS_PROPS}
                  tick={decayChart.xAxisProps.tick}
                  // A 390px chart has no room for an axis caption under the ticks.
                  label={decayChart.isMobile ? undefined : { value: 'Total wait (days)', position: 'bottom', fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                />
                <YAxis
                  type="number"
                  dataKey="acceptanceRate"
                  name="Offer accept rate"
                  unit="%"
                  {...CHART_AXIS_PROPS}
                  tick={decayChart.xAxisProps.tick}
                  width={decayChart.isMobile ? 36 : undefined}
                  domain={[0, 100]}
                  ticks={[0, 25, 50, 75, 100]}
                  label={decayChart.isMobile ? undefined : { value: 'Offer accept rate', angle: -90, position: 'insideLeft', fontSize: 11, fill: 'hsl(var(--muted-foreground))', style: { textAnchor: 'middle' } }}
                />
                <ZAxis type="number" dataKey="loopCount" range={[50, 400]} name="Candidates Interviewed" />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload || !payload[0]) return null;
                    const d = payload[0].payload;
                    return (
                      <div className="recharts-default-tooltip p-2">
                        <div className="font-bold">{d.hmName}</div>
                        <div className="text-sm">Total wait: {d.latencyDays.toLocaleString()} days</div>
                        <div className="text-sm">Offer accept rate: {d.acceptanceRate}%</div>
                        <div className="text-xs opacity-70">({d.loopCount} candidates interviewed)</div>
                      </div>
                    );
                  }}
                />
                {/* One series, one hue: every dot was the "good" status
                    green, which called every manager good. The average is a
                    reference, so it reads in the axis ink. */}
                {avgAcceptanceRate !== null && (
                  <ReferenceLine
                    y={avgAcceptanceRate}
                    stroke="hsl(var(--muted-foreground))"
                    strokeDasharray="5 5"
                    label={{ value: `Avg, all HMs with offers: ${avgAcceptanceRate}%`, position: 'insideBottomLeft', fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                  />
                )}
                <Scatter
                  name="HMs"
                  data={decayCurveData}
                  fill={getChartColor(0)}
                  onClick={(data) => { if (data?.hmId) setSelectedHM(data.hmId); }}
                  cursor="pointer"
                />
              </ScatterChart>
            </ResponsiveContainer>
            </div>
          ) : (
            <HMEmptyState
              title="No offer data yet"
              body="This curve needs at least one hiring manager with an offer extended in the window and both waits measured."
            />
          )}
          </>)}
          </MobileSection>
        </div>

        {/* Stage-by-Stage Heatmap */}
        <div className={panelClass('glass-panel p-4 min-w-0 flex flex-col')}>
          <div className="hidden md:block">
            <SectionHeaderV2
              title="Stage latency heatmap"
              help={HEATMAP_HELP}
              helpLabel="What the heatmap colours mean"
              actions={
                // The swatches are the cells' own classes, so key and cells cannot disagree.
                <div className="flex items-center gap-3 text-xs text-muted-foreground">
                  {(['fast', 'slow', 'verySlow'] as LatencyTone[]).map(tone => (
                    <span key={tone} className="inline-flex items-center gap-1.5">
                      <span className={`inline-block w-3 h-3 rounded-sm ring-1 ring-inset ring-current ${LATENCY_CELL[tone]}`} aria-hidden="true" />
                      {LATENCY_LABEL[tone]}
                    </span>
                  ))}
                </div>
              }
            />
          </div>
          <MobileSection
            id="hm-friction-heatmap"
            title="Stage latency heatmap"
            headerExtra={<ChartHelp text={HEATMAP_HELP} label="What the heatmap colours mean" phone />}
            summary={sortedHeatmap.length === 0 ? 'no latency data' : `top ${sortedHeatmap.length} HMs`}
          >
          {foldCard('glass-panel p-4', <>
          <DataTableV2
            columns={heatmapColumns}
            data={sortedHeatmap}
            keyExtractor={row => row.hmId}
            rowLabel={row => `Show why ${row.fullName} adds time tax`}
            sortColumn={heatmapSort.col}
            sortDirection={heatmapSort.dir}
            onSort={heatmapSort.toggle}
            onRowClick={row => setSelectedHM(row.hmId)}
            fixedLayout={false}
            // A phone gets one HM per row with their three readings, not a
            // 10 x N grid of coloured cells squeezed into 390px.
            mobileCards={{
              titleKey: 'fullName',
              primaryKeys: ['feedback', 'decision', 'total'],
            }}
            caption="Median feedback and decision wait per hiring manager"
            emptyState={<HMEmptyState title="No latency data" body="No hiring manager in scope has a measured feedback or decision wait." />}
          />
          {/* How the ten are ranked is in the heatmap's "?". */}
          <p className="mt-2 text-xs text-muted-foreground">Top 10 by total wait</p>
          </>)}
          </MobileSection>
        </div>
      </div></AnimatedEntry>

      {/* All Hiring Managers Table */}
      <AnimatedEntry><div className="glass-panel overflow-hidden">
        <div className="p-4 border-b border-border flex flex-col md:flex-row md:justify-between md:items-center gap-2">
          <LabelTitle>All hiring managers</LabelTitle>
          {/* On a phone the export is in the page's ⋯ menu. */}
          {!isMobile && (
            <Button variant="ghost" size="sm" icon={Download} onClick={handleExport} fullWidthOnMobile>
              Export CSV
            </Button>
          )}
        </div>
        <DataTableV2
          columns={allHMColumns}
          data={allHMPageRows}
          keyExtractor={hmKey}
          rowLabel={evidenceRowLabel}
          sortColumn={sortColumn}
          sortDirection={sortDirection}
          onSort={(col) => handleSort(col as keyof HiringManagerFriction)}
          onRowClick={f => setSelectedHM(f.hmId)}
          fixedLayout={false}
          // Nine columns do not fit a phone. The card leads with the two
          // readings this page exists to surface; the rest sit behind "More".
          mobileCards={{
            titleKey: 'hmName',
            primaryKeys: ['feedbackLatencyMedian', 'missingFeedback', 'openDecisions', 'hmWeight'],
          }}
          minWidth="1080px"
          caption="Every hiring manager in scope with their latency, missing feedback and weight"
          emptyState={<HMEmptyState title="No hiring managers match the filters" body="Clear a filter or widen the date range to see hiring managers here." />}
          pagination={{ page: allHMPageIndex, pageSize: ALL_HM_PAGE_SIZE, totalItems: sortedFriction.length, onPageChange: setAllHMPage }}
        />
      </div></AnimatedEntry>

      {/* Weight Legend */}
      <AnimatedEntry><WeightLegendV2 minLoops={minLoops} /></AnimatedEntry>

      {/* Why this time tax — the candidates and waits behind the number */}
      {selectedHMData && (
        <HMTimeTaxEvidenceDrawer open={activeHMData !== null} hm={selectedHMData} onClose={() => setSelectedHM(null)} />
      )}
    </div>
  );
}

export default HMFrictionTabV2;
