/**
 * assistantService — how many calls a lane makes, and what happens when one fails.
 *
 * The contract: the quick lane makes exactly one call; the deep lane plans,
 * answers, and repairs ONLY when the resolver found something wrong; usage sums
 * across every call; and any failure still returns an answer, built from the
 * deterministic path and labelled as such.
 */

import {
  buildFallbackAnswer,
  MODEL_FAILED_NOTICE,
  NO_KEY_NOTICE,
  NO_KEY_REASON,
  NO_PAGE_FINDINGS_HEADLINE,
  NO_PAGE_STEP_HEADLINE,
  OUT_OF_ROOM_REASON,
  humanizeKey,
  inferMetricFormat,
  modelForLane,
  pipeTableBlock,
  runAssistant,
  splitMarkdownTables,
  stripRepeatedHeading,
} from '../assistantService';
import type { AssistantAiConfig } from '../assistantService';
import type { AssistantScope, AssistantTurn } from '../../types/assistantTypes';
import type { PageFactPack } from '../../types/soWhatTypes';
import type { AskFactPack } from '../../types/askTypes';
import type { AiResponse } from '../../types/aiTypes';
import { sendAiRequest } from '../aiService';

jest.mock('../aiService', () => ({
  sendAiRequest: jest.fn(),
}));

const mockSend = sendAiRequest as jest.MockedFunction<typeof sendAiRequest>;

// ─────────────────────────────────────────────────────────────
// Fixtures
// ─────────────────────────────────────────────────────────────

const PAGE_DATA = {
  kpis: { median_ttf: { value: 52 }, prior_ttf: 45 },
  velocity: { hires: 12, hires_by_month: [{ month: '2026-01', hires: 3 }, { month: '2026-02', hires: 5 }] },
  on_track: {
    verdict: 'AT_RISK',
    kpis: [{ label: 'TTF', value: 52, target: 45, unit: 'days', status: 'red' }],
  },
  risk: { total_at_risk: 3 },
};

function pageScope(data: Record<string, unknown> = PAGE_DATA): AssistantScope {
  const pack: PageFactPack = {
    page_id: 'command-center',
    page_label: 'Command Center',
    generated_at: '2026-09-13T00:00:00.000Z',
    data,
    valid_key_paths: [],
    filter_context: {},
    data_quality: 'HIGH',
    sample_sizes: { requisitions: 40 },
  };
  return { kind: 'page', pack };
}

function workspaceScope(): AssistantScope {
  const pack = {
    meta: {
      generated_at: '2026-09-13T00:00:00.000Z',
      org_id: 'org-1',
      org_name: 'Acme',
      data_window: { start_date: '2025-09-13', end_date: '2026-09-13', days: 365 },
      sample_sizes: { total_reqs: 40, total_candidates: 900, total_hires: 22, total_offers: 30, total_events: 5000 },
      filter_context: {},
      capability_flags: {
        has_stage_timing: true,
        has_source_data: true,
        has_hm_data: true,
        has_forecast_data: false,
        has_quality_data: true,
        ai_enabled: true,
      },
      data_health_score: 80,
    },
    control_tower: {
      kpis: { median_ttf: { value: 61 } },
      risk_summary: { total_at_risk: 4, by_type: { zombie: 3, stalled: 1 } },
    },
    actions: { top_p0: [], top_p1: [], by_owner_type: { recruiter: 0, hiring_manager: 0, ta_ops: 0 } },
    risks: { top_risks: [], by_failure_mode: {} },
  } as unknown as AskFactPack;
  return { kind: 'workspace', pack };
}

function aiConfig(extra: Partial<AssistantAiConfig> = {}): AssistantAiConfig {
  return {
    provider: 'anthropic',
    model: 'claude-sonnet-5',
    apiKey: 'test-key',
    redactPii: true,
    temperature: 0.7,
    maxTokens: 4096,
    aiEnabled: true,
    ...extra,
  };
}

function aiReply(content: string, usage?: Partial<AiResponse['usage']> & Record<string, unknown>): AiResponse {
  return {
    request_id: 'req-1',
    provider: 'anthropic',
    model: 'claude-sonnet-5',
    content,
    usage: { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200, ...(usage ?? {}) } as AiResponse['usage'],
    latency_ms: 900,
    finish_reason: 'stop',
  };
}

const GOOD_OUTPUT = JSON.stringify({
  headline: 'Time to fill is 7 days above target.',
  blocks: [
    { type: 'metrics', title: 'Where we stand', items: [{ label: 'Median TTF', key_path: 'kpis.median_ttf.value', compare_key_path: 'kpis.prior_ttf', format: 'days' }] },
    { type: 'markdown', text: 'Time to fill is 52 days [1].' },
  ],
  citations: [{ ref: '[1]', key_path: 'kpis.median_ttf.value', label: 'Median TTF', value: 52 }],
  suggested_questions: ['Where is the wait?'],
});

const BROKEN_OUTPUT = JSON.stringify({
  headline: 'Hires are falling.',
  blocks: [
    { type: 'chart', kind: 'bar', title: 'Hires by month', rows_key_path: 'velocity.hires', x_field: 'month', series: [{ label: 'Hires', field: 'hires' }] },
    { type: 'markdown', text: 'Time to fill is 52 days [1].' },
  ],
  citations: [{ ref: '[1]', key_path: 'kpis.median_ttf.value', label: 'Median TTF', value: 52 }],
});

const REPAIRED_OUTPUT = JSON.stringify({
  headline: 'Hires are falling.',
  blocks: [
    { type: 'chart', kind: 'bar', title: 'Hires by month', rows_key_path: 'velocity.hires_by_month', x_field: 'month', series: [{ label: 'Hires', field: 'hires' }] },
    { type: 'markdown', text: 'Time to fill is 52 days [1].' },
  ],
  citations: [{ ref: '[1]', key_path: 'kpis.median_ttf.value', label: 'Median TTF', value: 52 }],
});

const PLAN_OUTPUT = JSON.stringify({
  sections: ['velocity'],
  sub_questions: ['Where is the wait?'],
  comparisons: ['Prior quarter'],
});

beforeEach(() => {
  // CRA sets resetMocks: true, so the implementation is set fresh each test.
  mockSend.mockResolvedValue(aiReply(GOOD_OUTPUT));
});

// ─────────────────────────────────────────────────────────────
// Lane and model
// ─────────────────────────────────────────────────────────────

