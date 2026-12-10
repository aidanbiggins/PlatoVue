/**
 * The `chart` block — shape, when shape is the point.
 *
 * Three kinds, and no others: grouped bars for comparing categories, lines for
 * a trend, and a horizontal funnel for a pipeline. A single number never comes
 * here; it is a `metrics` tile, because a bold number reads faster than a
 * gauge (Storytelling with Data).
 *
 * The rows arrive resolved from the fact pack, and are converted to display
 * units once — a rate stored as 0.72 becomes 72 before it reaches an axis — so
 * the axis, the tooltip and the funnel labels cannot disagree.
 *
 * A bar or point whose row the app can open (a funnel stage, a month's hires, a
 * source) opens the people it was counted from in the shared evidence drawer;
 * the same rows are buttons in the reading-order list for the keyboard. A chart
 * with no rows behind it says why under the plot.
 */

import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ResolvedBlock } from '../../../types/assistantTypes';
import type { AssistantEvidence } from '../../../services/assistantEvidence';
import { CHART_AXIS_PROPS, CHART_GRID_PROPS, getChartColor, useChartDefaults } from '../../../services/chartTheme';
import { usePrefersReducedMotion } from '../../common/overlay/useOverlayTransition';
import { LabelTitle } from '../HeadingsV2';
import { BLOCK_CARD, formatDisplayNumber, toDisplayNumber, humanizeId } from './answerFormat';
import { openResolution } from './answerEvidence';
import { useEvidence } from '../evidence';

export type ResolvedChartBlock = Extract<ResolvedBlock, { type: 'chart' }>;

/** Most series a legend can carry before it becomes its own chart. */
const MAX_SERIES = 4;

type Point = Record<string, string | number | null>;

