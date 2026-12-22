// Model catalog tests — the merge of a provider's live list with the app's
// friendly names, the per-family "Latest" flag, and the 24h cache.

import {
  MODEL_CACHE_TTL_MS,
  clearCachedModels,
  inferModelFamily,
  isCacheFresh,
  isModelMissingFromLive,
  mergeLiveModels,
  readCachedModels,
  staticModels,
  suggestLaneDefaults,
  writeCachedModels,
} from '../modelCatalog';
import { LiveModelList, PROVIDER_MODELS } from '../../types/aiTypes';

const NOW = Date.parse('2026-09-12T12:00:00.000Z');

function live(ids: Array<[string, string | null]>, fetchedAt = '2026-09-12T11:00:00.000Z'): LiveModelList {
  return { models: ids.map(([id, createdAt]) => ({ id, createdAt })), fetchedAt };
}

beforeEach(() => {
  localStorage.clear();
});

describe('inferModelFamily', () => {
  it('groups OpenAI siblings under one family', () => {
    expect(inferModelFamily('gpt-5.2')).toBe('gpt-5');
    expect(inferModelFamily('gpt-5.1-mini')).toBe('gpt-5');
    expect(inferModelFamily('gpt-4o-mini')).toBe('gpt-4o');
    expect(inferModelFamily('chatgpt-4o-latest')).toBe('gpt-4o');
    expect(inferModelFamily('gpt-4-turbo')).toBe('gpt-4');
    expect(inferModelFamily('gpt-3.5-turbo-16k')).toBe('gpt-3.5');
    expect(inferModelFamily('o3-mini')).toBe('o3');
  });

  it('strips a dated Anthropic snapshot so snapshots of one model group', () => {
    expect(inferModelFamily('claude-opus-5')).toBe('claude-opus-5');
    expect(inferModelFamily('claude-haiku-4-5-20251001')).toBe('claude-haiku-4-5');
    expect(inferModelFamily('claude-3-5-sonnet-20241022')).toBe('claude-3-5-sonnet');
  });

  it('groups Gemini by version and variant', () => {
    expect(inferModelFamily('gemini-2.0-flash-thinking')).toBe('gemini-2.0-flash');
    expect(inferModelFamily('gemini-1.5-flash-8b')).toBe('gemini-1.5-flash');
  });
});

describe('static fallback', () => {
  it('ships the Claude 5 family as the current Anthropic models', () => {
    const ids = PROVIDER_MODELS.anthropic.map(m => m.id);
    expect(ids.slice(0, 4)).toEqual([
      'claude-opus-5-6',
      'claude-sonnet-5-6',
      'claude-fable-5-2',
      'claude-haiku-5-5',
    ]);
    // Older callable models stay selectable, labelled as previous; retired ones do not.
    expect(PROVIDER_MODELS.anthropic.find(m => m.id === 'claude-opus-5')?.category).toBe('Previous');
    expect(ids.some(id => /^claude-(3|(opus|sonnet)-4-2025)/.test(id))).toBe(false);
  });

  it('marks the first model of each family as latest', () => {
    const rows = staticModels('anthropic');
    expect(rows.find(r => r.id === 'claude-opus-5')?.latest).toBe(true);
    expect(rows.find(r => r.id === 'claude-sonnet-5')?.latest).toBe(true);
    // A second snapshot of the same family is not the latest one.
    const openai = staticModels('openai');
    expect(openai.find(r => r.id === 'gpt-5.2')?.latest).toBe(true);
    expect(openai.find(r => r.id === 'gpt-5.1')?.latest).toBe(false);
    expect(openai.find(r => r.id === 'gpt-5')?.latest).toBe(false);
  });

  it('falls back to the static catalog when there is no live list', () => {
    expect(mergeLiveModels('openai', null).map(m => m.id))
      .toEqual(PROVIDER_MODELS.openai.map(m => m.id));
    expect(mergeLiveModels('openai', null).every(m => m.live === false)).toBe(true);
  });
});

