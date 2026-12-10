/**
 * How an answer's numbers reach the screen.
 *
 * The model never supplies numbers — it supplies key paths, and the validator
 * resolves them (`services/assistantBlocks.ts`). By the time a block gets
 * here its values are whatever the fact pack holds: a number, a string, or
 * null. This module is the one place that decides how each of those reads,
 * so a rate renders the same in a tile, a table cell and a chart axis.
 *
 * Nulls stay null. A missing value renders `NA` (an em dash), never 0.
 */

import type { AssistantUsage, MetricItem } from '../../../types/assistantTypes';
import { NA, formatPct } from '../format';

export type MetricFormat = NonNullable<MetricItem['format']>;
export type MetricTone = NonNullable<MetricItem['tone']>;

/** Left-border accent per tone, matching the KPI tile accent colours. */
export const TONE_ACCENT: Record<MetricTone, string> = {
  neutral: 'hsl(var(--muted-foreground))',
  good: 'hsl(var(--success))',
  warning: 'hsl(var(--warning))',
  critical: 'hsl(var(--destructive))',
};

/** Text colour per tone. Colour encodes status, never decoration. */
export const TONE_TEXT: Record<MetricTone, string> = {
  neutral: 'text-muted-foreground',
  good: 'text-success',
  warning: 'text-warning',
  critical: 'text-destructive',
};

/** Formats whose values are numbers, so their column is right-aligned mono. */
const NUMERIC_FORMATS: ReadonlySet<string> = new Set(['number', 'percent', 'days', 'hours', 'currency']);

export function isNumericFormat(format?: MetricItem['format']): boolean {
  return format === undefined || NUMERIC_FORMATS.has(format);
}

/** A number, or null when the value is not one. Strings that parse count. */
export function toNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.replace(/,/g, ''));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/**
 * The number in the units it is displayed in.
 *
 * Only `percent` moves: the pack stores rates both as fractions (0.72) and as
 * points (72), so a magnitude under 1 is read as a fraction and scaled. Every
 * other format displays the number it was given.
 */
export function toDisplayNumber(value: unknown, format?: MetricItem['format'], path?: string): number | null {
  const numeric = toNumber(value);
  if (numeric === null) return null;
  if (format !== 'percent') return numeric;
  // The pack says which unit a rate is in: a field named *_pct / *_pts holds
  // percentage points (a 1 % yield is 1), everything else holds a fraction
  // (a 100 % rate is 1). The path decides; the magnitude never guesses.
  if (path && isPointsPath(path)) return numeric;
  if (numeric !== 0 && Math.abs(numeric) <= 1) return numeric * 100;
  return numeric;
}

/** A field whose name says it holds percentage points, not a fraction. */
export function isPointsPath(path: string): boolean {
  const leaf = path.replace(/\[\d*\]$/, '').split('.').pop() ?? '';
  return /(^|_)(pct|pts|percent|percentage|points)$/i.test(leaf);
}

/** A display-space number with its unit. Used for values, deltas and axes. */
export function formatDisplayNumber(value: number | null, format?: MetricItem['format']): string {
  if (value === null || !Number.isFinite(value)) return NA;
  switch (format) {
    case 'percent':
      return formatPct(value);
    case 'days':
      return `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${Math.abs(value) === 1 ? 'day' : 'days'}`;
    case 'hours':
      return `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${Math.abs(value) === 1 ? 'hour' : 'hours'}`;
    case 'currency':
      return `$${Math.round(value).toLocaleString()}`;
    default:
      return value.toLocaleString(undefined, { maximumFractionDigits: 1 });
  }
}

/**
 * The value as a tile, cell or label shows it.
 *
 * `text` passes through untouched, and so does any value that is not a number
 * — a stage name in a numeric column reads better than a dash.
 */
export function formatMetricValue(value: unknown, format?: MetricItem['format'], path?: string): string {
  if (value === null || value === undefined || value === '') return NA;
  if (format === 'text') return humanizeId(String(value));
  const numeric = toDisplayNumber(value, format, path);
  if (numeric === null) return humanizeId(String(value));
  // "Due in -115 days" is a task 115 days late: say so.
  if (numeric < 0 && path && DUE_IN_FIELD.test(path)) return `${formatDisplayNumber(-numeric, format)} overdue`;
  return formatDisplayNumber(numeric, format);
}

const DUE_IN_FIELD = /(?:^|[._])due_in(?:_days)?$/;