describe('modelForLane', () => {
  it("uses the lane's own model when one is set, and says the setting chose it", () => {
    expect(modelForLane(aiConfig({ quickModel: 'claude-haiku-4-5-20251001' }), 'quick'))
      .toEqual({ model: 'claude-haiku-4-5-20251001', source: 'setting' });
    expect(modelForLane(aiConfig({ deepModel: 'claude-opus-5' }), 'deep'))
      .toEqual({ model: 'claude-opus-5', source: 'setting' });
  });

  it('suggests the cheap tier for quick and keeps the org\'s own model for deep when the lanes are unset', () => {
    // The org set one model. A two-line quick take must not run on the flagship
    // just because nobody filled in the quick picker...
    const quick = modelForLane(aiConfig(), 'quick');
    expect(quick.source).toBe('suggested');
    expect(quick.model).toContain('haiku');

    // ...but the research lane keeps the model they chose: it may be newer than
    // anything the built-in catalogue knows (gpt-6-astra was), and it is the
    // one they trust.
    expect(modelForLane(aiConfig(), 'deep')).toEqual({ model: 'claude-sonnet-5', source: 'default' });
    expect(modelForLane(aiConfig({ provider: 'openai', model: 'gpt-6-astra' }), 'deep'))
      .toEqual({ model: 'gpt-6-astra', source: 'default' });
  });

  it('suggests from the live model list when Settings has fetched one', () => {
    const { writeCachedModels } = require('../modelCatalog');
    writeCachedModels('openai', {
      models: [
        { id: 'gpt-6-astra', createdAt: '2026-09-01T00:00:00.000Z' },
        { id: 'gpt-6-astra-mini', createdAt: '2026-09-01T00:00:00.000Z' },
      ],
      fetchedAt: new Date().toISOString(),
    });
    try {
      expect(modelForLane(aiConfig({ provider: 'openai', model: 'gpt-6-astra' }), 'quick'))
        .toEqual({ model: 'gpt-6-astra-mini', source: 'suggested' });
    } finally {
      localStorage.clear();
    }
  });

  it('does not run research on a small model just because it is the only one set', () => {
    const deep = modelForLane(aiConfig({ model: 'claude-haiku-4-5-20251001' }), 'deep');
    expect(deep.source).toBe('suggested');
    expect(deep.model).toMatch(/fable|opus/);
  });

  it('never suggests a model from another provider', () => {
    const openai = modelForLane(aiConfig({ provider: 'openai', model: 'gpt-6-astra' }), 'quick');
    expect(openai.model).not.toMatch(/claude/);
    expect(openai.model).toMatch(/^(gpt|o\d)/);
  });

  it('keeps the single configured model when the provider catalogue names no tier', () => {
    // openai_compatible has no built-in catalogue: there is nothing to suggest,
    // so the user's own model stands.
    expect(modelForLane(aiConfig({ provider: 'openai_compatible', model: 'local-llama' }), 'quick'))
      .toEqual({ model: 'local-llama', source: 'default' });
    expect(modelForLane(aiConfig({ provider: 'openai_compatible', model: 'local-llama' }), 'deep'))
      .toEqual({ model: 'local-llama', source: 'default' });
  });

  it('reports the model and its source on the answer usage', async () => {
    const answer = await runAssistant({
      mode: 'quick-take',
      lane: 'quick',
      scope: pageScope(),
      history: [],
      aiConfig: aiConfig({ model: 'gpt-6-astra', provider: 'openai' }),
    });
    expect(answer.usage?.model_source).toBe('suggested');
    expect(answer.usage?.model).not.toBe('gpt-6-astra');

    const set = await runAssistant({
      mode: 'quick-take',
      lane: 'quick',
      scope: pageScope(),
      history: [],
      aiConfig: aiConfig({ quickModel: 'claude-haiku-4-5-20251001' }),
    });
    expect(set.usage).toMatchObject({ model: 'claude-haiku-4-5-20251001', model_source: 'setting' });
  });
});

// ─────────────────────────────────────────────────────────────
// Quick lane
// ─────────────────────────────────────────────────────────────

