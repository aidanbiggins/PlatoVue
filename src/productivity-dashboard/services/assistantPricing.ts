/**
 * Approximate model prices, so an answer can show what it cost.
 *
 * These are list prices in USD per MILLION tokens, entered by hand. They move;
 * that is why every number the UI shows from here is prefixed with "≈". A model
 * that is not in the table and does not match a family costs `null` — the UI
 * then shows the token count with no dollar figure, which is honest, rather
 * than a made-up price, which is not.
 */

import type { ModelPrice } from '../types/assistantTypes';

/** Exact ids, covering `PROVIDER_MODELS` in types/aiTypes.ts. */
export const MODEL_PRICES: Record<string, ModelPrice> = {
  // ── OpenAI ────────────────────────────────────────────────
  'gpt-5.2': { input: 1.25, output: 10, cached_input: 0.125 },
  'gpt-5.1': { input: 1.25, output: 10, cached_input: 0.125 },
  'gpt-5': { input: 1.25, output: 10, cached_input: 0.125 },
  o3: { input: 2, output: 8, cached_input: 0.5 },
  'o3-mini': { input: 1.1, output: 4.4, cached_input: 0.55 },
  o1: { input: 15, output: 60, cached_input: 7.5 },
  'o1-mini': { input: 1.1, output: 4.4, cached_input: 0.55 },
  'o1-preview': { input: 15, output: 60, cached_input: 7.5 },
  'gpt-4o': { input: 2.5, output: 10, cached_input: 1.25 },
  'gpt-4o-mini': { input: 0.15, output: 0.6, cached_input: 0.075 },
  'gpt-4o-2024-11-20': { input: 2.5, output: 10, cached_input: 1.25 },
  'gpt-4o-2024-08-06': { input: 2.5, output: 10, cached_input: 1.25 },
  'chatgpt-4o-latest': { input: 5, output: 15 },
  'gpt-4-turbo': { input: 10, output: 30 },
  'gpt-4-turbo-preview': { input: 10, output: 30 },
  'gpt-4-turbo-2024-04-09': { input: 10, output: 30 },
  'gpt-4': { input: 30, output: 60 },
  'gpt-4-32k': { input: 60, output: 120 },
  'gpt-3.5-turbo': { input: 0.5, output: 1.5 },
  'gpt-3.5-turbo-16k': { input: 3, output: 4 },

  // ── Anthropic ─────────────────────────────────────────────
  // List prices read 2026-12-21. Haiku 5.5 costs more past 100k input tokens.
  'claude-fable-5-2': { input: 8, output: 40, cached_input: 0.2 },
  'claude-fable-5-1': { input: 10, output: 50, cached_input: 0.25 },
  'claude-fable-5': { input: 10, output: 50, cached_input: 1 },
  'claude-opus-5-6': { input: 4, output: 20, cached_input: 0.2 },
  'claude-opus-5-5': { input: 4, output: 20, cached_input: 0.2 },
  'claude-opus-5': { input: 5, output: 25, cached_input: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cached_input: 0.5 },
  'claude-opus-4-7': { input: 5, output: 25, cached_input: 0.5 },
  'claude-opus-4-6': { input: 5, output: 25, cached_input: 0.5 },
  'claude-opus-4-5-20251101': { input: 5, output: 25, cached_input: 0.5 },
  'claude-sonnet-5-6': { input: 2, output: 10, cached_input: 0.1 },
  'claude-sonnet-5-5': { input: 2, output: 10, cached_input: 0.1 },
  'claude-sonnet-5': { input: 2, output: 10, cached_input: 0.2 },
  'claude-sonnet-4-6': { input: 3, output: 15, cached_input: 0.3 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cached_input: 0.01 },
  'claude-haiku-4-5-20251001': { input: 1, output: 5, cached_input: 0.1 },
  'claude-opus-4-20250514': { input: 15, output: 75, cached_input: 1.5 },
  'claude-sonnet-4-20250514': { input: 3, output: 15, cached_input: 0.3 },
  'claude-3-5-sonnet-20241022': { input: 3, output: 15, cached_input: 0.3 },
  'claude-3-5-haiku-20241022': { input: 0.8, output: 4, cached_input: 0.08 },
  'claude-3-opus-20240229': { input: 15, output: 75, cached_input: 1.5 },
  'claude-3-sonnet-20240229': { input: 3, output: 15 },
  'claude-3-haiku-20240307': { input: 0.25, output: 1.25, cached_input: 0.03 },

  // ── Google Gemini ─────────────────────────────────────────
  'gemini-2.0-flash': { input: 0.1, output: 0.4, cached_input: 0.025 },
  'gemini-2.0-flash-thinking': { input: 0.1, output: 0.4, cached_input: 0.025 },
  'gemini-1.5-pro': { input: 1.25, output: 5, cached_input: 0.3125 },
  'gemini-1.5-flash': { input: 0.075, output: 0.3, cached_input: 0.01875 },
  'gemini-1.5-flash-8b': { input: 0.0375, output: 0.15, cached_input: 0.01 },
  'gemini-1.0-pro': { input: 0.5, output: 1.5 },
};

