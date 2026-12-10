import React, { useCallback, useMemo, useState } from 'react';
import { RotateCcw, Table2, TrendingUp, TrendingDown, Minus, UserCheck } from 'lucide-react';
import { ComposedChart, Bar, Cell, LabelList, Line, ReferenceLine, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import type { HiresLedgerStatus } from '../../hooks/useHiresLedger';
import type { HiringOutcomes } from '../../services/hiringOutcomesService';
import { hiresPace, openReqsAtPeriodEnd, openingsOpenedPerPeriod, type HiresPeriod, type HiresPeriodBucket } from '../../services/hiresTrendService';
import { CHART_AXIS_PROPS, CHART_GRID_PROPS, useChartDefaults } from '../../services/chartTheme';
import { CHART_PALETTE, STAGE_COLORS } from '../../chartColors';
import type { Requisition } from '../../types/entities';
import { EXEMPT_LABEL, EXEMPT_ORDER, LADDER_LABEL, LADDER_ORDER, exemptStatusOf, levelLadderOf } from '../../services/hireProfile';
import { CommandCenterSectionHeader } from './CommandCenterSectionHeader';
import { EmptyStateV2 } from './EmptyStateV2';
import { ChartSkeletonV2 } from './ChartSkeletonV2';
import { Badge, Button, Disclosure, Segmented } from '../common/controls';
import { DataTableV2, type DataTableColumn } from './table/DataTableV2';
import type { SortDirection } from './table/SortableHeaderV2';
import { NA } from './format';
import { useCompactPresentation } from '../../contexts/CompactPresentationContext';

interface HiresTrendV2Props {
  /** The one account of hiring every surface on the page shares. */
  outcomes: HiringOutcomes;
  /** What the master filters narrow it to ("Odile Whitfield & team"), named in the title; null when unfiltered. */
  scopeLabel?: string | null;
  /** The period the reader asked for; the panel may draw a coarser one and say so. */
  requestedPeriod: HiresPeriod;
  onPeriodChange: (period: HiresPeriod) => void;
  /** Metrics pass still in flight — pulse instead of claiming an empty range. */
  computing?: boolean;
  /**
   * Whether the rows carry the tenant's complete hire history or only the
   * hires the data window loaded. Anything but 'ready' is said on the panel,
   * and an empty range is never claimed while the history is missing.
   */
  historyStatus?: HiresLedgerStatus;
  /** Read the hire history again after a failure. */
  onRetryHistory?: () => void;
  /** Opens the hires and pending offers behind one bar or table row. Every number opens its rows. */
  onPeriodClick?: (bucket: HiresPeriodBucket) => void;
  /** Opens every hire the headline counted. */
  onTotalClick?: () => void;
  /** Opens the accepted offers still awaiting their start; without it the count is a plain badge. */
  onAwaitingClick?: () => void;
  /**
   * The requisition a hire filled. With it, the bars can be colored by the
   * role's exempt status or level ladder (S, P, M); without it they cannot.
   */
  requisitionOfHire?: (candidateId: string) => Requisition | undefined;
  /**
   * The requisitions in the master filters' scope. With them, a line on a
   * right-hand axis counts the reqs open at the end of each period.
   */
  requisitions?: Requisition[];
}

/** What the bars are colored by: one color for every hire, exempt status, or the S/P/M level ladder. */
type HiresSplit = 'none' | 'exempt' | 'ladder';
interface HireSegment { key: string; label: string; color: string }

// Bottom to top: the hourly and support work first, the most senior on top.
const SPLIT_SEGMENTS: Record<Exclude<HiresSplit, 'none'>, HireSegment[]> = {
  exempt: EXEMPT_ORDER.map(k => ({
    key: k,
    label: EXEMPT_LABEL[k],
    color: k === 'non-exempt' ? CHART_PALETTE.PRIMARY : k === 'exempt' ? CHART_PALETTE.SECONDARY : CHART_PALETTE.MUTED,
  })),
  ladder: LADDER_ORDER.map(k => ({
    key: k,
    label: LADDER_LABEL[k],
    color: k === 'S' ? CHART_PALETTE.PRIMARY : k === 'P' ? CHART_PALETTE.QUATERNARY : k === 'M' ? CHART_PALETTE.TERTIARY : CHART_PALETTE.MUTED,
  })),
};

const SPLIT_OPTIONS: Array<{ value: HiresSplit; label: string }> = [
  { value: 'none', label: 'Hires' },
  { value: 'exempt', label: 'Exempt status' },
  { value: 'ladder', label: 'Level' },
];

const segKey = (key: string) => `seg_${key}`;

const PERIODS: Array<{ id: HiresPeriod; label: string }> = [
  { id: 'week', label: 'Weekly' },
  { id: 'month', label: 'Monthly' },
  { id: 'quarter', label: 'Quarterly' },
  { id: 'year', label: 'Annual' },
];

const PERIOD_RULE: Record<HiresPeriod, string> = {
  week: 'weeks run Monday to Sunday',
  month: 'calendar months',
  quarter: 'calendar quarters',
  year: 'calendar years',
};

const PERIOD_NOUN: Record<HiresPeriod, string> = { week: 'Week', month: 'Month', quarter: 'Quarter', year: 'Year' };
/** The landing's legend abbreviates: "Avg 1/wk". */
const PERIOD_SHORT: Record<HiresPeriod, string> = { week: 'wk', month: 'mo', quarter: 'qtr', year: 'yr' };

const HIRED_COLOR = STAGE_COLORS.HIRED;
// Pink: clear of the hires green and every split color.
const OPEN_REQS_COLOR = CHART_PALETTE.SENARY;
// Gray: demand beside the green of hires, clear of every split color.
const OPENINGS_COLOR = 'hsl(var(--muted-foreground) / 0.45)';
// Same hue, lighter: expected hires are the not-yet-real part of the bar. A
// theme-token tint with an outline in the full token colour, not a hex with
// alpha: the tint alone vanished against the dark card, the outline keeps the
// bar's edge at 3:1 against the card in both themes.
const EXPECTED_COLOR = 'hsl(var(--success) / 0.35)';
const EXPECTED_OUTLINE = 'hsl(var(--success))';

/** The lines a reader can switch off from the legend. Every one starts on. */
type HiresLayer = 'average' | 'trend' | 'openReqs' | 'openings';
type HiresLayers = Record<HiresLayer, boolean>;
const ALL_LAYERS: HiresLayers = { average: true, trend: true, openReqs: true, openings: true };
const LAYERS_KEY = 'cc-hires-layers';

function readLayers(): HiresLayers {
  try {
    const v = JSON.parse(localStorage.getItem(LAYERS_KEY) ?? 'null') as Partial<HiresLayers> | null;
    return v && typeof v === 'object' ? { ...ALL_LAYERS, ...Object.fromEntries(Object.entries(v).filter(([, on]) => typeof on === 'boolean')) } : ALL_LAYERS;
  } catch {
    return ALL_LAYERS;
  }
}

/**
 * A legend entry that switches its line on and off. Its state is drawn, not
 * implied: on, a filled swatch; off, an outlined one and a struck-through
 * label. It stays in the legend either way so the reader can switch it back on.
 */
function LayerToggle({ on, onToggle, label, testId, swatch, children, interactive = true }: { on: boolean; onToggle: () => void; label: string; testId: string; swatch: React.ReactNode; children: React.ReactNode; interactive?: boolean }) {
  if (!interactive) return <span className="flex items-center gap-1.5" data-testid={testId}><span aria-hidden="true">{swatch}</span>{children}</span>;
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onToggle}
      title={on ? `Click to hide the ${label}` : `Click to show the ${label}`}
      data-testid={testId}
      className={`flex items-center gap-1.5 min-h-[44px] md:min-h-[32px] rounded-sm px-1 -mx-1 text-left transition-colors hover:text-foreground hover:outline hover:outline-1 hover:outline-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${on ? '' : 'text-muted-foreground/70'}`}
    >
      <span aria-hidden="true">{swatch}</span>
      <span className={on ? '' : 'line-through decoration-muted-foreground/60'}>{children}</span>
    </button>
  );
}