describe('runAssistant — quick lane', () => {
  it('makes exactly one call and returns resolved blocks', async () => {
    const answer = await runAssistant({ mode: 'quick-take', lane: 'quick', scope: pageScope(), history: [], aiConfig: aiConfig() });

    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(answer.used_fallback).toBe(false);
    expect(answer.headline).toBe('Time to fill is 7 days above target.');
    expect(answer.blocks.map(b => b.type)).toEqual(['metrics', 'markdown']);
    const metrics = answer.blocks[0] as { items: { value: unknown }[] };
    expect(metrics.items[0].value).toBe(52);
    expect(answer.citations).toHaveLength(1);
    expect(answer.dropped).toEqual([]);
    expect(answer.suggested_questions).toEqual(['Where is the wait?']);
  });

  it('asks for prompt caching and tags the request as the assistant', async () => {
    await runAssistant({ mode: 'quick-take', lane: 'quick', scope: pageScope(), history: [], aiConfig: aiConfig() });
    const options = mockSend.mock.calls[0][2] as { systemPrompt?: string; taskType?: string; cache?: boolean };
    expect(options.cache).toBe(true);
    expect(options.taskType).toBe('assistant');
    expect(options.systemPrompt).toContain('AVAILABLE KEY PATHS');
  });

  it('puts the mode in the user message, not the cacheable system prompt', async () => {
    await runAssistant({ mode: 'what-next', lane: 'quick', question: 'What now?', scope: pageScope(), history: [], aiConfig: aiConfig() });
    const [, messages, options] = mockSend.mock.calls[0] as [unknown, { role: string; content: string }[], { systemPrompt: string }];
    expect(messages[messages.length - 1].content).toContain('QUESTION: What now?');
    expect(options.systemPrompt).not.toContain('QUESTION: What now?');
  });

  it('carries at most four prior turns, trimmed', async () => {
    const history: AssistantTurn[] = Array.from({ length: 6 }, (_, i) => ({
      id: `t${i}`,
      mode: 'question',
      lane: 'quick',
      question: `question ${i}`,
      status: 'done',
      scope_id: 'command-center',
      asked_at: '2026-09-13T00:00:00.000Z',
      answer: {
        headline: `headline ${i}`,
        blocks: [],
        citations: [],
        suggested_questions: [],
        usage: null,
        used_fallback: false,
        dropped: [],
        generated_at: '2026-09-13T00:00:00.000Z',
      },
    }));

    await runAssistant({ mode: 'question', lane: 'quick', question: 'And now?', scope: pageScope(), history, aiConfig: aiConfig() });
    const messages = mockSend.mock.calls[0][1] as { content: string }[];
    // 4 prior turns × 2 messages + this turn's question.
    expect(messages).toHaveLength(9);
    expect(messages[0].content).toBe('question 2');
  });

  it('uses the quick model and prices the turn', async () => {
    const answer = await runAssistant({
      mode: 'quick-take',
      lane: 'quick',
      scope: pageScope(),
      history: [],
      aiConfig: aiConfig({ quickModel: 'claude-haiku-4-5-20251001', deepModel: 'claude-opus-5' }),
    });
    expect(answer.usage?.model).toBe('claude-haiku-4-5-20251001');
    expect(answer.usage?.calls).toBe(1);
    expect(answer.usage?.input_tokens).toBe(1000);
    expect(answer.usage?.output_tokens).toBe(200);
    expect(answer.usage?.estimated_cost_usd).toBeGreaterThan(0);
  });

  it('reads cached input tokens from either provider shape', async () => {
    mockSend.mockResolvedValue(aiReply(GOOD_OUTPUT, { cache_read_input_tokens: 800 }));
    const anthropic = await runAssistant({ mode: 'quick-take', lane: 'quick', scope: pageScope(), history: [], aiConfig: aiConfig() });
    expect(anthropic.usage?.cached_input_tokens).toBe(800);

    mockSend.mockResolvedValue(aiReply(GOOD_OUTPUT, { prompt_tokens_details: { cached_tokens: 640 } }));
    const openai = await runAssistant({ mode: 'quick-take', lane: 'quick', scope: pageScope(), history: [], aiConfig: aiConfig() });
    expect(openai.usage?.cached_input_tokens).toBe(640);

    mockSend.mockResolvedValue(aiReply(GOOD_OUTPUT));
    const neither = await runAssistant({ mode: 'quick-take', lane: 'quick', scope: pageScope(), history: [], aiConfig: aiConfig() });
    expect(neither.usage?.cached_input_tokens).toBe(0);
  });

  it('asks a reasoning model for low effort on the quick lane, never on a deep answer', async () => {
    await runAssistant({ mode: 'quick-take', lane: 'quick', scope: pageScope(), history: [], aiConfig: aiConfig() });
    const quick = mockSend.mock.calls[0][2] as { reasoningEffort?: string };
    expect(quick.reasoningEffort).toBe('low');
    // The budget has to hold the hidden reasoning as well as the JSON.
    expect((mockSend.mock.calls[0][0] as { maxTokens: number }).maxTokens).toBeGreaterThanOrEqual(4000);

    mockSend.mockReset();
    mockSend.mockResolvedValueOnce(aiReply(PLAN_OUTPUT)).mockResolvedValueOnce(aiReply(GOOD_OUTPUT));
    await runAssistant({ mode: 'deep-dive', lane: 'deep', scope: pageScope(), history: [], aiConfig: aiConfig() });
    // The first deep call only plans (its own test below); every call after it writes the answer.
    const answerCalls = mockSend.mock.calls.slice(1);
    expect(answerCalls.length).toBeGreaterThan(0);
    for (const call of answerCalls) {
      expect((call[2] as { reasoningEffort?: string }).reasoningEffort).toBeUndefined();
    }
  });

  it('says the model ran out of room when it returns nothing at the token limit, and never asks for a key it has', async () => {
    mockSend.mockResolvedValue({ ...aiReply(''), finish_reason: 'max_tokens', usage: { prompt_tokens: 2460, completion_tokens: 2000, total_tokens: 4460 } });
    const answer = await runAssistant({ mode: 'what-next', lane: 'quick', scope: pageScope(KPI_ONLY_DATA), history: [], aiConfig: aiConfig() });
    expect(answer.used_fallback).toBe(true);
    expect(answer.fallback_reason).toBe(OUT_OF_ROOM_REASON);
    expect(answer.usage?.input_tokens).toBe(2460);
    expect(answer.usage?.output_tokens).toBe(2000);
    const text = JSON.stringify(answer.blocks);
    expect(text).toContain(MODEL_FAILED_NOTICE);
    expect(text).not.toContain(NO_KEY_NOTICE);
  });

  it('never repairs on the quick lane, even when a block drops', async () => {
    mockSend.mockResolvedValue(aiReply(BROKEN_OUTPUT));
    const answer = await runAssistant({ mode: 'quick-take', lane: 'quick', scope: pageScope(), history: [], aiConfig: aiConfig() });
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(answer.used_fallback).toBe(false);
    expect(answer.dropped).toHaveLength(1);
    expect(answer.dropped[0].reason).toContain('which is not a list');
    expect(answer.blocks.map(b => b.type)).toEqual(['markdown']);
  });
});

// ─────────────────────────────────────────────────────────────
// Deep lane
// ─────────────────────────────────────────────────────────────

