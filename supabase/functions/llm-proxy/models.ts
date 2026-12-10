// Live model list for the LLM proxy.
//
// The settings page used to read a hardcoded catalog, so a model the provider
// shipped last month was invisible and a model the provider retired stayed
// selectable. This module asks the provider which models the caller's own key
// can actually use, and normalises the four shapes into one.
//
// SECURITY: the caller's API key is read from a header by index.ts and handed
// in here. It is never logged, never echoed in a response, and never written
// to a URL query string except where the provider's own API requires it
// (Gemini), which matches the existing chat path.

export type AiProvider = 'openai' | 'anthropic' | 'gemini' | 'openai_compatible';

/** One model as the client sees it. */
export interface NormalizedModel {
  id: string;
  displayName?: string;
  /** ISO 8601, or null when the provider does not publish a release date. */
  createdAt?: string | null;
  /** Coarse grouping inferred from the id: `gpt-5`, `o3`, `claude-opus-5`. */
  family?: string;
}

export interface ModelListResult {
  models: NormalizedModel[];
  fetchedAt: string;
}

export interface ModelListError {
  code: string;
  message: string;
  retryable: boolean;
}

const ANTHROPIC_VERSION = '2023-06-01';

// ===== CHAT / TEXT CAPABILITY FILTER =====

/**
 * OpenAI's /v1/models mixes chat models with embeddings, speech, image and
 * moderation endpoints that the chat path cannot call. The provider does not
 * expose a capability field, so the id is the only signal available.
 */
const OPENAI_NON_CHAT_TOKENS = [
  'embedding',
  'moderation',
  'whisper',
  'tts',
  'audio',
  'realtime',
  'transcribe',
  'dall-e',
  'gpt-image',
  'sora',
];

export function isOpenAiChatModel(id: string): boolean {
  const lower = id.toLowerCase();
  return !OPENAI_NON_CHAT_TOKENS.some((token) => lower.includes(token));
}

// ===== FAMILY INFERENCE =====

/** Trailing dated snapshot: `-20251001`, `-2024-11-20`. */
const SNAPSHOT_SUFFIX = /-(\d{8}|\d{4}-\d{2}-\d{2})$/;

/**
 * Coarse family for an id, used to mark the newest member of each family as
 * "Latest" in the picker. Kept deliberately simple: it groups siblings, it does
 * not try to rank them.
 */
export function inferModelFamily(id: string): string {
  const lower = id
    .toLowerCase()
    .replace(SNAPSHOT_SUFFIX, '')
    .replace(/-latest$/, '')
    // `chatgpt-4o` is a spelling of the gpt-4o family, not a family of its own.
    .replace(/^chatgpt-/, 'gpt-');

  // OpenAI GPT: major version only, so gpt-5.2 and gpt-5.1-mini share a family.
  const gpt = lower.match(/^gpt-(\d+)(?:\.\d+)?/);
  if (gpt) {
    // gpt-4o is its own family; gpt-3.5 keeps its minor.
    if (/^gpt-4o/.test(lower)) return 'gpt-4o';
    if (/^gpt-3\.5/.test(lower)) return 'gpt-3.5';
    return `gpt-${gpt[1]}`;
  }

  // OpenAI o-series reasoning models: o1-mini and o1-preview share o1.
  const oSeries = lower.match(/^(o\d+)/);
  if (oSeries) return oSeries[1];

  // Anthropic: tier + generation, so every dated snapshot of one model groups.
  if (lower.startsWith('claude-')) return lower;

  // Gemini: version + variant (gemini-2.0-flash), dropping size/mode suffixes.
  const gemini = lower.match(/^(gemini-[\d.]+(?:-[a-z]+)?)/);
  if (gemini) return gemini[1];

  return lower;
}

// ===== SORTING =====

/**
 * Newest first. Providers that publish a release date are ordered by it;
 * everything else keeps the order the provider returned (a stable sort), because
 * guessing a date we were not given would be inventing data.
 */
export function sortNewestFirst(models: NormalizedModel[]): NormalizedModel[] {
  return models
    .map((model, index) => ({ model, index }))
    .sort((a, b) => {
      const aTime = a.model.createdAt ? Date.parse(a.model.createdAt) : NaN;
      const bTime = b.model.createdAt ? Date.parse(b.model.createdAt) : NaN;
      const aHas = Number.isFinite(aTime);
      const bHas = Number.isFinite(bTime);
      if (aHas && bHas && aTime !== bTime) return bTime - aTime;
      if (aHas !== bHas) return aHas ? -1 : 1;
      return a.index - b.index;
    })
    .map((entry) => entry.model);
}

function finalize(models: NormalizedModel[]): ModelListResult {
  return { models: sortNewestFirst(models), fetchedAt: new Date().toISOString() };
}

// ===== PROVIDER NORMALISERS (pure, unit-tested) =====

