/**
 * soWhatValidation Tests
 * Verifies CopilotResponse JSON validation, citation checking, and fallback building.
 */

import {
  parseCopilotJSON,
  validateCopilotResponseSchema,
  validateCitations,
  validateCopilotResponse,
  buildDeterministicFallback,
  resolveKeyPath,
} from '../soWhatValidation';
import { CopilotResponse, PageFactPack } from '../../types/soWhatTypes';

// ─────────────────────────────────────────────────────────────
// Test Fixtures
// ─────────────────────────────────────────────────────────────

function makeValidResponse(overrides?: Partial<CopilotResponse>): CopilotResponse {
  return {
    summary: 'Hiring is on track with minor risks.',
    insights: [
      {
        headline: 'TTF is above target',
        detail: 'Median time to fill is 52 days [1], above the 45-day target.',
        severity: 'notable',
        evidence: [
          {
            ref: '[1]',
            key_path: 'on_track.kpis[0].value',
            label: 'Median TTF',
            value: 52,
          },
        ],
      },
    ],
    model_used: 'gpt-4o',
    generated_at: new Date().toISOString(),
    ...overrides,
  };
}

function makeFactPack(data: unknown): PageFactPack {
  return {
    page_id: 'test',
    page_label: 'Test Page',
    generated_at: new Date().toISOString(),
    data,
    valid_key_paths: [],
    filter_context: {},
    data_quality: 'HIGH',
    sample_sizes: {},
  };
}

// ─────────────────────────────────────────────────────────────
// JSON Parsing
// ─────────────────────────────────────────────────────────────

describe('parseCopilotJSON', () => {
  it('should parse raw JSON', () => {
    const response = makeValidResponse();
    const result = parseCopilotJSON(JSON.stringify(response));
    expect(result).not.toBeNull();
    expect(result?.summary).toBe(response.summary);
  });

  it('should parse JSON wrapped in markdown code blocks', () => {
    const response = makeValidResponse();
    const wrapped = '```json\n' + JSON.stringify(response) + '\n```';
    const result = parseCopilotJSON(wrapped);
    expect(result).not.toBeNull();
    expect(result?.summary).toBe(response.summary);
  });

  it('should return null for empty text', () => {
    expect(parseCopilotJSON('')).toBeNull();
    expect(parseCopilotJSON('  ')).toBeNull();
  });

  it('should return null for invalid JSON', () => {
    expect(parseCopilotJSON('not json at all')).toBeNull();
  });

  it('should return null for null/undefined', () => {
    expect(parseCopilotJSON(null as any)).toBeNull();
    expect(parseCopilotJSON(undefined as any)).toBeNull();
  });
});

// ─────────────────────────────────────────────────────────────
// Schema Validation
// ─────────────────────────────────────────────────────────────

