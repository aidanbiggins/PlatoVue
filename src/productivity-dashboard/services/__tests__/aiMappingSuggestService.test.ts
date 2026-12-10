import { CanonicalStage } from '../../types';
import {
  buildStageInventory,
  buildStageSuggestUserMessage,
  extractJsonObject,
  parseStageSuggestions,
  STAGE_SUGGEST_SYSTEM_PROMPT,
  suggestStageMappings,
} from '../aiMappingSuggestService';

jest.mock('../aiService', () => ({ sendAiRequest: jest.fn() }));
const { sendAiRequest } = jest.requireMock('../aiService') as { sendAiRequest: jest.Mock };

const cand = (stage: string) => ({ candidate_id: Math.random().toString(36), current_stage: stage } as any);
const ev = (from: string | null, to: string | null) => ({ event_id: Math.random().toString(36), from_stage: from, to_stage: to } as any);

describe('buildStageInventory', () => {
  it('counts candidates now and stage events per raw stage, keeping the current mapping', () => {
    const rows = buildStageInventory(
      [cand('Application Review'), cand('Application Review'), cand('Team Screen')],
      [ev('Application Review', 'Team Screen'), ev(null, 'Spring Review')],
      [{ atsStage: 'Application Review', canonicalStage: CanonicalStage.APPLIED }]
    );
    expect(rows.map(r => r.stage)).toEqual(['Application Review', 'Team Screen', 'Spring Review']);
    expect(rows[0]).toMatchObject({ candidatesNow: 2, eventsSeen: 1, current: CanonicalStage.APPLIED });
    expect(rows[2]).toMatchObject({ candidatesNow: 0, eventsSeen: 1, current: null });
  });
});

describe('prompt', () => {
  it('carries the taxonomy, the terminology rule and every stage with its counts', () => {
    expect(STAGE_SUGGEST_SYSTEM_PROMPT).toContain('HM_SCREEN');
    expect(STAGE_SUGGEST_SYSTEM_PROMPT).toContain('the company rejects');
    expect(STAGE_SUGGEST_SYSTEM_PROMPT).toContain('canonical null');
    const msg = buildStageSuggestUserMessage([
      { stage: 'Team Screen', candidatesNow: 4, eventsSeen: 9, current: null },
      { stage: 'Offer', candidatesNow: 1, eventsSeen: 2, current: CanonicalStage.OFFER },
    ]);
    expect(msg).toContain('"Team Screen" · 4 candidates now · 9 stage events · not mapped');
    expect(msg).toContain('currently mapped to OFFER');
  });
});

describe('parseStageSuggestions', () => {
  const known = ['Team Screen', 'HOLD', 'Decline - Backup Candidates', 'Ref Check'];

  it('reads fenced JSON, validates the canonical value and drops unknown stages', () => {
    const content = 'Here you go:\n```json\n' + JSON.stringify({
      suggestions: [
        { stage: 'Team Screen', canonical: 'ONSITE', confidence: 'high', reason: 'Interview loop step.' },
        { stage: 'HOLD', canonical: null, confidence: 'high', reason: 'Not a step.' },
        { stage: 'Decline - Backup Candidates', canonical: 'REJECTED', confidence: 'medium', reason: 'Company said no.' },
        { stage: 'Ref Check', canonical: 'REFERENCE', confidence: 'high', reason: 'x' },
        { stage: 'Not Asked', canonical: 'OFFER', confidence: 'high', reason: 'y' },
        { stage: 'Team Screen', canonical: 'SCREEN', confidence: 'low', reason: 'duplicate' },
      ],
    }) + '\n```';
    const out = parseStageSuggestions(content, known)!;
    expect(out.map(s => s.stage)).toEqual(['Team Screen', 'HOLD', 'Decline - Backup Candidates', 'Ref Check']);
    expect(out[0]).toMatchObject({ canonical: CanonicalStage.ONSITE, confidence: 'high' });
    expect(out[1]).toMatchObject({ canonical: null, confidence: 'low' });
    expect(out[2].canonical).toBe(CanonicalStage.REJECTED);
    expect(out[3]).toMatchObject({ canonical: null });
    expect(out[3].reason).toContain('not a PlatoVue stage');
  });

  it('accepts the legacy WITHDRAWN spelling and returns null for junk', () => {
    const out = parseStageSuggestions('{"suggestions":[{"stage":"HOLD","canonical":"withdrawn","confidence":"high","reason":"r"}]}', ['HOLD'])!;
    expect(out[0].canonical).toBe(CanonicalStage.WITHDREW);
    expect(parseStageSuggestions('no json here', ['HOLD'])).toBeNull();
    expect(extractJsonObject('{"a":1} trailing')).toEqual({ a: 1 });
  });
});

describe('suggestStageMappings', () => {
  beforeEach(() => sendAiRequest.mockReset());

  it('sends stage names only and reports stages the model skipped', async () => {
    sendAiRequest.mockResolvedValue({ content: '{"suggestions":[{"stage":"A","canonical":"SCREEN","confidence":"high","reason":"r"}]}' });
    const result = await suggestStageMappings({ provider: 'openai', model: 'x', apiKey: 'k' } as any, [
      { stage: 'A', candidatesNow: 1, eventsSeen: 1, current: null },
      { stage: 'B', candidatesNow: 1, eventsSeen: 1, current: null },
    ]);
    expect(result.suggestions).toHaveLength(1);
    expect(result.unanswered).toEqual(['B']);
    const [, messages, options] = sendAiRequest.mock.calls[0];
    expect(messages[0].content).toContain('"A"');
    expect(options.taskType).toBe('stage_mapping_suggest');
  });

  it('surfaces a provider error and an unparseable reply as errors, never as empty success', async () => {
    sendAiRequest.mockResolvedValue({ content: '', error: { code: 'x', message: 'Invalid API key', retryable: false } });
    const r1 = await suggestStageMappings({} as any, [{ stage: 'A', candidatesNow: 0, eventsSeen: 0, current: null }]);
    expect(r1.error).toBe('Invalid API key');
    sendAiRequest.mockResolvedValue({ content: 'Sure! Team Screen is onsite.' });
    const r2 = await suggestStageMappings({} as any, [{ stage: 'A', candidatesNow: 0, eventsSeen: 0, current: null }]);
    expect(r2.error).toMatch(/expected format/);
  });
});