describe('mergeLiveModels', () => {
  it('keeps the friendly name for an id we know', () => {
    const merged = mergeLiveModels('openai', live([['gpt-5.2', '2026-01-01T00:00:00Z']]));
    expect(merged[0]).toMatchObject({
      id: 'gpt-5.2',
      name: 'GPT-5.2',
      description: 'Latest flagship model',
      category: 'GPT-5',
      known: true,
      live: true,
    });
  });

  it('shows the raw id with an inferred family for an id we do not know', () => {
    const merged = mergeLiveModels('openai', live([['gpt-6-turbo-preview', '2026-08-01T00:00:00Z']]));
    expect(merged[0].name).toBe('gpt-6-turbo-preview');
    expect(merged[0].known).toBe(false);
    expect(merged[0].family).toBe('gpt-6');
    expect(merged[0].category).toBeUndefined();
  });

  it('prefers the provider display name over the raw id for an unknown model', () => {
    const merged = mergeLiveModels('anthropic', {
      models: [{ id: 'claude-opus-6', displayName: 'Claude Opus 6', createdAt: null }],
      fetchedAt: '2026-09-12T11:00:00.000Z',
    });
    expect(merged[0].name).toBe('Claude Opus 6');
    expect(merged[0].known).toBe(false);
  });

  it('flags the newest model of each family and only that one', () => {
    const merged = mergeLiveModels('openai', live([
      ['gpt-5.2', '2026-06-01T00:00:00Z'],
      ['gpt-5.1', '2026-02-01T00:00:00Z'],
      ['o3', '2026-01-01T00:00:00Z'],
      ['o3-mini', '2025-12-01T00:00:00Z'],
    ]));
    expect(merged.filter(m => m.latest).map(m => m.id)).toEqual(['gpt-5.2', 'o3']);
  });

  it('drops the static models the provider no longer offers', () => {
    const merged = mergeLiveModels('openai', live([['gpt-5.2', null]]));
    expect(merged.map(m => m.id)).toEqual(['gpt-5.2']);
  });

  it('keeps a selected id that is absent from the live list, marked not live', () => {
    const merged = mergeLiveModels('openai', live([['gpt-5.2', null]]), { ensureIds: ['gpt-4-32k'] });
    expect(merged.map(m => m.id)).toEqual(['gpt-5.2', 'gpt-4-32k']);
    const kept = merged[1];
    expect(kept.live).toBe(false);
    // Being kept for the picker is not evidence of being newest.
    expect(kept.latest).toBe(false);
    // It is still a name we know.
    expect(kept.name).toBe('GPT-4 32k');
  });

  it('ignores blank and duplicate ensureIds', () => {
    const merged = mergeLiveModels('openai', live([['gpt-5.2', null]]), { ensureIds: ['', '  ', 'gpt-5.2'] });
    expect(merged.map(m => m.id)).toEqual(['gpt-5.2']);
  });
});

describe('isModelMissingFromLive', () => {
  it('is true only when a real live list omits the model', () => {
    expect(isModelMissingFromLive('gpt-4-32k', live([['gpt-5.2', null]]))).toBe(true);
    expect(isModelMissingFromLive('gpt-5.2', live([['gpt-5.2', null]]))).toBe(false);
  });

  it('never warns from the offline fallback — that is not evidence of a retirement', () => {
    expect(isModelMissingFromLive('gpt-4-32k', null)).toBe(false);
    expect(isModelMissingFromLive('gpt-4-32k', { models: [], fetchedAt: 'x' })).toBe(false);
  });

  it('does not warn about an empty selection', () => {
    expect(isModelMissingFromLive('', live([['gpt-5.2', null]]))).toBe(false);
  });
});

describe('cache', () => {
  it('round-trips a list and never stores anything but model metadata', () => {
    const list = live([['gpt-5.2', '2026-06-01T00:00:00.000Z']], new Date(NOW - 1000).toISOString());
    writeCachedModels('openai', list);
    const raw = localStorage.getItem('platovue_model_list_openai') ?? '';
    expect(raw).toContain('gpt-5.2');
    expect(Object.keys(JSON.parse(raw))).toEqual(['fetchedAt', 'models']);
    // Only provider-published model metadata — no key, no user data.
    const allowed = ['createdAt', 'displayName', 'family', 'id'];
    expect(Object.keys(JSON.parse(raw).models[0]).filter(k => !allowed.includes(k))).toEqual([]);

    const read = readCachedModels('openai', NOW);
    expect(read?.models.map(m => m.id)).toEqual(['gpt-5.2']);
  });

  it('is per provider', () => {
    writeCachedModels('openai', live([['gpt-5.2', null]], new Date(NOW - 1000).toISOString()));
    expect(readCachedModels('anthropic', NOW)).toBeNull();
  });

  it('expires after 24 hours and removes the stale entry', () => {
    const stale = new Date(NOW - MODEL_CACHE_TTL_MS - 1000).toISOString();
    writeCachedModels('openai', live([['gpt-5.2', null]], stale));
    expect(readCachedModels('openai', NOW)).toBeNull();
    expect(localStorage.getItem('platovue_model_list_openai')).toBeNull();
  });

  it('treats a future timestamp and corrupt JSON as no cache', () => {
    expect(isCacheFresh(new Date(NOW + 60_000).toISOString(), NOW)).toBe(false);
    expect(isCacheFresh('not-a-date', NOW)).toBe(false);
    localStorage.setItem('platovue_model_list_openai', '{oops');
    expect(readCachedModels('openai', NOW)).toBeNull();
  });

  it('clears one provider or all of them', () => {
    const fresh = new Date(NOW - 1000).toISOString();
    writeCachedModels('openai', live([['gpt-5.2', null]], fresh));
    writeCachedModels('anthropic', live([['claude-opus-5', null]], fresh));
    clearCachedModels('openai');
    expect(readCachedModels('openai', NOW)).toBeNull();
    expect(readCachedModels('anthropic', NOW)).not.toBeNull();
    clearCachedModels();
    expect(readCachedModels('anthropic', NOW)).toBeNull();
  });
});

