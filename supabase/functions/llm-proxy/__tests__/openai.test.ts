// Deno test suite for the OpenAI chat adapter's temperature handling.
//
// Run with:
//   npx -y deno test -A supabase/functions/llm-proxy
//
// OpenAI keeps withdrawing `temperature` from newer models. The adapter must
// (a) not send it to models known to reject it, and (b) when a model rejects
// it anyway, resend once without it and hand the answer back — the user's
// question must not fail over a tuning parameter.

import { adaptToRejection, handleOpenAI, isReasoningModel, rejectsTemperature, THINKING_ROOM } from '../openai.ts';
import type { AiRequest } from '../types.ts';

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const TEMPERATURE_REJECTED = {
  error: { message: '`temperature` is deprecated for this model.', type: 'invalid_request_error', param: 'temperature', code: null },
};
const OK_COMPLETION = {
  id: 'chatcmpl-1', choices: [{ message: { content: '{"answer":"fine"}' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
};

function request(model: string): AiRequest {
  return { request_id: 'req-1', provider: 'openai', model, messages: [{ role: 'user', content: 'hi' }], temperature: 0.7, max_tokens: 64 };
}

/** Replaces global fetch for one test; records every request body sent. */
async function withFetch(responses: Array<{ status: number; body: unknown }>, run: (bodies: Record<string, unknown>[]) => Promise<void>): Promise<void> {
  const original = globalThis.fetch;
  const bodies: Record<string, unknown>[] = [];
  let call = 0;
  globalThis.fetch = ((_url: string | URL | Request, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body ?? '{}')));
    const next = responses[Math.min(call++, responses.length - 1)];
    return Promise.resolve(new Response(JSON.stringify(next.body), { status: next.status, headers: { 'Content-Type': 'application/json' } }));
  }) as typeof fetch;
  try { await run(bodies); } finally { globalThis.fetch = original; }
}

Deno.test('rejectsTemperature recognises the provider message and the param', () => {
  assert(rejectsTemperature(400, TEMPERATURE_REJECTED), 'message naming temperature');
  assert(rejectsTemperature(400, { error: { message: "Unsupported value: 'temperature' does not support 0.7 with this model." } }), 'older wording');
  assert(!rejectsTemperature(401, { error: { message: 'Incorrect API key provided' } }), 'auth failure is not a temperature rejection');
  assert(!rejectsTemperature(400, { error: { message: 'max_tokens is too large' } }), 'other 400s are not');
});

Deno.test('known reasoning and GPT-5 models are never sent a temperature', async () => {
  for (const model of ['gpt-5.2', 'gpt-5', 'o3-mini', 'o4-mini', 'gpt-6-astra', 'some-future-model']) {
    assert(isReasoningModel(model), `${model} should be exempt`);
    await withFetch([{ status: 200, body: OK_COMPLETION }], async bodies => {
      const result = await handleOpenAI(request(model), 'sk-test');
      assert(result.content === '{"answer":"fine"}', 'answer returned');
      assert(bodies.length === 1, 'one request');
      assert(!('temperature' in bodies[0]), `${model} body must not carry temperature`);
      assert('max_completion_tokens' in bodies[0], `${model} uses max_completion_tokens`);
    });
  }
});

Deno.test('a model that rejects temperature is retried once without it and the answer is returned', async () => {
  await withFetch([{ status: 400, body: TEMPERATURE_REJECTED }, { status: 200, body: OK_COMPLETION }], async bodies => {
    const result = await handleOpenAI(request('gpt-4.1'), 'sk-test');
    assert(bodies.length === 2, `expected a retry, got ${bodies.length} request(s)`);
    assert('temperature' in bodies[0], 'first attempt sends temperature');
    assert(!('temperature' in bodies[1]), 'retry omits temperature');
    assert(result.finish_reason !== 'error', `retry must succeed: ${JSON.stringify(result.error)}`);
    assert(result.content === '{"answer":"fine"}', 'answer from the retry is returned');
  });
});

Deno.test('a rejection that survives the retry is reported with the diagnostics', async () => {
  await withFetch([{ status: 400, body: TEMPERATURE_REJECTED }], async bodies => {
    const result = await handleOpenAI(request('gpt-4.1'), 'sk-test');
    assert(bodies.length === 2, 'retried once');
    assert(result.finish_reason === 'error', 'still an error');
    assert(result.error?.message.includes('adaptations: temperature dropped'), `diagnostics present: ${result.error?.message}`);
    assert(result.error?.message.includes('model gpt-4.1'), 'model named');
  });
});

Deno.test('an auth failure is not retried and never mentions the key', async () => {
  await withFetch([{ status: 401, body: { error: { message: 'Incorrect API key provided: sk-test***', code: 'invalid_api_key' } } }], async bodies => {
    const result = await handleOpenAI(request('gpt-4.1'), 'sk-test');
    assert(bodies.length === 1, 'no retry on 401');
    assert(result.error?.code === 'invalid_api_key', 'code passed through');
    assert(!JSON.stringify(result).includes('sk-test'), 'key must not leak (it did: the provider echoed it)');
  });
});

Deno.test('a brand-new model that rejects max_tokens and then temperature is adapted from its own errors (legacy shape start)', async () => {
  const rejectMaxTokens = { error: { message: "Unsupported parameter: 'max_tokens' is not supported with this model. Use 'max_completion_tokens' instead.", type: 'invalid_request_error', param: 'max_tokens', code: 'unsupported_parameter' } };
  // Force the legacy shape by naming a legacy family, then have the provider disagree twice.
  await withFetch([{ status: 400, body: rejectMaxTokens }, { status: 400, body: TEMPERATURE_REJECTED }, { status: 200, body: OK_COMPLETION }], async bodies => {
    const result = await handleOpenAI(request('gpt-4o-2027'), 'sk-test');
    assert(bodies.length === 3, `expected two adaptations, got ${bodies.length} requests`);
    assert('max_tokens' in bodies[0] && 'temperature' in bodies[0], 'legacy shape first');
    assert('max_completion_tokens' in bodies[1] && !('max_tokens' in bodies[1]), 'token parameter swapped');
    assert(!('temperature' in bodies[2]), 'temperature dropped');
    assert(result.content === '{"answer":"fine"}', 'answer returned after adapting');
  });
});

