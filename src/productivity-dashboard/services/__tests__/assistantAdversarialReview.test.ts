/**
 * Regression tests for the 2026-09-13 adversarial review of the assistant
 * (docs/assistant-adversarial-review-2026-09-13.md). Each test is the
 * reviewer's reproduction with the assertion inverted to the fixed behaviour.
 */
import { comparisonRelation, resolveAnswer } from '../assistantBlocks';
import { runAssistant } from '../assistantService';
import { sendAiRequest } from '../aiService';
import { formatMetricValue, formatUsage, metricDelta } from '../../components/v2/assistant/answerFormat';
import { priceForModel, priceSourceForModel } from '../assistantPricing';
import type { AssistantScope, AssistantUsage } from '../../types/assistantTypes';
import type { AiProviderConfig, AiResponse } from '../../types/aiTypes';
import type { PageFactPack } from '../../types/soWhatTypes';

jest.mock('../aiService', () => ({ sendAiRequest: jest.fn() }));
const mockSend = sendAiRequest as jest.MockedFunction<typeof sendAiRequest>;

const scope: AssistantScope = {
  kind: 'page',
  pack: {
    page_id: 'sourcers', page_label: 'Sourcers',
    data: { kpis: { hires: 12, yield_pct: 1, recruiter_hires: 2, prior_hires: 9, accept_rate: { value: 1, prior: 0.5 } } },
    valid_key_paths: [], filter_context: {}, data_quality: 'HIGH', sample_sizes: {}, generated_at: '2026-09-13T00:00:00Z',
  } as PageFactPack,
};
const config = { provider: 'openai', model: 'gpt-4o', quickModel: 'gpt-4o', apiKey: 'synthetic', redactPii: true } as AiProviderConfig;
const response = (content: unknown, usage: Record<string, number> = {}, provider: AiResponse['provider'] = 'openai'): AiResponse => ({
  request_id: 'review', provider, model: 'gpt-4o', content: JSON.stringify(content),
  usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100, ...usage }, latency_ms: 1, finish_reason: 'stop',
});

beforeEach(() => { mockSend.mockReset(); });

describe('1. a claim whose evidence failed does not survive as a fact', () => {
  const badCitation = [{ ref: '[1]', key_path: 'kpis.hires', label: 'Hires', value: 999 }];

  it('removes the sentence, not just the marker, and says the paragraph lost it', async () => {
    mockSend.mockResolvedValue(response({
      headline: 'Summary',
      blocks: [{ type: 'markdown', text: 'We made 999 hires [1]. Hiring is steady.' }],
      citations: badCitation,
    }));
    const answer = await runAssistant({ mode: 'question', lane: 'quick', question: 'How many hires?', scope, aiConfig: config, history: [] });
    expect(JSON.stringify(answer)).not.toContain('999');
    expect(answer.blocks).toEqual([{ type: 'markdown', text: 'Hiring is steady.' }]);
  });

  it('drops a paragraph, a callout and an action rationale that were only the false claim', async () => {
    mockSend.mockResolvedValue(response({
      headline: 'Summary',
      blocks: [
        { type: 'markdown', text: 'We made 999 hires [1].' },
        { type: 'callout', tone: 'warning', text: '999 hires is above plan.' },
        { type: 'actions', items: [{ title: 'Celebrate', owner: 'TA lead', when: 'Immediate (<7d)', why: 'Because 999 hires landed [1].' }] },
      ],
      citations: badCitation,
    }));
    const answer = await runAssistant({ mode: 'question', lane: 'quick', question: 'How many hires?', scope, aiConfig: config, history: [] });
    expect(JSON.stringify(answer)).not.toContain('999');
    expect(answer.used_fallback).toBe(true);
  });

  it('gives up the whole answer when the headline states the rejected number', async () => {
    mockSend.mockResolvedValue(response({
      headline: 'We made 999 hires this quarter.',
      blocks: [{ type: 'markdown', text: 'Hiring is steady.' }],
      citations: badCitation,
    }));
    const answer = await runAssistant({ mode: 'question', lane: 'quick', question: 'How many hires?', scope, aiConfig: config, history: [] });
    expect(answer.used_fallback).toBe(true);
    expect(answer.fallback_reason).toContain('headline');
    expect(JSON.stringify(answer)).not.toContain('999');
  });

  it('keeps the harmless half of a two-sentence headline and drops the false one', async () => {
    mockSend.mockResolvedValue(response({
      headline: 'We made 999 hires. Review the pipeline.',
      blocks: [{ type: 'markdown', text: 'Review the pipeline.' }],
      citations: badCitation,
    }));
    const answer = await runAssistant({ mode: 'question', lane: 'quick', question: 'How many hires?', scope, aiConfig: config, history: [] });
    expect(answer.used_fallback).toBe(false);
    expect(answer.headline).toBe('Review the pipeline.');
    expect(JSON.stringify(answer)).not.toContain('999');
  });

  it('treats a number cited against a path that does not exist as rejected too', () => {
    const out = resolveAnswer({
      headline: 'We made 999 hires. Onward.',
      blocks: [{ type: 'markdown', text: 'We made 999 hires [1]. Those 999 hires are above plan. Screens held.' }],
      citations: [{ ref: '[1]', key_path: 'missing.hires', value: 999 }],
    }, scope);
    expect(out.blocks).toEqual([{ type: 'markdown', text: 'Screens held.' }]);
    expect(out.headline).toBe('Onward.');
    expect(out.rejectedValues).toEqual(['999']);
  });

  it('on the deep lane, a failed repair still does not let the claim through', async () => {
    const bad = response({ headline: 'Summary', blocks: [{ type: 'markdown', text: 'We made 999 hires [1].' }], citations: badCitation });
    mockSend
      .mockResolvedValueOnce(response({ sections: ['kpis'], sub_questions: [], comparisons: [] }))
      .mockResolvedValueOnce(bad)
      .mockResolvedValueOnce(bad);
    const answer = await runAssistant({ mode: 'deep-dive', lane: 'deep', scope, aiConfig: config, history: [] });
    expect(JSON.stringify(answer)).not.toContain('999');
  });
});

