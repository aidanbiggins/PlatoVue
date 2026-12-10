// AI Provider configuration hook
// Extracted from useDashboardContext.tsx — manages BYOK key state,
// session fallback, cloud preference sync, and AI enabled toggle.
//
// SECURITY: the BYOK API key is a secret. Memory-only mode persists it to
// sessionStorage ONLY — it survives a reload of this tab and is dropped when
// the tab/browser closes, which is what the settings and privacy copy promise
// ("Key stored in browser session only" / "cleared on page close").
// It must never be written to localStorage, which survives browser restarts
// and stays readable by any script on the origin indefinitely. The encrypted
// vault (see useAiKeys / vaultCrypto) is the cross-device persistence path.

import { useState, useCallback, useEffect, useRef } from 'react';
import { AiProviderConfig } from '../types';
import { fetchUserPreferences, saveUserPreferences } from '../services/userPreferencesService';
import type { UserPreferences } from '../services/userPreferencesService';

export const FALLBACK_KEY = 'platovue_ai_config';

/**
 * One-time migration off the old localStorage slot.
 * Builds shipped before this fix wrote the plaintext key to localStorage, where
 * it outlives the browser session. Move any such key into sessionStorage and
 * delete the durable copy.
 */
export function migrateLegacyLocalKey(): void {
  try {
    const legacy = localStorage.getItem(FALLBACK_KEY);
    if (legacy === null) return;
    // Always drop the durable copy, even if we can't carry it forward.
    localStorage.removeItem(FALLBACK_KEY);
    if (!sessionStorage.getItem(FALLBACK_KEY)) {
      sessionStorage.setItem(FALLBACK_KEY, legacy);
    }
  } catch { /* storage unavailable */ }
}

function readSessionFallback(): AiProviderConfig | null {
  try {
    const raw = sessionStorage.getItem(FALLBACK_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed.provider === 'string' && typeof parsed.apiKey === 'string' && parsed.apiKey.length > 0) {
      return parsed as AiProviderConfig;
    }
  } catch { /* corrupt or unavailable */ }
  return null;
}

function writeSessionFallback(config: AiProviderConfig | null): void {
  try {
    if (config && config.apiKey) {
      sessionStorage.setItem(FALLBACK_KEY, JSON.stringify({
        provider: config.provider,
        model: config.model,
        quickModel: config.quickModel,
        deepModel: config.deepModel,
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        redactPii: config.redactPii,
        temperature: config.temperature,
        maxTokens: config.maxTokens,
        aiEnabled: config.aiEnabled,
      }));
    } else {
      sessionStorage.removeItem(FALLBACK_KEY);
    }
  } catch { /* sessionStorage unavailable */ }
}

/**
 * A restored config that names no lane models is a snapshot from before the
 * lanes existed (the vault stores one model beside the key). The cloud
 * preference for the same provider is newer: it holds the model the user has
 * chosen since, and both lane models. A config that already carries lane
 * models was set by the user just now and is left alone.
 */
function withCloudModels(config: AiProviderConfig | null, prefs: UserPreferences | null): AiProviderConfig | null {
  if (!config || !prefs || prefs.ai_provider !== config.provider) return config;
  if (config.quickModel || config.deepModel) return config;
  const model = prefs.ai_model?.trim() || config.model;
  const quickModel = prefs.ai_quick_model?.trim() || undefined;
  const deepModel = prefs.ai_deep_model?.trim() || undefined;
  if (model === config.model && !quickModel && !deepModel) return config;
  return { ...config, model, ...(quickModel ? { quickModel } : {}), ...(deepModel ? { deepModel } : {}) };
}

