// LLM Proxy Edge Function
// Routes AI requests to various providers (OpenAI, Anthropic, Gemini, OpenAI-compatible)
// API keys are passed per-request and NEVER logged or stored

import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { buildCorsHeaders } from '../_shared/cors.ts';
import { listProviderModels } from './models.ts';

// ===== TYPES =====

import type { AiProvider, AiMessage, ProxyAction, AiRequest, AiResponse } from './types.ts';
import { handleOpenAI, rejectsTemperature, postJson, scrubSecrets } from './openai.ts';
import { handleAnthropic } from './anthropic.ts';
import { isDelegatedToken } from '../_shared/delegatedToken.ts';

// ===== SSRF ALLOWLIST =====

const ALLOWED_OPENAI_COMPATIBLE_HOSTS = [
  'api.together.xyz',
  'api.fireworks.ai',
  'api.groq.com',
  'api.perplexity.ai',
  'api.deepinfra.com',
  'api.anyscale.com',
  'api.mistral.ai',
  'api.cohere.ai',
  // Local model servers only in an explicit development deployment.
  ...(Deno.env.get('DENO_ENV') === 'development' ? ['localhost', '127.0.0.1'] : []),
];

const ALLOWED_HOST_PATTERNS = [
  /^[a-z0-9-]+\.openai\.azure\.com$/,  // Azure OpenAI
];

function isAllowedHost(baseUrl: string | null): boolean {
  if (!baseUrl) return false;

  try {
    const url = new URL(baseUrl);
    const host = url.hostname.toLowerCase();

    // Check exact matches
    if (ALLOWED_OPENAI_COMPATIBLE_HOSTS.includes(host)) {
      return true;
    }

    // Check patterns
    for (const pattern of ALLOWED_HOST_PATTERNS) {
      if (pattern.test(host)) {
        return true;
      }
    }

    return false;
  } catch {
    return false;
  }
}

// ===== PROVIDER ADAPTERS =====