describe('runAssistant — deep lane', () => {
  it('plans, then answers, and stops at two calls when nothing broke', async () => {
    mockSend
      .mockResolvedValueOnce(aiReply(PLAN_OUTPUT))
      .mockResolvedValueOnce(aiReply(GOOD_OUTPUT));

    const answer = await runAssistant({
      mode: 'deep-dive',
      lane: 'deep',
      question: 'Why is time to fill up?',
      scope: pageScope(),
      history: [],
      aiConfig: aiConfig({ deepModel: 'claude-opus-5' }),
    });

    expect(mockSend).toHaveBeenCalledTimes(2);
    expect(answer.used_fallback).toBe(false);
    expect(answer.usage?.calls).toBe(2);
    expect(answer.usage?.model).toBe('claude-opus-5');
    // Usage sums across both calls.
    expect(answer.usage?.input_tokens).toBe(2000);
    expect(answer.usage?.output_tokens).toBe(400);
    expect(answer.usage?.latency_ms).toBe(1800);
  });

  it('gives the plan call room to think, at low effort, and leaves the answer call at full effort', async () => {
    mockSend
      .mockResolvedValueOnce(aiReply(PLAN_OUTPUT))
      .mockResolvedValueOnce(aiReply(GOOD_OUTPUT));

    await runAssistant({
      mode: 'deep-dive',
      lane: 'deep',
      question: 'Why is time to fill up?',
      scope: pageScope(),
      history: [],
      aiConfig: aiConfig(),
    });

    // Hidden thinking counts against the budget, so leave it room.
    expect((mockSend.mock.calls[0][0] as { maxTokens: number }).maxTokens).toBeGreaterThanOrEqual(4000);
    expect(mockSend.mock.calls[0][2]).toMatchObject({ reasoningEffort: 'low' });
    expect(mockSend.mock.calls[1][2]).not.toHaveProperty('reasoningEffort');
  });

  it('sends no data on the plan call, and the plan drives the sections on the answer call', async () => {
    mockSend
      .mockResolvedValueOnce(aiReply(PLAN_OUTPUT))
      .mockResolvedValueOnce(aiReply(GOOD_OUTPUT));

    await runAssistant({
      mode: 'deep-dive',
      lane: 'deep',
      question: 'Why is time to fill up?',
      scope: pageScope(),
      history: [],
      aiConfig: aiConfig(),
    });

    const planOptions = mockSend.mock.calls[0][2] as { systemPrompt: string };
    expect(planOptions.systemPrompt).toContain('AVAILABLE SECTIONS');
    expect(planOptions.systemPrompt).not.toContain('"median_ttf"');

    const answerOptions = mockSend.mock.calls[1][2] as { systemPrompt: string };
    expect(answerOptions.systemPrompt).toContain('hires_by_month');
    // `risk` was neither always-on nor in the plan, so it never left the browser.
    expect(answerOptions.systemPrompt).not.toContain('total_at_risk');
    // `kpis` and `on_track` are always-on: every answer is framed against them.
    expect(answerOptions.systemPrompt).toContain('prior_ttf');

    const answerMessages = mockSend.mock.calls[1][1] as { content: string }[];
    expect(answerMessages[answerMessages.length - 1].content).toContain('Where is the wait?');
    expect(answerMessages[answerMessages.length - 1].content).toContain('Prior quarter');
  });

  it('repairs on a third call when a block dropped, and keeps the repair', async () => {
    mockSend
      .mockResolvedValueOnce(aiReply(PLAN_OUTPUT))
      .mockResolvedValueOnce(aiReply(BROKEN_OUTPUT))
      .mockResolvedValueOnce(aiReply(REPAIRED_OUTPUT));

    const answer = await runAssistant({
      mode: 'deep-dive',
      lane: 'deep',
      question: 'How are hires trending?',
      scope: pageScope(),
      history: [],
      aiConfig: aiConfig(),
    });

    expect(mockSend).toHaveBeenCalledTimes(3);
    const repairMessages = mockSend.mock.calls[2][1] as { role: string; content: string }[];
    expect(repairMessages[repairMessages.length - 1].content).toContain('did not hold up');
    expect(repairMessages[repairMessages.length - 1].content).toContain('velocity.hires');

    expect(answer.dropped).toEqual([]);
    expect(answer.blocks.map(b => b.type)).toEqual(['chart', 'markdown']);
    expect(answer.usage?.calls).toBe(3);
  });

  it('keeps the original answer when the repair is no better', async () => {
    mockSend
      .mockResolvedValueOnce(aiReply(PLAN_OUTPUT))
      .mockResolvedValueOnce(aiReply(BROKEN_OUTPUT))
      .mockResolvedValueOnce(aiReply(BROKEN_OUTPUT));

    const answer = await runAssistant({
      mode: 'deep-dive',
      lane: 'deep',
      question: 'How are hires trending?',
      scope: pageScope(),
      history: [],
      aiConfig: aiConfig(),
    });

    expect(mockSend).toHaveBeenCalledTimes(3);
    expect(answer.dropped).toHaveLength(1);
    expect(answer.blocks.map(b => b.type)).toEqual(['markdown']);
  });

  it('still answers when the plan call fails', async () => {
    mockSend
      .mockResolvedValueOnce({ ...aiReply(''), error: { code: 'rate_limit', message: 'slow down', retryable: true } })
      .mockResolvedValueOnce(aiReply(GOOD_OUTPUT));

    const answer = await runAssistant({
      mode: 'deep-dive',
      lane: 'deep',
      question: 'Why is time to fill up?',
      scope: pageScope(),
      history: [],
      aiConfig: aiConfig(),
    });

    expect(mockSend).toHaveBeenCalledTimes(2);
    expect(answer.used_fallback).toBe(false);
    expect(answer.usage?.calls).toBe(2);
  });
});

// ─────────────────────────────────────────────────────────────
// Fallback
// ─────────────────────────────────────────────────────────────

describe('runAssistant — fallback', () => {
  it('answers deterministically with no key, and makes no call', async () => {
    const answer = await runAssistant({ mode: 'quick-take', lane: 'quick', scope: pageScope(), history: [], aiConfig: null });
    expect(mockSend).not.toHaveBeenCalled();
    expect(answer.used_fallback).toBe(true);
    expect(answer.fallback_reason).toContain('No AI key');
    expect(answer.blocks.length).toBeGreaterThan(0);
  });

  it('answers deterministically when AI is switched off', async () => {
    const answer = await runAssistant({
      mode: 'quick-take',
      lane: 'quick',
      scope: pageScope(),
      history: [],
      aiConfig: aiConfig({ aiEnabled: false }),
    });
    expect(mockSend).not.toHaveBeenCalled();
    expect(answer.used_fallback).toBe(true);
  });

  it('falls back on a provider error and says why, keeping the tokens it burned', async () => {
    mockSend.mockResolvedValue({
      ...aiReply(''),
      error: { code: 'invalid_api_key', message: 'Your key is not valid', retryable: false },
    });
    const answer = await runAssistant({ mode: 'quick-take', lane: 'quick', scope: pageScope(), history: [], aiConfig: aiConfig() });
    expect(answer.used_fallback).toBe(true);
    expect(answer.fallback_reason).toBe('Your key is not valid');
    expect(answer.usage?.calls).toBe(1);
  });

  it('falls back when the model throws', async () => {
    mockSend.mockRejectedValue(new Error('network down'));
    const answer = await runAssistant({ mode: 'quick-take', lane: 'quick', scope: pageScope(), history: [], aiConfig: aiConfig() });
    expect(answer.used_fallback).toBe(true);
    expect(answer.fallback_reason).toBe('network down');
  });

  it('falls back when the model does not return JSON', async () => {
    mockSend.mockResolvedValue(aiReply('Here is a lovely paragraph about your data.'));
    const answer = await runAssistant({ mode: 'quick-take', lane: 'quick', scope: pageScope(), history: [], aiConfig: aiConfig() });
    expect(answer.used_fallback).toBe(true);
    expect(answer.fallback_reason).toContain('did not return the expected JSON');
  });

  it('falls back when nothing the model pointed at resolves', async () => {
    mockSend.mockResolvedValue(
      aiReply(JSON.stringify({ headline: 'x', blocks: [{ type: 'metrics', title: 'Nope', items: [{ label: 'x', key_path: 'not.here' }] }], citations: [] }))
    );
    const answer = await runAssistant({ mode: 'quick-take', lane: 'quick', scope: pageScope(), history: [], aiConfig: aiConfig() });
    expect(answer.used_fallback).toBe(true);
    expect(answer.fallback_reason).toContain('did not hold up');
  });

  it('falls back on a timeout and names the step', async () => {
    mockSend.mockImplementation(() => new Promise(() => {}));
    const answer = await runAssistant({
      mode: 'quick-take',
      lane: 'quick',
      scope: pageScope(),
      history: [],
      aiConfig: aiConfig(),
      timeoutMs: 20,
    });
    expect(answer.used_fallback).toBe(true);
    expect(answer.fallback_reason).toContain('took longer than');
  });

  it('scrubs a provider message before it reaches the UI', async () => {
    mockSend.mockResolvedValue({
      ...aiReply(''),
      error: { code: 'bad', message: 'Rejected for user dana@example.com', retryable: false },
    });
    const answer = await runAssistant({ mode: 'quick-take', lane: 'quick', scope: pageScope(), history: [], aiConfig: aiConfig() });
    expect(answer.fallback_reason).not.toContain('dana@example.com');
    expect(answer.fallback_reason).toContain('[EMAIL_REDACTED]');
  });

  it('always returns an answer shape, whatever went wrong', async () => {
    mockSend.mockRejectedValue('a string, not an Error');
    const answer = await runAssistant({ mode: 'deep-dive', lane: 'deep', scope: pageScope(), history: [], aiConfig: aiConfig() });
    expect(typeof answer.headline).toBe('string');
    expect(Array.isArray(answer.blocks)).toBe(true);
    expect(Array.isArray(answer.citations)).toBe(true);
    expect(Array.isArray(answer.dropped)).toBe(true);
    expect(typeof answer.generated_at).toBe('string');
  });
});

