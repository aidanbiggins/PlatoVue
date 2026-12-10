import React from 'react';
/**
 * Theme-aware chart styling utilities.
 *
 * Reads CSS custom properties at runtime so charts respond to light/dark toggle.
 * Falls back to sensible defaults when running outside a browser (tests, SSR).
 *
 * Also owns `useChartDefaults`, the responsive geometry every Recharts caller
 * spreads onto its container, axis and legend.
 */

import { useMemo } from 'react';
import { useIsMobile } from '../hooks/useIsMobile';

/** Legend label in the muted text colour; recharts would ink it in the series colour. */
function legendLabel(value: string): React.ReactNode {
  return React.createElement('span', { style: { color: 'hsl(var(--muted-foreground))' } }, value);
}


// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function cssVar(name: string, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue(name)
    .trim();
  return raw ? `hsl(${raw})` : fallback;
}

// ---------------------------------------------------------------------------
// Categorical palette  (reads --chart-1 … --chart-5, wraps)
// ---------------------------------------------------------------------------

const CHART_VAR_FALLBACKS = [
  '#e76e50', // --chart-1 fallback
  '#2a9d8f', // --chart-2
  '#264653', // --chart-3
  '#e9c46a', // --chart-4
  '#f4a261', // --chart-5
];

/** Return the Nth categorical chart color (theme-aware, wraps at 5). */
export function getChartColor(index: number): string {
  const i = ((index % 5) + 5) % 5; // handle negatives
  return cssVar(`--chart-${i + 1}`, CHART_VAR_FALLBACKS[i]);
}

// ---------------------------------------------------------------------------
// Semantic / status colors
// ---------------------------------------------------------------------------

const STATUS_MAP: Record<string, { varName: string; fallback: string }> = {
  success:  { varName: '--success',     fallback: '#22c55e' },
  good:     { varName: '--success',     fallback: '#22c55e' },
  warning:  { varName: '--warning',     fallback: '#f59e0b' },
  warn:     { varName: '--warning',     fallback: '#f59e0b' },
  critical: { varName: '--destructive', fallback: '#ef4444' },
  bad:      { varName: '--destructive', fallback: '#ef4444' },
  info:     { varName: '--info',        fallback: '#06b6d4' },
  neutral:  { varName: '--muted-foreground', fallback: '#64748b' },
};

/**
 * Status fills on the light theme. The light status tokens are dark inks, set
 * for text on glass over a scrim; as the fill of a bar or a dot they read as
 * olive and maroon. A chart mark needs 3:1 against the page, not 4.5:1, so on
 * light it takes the 600 shades (each 3.2:1 or better on white). The dark
 * theme's tokens are already fill-bright and are used as they are.
 */
const LIGHT_STATUS_FILL: Record<string, string> = {
  '--success': '#16a34a',
  '--warning': '#d97706',
  '--destructive': '#dc2626',
  '--info': '#0891b2',
};

function isDarkTheme(): boolean {
  return typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
}

function statusFill(varName: string, fallback: string): string {
  if (typeof document !== 'undefined' && !isDarkTheme() && LIGHT_STATUS_FILL[varName]) return LIGHT_STATUS_FILL[varName];
  return cssVar(varName, fallback);
}

/** Return a status color from the current theme, as a chart fill. */
export function getStatusChartColor(
  status: 'success' | 'good' | 'warning' | 'warn' | 'critical' | 'bad' | 'info' | 'neutral',
): string {
  const entry = STATUS_MAP[status] ?? STATUS_MAP.neutral;
  return statusFill(entry.varName, entry.fallback);
}

// ---------------------------------------------------------------------------
// Hiring-cycle stage colors  (used by HMFriction stacked bar)
// ---------------------------------------------------------------------------

/**
 * Returns the 6-color palette used for hiring-cycle breakdown charts. The
 * process steps take cool, distinct hues (interview was the success green,
 * which read as "good" and sat beside HM review's teal); the two waits are
 * the page's subject, so they alone take the warm colours.
 */
export function getHiringCycleColors() {
  return {
    sourcing:  cssVar('--muted-foreground', '#64748b'),
    screening: cssVar('--chart-1', '#3b82f6'),
    hmReview:  cssVar('--chart-4', '#a855f7'),
    interview: cssVar('--chart-2', '#14b8a6'),
    feedback:  statusFill('--warning', '#f59e0b'),
    decision:  statusFill('--destructive', '#dc2626'),
  };
}

/**
 * One hue in four solid steps for an ordered series (a funnel's stage groups):
 * the later the stage, the stronger the step. Solid, not alpha over the card,
 * so every step keeps 3:1 against the card in either theme: light takes blue
 * 500 to 800 (3.7:1 and up on white), dark blue 600 up to 300.
 */
export function getOrderedRamp(): [string, string, string, string] {
  return isDarkTheme()
    ? ['#2563eb', '#3b82f6', '#60a5fa', '#93c5fd']
    : ['#3b82f6', '#2563eb', '#1d4ed8', '#1e40af'];
}

// ---------------------------------------------------------------------------
// Recharts style objects
// ---------------------------------------------------------------------------
// Tooltip theming is handled globally via .recharts-default-tooltip in index.css.
// Do NOT add per-chart tooltip style props — all tooltips inherit from the global rule.

/** Axis tick & line props. */
// Untitled's chart frame: no axis lines (the grid carries the baseline),
// 12px ticks in the muted ink, and a solid hairline grid instead of dashes.
export const CHART_AXIS_PROPS = {
  stroke: 'hsl(var(--border))',
  tick: { fill: 'hsl(var(--muted-foreground))', fontSize: 12 },
  axisLine: false as const,
  tickLine: false as const,
};