describe('suggestLaneDefaults', () => {
  it('picks the small tier for quick and the flagship for deep from a live list', () => {
    const rows = mergeLiveModels('openai', live([
      ['gpt-5.4', '2026-08-01T00:00:00.000Z'],
      ['gpt-5.4-mini', '2026-08-01T00:00:00.000Z'],
      ['gpt-5.2', '2026-06-01T00:00:00.000Z'],
      ['o4-mini', '2026-03-01T00:00:00.000Z'],
    ]));
    expect(suggestLaneDefaults('openai', rows)).toEqual({ quick: 'gpt-5.4-mini', deep: 'gpt-5.4' });
  });

  it('does not read "mini" out of the word Gemini', () => {
    const rows = mergeLiveModels('gemini', live([
      ['gemini-3.0-pro', '2026-08-01T00:00:00.000Z'],
      ['gemini-3.0-flash', '2026-08-01T00:00:00.000Z'],
    ]));
    expect(suggestLaneDefaults('gemini', rows).quick).toBe('gemini-3.0-flash');
  });

  it('treats a named generation variant and a bare o-series id as the flagship', () => {
    // gpt-6-astra arrived before any catalogue knew it: no "pro", no "mini",
    // just a generation and a name. It must not be passed over for gpt-5.2.
    const rows = mergeLiveModels('openai', live([
      ['gpt-6-astra', '2026-09-01T00:00:00.000Z'],
      ['gpt-6-astra-mini', '2026-09-01T00:00:00.000Z'],
      ['gpt-5.2', '2026-06-01T00:00:00.000Z'],
    ]));
    expect(suggestLaneDefaults('openai', rows)).toEqual({ quick: 'gpt-6-astra-mini', deep: 'gpt-6-astra' });
    expect(suggestLaneDefaults('openai', mergeLiveModels('openai', live([['o4-pro', '2026-09-01T00:00:00.000Z'], ['o4-mini', '2026-09-01T00:00:00.000Z']]))))
      .toEqual({ quick: 'o4-mini', deep: 'o4-pro' });
    expect(suggestLaneDefaults('openai', mergeLiveModels('openai', live([['o3', '2026-09-01T00:00:00.000Z']]))).deep).toBe('o3');
  });

  it('never calls a mini variant the flagship', () => {
    const rows = mergeLiveModels('openai', live([
      ['gpt-5.4-mini', '2026-08-01T00:00:00.000Z'],
      ['gpt-5.4', '2026-08-01T00:00:00.000Z'],
    ]));
    expect(suggestLaneDefaults('openai', rows).deep).toBe('gpt-5.4');
  });

  it('reads the provider own naming for Anthropic and Gemini', () => {
    const claude = mergeLiveModels('anthropic', live([
      ['claude-fable-5-1', '2026-08-01T00:00:00.000Z'],
      ['claude-sonnet-5', '2026-07-01T00:00:00.000Z'],
      ['claude-haiku-5', '2026-07-01T00:00:00.000Z'],
    ]));
    expect(suggestLaneDefaults('anthropic', claude)).toEqual({ quick: 'claude-haiku-5', deep: 'claude-fable-5-1' });

    const gemini = mergeLiveModels('gemini', live([
      ['gemini-3.0-pro', '2026-08-01T00:00:00.000Z'],
      ['gemini-3.0-flash', '2026-08-01T00:00:00.000Z'],
    ]));
    expect(suggestLaneDefaults('gemini', gemini)).toEqual({ quick: 'gemini-3.0-flash', deep: 'gemini-3.0-pro' });
  });

  it('takes the first match in a newest-first list, so the suggestion is current', () => {
    const rows = mergeLiveModels('anthropic', live([
      ['claude-haiku-6', '2026-09-01T00:00:00.000Z'],
      ['claude-opus-6', '2026-09-01T00:00:00.000Z'],
      ['claude-haiku-4-5-20251001', '2025-10-01T00:00:00.000Z'],
      ['claude-3-opus-20240229', '2024-02-29T00:00:00.000Z'],
    ]));
    expect(suggestLaneDefaults('anthropic', rows)).toEqual({ quick: 'claude-haiku-6', deep: 'claude-opus-6' });
  });

  it('suggests from the built-in catalog when no live list has arrived', () => {
    expect(suggestLaneDefaults('anthropic', [])).toEqual({
      quick: 'claude-haiku-5-5',
      deep: 'claude-opus-5-6',
    });
    expect(suggestLaneDefaults('openai', [])).toEqual({ quick: 'o3-mini', deep: 'gpt-5.2' });
  });

  it('returns null for a lane it cannot name rather than guessing', () => {
    const rows = mergeLiveModels('openai_compatible', live([
      ['llama-3-70b-instruct', null],
      ['mixtral-8x7b', null],
    ]));
    expect(suggestLaneDefaults('openai_compatible', rows)).toEqual({ quick: null, deep: null });
  });

  it('suggests nothing at all for a provider with no models anywhere', () => {
    expect(suggestLaneDefaults('openai_compatible', [])).toEqual({ quick: null, deep: null });
  });
});