describe('buildFallbackAnswer', () => {
  it('turns the page deterministic insights into callouts with resolved citations', () => {
    const answer = buildFallbackAnswer(pageScope(), undefined, 'no key');
    expect(answer.used_fallback).toBe(true);
    expect(answer.blocks.some(b => b.type === 'callout')).toBe(true);
    expect(answer.blocks.some(b => b.type === 'metrics')).toBe(true);
    // Every citation the deterministic path emitted resolved against the pack.
    expect(answer.citations.length).toBeGreaterThan(0);
    for (const c of answer.citations) expect(c.key_path).toBeTruthy();
  });

  it('numbers citations once across the whole answer, not once per insight', () => {
    const answer = buildFallbackAnswer(pageScope(), undefined, 'no key');
    const refs = answer.citations.map(c => c.ref);
    expect(new Set(refs).size).toBe(refs.length);
  });

  it('answers a workspace question from the Ask intent handlers', () => {
    const answer = buildFallbackAnswer(workspaceScope(), 'tell me about hiring in general', 'no key');
    expect(answer.used_fallback).toBe(true);
    expect(answer.blocks.some(b => b.type === 'markdown')).toBe(true);
    expect(answer.headline.length).toBeGreaterThan(0);
  });

  it('still answers when an intent handler throws on a thin pack', () => {
    // The Ask handlers assume a fully built pack. A partial one must produce an
    // answer that says so, never an exception the drawer cannot render.
    const answer = buildFallbackAnswer(workspaceScope(), "what's on fire?", 'no key');
    expect(answer.used_fallback).toBe(true);
    expect(typeof answer.headline).toBe('string');
    expect(Array.isArray(answer.blocks)).toBe(true);
  });

  it('still returns an answer when the pack has nothing in it', () => {
    const answer = buildFallbackAnswer(pageScope({}), undefined, 'no key');
    expect(answer.used_fallback).toBe(true);
    expect(typeof answer.headline).toBe('string');
  });

  it('does not repeat the headline as the first callout title', () => {
    // The headline IS the first insight. Saying it again as a callout title was
    // the same sentence twice, one above the other.
    const answer = buildFallbackAnswer(pageScope(), undefined, 'no key');
    const callouts = answer.blocks.filter(b => b.type === 'callout') as { title?: string }[];
    for (const c of callouts) expect(c.title).not.toBe(answer.headline);
  });
});

// ─────────────────────────────────────────────────────────────
// Guided fallbacks — a page with nothing but its KPI row
// ─────────────────────────────────────────────────────────────

const KPI_ONLY_DATA = {
  kpis: {
    hires: 106,
    weighted_hires: 120.3,
    offers: 182,
    accept_rate: 1,
    median_ttf: 52,
    hm_feedback_latency_hours: 31,
    // A seventh number, past the six-tile cap.
    interviews: 400,
    // Not a number: never a tile.
    as_of: '2026-09-13',
  },
};