/** A legend swatch for a bar: filled while its layer is on, an outline of the same colour while it is off. */
function BarSwatch({ color, on, outline }: { color: string; on: boolean; outline?: string }) {
  return (
    <span
      className="inline-block w-2.5 h-2.5 rounded-sm align-middle"
      style={on
        ? { backgroundColor: color, ...(outline ? { border: `1px solid ${outline}` } : {}) }
        : { backgroundColor: 'transparent', border: `1px solid ${outline ?? color}` }}
    />
  );
}

/** A legend swatch for a line: solid while its layer is on, a faint dotted stroke while it is off. */
function LineSwatch({ on, color, dashed = false }: { on: boolean; color: string; dashed?: boolean }) {
  return (
    <span
      className="inline-block w-4 border-t-2 align-middle"
      style={{ borderColor: color, borderTopStyle: on ? (dashed ? 'dashed' : 'solid') : 'dotted', opacity: on ? 1 : 0.5 }}
    />
  );
}

const HISTORY_ERROR = 'Hires from before the data window could not be loaded';

const day = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

type ComparisonDirection = 'up' | 'down' | 'flat';

/** The prior-period pill, tinted as KPICardV2 tints its trend: more hires is up. */
const COMPARISON_PILL: Record<ComparisonDirection, string> = {
  up: 'bg-success/10 text-success ring-success/25',
  down: 'bg-destructive/10 text-destructive ring-destructive/25',
  flat: 'bg-muted/60 text-muted-foreground ring-border',
};

/**
 * The like-for-like comparison, said two ways: a sentence for a screen reader
 * ("3 more than the 41 in Aug 11 – 31, same days elapsed") and, on screen, a
 * pill with the difference beside what it is measured against.
 */
export function describeComparison(o: HiringOutcomes) {
  const c = o.comparison;
  if (!c) return null;
  const diff = o.total - c.priorTotal;
  const elapsed = c.elapsedToDate ? ', same days elapsed' : '';
  const direction: ComparisonDirection = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
  return {
    sentence: `${diff === 0 ? `Level with the ${c.label}` : `${Math.abs(diff).toLocaleString()} ${diff > 0 ? 'more' : 'fewer'} than the ${c.label}`}${elapsed}`,
    direction,
    Icon: direction === 'up' ? TrendingUp : direction === 'down' ? TrendingDown : Minus,
    pill: diff === 0 ? 'Level' : `${diff > 0 ? '+' : '−'}${Math.abs(diff).toLocaleString()}`,
    against: `${diff === 0 ? 'with the' : 'vs'} ${c.label}${elapsed}`,
  };
}

/** "dated by offer acceptance" opens the caption, so it takes a capital. */
const sentenceStart = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/**
 * The y-axis is scaled to hires, not to hires plus expected: one period
 * holding every pending offer otherwise sets the scale and flattens every real
 * week into the bottom of the chart. The cap is only applied when a stacked
 * bar would run past a quarter above the busiest week; a bar it cuts carries
 * its expected hires as a label, so nothing is hidden.
 */
const Y_HEADROOM = 1.25;
export function hiresAxisCap(rows: Array<{ hires: number; expected: number | null; openings?: number | null }>): number | null {
  // Openings opened sit beside the hires on the same scale, so they set it too.
  const maxHires = rows.reduce((m, r) => Math.max(m, r.hires, r.openings ?? 0), 0);
  const maxStack = rows.reduce((m, r) => Math.max(m, r.hires + (r.expected ?? 0), r.openings ?? 0), 0);
  if (maxHires === 0 || maxStack <= maxHires * Y_HEADROOM) return null;
  const top = maxHires * Y_HEADROOM;
  // A round top so the ticks land on whole steps.
  const cap = top <= 10 ? Math.ceil(top) : Math.ceil(top / 5) * 5;
  // Rounding up can clear every bar: then nothing is cut and no cap is claimed.
  return maxStack <= cap ? null : cap;
}