/** CartesianGrid props. Callers draw only the value axis's lines (vertical={false} or horizontal={false}). */
export const CHART_GRID_PROPS = {
  stroke: 'hsl(var(--border) / 0.6)',
};

// ---------------------------------------------------------------------------
// Responsive chart defaults
// ---------------------------------------------------------------------------
// A 390px phone cannot carry a 300px-tall chart with twelve x-axis ticks and a
// six-item legend down the right side. These defaults collapse a chart to the
// shape a phone can read — shorter, four ticks, legend underneath, minor series
// dropped — and return today's desktop values above `md`, so a caller that
// spreads them changes nothing on a laptop.

/** Tallest a chart may be on a phone before it eats the whole viewport. */
const MOBILE_CHART_HEIGHT = 208;
const MOBILE_CHART_HEIGHT_TALL = 260;
const DESKTOP_CHART_HEIGHT = 260;
const DESKTOP_CHART_HEIGHT_TALL = 380;

/** Most x-axis ticks a 390px chart can label without them colliding. */
const MOBILE_MAX_X_TICKS = 4;

/** Series a phone legend can carry before it wraps to three lines. */
const MOBILE_MAX_SERIES = 4;

export interface ChartDefaultsOptions {
  /**
   * How many series the caller wants to draw. Only used to compute
   * `visibleSeries`; the caller still does the slicing.
   */
  series?: number;
  /** Charts that need the extra room (funnels, stacked breakdowns). */
  tall?: boolean;
}

export interface ChartDefaults {
  /** True below the 768px breakpoint. */
  isMobile: boolean;
  /** Pixel height for the `ResponsiveContainer`. */
  height: number;
  /** Spread onto `<XAxis {...} />`. */
  xAxisProps: {
    /** Recharts tick thinning. A number means "skip this many between ticks". */
    interval: number | 'preserveStartEnd';
    minTickGap: number;
    tick: { fill: string; fontSize: number };
    /** Only set on mobile, where a long category label has nowhere to go. */
    tickFormatter?: (value: unknown) => string;
  };
  /** Spread onto `<Legend {...} />`. */
  legendProps: {
    layout: 'horizontal';
    verticalAlign: 'bottom';
    align: 'center';
    height: number;
    iconSize: number;
    wrapperStyle: { fontSize: number; paddingTop: number };
    /** Legend labels read in the muted text colour, never each series' ink. */
    formatter: (value: string) => React.ReactNode;
  };
  /** Cap on drawn series. `Infinity` on desktop — nothing is hidden there. */
  maxSeries: number;
  /** `min(options.series, maxSeries)`. 0 when the caller passed no count. */
  visibleSeries: number;
}

/** Truncate a category label that has no room to breathe on a phone. */
function mobileTick(value: unknown): string {
  if (typeof value !== 'string') return String(value ?? '');
  return value.length > 8 ? `${value.slice(0, 7)}…` : value;
}

/**
 * Pure form of `useChartDefaults` — takes `isMobile` instead of reading it, so
 * it can be unit-tested and called from a non-component context.
 */
export function getChartDefaults(
  pointCount: number,
  isMobile: boolean,
  options: ChartDefaultsOptions = {},
): ChartDefaults {
  const { series, tall = false } = options;
  const points = Number.isFinite(pointCount) && pointCount > 0 ? Math.floor(pointCount) : 0;

  // Recharts' `interval` is the number of ticks SKIPPED between rendered ones,
  // so n points at interval i render ceil(n / (i + 1)) ticks. Solving for
  // "at most 4 ticks" gives i = ceil(n / 4) - 1.
  const interval = isMobile
    ? Math.max(0, Math.ceil(points / MOBILE_MAX_X_TICKS) - 1)
    : ('preserveStartEnd' as const);

  const height = isMobile
    ? (tall ? MOBILE_CHART_HEIGHT_TALL : MOBILE_CHART_HEIGHT)
    : (tall ? DESKTOP_CHART_HEIGHT_TALL : DESKTOP_CHART_HEIGHT);

  const maxSeries = isMobile ? MOBILE_MAX_SERIES : Infinity;

  return {
    isMobile,
    height,
    xAxisProps: {
      interval,
      minTickGap: isMobile ? 24 : 8,
      tick: {
        fill: 'hsl(var(--muted-foreground))',
        fontSize: isMobile ? 11 : 12,
      },
      ...(isMobile ? { tickFormatter: mobileTick } : {}),
    },
    legendProps: {
      layout: 'horizontal',
      verticalAlign: 'bottom',
      align: 'center',
      height: isMobile ? 24 : 32,
      iconSize: isMobile ? 8 : 14,
      wrapperStyle: { fontSize: isMobile ? 11 : 12, paddingTop: 4 },
      formatter: legendLabel,
    },
    maxSeries,
    visibleSeries: series === undefined ? 0 : Math.max(0, Math.min(series, maxSeries)),
  };
}

/**
 * Chart geometry for the current viewport.
 *
 *   const chart = useChartDefaults(trend.length, { series: recruiters.length });
 *   <ResponsiveContainer width="100%" height={chart.height}>
 *     <LineChart …>
 *       <XAxis dataKey="week" {...chart.xAxisProps} />
 *       <Legend {...chart.legendProps} />
 *       {recruiters.slice(0, chart.visibleSeries).map(…)}
 *
 * @param pointCount how many points are on the x axis
 */
export function useChartDefaults(
  pointCount: number,
  options: ChartDefaultsOptions = {},
): ChartDefaults {
  const isMobile = useIsMobile();
  const { series, tall } = options;
  return useMemo(
    () => getChartDefaults(pointCount, isMobile, { series, tall }),
    [pointCount, isMobile, series, tall],
  );
}