/** The words a stage id spells: the pack carries canonical ids, the screen shows names. */
const ID_WORDS: Record<string, string> = {
  LEAD: 'Lead', APPLIED: 'Applied', SCREEN: 'Screen', HM_SCREEN: 'HM screen', ONSITE: 'Onsite',
  FINAL: 'Final', OFFER: 'Offer', HIRED: 'Hired', REJECTED: 'Rejected', WITHDREW: 'Withdrew', WITHDRAWN: 'Withdrew',
};
const ACRONYMS = new Set(['HM', 'TTF', 'TTH', 'SLA', 'KPI', 'ATS', 'HR']);

/**
 * A SHOUTING_ID from the pack (a canonical stage, a status enum) shown as
 * words. Ordinary text — a name, a title, a sentence — passes through.
 */
export function humanizeId(value: string): string {
  if (!/^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)*$/.test(value) || value.length < 3) return value;
  const known = ID_WORDS[value];
  if (known) return known;
  return value
    .split('_')
    .map((word, index) => (ACRONYMS.has(word) ? word : index === 0 ? word.charAt(0) + word.slice(1).toLowerCase() : word.toLowerCase()))
    .join(' ');
}

/** A canonical stage id written into prose ("Bottleneck stage: OFFER"). */
const STAGE_ID_IN_TEXT = /\b(HM_SCREEN|LEAD|APPLIED|SCREEN|ONSITE|FINAL|OFFER|HIRED|REJECTED|WITHDREW|WITHDRAWN)\b/g;

/**
 * Canonical stage ids inside a sentence, shown as the stage names the rest of
 * the app uses. Only the exact upper-case ids move, so ordinary words stay.
 */
export function humanizeStageIds(text: string): string {
  return text.replace(STAGE_ID_IN_TEXT, (id) => ID_WORDS[id] ?? id);
}

export interface MetricDelta {
  /** Which way the number moved. Direction is mechanical; meaning is not. */
  direction: 'up' | 'down' | 'flat';
  /** The signed difference with its unit ("+6%", "-3 days"). */
  text: string;
}

/**
 * The change against the comparison value, in display units.
 *
 * Returns null unless both sides are numbers: "up from unknown" is not a
 * comparison. Nothing here decides whether the move is good — up is good for
 * an accept rate and bad for time to fill — so the caller colours the delta
 * only when the model told it which way to read this metric (`tone`).
 */
export function metricDelta(
  value: unknown,
  compareValue: unknown,
  format?: MetricItem['format'],
  path?: string,
  comparePath?: string,
): MetricDelta | null {
  const now = toDisplayNumber(value, format, path);
  const before = toDisplayNumber(compareValue, format, comparePath ?? path);
  if (now === null || before === null) return null;
  const diff = now - before;
  const direction = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
  const magnitude = formatDisplayNumber(Math.abs(diff), format);
  const sign = diff > 0 ? '+' : diff < 0 ? '-' : '';
  return { direction, text: `${sign}${magnitude}` };
}

/**
 * The approximate dollar cost of an answer.
 *
 * Local on purpose: `services/assistantPricing.ts` owns the price table, and
 * when it exports a `formatCost` this should be replaced by it so the "≈"
 * convention lives in one place. Until then the footer formats the number the
 * service already estimated.
 */
export function formatCost(usd: number): string {
  return `≈$${usd.toFixed(3)}`;
}

/**
 * The footer line under an answer:
 *   "gpt-5.2 · 13,094 tokens (9,100 cached) · ≈$0.004 · 4.1 s"
 *
 * Cached tokens appear only when the provider reported some, and the cost only
 * when the model is in the price table — an unpriced model says nothing rather
 * than claiming zero. A model the app picked for the lane, rather than one the
 * user chose, is marked "· suggested" so the cost is attributable.
 */
export function formatUsage(usage: AssistantUsage): string {
  const total = usage.input_tokens + usage.output_tokens;
  const cached = usage.cached_input_tokens > 0 ? ` (${usage.cached_input_tokens.toLocaleString()} cached)` : '';
  const model = usage.model_source === 'suggested' ? `${usage.model} · suggested` : usage.model;
  const parts = [model, `${total.toLocaleString()} tokens${cached}`];
  if (usage.estimated_cost_usd !== null && usage.estimated_cost_usd !== undefined) {
    // A price borrowed from the model's family is an assumption, and says so.
    parts.push(usage.price_source === 'family' ? `${formatCost(usage.estimated_cost_usd)} (family rate)` : formatCost(usage.estimated_cost_usd));
  } else {
    parts.push('cost unknown');
  }
  parts.push(`${(usage.latency_ms / 1000).toFixed(1)} s`);
  return parts.join(' · ');
}

/** The card every block sits in. One recipe, so an answer reads as one thing. */
export const BLOCK_CARD = 'rounded-2xl border border-border/70 bg-background/30 p-4';