export function useAiConfig() {
  // Restore from sessionStorage on mount so BYOK survives a refresh of this tab
  const [aiConfig, setAiConfigInternal] = useState<AiProviderConfig | null>(() => {
    migrateLegacyLocalKey();
    // The "cleared" flag is a non-secret preference and stays in localStorage so
    // an explicit clear keeps suppressing vault auto-restore across sessions.
    const wasCleared = localStorage.getItem('platovue_ai_cleared') === 'true';
    if (wasCleared) return null;
    return readSessionFallback();
  });

  // AI is enabled only if config exists, has an API key, AND aiEnabled flag is true
  const isAiEnabled = aiConfig !== null && aiConfig.apiKey.length > 0 && aiConfig.aiEnabled !== false;

  // Track if we've loaded cloud preferences yet (to avoid overwriting on initial load)
  const prefsLoadedRef = useRef(false);
  // Store the cloud preference so it can be applied when aiConfig arrives later
  const cloudAiEnabledRef = useRef<boolean | null>(null);
  // The whole cloud preference, for the models: the vault remembers the model
  // that was current when the key was saved, the preference remembers the one
  // the user chose since (and the two lane models). A restored config that
  // names no lane models is a pre-lane snapshot and takes the cloud's models.
  const cloudPrefsRef = useRef<UserPreferences | null>(null);
  // The current config, readable from the one-shot preferences effect below
  // (its closure would otherwise see the config from mount, always null when
  // the vault restores after it).
  const aiConfigRef = useRef<AiProviderConfig | null>(aiConfig);
  useEffect(() => { aiConfigRef.current = aiConfig; }, [aiConfig]);

  // Wrap setAiConfig to also persist to sessionStorage and cloud preferences
  const setAiConfig = useCallback((config: AiProviderConfig | null) => {
    // If this is the first time aiConfig is being set (vault restore) and we already
    // have a cloud preference loaded, apply it instead of whatever the caller passed.
    if (config !== null && cloudAiEnabledRef.current !== null && prefsLoadedRef.current) {
      const cloudEnabled = cloudAiEnabledRef.current;
      // Consume the ref so we only apply it once (on initial restore)
      cloudAiEnabledRef.current = null;
      config = { ...config, aiEnabled: cloudEnabled };
    }
    config = withCloudModels(config, cloudPrefsRef.current);
    setAiConfigInternal(config);
    // Persist to sessionStorage as fallback (survives a refresh of this tab even
    // without the vault; never localStorage — see the security note above).
    writeSessionFallback(config);
    // Persist the enabled preference to cloud (but not the API key)
    if (config !== null && prefsLoadedRef.current) {
      saveUserPreferences({
        ai_enabled: config.aiEnabled !== false,
        ai_provider: config.provider,
        ai_model: config.model,
        // The lane models are a non-secret preference like the general model.
        ai_quick_model: config.quickModel,
        ai_deep_model: config.deepModel,
      }).catch(err => console.warn('[AI] Failed to save preference:', err));
    }
  }, []);

  // Quick toggle for AI enabled state (for sidebar toggle button)
  const toggleAiEnabled = useCallback(() => {
    if (!aiConfig) return;

    const newEnabled = aiConfig.aiEnabled === false ? true : false;
    const updatedConfig = { ...aiConfig, aiEnabled: newEnabled };
    setAiConfig(updatedConfig);
  }, [aiConfig, setAiConfig]);

  // Load AI enabled preference from cloud on mount.
  // Stores the value in cloudAiEnabledRef so setAiConfig can apply it when the
  // vault key arrives (which may happen after this effect completes).
  useEffect(() => {
    let mounted = true;

    async function loadPrefs() {
      try {
        const prefs = await fetchUserPreferences();
        if (mounted) {
          cloudAiEnabledRef.current = prefs.ai_enabled;
          cloudPrefsRef.current = prefs;
          prefsLoadedRef.current = true;
          // If we already have a config (vault loaded first), apply now
          const current = aiConfigRef.current;
          if (current && current.apiKey) {
            const shouldBeEnabled = prefs.ai_enabled;
            setAiConfigInternal(prev => {
              if (!prev) return null;
              const merged = withCloudModels(prev, prefs) ?? prev;
              const next: AiProviderConfig = merged.aiEnabled === shouldBeEnabled ? merged : { ...merged, aiEnabled: shouldBeEnabled };
              if (next !== prev) writeSessionFallback(next);
              return next;
            });
          }
        }
      } catch (err) {
        console.warn('[AI] Failed to load preferences:', err);
        if (mounted) {
          prefsLoadedRef.current = true;
        }
      }
    }

    loadPrefs();

    return () => { mounted = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // Run once on mount

  return { aiConfig, setAiConfig, isAiEnabled, toggleAiEnabled };
}
