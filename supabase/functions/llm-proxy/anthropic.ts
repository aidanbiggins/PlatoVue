// Anthropic Messages adapter for the llm-proxy.
//
// Same temperature policy as the OpenAI adapter: newer models reject the
// field, so only the older families are sent it, and any model that rejects it
// is retried once without it.
//
// Newer models think before they write. The reply then opens with a `thinking`
// block (empty unless asked for), and the thinking counts against `max_tokens`.

import type { AiRequest, AiResponse } from './types.ts';
import { postJson, rejectsTemperature, scrubSecrets } from './openai.ts';

/** Claude 3 and Claude 4 up to 4.6: the families that still take a temperature. */
const TAKES_TEMPERATURE = /^claude-(instant|[23]\b|(opus|sonnet)-4(-[0-6])?(-\d{8})?$)/;

/** Every newer model rejects a custom temperature; Haiku 4.5 is not sent one either. */
export function omitsTemperature(model: string): boolean {
  return !TAKES_TEMPERATURE.test(model.toLowerCase());
}

/** Models that take `output_config.effort` and may think unasked (4.7 and later). */
export function mayThink(model: string): boolean {
  return omitsTemperature(model) && !model.toLowerCase().startsWith('claude-haiku-4-5');
}

/**
 * Room for thinking, on top of the answer size the caller asked for. Without it
 * a 500-token request can be spent before the first word. Only used tokens bill.
 */
const THINKING_ROOM = 8_000;

/** The answer: every text block, wherever it sits. Thinking blocks are skipped. */
function answerText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .filter((block) => block?.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('');
}

function rejectsEffort(status: number, data: { error?: { message?: string } } | null): boolean {
  return status === 400 && /effort|output_config/i.test(data?.error?.message ?? '');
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
    max_tokens: (request.max_tokens ?? request.max_output_tokens ?? 1024) + (mayThink(request.model) ? THINKING_ROOM : 0),
  };
  if (request.reasoning_effort && mayThink(request.model)) body.output_config = { effort: request.reasoning_effort };
  if (!omitsTemperature(request.model)) body.temperature = request.temperature ?? 0.7;
  const sentTemperature = 'temperature' in body;
  let retriedWithoutTemperature = false;
  let { response, data } = await postJson('https://api.anthropic.com/v1/messages', headers, body);
  if (!response.ok && rejectsTemperature(response.status, data)) {
    delete body.temperature;
    retriedWithoutTemperature = true;
    ({ response, data } = await postJson('https://api.anthropic.com/v1/messages', headers, body));
  }
  if (!response.ok && 'output_config' in body && rejectsEffort(response.status, data)) {
    delete body.output_config;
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

  // A refusal arrives as a 200. Any text before it is a fragment, not an answer.
  const refused = data.stop_reason === 'refusal';

  return {
    request_id: request.request_id,
    provider: 'anthropic',
    model: data.model || request.model,
    content: refused ? '' : answerText(data.content),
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
    finish_reason: refused ? 'error' : data.stop_reason === 'max_tokens' ? 'max_tokens' : 'stop',
    ...(refused ? { error: { code: 'refusal', message: 'The model declined to answer this request.', retryable: false } } : {}),
  };
}