describe('buildFallbackAnswer — the page KPI row', () => {
  it('answers with tiles instead of reading the numbers out as prose', () => {
    const answer = buildFallbackAnswer(pageScope(KPI_ONLY_DATA), undefined, 'no key');

    expect(answer.headline).toBe('Key numbers on this page');
    // No "add a key" callout: with no key the drawer says AI is off once.
    expect(answer.blocks.map(b => b.type)).toEqual(['metrics']);

    const metrics = answer.blocks[0] as { title?: string; items: { label: string; key_path: string; format?: string; value: unknown }[] };
    // No title: the headline already says what these are.
    expect(metrics.title).toBeUndefined();
    expect(metrics.items).toHaveLength(6);
    expect(metrics.items.map(i => i.label)).toEqual([
      'Hires', 'Weighted hires', 'Offers', 'Accept rate', 'Median TTF', 'HM feedback latency hours',
    ]);
    // Values come from the pack, not from the model or from this service.
    expect(metrics.items[0].value).toBe(106);
    expect(metrics.items.map(i => i.format)).toEqual(['number', 'number', 'number', 'percent', 'days', 'hours']);

    // Nothing repeats the headline, and nothing reads the numbers out again.
    expect(answer.blocks.some(b => b.type === 'markdown')).toBe(false);
  });

  it('says why when a model with a key failed: that is news on this answer', () => {
    const answer = buildFallbackAnswer(pageScope(KPI_ONLY_DATA), undefined, 'model failed', { hasKey: true });
    expect(answer.blocks.map(b => b.type)).toEqual(['metrics', 'callout']);
    expect((answer.blocks[1] as { text: string }).text).toBe(MODEL_FAILED_NOTICE);
  });

  it('keeps a page-specific insight rather than the generic KPI row', () => {
    const answer = buildFallbackAnswer(
      pageScope({ ...KPI_ONLY_DATA, hygiene: { zombie_reqs: 4 } }),
      undefined,
      'no key'
    );
    expect(answer.headline).toContain('zombie');
    expect(answer.blocks.some(b => b.type === 'callout')).toBe(true);
    expect(answer.headline).not.toBe('Key numbers on this page');
  });

  it('says so honestly when a guided question is asked in page scope', () => {
    // "What's on fire?" is an Ask intent, and the Ask intents read the workspace
    // pack. A page pack cannot answer it, so do not pretend to.
    const answer = buildFallbackAnswer(pageScope(KPI_ONLY_DATA), "what's on fire?", 'no key');

    expect(answer.headline).toBe('Key numbers on this page');
    expect(answer.blocks.map(b => b.type)).toEqual(['callout', 'metrics']);
    const callout = answer.blocks[0] as { text: string };
    expect(callout.text).toBe(
      'Guided mode answers the page you are on, not free-form questions. Open the full canvas for guided answers across the workspace, or add a provider key.'
    );
    // The page read is not repeated underneath the notice.
    expect(answer.blocks.filter(b => b.type === 'callout')).toHaveLength(1);
    expect(answer.blocks.some(b => b.type === 'actions')).toBe(false);
  });

  it('still reads the page for a question no guided intent claims', () => {
    const answer = buildFallbackAnswer(pageScope(KPI_ONLY_DATA), 'how are the engineering reqs looking', 'no key');
    const texts = answer.blocks.filter(b => b.type === 'callout').map(b => (b as { text: string }).text);
    expect(texts.some(t => t.includes('Guided mode'))).toBe(false);
    expect(answer.headline).toBe('Key numbers on this page');
  });

  it('still gives the notice when the page has no KPI row to show', () => {
    const answer = buildFallbackAnswer(pageScope({ velocity: { hires: 4 } }), 'what is urgent?', 'no key');
    expect(answer.blocks.map(b => b.type)).toEqual(['callout']);
  });

  it('leaves a page mode alone: no question, no notice about questions', () => {
    const answer = buildFallbackAnswer(pageScope(), undefined, 'no key');
    const texts = answer.blocks.filter(b => b.type === 'callout').map(b => (b as { text: string }).text);
    expect(texts.some(t => t.includes('Guided mode'))).toBe(false);
  });
});

describe('buildFallbackAnswer — AI off in the drawer', () => {
  const MODES = ['quick-take', 'what-next', 'deep-dive'] as const;

  it('never repeats "add a key" inside a page answer: the drawer says AI is off once', () => {
    for (const data of [PAGE_DATA, KPI_ONLY_DATA, {}, { velocity: { hires: 4 } }]) {
      for (const mode of MODES) {
        const answer = buildFallbackAnswer(pageScope(data), undefined, NO_KEY_REASON, { mode });
        // The reason is the turn's label ("Built-in"), not a line in the answer.
        const text = JSON.stringify({ headline: answer.headline, blocks: answer.blocks });
        expect(text).not.toContain(NO_KEY_NOTICE);
        expect(text).not.toMatch(/AI key|provider key/);
      }
    }
  });

  it('says plainly when the built-in read has no finding, instead of "Data loaded"', () => {
    // A Command Center pack whose sections are all blocked: nothing to read.
    const blocked = {
      attention: { p0_count: 0, p1_count: 0, stale_count: 0, items: [] },
      on_track: { kpis: [], verdict: null, verdict_reason: '' },
      risk: { total_at_risk: 0, by_failure_mode: {}, items: [] },
    };
    for (const mode of ['quick-take', 'deep-dive'] as const) {
      const answer = buildFallbackAnswer(pageScope(blocked), undefined, NO_KEY_REASON, { mode });
      expect(answer.headline).toBe(NO_PAGE_FINDINGS_HEADLINE);
      expect(answer.blocks.map(b => b.type)).toEqual(['callout']);
      expect((answer.blocks[0] as { text: string }).text).toContain('full canvas');
    }
    const next = buildFallbackAnswer(pageScope(blocked), undefined, NO_KEY_REASON, { mode: 'what-next' });
    expect(next.headline).toBe(NO_PAGE_STEP_HEADLINE);
  });

  it('what to do next does not repeat the page\'s numbers as if they were a step', () => {
    const quick = buildFallbackAnswer(pageScope(KPI_ONLY_DATA), undefined, NO_KEY_REASON, { mode: 'quick-take' });
    const next = buildFallbackAnswer(pageScope(KPI_ONLY_DATA), undefined, NO_KEY_REASON, { mode: 'what-next' });
    expect(quick.headline).toBe('Key numbers on this page');
    expect(next.headline).toBe(NO_PAGE_STEP_HEADLINE);
    expect(next.blocks.some(b => b.type === 'metrics')).toBe(false);
  });

  it('gives each take its own answer from the same findings', () => {
    const quick = buildFallbackAnswer(pageScope(), undefined, NO_KEY_REASON, { mode: 'quick-take' });
    const next = buildFallbackAnswer(pageScope(), undefined, NO_KEY_REASON, { mode: 'what-next' });
    const deep = buildFallbackAnswer(pageScope(), undefined, NO_KEY_REASON, { mode: 'deep-dive' });

    // Quick take: the top finding and its numbers, nothing else.
    expect(quick.headline).toBe('1 KPI below target');
    expect(quick.blocks.filter(b => b.type === 'callout')).toHaveLength(1);
    // Deep dive: every finding.
    expect(deep.blocks.filter(b => b.type === 'callout').length).toBeGreaterThan(1);
    expect(deep.citations.length).toBeGreaterThan(quick.citations.length);
    // What to do next: the findings that need someone, critical first.
    expect(next.headline).toBe('1 KPI below target');
    const titles = next.blocks.filter(b => b.type === 'callout').map(b => (b as { title?: string }).title);
    expect(titles).toEqual([undefined, '3 requisitions at risk', 'Overall status: AT_RISK']);
    expect(JSON.stringify(next)).not.toEqual(JSON.stringify(deep));
  });

  it('what to do next says so when every finding is good news', () => {
    const good = { on_track: { verdict: 'ON_TRACK', kpis: [] } };
    const answer = buildFallbackAnswer(pageScope(good), undefined, NO_KEY_REASON, { mode: 'what-next' });
    expect(answer.headline).toBe(NO_PAGE_STEP_HEADLINE);
    // And the quick take still reads the finding.
    const quick = buildFallbackAnswer(pageScope(good), undefined, NO_KEY_REASON, { mode: 'quick-take' });
    expect(quick.headline).toBe('Overall status: ON_TRACK');
  });

  it('keeps the page KPI tiles in a quick take on Overview only', () => {
    const overviewScope = (): AssistantScope => {
      const scope = pageScope();
      return { kind: 'page', pack: { ...(scope.pack as PageFactPack), page_id: 'diagnose-overview', page_label: 'Overview' } };
    };
    // The page's own tiles are the untitled metrics block; "The numbers behind
    // this" (the finding's evidence) is titled and stays on every page.
    const pageTiles = (blocks: { type: string; title?: string }[]) => blocks.filter(b => b.type === 'metrics' && !b.title);

    const other = buildFallbackAnswer(pageScope(), undefined, NO_KEY_REASON, { mode: 'quick-take' });
    expect(other.headline).toBe('1 KPI below target');
    expect(pageTiles(other.blocks as { type: string; title?: string }[])).toHaveLength(0);

    const overview = buildFallbackAnswer(overviewScope(), undefined, NO_KEY_REASON, { mode: 'quick-take' });
    expect(overview.headline).toBe('1 KPI below target');
    expect(pageTiles(overview.blocks as { type: string; title?: string }[])).toHaveLength(1);
  });

  it('runAssistant hands the take to the built-in answer when there is no key', async () => {
    const quick = await runAssistant({ mode: 'quick-take', lane: 'quick', scope: pageScope(), history: [], aiConfig: null });
    const deep = await runAssistant({ mode: 'deep-dive', lane: 'deep', scope: pageScope(), history: [], aiConfig: null });
    expect(quick.fallback_reason).toBe(NO_KEY_REASON);
    expect(quick.citations.length).toBeLessThan(deep.citations.length);
  });
});

