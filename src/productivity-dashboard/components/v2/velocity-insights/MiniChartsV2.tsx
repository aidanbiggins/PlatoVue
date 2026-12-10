'use client';

/**
 * MiniChartsV2 - Mini Charts for Velocity Copilot Insights
 * Small inline visualizations for insight cards
 * V2 Version - Uses Tailwind tokens and glass-panel styling
 */

import React from 'react';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  ResponsiveContainer,
  Cell,
  ReferenceLine
} from 'recharts';
import {
  ChartData,
  SparklineData,
  GaugeData,
  ComparisonData,
  BottleneckData,
  ReqHealthData
} from '../../../services/insightChartService';
import { EmptyStateTitle, TinyLabel } from '../HeadingsV2';

interface MiniChartProps {
  data: ChartData;
  width?: number;
  height?: number;
}

/**
 * Main MiniChart component - renders appropriate chart based on data type
 */
export function MiniChartV2({ data, width = 160, height = 60 }: MiniChartProps) {
  switch (data.type) {
    case 'decay_sparkline':
      return <DecaySparkline data={data} width={width} height={height} />;
    case 'rate_gauge':
      return <RateStat data={data} width={width} height={height} />;
    case 'comparison_bars':
      return <ComparisonBars data={data} width={width} height={height} />;
    case 'bottleneck_bars':
      return <BottleneckBars data={data} width={width} height={height} />;
    case 'req_health_bars':
      return <ReqHealthBars data={data} width={width} height={height} />;
    default:
      return null;
  }
}

/**
 * Empty state - shown instead of an axis-only chart when there is nothing to plot
 */
function MiniChartEmpty({
  width,
  height,
  title,
  message,
}: {
  width: number;
  height: number;
  title: string;
  message: string;
}) {
  return (
    <div
      style={{ width, minHeight: height }}
      className="mini-chart-container flex flex-col items-center justify-center text-center px-1"
    >
      <EmptyStateTitle className="text-xs mb-0.5">{title}</EmptyStateTitle>
      <p className="text-micro text-muted-foreground leading-snug">{message}</p>
    </div>
  );
}

/**
 * Decay Sparkline - shows acceptance rate dropping over time
 */
function DecaySparkline({ data, width, height }: { data: SparklineData; width: number; height: number }) {
  const chartData = data.data.map(d => ({ name: d.label, value: d.value }));

  // Guard: no buckets with data — say so instead of drawing an empty axis
  if (chartData.length === 0) {
    return (
      <MiniChartEmpty
        width={width}
        height={height}
        title="No offers"
        message="No offers fall in this date range."
      />
    );
  }

  return (
    <div style={{ width, height, minWidth: width, minHeight: height }} className="mini-chart-container">
      <ResponsiveContainer width="100%" height="100%" minWidth={width} minHeight={height}>
        <LineChart data={chartData} margin={{ top: 5, right: 5, bottom: 5, left: 5 }}>
          {data.threshold && (
            <ReferenceLine
              y={data.threshold}
              stroke="hsl(var(--warning))"
              strokeDasharray="3 3"
              strokeOpacity={0.5}
            />
          )}
          <Line
            type="monotone"
            dataKey="value"
            stroke="hsl(var(--accent))"
            strokeWidth={2}
            dot={{ r: 3, fill: 'hsl(var(--accent))' }}
            activeDot={{ r: 4 }}
          />
          <XAxis
            dataKey="name"
            tick={{ fontSize: 8, fill: 'hsl(var(--muted-foreground))' }}
            axisLine={false}
            tickLine={false}
          />
        </LineChart>
      </ResponsiveContainer>
      <div className="text-micro text-muted-foreground text-center mt-1">Decay curve</div>
    </div>
  );
}

/**
 * Rate Stat - a single percentage needs a number, not a donut.
 * Same treatment as the KPI cards: bold value, label, and the comparison.
 * The TTF variant carries its days in `label` (e.g. "45d") and its thresholds
 * are on a derived health score, so no comparison is shown for it.
 */
function RateStat({ data, width, height }: { data: GaugeData; width: number; height: number }) {
  const { value, label, thresholds } = data;
  const isDays = /^\d+(\.\d+)?d$/.test(label);

  const color = value < thresholds.bad
    ? 'hsl(var(--destructive))'
    : value < thresholds.warn
      ? 'hsl(var(--warning))'
      : 'hsl(var(--success))';

  const deltaPts = value - thresholds.warn;

  return (
    <div
      style={{ width, minHeight: height }}
      className="mini-chart-container flex flex-col justify-center text-left sm:text-right"
    >
      <div className="tabular-nums text-xl font-semibold leading-none tracking-tight" style={{ color }}>
        {isDays ? label : `${value}%`}
      </div>
      <TinyLabel className="mt-1">
        {isDays ? 'Median time to fill' : `${label} rate`}
      </TinyLabel>
      {!isDays && (
        <div className="text-micro text-muted-foreground">
          {deltaPts >= 0 ? '+' : ''}{deltaPts} pts vs the {thresholds.warn}% healthy line
        </div>
      )}
    </div>
  );
}

/**
 * Comparison Bars - side by side for fast vs slow
 */
