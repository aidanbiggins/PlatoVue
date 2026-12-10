// Deno test suite for the llm-proxy live model list.
//
// Run with:
//   npx -y deno test -A supabase/functions/llm-proxy
//
// Covers: the chat/text capability filter, family inference, newest-first
// ordering, the three provider normalisers, the OpenAI-compatible endpoint
// spelling, and the guarantee that no key ever reaches the response body.

import {
  inferModelFamily,
  isOpenAiChatModel,
  listProviderModels,
  modelsEndpointForBaseUrl,
  normalizeAnthropicModels,
  normalizeGeminiModels,
  normalizeOpenAiModels,
  sortNewestFirst,
} from '../models.ts';

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function assertEquals(actual: unknown, expected: unknown, message?: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${message ?? 'mismatch'}: expected ${e}, got ${a}`);
}

// ---- capability filter -----------------------------------------------------

Deno.test('isOpenAiChatModel keeps chat models', () => {
  for (const id of ['gpt-5.2', 'gpt-5.1-mini', 'o3', 'o3-mini', 'gpt-4o', 'chatgpt-4o-latest']) {
    assert(isOpenAiChatModel(id), `${id} should be kept`);
  }
});

Deno.test('isOpenAiChatModel drops non-chat endpoints', () => {
  for (const id of [
    'text-embedding-3-large',
    'omni-moderation-latest',
    'whisper-1',
    'tts-1-hd',
    'gpt-4o-audio-preview',
    'gpt-4o-realtime-preview',
    'gpt-4o-transcribe',
    'dall-e-3',
    'gpt-image-1',
    'sora-2',
  ]) {
    assert(!isOpenAiChatModel(id), `${id} should be dropped`);
  }
});

// ---- family inference ------------------------------------------------------

Deno.test('inferModelFamily groups OpenAI siblings', () => {
  assertEquals(inferModelFamily('gpt-5.2'), 'gpt-5');
  assertEquals(inferModelFamily('gpt-5.1-mini'), 'gpt-5');
  assertEquals(inferModelFamily('gpt-5'), 'gpt-5');
  assertEquals(inferModelFamily('gpt-4o-mini'), 'gpt-4o');
  assertEquals(inferModelFamily('chatgpt-4o-latest'), 'gpt-4o');
  assertEquals(inferModelFamily('gpt-4-turbo'), 'gpt-4');
  assertEquals(inferModelFamily('gpt-3.5-turbo-16k'), 'gpt-3.5');
  assertEquals(inferModelFamily('o3-mini'), 'o3');
  assertEquals(inferModelFamily('o1-preview'), 'o1');
});

Deno.test('inferModelFamily strips a dated Anthropic snapshot', () => {
  assertEquals(inferModelFamily('claude-opus-5'), 'claude-opus-5');
  assertEquals(inferModelFamily('claude-haiku-4-5-20251001'), 'claude-haiku-4-5');
  assertEquals(inferModelFamily('claude-3-5-sonnet-20241022'), 'claude-3-5-sonnet');
});

Deno.test('inferModelFamily groups Gemini by version and variant', () => {
  assertEquals(inferModelFamily('gemini-2.0-flash'), 'gemini-2.0-flash');
  assertEquals(inferModelFamily('gemini-2.0-flash-thinking'), 'gemini-2.0-flash');
  assertEquals(inferModelFamily('gemini-1.5-flash-8b'), 'gemini-1.5-flash');
});

// ---- ordering --------------------------------------------------------------

Deno.test('sortNewestFirst puts the newest date first and keeps undated order', () => {
  const sorted = sortNewestFirst([
    { id: 'old', createdAt: '2024-01-01T00:00:00.000Z' },
    { id: 'undated-a', createdAt: null },
    { id: 'new', createdAt: '2026-05-01T00:00:00.000Z' },
    { id: 'undated-b', createdAt: null },
  ]);
  assertEquals(sorted.map((m) => m.id), ['new', 'old', 'undated-a', 'undated-b']);
});

// ---- normalisers -----------------------------------------------------------

Deno.test('normalizeOpenAiModels maps created seconds to ISO and filters non-chat', () => {
  const models = normalizeOpenAiModels({
    data: [
      { id: 'gpt-5.2', created: 1767225600 },
      { id: 'text-embedding-3-small', created: 1700000000 },
      { id: 'o3', created: 0 },
      { id: 42 },
    ],
  });
  assertEquals(models.map((m) => m.id), ['gpt-5.2', 'o3']);
  assertEquals(models[0].createdAt, new Date(1767225600 * 1000).toISOString());
  // created: 0 is not a date we were given — it stays null rather than 1970.
  assertEquals(models[1].createdAt, null);
  assertEquals(models[0].family, 'gpt-5');
});

Deno.test('normalizeAnthropicModels keeps display_name and created_at', () => {
  const models = normalizeAnthropicModels({
    data: [
      { type: 'model', id: 'claude-opus-5', display_name: 'Claude Opus 5', created_at: '2026-04-01T00:00:00Z' },
      { type: 'model', id: 'claude-haiku-4-5-20251001', created_at: '2025-10-01T00:00:00Z' },
    ],
  });
  assertEquals(models.length, 2);
  assertEquals(models[0].displayName, 'Claude Opus 5');
  // Missing display_name falls back to the raw id, never to a guess.
  assertEquals(models[1].displayName, 'claude-haiku-4-5-20251001');
  assertEquals(models[0].family, 'claude-opus-5');
});

Deno.test('normalizeGeminiModels strips the models/ prefix and honours capability', () => {
  const models = normalizeGeminiModels({
    models: [
      { name: 'models/gemini-2.0-flash', displayName: 'Gemini 2.0 Flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/text-embedding-004', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-1.5-pro' },
    ],
  });
  assertEquals(models.map((m) => m.id), ['gemini-2.0-flash', 'gemini-1.5-pro']);
  // Gemini publishes no release date, so we publish none.
  assertEquals(models[0].createdAt, null);
});

Deno.test('normalizers tolerate a junk payload', () => {
  assertEquals(normalizeOpenAiModels(null), []);
  assertEquals(normalizeAnthropicModels({ data: 'nope' }), []);
  assertEquals(normalizeGeminiModels({}), []);
});

// ---- openai_compatible endpoint -------------------------------------------

Deno.test('modelsEndpointForBaseUrl does not double the version segment', () => {
  assertEquals(modelsEndpointForBaseUrl('https://api.together.xyz/v1'), 'https://api.together.xyz/v1/models');
  assertEquals(modelsEndpointForBaseUrl('https://api.together.xyz/v1/'), 'https://api.together.xyz/v1/models');
  assertEquals(modelsEndpointForBaseUrl('https://api.groq.com/openai'), 'https://api.groq.com/openai/v1/models');
});

// ---- listProviderModels ----------------------------------------------------

function stubFetch(handler: (url: string, init?: RequestInit) => Response): () => { url: string; init?: RequestInit }[] {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return Promise.resolve(handler(url, init));
  }) as typeof fetch;
  return () => calls;
}

const realFetch = globalThis.fetch;

Deno.test('listProviderModels sends the OpenAI bearer key and returns fetchedAt', async () => {
  const calls = stubFetch(() => new Response(JSON.stringify({ data: [{ id: 'gpt-5.2', created: 1767225600 }] }), { status: 200 }));
  try {
    const result = await listProviderModels('openai', 'sk-secret', null);
    assert(!('error' in result), 'expected success');
    if ('error' in result) return;
    assertEquals(result.models.map((m) => m.id), ['gpt-5.2']);
    assert(Number.isFinite(Date.parse(result.fetchedAt)), 'fetchedAt must be an ISO timestamp');
    const [call] = calls();
    assertEquals(call.url, 'https://api.openai.com/v1/models');
    assertEquals((call.init?.headers as Record<string, string>).Authorization, 'Bearer sk-secret');
    // The key must never appear in what we hand back to the client.
    assert(!JSON.stringify(result).includes('sk-secret'), 'key leaked into the response');
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test('listProviderModels sends the Anthropic version header', async () => {
  const calls = stubFetch(() => new Response(JSON.stringify({ data: [{ id: 'claude-opus-5', created_at: '2026-04-01T00:00:00Z' }] }), { status: 200 }));
  try {
    const result = await listProviderModels('anthropic', 'sk-ant-secret', null);
    assert(!('error' in result), 'expected success');
    const [call] = calls();
    const headers = call.init?.headers as Record<string, string>;
    assertEquals(call.url, 'https://api.anthropic.com/v1/models?limit=100');
    assertEquals(headers['anthropic-version'], '2023-06-01');
    assertEquals(headers['x-api-key'], 'sk-ant-secret');
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test('listProviderModels passes the Gemini key the way the chat path does', async () => {
  const calls = stubFetch(() => new Response(JSON.stringify({ models: [{ name: 'models/gemini-2.0-flash' }] }), { status: 200 }));
  try {
    await listProviderModels('gemini', 'g-secret', null);
    assert(calls()[0].url.includes('key=g-secret'), 'key must be a query parameter for Gemini');
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test('listProviderModels surfaces a provider error instead of throwing', async () => {
  stubFetch(() => new Response(JSON.stringify({ error: { code: 'invalid_api_key', message: 'Incorrect API key' } }), { status: 401 }));
  try {
    const result = await listProviderModels('openai', 'sk-bad', null);
    assert('error' in result, 'expected an error result');
    if (!('error' in result)) return;
    assertEquals(result.error.code, 'invalid_api_key');
    assertEquals(result.error.retryable, false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test('listProviderModels marks 429 and 5xx retryable', async () => {
  stubFetch(() => new Response(JSON.stringify({ error: { message: 'slow down' } }), { status: 429 }));
  try {
    const result = await listProviderModels('openai', 'sk-x', null);
    assert('error' in result && result.error.retryable, 'rate limit must be retryable');
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test('listProviderModels refuses openai_compatible without a base URL', async () => {
  const result = await listProviderModels('openai_compatible', 'sk-x', null);
  assert('error' in result, 'expected an error result');
  if (!('error' in result)) return;
  assertEquals(result.error.code, 'missing_base_url');
});
