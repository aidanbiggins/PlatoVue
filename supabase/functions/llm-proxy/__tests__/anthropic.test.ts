// Deno tests for the Anthropic adapter's temperature handling (see openai.test.ts).
import { handleAnthropic, omitsTemperature } from '../anthropic.ts';
import type { AiRequest } from '../types.ts';

function assert(condition: unknown, message: string): void { if (!condition) throw new Error(message); }

const REJECTED = { type: 'error', error: { type: 'invalid_request_error', message: '`temperature` is deprecated for this model.' } };
const OK = { id: 'msg_1', content: [{ type: 'text', text: '{"answer":"fine"}' }], usage: { input_tokens: 10, output_tokens: 5 }, stop_reason: 'end_turn' };
const request = (model: string): AiRequest => ({ request_id: 'r', provider: 'anthropic', model, messages: [{ role: 'user', content: 'hi' }], temperature: 0.7, max_tokens: 64 });

async function withFetch(responses: Array<{ status: number; body: unknown }>, run: (bodies: Record<string, unknown>[]) => Promise<void>): Promise<void> {
  const original = globalThis.fetch; const bodies: Record<string, unknown>[] = []; let call = 0;
  globalThis.fetch = ((_u: string | URL | Request, init?: RequestInit) => { bodies.push(JSON.parse(String(init?.body ?? '{}'))); const next = responses[Math.min(call++, responses.length - 1)]; return Promise.resolve(new Response(JSON.stringify(next.body), { status: next.status, headers: { 'Content-Type': 'application/json' } })); }) as typeof fetch;
  try { await run(bodies); } finally { globalThis.fetch = original; }
}

Deno.test('the Claude 5 family is never sent a temperature', async () => {
  for (const model of ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-fable-5-2', 'claude-haiku-5-5', 'claude-fable-5-1', 'claude-opus-5', 'claude-opus-4-8', 'claude-haiku-4-5-20251001', 'claude-opus-6']) {
    assert(omitsTemperature(model), `${model} exempt`);
    await withFetch([{ status: 200, body: OK }], async bodies => {
      const result = await handleAnthropic(request(model), 'sk-ant-test');
      assert(result.content === '{"answer":"fine"}', 'answer returned');
      assert(!('temperature' in bodies[0]), `${model} must not carry temperature`);
    });
  }
  for (const model of ['claude-3-5-sonnet-20241022', 'claude-sonnet-4-20250514', 'claude-sonnet-4-6', 'claude-opus-4-5-20251101']) assert(!omitsTemperature(model), `${model} keeps it`);
});

Deno.test('a model that rejects temperature is retried once without it', async () => {
  await withFetch([{ status: 400, body: REJECTED }, { status: 200, body: OK }], async bodies => {
    const result = await handleAnthropic(request('claude-3-5-sonnet-20241022'), 'sk-ant-test');
    assert(bodies.length === 2, `expected a retry, got ${bodies.length}`);
    assert('temperature' in bodies[0] && !('temperature' in bodies[1]), 'retry omits temperature');
    assert(result.finish_reason !== 'error' && result.content === '{"answer":"fine"}', `retry answers: ${JSON.stringify(result.error)}`);
  });
});

Deno.test('a persistent rejection carries the diagnostics and no key', async () => {
  await withFetch([{ status: 400, body: { error: { message: 'bad request for sk-ant-test123' } } }], async () => {
    const result = await handleAnthropic(request('claude-fable-5-1'), 'sk-ant-test123');
    assert(result.finish_reason === 'error', 'error');
    assert(result.error?.message.includes('model claude-fable-5-1') && result.error?.message.includes('temperature sent: no'), result.error?.message ?? '');
    assert(!JSON.stringify(result).includes('sk-ant-test123'), 'key scrubbed');
  });
});

// ---- prompt caching ---------------------------------------------------------
//
// The assistant sends the same long system prompt on every call. Anthropic only
// caches a system block that carries `cache_control`, so the flag has to reach
// the wire; and the saving is only visible if the cache counters come back.

const CACHED_OK = {
  id: 'msg_2',
  content: [{ type: 'text', text: 'ok' }],
  usage: { input_tokens: 12, output_tokens: 4, cache_read_input_tokens: 900, cache_creation_input_tokens: 0 },
  stop_reason: 'end_turn',
};

const withSystem = (model: string, cache?: boolean): AiRequest => ({
  ...request(model),
  system_prompt: 'You are PlatoVue.',
  cache,
});

Deno.test('cache:true sends the system prompt as a cacheable block', async () => {
  await withFetch([{ status: 200, body: CACHED_OK }], async bodies => {
    await handleAnthropic(withSystem('claude-fable-5-1', true), 'sk-ant-test');
    const system = bodies[0].system as Array<Record<string, unknown>>;
    assert(Array.isArray(system), 'system must be a content array when caching');
    assert(system[0].type === 'text' && system[0].text === 'You are PlatoVue.', 'text preserved');
    assert(JSON.stringify(system[0].cache_control) === JSON.stringify({ type: 'ephemeral' }), 'ephemeral cache_control');
  });
});

