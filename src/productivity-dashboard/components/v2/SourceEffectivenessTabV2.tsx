'use client';

// Source Effectiveness Tab V2 Component
// Analyzes recruiting channel performance (Referral vs Inbound vs Sourced etc)

import React, { JSX, useState, useMemo } from 'react';
import {
    BarChart,
    Bar,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
    Cell
} from 'recharts';
import { Download, BarChart3 } from 'lucide-react';
import { DataTableV2, type DataTableColumn } from './table';
import { MobileSection } from './MobileSection';
import { SourceEffectivenessMetrics, SourceMetrics, StageFunnelData } from '../../types';
import { SubViewHeader } from './SubViewHeader';
import { AnimatedEntry, AnimatedCardRow } from './AnimatedEntry';
import { LabelTitle, PanelTitle } from './HeadingsV2';
import { SectionHeaderV2 } from './SectionHeaderV2';
import { KPICardV2 } from './KPICardV2';
import { SOURCE_MIX_TILE_HELP } from './kpiTileHelp';
import { MobileKpiGrid } from './MobileKpiGrid';
import { EmptyStateV2 } from './EmptyStateV2';
import { ChartSkeletonV2, TableSkeletonV2 } from './ChartSkeletonV2';
import { useMetricsReadiness } from '../../hooks/useMetricsReadiness';
import { useIsMobile } from '../../hooks/useIsMobile';
import { Badge, Button, Segmented } from '../common/controls';
import { SOURCE_MIX_PAGE_HELP, SOURCE_MIX_PANEL_HELP } from '../../help/pageHelp';
import { useDashboard } from '../../hooks/useDashboardContext';
import { isBenchmarkEligibleSource } from '../../services/enrichment/selectors';
import { arrayToCSV, downloadCSV } from '../../services/exportService';
import { useSoWhatRegister } from '../../hooks/useSoWhat';
import type { PageFactPack } from '../../types/soWhatTypes';
import { collectKeyPaths } from '../../services/soWhatScrubber';
import { CHART_AXIS_PROPS, CHART_GRID_PROPS } from '../../services/chartTheme';
import { MIN_SAMPLE } from '../../services/expectedHiresService';
import { MIN_SOURCE_RATE_SAMPLE } from '../../services/metricsEngine';
import { useChartScale, ScaleToggle } from '../../hooks/useChartScale';
import { getSourceColor } from '../../chartColors';
import { formatDateRange, formatPct, NA } from './format';
import { CountShareSwitch, formatShare, pctTick, sharePct, useCountShare } from './CountShareSwitch';
import { acceptRatePoints } from '../common/qualityHelpContent';
import { useEvidence } from './evidence';
import { evidenceLookup, evidenceRowsForIds, evidenceSection } from '../../services/evidenceRows';
import type { EvidenceRow } from '../../types/evidence';
import { relatedPages } from './pageMeta';

interface SourceEffectivenessTabV2Props {
    /** Metrics grouped by normalized channel (Applied (Job Board), Referral, ...). */
    data: SourceEffectivenessMetrics;
    /** Same metrics grouped by the ATS's specific source (Indeed, LinkedIn, careers page, ...). */
    dataBySource?: SourceEffectivenessMetrics;
}

type SourceGroupingView = 'category' | 'source';
const SOURCE_GROUPING_KEY = 'platovue.sourceMix.grouping';

function readStoredGrouping(): SourceGroupingView {
    try {
        return window.localStorage.getItem(SOURCE_GROUPING_KEY) === 'source' ? 'source' : 'category';
    } catch {
        return 'category';
    }
}

// Reusable component for source color indicator
interface SourceColorDotProps {
    source: string;
    size?: number;
}

function SourceColorDot({ source, size = 8 }: SourceColorDotProps): JSX.Element {
    return (
        <span
            className="rounded-full inline-block"
            style={{ width: size, height: size, background: getSourceColor(source) }}
        />
    );
}

// Efficiency channel data type
interface EfficiencyChannel {
    source: string;
    candidates: number;
    hires: number;
    candidatesPerHire: number | null;
    efficiencyVsAvg: number | null;
    isMirage: boolean;
    isEfficient: boolean;
    hireRate: number | null;
    isBenchmarkEligible: boolean;
}

// Channel card for mirage/efficient channels. No caption: what Mirage and
// Efficient mean is in the page's help and on each table badge.
interface ChannelCardProps {
    title: string;
    channels: EfficiencyChannel[];
    variant: 'danger' | 'success';
    /** Opens the candidates behind the channel's numbers. */
    onPick: (source: string) => void;
}

function ChannelCard({ title, channels, variant, onPick }: ChannelCardProps): JSX.Element {
    const textClass = variant === 'danger' ? 'text-destructive' : 'text-success';
    const bgClass = variant === 'danger' ? 'bg-destructive/5' : 'bg-success/5';
    const borderColor = variant === 'danger' ? 'hsl(var(--destructive))' : 'hsl(var(--success))';

    return (
        <div className="glass-panel h-full" style={{ borderLeftWidth: '4px', borderLeftColor: borderColor }}>
            <div className={`px-4 py-3 ${bgClass}`}>
                <PanelTitle className={textClass}>{title}</PanelTitle>
            </div>
            <div className="p-4">
                {channels.map(ch => (
                    <button
                        key={ch.source}
                        type="button"
                        className="w-full min-h-[44px] flex justify-between items-center gap-3 py-2 border-b border-border last:border-b-0 text-left rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-muted/30 transition-colors"
                        onClick={() => onPick(ch.source)}
                        aria-label={`${ch.source}: ${ch.candidates} candidates, ${ch.hires} hires — open the people`}
                    >
                        <div className="flex items-center gap-2">
                            <SourceColorDot source={ch.source} size={10} />
                            <span className="text-sm font-medium text-foreground">{ch.source}</span>
                        </div>
                        <div className="text-right">
                            <ChannelMetric channel={ch} variant={variant} />
                        </div>
                    </button>
                ))}
            </div>
        </div>
    );
}

interface ChannelMetricProps {
    channel: EfficiencyChannel;
    variant: 'danger' | 'success';
}

