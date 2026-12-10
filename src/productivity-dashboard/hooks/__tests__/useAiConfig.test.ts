/**
 * useAiConfig BYOK key storage tests
 *
 * Security contract: the plaintext BYOK API key must live in sessionStorage
 * only (dropped when the tab/browser closes, which is what the AI settings and
 * privacy copy promise). It must never be written to localStorage, which
 * survives browser restarts and stays readable by any script on the origin.
 *
 * NOTE: CRA sets `resetMocks: true`, so mock implementations are cleared
 * between tests; the userPreferencesService factory uses bare jest.fn()s and
 * they are re-established in beforeEach.
 */

import { renderHook, act, waitFor } from '@testing-library/react';
import { useAiConfig, FALLBACK_KEY, migrateLegacyLocalKey } from '../useAiConfig';
import type { AiProviderConfig } from '../../types';

jest.mock('../../services/userPreferencesService', () => ({
  fetchUserPreferences: jest.fn(),
  saveUserPreferences: jest.fn(),
}));

const { fetchUserPreferences, saveUserPreferences } = require('../../services/userPreferencesService');

const CONFIG: AiProviderConfig = {
  provider: 'anthropic',
  model: 'claude-sonnet-4',
  apiKey: 'sk-ant-secret-value',
  redactPii: true,
  temperature: 0,
  maxTokens: 1024,
  aiEnabled: true,
} as AiProviderConfig;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  fetchUserPreferences.mockResolvedValue({ ai_enabled: true });
  saveUserPreferences.mockResolvedValue(undefined);
});

describe('BYOK key is session-scoped, never durable', () => {
  it('writes the key to sessionStorage and not to localStorage', async () => {
    const { result } = renderHook(() => useAiConfig());

    act(() => { result.current.setAiConfig(CONFIG); });

    const stored = sessionStorage.getItem(FALLBACK_KEY);
    expect(stored).not.toBeNull();
    expect(JSON.parse(stored as string).apiKey).toBe(CONFIG.apiKey);

    expect(localStorage.getItem(FALLBACK_KEY)).toBeNull();
    // Nothing anywhere in localStorage may contain the secret.
    const allLocal = Object.keys(localStorage).map(k => localStorage.getItem(k) ?? '').join('|');
    expect(allLocal).not.toContain(CONFIG.apiKey);

    await waitFor(() => expect(fetchUserPreferences).toHaveBeenCalled());
  });

  it('restores the key from sessionStorage on mount (survives a tab reload)', async () => {
    sessionStorage.setItem(FALLBACK_KEY, JSON.stringify(CONFIG));

    const { result } = renderHook(() => useAiConfig());

    expect(result.current.aiConfig?.apiKey).toBe(CONFIG.apiKey);
    expect(result.current.isAiEnabled).toBe(true);

    await waitFor(() => expect(fetchUserPreferences).toHaveBeenCalled());
  });

  it('clears the session slot when the config is set to null', async () => {
    sessionStorage.setItem(FALLBACK_KEY, JSON.stringify(CONFIG));
    const { result } = renderHook(() => useAiConfig());

    act(() => { result.current.setAiConfig(null); });

    expect(sessionStorage.getItem(FALLBACK_KEY)).toBeNull();
    expect(result.current.aiConfig).toBeNull();

    await waitFor(() => expect(fetchUserPreferences).toHaveBeenCalled());
  });

  it('does not restore a key when the user explicitly cleared AI config', async () => {
    sessionStorage.setItem(FALLBACK_KEY, JSON.stringify(CONFIG));
    localStorage.setItem('platovue_ai_cleared', 'true');

    const { result } = renderHook(() => useAiConfig());

    expect(result.current.aiConfig).toBeNull();
    await waitFor(() => expect(fetchUserPreferences).toHaveBeenCalled());
  });
});