export function normalizeOpenAiModels(payload: unknown): NormalizedModel[] {
  const rows = (payload as { data?: unknown })?.data;
  if (!Array.isArray(rows)) return [];
  const out: NormalizedModel[] = [];
  for (const row of rows) {
    const id = typeof (row as { id?: unknown })?.id === 'string' ? (row as { id: string }).id : '';
    if (!id || !isOpenAiChatModel(id)) continue;
    const created = (row as { created?: unknown }).created;
    out.push({
      id,
      displayName: id,
      createdAt: typeof created === 'number' && created > 0 ? new Date(created * 1000).toISOString() : null,
      family: inferModelFamily(id),
    });
  }
  return out;
}

export function normalizeAnthropicModels(payload: unknown): NormalizedModel[] {
  const rows = (payload as { data?: unknown })?.data;
  if (!Array.isArray(rows)) return [];
  const out: NormalizedModel[] = [];
  for (const row of rows) {
    const id = typeof (row as { id?: unknown })?.id === 'string' ? (row as { id: string }).id : '';
    if (!id) continue;
    const displayName = (row as { display_name?: unknown }).display_name;
    const createdAt = (row as { created_at?: unknown }).created_at;
    out.push({
      id,
      displayName: typeof displayName === 'string' && displayName ? displayName : id,
      createdAt: typeof createdAt === 'string' && createdAt ? createdAt : null,
      family: inferModelFamily(id),
    });
  }
  return out;
}

export function normalizeGeminiModels(payload: unknown): NormalizedModel[] {
  const rows = (payload as { models?: unknown })?.models;
  if (!Array.isArray(rows)) return [];
  const out: NormalizedModel[] = [];
  for (const row of rows) {
    const name = typeof (row as { name?: unknown })?.name === 'string' ? (row as { name: string }).name : '';
    if (!name) continue;
    const id = name.replace(/^models\//, '');
    if (!id) continue;
    // Gemini DOES publish capability, so use it rather than guessing from the id.
    const methods = (row as { supportedGenerationMethods?: unknown }).supportedGenerationMethods;
    if (Array.isArray(methods) && methods.length > 0 && !methods.includes('generateContent')) continue;
    const displayName = (row as { displayName?: unknown }).displayName;
    out.push({
      id,
      displayName: typeof displayName === 'string' && displayName ? displayName : id,
      createdAt: null, // Gemini publishes no release date. Do not invent one.
      family: inferModelFamily(id),
    });
  }
  return out;
}

/**
 * The OpenAI-compatible base URL in this app already carries the version
 * segment (`https://api.together.xyz/v1`), which is why the chat path appends
 * `/chat/completions`. Append `/models` to such a URL and `/v1/models` to a
 * bare host so both spellings work.
 */
export function modelsEndpointForBaseUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  return /\/v\d+[a-z]*$/i.test(trimmed) ? `${trimmed}/models` : `${trimmed}/v1/models`;
}

// ===== FETCHERS =====

function providerError(status: number, payload: unknown, fallback: string): ModelListError {
  const error = (payload as { error?: { code?: unknown; type?: unknown; message?: unknown } })?.error;
  const code = typeof error?.code === 'string' ? error.code
    : typeof error?.type === 'string' ? error.type
    : typeof error?.code === 'number' ? String(error.code)
    : 'api_error';
  return {
    code,
    message: typeof error?.message === 'string' && error.message ? error.message : fallback,
    retryable: status === 429 || status >= 500,
  };
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

/**
 * Ask one provider which models the caller's key can use.
 * Returns either `{ models, fetchedAt }` or `{ error }` — never throws for a
 * provider-side failure, matching the chat path's error shape.
 */
export async function listProviderModels(
  provider: AiProvider,
  apiKey: string,
  baseUrl?: string | null,
): Promise<ModelListResult | { error: ModelListError }> {
  switch (provider) {
    case 'openai': {
      const response = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      const data = await readJson(response);
      if (!response.ok) return { error: providerError(response.status, data, 'OpenAI API error') };
      return finalize(normalizeOpenAiModels(data));
    }

    case 'anthropic': {
      const response = await fetch('https://api.anthropic.com/v1/models?limit=100', {
        headers: { 'x-api-key': apiKey, 'anthropic-version': ANTHROPIC_VERSION },
      });
      const data = await readJson(response);
      if (!response.ok) return { error: providerError(response.status, data, 'Anthropic API error') };
      return finalize(normalizeAnthropicModels(data));
    }

    case 'gemini': {
      // The key travels as a query parameter here because that is the only
      // form this endpoint accepts — the same as the existing chat call.
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${encodeURIComponent(apiKey)}`,
      );
      const data = await readJson(response);
      if (!response.ok || (data as { error?: unknown })?.error) {
        return { error: providerError(response.status, data, 'Gemini API error') };
      }
      return finalize(normalizeGeminiModels(data));
    }

    case 'openai_compatible': {
      if (!baseUrl) {
        return { error: { code: 'missing_base_url', message: 'x-provider-base-url header is required for openai_compatible provider', retryable: false } };
      }
      const response = await fetch(modelsEndpointForBaseUrl(baseUrl), {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      const data = await readJson(response);
      if (!response.ok) return { error: providerError(response.status, data, 'API error') };
      return finalize(normalizeOpenAiModels(data));
    }

    default:
      return { error: { code: 'unknown_provider', message: `Unknown provider: ${provider}`, retryable: false } };
  }
}