function ComparisonBars({ data, width, height }: { data: ComparisonData; width: number; height: number }) {
  const chartData = data.bars.map(b => ({
    name: b.label,
    value: b.value,
    fill: b.color === 'good' ? 'hsl(var(--success))' : b.color === 'bad' ? 'hsl(var(--destructive))' : 'hsl(var(--muted-foreground))'
  }));

  // Guard: nothing to compare — say so instead of drawing an empty axis
  if (chartData.length === 0) {
    return (
      <MiniChartEmpty
        width={width}
        height={height}
        title="No cohorts"
        message="Not enough hires in this date range to compare."
      />
    );
  }

  return (
    <div style={{ width, height, minWidth: width, minHeight: height }} className="mini-chart-container">
      <ResponsiveContainer width="100%" height="100%" minWidth={width} minHeight={height}>
        <BarChart data={chartData} layout="vertical" margin={{ top: 0, right: 30, bottom: 0, left: 30 }}>
          <XAxis type="number" hide />
          <YAxis
            type="category"
            dataKey="name"
            tick={{ fontSize: 9, fill: 'hsl(var(--muted-foreground))' }}
            axisLine={false}
            tickLine={false}
            width={30}
          />
          <Bar dataKey="value" radius={[0, 4, 4, 0]} barSize={14}>
            {chartData.map((entry, index) => (
              <Cell key={index} fill={entry.fill} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <div className="flex justify-between px-2 text-micro tabular-nums">
        {data.bars.map((b, i) => (
          <span key={i} className={b.color === 'good' ? 'text-success' : 'text-destructive'}>
            {b.value}{data.unit === 'days' ? 'd' : ''}
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Bottleneck Bars - horizontal bars for stage delays
 */
function BottleneckBars({ data, width, height }: { data: BottleneckData; width: number; height: number }) {
  // Guard: no stage timing — say so instead of drawing an empty axis
  if (!data.stages || data.stages.length === 0) {
    return (
      <MiniChartEmpty
        width={width}
        height={height}
        title="No stage timing"
        message="Stage events are missing in this date range."
      />
    );
  }

  const maxDays = Math.max(...data.stages.map(s => s.days));
  const chartData = data.stages.map(s => ({
    name: s.stage,
    days: s.days,
    // Color intensity based on severity
    fill: s.days > maxDays * 0.8 ? 'hsl(var(--destructive))' : s.days > maxDays * 0.5 ? 'hsl(var(--warning))' : 'hsl(var(--muted-foreground))'
  }));

  return (
    <div style={{ width, height, minWidth: width, minHeight: height }} className="mini-chart-container">
      <ResponsiveContainer width="100%" height="100%" minWidth={width} minHeight={height}>
        <BarChart data={chartData} layout="vertical" margin={{ top: 0, right: 25, bottom: 0, left: 5 }}>
          <XAxis type="number" hide />
          <YAxis
            type="category"
            dataKey="name"
            tick={{ fontSize: 8, fill: 'hsl(var(--muted-foreground))' }}
            axisLine={false}
            tickLine={false}
            width={50}
          />
          {/* No animation: Recharts replays it on every redraw and hides the labels while it runs. */}
          <Bar dataKey="days" radius={[0, 4, 4, 0]} barSize={10} isAnimationActive={false} label={{ position: 'right', fontSize: 8, fill: 'hsl(var(--muted-foreground))' }}>
            {chartData.map((entry, index) => (
              <Cell key={index} fill={entry.fill} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/**
 * Req Health Bars - stacked bar showing zombie/stalled/healthy
 */
function ReqHealthBars({ data, width, height }: { data: ReqHealthData; width: number; height: number }) {
  const { zombie, stalled, total } = data;
  const atRisk = data.atRisk ?? 0;

  // Guard: no reqs — an all-grey bar would read as "every req is healthy"
  if (total <= 0) {
    return (
      <MiniChartEmpty
        width={width}
        height={height}
        title="No open reqs"
        message="No open requisitions in the current filters."
      />
    );
  }

  // At-risk reqs are not healthy: they stay the bar's unfilled track.
  const healthy = Math.max(0, total - zombie - stalled - atRisk);

  const zombiePercent = total > 0 ? (zombie / total) * 100 : 0;
  const stalledPercent = total > 0 ? (stalled / total) * 100 : 0;
  const healthyPercent = total > 0 ? (healthy / total) * 100 : 0;

  // Sized to its content (a 12px bar and one line of counts): a fixed chart
  // height left a gap under it where the chart stacks under the claim on a phone.
  return (
    <div style={{ width }} className="mini-chart-container" data-testid="req-health-bars">
      <div
        className="flex h-3 rounded overflow-hidden bg-muted"
        role="img"
        aria-label={`Req health: ${zombie.toLocaleString()} zombie, ${stalled.toLocaleString()} stalled, ${atRisk > 0 ? `${atRisk.toLocaleString()} at risk, ` : ''}${healthy.toLocaleString()} healthy of ${total.toLocaleString()}`}
      >
        {zombiePercent > 0 && (
          <div className="bg-destructive transition-[width]" style={{ width: `${zombiePercent}%` }} />
        )}
        {stalledPercent > 0 && (
          <div className="bg-warning transition-[width]" style={{ width: `${stalledPercent}%` }} />
        )}
        {healthyPercent > 0 && (
          <div className="bg-success transition-[width]" style={{ width: `${healthyPercent}%` }} />
        )}
      </div>
      <div className="flex gap-2 mt-1 text-micro">
        {zombie > 0 && <span className="text-destructive">{zombie} zombie</span>}
        {stalled > 0 && <span className="text-warning">{stalled} stalled</span>}
        {atRisk > 0 && <span className="text-muted-foreground">{atRisk} at risk</span>}
      </div>
    </div>
  );
}

// Backwards-compatible alias
export const MiniChart = MiniChartV2;

export default MiniChartV2;