describe('legacy localStorage key migration', () => {
  it('moves a key left in localStorage by an older build into sessionStorage and deletes it', async () => {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(CONFIG));

    const { result } = renderHook(() => useAiConfig());

    expect(localStorage.getItem(FALLBACK_KEY)).toBeNull();
    expect(JSON.parse(sessionStorage.getItem(FALLBACK_KEY) as string).apiKey).toBe(CONFIG.apiKey);
    expect(result.current.aiConfig?.apiKey).toBe(CONFIG.apiKey);

    await waitFor(() => expect(fetchUserPreferences).toHaveBeenCalled());
  });

  it('deletes the durable copy even when a session key already exists', () => {
    localStorage.setItem(FALLBACK_KEY, JSON.stringify({ ...CONFIG, apiKey: 'sk-ant-stale' }));
    sessionStorage.setItem(FALLBACK_KEY, JSON.stringify(CONFIG));

    migrateLegacyLocalKey();

    expect(localStorage.getItem(FALLBACK_KEY)).toBeNull();
    // The live session key wins — the stale durable one is not resurrected.
    expect(JSON.parse(sessionStorage.getItem(FALLBACK_KEY) as string).apiKey).toBe(CONFIG.apiKey);
  });

  it('is a no-op when there is no legacy key', () => {
    migrateLegacyLocalKey();
    expect(localStorage.getItem(FALLBACK_KEY)).toBeNull();
    expect(sessionStorage.getItem(FALLBACK_KEY)).toBeNull();
  });
});

describe('vault (cross-device) mode is unaffected', () => {
  it('accepts a vault-restored config without writing it to localStorage', async () => {
    // AppLayoutV2 restores from the encrypted vault by calling setAiConfig.
    const { result } = renderHook(() => useAiConfig());
    await waitFor(() => expect(fetchUserPreferences).toHaveBeenCalled());

    act(() => { result.current.setAiConfig({ ...CONFIG, apiKey: 'sk-from-vault' }); });

    expect(result.current.aiConfig?.apiKey).toBe('sk-from-vault');
    expect(localStorage.getItem(FALLBACK_KEY)).toBeNull();
    expect(JSON.parse(sessionStorage.getItem(FALLBACK_KEY) as string).apiKey).toBe('sk-from-vault');
  });

  it('still syncs the non-secret provider/model/enabled preference to the cloud', async () => {
    const { result } = renderHook(() => useAiConfig());
    await waitFor(() => expect(fetchUserPreferences).toHaveBeenCalled());

    act(() => { result.current.setAiConfig(CONFIG); });

    await waitFor(() => expect(saveUserPreferences).toHaveBeenCalledWith({
      ai_enabled: true,
      ai_provider: CONFIG.provider,
      ai_model: CONFIG.model,
    }));
    // The key itself is never part of the cloud payload.
    const payload = JSON.stringify(saveUserPreferences.mock.calls);
    expect(payload).not.toContain(CONFIG.apiKey);
  });

  it('toggleAiEnabled keeps the key in sessionStorage only', async () => {
    sessionStorage.setItem(FALLBACK_KEY, JSON.stringify(CONFIG));
    const { result } = renderHook(() => useAiConfig());
    await waitFor(() => expect(fetchUserPreferences).toHaveBeenCalled());

    act(() => { result.current.toggleAiEnabled(); });

    // The toggle rewrites the persisted config; it must land in the session
    // slot only. (The enabled value itself is owned by the cloud preference on
    // the first write after restore, which this test does not assert.)
    expect(localStorage.getItem(FALLBACK_KEY)).toBeNull();
    expect(JSON.parse(sessionStorage.getItem(FALLBACK_KEY) as string).apiKey).toBe(CONFIG.apiKey);
  });
});

