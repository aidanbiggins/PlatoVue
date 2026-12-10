/**
 * Model catalog — merges the live list a provider reports with the friendly
 * names the app already knows.
 *
 * The AI settings picker used to read `PROVIDER_MODELS` alone, so a model the
 * provider shipped after the last deploy was unreachable and a model the
 * provider retired stayed selectable. The live list (llm-proxy `models` action)
 * decides what exists; this module decides what each row is called.
 *
 * Rules:
 * - A live id the static catalog knows keeps its friendly name, description and
 *   category.
 * - A live id we do not know shows the raw id, with a family inferred from it.
 *   We never invent a marketing name for a model we have not heard of.
 * - The first model of each family in the newest-first list is the family's
 *   latest. The proxy sorts by the provider's own release date; where a provider
 *   publishes none, order is the provider's order — we do not guess a date.
 * - `PROVIDER_MODELS` remains the offline fallback, used until someone refreshes
 *   with their own key.
 *
 * The 24h cache holds only what a provider publishes about its own models — id,
 * display name, release date. No API key, no user data, nothing derived from the
 * org's recruiting data, so it is safe in localStorage even in memory-only key
 * mode.
 */

import { AiProvider, LiveModel, LiveModelList, ModelOption, PROVIDER_MODELS } from '../types/aiTypes';

/** A row in the model picker. */
export interface MergedModel {
  id: string;
  /** Friendly name when we know the id, otherwise the raw id. */
  name: string;
  description?: string;
  category?: string;
  family: string;
  /** ISO 8601 release date, or null when the provider publishes none. */
  createdAt: string | null;
  /** Newest model of its family in this list. */
  latest: boolean;
  /** Present in the static catalog (so the name is a real product name). */
  known: boolean;
  /** Present in the live list the provider returned. */
  live: boolean;
}

export const MODEL_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_KEY_PREFIX = 'platovue_model_list_';

/** Trailing dated snapshot: `-20251001`, `-2024-11-20`. */
const SNAPSHOT_SUFFIX = /-(\d{8}|\d{4}-\d{2}-\d{2})$/;

/**
 * Coarse family for a model id. Mirrors the proxy's inference so the offline
 * fallback groups the same way a live list does.
 */
export function inferModelFamily(id: string): string {
  const lower = id
    .toLowerCase()
    .replace(SNAPSHOT_SUFFIX, '')
    .replace(/-latest$/, '')
    .replace(/^chatgpt-/, 'gpt-');

  const gpt = lower.match(/^gpt-(\d+)(?:\.\d+)?/);
  if (gpt) {
    if (/^gpt-4o/.test(lower)) return 'gpt-4o';
    if (/^gpt-3\.5/.test(lower)) return 'gpt-3.5';
    return `gpt-${gpt[1]}`;
  }

  const oSeries = lower.match(/^(o\d+)/);
  if (oSeries) return oSeries[1];

  if (lower.startsWith('claude-')) return lower;

  const gemini = lower.match(/^(gemini-[\d.]+(?:-[a-z]+)?)/);
  if (gemini) return gemini[1];

  return lower;
}

function staticIndex(provider: AiProvider): Map<string, ModelOption> {
  const map = new Map<string, ModelOption>();
  for (const option of PROVIDER_MODELS[provider] ?? []) map.set(option.id, option);
  return map;
}

/** Mark the first entry of each family as that family's latest. */
function flagLatest(models: MergedModel[]): MergedModel[] {
  const seen = new Set<string>();
  return models.map(model => {
    if (seen.has(model.family)) return model;
    seen.add(model.family);
    return { ...model, latest: true };
  });
}

/** The static catalog as picker rows, for when nobody has refreshed yet. */
export function staticModels(provider: AiProvider): MergedModel[] {
  const rows = (PROVIDER_MODELS[provider] ?? []).map<MergedModel>(option => ({
    id: option.id,
    name: option.name,
    description: option.description,
    category: option.category,
    family: inferModelFamily(option.id),
    createdAt: null,
    latest: false,
    known: true,
    live: false,
  }));
  return flagLatest(rows);
}

export interface MergeOptions {
  /**
   * Ids that must appear in the list even if the provider did not return them —
   * the currently saved model, or a custom id the user typed. Without this the
   * picker would show an empty trigger for a model the user has selected.
   */
  ensureIds?: string[];
}

/**
 * Merge a live list with the static names. Pass `null` (no live list yet) to get
 * the offline fallback.
 */
export function mergeLiveModels(
  provider: AiProvider,
  live: LiveModelList | null,
  options: MergeOptions = {},
): MergedModel[] {
  const known = staticIndex(provider);
  const base: MergedModel[] = live && live.models.length > 0
    ? live.models.map<MergedModel>(model => {
        const match = known.get(model.id);
        return {
          id: model.id,
          // A name we can vouch for, else the raw id verbatim.
          name: match?.name ?? model.displayName ?? model.id,
          description: match?.description,
          category: match?.category,
          family: model.family ?? inferModelFamily(model.id),
          createdAt: model.createdAt ?? null,
          latest: false,
          known: Boolean(match),
          live: true,
        };
      })
    : staticModels(provider);

  const present = new Set(base.map(model => model.id));
  const extras: MergedModel[] = [];
  for (const id of options.ensureIds ?? []) {
    const trimmed = id.trim();
    if (!trimmed || present.has(trimmed)) continue;
    present.add(trimmed);
    const match = known.get(trimmed);
    extras.push({
      id: trimmed,
      name: match?.name ?? trimmed,
      description: match?.description,
      category: match?.category,
      family: inferModelFamily(trimmed),
      createdAt: null,
      latest: false,
      known: Boolean(match),
      live: false,
    });
  }

  // `flagLatest` runs over the live rows only: an id we had to keep for the
  // picker is not evidence of anything being newest.
  return [...flagLatest(base), ...extras];
}

