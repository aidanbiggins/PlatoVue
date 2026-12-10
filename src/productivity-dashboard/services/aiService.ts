// AI Service - Client-side service for calling LLM providers via Edge Function
// Keys are passed per-request, stored in memory only, never persisted

import { AiProvider, AiProviderConfig, AiRequest, AiResponse, AiMessage, LiveModel, LiveModelList } from '../types/aiTypes';
import { supabase } from '../../lib/supabase';

// Supabase Edge Function URL - will be configured via environment
const getLlmProxyUrl = (): string => {
  // Check for Supabase URL in environment or use local development URL
  const supabaseUrl = process.env.REACT_APP_SUPABASE_URL || 'http://localhost:54321';
  return `${supabaseUrl}/functions/v1/llm-proxy`;
};

// Generate a unique request ID
const generateRequestId = (): string => {
  return `req_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
};

/**
 * Send a request to an AI provider via the LLM proxy Edge Function
 *
 * @param config - The AI provider configuration (includes API key in memory)
 * @param messages - The conversation messages
 * @param options - Additional options (system prompt, task type, etc.)
 * @returns The AI response
 */
export async function sendAiRequest(
  config: AiProviderConfig,
  messages: AiMessage[],
  options: {
    systemPrompt?: string;
    taskType?: string;
    requestId?: string;
    /**
     * Ask the provider to cache the system prompt across calls. The assistant
     * sends the same long prompt every question, so the lanes turn this on.
     */
    cache?: boolean;
    /**
     * Model for this call only, overriding `config.model`. The assistant lanes
     * use it to send quick work to the cheap model and research to the deep one.
     */
    model?: string;
    /** Reasoning effort for models that reason; the quick lane sends `low`. */
    reasoningEffort?: 'low' | 'medium' | 'high';
  } = {}
): Promise<AiResponse> {
  const requestId = options.requestId || generateRequestId();
  const model = options.model?.trim() || config.model;

  const request: AiRequest = {
    request_id: requestId,
    provider: config.provider,
    model,
    messages,
    system_prompt: options.systemPrompt,
    max_tokens: config.maxTokens,
    temperature: config.temperature,
    cache: options.cache,
    reasoning_effort: options.reasoningEffort,
    feature_context: options.taskType || 'general',
    redact_pii: config.redactPii,
  };

  // Supabase anon key is required to invoke Edge Functions
  const supabaseAnonKey = process.env.REACT_APP_SUPABASE_ANON_KEY || '';

  // The proxy requires a signed-in user; send the session token, not the anon key.
  const session = supabase ? (await supabase.auth.getSession()).data.session : null;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-user-api-key': config.apiKey, // Key passed in header, never logged
    'apikey': supabaseAnonKey, // Required for Supabase Edge Function auth
    'Authorization': `Bearer ${session?.access_token ?? supabaseAnonKey}`,
  };

  // Add base URL header for OpenAI-compatible providers
  if (config.provider === 'openai_compatible' && config.baseUrl) {
    headers['x-provider-base-url'] = config.baseUrl;
  }

  const startTime = Date.now();

  try {
    const llmProxyUrl = getLlmProxyUrl();
    console.log('[aiService] Sending request to:', llmProxyUrl, 'Provider:', config.provider, 'Model:', model);

    const response = await fetch(llmProxyUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(request),
    });

    // Handle non-JSON responses (e.g., Edge Function not deployed)
    const contentType = response.headers.get('content-type');
    if (!contentType?.includes('application/json')) {
      const textBody = await response.text();
      console.error('[aiService] Non-JSON response:', response.status, textBody.slice(0, 200));
      return {
        request_id: requestId,
        provider: config.provider,
        model,
        content: '',
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        latency_ms: Date.now() - startTime,
        finish_reason: 'error',
        error: {
          code: 'invalid_response',
          message: `Edge Function returned non-JSON (${response.status}): ${textBody.slice(0, 100)}`,
          retryable: false,
        },
      };
    }

    const data = await response.json();

    // Handle error responses
    if (!response.ok || data.error) {
      console.warn('[aiService] Error response:', response.status, data.error);
      return {
        request_id: requestId,
        provider: config.provider,
        model,
        content: '',
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        latency_ms: Date.now() - startTime,
        finish_reason: 'error',
        error: data.error || {
          code: 'request_failed',
          message: `Request failed with status ${response.status}`,
          retryable: response.status >= 500,
        },
      };
    }

    console.log('[aiService] Success, tokens used:', data.usage?.total_tokens);
    console.log('[aiService] Response content length:', data.content?.length, 'First 300 chars:', data.content?.slice(0, 300));

    // Validate that we have content
    if (!data.content) {
      console.warn('[aiService] Response has no content. Full response:', JSON.stringify(data).slice(0, 500));
    }

    return data as AiResponse;
  } catch (error) {
    console.error('[aiService] Network/fetch error:', error);
    // Network or parsing error
    return {
      request_id: requestId,
      provider: config.provider,
      model,
      content: '',
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      latency_ms: Date.now() - startTime,
      finish_reason: 'error',
      error: {
        code: 'network_error',
        message: error instanceof Error ? error.message : 'Network error',
        retryable: true,
      },
    };
  }
}

/**
 * Result of asking a provider which models a key can use.
 * `fetchedAt` is null exactly when the call failed.
 */
export interface ListModelsResult {
  models: LiveModel[];
  fetchedAt: string | null;
  error?: { code: string; message: string; retryable: boolean };
}

/**
 * Ask the provider which models this key can actually use, through the
 * llm-proxy `models` action.
 *
 * The key travels in the same `x-user-api-key` header the chat path uses and is
 * never logged here or by the proxy.
 */
export async function listModels(
  provider: AiProvider,
  credentials: { apiKey: string; baseUrl?: string },
): Promise<ListModelsResult> {
  const apiKey = credentials.apiKey?.trim() ?? '';
  if (!apiKey) {
    return {
      models: [],
      fetchedAt: null,
      error: { code: 'missing_key', message: 'Enter an API key first', retryable: false },
    };
  }

  const supabaseAnonKey = process.env.REACT_APP_SUPABASE_ANON_KEY || '';
  const session = supabase ? (await supabase.auth.getSession()).data.session : null;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'x-user-api-key': apiKey, // Never logged
    'apikey': supabaseAnonKey,
    'Authorization': `Bearer ${session?.access_token ?? supabaseAnonKey}`,
  };
  if (provider === 'openai_compatible' && credentials.baseUrl) {
    headers['x-provider-base-url'] = credentials.baseUrl;
  }

  try {
    const response = await fetch(getLlmProxyUrl(), {
      method: 'POST',
      headers,
      body: JSON.stringify({ action: 'models', provider }),
    });

    const contentType = response.headers.get('content-type');
    if (!contentType?.includes('application/json')) {
      const textBody = await response.text();
      return {
        models: [],
        fetchedAt: null,
        error: {
          code: 'invalid_response',
          message: `Edge Function returned non-JSON (${response.status}): ${textBody.slice(0, 100)}`,
          retryable: false,
        },
      };
    }

    const data = await response.json();
    if (!response.ok || data?.error) {
      return {
        models: [],
        fetchedAt: null,
        error: data?.error ?? {
          code: 'request_failed',
          message: `Request failed with status ${response.status}`,
          retryable: response.status >= 500,
        },
      };
    }

    const list = data as Partial<LiveModelList>;
    const models = Array.isArray(list.models)
      ? list.models.filter((model): model is LiveModel => typeof model?.id === 'string' && model.id.length > 0)
      : [];
    if (models.length === 0) {
      return {
        models: [],
        fetchedAt: null,
        error: { code: 'empty_list', message: 'The provider returned no chat models for this key', retryable: false },
      };
    }

    return { models, fetchedAt: typeof list.fetchedAt === 'string' ? list.fetchedAt : new Date().toISOString() };
  } catch (error) {
    return {
      models: [],
      fetchedAt: null,
      error: {
        code: 'network_error',
        message: error instanceof Error ? error.message : 'Network error',
        retryable: true,
      },
    };
  }
}

/**
 * Simple helper to send a single prompt and get a response
 *
 * @param config - The AI provider configuration
 * @param prompt - The user prompt
 * @param systemPrompt - Optional system prompt
 * @returns The AI response text
 */
export async function askAi(
  config: AiProviderConfig,
  prompt: string,
  systemPrompt?: string
): Promise<{ text: string; error?: string }> {
  const response = await sendAiRequest(
    config,
    [{ role: 'user', content: prompt }],
    { systemPrompt }
  );

  if (response.error) {
    return { text: '', error: response.error.message };
  }

  return { text: response.content };
}

/**
 * Test the AI configuration by sending a simple request
 *
 * @param config - The AI provider configuration to test
 * @returns Success status and optional error message
 */
export async function testAiConnection(
  config: AiProviderConfig
): Promise<{ success: boolean; error?: string; latency_ms?: number }> {
  const response = await sendAiRequest(
    config,
    [{ role: 'user', content: 'Hello, please respond with just "OK" to confirm the connection works.' }],
    { taskType: 'connection_test' }
  );

  if (response.error) {
    return { success: false, error: response.error.message };
  }

  return { success: true, latency_ms: response.latency_ms };
}

// Export types for convenience
export type { AiProvider, AiProviderConfig, AiRequest, AiResponse, AiMessage, LiveModel, LiveModelList };
