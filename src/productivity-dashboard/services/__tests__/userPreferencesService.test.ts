/**
 * userPreferencesService — the cloud-synced, non-secret half of the AI config.
 *
 * The assistant runs two model lanes, so the provider preference now carries
 * `ai_quick_model` and `ai_deep_model` beside `ai_model`. The contract these
 * tests pin: the new keys travel, a preference row written before the lanes
 * existed still loads, and a partial save never drops what is already stored.
 *
 * NOTE: CRA sets `resetMocks: true`, so the supabase factory uses bare
 * jest.fn()s and the implementations are re-established in beforeEach.
 */

import {
  fetchUserPreferences,
  readUserPreferences,
  saveAiProviderPreference,
  saveNavLayout,
  saveUserPreferences,
  UserPreferences,
} from '../userPreferencesService';

jest.mock('../../../lib/supabase', () => ({
  supabase: { from: jest.fn(), rpc: jest.fn(), auth: { getUser: jest.fn() } },
}));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { supabase } = require('../../../lib/supabase');

/** Wires `from()` so the select path returns `stored`, and records what is sent to the merge. */
function withStored(stored: Partial<UserPreferences> | null): void {
  supabase.from.mockImplementation(() => ({
    select: () => ({
      maybeSingle: () => Promise.resolve({ data: stored ? { preferences: stored } : null, error: null }),
    }),
  }));
  supabase.rpc.mockResolvedValue({ data: null, error: null });
  supabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
}

/** The keys the last save sent to the server-side merge (migration 091). */
function writtenPreferences(): Partial<UserPreferences> {
  const call = supabase.rpc.mock.calls.find((c: unknown[]) => c[0] === 'merge_user_preferences');
  return call[1].p_patch;
}

describe('reading preferences', () => {
  it('returns the saved lane models', async () => {
    withStored({
      ai_enabled: true,
      ai_provider: 'anthropic',
      ai_model: 'claude-haiku-4-5-20251001',
      ai_quick_model: 'claude-haiku-4-5-20251001',
      ai_deep_model: 'claude-fable-5-1',
    });

    const prefs = await fetchUserPreferences();

    expect(prefs.ai_quick_model).toBe('claude-haiku-4-5-20251001');
    expect(prefs.ai_deep_model).toBe('claude-fable-5-1');
  });

  it('still reads a row written before the lanes existed', async () => {
    withStored({ ai_enabled: false, ai_provider: 'openai', ai_model: 'gpt-5.2' });

    const prefs = await fetchUserPreferences();

    expect(prefs).toMatchObject({ ai_enabled: false, ai_model: 'gpt-5.2' });
    // Absent, not invented: the caller falls back to ai_model.
    expect(prefs.ai_quick_model).toBeUndefined();
    expect(prefs.ai_deep_model).toBeUndefined();
  });
});

describe('writing preferences', () => {
  it('saves both lane models', async () => {
    withStored({ ai_enabled: true });

    await saveUserPreferences({
      ai_provider: 'openai',
      ai_model: 'gpt-4o-mini',
      ai_quick_model: 'gpt-4o-mini',
      ai_deep_model: 'gpt-5.2',
    });

    expect(writtenPreferences()).toMatchObject({
      ai_model: 'gpt-4o-mini',
      ai_quick_model: 'gpt-4o-mini',
      ai_deep_model: 'gpt-5.2',
    });
  });

  it('sends only the keys being saved; the server merges them into what is stored', async () => {
    withStored({ ai_enabled: true, ai_quick_model: 'claude-haiku-4-5-20251001', ai_deep_model: 'claude-fable-5-1' });

    await saveUserPreferences({ ai_enabled: false });

    // A toggle carries only itself, so it cannot write back stale lane models (or a stale sidebar).
    expect(writtenPreferences()).toEqual({ ai_enabled: false });
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it('saveAiProviderPreference carries the lanes when it is given them', async () => {
    withStored({ ai_enabled: true });

    await saveAiProviderPreference('gemini', 'gemini-2.0-flash', {
      quickModel: 'gemini-2.0-flash',
      deepModel: 'gemini-1.5-pro',
    });

    expect(writtenPreferences()).toMatchObject({
      ai_provider: 'gemini',
      ai_model: 'gemini-2.0-flash',
      ai_quick_model: 'gemini-2.0-flash',
      ai_deep_model: 'gemini-1.5-pro',
    });
  });

  it('saveAiProviderPreference without lanes leaves the stored lanes alone', async () => {
    withStored({ ai_enabled: true, ai_quick_model: 'gpt-4o-mini', ai_deep_model: 'gpt-5.2' });

    await saveAiProviderPreference('openai', 'gpt-5.2');

    // `undefined` lanes are no instruction to forget the saved ones: they are not sent.
    expect(writtenPreferences()).toEqual({ ai_provider: 'openai', ai_model: 'gpt-5.2' });
  });
});

describe('a read that fails', () => {
  it('says so, rather than passing the defaults off as what is stored', async () => {
    supabase.from.mockImplementation(() => ({
      select: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: { code: '57014', message: 'statement timeout' } }) }),
    }));
    const read = await readUserPreferences();
    expect(read.ok).toBe(false);
    withStored(null);
    expect((await readUserPreferences()).ok).toBe(true);
  });
});

describe('saving the sidebar arrangement', () => {
  it('saves on top of the revision it was based on, and reports a refusal with what is stored', async () => {
    withStored(null);
    supabase.rpc.mockResolvedValueOnce({ data: { saved: true, rev: 4 }, error: null });
    expect(await saveNavLayout({ version: 1 }, 3)).toEqual({ saved: true, rev: 4, layout: undefined });
    expect(supabase.rpc).toHaveBeenLastCalledWith('save_nav_layout', { p_layout: { version: 1 }, p_base_rev: 3 });
    supabase.rpc.mockResolvedValueOnce({ data: { saved: false, rev: 5, layout: { version: 1, rev: 5 } }, error: null });
    expect(await saveNavLayout({ version: 1 }, 3)).toEqual({ saved: false, rev: 5, layout: { version: 1, rev: 5 } });
    supabase.rpc.mockResolvedValueOnce({ data: null, error: { message: 'offline' } });
    expect(await saveNavLayout({ version: 1 }, 3)).toBeNull();
  });
});