Deno.test('a reasoning-effort hint is sent to reasoning models and dropped when a model rejects it', async () => {
  const rejectEffort = { error: { message: "Unsupported parameter: 'reasoning_effort' is not supported with this model.", type: 'invalid_request_error', param: 'reasoning_effort', code: 'unsupported_parameter' } };
  await withFetch([{ status: 200, body: OK_COMPLETION }], async bodies => {
    await handleOpenAI({ ...request('o3-mini'), reasoning_effort: 'low' }, 'sk-test');
    assert(bodies[0].reasoning_effort === 'low', 'o3-mini gets the hint');
  });
  await withFetch([{ status: 200, body: OK_COMPLETION }], async bodies => {
    await handleOpenAI({ ...request('gpt-5-mini'), reasoning_effort: 'low' }, 'sk-test');
    assert(bodies[0].reasoning_effort === 'low', 'a GPT-5 small model gets the hint too');
  });
  await withFetch([{ status: 200, body: OK_COMPLETION }], async bodies => {
    await handleOpenAI({ ...request('gpt-4'), reasoning_effort: 'low' }, 'sk-test');
    assert(!('reasoning_effort' in bodies[0]), 'a legacy family never sees it');
  });
  await withFetch([{ status: 400, body: rejectEffort }, { status: 200, body: OK_COMPLETION }], async bodies => {
    const result = await handleOpenAI({ ...request('gpt-6-astra'), reasoning_effort: 'low' }, 'sk-test');
    assert(bodies.length === 2, 'retried once');
    assert(!('reasoning_effort' in bodies[1]), 'the hint is dropped on the retry');
    assert(result.content === '{"answer":"fine"}', 'answer returned after adapting');
  });
});

Deno.test('adaptToRejection only reshapes parameters it sent', () => {
  const body: Record<string, unknown> = { model: 'x', max_completion_tokens: 10 };
  assert(adaptToRejection(body, 400, { error: { param: 'max_tokens', message: 'unsupported' } }) === null, 'nothing to swap');
  assert(adaptToRejection(body, 400, { error: { param: 'max_completion_tokens', message: 'unsupported' } }) === 'max_completion_tokens→max_tokens', 'swapped back for old servers');
  assert('max_tokens' in body && !('max_completion_tokens' in body), 'body reshaped');
  assert(adaptToRejection(body, 429, { error: { message: 'temperature' } }) === null, 'only 400s');
});

// ---- prompt caching ---------------------------------------------------------
//
// OpenAI has no request-side cache control: it caches prompts over ~1024 tokens
// by itself and reports the hit in `usage.prompt_tokens_details.cached_tokens`.
// So the only thing the adapter owes the caller is that number, unchanged.

Deno.test('the cached-token count OpenAI reports is passed through', async () => {
  const cached = {
    ...OK_COMPLETION,
    usage: { prompt_tokens: 2100, completion_tokens: 5, total_tokens: 2105, prompt_tokens_details: { cached_tokens: 1920 } },
  };
  await withFetch([{ status: 200, body: cached }], async () => {
    const result = await handleOpenAI({ ...request('gpt-5.2'), cache: true }, 'sk-test');
    assert(result.usage.cached_input_tokens === 1920, `cached tokens: ${result.usage.cached_input_tokens}`);
    // OpenAI counts the cache hit inside prompt_tokens; we do not subtract it.
    assert(result.usage.prompt_tokens === 2100, 'prompt tokens untouched');
  });
});

Deno.test('the cache flag adds nothing to an OpenAI request body', async () => {
  await withFetch([{ status: 200, body: OK_COMPLETION }], async bodies => {
    await handleOpenAI({ ...request('gpt-5.2'), system_prompt: 'You are PlatoVue.', cache: true }, 'sk-test');
    assert(!JSON.stringify(bodies[0]).includes('cache'), 'OpenAI takes no cache control');
    const messages = bodies[0].messages as Array<Record<string, unknown>>;
    assert(messages[0].role === 'system' && messages[0].content === 'You are PlatoVue.', 'system stays a plain message');
  });
});

Deno.test('a response with no cached-token detail reports 0, not undefined', async () => {
  await withFetch([{ status: 200, body: OK_COMPLETION }], async () => {
    const result = await handleOpenAI(request('gpt-5.2'), 'sk-test');
    assert(result.usage.cached_input_tokens === 0, 'zero when the provider reports none');
  });
});

Deno.test('the hidden thinking gets its own room on top of the limit the caller asked for', async () => {
  for (const [model, field, expected] of [
    ['gpt-6-astra', 'max_completion_tokens', 64 + THINKING_ROOM],
    ['o3-mini', 'max_completion_tokens', 64 + THINKING_ROOM],
    ['gpt-4.1', 'max_tokens', 64],
    ['ft:gpt-4o-mini:acme::abc', 'max_completion_tokens', 64],
  ] as const) {
    await withFetch([{ status: 200, body: OK_COMPLETION }], async bodies => {
      await handleOpenAI(request(model), 'sk-test');
      assert(bodies[0][field] === expected, `${model}: expected ${expected}, sent ${bodies[0][field]}`);
    });
  }
});