describe('2. the redaction setting covers the typed question and the history', () => {
  const pii = 'Review candidate private.person@example.test, SSN 123-45-6789';
  const okReply = response({ headline: 'Summary', blocks: [{ type: 'markdown', text: 'Twelve hires.' }], citations: [] });

  it('never sends the identifiers on the quick lane', async () => {
    mockSend.mockResolvedValue(okReply);
    await runAssistant({ mode: 'question', lane: 'quick', question: pii, scope, aiConfig: config, history: [] });
    const sent = JSON.stringify(mockSend.mock.calls.map(c => [c[1], c[2]]));
    expect(sent).not.toContain('private.person@example.test');
    expect(sent).not.toContain('123-45-6789');
    expect(sent).toContain('[EMAIL_REDACTED]');
  });

  it('never sends them on the deep lane either — plan, answer or repair', async () => {
    mockSend.mockResolvedValue(okReply);
    await runAssistant({ mode: 'question', lane: 'deep', question: pii, scope, aiConfig: config, history: [] });
    const sent = JSON.stringify(mockSend.mock.calls.map(c => [c[1], c[2]]));
    expect(mockSend.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(sent).not.toContain('private.person@example.test');
    expect(sent).not.toContain('123-45-6789');
  });

  it('scrubs earlier turns before they go back as history', async () => {
    mockSend.mockResolvedValue(okReply);
    const history = [{
      id: 't1', mode: 'question' as const, lane: 'quick' as const, question: pii, status: 'done' as const, scope_id: 'sourcers', asked_at: '2026-09-13T00:00:00Z',
      answer: { headline: 'Reach private.person@example.test today', blocks: [], citations: [], suggested_questions: [], usage: null, used_fallback: false, dropped: [], generated_at: '2026-09-13T00:00:00Z' },
    }];
    await runAssistant({ mode: 'question', lane: 'quick', question: 'And the second one?', scope, aiConfig: config, history });
    const sent = JSON.stringify(mockSend.mock.calls[0][1]);
    expect(sent).not.toContain('private.person@example.test');
    expect(sent).not.toContain('123-45-6789');
  });

  it('never sends a scrubbed pack value back out through a repair diagnostic', async () => {
    const piiScope: AssistantScope = {
      kind: 'page',
      pack: { ...(scope.pack as PageFactPack), data: { kpis: { hires: 12 }, contact: 'synthetic.private@example.test' } } as PageFactPack,
    };
    const bad = { headline: 'Summary', blocks: [{ type: 'markdown', text: 'Review contact [1].' }], citations: [{ ref: '[1]', key_path: 'contact', value: 'wrong contact' }] };
    mockSend
      .mockResolvedValueOnce(response({ sections: ['contact'], sub_questions: [], comparisons: [] }))
      .mockResolvedValueOnce(response(bad))
      .mockResolvedValueOnce(response({ headline: 'Summary', blocks: [{ type: 'markdown', text: 'Review contacts.' }], citations: [] }));
    await runAssistant({ mode: 'question', lane: 'deep', question: 'Review contact information', scope: piiScope, aiConfig: config, history: [] });
    expect(mockSend).toHaveBeenCalledTimes(3);
    for (const call of mockSend.mock.calls) {
      expect(JSON.stringify([call[1], call[2]])).not.toContain('synthetic.private@example.test');
    }
    // The repair request carried the diagnostic, and the diagnostic names no text value.
    const repair = JSON.stringify(mockSend.mock.calls[2][1]);
    expect(repair).toContain('a different value');
  });

  it('leaves the text alone when redaction is switched off', async () => {
    mockSend.mockResolvedValue(okReply);
    await runAssistant({ mode: 'question', lane: 'quick', question: pii, scope, aiConfig: { ...config, redactPii: false }, history: [] });
    expect(JSON.stringify(mockSend.mock.calls[0][1])).toContain('private.person@example.test');
  });
});

describe('3. a rate is shown in the unit its field name declares', () => {
  it('one percentage point is 1%, one whole fraction is 100%', () => {
    const resolved = resolveAnswer({
      blocks: [{ type: 'metrics', items: [
        { label: 'Yield', key_path: 'kpis.yield_pct', format: 'percent' },
        { label: 'Accept', key_path: 'kpis.accept_rate.value', format: 'percent' },
      ] }],
    }, scope);
    const block = resolved.blocks[0];
    if (block.type !== 'metrics') throw new Error('Expected metrics');
    expect(formatMetricValue(block.items[0].value, 'percent', block.items[0].key_path)).toBe('1%');
    expect(formatMetricValue(block.items[1].value, 'percent', block.items[1].key_path)).toBe('100%');
  });

  it('keeps half a point as 0.5% and a null as unknown', () => {
    expect(formatMetricValue(0.5, 'percent', 'sourcers[0].yield_pct')).toBe('0.5%');
    expect(formatMetricValue(null, 'percent', 'kpis.yield_pct')).toBe('—');
  });

  it('computes a delta in the declared unit on each side', () => {
    expect(metricDelta(3, 1, 'percent', 'a.yield_pct', 'b.yield_pct')).toEqual({ direction: 'up', text: '+2%' });
    expect(metricDelta(1, 0.5, 'percent', 'kpis.accept_rate.value', 'kpis.accept_rate.prior')).toEqual({ direction: 'up', text: '+50%' });
  });
});

describe('6. only a comparison the paths vouch for gets a delta tile', () => {
  it('rejects total hires against one recruiter, whatever the model calls it', () => {
    const resolved = resolveAnswer({
      blocks: [{ type: 'metrics', items: [{ label: 'Total hires', key_path: 'kpis.hires', compare_key_path: 'kpis.recruiter_hires', compare_label: 'prior period' }] }],
    }, scope);
    const block = resolved.blocks[0];
    if (block.type !== 'metrics') throw new Error('Expected metrics');
    expect(block.items[0].compare_value).toBeUndefined();
    expect(block.items[0].compare_label).toBeUndefined();
  });

  it('keeps a genuine prior-period or target comparison and labels it from the path', () => {
    expect(comparisonRelation('kpis.hires', 'kpis.prior_hires')).toBe('prior period');
    expect(comparisonRelation('kpis.median_ttf.value', 'kpis.median_ttf.prior')).toBe('prior period');
    expect(comparisonRelation('pipeline_health.actual_ttf', 'pipeline_health.target_ttf')).toBe('target');
    expect(comparisonRelation('recruiters[0].hires', 'recruiters[0].prior_hires')).toBe('prior period');
    expect(comparisonRelation('recruiters[2].hires', 'prior_period.recruiters[2].hires')).toBe('prior period');
    expect(comparisonRelation('kpis.hires', 'prior_period.kpis.hires')).toBe('prior period');
    expect(comparisonRelation('kpis.accept_rate.value', 'benchmarks.org_median_accept_rate')).toBe('benchmark');
    expect(comparisonRelation('kpis.accept_rate.value', 'team.median_accept_rate')).toBe('team median');
  });

  it('rejects a different measure, a different population and a path against itself', () => {
    expect(comparisonRelation('kpis.hires', 'kpis.offers')).toBeNull();
    expect(comparisonRelation('kpis.hires', 'top_recruiters[0].hires')).toBeNull();
    // A baseline word is not authorisation: the populations still have to match, indices included.
    expect(comparisonRelation('kpis.hires', 'top_recruiters[0].prior_hires')).toBeNull();
    expect(comparisonRelation('recruiters[0].hires', 'prior.recruiters[1].hires')).toBeNull();
    // A different container is a different reading, even of the same measure.
    expect(comparisonRelation('kpis.median_ttf', 'pipeline_health.target_ttf')).toBeNull();
    expect(comparisonRelation('kpis.accept_rate.value', 'kpis.decline_rate.prior')).toBeNull();
    expect(comparisonRelation('kpis.hires', 'kpis.hires')).toBeNull();
    expect(comparisonRelation('sourced_funnel.yield_pct', 'inbound_funnel_same_reqs.yield_pct')).toBeNull();
  });
});

describe('7. usage and cost follow the proxy contract', () => {
  const ok = { headline: 'Summary', blocks: [{ type: 'markdown', text: 'Twelve hires.' }], citations: [] };

  it('reads the normalised cached-input count and bills it at the cached rate', async () => {
    mockSend.mockResolvedValue(response(ok, { cached_input_tokens: 900 }));
    const answer = await runAssistant({ mode: 'question', lane: 'quick', question: 'How many hires?', scope, aiConfig: config, history: [] });
    expect(answer.usage?.cached_input_tokens).toBe(900);
    expect(answer.usage?.input_tokens).toBe(1000);
    // 100 fresh × $2.5 + 900 cached × $1.25 + 100 out × $10, per million.
    expect(answer.usage?.estimated_cost_usd).toBeCloseTo((100 * 2.5 + 900 * 1.25 + 100 * 10) / 1_000_000, 8);
    expect(answer.usage?.price_source).toBe('exact');
  });

  it("adds Anthropic's cache reads and writes back into the input total", async () => {
    mockSend.mockResolvedValue({ ...response(ok, { cached_input_tokens: 800, cache_creation_input_tokens: 150 }, 'anthropic'), model: 'claude-sonnet-5' });
    const answer = await runAssistant({ mode: 'question', lane: 'quick', question: 'How many hires?', scope, aiConfig: { ...config, provider: 'anthropic', model: 'claude-sonnet-5', quickModel: 'claude-sonnet-5' }, history: [] });
    expect(answer.usage?.input_tokens).toBe(1000 + 800 + 150);
    expect(answer.usage?.cached_input_tokens).toBe(800);
  });

  it('has no price for a generation the table has never seen, and says so', () => {
    expect(priceForModel('gpt-99-unknown-review-only')).toBeNull();
    expect(priceSourceForModel('gpt-99-unknown-review-only')).toBeNull();
    const usage: AssistantUsage = { lane: 'quick', model: 'gpt-99-unknown-review-only', provider: 'openai', calls: 1, input_tokens: 1000, output_tokens: 100, cached_input_tokens: 0, estimated_cost_usd: null, price_source: null, latency_ms: 1200 };
    expect(formatUsage(usage)).toBe('gpt-99-unknown-review-only · 1,100 tokens · cost unknown · 1.2 s');
  });

  it('labels a price borrowed from the family as an assumption', () => {
    expect(priceSourceForModel('gpt-6-mini')).toBe('family');
    const usage: AssistantUsage = { lane: 'quick', model: 'gpt-6-mini', provider: 'openai', calls: 1, input_tokens: 1000, output_tokens: 100, cached_input_tokens: 0, estimated_cost_usd: 0.0002, price_source: 'family', latency_ms: 1200 };
    expect(formatUsage(usage)).toContain('(family rate)');
  });
});

describe('fillPlaceholderMarkers — the number is already in the sentence', () => {
  const { fillPlaceholderMarkers } = jest.requireActual('../assistantBlocks');
  const cites = [{ ref: '[2]', value: 61 }, { ref: '[4]', value: 4 }] as never;
  it('leaves a marker alone when its number sits earlier in the sentence', () => {
    expect(fillPlaceholderMarkers('Time to fill is 33 days against the 61-day target [2].', cites)).toBe('Time to fill is 33 days against the 61-day target [2].');
  });
  it('leaves a marker alone when its number is spelled out', () => {
    expect(fillPlaceholderMarkers('Four requisitions are stalled [4].', cites)).toBe('Four requisitions are stalled [4].');
  });
  it('still fills a bare placeholder', () => {
    expect(fillPlaceholderMarkers('Stalled requisitions: [4].', cites)).toBe('Stalled requisitions: 4 [4].');
  });
});
