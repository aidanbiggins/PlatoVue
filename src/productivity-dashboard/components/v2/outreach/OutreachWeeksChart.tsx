/**
 * OutreachWeeksChart — people put into outreach per UTC week, stacked by
 * how they were put in (by a person, by an agent a person approved, by an
 * agent with no one approving).
 *
 * This week is outlined and labelled "so far"; a week never synced gets no
 * bar and says "Not synced" (unknown, not zero); a week that hit Juicebox's
 * 100-row cap is marked. A bar, the week buttons under the chart (the
 * keyboard's and the phone's way in) and the rows of the table view each
 * open that week's Juicebox rows in the shared drawer.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Table2 } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CHART_COLORS } from '../../../chartColors';
import { CHART_AXIS_PROPS, CHART_GRID_PROPS, useChartDefaults } from '../../../services/chartTheme';
import { Button } from '../../common/controls';
import { DataTableV2, type DataTableColumn, type SortDirection } from '../table';
import { NA } from '../format';
import { useEvidence } from '../evidence';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { outreachEvidence } from '../../../services/evidenceRows';
import { OUTREACH_LABELS, weekLabel } from '../../../services/outreachService';
import type { OutreachEnrolledBy, OutreachSummary, OutreachWeek } from '../../../types/outreach';

const SERIES: Array<{ key: OutreachEnrolledBy; label: string; color: string }> = [
  { key: 'recruiter', label: OUTREACH_LABELS.enrolledBy.recruiter, color: CHART_COLORS[0] },
  { key: 'agent_approved', label: OUTREACH_LABELS.enrolledBy.agent_approved, color: CHART_COLORS[1] },
  { key: 'agent_auto', label: OUTREACH_LABELS.enrolledBy.agent_auto, color: CHART_COLORS[2] },
];

/** Width each week needs so its button stays a 44px target; the chart scrolls sideways past that. */
const WEEK_PX = 48;
/** The y-axis width, so the week buttons line up under their bars. */
const Y_AXIS_PX = 44;

interface WeekDatum {
  weekStart: string;
  /** The week's button and tooltip label: "Sep 21", "Sep 28 · so far", "Sep 7 · not synced". */
  tick: string;
  synced: boolean;
  current: boolean;
  truncated: boolean;
  recruiter: number | null;
  agent_approved: number | null;
  agent_auto: number | null;
  week: OutreachWeek;
}

const tickOf = (week: OutreachWeek) => (
  week.state === 'not_synced' ? `${weekLabel(week.weekStart)} · not synced`
    : week.current ? `${weekLabel(week.weekStart)} · so far`
    : weekLabel(week.weekStart)
);

/** A count in a table cell: the dash for a week never synced, never 0. */
const count = (week: OutreachWeek, pick: (c: NonNullable<OutreachWeek['counts']>) => number) => (week.counts ? pick(week.counts).toLocaleString() : NA);

export interface OutreachWeeksChartProps {
  summary: OutreachSummary;
}

