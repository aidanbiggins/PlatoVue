/**
 * AI Auto-Restore Contract Tests
 *
 * Bug 1: AppLayoutV2 never loaded stored BYOK keys from the vault on mount.
 * Bug 2: Even when vault save fails (Edge Function not deployed), the UI
 *         shows "Saved!" but the key is only in memory — lost on refresh.
 *
 * Fix: localStorage fallback in useAiConfig (extracted from useDashboardContext)
 *      for the BYOK config, plus vault auto-restore in AppLayoutV2.
 */

import * as fs from 'fs';
import * as path from 'path';

const APP_LAYOUT_PATH = path.resolve(__dirname, '../AppLayoutV2.tsx');
const DASHBOARD_CTX_PATH = path.resolve(__dirname, '../../../hooks/useDashboardContext.tsx');
const AI_CONFIG_HOOK_PATH = path.resolve(__dirname, '../../../hooks/useAiConfig.ts');
const AI_SETTINGS_PATH = path.resolve(__dirname, '../AiSettingsTabV2.tsx');

const layoutSource = fs.readFileSync(APP_LAYOUT_PATH, 'utf-8');
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const ctxSource = fs.readFileSync(DASHBOARD_CTX_PATH, 'utf-8');
const aiConfigSource = fs.readFileSync(AI_CONFIG_HOOK_PATH, 'utf-8');
const settingsSource = fs.readFileSync(AI_SETTINGS_PATH, 'utf-8');

describe('AppLayoutV2 AI auto-restore on refresh', () => {
  it('imports useAiKeys from the vault hook', () => {
    expect(layoutSource).toMatch(/useAiKeys/);
  });

  it('calls loadKeys to fetch stored BYOK keys on mount', () => {
    expect(layoutSource).toMatch(/loadKeys/);
  });

  it('calls getEffectiveKey to find a stored key for a provider', () => {
    expect(layoutSource).toMatch(/getEffectiveKey/);
  });

  it('calls setAiConfig with the restored key', () => {
    expect(layoutSource).toMatch(/setAiConfig\(/);
  });

  it('respects the platovue_ai_cleared flag', () => {
    expect(layoutSource).toMatch(/platovue_ai_cleared/);
  });

  it('iterates multiple providers to find a stored key', () => {
    expect(layoutSource).toMatch(/anthropic/);
    expect(layoutSource).toMatch(/gemini/);
  });
});

// ── sessionStorage fallback for BYOK key persistence ────────────
// The key is a secret: it lives in sessionStorage (dropped when the tab
// closes), never in localStorage, which survives browser restarts.
// Behavioural coverage: hooks/__tests__/useAiConfig.test.ts

const FALLBACK_KEY = 'platovue_ai_config';

describe('BYOK sessionStorage fallback persistence', () => {
  it('setAiConfig writes config to sessionStorage as fallback', () => {
    // The setAiConfig wrapper (now in useAiConfig.ts) must write to sessionStorage
    expect(aiConfigSource).toContain(FALLBACK_KEY);
    expect(aiConfigSource).toMatch(/sessionStorage\.setItem\(FALLBACK_KEY/);
  });

  it('initial state reads the sessionStorage fallback', () => {
    // On mount, aiConfig should be restored from sessionStorage if vault is empty
    expect(aiConfigSource).toMatch(/sessionStorage\.getItem\(FALLBACK_KEY\)/);
  });

  it('writeSessionFallback removes key when config is null', () => {
    // writeSessionFallback(null) must call sessionStorage.removeItem
    // The function is called by setAiConfig(null)
    expect(aiConfigSource).toMatch(/sessionStorage\.removeItem\(FALLBACK_KEY\)/);
  });

  it('migrates and deletes any key left in the legacy localStorage slot', () => {
    expect(aiConfigSource).toMatch(/localStorage\.getItem\(FALLBACK_KEY\)/);
    expect(aiConfigSource).toMatch(/localStorage\.removeItem\(FALLBACK_KEY\)/);
  });

  it('never writes the config to localStorage', () => {
    expect(aiConfigSource).not.toMatch(/localStorage\.setItem\(FALLBACK_KEY/);
  });

  it('AiSettingsTabV2 handleClear removes the stored fallback', () => {
    // The clear handler must clean up the session slot (and the legacy one)
    expect(settingsSource).toContain(FALLBACK_KEY);
    expect(settingsSource).toMatch(/sessionStorage\.removeItem\('platovue_ai_config'\)/);
  });
});
