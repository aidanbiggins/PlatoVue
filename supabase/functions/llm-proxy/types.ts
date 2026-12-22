// Shared request/response shapes for the llm-proxy adapters.

export type AiProvider = 'openai' | 'anthropic' | 'gemini' | 'openai_compatible';

export interface AiMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
}

/**
 * `chat` is the default and the original behaviour; `models` asks the provider
 * which models the caller's key can use (see ./models.ts).
 */
export type ProxyAction = 'chat' | 'models';

export interface AiRequest {
  action?: ProxyAction;
  request_id: string;
  provider: AiProvider;
  model: string;
  messages: AiMessage[];
  system_prompt?: string;
  max_tokens?: number;
  temperature?: number;
  task_type?: string;
  input?: string;
  max_output_tokens?: number;
  /**
   * Ask the provider to cache the system prompt across calls. Only Anthropic
   * needs to be told (`cache_control: ephemeral` on the system block); OpenAI
   * caches prompts over ~1024 tokens on its own, and the other providers
   * publish no cache controls, so the flag is a no-op there.
   */
  cache?: boolean;
  /**
   * How hard a reasoning model should think before it writes. The quick lane
   * sends `low` so o-series and GPT-5 models spend their token budget on the
   * answer, not on hidden reasoning. OpenAI and Anthropic (4.7 and later) take
   * it; a model that rejects the parameter is asked again without it.
   */
  reasoning_effort?: 'low' | 'medium' | 'high';
}

export interface AiResponse {
  request_id: string;
  provider: AiProvider;
  model: string;
  content: string;
  usage: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    /**
     * Input tokens the provider served from its prompt cache, 0 where it
     * reports none. Anthropic counts these outside `prompt_tokens`; OpenAI
     * counts them inside it. The number is the provider's, never inferred.
     */
    cached_input_tokens?: number;
    /** Anthropic only: input tokens written into the cache by this call. */
    cache_creation_input_tokens?: number;
  };
  latency_ms: number;
  finish_reason: 'stop' | 'max_tokens' | 'error';
  error?: {
    code: string;
    message: string;
    retryable: boolean;
  };
}