export function OutreachWeeksChart({ summary }: OutreachWeeksChartProps) {
  const { openEvidence } = useEvidence();
  const [showTable, setShowTable] = useState(false);
  const isMobile = useIsMobile();
  const scroller = useRef<HTMLDivElement>(null);
  const [sortColumn, setSortColumn] = useState('week');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  const weeks = useMemo(() => (summary.currentWeek ? [...summary.weeks, summary.currentWeek] : summary.weeks), [summary.weeks, summary.currentWeek]);
  const data = useMemo<WeekDatum[]>(() => weeks.map(week => ({
    weekStart: week.weekStart,
    tick: tickOf(week),
    synced: week.state === 'synced',
    current: week.current,
    truncated: week.truncated,
    recruiter: week.counts?.byEnrolledBy.recruiter ?? null,
    agent_approved: week.counts?.byEnrolledBy.agent_approved ?? null,
    agent_auto: week.counts?.byEnrolledBy.agent_auto ?? null,
    week,
  })), [weeks]);

  // The shared chart heights. The x axis is the row of week buttons under
  // the bars, so there are no ticks to thin; the chart scrolls sideways on a
  // phone instead, each week keeping a 44px target.
  const chart = useChartDefaults(data.length, { series: SERIES.length });

  const openWeek = (week: OutreachWeek) => openEvidence(outreachEvidence(summary, {
    measure: 'contacted',
    weekStart: week.weekStart,
    title: `${OUTREACH_LABELS.contacted} · week of ${weekLabel(week.weekStart)}${week.current ? ', so far' : ''}`,
  }));
  // Recharts hands back the clicked bar with its datum.
  const openBar = (bar: unknown) => {
    const hit = bar as { weekStart?: string; payload?: { weekStart?: string } } | null;
    const weekStart = hit?.weekStart ?? hit?.payload?.weekStart;
    const week = weeks.find(w => w.weekStart === weekStart);
    if (week) openWeek(week);
  };

  const tableRows = useMemo(() => {
    const dir = sortDirection === 'asc' ? 1 : -1;
    const value = (week: OutreachWeek): number | null => {
      const c = week.counts;
      if (!c) return null;
      switch (sortColumn) {
        case 'contacted': return c.contacted;
        case 'replied': return c.replied;
        case 'interested': return c.interested;
        case 'scheduling': return c.scheduling;
        case 'agentAuto': return c.byEnrolledBy.agent_auto;
        case 'stillRunning': return c.stillRunning;
        default: return null;
      }
    };
    return [...weeks].sort((a, b) => {
      if (sortColumn === 'week') return dir * a.weekStart.localeCompare(b.weekStart);
      const av = value(a);
      const bv = value(b);
      // Weeks never synced sort after every synced one, both ways.
      if (av === null || bv === null) return av === bv ? 0 : av === null ? 1 : -1;
      return dir * (av - bv) || b.weekStart.localeCompare(a.weekStart);
    });
  }, [weeks, sortColumn, sortDirection]);

  const columns: DataTableColumn<OutreachWeek>[] = [
    { key: 'week', header: 'Week of', sortable: true, render: week => <span className="text-foreground">{tickOf(week)}{week.truncated ? ' · may be incomplete' : ''}</span> },
    { key: 'contacted', header: OUTREACH_LABELS.contacted, sortable: true, align: 'right', cellClass: ' tabular-nums', render: week => count(week, c => c.contacted) },
    { key: 'replied', header: OUTREACH_LABELS.replied, sortable: true, align: 'right', cellClass: ' tabular-nums', render: week => count(week, c => c.replied) },
    { key: 'interested', header: OUTREACH_LABELS.interested, sortable: true, align: 'right', cellClass: ' tabular-nums', render: week => count(week, c => c.interested) },
    { key: 'scheduling', header: OUTREACH_LABELS.scheduling, sortable: true, align: 'right', cellClass: ' tabular-nums', render: week => count(week, c => c.scheduling) },
    { key: 'agentAuto', header: OUTREACH_LABELS.agentAuto, sortable: true, align: 'right', cellClass: ' tabular-nums', render: week => count(week, c => c.byEnrolledBy.agent_auto) },
    { key: 'stillRunning', header: OUTREACH_LABELS.stillRunning, sortable: true, align: 'right', cellClass: ' tabular-nums', render: week => count(week, c => c.stillRunning) },
  ];

  // On a phone the chart is wider than the screen: open it on the latest week,
  // not on the oldest (often a run of weeks never synced).
  const weekCount = weeks.length;
  useEffect(() => {
    const el = scroller.current;
    if (isMobile && el) el.scrollLeft = el.scrollWidth;
  }, [isMobile, weekCount]);

  if (weeks.length === 0) return null;
  const minWidth = `${Y_AXIS_PX + weeks.length * WEEK_PX}px`;

  return (
    <div className="space-y-2">
      <div ref={scroller} className="overflow-x-auto scroll-fade-x">
        <div style={{ minWidth }}>
          {/* The picture alone is the image; the week buttons stay outside it, so assistive tech reaches them. */}
          <div role="img" aria-label={`${OUTREACH_LABELS.contacted} per week, by how people were put in. The weeks below open each week's Juicebox rows.`}>
            <ResponsiveContainer width="100%" height={chart.height}>
              <BarChart data={data} barCategoryGap="20%" margin={{ top: 8, right: 0, bottom: 0, left: 0 }}>
                <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
                <XAxis dataKey="weekStart" hide />
                <YAxis {...CHART_AXIS_PROPS} allowDecimals={false} width={Y_AXIS_PX} axisLine={false} />
                <Tooltip
                  cursor={{ fill: 'hsl(var(--muted) / 0.3)' }}
                  filterNull
                  labelFormatter={(_label, payload) => (payload?.[0]?.payload as WeekDatum | undefined)?.tick ?? String(_label)}
                  formatter={(value, name) => [typeof value === 'number' ? value.toLocaleString() : String(value), SERIES.find(s => s.key === name)?.label ?? String(name)]}
                />
                {SERIES.map(series => (
                  <Bar key={series.key} dataKey={series.key} stackId="outreach" fill={series.color} maxBarSize={44} cursor="pointer" onClick={openBar}>
                    {data.map(datum => (
                      <Cell
                        key={datum.weekStart}
                        fill={series.color}
                        // This week is still running: lighter, outlined.
                        fillOpacity={datum.current ? 0.4 : 1}
                        stroke={datum.current ? series.color : undefined}
                        strokeDasharray={datum.current ? '3 2' : undefined}
                      />
                    ))}
                  </Bar>
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="flex" style={{ paddingLeft: Y_AXIS_PX }}>
            {data.map(datum => (
              <button
                key={datum.weekStart}
                type="button"
                onClick={() => openWeek(datum.week)}
                aria-label={datum.synced
                  ? `Week of ${weekLabel(datum.weekStart)}${datum.current ? ', so far' : ''}: ${(datum.week.counts?.contacted ?? 0).toLocaleString()} put into outreach${datum.truncated ? ', may be incomplete' : ''}. See the rows.`
                  : `Week of ${weekLabel(datum.weekStart)}: not synced from Juicebox.`}
                className={`flex min-h-[44px] min-w-[44px] flex-1 flex-col items-center justify-center rounded-md px-1 text-center text-xs outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50 ${datum.synced ? 'text-muted-foreground' : 'text-muted-foreground/70 italic'}`}
              >
                <span className="inline-flex items-center gap-0.5">
                  {weekLabel(datum.weekStart)}
                  {datum.truncated && <AlertTriangle className="h-3 w-3 text-warning" aria-hidden="true" />}
                </span>
                {(datum.current || !datum.synced) && <span className="text-micro">{datum.synced ? 'so far' : 'Not synced'}</span>}
              </button>
            ))}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
        {SERIES.map(series => (
          <span key={series.key} className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: series.color }} aria-hidden="true" />
            {series.label}
          </span>
        ))}
        {data.some(d => d.truncated) && (
          <span className="flex items-center gap-1.5">
            <AlertTriangle className="h-3 w-3 text-warning" aria-hidden="true" />
            Passed Juicebox&apos;s 100-row limit; may be incomplete
          </span>
        )}
        <Button variant="ghost" size="sm" icon={Table2} onClick={() => setShowTable(v => !v)} className="ml-auto text-muted-foreground" aria-expanded={showTable}>
          {showTable ? 'Hide table' : 'Show table'}
        </Button>
      </div>
      {showTable && (
        <div className="overflow-x-auto">
          <DataTableV2<OutreachWeek>
            columns={columns}
            data={tableRows}
            keyExtractor={week => week.weekStart}
            sortColumn={sortColumn}
            sortDirection={sortDirection}
            onSort={(column, direction) => { setSortColumn(column); setSortDirection(direction); }}
            onRowClick={openWeek}
            rowLabel={week => `Week of ${tickOf(week)}`}
            density="compact"
            minWidth="720px"
            mobileCards={{ titleKey: 'week', primaryKeys: ['contacted', 'replied', 'interested', 'agentAuto'], mobilePageSize: 8 }}
            caption={`${OUTREACH_LABELS.contacted} and replies per week; select a row to see that week's Juicebox rows`}
          />
        </div>
      )}
    </div>
  );
}

export default OutreachWeeksChart;