function ChannelMetric({ channel, variant }: ChannelMetricProps): JSX.Element {

    if (variant === 'danger' && channel.hires === 0) {
        return (
            <div>
                <Badge tone="destructive">0 hires</Badge>
                <div className="text-muted-foreground text-xs">
                    {channel.candidates} candidates processed
                </div>
            </div>
        );
    }

    // efficiencyVsAvg is null when there is no average to compare against — never render it as 0%.
    const comparisonText = channel.efficiencyVsAvg === null || channel.efficiencyVsAvg === undefined
        ? null
        : variant === 'danger'
            ? `${Math.round(channel.efficiencyVsAvg)}% worse than avg`
            : `${Math.abs(Math.round(channel.efficiencyVsAvg))}% better than avg`;

    return (
        <div>
            <span className={`font-semibold ${variant === 'danger' ? 'text-destructive' : 'text-success'}`}>
                {channel.candidatesPerHire !== null && channel.candidatesPerHire !== undefined
                    ? `${channel.candidatesPerHire.toFixed(1)} candidates/hire`
                    : `${NA} candidates/hire`}
            </span>
            <div className="text-muted-foreground text-xs">
                {comparisonText !== null && `${comparisonText} · `}{channel.hires} {channel.hires === 1 ? 'hire' : 'hires'} from {channel.candidates.toLocaleString()}
            </div>
        </div>
    );
}

/**
 * What Mirage and Efficient mean, in the words of the rule that sets them
 * (efficiencyData below). Shown on the Status header and on each badge.
 */
const MIRAGE_DEFINITION = 'Mirage: a channel needing over 50% more candidates per hire than the benchmark average, or 10+ candidates and no hire.';
const EFFICIENT_DEFINITION = `Efficient: a channel needing over 25% fewer candidates per hire than the benchmark average, with ${MIN_SAMPLE}+ hires.`;

/**
 * The "vs average" cell. Rounded first, then coloured: a channel at the
 * benchmark average reads a muted "0%", never a red "+0%". Above average
 * (more candidates per hire) is worse; below is better.
 */
function VsAverage({ points }: { points: number }) {
    const pts = Math.round(points);
    if (pts === 0) return <span className="text-muted-foreground" title="At the benchmark average">0%</span>;
    return <span className={pts > 0 ? 'text-destructive' : 'text-success'}>{pts > 0 ? '+' : ''}{pts}%</span>;
}

// Status: a badge only for the verdicts that call for action, so the one
// Mirage row stands out instead of sitting in a column of grey "Average" pills.
function getStatusBadge(item: EfficiencyChannel): JSX.Element {
    if (item.isMirage) return <Badge tone="destructive" title={MIRAGE_DEFINITION}>Mirage</Badge>;
    if (item.isEfficient) return <Badge tone="success" title={EFFICIENT_DEFINITION}>Efficient</Badge>;
    return <span className="text-xs text-muted-foreground">{item.hires === 0 ? 'No hires' : 'Average'}</span>;
}

// Pass rate styling helper
interface PassRateStyle {
    /** Tailwind background: /10 in light, /20 in dark, where /10 barely shows. */
    bgClass: string;
    textColor: string;
}

/**
 * Tint a pass-through cell only when it falls below the 70% band. A column at
 * 100% for every source says nothing, so it stays plain and the stage where
 * candidates actually drop off is the one that stands out.
 */
function getPassRateStyle(passRate: number | null): PassRateStyle {
    if (passRate === null) {
        return { bgClass: '', textColor: 'hsl(var(--muted-foreground))' };
    }
    if (passRate >= 0.7) {
        return { bgClass: '', textColor: 'hsl(var(--foreground))' };
    }
    if (passRate >= 0.4) {
        return { bgClass: 'bg-warning/10 dark:bg-warning/20', textColor: 'hsl(var(--foreground))' };
    }
    return { bgClass: 'bg-destructive/10 dark:bg-destructive/20', textColor: 'hsl(var(--foreground))' };
}

/** A rate as a plain tabular number; colour is kept for the cells that carry a status. */
function acceptRateText(rate: number | null): string {
    return rate === null ? NA : `${acceptRatePoints(rate)}%`;
}

function rateText(rate: number | null): string {
    return rate === null ? NA : formatPct(rate * 100);
}

// Generic sort helper
function sortData<T>(data: T[], column: string, direction: 'asc' | 'desc', accessor: (item: T, col: string) => any): T[] {
    return [...data].sort((a, b) => {
        const aVal = accessor(a, column);
        const bVal = accessor(b, column);
        if (aVal === bVal) return 0;
        if (aVal === null || aVal === undefined) return 1;
        if (bVal === null || bVal === undefined) return -1;
        if (aVal < bVal) return direction === 'asc' ? -1 : 1;
        return direction === 'asc' ? 1 : -1;
    });
}

/**
 * One row of the one source table: the service's per-source metrics, with the
 * efficiency verdict beside them when the source has the volume to be judged.
 */
interface SourcePerformanceRow {
    source: string;
    candidates: number;
    hires: number;
    hireRate: number | null;
    candidatesPerHire: number | null;
    offers: number;
    offerAcceptRate: number | null;
    medianTimeToHire: number | null;
    screenPassRate: number | null;
    isBenchmarkEligible: boolean;
    /** Null below the volume floor: no vs-average and no status. */
    efficiency: EfficiencyChannel | null;
}

function statusLabel(row: SourcePerformanceRow): string {
    if (!row.isBenchmarkEligible) return 'Non-channel';
    if (!row.efficiency) return NA;
    if (row.efficiency.isMirage) return 'Mirage';
    if (row.efficiency.isEfficient) return 'Efficient';
    return row.hires === 0 ? 'No hires' : 'Average';
}

// CSV export helper
function exportSourceCSV(rows: SourcePerformanceRow[]) {
    const headers = ['Source', 'Candidates', 'Hires', 'Hire rate', 'Candidates per hire', 'vs average %', 'Offers', 'Offer accept rate', 'Median time to hire', 'Screen pass', 'Status', 'Benchmark eligible'];
    const lines = rows.map(s => [
        s.source,
        s.candidates,
        s.hires,
        s.hireRate !== null ? formatPct(s.hireRate * 100) : NA,
        s.candidatesPerHire?.toFixed(1) ?? NA,
        s.efficiency?.efficiencyVsAvg != null ? `${Math.round(s.efficiency.efficiencyVsAvg)}%` : NA,
        s.offers,
        acceptRateText(s.offerAcceptRate),
        s.medianTimeToHire !== null ? `${s.medianTimeToHire}d` : NA,
        s.screenPassRate !== null ? formatPct(s.screenPassRate * 100) : NA,
        statusLabel(s),
        s.isBenchmarkEligible ? 'Yes' : 'No',
    ]);
    // Source names come straight from the ATS and routinely contain commas
    // ("Referral, Employee") — unquoted they shifted every later column.
    downloadCSV(arrayToCSV(headers, lines), 'source-performance.csv');
}


