/**
 * assistantPricing — what the answer footer is allowed to claim.
 *
 * The rule the table exists to keep: a model with no price shows no price.
 * An estimate the user cannot check is worse than a token count with no dollars.
 */

import { MODEL_PRICES, estimateCost, formatCost, priceForModel } from '../assistantPricing';
import { PROVIDER_MODELS } from '../../types/aiTypes';

describe('MODEL_PRICES', () => {
  it('covers every model id the picker offers for OpenAI, Anthropic and Gemini', () => {
    const missing: string[] = [];
    for (const provider of ['openai', 'anthropic', 'gemini'] as const) {
      for (const model of PROVIDER_MODELS[provider]) {
        if (!MODEL_PRICES[model.id]) missing.push(`${provider}/${model.id}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('quotes every price as input and output per million tokens', () => {
    for (const [id, price] of Object.entries(MODEL_PRICES)) {
      expect(typeof price.input).toBe('number');
      expect(typeof price.output).toBe('number');
      expect(price.input).toBeGreaterThan(0);
      expect(price.output).toBeGreaterThanOrEqual(price.input);
      if (price.cached_input !== undefined) {
        expect(price.cached_input).toBeLessThanOrEqual(price.input);
      }
      expect(id).not.toBe('');
    }
  });
});

describe('priceForModel', () => {
  it('finds an exact id', () => {
    expect(priceForModel('gpt-4o-mini')).toEqual({ input: 0.15, output: 0.6, cached_input: 0.075 });
  });

  it('falls back by family for an id the table does not carry', () => {
    expect(priceForModel('claude-haiku-6-20270101')).toEqual({ input: 0.1, output: 0.5, cached_input: 0.01 });
    expect(priceForModel('claude-opus-6')).toEqual({ input: 4, output: 20, cached_input: 0.2 });
    expect(priceForModel('claude-fable-6')).toEqual({ input: 8, output: 40, cached_input: 0.2 });
    expect(priceForModel('claude-sonnet-6')).toEqual({ input: 2, output: 10, cached_input: 0.1 });
  });

  it('reads a mini or nano as the cheap tier, not its flagship', () => {
    const mini = priceForModel('gpt-6-mini');
    const nano = priceForModel('gpt-6-nano');
    // A bare generation the table has never seen is priced by nothing; the
    // flagship to compare against is the newest one the table knows.
    expect(priceForModel('gpt-6')).toBeNull();
    const flagship = priceForModel('gpt-5.2');
    expect(mini!.input).toBeLessThan(flagship!.input);
    expect(nano!.input).toBeLessThan(mini!.input);
  });

  it('prices a Gemini flash below a Gemini pro', () => {
    expect(priceForModel('gemini-3.0-flash')!.input).toBeLessThan(priceForModel('gemini-3.0-pro')!.input);
  });

  it('returns null for a model it has never heard of', () => {
    expect(priceForModel('llama-9-ultra')).toBeNull();
    expect(priceForModel('')).toBeNull();
    expect(priceForModel(null)).toBeNull();
    expect(priceForModel(undefined)).toBeNull();
  });
});

describe('estimateCost', () => {
  it('bills input and output at the model rate', () => {
    // 1,000,000 in + 1,000,000 out on gpt-4o-mini = 0.15 + 0.60
    expect(estimateCost('gpt-4o-mini', { input_tokens: 1_000_000, output_tokens: 1_000_000 })).toBeCloseTo(0.75, 6);
  });

  it('bills cached input at the cached rate', () => {
    // 1M input of which 1M cached, on claude-sonnet-5: 1M × 0.2 / 1M = 0.2
    const cached = estimateCost('claude-sonnet-5', { input_tokens: 1_000_000, output_tokens: 0, cached_input_tokens: 1_000_000 });
    const fresh = estimateCost('claude-sonnet-5', { input_tokens: 1_000_000, output_tokens: 0 });
    expect(cached).toBeCloseTo(0.2, 6);
    expect(fresh).toBeCloseTo(2, 6);
    expect(cached!).toBeLessThan(fresh!);
  });

  it('never bills more cached tokens than there were input tokens', () => {
    const a = estimateCost('claude-sonnet-5', { input_tokens: 100, output_tokens: 0, cached_input_tokens: 9_999_999 });
    const b = estimateCost('claude-sonnet-5', { input_tokens: 100, output_tokens: 0, cached_input_tokens: 100 });
    expect(a).toBeCloseTo(b!, 12);
  });

  it('returns null when the model has no price', () => {
    expect(estimateCost('llama-9-ultra', { input_tokens: 100, output_tokens: 100 })).toBeNull();
    expect(estimateCost('gpt-4o', null)).toBeNull();
  });

  it('treats a missing or nonsense token count as zero', () => {
    expect(estimateCost('gpt-4o', { input_tokens: NaN, output_tokens: -5 })).toBe(0);
    expect(estimateCost('gpt-4o', { input_tokens: undefined as unknown as number, output_tokens: 0 })).toBe(0);
  });
});

describe('formatCost', () => {
  it('shows a small cost as approximate to three places', () => {
    expect(formatCost(0.004)).toBe('≈$0.004');
    expect(formatCost(0.4237)).toBe('≈$0.424');
  });

  it('does not pretend to precision below a tenth of a cent', () => {
    expect(formatCost(0.00004)).toBe('<$0.001');
  });

  it('shows zero as zero and an unpriced model as unknown', () => {
    expect(formatCost(0)).toBe('$0.000');
    expect(formatCost(null)).toBe('cost unknown');
    expect(formatCost(undefined)).toBe('cost unknown');
    expect(formatCost(NaN)).toBe('cost unknown');
  });

  it('drops to two places once the cost is a real dollar figure', () => {
    expect(formatCost(1.238)).toBe('≈$1.24');
    expect(formatCost(250.4)).toBe('≈$250');
  });
});