describe('validateCopilotResponseSchema', () => {
  it('should accept a valid response', () => {
    const errors = validateCopilotResponseSchema(makeValidResponse());
    expect(errors).toHaveLength(0);
  });

  it('should reject missing summary', () => {
    const errors = validateCopilotResponseSchema(makeValidResponse({ summary: '' }));
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].field).toBe('summary');
  });

  it('should reject empty insights array', () => {
    const errors = validateCopilotResponseSchema(makeValidResponse({ insights: [] }));
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].field).toBe('insights');
  });

  it('should reject insight with invalid severity', () => {
    const response = makeValidResponse();
    (response.insights[0] as any).severity = 'bad_value';
    const errors = validateCopilotResponseSchema(response);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('should reject insight with missing headline', () => {
    const response = makeValidResponse();
    (response.insights[0] as any).headline = '';
    const errors = validateCopilotResponseSchema(response);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('should reject null response', () => {
    const errors = validateCopilotResponseSchema(null as any);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('should reject missing model_used', () => {
    const response = makeValidResponse();
    delete (response as any).model_used;
    const errors = validateCopilotResponseSchema(response);
    expect(errors.some(e => e.field === 'model_used')).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────
// Citation Validation
// ─────────────────────────────────────────────────────────────

describe('validateCitations', () => {
  it('should accept citations pointing to existing key paths', () => {
    const response = makeValidResponse();
    const factPack = makeFactPack({
      on_track: { kpis: [{ value: 52 }] },
    });
    const errors = validateCitations(response, factPack);
    expect(errors).toHaveLength(0);
  });

  it('should reject citations pointing to non-existent key paths', () => {
    const response = makeValidResponse();
    const factPack = makeFactPack({ other_data: true });
    const errors = validateCitations(response, factPack);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors[0].field).toContain('citation');
  });
});

// ─────────────────────────────────────────────────────────────
// resolveKeyPath
// ─────────────────────────────────────────────────────────────

describe('resolveKeyPath', () => {
  it('should resolve simple paths', () => {
    expect(resolveKeyPath({ a: 1 }, 'a')).toBe(1);
  });

  it('should resolve nested paths', () => {
    expect(resolveKeyPath({ a: { b: { c: 3 } } }, 'a.b.c')).toBe(3);
  });

  it('should resolve array bracket notation', () => {
    expect(resolveKeyPath({ items: [{ name: 'first' }] }, 'items[0].name')).toBe('first');
  });

  it('should return undefined for missing paths', () => {
    expect(resolveKeyPath({ a: 1 }, 'b')).toBeUndefined();
  });

  it('should return undefined for null base', () => {
    expect(resolveKeyPath(null, 'a')).toBeUndefined();
  });
});

// ─────────────────────────────────────────────────────────────
// Full Validation Pipeline
// ─────────────────────────────────────────────────────────────

describe('validateCopilotResponse', () => {
  it('should return success for valid response with valid citations', () => {
    const response = makeValidResponse();
    const factPack = makeFactPack({
      on_track: { kpis: [{ value: 52 }] },
    });
    const result = validateCopilotResponse(response, factPack);
    expect(result.success).toBe(true);
    expect(result.used_fallback).toBe(false);
    expect(result.response?.summary).toBe(response.summary);
  });

  it('should return fallback for null parsed response', () => {
    const factPack = makeFactPack({ on_track: { verdict: 'on_track' } });
    const result = validateCopilotResponse(null, factPack);
    expect(result.used_fallback).toBe(true);
    expect(result.response).toBeDefined();
    expect(result.debug_trace).toBe('parse_failure');
  });

  it('should return fallback for schema validation failure', () => {
    const factPack = makeFactPack({});
    const badResponse = { summary: '', insights: [] } as any;
    const result = validateCopilotResponse(badResponse, factPack);
    expect(result.used_fallback).toBe(true);
    expect(result.debug_trace).toContain('schema_errors');
  });

  it('should strip invalid citations but keep the response', () => {
    const response = makeValidResponse();
    // Fact pack doesn't have the cited path
    const factPack = makeFactPack({ other: true });
    const result = validateCopilotResponse(response, factPack);
    expect(result.success).toBe(true);
    // Bad citations were stripped
    expect(result.response?.insights[0].evidence).toHaveLength(0);
    expect(result.debug_trace).toContain('citation_errors_stripped');
  });
});

// ─────────────────────────────────────────────────────────────
// Deterministic Fallback
// ─────────────────────────────────────────────────────────────

describe('buildDeterministicFallback', () => {
  it('should return at least one insight', () => {
    const factPack = makeFactPack({});
    const result = buildDeterministicFallback(factPack);
    expect(result.insights.length).toBeGreaterThanOrEqual(1);
    expect(result.model_used).toBe('deterministic');
  });

  it('should extract on_track KPI data', () => {
    const factPack = makeFactPack({
      on_track: {
        verdict: 'at_risk',
        kpis: [
          { label: 'TTF', value: 60, target: 45, unit: 'days', status: 'red' },
        ],
      },
    });
    const result = buildDeterministicFallback(factPack);
    const criticalInsights = result.insights.filter(i => i.severity === 'critical');
    expect(criticalInsights.length).toBeGreaterThan(0);
    expect(criticalInsights[0].evidence.length).toBeGreaterThan(0);
  });

  it('should extract risk data', () => {
    const factPack = makeFactPack({
      risk: { total_at_risk: 5, items: [] },
    });
    const result = buildDeterministicFallback(factPack);
    const riskInsights = result.insights.filter(i =>
      i.headline.includes('at risk')
    );
    expect(riskInsights.length).toBeGreaterThan(0);
  });

  it('should extract attention items', () => {
    const factPack = makeFactPack({
      attention: {
        items: [
          { headline: 'Fix stalled reqs' },
          { headline: 'Review zombie reqs' },
        ],
      },
    });
    const result = buildDeterministicFallback(factPack);
    const attentionInsights = result.insights.filter(i =>
      i.headline.includes('need attention')
    );
    expect(attentionInsights.length).toBeGreaterThan(0);
  });

  it('should always set generated_at and model_used', () => {
    const factPack = makeFactPack({});
    const result = buildDeterministicFallback(factPack);
    expect(result.generated_at).toBeDefined();
    expect(result.model_used).toBe('deterministic');
  });

  it('should extract Diagnose diagnostics', () => {
    const factPack = makeFactPack({
      diagnostics: [
        { category: 'critical', title: 'Zombie Reqs Detected', metric: 'Zombies', value: 5 },
        { category: 'warning', title: 'Stalled Pipeline', metric: 'Stalled', value: 3 },
      ],
      health_score: 45,
    });
    const result = buildDeterministicFallback(factPack);
    expect(result.insights.some(i => i.headline.includes('critical'))).toBe(true);
    expect(result.insights.some(i => i.headline.includes('warning'))).toBe(true);
    expect(result.insights.some(i => i.headline.includes('Health score'))).toBe(true);
  });

  it('should extract Diagnose hygiene zombie data', () => {
    const factPack = makeFactPack({
      hygiene: { zombie_reqs: 4, stalled_reqs: 2, hygiene_score: 55 },
    });
    const result = buildDeterministicFallback(factPack);
    expect(result.insights.some(i => i.headline.includes('zombie'))).toBe(true);
  });
});