async function handleGemini(
  request: AiRequest,
  apiKey: string
): Promise<AiResponse> {
  const startTime = Date.now();

  // Build contents array for Gemini
  const contents = request.messages
    .filter(m => m.role !== 'system')
    .map(m => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

  const systemInstruction = request.system_prompt ||
    request.messages.find(m => m.role === 'system')?.content;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${request.model}:generateContent?key=${apiKey}`;

  const requestBody: Record<string, unknown> = {
    contents,
    generationConfig: {
      maxOutputTokens: request.max_tokens ?? request.max_output_tokens ?? 1024,
      temperature: request.temperature ?? 0.7,
    },
  };

  if (systemInstruction) {
    requestBody.systemInstruction = { parts: [{ text: systemInstruction }] };
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(requestBody),
  });

  const data = await response.json();

  if (!response.ok || data.error) {
    return {
      request_id: request.request_id,
      provider: 'gemini',
      model: request.model,
      content: '',
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      latency_ms: Date.now() - startTime,
      finish_reason: 'error',
      error: {
        code: data.error?.code?.toString() || 'api_error',
        message: scrubSecrets(data.error?.message || 'Gemini API error'),
        retryable: response.status === 429 || response.status >= 500,
      },
    };
  }

  return {
    request_id: request.request_id,
    provider: 'gemini',
    model: request.model,
    content: data.candidates?.[0]?.content?.parts?.[0]?.text || '',
    usage: {
      prompt_tokens: data.usageMetadata?.promptTokenCount || 0,
      completion_tokens: data.usageMetadata?.candidatesTokenCount || 0,
      total_tokens: data.usageMetadata?.totalTokenCount || 0,
      // Gemini publishes no cache-hit count on this endpoint; 0 means "not
      // reported", never "we measured none".
      cached_input_tokens: 0,
    },
    latency_ms: Date.now() - startTime,
    finish_reason: data.candidates?.[0]?.finishReason === 'MAX_TOKENS' ? 'max_tokens' : 'stop',
  };
}

async function handleOpenAICompatible(
  request: AiRequest,
  apiKey: string,
  baseUrl: string
): Promise<AiResponse> {
  const startTime = Date.now();

  // Build messages array
  const messages = [...request.messages];
  if (request.system_prompt) {
    messages.unshift({ role: 'system', content: request.system_prompt });
  }

  // Normalize base URL
  const normalizedBaseUrl = baseUrl.replace(/\/$/, '');
  const endpoint = `${normalizedBaseUrl}/chat/completions`;

  const compatibleHeaders = { 'Authorization': `Bearer ${apiKey}` };
  const compatibleBody: Record<string, unknown> = {
    model: request.model,
    messages: messages.map(m => ({ role: m.role, content: m.content })),
    max_tokens: request.max_tokens ?? request.max_output_tokens ?? 1024,
    temperature: request.temperature ?? 0.7,
  };
  let { response, data } = await postJson(endpoint, compatibleHeaders, compatibleBody);
  if (!response.ok && rejectsTemperature(response.status, data)) {
    delete compatibleBody.temperature;
    ({ response, data } = await postJson(endpoint, compatibleHeaders, compatibleBody));
  }

  if (!response.ok) {
    return {
      request_id: request.request_id,
      provider: 'openai_compatible',
      model: request.model,
      content: '',
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
      latency_ms: Date.now() - startTime,
      finish_reason: 'error',
      error: {
        code: data.error?.code || 'api_error',
        message: scrubSecrets(data.error?.message || 'API error'),
        retryable: response.status === 429 || response.status >= 500,
      },
    };
  }

  return {
    request_id: request.request_id,
    provider: 'openai_compatible',
    model: data.model || request.model,
    content: data.choices?.[0]?.message?.content || '',
    usage: {
      prompt_tokens: data.usage?.prompt_tokens || 0,
      completion_tokens: data.usage?.completion_tokens || 0,
      total_tokens: data.usage?.total_tokens || 0,
      // Compatible hosts do not agree on a cache-hit field; 0 means "not
      // reported".
      cached_input_tokens: 0,
    },
    latency_ms: Date.now() - startTime,
    finish_reason: data.choices?.[0]?.finish_reason === 'length' ? 'max_tokens' : 'stop',
  };
}

// ===== REQUEST VALIDATION =====

function validateRequest(req: AiRequest): { code: string; message: string } | null {
  if (!req.request_id) return { code: 'missing_field', message: 'request_id is required' };
  if (!req.provider) return { code: 'missing_field', message: 'provider is required' };
  if (!req.model) return { code: 'missing_field', message: 'model is required' };
  if (!req.messages || req.messages.length === 0) {
    // Allow input field as alternative to messages
    if (!req.input) {
      return { code: 'missing_field', message: 'messages or input is required' };
    }
  }
  return null;
}

// ===== MAIN HANDLER =====

serve(async (req: Request) => {
  // Per-request CORS
  const cors = buildCorsHeaders(req, {
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-user-api-key, x-provider-base-url',
  });

  if (!cors.allowed) {
    return new Response(
      JSON.stringify({ error: 'Origin not allowed' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  }

  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: cors.headers });
  }

  try {
    // A signed-in PlatoVue user must be behind every call: the public anon
    // key alone would make this an open relay for anyone's provider key.
    const authHeader = req.headers.get('authorization') ?? '';
    const userJwt = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
    const adminForAuth = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: userRes, error: userErr } = userJwt ? await adminForAuth.auth.getUser(userJwt) : { data: { user: null }, error: null };
    if (userErr || !userRes?.user) {
      return new Response(
        JSON.stringify({ error: { code: 'unauthorized', message: 'Sign in to use AI features' } }),
        { status: 401, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }
    // A connected app (OAuth token) never calls a model through this relay.
    if (isDelegatedToken(userJwt)) {
      return new Response(
        JSON.stringify({ error: { code: 'forbidden', message: 'Connected apps cannot use AI features' } }),
        { status: 403, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    // Extract API key from header (NEVER log this)
    const apiKey = req.headers.get('x-user-api-key');
    const providerBaseUrl = req.headers.get('x-provider-base-url');

    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: { code: 'missing_key', message: 'x-user-api-key header is required' } }),
        { status: 401, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    // Parse request body
    const aiRequest: AiRequest = await req.json();

    // ----- models action -----------------------------------------------------
    // A model list needs a provider and a key, but no model and no messages, so
    // it is answered before the chat validation below and leaves that path
    // untouched.
    if (aiRequest.action === 'models') {
      if (!aiRequest.provider) {
        return new Response(
          JSON.stringify({ error: { code: 'missing_field', message: 'provider is required', retryable: false } }),
          { status: 400, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
        );
      }

      if (aiRequest.provider === 'openai_compatible') {
        if (!providerBaseUrl) {
          return new Response(
            JSON.stringify({ error: { code: 'missing_base_url', message: 'x-provider-base-url header is required for openai_compatible provider', retryable: false } }),
            { status: 400, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
          );
        }
        if (!isAllowedHost(providerBaseUrl)) {
          return new Response(
            JSON.stringify({ error: { code: 'forbidden_host', message: 'Base URL host not in allowlist', retryable: false } }),
            { status: 403, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
          );
        }
      }

      const result = await listProviderModels(aiRequest.provider, apiKey, providerBaseUrl);
      if ('error' in result) {
        return new Response(
          JSON.stringify({ error: result.error }),
          { status: 502, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify(result),
        { status: 200, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    // Convert input field to messages if provided
    if (aiRequest.input && (!aiRequest.messages || aiRequest.messages.length === 0)) {
      aiRequest.messages = [{ role: 'user', content: aiRequest.input }];
    }

    // Validate request
    const validationError = validateRequest(aiRequest);
    if (validationError) {
      return new Response(
        JSON.stringify({ error: validationError }),
        { status: 400, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
      );
    }

    // Route to appropriate provider adapter
    let response: AiResponse;

    switch (aiRequest.provider) {
      case 'openai':
        response = await handleOpenAI(aiRequest, apiKey);
        break;

      case 'anthropic':
        response = await handleAnthropic(aiRequest, apiKey);
        break;

      case 'gemini':
        response = await handleGemini(aiRequest, apiKey);
        break;

      case 'openai_compatible':
        // SSRF check
        if (!providerBaseUrl) {
          return new Response(
            JSON.stringify({
              error: {
                code: 'missing_base_url',
                message: 'x-provider-base-url header is required for openai_compatible provider',
              }
            }),
            { status: 400, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
          );
        }

        if (!isAllowedHost(providerBaseUrl)) {
          return new Response(
            JSON.stringify({
              error: {
                code: 'forbidden_host',
                message: 'Base URL host not in allowlist',
                retryable: false
              }
            }),
            { status: 403, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
          );
        }

        response = await handleOpenAICompatible(aiRequest, apiKey, providerBaseUrl);
        break;

      default:
        return new Response(
          JSON.stringify({ error: { code: 'unknown_provider', message: `Unknown provider: ${aiRequest.provider}` } }),
          { status: 400, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
        );
    }

    // Return response (key is NOT included)
    return new Response(
      JSON.stringify(response),
      { status: response.error ? 502 : 200, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    // Log error message only, never the key
    console.error('LLM Proxy Error:', (error as Error).message);

    return new Response(
      JSON.stringify({
        error: {
          code: 'internal_error',
          message: 'An error occurred processing your request',
          retryable: true
        }
      }),
      { status: 500, headers: { ...cors.headers, 'Content-Type': 'application/json' } }
    );
  }
});