/**
 * Family fallbacks, tried in order, for an id the table does not carry — a
 * dated snapshot, or a model released after this table was written. First match
 * wins, so the narrow patterns come first.
 */
const FAMILY_FALLBACKS: { match: RegExp; price: ModelPrice }[] = [
  // Cheap tiers first: "mini" and "nano" must not be read as their flagship.
  { match: /^claude-.*haiku/, price: { input: 0.1, output: 0.5, cached_input: 0.01 } },
  { match: /^claude-.*sonnet/, price: { input: 2, output: 10, cached_input: 0.1 } },
  { match: /^claude-.*opus/, price: { input: 4, output: 20, cached_input: 0.2 } },
  { match: /^claude-.*fable/, price: { input: 8, output: 40, cached_input: 0.2 } },
  { match: /^gpt-.*nano/, price: { input: 0.05, output: 0.4, cached_input: 0.0125 } },
  { match: /^gpt-.*mini/, price: { input: 0.15, output: 0.6, cached_input: 0.075 } },
  { match: /^o\d+-mini/, price: { input: 1.1, output: 4.4, cached_input: 0.55 } },
  { match: /^o\d+/, price: { input: 2, output: 8, cached_input: 0.5 } },
  { match: /^gpt-5/, price: { input: 1.25, output: 10, cached_input: 0.125 } },
  { match: /^gpt-4o/, price: { input: 2.5, output: 10, cached_input: 1.25 } },
  { match: /^gpt-4/, price: { input: 10, output: 30 } },
  { match: /^gpt-3\.5/, price: { input: 0.5, output: 1.5 } },
  // No catch-all: a generation this table has never seen (gpt-6-astra) has
  // no price here, and the footer says so rather than billing it like gpt-5.
  { match: /^gemini-.*flash/, price: { input: 0.1, output: 0.4, cached_input: 0.025 } },
  { match: /^gemini-.*pro/, price: { input: 1.25, output: 5, cached_input: 0.3125 } },
];

export type PriceSource = 'exact' | 'family';

/** The price for a model id and where it came from: its own entry, its family's, or nothing. */
export function pricedModel(model: string | null | undefined): { price: ModelPrice; source: PriceSource } | null {
  if (typeof model !== 'string' || !model.trim()) return null;
  const id = model.trim();
  if (MODEL_PRICES[id]) return { price: MODEL_PRICES[id], source: 'exact' };
  const lower = id.toLowerCase();
  if (MODEL_PRICES[lower]) return { price: MODEL_PRICES[lower], source: 'exact' };
  for (const { match, price } of FAMILY_FALLBACKS) {
    if (match.test(lower)) return { price, source: 'family' };
  }
  return null;
}

/** The price for a model id: exact match, then family, then nothing. */
export function priceForModel(model: string | null | undefined): ModelPrice | null {
  return pricedModel(model)?.price ?? null;
}

/** Whether a model's price is its own or borrowed from its family; null when it has none. */
export function priceSourceForModel(model: string | null | undefined): PriceSource | null {
  return pricedModel(model)?.source ?? null;
}

export interface CostUsage {
  input_tokens: number;
  output_tokens: number;
  /** Input tokens the provider served from its cache, when it reports them. */
  cached_input_tokens?: number;
}

/**
 * Estimated USD for one lane's token usage, or null when the model has no
 * price. Cached input is billed at the cached rate where the provider
 * discounts it, and at the normal rate where it does not.
 */
export function estimateCost(model: string | null | undefined, usage: CostUsage | null | undefined): number | null {
  const price = priceForModel(model);
  if (!price || !usage) return null;

  const input = num(usage.input_tokens);
  const output = num(usage.output_tokens);
  const cached = Math.min(num(usage.cached_input_tokens), input);
  const fresh = Math.max(0, input - cached);

  const cachedRate = price.cached_input ?? price.input;
  const cost = (fresh * price.input + cached * cachedRate + output * price.output) / 1_000_000;
  return Number.isFinite(cost) ? cost : null;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * A cost the footer can show. "≈" because the price table is approximate;
 * "<$0.001" because three zeros after the point is not a number, it is noise.
 */
export function formatCost(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return 'cost unknown';
  if (usd <= 0) return '$0.000';
  if (usd < 0.001) return '<$0.001';
  if (usd < 1) return `≈$${usd.toFixed(3)}`;
  if (usd < 100) return `≈$${usd.toFixed(2)}`;
  return `≈$${Math.round(usd)}`;
}
