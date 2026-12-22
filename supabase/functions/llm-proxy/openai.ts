// OpenAI chat adapter for the llm-proxy.
//
// Kept apart from index.ts (which starts the server on import) so the retry
// logic can be exercised under a stubbed fetch in __tests__/openai.test.ts.

import type { AiRequest, AiResponse } from './types.ts';

// Which request shape a model takes is the provider's decision, and it
// changes with every release (GPT-5 dropped `temperature`, GPT-6 dropped
// `max_tokens`). Only the legacy families are assumed to want the old shape;
// everything else gets the current one, and whatever the provider still
// rejects is adapted from its own error and retried. A name list is a hint,
// never the rule.
export function isLegacyChatModel(model: string): boolean {
  const lower = model.toLowerCase();
  return /^(gpt-3\.5|gpt-4)/.test(lower) || lower === 'chatgpt-4o-latest';
}

export function usesMaxCompletionTokens(model: string): boolean {
  return !isLegacyChatModel(model);
}

export function isReasoningModel(model: string): boolean {
  return !isLegacyChatModel(model);
}

/**
 * Extra completion tokens for the hidden thinking, which the provider counts
 * against the caller's limit. A caller asks for room for its answer; without
 * this a 4k limit can be spent thinking and end with no text. Unused room is
 * not billed. Fine-tunes ("ft:…") sit on older models with small output caps.
 */
export const THINKING_ROOM = 8_000;

export function thinkingRoom(model: string): number {
  return isReasoningModel(model) && !/^ft:/i.test(model) ? THINKING_ROOM : 0;
}

/** The parameter a 400 names, when it names one. */
export function rejectedParameter(status: number, data: { error?: { message?: string; param?: string } } | null): string | null {
  if (status !== 400 || !data?.error) return null;
  const known = ['max_completion_tokens', 'max_tokens', 'temperature', 'reasoning_effort'];
  // The structured field is authoritative; the message may mention the
  // replacement as well ("'max_tokens' is not supported… use
  // 'max_completion_tokens'"), so from prose take whichever is named first.
  const param = (data.error.param ?? '').toLowerCase();
  if (known.includes(param)) return param;
  const message = (data.error.message ?? '').toLowerCase();
  const hits = known.map(name => ({ name, at: message.search(new RegExp(`(?<![a-z_])${name}(?![a-z_])`)) })).filter(hit => hit.at >= 0).sort((a, b) => a.at - b.at);
  return hits[0]?.name ?? null;
}

/**
 * Reshapes the body the way the provider's rejection asks. Returns what was
 * changed, or null when the error is not about a parameter we control.
 */
export function adaptToRejection(body: Record<string, unknown>, status: number, data: { error?: { message?: string; param?: string } } | null): string | null {
  const param = rejectedParameter(status, data);
  if (param === 'max_tokens' && 'max_tokens' in body) { body.max_completion_tokens = body.max_tokens; delete body.max_tokens; return 'max_tokens→max_completion_tokens'; }
  if (param === 'max_completion_tokens' && 'max_completion_tokens' in body) { body.max_tokens = body.max_completion_tokens; delete body.max_completion_tokens; return 'max_completion_tokens→max_tokens'; }
  if (param === 'temperature' && 'temperature' in body) { delete body.temperature; return 'temperature dropped'; }
  if (param === 'reasoning_effort' && 'reasoning_effort' in body) { delete body.reasoning_effort; return 'reasoning_effort dropped'; }
  return null;
}

/** Providers sometimes echo (part of) the key in an error; never pass that on. */
export function scrubSecrets(text: string): string {
  return text.replace(/sk-[A-Za-z0-9_*-]{3,}/g, 'sk-…').replace(/AIza[0-9A-Za-z_*-]{3,}/g, 'AIza…');
}

export function rejectsTemperature(status: number, data: { error?: { message?: string; param?: string } } | null): boolean {
  if (status !== 400 || !data?.error) return false;
  const text = `${data.error.param ?? ''} ${data.error.message ?? ''}`.toLowerCase();
  return text.includes('temperature');
}

export async function postJson(url: string, headers: Record<string, string>, body: Record<string, unknown>): Promise<{ response: Response; data: any }> {
  const response = await fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => ({}));
  return { response, data };
}