describe('buildFallbackAnswer — the workspace markdown', () => {
  function fireScope(): AssistantScope {
    const base = workspaceScope().pack as unknown as Record<string, unknown>;
    const control = base.control_tower as Record<string, unknown>;
    return {
      kind: 'workspace',
      pack: {
        ...base,
        control_tower: {
          ...control,
          kpis: { ...(control.kpis as Record<string, unknown>), stalled_reqs: { value: 6 } },
        },
      } as unknown as AskFactPack,
    };
  }

  it('says it cannot answer an unmatched question without AI, and offers the AI settings', () => {
    const answer = buildFallbackAnswer(workspaceScope(), 'what is the weather in Paris', NO_KEY_REASON);
    expect(answer.headline).toBe('Questions I can answer without AI');
    const markdown = answer.blocks.find(b => b.type === 'markdown') as { text: string };
    expect(markdown.text.trim().startsWith("I can't answer that one without AI. Here are the questions I can answer from your data now.")).toBe(true);
    const links = answer.blocks.find(b => b.type === 'links') as { items: { label: string; tab: string }[] };
    expect(links.items.map(i => i.label)).toEqual(['Open Command Center', 'Add a key']);
    expect(links.items[1].tab).toBe('ai-settings');
  });

  it('keeps the plain guide when nothing was asked', () => {
    const answer = buildFallbackAnswer(workspaceScope(), undefined, NO_KEY_REASON);
    expect(answer.headline).toBe('Ask PlatoVue');
    const links = answer.blocks.find(b => b.type === 'links') as { items: { label: string }[] };
    expect(links.items.map(i => i.label)).toEqual(['Open Command Center']);
  });

  it('strips the intent heading that only repeats the headline', () => {
    const answer = buildFallbackAnswer(fireScope(), "what's on fire?", 'no key');
    expect(answer.headline).toBe("What's on fire");
    const markdown = answer.blocks.find(b => b.type === 'markdown') as { text: string };
    expect(markdown.text).not.toMatch(/^#{1,2}\s/);
    expect(markdown.text.toLowerCase()).not.toContain("## what's on fire");
    // The rest of the answer survives the strip.
    expect(markdown.text).toContain('At-Risk Requisitions');
  });

  it('keeps a heading that is not the headline', () => {
    expect(stripRepeatedHeading('## Where we stand\n\nBody.', "What's on fire")).toBe('## Where we stand\n\nBody.');
  });

  it('strips only a leading H1 or H2, matched case-insensitively', () => {
    expect(stripRepeatedHeading('# What We Know\n\nBody.', 'what we know')).toBe('Body.');
    expect(stripRepeatedHeading('\n\n## What We Know\nBody.', 'What We Know')).toBe('Body.');
    expect(stripRepeatedHeading('### What We Know\nBody.', 'What We Know')).toBe('### What We Know\nBody.');
    expect(stripRepeatedHeading('Body about What We Know.', 'What We Know')).toBe('Body about What We Know.');
  });
});

describe('buildFallbackAnswer — tables in the intents\' markdown', () => {
  function velocityScope(): AssistantScope {
    const base = workspaceScope().pack as unknown as Record<string, unknown>;
    return {
      kind: 'workspace',
      pack: {
        ...base,
        velocity: {
          avg_days_to_hire: 41,
          bottleneck_stage: 'OFFER',
          funnel: [
            { stage: 'APPLIED', candidate_count: 500, conversion_rate: 1, is_bottleneck: false },
            { stage: 'HM_SCREEN', candidate_count: 300, conversion_rate: 0.6, is_bottleneck: false },
            { stage: 'OFFER', candidate_count: 40, conversion_rate: 0.19, is_bottleneck: true },
            { stage: 'HIRED', candidate_count: 30, conversion_rate: null, is_bottleneck: false },
          ],
        },
      } as unknown as AskFactPack,
    };
  }

  it('turns the velocity funnel into a table block, with no pipe characters left in the prose', () => {
    const answer = buildFallbackAnswer(velocityScope(), 'How is my pipeline velocity?', 'no key');
    const table = answer.blocks.find(b => b.type === 'table') as Extract<typeof answer.blocks[number], { type: 'table' }>;
    expect(table).toBeTruthy();
    expect(table.title).toBe('Funnel');
    expect(table.columns.map(c => c.label)).toEqual(['Stage', 'Candidates', 'Conversion']);
    expect(table.rows).toHaveLength(4);
    // The intent's own cells: the count as a number, the rate as written, an unknown as null.
    expect(table.rows[1]).toEqual({ c0: 'HM_SCREEN', c1: 300, c2: '60%' });
    expect(table.rows[2].c0).toBe('OFFER');
    expect(table.rows[3].c2).toBeNull();
    for (const block of answer.blocks) {
      if (block.type === 'markdown') {
        expect(block.text).not.toMatch(/\|.*\|/);
        // The heading moved onto the table rather than being said twice.
        expect(block.text).not.toContain('### Funnel');
      }
    }
  });

  it('keeps the prose around a table in order: text, then the table, then the links', () => {
    const answer = buildFallbackAnswer(velocityScope(), 'How is my pipeline velocity?', 'no key');
    expect(answer.blocks.map(b => b.type)).toEqual(['markdown', 'table', 'links']);
  });
});

describe('splitMarkdownTables and pipeTableBlock', () => {
  it('leaves markdown without a table as one text segment', () => {
    expect(splitMarkdownTables('Line one.\n\n- a\n- b')).toEqual([{ kind: 'text', text: 'Line one.\n\n- a\n- b' }]);
  });

  it('names a table without a heading after its first column', () => {
    const segments = splitMarkdownTables('**12 hires** started in Q3\n\n| Month | Hires |\n|-------|-------|\n| Jul 2026 | 4 [1] |\n| Aug 2026 | 8 [2] |\n');
    expect(segments.map(s => s.kind)).toEqual(['text', 'table']);
    const table = pipeTableBlock(segments[1] as Extract<typeof segments[number], { kind: 'table' }>);
    expect(table.title).toBe('By month');
    // Markers come off the cells; the Sources list still carries them.
    expect(table.rows).toEqual([{ c0: 'Jul 2026', c1: 4 }, { c0: 'Aug 2026', c1: 8 }]);
    expect(table.columns[1]).toEqual({ field: 'c1', label: 'Hires', format: 'number' });
    expect(table.limit).toBe(2);
  });

  it('drops a Rank column that only counts, and keeps the rows in rank order', () => {
    const [segment] = splitMarkdownTables('| Rank | Recruiter | Score |\n|------|-----------|-------|\n| 1 | Recruiter 3 | 92 |\n| 2 | Recruiter 7 | - |');
    const table = pipeTableBlock(segment as Extract<typeof segment, { kind: 'table' }>);
    expect(table.columns.map(c => c.label)).toEqual(['Recruiter', 'Score']);
    expect(table.rows).toEqual([{ c0: 'Recruiter 3', c1: 92 }, { c0: 'Recruiter 7', c1: null }]);
  });

  it('gives a column of numbers with their unit that unit, and leaves the cells as written', () => {
    const [segment] = splitMarkdownTables('| Stage | Median Hours | Breach Rate | Note |\n|---|---|---|---|\n| Screen | 30h | 12% | 4d |\n| Onsite | 12h | 1% | 3% |');
    const table = pipeTableBlock(segment as Extract<typeof segment, { kind: 'table' }>);
    expect(table.columns.map(c => c.format)).toEqual(['text', 'hours', 'percent', 'text']);
    // Mixed units: still numbers, so right-aligned, but no one unit to claim.
    expect(table.columns[3]).toEqual({ field: 'c3', label: 'Note', format: 'text', align: 'right' });
    // "1%" stays the string "1%": read as a number it would be taken for a fraction.
    expect(table.rows[1]).toEqual({ c0: 'Onsite', c1: '12h', c2: '1%', c3: '3%' });
  });
});

describe('humanizeKey and inferMetricFormat', () => {
  it('turns a KPI key into words, keeping the acronyms', () => {
    expect(humanizeKey('median_ttf')).toBe('Median TTF');
    expect(humanizeKey('accept_rate')).toBe('Accept rate');
    expect(humanizeKey('avg_hm_latency_days')).toBe('Avg HM latency days');
    expect(humanizeKey('hires')).toBe('Hires');
    expect(humanizeKey('')).toBe('');
  });

  it('infers the unit from the key, never from the number', () => {
    expect(inferMetricFormat('accept_rate')).toBe('percent');
    expect(inferMetricFormat('offer_pct')).toBe('percent');
    expect(inferMetricFormat('top_10pct_share')).toBe('percent');
    expect(inferMetricFormat('median_ttf')).toBe('days');
    expect(inferMetricFormat('days_open')).toBe('days');
    expect(inferMetricFormat('hm_latency')).toBe('days');
    // hours wins over the day words: a latency in hours is not a latency in days.
    expect(inferMetricFormat('scorecard_latency_median_hours')).toBe('hours');
    expect(inferMetricFormat('hires')).toBe('number');
  });
});

describe('buildFallbackAnswer — the Overview critical alerts', () => {
  // The Overview pack carries the attention strip's critical alerts, each with
  // the page it is worked on.
  const ALERTS = [
    { category: 'bottleneck', message: 'Onsite taking 12 days (target 5)', data_point: '12d', recommendation: 'Book panels sooner', link_tab: 'bottlenecks', link_label: 'View bottlenecks' },
    { category: 'bottleneck', message: 'Offer taking 9 days (target 4)', data_point: '9d', recommendation: 'Speed approvals', link_tab: 'bottlenecks', link_label: 'View bottlenecks' },
    { category: 'rejection-rate', message: 'Screen pass rate 8% (target 20%)', data_point: '8%', recommendation: 'Check the bar' },
  ];
  const OVERVIEW_DATA = { ...KPI_ONLY_DATA, critical_alerts: ALERTS, critical_alert_count: ALERTS.length };

  function overviewScope(): AssistantScope {
    const scope = pageScope(OVERVIEW_DATA);
    return { kind: 'page', pack: { ...(scope.pack as PageFactPack), page_id: 'diagnose-overview', page_label: 'Overview' } };
  }

  it('gives a step for the critical alerts, with the page they are worked on', () => {
    const answer = buildFallbackAnswer(overviewScope(), undefined, NO_KEY_REASON, { mode: 'what-next' });
    expect(answer.headline).toBe('3 critical alerts from pipeline health');
    const actions = answer.blocks.find(b => b.type === 'actions') as { items: { title: string }[] } | undefined;
    expect(actions?.items[0].title).toBe('Clear the 3 critical pipeline alerts');
    const links = answer.blocks.find(b => b.type === 'links') as { items: { label: string; tab: string }[] } | undefined;
    // One link per page, never the same link twice; an alert with no page adds none.
    expect(links?.items).toEqual([{ label: 'View bottlenecks', tab: 'bottlenecks' }]);
  });

  it('keeps the KPI tiles on the quick take beside the finding', () => {
    const answer = buildFallbackAnswer(overviewScope(), undefined, NO_KEY_REASON, { mode: 'quick-take' });
    expect(answer.headline).toBe('3 critical alerts from pipeline health');
    expect(answer.blocks.some(b => b.type === 'actions' || b.type === 'links')).toBe(false);
    const tiles = answer.blocks
      .filter(b => b.type === 'metrics')
      .flatMap(b => (b as { items: { label: string }[] }).items.map(i => i.label));
    expect(tiles).toEqual(expect.arrayContaining(['Hires', 'Weighted hires', 'Offers', 'Accept rate', 'Median TTF']));
  });
});