// ---- Headline + per-source bar chart -----------------------------------------

interface SourceBarDatum {
    source: string;
    value: number;
    /** Share of the column total, in percent (0 for rate charts). */
    share: number;
    hires: number;
    total: number;
}

interface SourceChartPanelProps {
    title: string;
    data: SourceBarDatum[];
    valueKind: 'count' | 'percent';
    /** localStorage key for this chart's Log / Linear preference. */
    scaleKey: string;
    tooltip: (d: SourceBarDatum) => string;
    /** Opens the rows behind one bar. */
    onBar: (source: string) => void;
    /** How the chart counts, behind the "?" (a constant the page's help also carries). */
    help: string;
    /** A count chart whose bars add up to this total gets the # / % switch. */
    shareOf?: number;
}

/**
 * One per-source bar chart. The headline numbers live in the KPI row above,
 * so every chart panel starts with the same header and the three axes line up
 * across the row.
 */
function SourceChartPanel({ title, data, valueKind, scaleKey, tooltip, onBar, help, shareOf }: SourceChartPanelProps) {
    const [scale, setScale] = useChartScale(scaleKey, 'linear');
    const [mode, setMode] = useCountShare();
    const asShare = shareOf !== undefined && mode === 'share';
    // In % mode a bar is its count's share of the total: same lengths, so the same shape.
    const plotted = data.map(d => ({ ...d, plotted: asShare ? sharePct(d.value, shareOf) : d.value }));
    const rowHeight = 26;
    const height = Math.max(120, Math.min(360, 40 + data.length * rowHeight));
    // Log axes cannot start at 0; the floor is one candidate (as a share, one in the total) / one tenth of a percent.
    const logFloor = asShare ? sharePct(1, shareOf) : valueKind === 'count' ? 1 : 0.1;
    const tick = (v: number) => (asShare ? pctTick(v) : valueKind === 'percent' ? `${v}` : v.toLocaleString());

    return (
        <div className="glass-panel glass-chart w-full h-full min-w-0 flex flex-col">
            <div className="px-4 pt-3">
                <SectionHeaderV2
                    title={title}
                    help={help}
                    actions={data.length > 0 ? (
                        <>
                            <ScaleToggle scale={scale} onChange={setScale} logHint="Log axis so small sources stay visible next to large ones" />
                            {shareOf !== undefined
                                ? <CountShareSwitch value={mode} onChange={setMode} ariaLabel={`Show ${title.toLowerCase()} as`} />
                                // A rate has no share; an empty slot of the switch's width keeps this header the
                                // same height as its neighbours', so the three charts' axes still line up.
                                : <span className="invisible hidden md:inline-flex" aria-hidden="true"><CountShareSwitch value="count" onChange={() => {}} ariaLabel="" /></span>}
                        </>
                    ) : undefined}
                />
            </div>
            <div className="px-2 py-3">
                {data.length === 0 ? (
                    <EmptyStateV2 size="sm" title="No data in range" />
                ) : (
                    <ResponsiveContainer width="100%" height={height}>
                        <BarChart data={plotted} layout="vertical" barSize={16} margin={{ top: 4, right: 24, left: 0, bottom: 4 }}>
                            <CartesianGrid {...CHART_GRID_PROPS} horizontal={false} />
                            {scale === 'log' ? (
                                <XAxis
                                    {...CHART_AXIS_PROPS}
                                    type="number"
                                    scale="log"
                                    domain={[logFloor, 'auto']}
                                    allowDataOverflow
                                    unit={valueKind === 'percent' && !asShare ? '%' : undefined}
                                    tickFormatter={tick}
                                    axisLine={false}
                                />
                            ) : (
                                <XAxis
                                    {...CHART_AXIS_PROPS}
                                    type="number"
                                    domain={[0, 'auto']}
                                    unit={valueKind === 'percent' && !asShare ? '%' : undefined}
                                    tickFormatter={tick}
                                    axisLine={false}
                                />
                            )}
                            <YAxis {...CHART_AXIS_PROPS} type="category" dataKey="source" width={96} axisLine={false} />
                            <Tooltip
                                cursor={{ fill: 'hsl(var(--muted) / 0.3)' }}
                                content={({ active, payload }) => {
                                    if (!active || !payload || !payload.length) return null;
                                    const d = payload[0].payload as SourceBarDatum;
                                    return (
                                        <div className="recharts-default-tooltip" style={{ padding: '8px 12px' }}>
                                            <div className="text-xs font-semibold text-foreground mb-1">{d.source}</div>
                                            <div className="text-xs text-foreground">{tooltip(d)}</div>
                                        </div>
                                    );
                                }}
                            />
                            <Bar dataKey="plotted" radius={[0, 4, 4, 0]} minPointSize={2} cursor="pointer" onClick={(d: unknown) => { const src = (d as { source?: string } | null)?.source; if (src) onBar(src); }}>
                                {data.map((entry, index) => (
                                    <Cell key={`cell-${index}`} fill={getSourceColor(entry.source)} />
                                ))}
                            </Bar>
                        </BarChart>
                    </ResponsiveContainer>
                )}
            </div>
        </div>
    );
}