/**
 * Whole-number ticks for a capped axis, ending exactly at the cap: four to
 * six of them on a round step where the cap allows one, so a count axis never
 * reads 0, 7, 14, 21, 25.
 */
export function hiresAxisTicks(cap: number): number[] {
  const steps = [5, 4, 3].filter(n => cap % n === 0).map(n => cap / n);
  const round = (s: number) => s === 1 || s === 2 || s % 5 === 0;
  const even = steps.find(round) ?? steps[0];
  if (even !== undefined) return Array.from({ length: cap / even + 1 }, (_, i) => i * even);
  // No even split into 3–5 steps (a prime cap): whole steps, then the cap,
  // dropping the step that would sit within half a step of it.
  const step = Math.max(1, Math.ceil(cap / 4));
  const ticks: number[] = [];
  for (let v = 0; v < cap - step / 2; v += step) ticks.push(v);
  ticks.push(cap);
  return ticks;
}

export function HiresTrendV2({ outcomes, scopeLabel = null, requestedPeriod, onPeriodChange, computing = false, historyStatus = 'ready', onRetryHistory, onPeriodClick, onTotalClick, onAwaitingClick, requisitionOfHire, requisitions }: HiresTrendV2Props) {
  const { trend, period } = outcomes;
  const [showTable, setShowTable] = useState(false);
  const [split, setSplit] = useState<HiresSplit>('none');
  // The landing's example always shows every line; in the app the reader's choice is kept per browser.
  const compact = useCompactPresentation();
  const [storedLayers, setStoredLayers] = useState<HiresLayers>(readLayers);
  const layers = compact ? ALL_LAYERS : storedLayers;
  const toggleLayer = useCallback((layer: HiresLayer) => {
    setStoredLayers(prev => {
      const next = { ...prev, [layer]: !prev[layer] };
      try { localStorage.setItem(LAYERS_KEY, JSON.stringify(next)); } catch { /* per-browser convenience only */ }
      return next;
    });
  }, []);

  // Each period's hires by the chosen split, and the range's totals. A
  // segment no hire in range falls in is not drawn or listed.
  const splitCounts = useMemo(() => {
    if (split === 'none' || !requisitionOfHire) return null;
    const classify = split === 'exempt'
      ? (id: string) => exemptStatusOf(requisitionOfHire(id))
      : (id: string) => levelLadderOf(requisitionOfHire(id));
    const totals = new Map<string, number>();
    const perBucket = trend.buckets.map(b => {
      const counts = new Map<string, number>();
      for (const id of b.hiredIds) {
        const key = classify(id);
        counts.set(key, (counts.get(key) ?? 0) + 1);
        totals.set(key, (totals.get(key) ?? 0) + 1);
      }
      return counts;
    });
    const segments = SPLIT_SEGMENTS[split].filter(seg => (totals.get(seg.key) ?? 0) > 0);
    const all = [...totals.values()].reduce((a, n) => a + n, 0);
    return { segments, perBucket, totals, all };
  }, [split, requisitionOfHire, trend.buckets]);
  // An option is offered only when some hire in range records it.
  const splitAvailable = useMemo(() => {
    if (!requisitionOfHire) return { exempt: false, ladder: false };
    let exempt = false;
    let ladder = false;
    for (const b of trend.buckets) {
      for (const id of b.hiredIds) {
        const req = requisitionOfHire(id);
        if (!exempt && exemptStatusOf(req) !== 'unknown') exempt = true;
        if (!ladder && levelLadderOf(req) !== 'unknown') ladder = true;
        if (exempt && ladder) return { exempt, ladder };
      }
    }
    return { exempt, ladder };
  }, [requisitionOfHire, trend.buckets]);
  // Reqs open at each period's end, rebuilt from opening and close dates.
  const openReqs = useMemo(() => (requisitions ? openReqsAtPeriodEnd(requisitions, trend.buckets) : null), [requisitions, trend.buckets]);
  const openReqsAvailable = openReqs !== null && openReqs.byBucket.some(ids => ids !== null && ids.length > 0);
  const openReqsShown = openReqsAvailable && layers.openReqs;
  const openReqCountOf = useCallback((index: number): number | null => openReqs?.byBucket[index]?.length ?? null, [openReqs]);
  // Openings opened in each period, each on its own date (a reopen adds the opening it opened).
  const openings = useMemo(() => (requisitions ? openingsOpenedPerPeriod(requisitions, trend.buckets) : null), [requisitions, trend.buckets]);
  const openingsAvailable = openings !== null && openings.byBucket.some(list => list !== null && list.length > 0);
  const openingsShown = openingsAvailable && layers.openings;
  const openingsCountOf = useCallback((index: number): number | null => openings?.byBucket[index]?.length ?? null, [openings]);
  // Reqs with no opening records counted in the periods shown (each once, at the date it opened).
  const openingsNoRecords = useMemo(() => new Set((openings?.byBucket ?? []).flatMap(list => (list ?? []).filter(o => o.openingId === null).map(o => o.reqId))).size, [openings]);
  const [sortColumn, setSortColumn] = useState<string>('period');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');

  // The average and trend of the complete periods. Drawn only on a complete
  // hire history: missing early hires would bend both.
  const pace = useMemo(() => (historyStatus === 'ready' ? hiresPace(trend.buckets, trend.firstRecordAt) : null), [trend.buckets, trend.firstRecordAt, historyStatus]);

  const chartData = useMemo(() => trend.buckets.map((b, index) => ({
    index,
    label: b.label,
    rangeLabel: b.isCurrent ? `${b.rangeLabel} · in progress` : b.rangeLabel,
    isCurrent: b.isCurrent,
    // A period still to come with nobody hired in it has no Hired line in
    // the tooltip (filterNull), rather than "Hired: 0". The stack reads null as 0.
    hires: b.isFuture && b.hires === 0 ? null : b.hires,
    // Null, not 0, when nothing is pending: the tooltip then skips the line (filterNull).
    expected: b.pendingOffers > 0 ? b.expected : null,
    pendingOffers: b.pendingOffers,
    isFuture: b.isFuture,
    cut: b.inRange !== null,
    trend: layers.trend ? pace?.trend?.byIndex.get(index) ?? null : null,
    openReqs: openReqsShown ? openReqCountOf(index) : null,
    openings: openingsShown ? openingsCountOf(index) : null,
    // The split's counts; null (not 0) where none, so the tooltip skips the line.
    ...(splitCounts ? Object.fromEntries(splitCounts.segments.map(seg => [segKey(seg.key), splitCounts.perBucket[index].get(seg.key) || null])) : {}),
  })), [trend.buckets, pace, splitCounts, openReqsShown, openReqCountOf, layers.trend, openingsShown, openingsCountOf]);
  const perPeriod = `a ${PERIOD_NOUN[period].toLowerCase()}`;
  const fmtPace = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 1 });
  // Periods the date range cuts short are drawn lighter, and the caption says why.
  const cutPeriods = trend.buckets.filter(b => b.inRange !== null).length;

  // Mobile geometry comes from the shared defaults; the desktop chart keeps
  // the height it had.
  const chart = useChartDefaults(chartData.length);

  const hasData = trend.totalHires > 0 || trend.pendingOffers > 0;
  // Nothing loaded in range and the history not in (loading or failed): the
  // total is unknown, not 0.
  const totalUnknown = !hasData && historyStatus !== 'ready';
  // The history read failed and nothing is loaded: there are no rows to show,
  // so the button stays in place but cannot be pressed.
  const noRowsToShow = !hasData && historyStatus === 'error';
  // Recharts hands the clicked row's data back; the index finds its bucket.
  const openBar = (data: unknown) => {
    const row = (data as { index?: number } | null) ?? null;
    if (!onPeriodClick || row?.index == null) return;
    const bucket = trend.buckets[row.index];
    if (bucket) onPeriodClick(bucket);
  };
  // Say where the offers actually went: one already past its usual decision
  // time sits in the period under way, not "Nd after the offer date".
  const currentPeriod = `the current ${PERIOD_NOUN[period].toLowerCase()}`;
  const lagNote = trend.medianDecisionDays == null || trend.placedNow === trend.pendingOffers
    ? `placed in ${currentPeriod}`
    : trend.placedNow === 0
      ? `placed ${Math.round(trend.medianDecisionDays)}d after the offer date`
      : `placed ${Math.round(trend.medianDecisionDays)}d after the offer date, or in ${currentPeriod} when that has passed`;

  const yCap = useMemo(() => hiresAxisCap(chartData.map(r => ({ hires: r.hires ?? 0, expected: r.expected, openings: r.openings }))), [chartData]);
  // A bar the capped axis cuts prints its expected hires at the top, inside
  // the bar, in the chart's own ink with a card-coloured halo for contrast.
  // Whole hires: a cut bar holds more than the axis shows, so the figure only
  // says how far past it runs; "+77.0" read as false precision. The tooltip
  // and the table keep the decimal.
  const renderCutLabel = (props: unknown) => {
    const { index, viewBox } = props as { index?: number; viewBox?: { x?: number; y?: number; width?: number } };
    const row = index != null ? chartData[index] : undefined;
    if (yCap === null || !row || row.expected == null || (row.hires ?? 0) + row.expected <= yCap) return null;
    const x = (viewBox?.x ?? 0) + (viewBox?.width ?? 0) / 2;
    const y = (viewBox?.y ?? 0) + 14;
    return (
      // pointerEvents none: a click on the figure reaches the bar and opens its rows.
      <text x={x} y={y} textAnchor="middle" fontSize={11} fontWeight={600} fill="hsl(var(--foreground))" stroke="hsl(var(--card))" strokeWidth={3} paintOrder="stroke" pointerEvents="none" className="tabular-nums">
        +{Math.round(row.expected).toLocaleString()}
      </text>
    );
  };

  // Under the chart, in the open: what the expected part of the bars adds up
  // to, and any gap in the hire history (a number that may be missing hires).
  const expectedLine = trend.pendingOffers > 0
    ? `Expected: ${trend.pendingOffers} pending ${trend.pendingOffers === 1 ? 'offer' : 'offers'} ≈ ${trend.totalExpected.toFixed(1)} hires, ${lagNote}${outcomes.unestimated.count > 0 ? `, ${outcomes.unestimated.count} unestimated` : ''}.`
    : null;
  const historyLine = historyStatus === 'loading'
    ? 'Loading hires from before the data window.'
    : historyStatus === 'error' ? `${HISTORY_ERROR}, so earlier periods are incomplete.` : null;
  // The method, behind "How this chart counts": every rule a reader needs to
  // read the bars exactly, none of it in the way of the number and the shape.
  const footnote = [
    cutPeriods > 0 ? `Striped bars are ${PERIOD_NOUN[period].toLowerCase()}s the date range cuts short, labelled with the days it holds.` : null,
    trend.truncated
      ? `The axis shows the last ${trend.truncated.shownPeriods} periods from ${trend.truncated.shownFrom.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}, ${trend.truncated.shownHires.toLocaleString()} hired in them.`
      : null,
    yCap !== null ? `The scale follows hires${openingsShown ? ' and openings' : ''}: a bar that runs past it is cut, with its expected hires printed at the top.` : null,
    openReqsShown
      ? `Open reqs (right axis) are those open at each ${PERIOD_NOUN[period].toLowerCase()}'s end, and now for the one under way, rebuilt from opening and close dates. The ATS keeps no history of holds, so a paused role counts as open${openReqs && openReqs.undatedReqIds.length > 0 ? `; ${openReqs.undatedReqIds.length.toLocaleString()} ${openReqs.undatedReqIds.length === 1 ? 'req has' : 'reqs have'} no dates to place and ${openReqs.undatedReqIds.length === 1 ? 'is' : 'are'} left out` : ''}.`
      : null,
    openingsShown
      ? `Openings opened counts each opening the ATS records, on its own opened date, so reopening a req adds only the opening it opened, never a second req.${openingsNoRecords > 0 ? ` ${openingsNoRecords.toLocaleString()} ${openingsNoRecords === 1 ? 'req has' : 'reqs have'} no opening records and ${openingsNoRecords === 1 ? 'counts' : 'count'} once, at the date it opened.` : ''}`
      : null,
  ].filter((s): s is string => s !== null);

  const retry = onRetryHistory && (
    <Button variant="ghost" size="sm" icon={RotateCcw} onClick={onRetryHistory}>Retry</Button>
  );

  // The same buckets as a table: the keyboard's route to a period's rows,
  // and a reader's route to the exact numbers behind the bars.
  const tableRows = useMemo(() => {
    const dir = sortDirection === 'asc' ? 1 : -1;
    const val = (b: HiresPeriodBucket): number => {
      switch (sortColumn) {
        case 'hires': return b.hires;
        case 'pending': return b.pendingOffers;
        case 'expected': return b.expected;
        // Hidden with its line: the table falls back to period order.
        case 'openReqs': return openReqsShown ? openReqCountOf(trend.buckets.indexOf(b)) ?? -1 : b.periodStart.getTime();
        case 'openings': return openingsShown ? openingsCountOf(trend.buckets.indexOf(b)) ?? -1 : b.periodStart.getTime();
        default: return b.periodStart.getTime();
      }
    };
    return [...trend.buckets].sort((a, b) => (val(a) - val(b)) * dir || a.periodStart.getTime() - b.periodStart.getTime());
  }, [trend.buckets, sortColumn, sortDirection, openReqCountOf, openReqsShown, openingsCountOf, openingsShown]);
  const tableColumns: DataTableColumn<HiresPeriodBucket>[] = [
    { key: 'period', header: PERIOD_NOUN[period], sortable: true, render: b => <span className="text-foreground">{b.rangeLabel}{b.isCurrent ? ' · in progress' : ''}</span> },
    { key: 'hires', header: 'Hired', align: 'right', sortable: true, width: '100px', cellClass: 'tabular-nums', render: b => b.hires },
    ...(splitCounts ? splitCounts.segments.map((seg): DataTableColumn<HiresPeriodBucket> => ({
      key: segKey(seg.key),
      header: seg.label,
      align: 'right',
      width: '110px',
      cellClass: 'tabular-nums',
      render: b => (splitCounts.perBucket[trend.buckets.indexOf(b)]?.get(seg.key) ?? 0).toLocaleString(),
    })) : []),
    { key: 'pending', header: 'Pending offers', align: 'right', sortable: true, width: '130px', cellClass: 'tabular-nums text-muted-foreground', render: b => b.pendingOffers },
    { key: 'expected', header: 'Expected', align: 'right', sortable: true, width: '110px', cellClass: 'tabular-nums text-muted-foreground', render: b => (b.pendingOffers > 0 ? b.expected.toFixed(1) : NA) },
    ...(openingsShown ? [{
      key: 'openings', header: 'Openings opened', align: 'right', sortable: true, width: '130px', cellClass: 'tabular-nums text-muted-foreground',
      render: (b: HiresPeriodBucket) => openingsCountOf(trend.buckets.indexOf(b))?.toLocaleString() ?? NA,
    } as DataTableColumn<HiresPeriodBucket>] : []),
    ...(openReqsShown ? [{
      key: 'openReqs', header: 'Open reqs', align: 'right', sortable: true, width: '110px', cellClass: 'tabular-nums text-muted-foreground',
      render: (b: HiresPeriodBucket) => openReqCountOf(trend.buckets.indexOf(b))?.toLocaleString() ?? NA,
    } as DataTableColumn<HiresPeriodBucket>] : []),
  ];

  // Said only when it is a caveat: a complete history is the ordinary state
  // and needs no badge of its own.
  const completeness = historyStatus === 'ready'
    ? null
    : historyStatus === 'error'
      ? { tone: 'warning' as const, label: 'History incomplete' }
      : { tone: 'neutral' as const, label: 'History loading' };
  // The public landing's example (compact, read above): the number, the chart
  // and its legend; the method (subtitle, footnote, history badge, comparison
  // window) stays in the app.
  const comparison = compact ? null : describeComparison(outcomes);
  const rangeLabel = `${day(outcomes.range.startDate)} – ${day(outcomes.range.endDate)}`;

  return (
    <div>
      <CommandCenterSectionHeader
        icon={UserCheck}
        title={scopeLabel ? `Hires · ${scopeLabel}` : 'Hires'}
        help={<p>People hired in the selected range, by period, against the prior period. Pending offers are shown as expected hires where their decision is likely to land. {sentenceStart(outcomes.basisLabel)}; {PERIOD_RULE[period]}.</p>}
      />
    <div className="glass-panel">
      {/* Toolbar: the period switch, and why it shows another period when the
          one asked for would not fit. How a hire is dated is in the "?". */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 md:gap-3 px-4 py-3 border-b border-border">
        <div className="min-w-0">
          {!compact && outcomes.periodNote && <p className="text-xs text-muted-foreground">{sentenceStart(outcomes.periodNote)}</p>}
        </div>
        {/* Four periods do not fit across 390px; the track scrolls rather
            than clipping the last option. */}
        <Segmented
          ariaLabel="Period"
          value={requestedPeriod}
          onChange={onPeriodChange}
          options={PERIODS.map((p) => ({ value: p.id, label: p.label }))}
          className="max-w-full overflow-x-auto md:overflow-x-visible"
        />
      </div>

      {/* The headline: the one number, what it means, and how it compares.
          A bold number, not a gauge; the chart below carries the shape. Set
          in KPICardV2's metric type: sentence-case muted label, the value in
          the sans face with tabular figures, the prior period as a pill. */}
      <div className="px-4 pt-4 flex flex-col md:flex-row md:items-end md:justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium leading-snug text-muted-foreground">
            {outcomes.basis === 'accepted' ? 'Hired · offers accepted' : 'Hired'}
          </div>
          <div className="flex items-baseline gap-3 flex-wrap">
            {onTotalClick ? (
              <button
                type="button"
                onClick={onTotalClick}
                disabled={noRowsToShow}
                title={noRowsToShow ? 'No hires are loaded: the hire history did not load' : undefined}
                className="text-3xl font-semibold tracking-tight text-foreground tabular-nums leading-none rounded-sm hover:text-primary disabled:cursor-not-allowed disabled:hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary min-h-[44px] min-w-[44px] text-left"
                aria-label={noRowsToShow
                  ? `Hires in ${rangeLabel} not known: the hire history did not load, so there is no one to show`
                  : totalUnknown ? `Hires in ${rangeLabel} not known yet: see who is loaded` : `${outcomes.total.toLocaleString()} hired in ${rangeLabel}: see who`}
                data-testid="hires-headline"
              >
                {totalUnknown ? <span className="text-muted-foreground">{NA}</span> : outcomes.total.toLocaleString()}
              </button>
            ) : (
              <span className="text-3xl font-semibold tracking-tight text-foreground tabular-nums leading-none" data-testid="hires-headline">{totalUnknown ? <span className="text-muted-foreground">{NA}</span> : outcomes.total.toLocaleString()}</span>
            )}
            <span className="text-sm text-muted-foreground">{rangeLabel}</span>
          </div>
          {comparison && (
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs" data-testid="hires-comparison">
              <span className="sr-only">{comparison.sentence}</span>
              <span aria-hidden="true" className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-1.5 py-0.5 font-medium tabular-nums ring-1 ring-inset ${COMPARISON_PILL[comparison.direction]}`}>
                <comparison.Icon className="w-3 h-3 shrink-0" />
                {comparison.pill}
              </span>
              <span aria-hidden="true" className="text-muted-foreground">{comparison.against}</span>
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {outcomes.awaitingStart && outcomes.awaitingStart.count > 0 && (onAwaitingClick
            ? (
              <button type="button" onClick={onAwaitingClick} aria-label={`${outcomes.awaitingStart.count} accepted, awaiting start: see who`} className="inline-flex min-h-[44px] items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
                <Badge tone="info" className="hover:brightness-110">{outcomes.awaitingStart.count} accepted, awaiting start</Badge>
              </button>
            )
            : <Badge tone="info">{outcomes.awaitingStart.count} accepted, awaiting start</Badge>
          )}
          {!compact && completeness && <Badge tone={completeness.tone}>{completeness.label}</Badge>}
          {/* Retry sits with the badge it clears. With no chart, the empty
              state below carries its own. */}
          {historyStatus === 'error' && hasData && retry}
        </div>
      </div>

      <div className="p-4">
        {!hasData ? (
          computing || historyStatus === 'loading' ? (
            // Loading, incomplete and confirmed-empty are different states. A
            // range before the data window is empty until the ledger lands;
            // saying "no hires" meanwhile was a claim the data had not made.
            <div>
              <ChartSkeletonV2 height={220} bars={6} />
              {historyStatus === 'loading' && !computing && (
                <p className="mt-2 text-xs text-muted-foreground">Loading hires from before the data window…</p>
              )}
            </div>
          ) : historyStatus === 'error' ? (
            <EmptyStateV2
              size="sm"
              tone="danger"
              title={HISTORY_ERROR}
              description="This range may not be empty: hires before the data window are missing from it."
              actions={retry}
            />
          ) : (
            <EmptyStateV2
              size="sm"
              title="No hires in this range"
              description="No candidate was hired and no offer is pending inside the current filters."
            />
          )
        ) : (
          <>
            <figure role="group" aria-label={`Hires per ${period}: ${trend.totalHires} hired in the range, ${trend.pendingOffers} pending offers expected${pace && layers.average ? `; averaging ${fmtPace(pace.average)} ${perPeriod}` : ''}${pace?.trend && layers.trend ? `${layers.average ? ',' : ';'} trend ${pace.trend.end >= pace.trend.start ? 'up' : 'down'} from ${fmtPace(pace.trend.start)} to ${fmtPace(pace.trend.end)}` : ''}${onPeriodClick ? '. Select a bar, or a row of the table below it, to see the people behind it' : ''}`} className="m-0">
              <ResponsiveContainer width="100%" height={chart.isMobile ? chart.height : 280}>
                <ComposedChart data={chartData} barCategoryGap="20%">
                  {/* A period the date range cuts short: the same green, striped, so it never reads as expected hires. */}
                  <defs>
                    <pattern id="hires-cut" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
                      <rect width="6" height="6" fill={HIRED_COLOR} fillOpacity={0.35} />
                      <rect width="3" height="6" fill={HIRED_COLOR} />
                    </pattern>
                  </defs>
                  <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
                  <XAxis
                    {...CHART_AXIS_PROPS}
                    dataKey="label"
                    {...(chart.isMobile
                      ? chart.xAxisProps
                      : { interval: 'preserveStartEnd' as const, minTickGap: 24 })}
                  />
                  <YAxis
                    {...CHART_AXIS_PROPS}
                    allowDecimals={false}
                    width={32}
                    axisLine={false}
                    {...(yCap !== null ? { domain: [0, yCap], allowDataOverflow: true, ticks: hiresAxisTicks(yCap) } : compact ? { domain: [0, (dataMax: number) => dataMax + 1] } : {})}
                  />
                  {openReqsShown && (
                    <YAxis yAxisId="reqs" orientation="right" {...CHART_AXIS_PROPS} allowDecimals={false} width={36} axisLine={false} />
                  )}
                  <Tooltip
                    filterNull
                    separator=": "
                    cursor={{ fill: 'hsl(var(--muted) / 0.3)' }}
                    // The fact before the forecast: Hired, then Expected, then Trend.
                    itemSorter={(item) => {
                      const key = String(item.dataKey);
                      // The split's segments top first, as the bar reads, then Expected and Trend.
                      const at = splitCounts ? splitCounts.segments.findIndex(seg => segKey(seg.key) === key) : -1;
                      if (at >= 0) return -1 - at;
                      return ({ hires: 0, expected: 1, openings: 1.5, trend: 2, openReqs: 3 } as Record<string, number>)[key] ?? 4;
                    }}
                    labelFormatter={(_label, payload) => (payload?.[0]?.payload as { rangeLabel?: string } | undefined)?.rangeLabel ?? String(_label)}
                    formatter={(value, name, props) => {
                      const v = typeof value === 'number' ? value : 0;
                      if (name === 'trend') return [`${fmtPace(v)} ${perPeriod}`, 'Trend'];
                      if (name === 'openReqs') return [v.toLocaleString(), (props?.payload as { isCurrent?: boolean })?.isCurrent ? 'Open reqs now' : 'Open reqs at period end'];
                      if (name === 'openings') return [v.toLocaleString(), (props?.payload as { isCurrent?: boolean })?.isCurrent ? 'Openings opened so far' : 'Openings opened'];
                      const seg = splitCounts?.segments.find(x => segKey(x.key) === name);
                      if (seg) return [v.toLocaleString(), seg.label];
                      if (name === 'expected') {
                        const offers = (props?.payload as { pendingOffers?: number })?.pendingOffers ?? 0;
                        return [`${v.toFixed(1)} from ${offers} pending ${offers === 1 ? 'offer' : 'offers'}`, 'Expected'];
                      }
                      // A period under way holds only the days so far.
                      return [v.toLocaleString(), (props?.payload as { isCurrent?: boolean })?.isCurrent ? 'Hired so far' : 'Hired'];
                    }}
                  />
                  {/* Openings opened: demand, beside the hires that fill it (its own stack, so the bars sit side by side). */}
                  {openingsShown && (
                    <Bar dataKey="openings" stackId="o" fill={OPENINGS_COLOR} radius={[3, 3, 0, 0]} maxBarSize={48} onClick={openBar} cursor={onPeriodClick ? 'pointer' : undefined}>
                      {chartData.map(row => <Cell key={row.index} fill={OPENINGS_COLOR} fillOpacity={row.cut ? 0.5 : 1} />)}
                    </Bar>
                  )}
                  {splitCounts ? splitCounts.segments.map(seg => (
                    // A period the range cuts short keeps the segment's color, lighter.
                    <Bar key={seg.key} dataKey={segKey(seg.key)} stackId="h" fill={seg.color} maxBarSize={48} isAnimationActive={false} onClick={openBar} cursor={onPeriodClick ? 'pointer' : undefined}>
                      {chartData.map(row => <Cell key={row.index} fill={seg.color} fillOpacity={row.cut ? 0.45 : 1} />)}
                    </Bar>
                  )) : (
                    <Bar dataKey="hires" stackId="h" fill={HIRED_COLOR} radius={[0, 0, 0, 0]} maxBarSize={48} isAnimationActive={false} onClick={openBar} cursor={onPeriodClick ? 'pointer' : undefined}>
                      {chartData.map(row => <Cell key={row.index} fill={row.cut ? 'url(#hires-cut)' : HIRED_COLOR} />)}
                    </Bar>
                  )}
                  {/* Keyed by the split: Recharts stacks series in the order they
                      mount, so Expected remounts after the hires segments and stays on top.
                      The stack does not animate: Recharts replays it on every redraw (a
                      drawer opening) and hides Expected's cut label while it runs. */}
                  <Bar key={`expected-${split}`} dataKey="expected" stackId="h" fill={EXPECTED_COLOR} stroke={EXPECTED_OUTLINE} strokeWidth={1} radius={[3, 3, 0, 0]} maxBarSize={48} isAnimationActive={false} onClick={openBar} cursor={onPeriodClick ? 'pointer' : undefined}>
                    {yCap !== null && <LabelList dataKey="expected" content={renderCutLabel} />}
                  </Bar>
                  {pace && layers.average && (
                    <ReferenceLine y={pace.average} stroke="hsl(var(--muted-foreground))" strokeDasharray="4 4" strokeWidth={1.5} ifOverflow="extendDomain" />
                  )}
                  {pace?.trend && layers.trend && (
                    <Line type="linear" dataKey="trend" stroke="hsl(var(--foreground))" strokeOpacity={0.8} strokeWidth={2} dot={false} activeDot={false} connectNulls isAnimationActive={false} legendType="none" />
                  )}
                  {openReqsShown && (
                    <Line yAxisId="reqs" type="linear" dataKey="openReqs" stroke={OPEN_REQS_COLOR} strokeWidth={2} dot={{ r: 2.5, fill: OPEN_REQS_COLOR, strokeWidth: 0 }} activeDot={{ r: 4 }} isAnimationActive={false} legendType="none" />
                  )}
                </ComposedChart>
              </ResponsiveContainer>
            </figure>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 md:gap-y-4 text-xs text-muted-foreground">
              {splitCounts ? splitCounts.segments.map(seg => {
                const n = splitCounts.totals.get(seg.key) ?? 0;
                return (
                  <span key={seg.key} className="flex items-center gap-1.5 tabular-nums" data-testid={`hires-split-${seg.key}`}>
                    <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: seg.color }} />
                    {seg.label} {n.toLocaleString()} ({Math.round((n / splitCounts.all) * 100)}%)
                  </span>
                );
              }) : (
                <span className="flex items-center gap-1.5">
                  <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: HIRED_COLOR }} />
                  Hired
                </span>
              )}
              <span className="flex items-center gap-1.5">
                <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: EXPECTED_COLOR, border: `1px solid ${EXPECTED_OUTLINE}` }} />
                Expected from pending offers
              </span>
              {pace && (
                <LayerToggle on={layers.average} onToggle={() => toggleLayer('average')} label="average line" testId="hires-average" interactive={!compact} swatch={<LineSwatch on={layers.average} color="hsl(var(--muted-foreground))" dashed />}>
                  {compact
                    ? `Avg ${fmtPace(pace.average)}/${PERIOD_SHORT[period]}`
                    : `Average ${fmtPace(pace.average)} ${perPeriod}, over ${pace.periods} complete ${PERIOD_NOUN[period].toLowerCase()}${pace.periods === 1 ? '' : 's'}${pace.periodsBeforeFirstRecord > 0 ? ', from the first hire or offer on record' : ''}`}
                </LayerToggle>
              )}
              {pace?.trendBelowZero && (
                <span className="text-xs text-muted-foreground" data-testid="hires-trend-omitted">
                  {compact ? 'Trend not drawn: below zero' : 'Trend line not drawn: in this view the fitted line would fall below zero hires'}
                </span>
              )}
              {pace?.trend && (
                <LayerToggle on={layers.trend} onToggle={() => toggleLayer('trend')} label="trend line" testId="hires-trend" interactive={!compact} swatch={<LineSwatch on={layers.trend} color="hsl(var(--foreground) / 0.8)" />}>
                  {compact
                    ? `Trend ${Math.abs(pace.trend.end - pace.trend.start) < 0.05 ? fmtPace(pace.trend.end) : `${fmtPace(pace.trend.start)} → ${fmtPace(pace.trend.end)}`}/${PERIOD_SHORT[period]}`
                    : `Trend ${Math.abs(pace.trend.end - pace.trend.start) < 0.05 ? `flat at ${fmtPace(pace.trend.end)}` : `${pace.trend.end > pace.trend.start ? 'up' : 'down'} from ${fmtPace(pace.trend.start)} to ${fmtPace(pace.trend.end)}`} ${perPeriod}`}
                </LayerToggle>
              )}
              {openingsAvailable && (
                <LayerToggle on={layers.openings} onToggle={() => toggleLayer('openings')} label="openings opened bars" testId="hires-openings" interactive={!compact} swatch={<BarSwatch on={layers.openings} color={OPENINGS_COLOR} outline="hsl(var(--muted-foreground))" />}>
                  Openings opened
                </LayerToggle>
              )}
              {openReqsAvailable && (
                <LayerToggle on={layers.openReqs} onToggle={() => toggleLayer('openReqs')} label="open reqs line" testId="hires-open-reqs" interactive={!compact} swatch={<LineSwatch on={layers.openReqs} color={OPEN_REQS_COLOR} />}>
                  Open reqs (right axis)
                </LayerToggle>
              )}
              {!compact && (splitAvailable.exempt || splitAvailable.ladder) && (
                <div className="ml-auto flex items-center gap-2">
                  <span className="text-xs text-muted-foreground" id="hires-split-label">Color by</span>
                  <Segmented
                    ariaLabel="Color bars by"
                    size="sm"
                    value={split}
                    onChange={setSplit}
                    options={SPLIT_OPTIONS.map(o => ({ ...o, disabled: o.value === 'exempt' ? !splitAvailable.exempt : o.value === 'ladder' ? !splitAvailable.ladder : false }))}
                  />
                </div>
              )}
              <Button variant="ghost" size="sm" icon={Table2} onClick={() => setShowTable(v => !v)} className={`${!compact && (splitAvailable.exempt || splitAvailable.ladder) ? '' : 'ml-auto '}text-muted-foreground`} aria-expanded={showTable}>
                {showTable ? 'Hide table' : 'Show as table'}
              </Button>
            </div>
            {!compact && (expectedLine || historyLine) && (
              <p className="mt-1 text-xs text-muted-foreground" data-testid="hires-expected">{[expectedLine, historyLine].filter(Boolean).join(' ')}</p>
            )}
            {/* The method, one tap away. Kept mounted (hidden while closed) so
                the rules stay in the page for a reader who opens it later. */}
            {footnote.length > 0 && !compact && (
              <Disclosure summary="How this chart counts" variant="inline" size="sm" keepMounted className="mt-1">
                <p data-testid="hires-footnote">{footnote.join(' ')}</p>
              </Disclosure>
            )}
            {showTable && (
              <div className="mt-3">
                <DataTableV2<HiresPeriodBucket>
                  columns={tableColumns}
                  data={tableRows}
                  keyExtractor={b => b.periodStart.toISOString()}
                  sortColumn={sortColumn}
                  sortDirection={sortDirection}
                  onSort={(c, d) => { setSortColumn(c); setSortDirection(d); }}
                  onRowClick={onPeriodClick}
                  density="compact"
                  caption={`Hires per ${period}, with the pending offers expected in each; select a row to see the people behind it`}
                  rowLabel={b => b.rangeLabel}
                  mobileCards={{ titleKey: 'period', primaryKeys: ['hires', 'pending', 'expected', ...(openingsShown ? ['openings'] : []), ...(openReqsShown ? ['openReqs'] : [])], mobilePageSize: 8 }}
                  minWidth="480px"
                />
              </div>
            )}
          </>
        )}
      </div>
    </div>
    </div>
  );
}