export function AnswerChart({ block, evidence }: {
  block: ResolvedChartBlock;
  /** What opens each point's people. Absent: the points are plain and the chart says no rows are available here. */
  evidence?: AssistantEvidence;
}) {
  const reducedMotion = usePrefersReducedMotion();
  const { openEvidence } = useEvidence();
  const [blocked, setBlocked] = useState<string | null>(null);
  const series = useMemo(() => block.series.slice(0, MAX_SERIES), [block.series]);
  const isFunnel = block.kind === 'funnel';
  const geometry = useChartDefaults(block.rows.length, { series: series.length, tall: isFunnel });
  const drawn = isFunnel ? series.slice(0, 1) : series.slice(0, Math.max(1, geometry.maxSeries));

  const data = useMemo<Point[]>(
    () =>
      block.rows.map((row) => {
        const point: Point = { [block.x_field]: humanizeId(String(row[block.x_field] ?? '')) };
        for (const item of block.series) {
          point[item.field] = toDisplayNumber(row[item.field], block.y_format, item.field);
        }
        return point;
      }),
    [block.rows, block.series, block.x_field, block.y_format],
  );

  // The rows drawn, in order (`data` is built from block.rows one to one).
  const resolutions = useMemo(
    () => (evidence ? block.rows.map((row) => evidence.forRow(block.rows_key_path, row)) : []),
    [evidence, block.rows, block.rows_key_path],
  );
  const anyRows = resolutions.some((resolution) => resolution.kind === 'rows');
  const noRowsReason = anyRows
    ? null
    : (resolutions.find((resolution) => resolution.kind === 'none') as { reason: string } | undefined)?.reason
      ?? 'The people behind these points are not available here.';
  const openPoint = (index: number) => {
    const resolution = resolutions[index];
    setBlocked(resolution ? openResolution(resolution, openEvidence) : null);
  };
  const onChartClick = anyRows
    ? (state: { activeTooltipIndex?: number | string | null } | null) => {
        const raw = state?.activeTooltipIndex;
        const index = typeof raw === 'string' ? Number(raw) : raw;
        if (typeof index === 'number' && Number.isInteger(index)) openPoint(index);
      }
    : undefined;

  const tickFormat = (value: unknown) => formatDisplayNumber(typeof value === 'number' ? value : null, block.y_format);
  const tooltipFormat = (value: unknown, name: unknown): [string, string] => [
    formatDisplayNumber(typeof value === 'number' ? value : Number(value), block.y_format),
    String(name),
  ];

  // The funnel's percentages are read against its first stage, the way a
  // recruiter reads a pipeline: of everyone who applied, how many got here.
  const funnelBase = isFunnel ? data[0]?.[drawn[0]?.field ?? ''] : null;
  const funnelPercent = (value: unknown) => {
    if (typeof funnelBase !== 'number' || funnelBase === 0 || typeof value !== 'number') return '';
    return `${Math.round((value / funnelBase) * 100)}%`;
  };

  const label = `${block.title}. ${
    isFunnel ? 'Funnel' : block.kind === 'line' ? 'Line chart' : 'Bar chart'
  } of ${drawn.map((item) => item.label).join(', ')} across ${data.length} ${data.length === 1 ? 'row' : 'rows'}.`;

  if (data.length === 0) {
    return (
      <section className={BLOCK_CARD} aria-label={block.title}>
        <LabelTitle className="mb-3 pb-2 border-b border-border/50">{block.title}</LabelTitle>
        <p role="status" className="text-sm text-muted-foreground">
          No rows to plot.
        </p>
      </section>
    );
  }

  return (
    <section className={BLOCK_CARD} aria-label={block.title}>
      <LabelTitle className="mb-3 pb-2 border-b border-border/50">{block.title}</LabelTitle>
      <div role="img" aria-label={label} className="w-full min-w-0" style={{ height: geometry.height, minHeight: 160 }}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
          {isFunnel ? (
            <BarChart data={data} layout="vertical" margin={{ top: 4, right: 56, left: 0, bottom: 4 }} onClick={onChartClick} style={anyRows ? { cursor: 'pointer' } : undefined}>
              <CartesianGrid {...CHART_GRID_PROPS} horizontal={false} />
              <XAxis type="number" hide />
              <YAxis
                {...CHART_AXIS_PROPS}
                type="category"
                dataKey={block.x_field}
                width={geometry.isMobile ? 84 : 116}
              />
              <Tooltip formatter={tooltipFormat} />
              <Bar
                dataKey={drawn[0].field}
                name={drawn[0].label}
                fill={getChartColor(0)}
                // Labelled: Recharts replays the animation on every redraw and hides labels while it runs.
                isAnimationActive={false}
                radius={[0, 4, 4, 0]}
              >
                <LabelList
                  dataKey={drawn[0].field}
                  position="right"
                  formatter={funnelPercent}
                  fill="hsl(var(--muted-foreground))"
                  fontSize={11}
                />
              </Bar>
            </BarChart>
          ) : block.kind === 'line' ? (
            <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 4 }} onClick={onChartClick} style={anyRows ? { cursor: 'pointer' } : undefined}>
              <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
              <XAxis {...CHART_AXIS_PROPS} {...geometry.xAxisProps} {...(data.length <= 6 ? { interval: 0 } : {})} dataKey={block.x_field} />
              <YAxis {...CHART_AXIS_PROPS} width={48} tickFormatter={tickFormat} />
              <Tooltip formatter={tooltipFormat} />
              {drawn.length > 1 && <Legend {...geometry.legendProps} />}
              {drawn.map((item, index) => (
                <Line
                  key={item.field}
                  type="monotone"
                  dataKey={item.field}
                  name={item.label}
                  stroke={getChartColor(index)}
                  strokeWidth={2}
                  dot={{ r: 2 }}
                  activeDot={{ r: 5 }}
                  isAnimationActive={!reducedMotion}
                  connectNulls={false}
                />
              ))}
            </LineChart>
          ) : (
            <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 4 }} onClick={onChartClick} style={anyRows ? { cursor: 'pointer' } : undefined}>
              <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
              <XAxis {...CHART_AXIS_PROPS} {...geometry.xAxisProps} dataKey={block.x_field} />
              <YAxis {...CHART_AXIS_PROPS} width={48} tickFormatter={tickFormat} />
              <Tooltip formatter={tooltipFormat} />
              {drawn.length > 1 && <Legend {...geometry.legendProps} />}
              {drawn.map((item, index) => (
                <Bar
                  key={item.field}
                  dataKey={item.field}
                  name={item.label}
                  fill={getChartColor(index)}
                  isAnimationActive={!reducedMotion}
                  radius={[4, 4, 0, 0]}
                />
              ))}
            </BarChart>
          )}
        </ResponsiveContainer>
      </div>
      {series.length > drawn.length && (
        <p className="mt-2 text-xs text-muted-foreground">
          Showing {drawn.length} of {series.length} series on this screen.
        </p>
      )}
      {anyRows && <p className="mt-2 text-xs text-muted-foreground">Select a {block.kind === 'line' ? 'point' : 'bar'} to see the rows behind it.</p>}
      {noRowsReason && <p className="mt-2 text-xs text-muted-foreground">{noRowsReason}</p>}
      {blocked && <p role="status" className="mt-2 text-xs text-muted-foreground">{blocked}</p>}
      {/* The same numbers in reading order, for a screen reader; a point with rows is a button. */}
      <ul className="sr-only">
        {data.map((point, index) => {
          const text = `${point[block.x_field]}: ${drawn
            .map((item) => `${item.label} ${formatDisplayNumber(
              typeof point[item.field] === 'number' ? (point[item.field] as number) : null,
              block.y_format,
            )}`)
            .join(', ')}${isFunnel ? ` (${funnelPercent(point[drawn[0].field])} of ${data[0][block.x_field]})` : ''}`;
          return (
            <li key={index}>
              {resolutions[index]?.kind === 'rows' ? (
                <button type="button" onClick={() => openPoint(index)} aria-label={`${text}. Show the rows behind this number`}>
                  {text}
                </button>
              ) : (
                text
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export default AnswerChart;