export function SourceEffectivenessTabV2({ data: dataByCategory, dataBySource }: SourceEffectivenessTabV2Props) {
    const { state } = useDashboard();
    const { computing } = useMetricsReadiness(state);
    const isMobile = useIsMobile();
    const { filters } = state;
    const [grouping, setGroupingState] = useState<SourceGroupingView>(readStoredGrouping);
    const setGrouping = (next: SourceGroupingView) => {
        setGroupingState(next);
        try { window.localStorage.setItem(SOURCE_GROUPING_KEY, next); } catch { /* per-viewer convenience */ }
    };
    const data = grouping === 'source' && dataBySource ? dataBySource : dataByCategory;

    // ---- Evidence: every number on this screen opens its rows ----
    const { openEvidence } = useEvidence();
    const { candidates, requisitions, users } = state.dataStore;
    const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
    const candidateById = useMemo(() => new Map(candidates.map(c => [c.candidate_id, c])), [candidates]);
    const bySourceName = useMemo(() => new Map(data.bySource.map(s => [s.source, s])), [data.bySource]);
    const rangeLabel = formatDateRange(filters.dateRange.startDate, filters.dateRange.endDate);
    const rowsFor = (ids: string[], at: (c: { applied_at: Date | null; first_contacted_at: Date | null; offer_extended_at: Date | null; hired_at: Date | null }) => Date | null): EvidenceRow[] =>
        evidenceRowsForIds(ids, candidateById, lookup, c => at(c));
    const entered = (c: { applied_at: Date | null; first_contacted_at: Date | null }) => c.applied_at ?? c.first_contacted_at ?? null;
    const openSource = (source: string) => {
        const s = bySourceName.get(source);
        if (!s) return;
        openEvidence({
            title: s.source,
            subtitle: 'Source mix',
            description: `Candidates from ${s.source} who entered the pipeline ${rangeLabel}, with the offers and recruited hires among them.`,
            sections: [
                evidenceSection('candidates', 'Candidates', rowsFor(s.candidateIds, entered), 'Entered on'),
                evidenceSection('offers', 'Offers', rowsFor(s.offerIds, c => c.offer_extended_at), 'Offer extended on'),
                evidenceSection('hires', 'Hires', rowsFor(s.hireIds, c => c.hired_at), 'Hired on'),
            ],
        });
    };
    const openStage = (s: SourceMetrics, stage: StageFunnelData) => {
        openEvidence({
            title: `${s.source} · ${stage.stage}`,
            subtitle: 'Source mix',
            description: stage.decided !== undefined
                ? `Offers to candidates from ${s.source} who entered the pipeline ${rangeLabel}. The rate is accepted divided by decided offers (accepted + declined). Offers still out, and offers closed with no candidate decision, are in neither half.`
                : `Candidates from ${s.source} who reached ${stage.stage} (entered) and went further (passed), among those who entered the pipeline ${rangeLabel}.`,
            sections: stage.decided !== undefined
                ? [
                    evidenceSection('accepted', 'Accepted', rowsFor(stage.passedIds, c => c.offer_extended_at), 'Offer extended on'),
                    evidenceSection('declined', 'Declined', rowsFor(stage.declinedIds ?? [], c => c.offer_extended_at), 'Offer extended on'),
                    ...((stage.pendingIds?.length ?? 0) > 0 ? [evidenceSection('pending', 'Pending, not in the rate', rowsFor(stage.pendingIds ?? [], c => c.offer_extended_at), 'Offer extended on')] : []),
                    ...((stage.closedIds?.length ?? 0) > 0 ? [evidenceSection('closed', 'Closed, no decision, not in the rate', rowsFor(stage.closedIds ?? [], c => c.offer_extended_at), 'Offer extended on')] : []),
                ]
                : [
                    evidenceSection('entered', `Entered ${stage.stage}`, rowsFor(stage.enteredIds, entered), 'Entered pipeline on'),
                    evidenceSection('passed', `Passed ${stage.stage}`, rowsFor(stage.passedIds, entered), 'Entered pipeline on'),
                ],
        });
    };
    const openAllCandidates = () => openEvidence({
        title: 'Total candidates',
        subtitle: 'Source mix',
        description: `Every candidate who entered the pipeline ${rangeLabel}, by source.`,
        sections: data.bySource.map(s => evidenceSection(s.source, s.source, rowsFor(s.candidateIds, entered), 'Entered on')),
    });
    const openAllHires = () => openEvidence({
        title: 'Hires by source',
        subtitle: 'Source mix',
        description: `Recruited hires among candidates who entered the pipeline ${rangeLabel}, by source.`,
        sections: data.bySource.filter(s => s.hires > 0).map(s => evidenceSection(s.source, s.source, rowsFor(s.hireIds, c => c.hired_at), 'Hired on')),
    });

    // Sort state: the one source table, most hires first.
    const [perfSort, setPerfSort] = useState<{ column: string; direction: 'asc' | 'desc' }>({ column: 'hires', direction: 'desc' });
    // Pass-through table: sort by source name or by any stage's pass rate.
    const [funnelSort, setFunnelSort] = useState<{ column: string; direction: 'asc' | 'desc' }>({ column: 'source', direction: 'asc' });
    const handleFunnelSort = (column: string) => {
        setFunnelSort(prev => ({ column, direction: prev.column === column && prev.direction === 'desc' ? 'asc' : 'desc' }));
    };
    // Hired is not a column: its pass rate is 100% by construction.
    const FUNNEL_STAGE_COLUMNS = ['Screen', 'HM Screen', 'Onsite', 'Offer'];
    const FUNNEL_STAGE_HEADERS: Record<string, string> = { 'Screen': 'Screen →', 'HM Screen': 'HM screen →', 'Onsite': 'Onsite →', 'Offer': 'Offer accepted' };
    const funnelRows = useMemo(() => {
        const rows = data.bySource.filter((s: SourceMetrics) => s.funnel && s.funnel.length > 0);
        const rateFor = (s: SourceMetrics, stageName: string) => s.funnel.find(f => f.stage === stageName)?.passRate ?? null;
        return sortData(rows, funnelSort.column, funnelSort.direction, (item, col) =>
            col === 'source' ? item.source : rateFor(item, col));
    }, [data.bySource, funnelSort]);

    const handlePerfSort = (column: string) => {
        setPerfSort(prev => ({
            column,
            direction: prev.column === column && prev.direction === 'desc' ? 'asc' : 'desc',
        }));
    };

    // Determine minimum threshold based on total data volume
    const minCandidatesForChart = data.totalCandidates < 50 ? 1 : 3;

    // Per-source series for the three headline panels. Sources with fewer
    // than minCandidatesForChart candidates are dropped from the rate chart
    // (a 1-of-1 "100%" is noise) but kept in the volume charts.
    const totalCandidatesAll = data.bySource.reduce((sum, s) => sum + s.totalCandidates, 0) || 1;
    const totalHiresAll = data.bySource.reduce((sum, s) => sum + s.hires, 0) || 1;
    const hiresBySourceData: SourceBarDatum[] = data.bySource
        .filter((s: SourceMetrics) => s.hires > 0)
        .map((s: SourceMetrics) => ({
            source: s.source,
            value: s.hires,
            share: Math.round((s.hires / totalHiresAll) * 1000) / 10,
            hires: s.hires,
            total: s.totalCandidates,
        }))
        .sort((a, b) => b.value - a.value);
    const candidatesBySourceData: SourceBarDatum[] = data.bySource
        .filter((s: SourceMetrics) => s.totalCandidates > 0)
        .map((s: SourceMetrics) => ({
            source: s.source,
            value: s.totalCandidates,
            share: Math.round((s.totalCandidates / totalCandidatesAll) * 1000) / 10,
            hires: s.hires,
            total: s.totalCandidates,
        }))
        .sort((a, b) => b.value - a.value);
    const conversionBySourceData: SourceBarDatum[] = data.bySource
        .filter((s: SourceMetrics) => s.totalCandidates >= minCandidatesForChart)
        .map((s: SourceMetrics) => ({
            source: s.source,
            value: s.hireRate !== null ? Math.round(s.hireRate * 1000) / 10 : 0,
            share: 0,
            hires: s.hires,
            total: s.totalCandidates,
        }))
        // Highest first, like the two panels beside it, so the row reads one way.
        .sort((a, b) => b.value - a.value);

    // Calculate benchmark average from ELIGIBLE sources only.
    // Unknown and Internal are excluded — they represent unattributed/non-channel
    // hires that distort the baseline (acquisitions, internal transfers).
    const benchmarkAvg = useMemo(() => {
        let totalCands = 0;
        let totalHires = 0;
        for (const s of data.bySource) {
            if (isBenchmarkEligibleSource(s.source)) {
                totalCands += s.totalCandidates;
                totalHires += s.hires;
            }
        }
        return totalHires > 0 ? totalCands / totalHires : 0;
    }, [data.bySource]);

    const efficiencyData: EfficiencyChannel[] = useMemo(() => {
        const raw = data.bySource
            .filter((s: SourceMetrics) => s.totalCandidates >= minCandidatesForChart)
            .map((s: SourceMetrics) => {
                const eligible = isBenchmarkEligibleSource(s.source);
                const candidatesPerHire = s.hires > 0 ? s.totalCandidates / s.hires : null;
                // "vs average" uses the benchmark-eligible average, and only for eligible sources
                const efficiencyVsAvg = eligible && candidatesPerHire && benchmarkAvg > 0
                    ? ((candidatesPerHire - benchmarkAvg) / benchmarkAvg) * 100
                    : null;
                // Mirage/Efficient only applies to benchmark-eligible sources
                const isMirage = eligible && (
                    (efficiencyVsAvg !== null && efficiencyVsAvg > 50) ||
                    (s.hires === 0 && s.totalCandidates >= 10)
                );
                // "Best ROI" needs enough hires to mean anything: one hire from
                // 186 candidates is not a channel to invest in.
                const isEfficient = eligible && efficiencyVsAvg !== null && efficiencyVsAvg < -25 && s.hires >= MIN_SAMPLE;

                return {
                    source: s.source,
                    candidates: s.totalCandidates,
                    hires: s.hires,
                    candidatesPerHire,
                    efficiencyVsAvg,
                    isMirage,
                    isEfficient,
                    hireRate: s.hireRate,
                    isBenchmarkEligible: eligible,
                };
            });
        return raw;
    }, [data.bySource, minCandidatesForChart, benchmarkAvg]);

    // The one source table: every source's volume, conversion and offer
    // numbers, with the efficiency verdict beside them. It replaces the
    // efficiency table and the details table, which held the same rows.
    const performanceRows = useMemo<SourcePerformanceRow[]>(() => {
        const efficiencyBySource = new Map(efficiencyData.map(e => [e.source, e]));
        const rows = data.bySource.map((s: SourceMetrics): SourcePerformanceRow => ({
            source: s.source,
            candidates: s.totalCandidates,
            hires: s.hires,
            hireRate: s.hireRate,
            candidatesPerHire: s.hires > 0 ? s.totalCandidates / s.hires : null,
            offers: s.offers,
            offerAcceptRate: s.offerAcceptRate,
            medianTimeToHire: s.medianTimeToHire,
            screenPassRate: s.screenPassRate,
            isBenchmarkEligible: isBenchmarkEligibleSource(s.source),
            efficiency: efficiencyBySource.get(s.source) ?? null,
        }));
        // Status: worst first when descending (Mirage, no hires, average, efficient); unjudged last.
        const statusRank = (r: SourcePerformanceRow): number | null => {
            if (!r.isBenchmarkEligible || !r.efficiency) return null;
            if (r.efficiency.isMirage) return 3;
            if (r.efficiency.isEfficient) return 0;
            return r.hires === 0 ? 2 : 1;
        };
        return sortData(rows, perfSort.column, perfSort.direction, (item, col) => {
            switch (col) {
                case 'source': return item.source;
                case 'candidates': return item.candidates;
                case 'hires': return item.hires;
                case 'hireRate': return item.hireRate;
                case 'candidatesPerHire': return item.candidatesPerHire;
                case 'efficiencyVsAvg': return item.efficiency?.efficiencyVsAvg ?? null;
                case 'offers': return item.offers;
                case 'offerAcceptRate': return item.offerAcceptRate;
                case 'medianTimeToHire': return item.medianTimeToHire;
                case 'status': return statusRank(item);
                default: return item.hires;
            }
        });
    }, [data.bySource, efficiencyData, perfSort]);

    // Mirage/Efficient panels only show benchmark-eligible sources (isMirage/isEfficient already gate on eligible)
    const mirageChannels = efficiencyData.filter((s: EfficiencyChannel) => s.isMirage);
    const efficientChannels = efficiencyData.filter((s: EfficiencyChannel) => s.isEfficient);
    // A lone mirage with nothing efficient to compare it to is the table's
    // Status badge; a card for it would say the same thing a third time.
    const showChannelCards = efficientChannels.length > 0 || mirageChannels.length > 1;

    // "So what?" copilot — register fact pack for this page
    const soWhatFactPack = useMemo<PageFactPack | null>(() => {
        if (!data.bySource.length) return null;
        const fpData = {
            summary: {
                total_candidates: data.totalCandidates,
                total_hires: data.totalHires,
                avg_candidates_per_hire: benchmarkAvg,
                source_count: data.bySource.length,
            },
            best_source: data.bestSource ? {
                name: data.bestSource.name,
                hire_rate: data.bestSource.hireRate,
                hires: data.bestSource.hires,
            } : null,
            worst_source: data.worstSource ? {
                name: data.worstSource.name,
                hire_rate: data.worstSource.hireRate,
                hires: data.worstSource.hires,
                candidates: data.worstSource.totalCandidates,
            } : null,
            by_source: data.bySource.slice(0, 5).map(s => ({
                source: s.source,
                candidates: s.totalCandidates,
                hires: s.hires,
                hire_rate: s.hireRate,
                offer_accept_rate: s.offerAcceptRate,
                median_tth: s.medianTimeToHire,
            })),
            mirage_channels: mirageChannels.map(c => c.source),
            efficient_channels: efficientChannels.map(c => c.source),
        };
        return {
            page_id: 'diagnose-source-mix',
            page_label: 'Source mix',
            generated_at: new Date().toISOString(),
            data: fpData,
            valid_key_paths: collectKeyPaths(fpData),
            filter_context: {
                recruiters: filters?.recruiterIds,
                functions: filters?.functions,
            },
            data_quality: data.totalCandidates > 50 ? 'HIGH' : data.totalCandidates > 10 ? 'MEDIUM' : 'LOW',
            sample_sizes: {
                candidates: data.totalCandidates,
                sources: data.bySource.length,
            },
        };
    }, [data, benchmarkAvg, mirageChannels, efficientChannels, filters]);
    useSoWhatRegister(soWhatFactPack);

    // ---- Table column definitions (DataTableV2 is the one table shell) ----
    const performanceColumns: DataTableColumn<SourcePerformanceRow>[] = [
        { key: 'source', header: 'Source', sortable: true, render: (row) => (
            <div className="flex items-center gap-2">
                <SourceColorDot source={row.source} />
                <span className="text-sm text-foreground">{row.source}</span>
                {!row.isBenchmarkEligible && <Badge>Non-channel</Badge>}
            </div>
        ) },
        { key: 'candidates', header: 'Candidates', sortable: true, align: 'right', cellClass: 'text-sm text-foreground tabular-nums', render: (row) => row.candidates.toLocaleString() },
        {
            key: 'hires', header: 'Hires (of applicants in range)', sortable: true, align: 'right', cellClass: 'text-sm text-foreground tabular-nums',
            title: 'Hires among candidates who entered the pipeline in range. Overview counts Hires by hire date, so the two can differ.',
            render: (row) => row.hires.toLocaleString() },
        { key: 'hireRate', header: 'Hire rate', sortable: true, align: 'right', cellClass: 'text-sm text-foreground tabular-nums', render: (row) => rateText(row.hireRate) },
        { key: 'candidatesPerHire', header: 'Candidates per hire', sortable: true, align: 'right', cellClass: 'text-sm text-foreground tabular-nums', render: (row) => row.candidatesPerHire !== null ? row.candidatesPerHire.toFixed(1) : NA },
        {
            key: 'efficiencyVsAvg', header: 'vs average', sortable: true, align: 'right', cellClass: 'text-sm tabular-nums',
            title: 'Candidates per hire against the benchmark average across channels. Lower is better.',
            render: (row) => row.efficiency?.efficiencyVsAvg != null ? <VsAverage points={row.efficiency.efficiencyVsAvg} /> : <span className="text-muted-foreground">{NA}</span>,
        },
        {
            key: 'offers', header: 'Offers (of applicants in range)', sortable: true, align: 'right', cellClass: 'text-sm text-foreground tabular-nums',
            title: 'Offers to candidates who entered the pipeline in range. Overview counts by the date the offer or hire happened, so the two can differ.',
            render: (row) => row.offers.toLocaleString() },
        {
            key: 'offerAcceptRate', header: 'Offer accept rate', sortable: true, align: 'right', cellClass: 'text-sm text-foreground tabular-nums',
            title: 'Accepted over decided offers (accepted plus declined). A hire counts as accepted, even when the ATS has no acceptance date. Pending offers, and offers closed with no candidate decision, are not in the rate.',
            render: (row) => acceptRateText(row.offerAcceptRate),
        },
        { key: 'medianTimeToHire', header: 'Median time to hire', sortable: true, align: 'right', cellClass: 'text-sm text-muted-foreground tabular-nums', render: (row) => row.medianTimeToHire !== null ? `${Math.round(row.medianTimeToHire)}d` : NA },
        {
            key: 'status', header: 'Status', sortable: true, align: 'center',
            title: `${MIRAGE_DEFINITION} ${EFFICIENT_DEFINITION}`,
            render: (row) => !row.isBenchmarkEligible || !row.efficiency ? <span className="text-xs text-muted-foreground">{NA}</span> : getStatusBadge(row.efficiency),
        },
    ];

    const funnelColumns: DataTableColumn<SourceMetrics>[] = [
        { key: 'source', header: 'Source', sortable: true, render: (row) => (
            <div className="flex items-center gap-2">
                <SourceColorDot source={row.source} />
                <span className="text-sm text-foreground">{row.source}</span>
            </div>
        ) },
        ...FUNNEL_STAGE_COLUMNS.map((stageName, idx): DataTableColumn<SourceMetrics> => ({
            key: stageName,
            header: FUNNEL_STAGE_HEADERS[stageName] ?? stageName,
            sortable: true,
            align: 'center',
            // The pass-rate tint fills the whole cell, so the padding moves inside.
            // h-px lets the button's h-full reach the row's height, so a row the
            // Offer column makes taller is still tinted top to bottom.
            cellClass: '!p-0 h-px',
            render: (row) => {
                const stage: StageFunnelData | undefined = row.funnel[idx];
                const { bgClass, textColor } = getPassRateStyle(stage?.passRate ?? null);
                if (!stage || stage.entered === 0) {
                    return <div className="flex h-full items-center justify-center px-4 py-3 text-muted-foreground">{NA}</div>;
                }
                return (
                    <button
                        type="button"
                        className={`flex h-full w-full flex-col items-center justify-center px-4 py-3 min-h-[44px] text-center outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 hover:brightness-125 transition ${bgClass}`}
                        onClick={(e) => { e.stopPropagation(); openStage(row, stage); }}
                        aria-label={stage.decided !== undefined
                            ? `${row.source}, ${stageName}: ${stage.passed} of ${stage.decided} decided offers accepted — open the people`
                            : `${row.source}, ${stageName}: ${stage.passed} of ${stage.entered} passed — open the people`}
                    >
                        <div className="text-sm font-semibold" style={{ color: textColor }}>
                            {stage.passRate !== null ? `${Math.round(stage.passRate * 100)}%` : NA}
                        </div>
                        <div className="text-micro text-muted-foreground">{stage.decided !== undefined ? `${stage.passed}/${stage.decided} decided` : `${stage.passed}/${stage.entered}`}</div>
                        {stage.decided !== undefined && ((stage.pendingIds?.length ?? 0) > 0 || (stage.closedIds?.length ?? 0) > 0) && (
                            <div className="text-micro text-muted-foreground">
                                {(stage.pendingIds?.length ?? 0) > 0 && `${stage.pendingIds!.length} pending`}
                                {(stage.pendingIds?.length ?? 0) > 0 && (stage.closedIds?.length ?? 0) > 0 && ' · '}
                                {(stage.closedIds?.length ?? 0) > 0 && `${stage.closedIds!.length} closed, no decision`}
                            </div>
                        )}
                    </button>
                );
            },
        })),
    ];

    // Empty state when filters exclude all candidates
    if ((data.totalCandidates === 0 || data.bySource.length === 0) && computing) {
        return (
            <div className="space-y-4">
                <SubViewHeader
                    title="Source mix"
                    related={relatedPages('diagnose:source-mix')}
                    navId="diagnose:source-mix"
                    helpContent={SOURCE_MIX_PAGE_HELP}
                />
                <div className="glass-panel p-4">
                    <ChartSkeletonV2 height={240} bars={6} />
                </div>
                <div className="glass-panel p-4">
                    <TableSkeletonV2 rows={6} />
                </div>
            </div>
        );
    }

    if (data.totalCandidates === 0 || data.bySource.length === 0) {
        return (
            <div className="space-y-4">
                <SubViewHeader
                    title="Source mix"
                    related={relatedPages('diagnose:source-mix')}
                    navId="diagnose:source-mix"
                    helpContent={SOURCE_MIX_PAGE_HELP}
                />
                <EmptyStateV2
                    className="glass-panel px-6"
                    icon={BarChart3}
                    title="No source data"
                    description="No candidates match the current filters. Widen the date range or clear a filter."
                />
            </div>
        );
    }

    // On a phone a fold is a bare row, as on Overview and Offers, and what it
    // opens is the card; wider screens keep the panel around the section.
    const foldCard = (body: React.ReactNode) => (isMobile ? <div className="glass-panel overflow-hidden px-4 pt-3">{body}</div> : body);

    return (
        <div className="space-y-4">
            {/* Page Header */}
            <SubViewHeader
                title="Source mix"
                related={relatedPages('diagnose:source-mix')}
                navId="diagnose:source-mix"
                helpContent={SOURCE_MIX_PAGE_HELP}
                // A phone's table export: run inside the tap, so Safari allows the download.
                moreItems={[{ label: 'Export source performance (CSV)', icon: <Download className="h-4 w-4" aria-hidden="true" />, onSelect: () => exportSourceCSV(performanceRows), immediate: true }]}
            />

            {/* Channel buckets vs the ATS's specific sources (Indeed, careers page, ...) */}
            {/* On a phone it changes every number on the page, so it is the
                page's one full-width switch, as Raw | Weighted is on Productivity. */}
            {dataBySource && isMobile && (
                <Segmented<SourceGroupingView>
                    ariaLabel="Group sources by"
                    fill
                    className="w-full"
                    value={grouping}
                    onChange={setGrouping}
                    options={[
                        { value: 'category', label: 'Channel', title: 'Normalized channels: job boards, careers site, referrals…' },
                        { value: 'source', label: 'Source', title: 'Specific sources as recorded in your ATS' },
                    ]}
                />
            )}
            {dataBySource && !isMobile && (
                <div className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground">Group by</span>
                    <Segmented<SourceGroupingView>
                        ariaLabel="Source grouping"
                        size="sm"
                        value={grouping}
                        onChange={setGrouping}
                        options={[
                            { value: 'category', label: 'Channel', title: 'Normalized channels: job boards, careers site, referrals…' },
                            { value: 'source', label: 'Source', title: 'Specific sources as recorded in your ATS' },
                        ]}
                    />
                </div>
            )}

            {/* Headline numbers: one KPI row, left-aligned like every other screen. */}
            <MobileKpiGrid mobileVisible={3} desktopCols="md:grid-cols-3 md:gap-4">
                <KPICardV2
                    label="Top hiring source"
                    helpText={SOURCE_MIX_TILE_HELP.topHiringSource}
                    value={data.bestSource?.name ?? NA}
                    subtitle={data.bestSource
                        ? `${data.bestSource.hires.toLocaleString()} of ${(data.totalHires ?? 0).toLocaleString()} hires · applicants in range`
                        : 'No hires in range'}
                    onClick={data.bestSource ? () => openSource(data.bestSource!.name) : openAllHires}
                />
                <KPICardV2
                    label="Total candidates"
                    helpText={SOURCE_MIX_TILE_HELP.totalCandidates}
                    value={data.totalCandidates.toLocaleString()}
                    subtitle="Entered the pipeline in range"
                    onClick={openAllCandidates}
                />
                <KPICardV2
                    label="Lowest conversion"
                    helpText={SOURCE_MIX_TILE_HELP.lowestConversion}
                    value={data.worstSource?.name ?? NA}
                    subtitle={data.worstSource
                        ? `${formatPct(data.worstSource.hireRate * 100)} hire rate · ${data.worstSource.hires.toLocaleString()} hires from ${data.worstSource.totalCandidates.toLocaleString()}`
                        : `No source has ${MIN_SOURCE_RATE_SAMPLE}+ candidates yet`}
                    accent={data.worstSource ? 'warning' : undefined}
                    onClick={data.worstSource ? () => openSource(data.worstSource!.name) : undefined}
                    noEvidence={data.worstSource ? undefined : `No channel has ${MIN_SOURCE_RATE_SAMPLE}+ candidates to rate`}
                />
            </MobileKpiGrid>

            {/* Per-source breakdown: three charts, headers level, axes aligned. */}
            <AnimatedCardRow className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
                <SourceChartPanel
                    title="Hires by source"
                    help={SOURCE_MIX_PANEL_HELP.hires}
                    data={hiresBySourceData}
                    valueKind="count"
                    scaleKey="platovue.sourceMix.hiresScale"
                    shareOf={totalHiresAll}
                    tooltip={(d) => `${d.value.toLocaleString()} of ${totalHiresAll.toLocaleString()} hires, ${formatShare(d.value, totalHiresAll)}`}
                    onBar={openSource}
                />
                <MobileSection
                    id="sources-total-candidates"
                    title="Candidates by source"
                    summary={`${data.totalCandidates.toLocaleString()} in range`}
                >
                <SourceChartPanel
                    title="Candidates by source"
                    help={SOURCE_MIX_TILE_HELP.totalCandidates}
                    data={candidatesBySourceData}
                    valueKind="count"
                    scaleKey="platovue.sourceMix.candidatesScale"
                    shareOf={totalCandidatesAll}
                    tooltip={(d) => `${d.value.toLocaleString()} of ${totalCandidatesAll.toLocaleString()} candidates, ${formatShare(d.value, totalCandidatesAll)}`}
                    onBar={openSource}
                />
                </MobileSection>
                <MobileSection
                    id="sources-lowest-conversion"
                    title="Hire rate by source"
                    summary={data.worstSource ? `lowest: ${data.worstSource.name}` : 'not enough volume'}
                >
                <SourceChartPanel
                    title="Hire rate by source"
                    help={SOURCE_MIX_PANEL_HELP.hireRate}
                    data={conversionBySourceData}
                    valueKind="percent"
                    scaleKey="platovue.sourceMix.conversionScale"
                    tooltip={(d) => `${formatPct(d.value)} hire rate · ${d.hires} hires / ${d.total.toLocaleString()} candidates`}
                    onBar={openSource}
                />
                </MobileSection>
            </AnimatedCardRow>

            {/* Mirage / efficient channels. One mirage and nothing efficient is
                already carried by its row's Status badge in the table below, so
                the cards appear only when there is a comparison to make. */}
            {showChannelCards && (
                <AnimatedEntry><div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {mirageChannels.length > 0 && (
                        <MobileSection
                            id="sources-mirage"
                            title="Mirage channels"
                            summary={`${mirageChannels.length} channel${mirageChannels.length === 1 ? '' : 's'}`}
                        >
                            <ChannelCard
                                title="Mirage channels"
                                channels={mirageChannels}
                                variant="danger"
                                onPick={openSource}
                            />
                        </MobileSection>
                    )}
                    {efficientChannels.length > 0 && (
                        <MobileSection
                            id="sources-efficient"
                            title="High efficiency channels"
                            summary={`${efficientChannels.length} channel${efficientChannels.length === 1 ? '' : 's'}`}
                        >
                            <ChannelCard
                                title="High efficiency channels"
                                channels={efficientChannels}
                                variant="success"
                                onPick={openSource}
                            />
                        </MobileSection>
                    )}
                </div></AnimatedEntry>
            )}

            {/* Source performance: the one table, one export. */}
            <AnimatedEntry><div className="glass-panel overflow-hidden">
                <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between p-4 border-b border-border">
                    <div className="min-w-0">
                        <LabelTitle>Source performance</LabelTitle>
                        <p className="text-xs text-muted-foreground">
                            {benchmarkAvg > 0
                                ? `Benchmark average: ${benchmarkAvg.toFixed(1)} candidates per hire across channels`
                                : 'No channel hires in range to set a benchmark average'}
                        </p>
                    </div>
                    {/* On a phone the export is in the page's ⋯ menu. */}
                    {!isMobile && (
                        <Button variant="ghost" icon={Download} onClick={() => exportSourceCSV(performanceRows)}>
                            Export CSV
                        </Button>
                    )}
                </div>
                <DataTableV2<SourcePerformanceRow>
                    columns={performanceColumns}
                    data={performanceRows}
                    keyExtractor={(s) => s.source}
                    onRowClick={(row) => openSource(row.source)}
                    rowLabel={(row) => `${row.source}: ${row.candidates} candidates, ${row.hires} hires`}
                    sortColumn={perfSort.column}
                    sortDirection={perfSort.direction}
                    onSort={(col) => handlePerfSort(col)}
                    mobileCards={{
                        titleKey: 'source',
                        badgeKey: 'status',
                        primaryKeys: ['candidates', 'hires', 'hireRate'],
                    }}
                    minWidth="1040px"
                    fixedLayout={false}
                    caption="Source performance: volume, hire rate, candidates per hire against the benchmark, offers and time to hire"
                />
            </div></AnimatedEntry>

            {/* Funnel Comparison by Source */}
            <AnimatedEntry><div className={isMobile ? 'min-w-0' : 'glass-panel overflow-hidden'}>
                {/* What the rates are, and what the Offer column counts, is in the page's help. */}
                <div className="hidden md:block p-4 border-b border-border">
                    <LabelTitle>Funnel pass-through rates by source</LabelTitle>
                </div>
                <div className={isMobile ? undefined : 'px-4 md:px-0'}>
                <MobileSection
                    id="sources-funnel-matrix"
                    title="Funnel pass-through rates"
                    summary={`${funnelRows.length} source${funnelRows.length === 1 ? '' : 's'} × ${FUNNEL_STAGE_COLUMNS.length} stages`}
                >
                {foldCard(<>
                <DataTableV2<SourceMetrics>
                    columns={funnelColumns}
                    data={funnelRows}
                    keyExtractor={(s) => s.source}
                    onRowClick={(row) => openSource(row.source)}
                    rowLabel={(row) => `${row.source}: ${row.totalCandidates} candidates`}
                    sortColumn={funnelSort.column}
                    sortDirection={funnelSort.direction}
                    onSort={(col) => handleFunnelSort(col)}
                    minWidth="720px"
                    caption="Funnel pass-through rates by source"
                />
                <div className="mt-3 p-2 flex flex-wrap gap-x-4 gap-y-1 justify-center text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="inline-block rounded-sm w-3 h-3 border border-border" /> ≥70% pass rate, untinted</span>
                    <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="inline-block rounded-sm w-3 h-3 border border-border bg-warning/10 dark:bg-warning/20" /> 40–70%</span>
                    <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="inline-block rounded-sm w-3 h-3 border border-border bg-destructive/10 dark:bg-destructive/20" /> Under 40%</span>
                </div>
                </>)}
                </MobileSection>
                </div>
            </div></AnimatedEntry>
        </div>
    );
}

export default SourceEffectivenessTabV2;