describe('a vault-restored config takes its models from the cloud preference', () => {
  const cloud = { ai_enabled: true, ai_provider: 'anthropic', ai_model: 'claude-opus-5', ai_quick_model: 'claude-haiku-4-5-20251001', ai_deep_model: 'claude-opus-5' };

  it('when the preference loads first', async () => {
    fetchUserPreferences.mockResolvedValue(cloud);
    const { result } = renderHook(() => useAiConfig());
    await waitFor(() => expect(fetchUserPreferences).toHaveBeenCalled());
    // The vault's snapshot names the model current when the key was saved.
    act(() => { result.current.setAiConfig({ ...CONFIG, model: 'claude-sonnet-4' }); });
    expect(result.current.aiConfig).toMatchObject({ model: 'claude-opus-5', quickModel: 'claude-haiku-4-5-20251001', deepModel: 'claude-opus-5' });
  });

  it('when the vault restores first', async () => {
    let resolvePrefs: (p: unknown) => void = () => {};
    fetchUserPreferences.mockReturnValue(new Promise(r => { resolvePrefs = r; }));
    const { result } = renderHook(() => useAiConfig());
    act(() => { result.current.setAiConfig({ ...CONFIG, model: 'claude-sonnet-4' }); });
    expect(result.current.aiConfig?.model).toBe('claude-sonnet-4');
    await act(async () => { resolvePrefs(cloud); });
    await waitFor(() => expect(result.current.aiConfig?.model).toBe('claude-opus-5'));
    expect(result.current.aiConfig).toMatchObject({ quickModel: 'claude-haiku-4-5-20251001', deepModel: 'claude-opus-5' });
  });

  it('never overrides a config the user just saved with lane models', async () => {
    fetchUserPreferences.mockResolvedValue(cloud);
    const { result } = renderHook(() => useAiConfig());
    await waitFor(() => expect(fetchUserPreferences).toHaveBeenCalled());
    act(() => { result.current.setAiConfig({ ...CONFIG, model: 'claude-sonnet-5', quickModel: 'claude-haiku-4-5-20251001', deepModel: 'claude-sonnet-5' }); });
    expect(result.current.aiConfig).toMatchObject({ model: 'claude-sonnet-5', deepModel: 'claude-sonnet-5' });
  });

  it('ignores a preference for another provider', async () => {
    fetchUserPreferences.mockResolvedValue({ ...cloud, ai_provider: 'openai', ai_model: 'gpt-6-astra' });
    const { result } = renderHook(() => useAiConfig());
    await waitFor(() => expect(fetchUserPreferences).toHaveBeenCalled());
    act(() => { result.current.setAiConfig({ ...CONFIG, model: 'claude-sonnet-4' }); });
    expect(result.current.aiConfig?.model).toBe('claude-sonnet-4');
  });
});

describe('the assistant two lane models', () => {
  const LANES: AiProviderConfig = {
    ...CONFIG,
    model: 'claude-haiku-4-5-20251001',
    quickModel: 'claude-haiku-4-5-20251001',
    deepModel: 'claude-fable-5-1',
  } as AiProviderConfig;

  it('keeps both lane models in the session slot beside the general model', () => {
    const { result } = renderHook(() => useAiConfig());

    act(() => { result.current.setAiConfig(LANES); });

    const stored = JSON.parse(sessionStorage.getItem(FALLBACK_KEY) as string);
    expect(stored.model).toBe('claude-haiku-4-5-20251001');
    expect(stored.quickModel).toBe('claude-haiku-4-5-20251001');
    expect(stored.deepModel).toBe('claude-fable-5-1');
  });

  it('restores both lanes from the session slot on mount', () => {
    sessionStorage.setItem(FALLBACK_KEY, JSON.stringify(LANES));

    const { result } = renderHook(() => useAiConfig());

    expect(result.current.aiConfig?.quickModel).toBe('claude-haiku-4-5-20251001');
    expect(result.current.aiConfig?.deepModel).toBe('claude-fable-5-1');
  });

  it('syncs both lanes to the cloud preference, still without the key', async () => {
    const { result } = renderHook(() => useAiConfig());
    await waitFor(() => expect(fetchUserPreferences).toHaveBeenCalled());

    act(() => { result.current.setAiConfig(LANES); });

    await waitFor(() => expect(saveUserPreferences).toHaveBeenCalledWith({
      ai_enabled: true,
      ai_provider: LANES.provider,
      ai_model: 'claude-haiku-4-5-20251001',
      ai_quick_model: 'claude-haiku-4-5-20251001',
      ai_deep_model: 'claude-fable-5-1',
    }));
    expect(JSON.stringify(saveUserPreferences.mock.calls)).not.toContain(LANES.apiKey);
  });

  it('a config saved before the lanes existed still round-trips', async () => {
    // No quickModel/deepModel anywhere: the general model is the whole answer.
    sessionStorage.setItem(FALLBACK_KEY, JSON.stringify(CONFIG));
    const { result } = renderHook(() => useAiConfig());
    await waitFor(() => expect(fetchUserPreferences).toHaveBeenCalled());

    expect(result.current.aiConfig?.model).toBe(CONFIG.model);
    expect(result.current.aiConfig?.quickModel).toBeUndefined();
    expect(result.current.aiConfig?.deepModel).toBeUndefined();
  });
});
