// Anthropic Messages adapter for the llm-proxy.
//
// Same temperature policy as the OpenAI adapter: newer models reject the
// field, so it is not sent to the Claude 5 family, and any model that
// rejects it is retried once without it.

import type { AiRequest, AiResponse } from './types.ts';
import { postJson, rejectsTemperature, scrubSecrets } from './openai.ts';

/** Claude 5 (Fable, Opus 5, Sonnet 5) and Haiku 4.5 take no custom temperature. */
export function omitsTemperature(model: string): boolean {
  const lower = model.toLowerCase();
  return /^claude-(fable|opus|sonnet|haiku)-5/.test(lower) || lower.startsWith('claude-haiku-4-5') || /-5-\d/.test(lower) && lower.startsWith('claude');
}

export async function handleAnthropic(
  request: AiRequest,
  apiKey: string
): Promise<AiResponse> {
  const startTime = Date.now();

  // Anthropic requires system prompt separate from messages
  const systemPrompt = request.system_prompt ||
    request.messages.find(m => m.role === 'system')?.content;
  const messages = request.messages.filter(m => m.role !== 'system');

  const headers = { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };
  // With caching on, the system prompt has to travel as a content block so it
  // can carry `cache_control`; a plain string takes no marker. The assistant
  // sends the same long system prompt on every call, so the cache read is the
  // difference between paying for it once and paying for it every question.
  const system = request.cache && systemPrompt
    ? [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }]
    : systemPrompt;
  const body: Record<string, unknown> = {
    model: request.model,
    messages: messages.map(m => ({ role: m.role, content: m.content })),
    system,
    max_tokens: request.max_tokens ?? request.max_output_tokens ?? 1024,
  };
  // The Claude 5 family rejects a custom temperature; older models accept one.
  if (!omitsTemperature(request.model)) body.temperature = request.temperature ?? 0.7;
  const sentTemperature = 'temperature' in body;
  let retriedWithoutTemperature = false;
  let { response, data } = await postJson('https://api.anthropic.com/v1/messages', headers, body);
  if (!response.ok && rejectsTemperature(response.status, data)) {
    delete body.temperature;
    retriedWithoutTemperature = true;
    ({ response, data } = await postJson('https://api.anthropic.com/v1/messages', headers, body));
  }

  if (!response.ok) {
    return {
      request_id: request.request_id,
      provider: 'anthropic',
      model: request.model,
      content: '',
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      latency_ms: Date.now() - startTime,
      finish_reason: 'error',
      error: {
        code: data.error?.type || 'api_error',
        message: `${scrubSecrets(data.error?.message || 'Anthropic API error')} (HTTP ${response.status}, model ${request.model}, temperature sent: ${sentTemperature ? 'yes' : 'no'}, retried without it: ${retriedWithoutTemperature ? 'yes' : 'no'})`,
        retryable: response.status === 429 || response.status >= 500,
      },
    };
  }

  return {
    request_id: request.request_id,
    provider: 'anthropic',
    model: data.model || request.model,
    content: data.content?.[0]?.text || '',
    usage: {
      // Anthropic reports cache reads and cache writes beside `input_tokens`,
      // not inside it. Both are passed through as the provider stated them.
      prompt_tokens: data.usage?.input_tokens || 0,
      completion_tokens: data.usage?.output_tokens || 0,
      total_tokens: (data.usage?.input_tokens || 0) + (data.usage?.output_tokens || 0),
      cached_input_tokens: data.usage?.cache_read_input_tokens || 0,
      cache_creation_input_tokens: data.usage?.cache_creation_input_tokens || 0,
    },
    latency_ms: Date.now() - startTime,
    finish_reason: data.stop_reason === 'max_tokens' ? 'max_tokens' : 'stop',
  };
}
