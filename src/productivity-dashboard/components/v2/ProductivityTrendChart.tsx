import React, { useMemo } from 'react';
import {
  ComposedChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from 'recharts';
import { NA } from './format';
import { CHART_AXIS_PROPS, CHART_GRID_PROPS, getChartColor, useChartDefaults } from '../../services/chartTheme';

/**
 * The chart's name is the measure it plots, said the same way wherever it is
 * drawn. It is not the Productivity tile, which adds half of weighted offers
 * and divides by the period's active reqs plus one: calling both
 * "Productivity" put two different numbers under one name.
 */
export const PRODUCTIVITY_TREND_TITLE = 'Weighted hires per open req, by week';

/** The weekly series' name in the tooltip. */
const SERIES_NAME = 'Weighted hires per open req';

export interface ProductivityTrendPoint {
  /** The week's productivity index; null when the week had no open req (unknown, no point). */
  productivityIndex: number | null;
  /** The least-squares fit for the week, when the caller draws one. */
  productivityFit?: number | null;
}

/**
 * Round ticks from zero: steps of 0.05, 0.1, 0.25 … so the axis reads
 * 0.00 / 0.05 / 0.10 rather than 0.00 / 0.06 / 0.11.
 */
function roundTicks(max: number): { ticks: number[]; decimals: number } {
  const steps = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10, 25, 50, 100];
  const step = steps.find(s => max / s <= 5) ?? Math.ceil(max / 5);
  const top = Math.max(step, Math.ceil(max / step - 1e-9) * step);
  const ticks: number[] = [];
  for (let i = 0; i * step <= top + 1e-9; i++) ticks.push(Number((i * step).toFixed(4)));
  const decimals = Number.isInteger(step) ? 0 : Number.isInteger(step * 10) ? 1 : 2;
  return { ticks, decimals };
}

/**
 * Weighted hires per open req by week, one chart for the Overview and the Recruiter
 * view: one colour, straight segments between weeks (a spline overshoots and
 * draws values that never happened), round ticks from zero, and the fitted
 * line only when the caller passes one. On a phone the shared chart geometry
 * (height, four x ticks) applies; `height` is the desktop height.
 */
export function ProductivityTrendChart<T extends ProductivityTrendPoint>({
  data,
  xKey,
  height,
  showFit = false,
  onWeekClick,
}: {
  data: T[];
  /** The week label on each row ("Sep 7"). */
  xKey: keyof T & string;
  /** Desktop height in px. */
  height: number;
  /** Draw `productivityFit` as a dashed line. */
  showFit?: boolean;
  /** Called with the clicked week's row index; the chart is clickable only when set. */
  onWeekClick?: (index: number) => void;
}) {
  const chart = useChartDefaults(data.length);
  const color = getChartColor(0);
  const { ticks, decimals } = useMemo(() => {
    let max = 0;
    for (const row of data) {
      for (const v of [row.productivityIndex, showFit ? row.productivityFit : null]) {
        if (typeof v === 'number' && Number.isFinite(v) && v > max) max = v;
      }
    }
    return roundTicks(max);
  }, [data, showFit]);

  return (
    <ResponsiveContainer width="100%" height={chart.isMobile ? chart.height : height}>
      <ComposedChart
        data={data}
        margin={{ top: 10, right: 10, left: 0, bottom: 0 }}
        className={onWeekClick ? 'cursor-pointer' : undefined}
        onClick={onWeekClick ? (state: { activeTooltipIndex?: number | string | null } | null) => {
          const raw = state?.activeTooltipIndex;
          // Number(null) is 0: a click with no active week must open nothing.
          if (raw == null || raw === '') return;
          const i = typeof raw === 'number' ? raw : Number(raw);
          if (Number.isInteger(i)) onWeekClick(i);
        } : undefined}
      >
        <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
        <XAxis
          dataKey={xKey}
          axisLine={false}
          tickLine={false}
          {...(chart.isMobile ? chart.xAxisProps : { tick: CHART_AXIS_PROPS.tick })}
        />
        <YAxis
          axisLine={false}
          tickLine={false}
          tick={CHART_AXIS_PROPS.tick}
          domain={[0, ticks[ticks.length - 1]]}
          ticks={ticks}
          allowDataOverflow
          tickFormatter={(v: number) => v.toFixed(decimals)}
          width={chart.isMobile ? 36 : 44}
        />
        <Tooltip
          formatter={(value: number | undefined, name?: string) => [
            value != null ? value.toFixed(2) : NA,
            name === 'Trend' ? 'Trend' : SERIES_NAME,
          ]}
        />
        <Area
          type="linear"
          dataKey="productivityIndex"
          fill={color}
          fillOpacity={0.12}
          stroke={color}
          strokeWidth={2}
          name={SERIES_NAME}
          dot={{ fill: color, strokeWidth: 0, r: 2.5 }}
          connectNulls
        />
        {/* The fit, drawn last so it sits on top. Thin, dashed and muted: it
            reads the direction, it does not compete with the weeks. */}
        {showFit && (
          <Line
            type="linear"
            dataKey="productivityFit"
            stroke="hsl(var(--muted-foreground))"
            strokeWidth={1.5}
            strokeDasharray="4 4"
            dot={false}
            activeDot={false}
            name="Trend"
            isAnimationActive={false}
          />
        )}
      </ComposedChart>
    </ResponsiveContainer>
  );
}

export default ProductivityTrendChart;