export async function handleOpenAI(
  request: AiRequest,
  apiKey: string
): Promise<AiResponse> {
  const startTime = Date.now();

  // Build messages array
  const messages = [...request.messages];
  if (request.system_prompt) {
    messages.unshift({ role: 'system', content: request.system_prompt });
  }

  // Build request body based on model type
  const maxTokens = request.max_tokens ?? request.max_output_tokens ?? 1024;
  const requestBody: Record<string, unknown> = {
    model: request.model,
    messages: messages.map(m => ({ role: m.role, content: m.content })),
  };

  // Use the correct parameter name based on model
  if (usesMaxCompletionTokens(request.model)) {
    requestBody.max_completion_tokens = maxTokens + thinkingRoom(request.model);
  } else {
    requestBody.max_tokens = maxTokens;
  }

  // Reasoning models don't support temperature
  if (!isReasoningModel(request.model)) {
    requestBody.temperature = request.temperature ?? 0.7;
  }

  // A reasoning model spends the completion budget on hidden thinking first;
  // at the default effort a 2k budget can end with no visible answer at all.
  if (request.reasoning_effort && isReasoningModel(request.model)) {
    requestBody.reasoning_effort = request.reasoning_effort;
  }

  // Use Chat Completions API (more widely available than Responses API)
  const openAiHeaders = { 'Authorization': `Bearer ${apiKey}` };
  const sentTemperature = 'temperature' in requestBody;
  const adaptations: string[] = [];
  let { response, data } = await postJson('https://api.openai.com/v1/chat/completions', openAiHeaders, requestBody);
  // The provider has the final word on the request shape: adapt to each
  // rejection it names and try again, at most once per parameter.
  while (!response.ok && adaptations.length < 3) {
    const change = adaptToRejection(requestBody, response.status, data);
    if (!change) break;
    adaptations.push(change);
    ({ response, data } = await postJson('https://api.openai.com/v1/chat/completions', openAiHeaders, requestBody));
  }

  if (!response.ok) {
    return {
      request_id: request.request_id,
      provider: 'openai',
      model: request.model,
      content: '',
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      latency_ms: Date.now() - startTime,
      finish_reason: 'error',
      error: {
        code: data.error?.code || 'api_error',
        message: `${scrubSecrets(data.error?.message || 'OpenAI API error')} (HTTP ${response.status}, model ${request.model}, temperature sent: ${sentTemperature ? 'yes' : 'no'}, adaptations: ${adaptations.length ? adaptations.join(', ') : 'none'})`,
        retryable: response.status === 429 || response.status >= 500,
      },
    };
  }

  // Extract content - handle both Chat Completions API and Responses API formats
  // Chat Completions: choices[0].message.content
  // Responses API: output[0].content[0].text or output_text
  let content = '';
  if (data.choices?.[0]?.message?.content) {
    content = data.choices[0].message.content;
  } else if (data.output_text) {
    // Responses API shorthand
    content = data.output_text;
  } else if (data.output?.[0]?.content?.[0]?.text) {
    // Responses API full format
    content = data.output[0].content[0].text;
  } else if (data.output?.[0]?.content && typeof data.output[0].content === 'string') {
    // Alternative Responses API format
    content = data.output[0].content;
  }

  // Log for debugging if content is empty but we got tokens
  if (!content && (data.usage?.total_tokens || data.usage?.completion_tokens)) {
    console.log('OpenAI response structure (content empty but got tokens):', JSON.stringify(data).slice(0, 1000));
  }

  return {
    request_id: request.request_id,
    provider: 'openai',
    model: data.model || request.model,
    content,
    usage: {
      prompt_tokens: data.usage?.prompt_tokens || data.usage?.input_tokens || 0,
      completion_tokens: data.usage?.completion_tokens || data.usage?.output_tokens || 0,
      total_tokens: data.usage?.total_tokens || 0,
      // OpenAI caches prompts over ~1024 tokens with no request-side control,
      // and counts the cache hit inside `prompt_tokens`. Report what it says.
      cached_input_tokens: data.usage?.prompt_tokens_details?.cached_tokens
        ?? data.usage?.input_tokens_details?.cached_tokens
        ?? 0,
    },
    latency_ms: Date.now() - startTime,
    finish_reason: data.choices?.[0]?.finish_reason === 'length' ? 'max_tokens' : 'stop',
  };
}