Deno.test('without the flag the system prompt stays a plain string', async () => {
  for (const req of [withSystem('claude-fable-5-1'), withSystem('claude-fable-5-1', false)]) {
    await withFetch([{ status: 200, body: CACHED_OK }], async bodies => {
      await handleAnthropic(req, 'sk-ant-test');
      assert(bodies[0].system === 'You are PlatoVue.', 'plain string system');
      assert(!JSON.stringify(bodies[0]).includes('cache_control'), 'no cache_control anywhere');
    });
  }
});

Deno.test('a request with no system prompt is never turned into an empty block', async () => {
  await withFetch([{ status: 200, body: CACHED_OK }], async bodies => {
    await handleAnthropic({ ...request('claude-fable-5-1'), cache: true }, 'sk-ant-test');
    assert(!Array.isArray(bodies[0].system), 'nothing to cache, nothing sent');
  });
});

Deno.test('the cache counters the provider reports are returned', async () => {
  await withFetch([{ status: 200, body: CACHED_OK }], async () => {
    const result = await handleAnthropic(withSystem('claude-fable-5-1', true), 'sk-ant-test');
    assert(result.usage.cached_input_tokens === 900, `cache read: ${result.usage.cached_input_tokens}`);
    assert(result.usage.cache_creation_input_tokens === 0, 'cache creation reported');
    // Anthropic counts cache reads outside input_tokens; we do not fold them in.
    assert(result.usage.prompt_tokens === 12 && result.usage.total_tokens === 16, 'input/total untouched');
  });
});

Deno.test('a provider that reports no cache counters yields zeros, not nulls', async () => {
  await withFetch([{ status: 200, body: OK }], async () => {
    const result = await handleAnthropic(withSystem('claude-fable-5-1', true), 'sk-ant-test');
    assert(result.usage.cached_input_tokens === 0, 'zero when unreported');
    assert(result.usage.cache_creation_input_tokens === 0, 'zero when unreported');
  });
});

// ---- models that think before they write ------------------------------------

const THOUGHT = { ...OK, content: [{ type: 'thinking', thinking: '', signature: 's' }, { type: 'text', text: '{"answer":' }, { type: 'text', text: '"fine"}' }] };

Deno.test('the answer is read from the text blocks, not from the first block', async () => {
  await withFetch([{ status: 200, body: THOUGHT }], async () => {
    const result = await handleAnthropic(request('claude-opus-5-6'), 'sk-ant-test');
    assert(result.content === '{"answer":"fine"}', `got: ${result.content}`);
    assert(result.finish_reason === 'stop', 'stop');
  });
});

Deno.test('a thinking model gets room to think and the effort asked for; an older one gets neither', async () => {
  for (const [model, max, effort] of [['claude-opus-5-6', 8064, 'low'], ['claude-haiku-4-5-20251001', 64, undefined], ['claude-sonnet-4-6', 64, undefined]] as const) {
    await withFetch([{ status: 200, body: OK }], async bodies => {
      await handleAnthropic({ ...request(model), reasoning_effort: 'low' }, 'sk-ant-test');
      assert(bodies[0].max_tokens === max, `${model} max_tokens ${bodies[0].max_tokens}`);
      assert((bodies[0].output_config as { effort?: string } | undefined)?.effort === effort, `${model} effort`);
    });
  }
  await withFetch([{ status: 200, body: OK }], async bodies => {
    await handleAnthropic(request('claude-opus-5-6'), 'sk-ant-test');
    assert(!('output_config' in bodies[0]), 'no effort asked, none sent');
  });
});

Deno.test('a model that rejects effort is asked again without it', async () => {
  await withFetch([{ status: 400, body: { error: { message: 'This model does not support the effort parameter.' } } }, { status: 200, body: OK }], async bodies => {
    const result = await handleAnthropic({ ...request('claude-opus-6'), reasoning_effort: 'low' }, 'sk-ant-test');
    assert(bodies.length === 2 && !('output_config' in bodies[1]), 'retried without effort');
    assert(result.content === '{"answer":"fine"}', 'answered');
  });
});

Deno.test('a refusal is reported as one, with no fragment passed off as the answer', async () => {
  await withFetch([{ status: 200, body: { ...OK, stop_reason: 'refusal' } }], async () => {
    const result = await handleAnthropic(request('claude-opus-5-6'), 'sk-ant-test');
    assert(result.finish_reason === 'error' && result.error?.code === 'refusal' && result.content === '', JSON.stringify(result));
  });
});