/**
 * True when a saved model id is absent from a live list the provider actually
 * returned. Always false when there is no live list — an offline fallback is not
 * evidence that a model was retired.
 */
export function isModelMissingFromLive(modelId: string, live: LiveModelList | null): boolean {
  if (!live || live.models.length === 0) return false;
  if (!modelId.trim()) return false;
  return !live.models.some(model => model.id === modelId);
}

// ===== LANE DEFAULTS =====

/**
 * The assistant runs two lanes: `quick` (takes, follow-ups, chips) and `deep`
 * (Deep Dive research). A user should not have to know which of a provider's
 * thirty ids is the cheap one, so "Use suggested" reads the names the providers
 * themselves use.
 *
 * The list is newest-first, so the first id that matches is the current one of
 * its kind. Nothing here guesses a price: `mini`/`nano`/`haiku`/`flash` are the
 * small tiers by the providers' own naming, and `opus`/`fable`/`pro`/a bare
 * `gpt-N` are the flagships. An id that matches neither yields null and the
 * lane keeps whatever the user already chose.
 */
export interface LaneDefaults {
  quick: string | null;
  deep: string | null;
}

/** The small-and-cheap tier, by the providers' own naming. */
const QUICK_HINTS = ['mini', 'nano', 'haiku', 'flash'];
/** The flagship tier, by the providers' own naming. */
const DEEP_HINTS = ['opus', 'fable', 'pro'];
/**
 * A bare `gpt-5` / `gpt-5.2` is OpenAI's flagship, and so is a named
 * generation variant that carries no small-tier word (`gpt-6-astra`,
 * `gpt-5.2-pro`); `gpt-5-mini` is not (the quick check runs first). A bare
 * o-series id (`o3`, `o4-pro`) is the reasoning flagship; `o4-mini` is not.
 */
const PLAIN_GPT = /^(gpt-\d+(\.\d+)?(-[a-z]+)*|o\d+(-pro)?)(-\d{8}|-\d{4}-\d{2}-\d{2})?$/;

/**
 * A hint has to be a whole word in the id, not a substring: `gemini` contains
 * "mini", which would make every Gemini model look like the cheap tier.
 */
function idWords(id: string): string[] {
  return id.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

export function isQuickModelId(id: string): boolean {
  return idWords(id).some(word => QUICK_HINTS.includes(word));
}

export function isDeepModelId(id: string): boolean {
  // A small variant of a flagship (gpt-5-mini, gemini-pro-flash) is still small.
  if (isQuickModelId(id)) return false;
  return idWords(id).some(word => DEEP_HINTS.includes(word)) || PLAIN_GPT.test(id.toLowerCase());
}

/**
 * Suggested quick and deep models for a provider, from a merged (newest-first)
 * picker list. Pass an empty list to suggest from the built-in catalog.
 */
export function suggestLaneDefaults(provider: AiProvider, models: MergedModel[]): LaneDefaults {
  const rows = models.length > 0 ? models : staticModels(provider);
  const ids = rows.map(model => model.id.trim()).filter(id => id.length > 0);
  return {
    quick: ids.find(isQuickModelId) ?? null,
    deep: ids.find(isDeepModelId) ?? null,
  };
}

// ===== CACHE =====

function cacheKey(provider: AiProvider): string {
  return `${CACHE_KEY_PREFIX}${provider}`;
}

export function isCacheFresh(fetchedAt: string, now: number = Date.now()): boolean {
  const parsed = Date.parse(fetchedAt);
  if (!Number.isFinite(parsed)) return false;
  const age = now - parsed;
  return age >= 0 && age < MODEL_CACHE_TTL_MS;
}

/** The cached live list for a provider, or null when absent, stale or corrupt. */
export function readCachedModels(provider: AiProvider, now: number = Date.now()): LiveModelList | null {
  try {
    const raw = localStorage.getItem(cacheKey(provider));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LiveModelList>;
    if (typeof parsed?.fetchedAt !== 'string' || !Array.isArray(parsed.models)) return null;
    if (!isCacheFresh(parsed.fetchedAt, now)) {
      localStorage.removeItem(cacheKey(provider));
      return null;
    }
    const models = parsed.models
      .filter((model): model is LiveModel => typeof model?.id === 'string' && model.id.length > 0)
      .map<LiveModel>(model => ({
        id: model.id,
        displayName: typeof model.displayName === 'string' ? model.displayName : undefined,
        createdAt: typeof model.createdAt === 'string' ? model.createdAt : null,
        family: typeof model.family === 'string' ? model.family : undefined,
      }));
    if (models.length === 0) return null;
    return { models, fetchedAt: parsed.fetchedAt };
  } catch {
    return null;
  }
}

export function writeCachedModels(provider: AiProvider, list: LiveModelList): void {
  try {
    // Only provider-published model metadata is written. Never a key.
    localStorage.setItem(
      cacheKey(provider),
      JSON.stringify({
        fetchedAt: list.fetchedAt,
        models: list.models.map(model => ({
          id: model.id,
          displayName: model.displayName,
          createdAt: model.createdAt ?? null,
          family: model.family,
        })),
      }),
    );
  } catch {
    /* storage unavailable or full — the list simply is not cached */
  }
}

export function clearCachedModels(provider?: AiProvider): void {
  try {
    if (provider) {
      localStorage.removeItem(cacheKey(provider));
      return;
    }
    (['openai', 'anthropic', 'gemini', 'openai_compatible'] as AiProvider[])
      .forEach(p => localStorage.removeItem(cacheKey(p)));
  } catch {
    /* storage unavailable */
  }
}
