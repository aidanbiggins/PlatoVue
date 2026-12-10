'use client';

/**
 * AI Settings Tab V2 - Consolidated single-page AI provider configuration
 *
 * V2 component that renders all AI settings directly on the page.
 * No modal required - everything is visible and editable immediately.
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Key,
  Zap,
  Check,
  X,
  Eye,
  EyeOff,
  RefreshCw,
} from 'lucide-react';
import {
  AiProvider,
  AiProviderConfig,
  AiKeyScope,
  LiveModelList,
  PROVIDER_LABELS,
  DEFAULT_AI_CONFIG,
} from '../../types/aiTypes';
import {
  isModelMissingFromLive,
  mergeLiveModels,
  readCachedModels,
  suggestLaneDefaults,
  writeCachedModels,
} from '../../services/modelCatalog';
import { modelForLane } from '../../services/assistantService';
import { listModels } from '../../services/aiService';
import { priceForModel } from '../../services/assistantPricing';
import { useAiKeys } from '../../hooks/useAiVault';
import { useAuth } from '../../../contexts/AuthContext';
import { useAi } from '../../contexts/AiContext';
import { Radio } from '../../../components/ui/toggles';
import { Badge, Button, Checkbox, Disclosure, IconButton, Input, Notice, NumberInput, Select, Slider, VERBATIM_INPUT_PROPS } from '../common/controls';
import { SettingsRow, SettingsSaveBar, SettingsSection } from './SettingsSection';
import { InAppLink } from './common/InAppLink';
import { useIsMobile } from '../../hooks/useIsMobile';

/** Sentinel value for the "Use a custom model id" row at the end of the picker. */
const CUSTOM_MODEL_VALUE = '__custom_model__';

function formatCheckedAt(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return 'just now';
  return parsed.toLocaleString();
}

/** A per-million-token rate, without trailing zeros. */
function ratePerMillion(usd: number): string {
  return `$${Number(usd.toFixed(4))}`;
}

/**
 * One line of price context under a lane's picker, so the choice between the
 * cheap tier and the flagship is an informed one.
 *
 * List prices move, hence "≈". A model the price table does not know shows no
 * dollar figure at all — a guessed price is worse than no price.
 */
function pricePerMillionCaption(modelId: string): string | undefined {
  if (!modelId.trim()) return undefined;
  const price = priceForModel(modelId);
  if (!price) return 'No published price on file for this model id';
  const cached = price.cached_input === undefined ? '' : ` · ${ratePerMillion(price.cached_input)} cached in`;
  return `≈${ratePerMillion(price.input)} in / ${ratePerMillion(price.output)} out per million tokens${cached}`;
}

/** What a lane would run on today, for seeding its picker. */
function laneSeed(config: AiProviderConfig | null | undefined, lane: 'quick' | 'deep'): string {
  if (!config) return DEFAULT_AI_CONFIG.model;
  return modelForLane(config, lane).model || DEFAULT_AI_CONFIG.model;
}

export function AiSettingsTabV2() {
  const { user, currentOrg, canManageMembers } = useAuth();
  const { aiConfig, setAiConfig } = useAi();
  const orgId = currentOrg?.id ?? null;
  const userId = user?.id;
  // A phone: the key box is a screen and a half below "Off until you save a
  // key", so that line carries a jump to it.
  const phone = useIsMobile();
  const apiKeyRef = useRef<HTMLInputElement>(null);
  const goToKey = () => {
    const input = apiKeyRef.current;
    if (!input) return;
    // Scroll first, then focus without scrolling again: the keyboard opens on the box, not past it.
    input.scrollIntoView({ block: 'center' });
    input.focus({ preventScroll: true });
  };

  // Form state.
  //
  // The assistant runs two lanes, so there are two model pickers. Each picker
  // is seeded with the model the lane would actually run on (`modelForLane`:
  // the saved lane model, else the cheap tier for quick and the org's own
  // model for deep), so what the page shows is what answers. On save the deep
  // model is also the general `config.model` — every caller that knows only
  // `config.model` (report narration, mapping suggestions) gets the trusted one.
  const [provider, setProvider] = useState<AiProvider>(aiConfig?.provider ?? DEFAULT_AI_CONFIG.provider);
  const [model, setModel] = useState(laneSeed(aiConfig, 'quick'));
  const [deepModel, setDeepModel] = useState(laneSeed(aiConfig, 'deep'));
  const [apiKey, setApiKey] = useState(aiConfig?.apiKey ?? '');
  const [baseUrl, setBaseUrl] = useState(aiConfig?.baseUrl ?? '');
  const [redactPii, setRedactPii] = useState(aiConfig?.redactPii ?? DEFAULT_AI_CONFIG.redactPii);
  const [temperature, setTemperature] = useState(aiConfig?.temperature ?? DEFAULT_AI_CONFIG.temperature);
  const [maxTokens, setMaxTokens] = useState(aiConfig?.maxTokens ?? DEFAULT_AI_CONFIG.maxTokens);
  const [aiEnabled, setAiEnabled] = useState(aiConfig?.aiEnabled ?? DEFAULT_AI_CONFIG.aiEnabled);

  // Live model list for the selected provider. Seeded from the 24h cache so the
  // picker is current on a reload without spending a provider call.
  const [liveModels, setLiveModels] = useState<LiveModelList | null>(() =>
    readCachedModels(aiConfig?.provider ?? DEFAULT_AI_CONFIG.provider));
  const [modelsBusy, setModelsBusy] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [customModel, setCustomModel] = useState(false);
  const [customDeepModel, setCustomDeepModel] = useState(false);

  // UI state
  const [showApiKey, setShowApiKey] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ success: boolean; message: string } | null>(null);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [vaultClearError, setVaultClearError] = useState<string | null>(null);

  // Storage. Where the key is kept is not part of the config, so a change
  // here is tracked on its own to count as unsaved.
  const [saveScope, setSaveScope] = useState<AiKeyScope>('user');
  const [shouldPersist, setShouldPersist] = useState(true);
  const [storageTouched, setStorageTouched] = useState(false);
  const chooseScope = (scope: AiKeyScope) => { setSaveScope(scope); setStorageTouched(true); };
  const choosePersist = (persist: boolean) => { setShouldPersist(persist); setStorageTouched(true); };

  // AI Keys hook
  const { keyState, loadKeys, saveKey, deleteKey, getEffectiveKey, clearError } = useAiKeys();

  // Load keys on mount
  useEffect(() => {
    loadKeys(orgId).catch(err => {
      console.warn('[AiSettingsTabV2] Failed to load keys:', err);
    });
  }, [orgId, loadKeys]);

  // Sync form state when aiConfig changes (e.g., from cloud sync)
  useEffect(() => {
    if (aiConfig) {
      setProvider(aiConfig.provider ?? DEFAULT_AI_CONFIG.provider);
      setModel(laneSeed(aiConfig, 'quick'));
      setDeepModel(laneSeed(aiConfig, 'deep'));
      setApiKey(aiConfig.apiKey ?? '');
      setBaseUrl(aiConfig.baseUrl ?? '');
      setRedactPii(aiConfig.redactPii ?? DEFAULT_AI_CONFIG.redactPii);
      setTemperature(aiConfig.temperature ?? DEFAULT_AI_CONFIG.temperature);
      setMaxTokens(aiConfig.maxTokens ?? DEFAULT_AI_CONFIG.maxTokens);
      setAiEnabled(aiConfig.aiEnabled ?? DEFAULT_AI_CONFIG.aiEnabled);
    }
  }, [aiConfig]);

  // The picker's rows: the provider's live list where we have one, the built-in
  // catalog otherwise. The selected id is always kept in the list so the trigger
  // can show it — including a model the provider has since retired, which the
  // warning below then calls out rather than silently swapping.
  const pickerModels = useMemo(
    () => mergeLiveModels(provider, liveModels, { ensureIds: [model, deepModel] }),
    [provider, liveModels, model, deepModel],
  );
  const savedModelRetired = isModelMissingFromLive(model, liveModels);
  // Both lanes are warned about, once per distinct id: the lanes often name the
  // same model, and one sentence twice reads like two problems.
  const retiredLaneModels = useMemo(() => {
    const ids: string[] = [];
    if (savedModelRetired) ids.push(model);
    if (isModelMissingFromLive(deepModel, liveModels) && !ids.includes(deepModel)) ids.push(deepModel);
    return ids;
  }, [savedModelRetired, model, deepModel, liveModels]);

  // What the provider's own naming says the cheap tier and the flagship are.
  const suggestedLanes = useMemo(
    () => suggestLaneDefaults(provider, pickerModels),
    [provider, pickerModels],
  );

  // Switching provider invalidates the model, the list and any error. A stored
  // key's own model (hydrated in the effect below) still wins over this default.
  const lastProviderRef = useRef(provider);
  useEffect(() => {
    if (lastProviderRef.current === provider) return;
    lastProviderRef.current = provider;
    const cached = readCachedModels(provider);
    const available = mergeLiveModels(provider, cached);
    setCustomModel(false);
    setCustomDeepModel(false);
    setModelsError(null);
    setLiveModels(cached);
    // Keep the chosen model if the new provider also offers it; otherwise fall
    // back to that provider's newest. Both lanes, same rule.
    setModel(prev => (available.some(m => m.id === prev) ? prev : available[0]?.id ?? ''));
    setDeepModel(prev => (available.some(m => m.id === prev) ? prev : available[0]?.id ?? ''));
  }, [provider]);

  // Nothing to pick from (an OpenAI-compatible host before its first refresh):
  // the custom id field is the only way to name a model.
  useEffect(() => {
    if (pickerModels.length === 0) {
      setCustomModel(true);
      setCustomDeepModel(true);
    }
  }, [pickerModels.length]);

  // A list arrived (or came back from cache) while no model was chosen.
  useEffect(() => {
    if (!customModel && !model && pickerModels.length > 0) setModel(pickerModels[0].id);
  }, [customModel, model, pickerModels]);

  useEffect(() => {
    if (!customDeepModel && !deepModel && pickerModels.length > 0) setDeepModel(pickerModels[0].id);
  }, [customDeepModel, deepModel, pickerModels]);

  // Asks the provider for its model list with this key. That is the real
  // key test: a dead or wrong-provider key fails here with the provider's
  // own message, and a working one refreshes the picker at the same time.
  const refreshModels = useCallback(async (): Promise<{ ok: true; count: number } | { ok: false; message: string }> => {
    const key = apiKey.trim();
    if (!key) return { ok: false, message: 'Enter an API key first' };
    setModelsBusy(true);
    setModelsError(null);
    try {
      const result = await listModels(provider, { apiKey: key, baseUrl: baseUrl.trim() || undefined });
      if (!result.fetchedAt || result.models.length === 0) {
        const message = result.error?.message ?? 'Could not load the model list';
        setModelsError(message);
        return { ok: false, message };
      }
      const list: LiveModelList = { models: result.models, fetchedAt: result.fetchedAt };
      writeCachedModels(provider, list);
      setLiveModels(list);
      return { ok: true, count: list.models.length };
    } finally {
      setModelsBusy(false);
    }
  }, [apiKey, baseUrl, provider]);

  // Load stored key when provider changes.
  // Tracks which org the field was hydrated from: without it, switching from an
  // org that has a shared key to one that does not left the first org's key in
  // the input, so pressing Save wrote org A's key into org B's vault.
  const hydratedFromOrgRef = useRef<string | null>(null);
  useEffect(() => {
    const storedKey = getEffectiveKey(provider);
    if (storedKey) {
      setApiKey(storedKey.apiKey);
      // The model stored beside the key is the general one, which is the deep
      // lane's. It must not land in the quick picker: that is how a flagship
      // quietly became the "cheap" lane. A saved deep lane still wins.
      if (storedKey.model && !aiConfig?.deepModel) setDeepModel(storedKey.model);
      if (storedKey.baseUrl) setBaseUrl(storedKey.baseUrl);
      hydratedFromOrgRef.current = orgId;
    } else if (hydratedFromOrgRef.current !== null && hydratedFromOrgRef.current !== orgId) {
      setApiKey('');
      setBaseUrl('');
      setTestResult(null);
      hydratedFromOrgRef.current = null;
    }
    // aiConfig?.deepModel is read, not watched: hydration follows the key, not every config tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider, orgId, getEffectiveKey]);

  const handleTestConnection = async () => {
    if (!apiKey.trim()) {
      setTestResult({ success: false, message: 'Please enter an API key first' });
      return;
    }

    setIsTesting(true);
    setTestResult(null);

    try {
      if (provider === 'openai' && !apiKey.startsWith('sk-')) {
        setTestResult({ success: false, message: 'OpenAI keys should start with "sk-"' });
        return;
      }
      if (provider === 'anthropic' && !apiKey.startsWith('sk-ant-')) {
        setTestResult({ success: false, message: 'Anthropic keys should start with "sk-ant-"' });
        return;
      }

      // Ask the provider, not the key's spelling: the answer is the test.
      const outcome = await refreshModels();
      setTestResult(outcome.ok
        ? { success: true, message: `Key works · ${outcome.count} models available. Save to enable AI features.` }
        : { success: false, message: `The provider rejected this key: ${outcome.message}` });
    } catch (err) {
      setTestResult({ success: false, message: err instanceof Error ? err.message : 'Connection test failed' });
    } finally {
      setIsTesting(false);
    }
  };

  const handleModelSelect = (value: string) => {
    if (value === CUSTOM_MODEL_VALUE) {
      setCustomModel(true);
      setModel('');
      return;
    }
    setCustomModel(false);
    setModel(value);
  };

  const handleDeepModelSelect = (value: string) => {
    if (value === CUSTOM_MODEL_VALUE) {
      setCustomDeepModel(true);
      setDeepModel('');
      return;
    }
    setCustomDeepModel(false);
    setDeepModel(value);
  };

  /** Apply the provider's own cheap tier and flagship to the two lanes. */
  const handleUseSuggestedLanes = () => {
    if (suggestedLanes.quick) {
      setCustomModel(false);
      setModel(suggestedLanes.quick);
    }
    if (suggestedLanes.deep) {
      setCustomDeepModel(false);
      setDeepModel(suggestedLanes.deep);
    }
  };

  const handleSave = async () => {
    if (!apiKey.trim() || !model.trim()) return;

    setSaveStatus('saving');

    // An empty deep lane falls back to the quick model rather than to nothing:
    // a deep answer from the cheap model is still an answer.
    const deep = deepModel.trim() || model.trim();

    const config: AiProviderConfig = {
      provider,
      model: deep,
      quickModel: model.trim(),
      deepModel: deep,
      apiKey: apiKey.trim(),
      baseUrl: provider === 'openai_compatible' ? baseUrl.trim() : undefined,
      redactPii,
      temperature,
      maxTokens,
      aiEnabled,
    };

    localStorage.removeItem('platovue_ai_cleared');
    setAiConfig(config);

    if (shouldPersist) {
      try {
        // The vault remembers the general model beside the key: the deep one.
        const saved = await saveKey(provider, apiKey.trim(), saveScope, orgId, userId, { model: deep, baseUrl: baseUrl || undefined });
        if (!saved) {
          // Config is active in memory for this session, but it did not reach
          // the vault: say so instead of "Saved!". The notice stays until the
          // next save, rather than vanishing before it is read.
          clearError();
          setSaveStatus('error');
          return;
        }
      } catch (err) {
        clearError();
        console.warn('Failed to persist AI key:', err);
        setSaveStatus('error');
        return;
      }
    }

    setStorageTouched(false);
    setSaveStatus('saved');
    setTimeout(() => setSaveStatus('idle'), 3000);
  };

  /** Put every field back to what is saved (or to empty when nothing is). */
  const handleDiscard = () => {
    setProvider(aiConfig?.provider ?? DEFAULT_AI_CONFIG.provider);
    setModel(laneSeed(aiConfig, 'quick'));
    setDeepModel(laneSeed(aiConfig, 'deep'));
    setCustomModel(false);
    setCustomDeepModel(false);
    setApiKey(aiConfig?.apiKey ?? '');
    setBaseUrl(aiConfig?.baseUrl ?? '');
    setRedactPii(aiConfig?.redactPii ?? DEFAULT_AI_CONFIG.redactPii);
    setTemperature(aiConfig?.temperature ?? DEFAULT_AI_CONFIG.temperature);
    setMaxTokens(aiConfig?.maxTokens ?? DEFAULT_AI_CONFIG.maxTokens);
    setAiEnabled(aiConfig?.aiEnabled ?? DEFAULT_AI_CONFIG.aiEnabled);
    setStorageTouched(false);
    setTestResult(null);
  };

  const handleClear = async () => {
    localStorage.setItem('platovue_ai_cleared', 'true');
    sessionStorage.removeItem('platovue_ai_config');
    // Legacy slot: pre-fix builds persisted the key to localStorage.
    localStorage.removeItem('platovue_ai_config');
    setAiConfig(null);
    setApiKey('');
    setBaseUrl('');
    setTestResult(null);
    setVaultClearError(null);

    const storedKey = getEffectiveKey(provider);
    if (storedKey) {
      // A refused vault delete returns false. Clearing only the local fields
      // while the stored key survives means the key comes back on the next
      // reload, so the user has to be told rather than shown a silent success.
      let deleted = false;
      try {
        deleted = await deleteKey(provider, storedKey.scope, orgId);
      } catch (err) {
        console.warn('[AiSettingsTabV2] Failed to delete key:', err);
      }
      if (!deleted) {
        clearError();
        setVaultClearError('Cleared for this session. The saved key could not be removed from the vault — try again.');
      }
    }
  };

  // Newest first, so category headers would interleave — the category rides in
  // the second line instead, and "Latest" carries the grouping signal.
  const modelOptions = [
    ...pickerModels.map((m) => ({
      value: m.id,
      label: m.name,
      hint: [m.category, m.description, m.live ? undefined : 'not in the provider list']
        .filter(Boolean).join(' · ') || undefined,
      badge: m.latest ? <Badge tone="success">Latest</Badge> : undefined,
    })),
    { value: CUSTOM_MODEL_VALUE, label: 'Use a custom model id', hint: 'Type an id your provider accepts' },
  ];

  const quickPriceCaption = pricePerMillionCaption(model);
  const deepPriceCaption = pricePerMillionCaption(deepModel);

  const modelListCaption = liveModels
    ? `Model list checked ${formatCheckedAt(liveModels.fetchedAt)} · ${liveModels.models.length} models`
    : 'Using the built-in list';

  const isValid = apiKey.trim().length > 0
    && model.trim().length > 0
    && (provider !== 'openai_compatible' || baseUrl.trim().length > 0);
  // Why Save cannot run yet, in the words of the field that is missing.
  const blockedReason = isValid
    ? null
    : !apiKey.trim()
      ? 'Enter an API key to save.'
      : !model.trim()
        ? 'Choose a quick model, or type a custom model id, to save.'
        : 'Enter the base URL to save.';
  const existingUserKey = keyState.userKeys.get(provider);
  const existingOrgKey = keyState.orgKeys.get(provider);
  const hasStoredKey = existingUserKey || existingOrgKey;
  // The same test Ask and the So-what panel apply (useSoWhat's hasKey): a key
  // saved into the active config. Typing one into the form does not count.
  const hasKey = Boolean(aiConfig?.apiKey);
  const aiStatus = !hasKey
    ? { tone: 'warning' as const, label: 'Off · no key' }
    : aiConfig?.aiEnabled === false
      ? { tone: 'neutral' as const, label: 'Off · switched off' }
      : { tone: 'success' as const, label: `On · ${PROVIDER_LABELS[aiConfig?.provider ?? provider]}` };

  // Unsaved: the form differs from the active config (or from the defaults
  // when there is none), or where the key is kept was changed.
  const dirty = storageTouched
    || provider !== (aiConfig?.provider ?? DEFAULT_AI_CONFIG.provider)
    || model !== laneSeed(aiConfig, 'quick')
    || deepModel !== laneSeed(aiConfig, 'deep')
    || apiKey !== (aiConfig?.apiKey ?? '')
    || (provider === 'openai_compatible' && baseUrl !== (aiConfig?.baseUrl ?? ''))
    || redactPii !== (aiConfig?.redactPii ?? DEFAULT_AI_CONFIG.redactPii)
    || temperature !== (aiConfig?.temperature ?? DEFAULT_AI_CONFIG.temperature)
    || maxTokens !== (aiConfig?.maxTokens ?? DEFAULT_AI_CONFIG.maxTokens)
    || aiEnabled !== (aiConfig?.aiEnabled ?? DEFAULT_AI_CONFIG.aiEnabled);

  const redactLine = redactPii
    ? 'Candidate names are never in the data sent to a model. Recruiter and hiring manager names, emails and phone numbers in that data are replaced with placeholders. The text you type is sent as typed.'
    : 'Candidate names are never in the data sent to a model. Recruiter and hiring manager names, emails and phone numbers in that data are sent as recorded. The text you type is sent as typed.';

  return (
    <div className="space-y-6">
      {vaultClearError && <Notice tone="danger">{vaultClearError}</Notice>}
      {keyState.error && <Notice tone="danger">{keyState.error}</Notice>}

      {/* On or off. A check box, not a switch: it takes effect on Save.
          What AI does, and that it runs on your own key, is in the help. */}
      <SettingsSection
        title="AI features"
        actions={<Badge tone={aiStatus.tone}>{aiStatus.label}</Badge>}
      >
        <label htmlFor="ai-enabled" className="flex min-h-[44px] cursor-pointer items-start gap-3">
          <Checkbox
            id="ai-enabled"
            checked={aiEnabled}
            onCheckedChange={(next) => setAiEnabled(next === true)}
            className="mt-0.5"
          />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-foreground">Use AI features</span>
            {/* Only when it is off: why, or what answers instead. */}
            {(!hasKey || !aiEnabled) && (
              <span className="mt-0.5 block text-sm text-muted-foreground">
                {!hasKey
                  ? <span className="text-warning">Off until you save a key below.</span>
                  : 'Pages answer from built-in logic, with no model involved.'}
              </span>
            )}
          </span>
        </label>
        {phone && !hasKey && (
          <InAppLink tone="primary" className="ml-7 text-sm" onClick={goToKey}>Add your key</InAppLink>
        )}
      </SettingsSection>

      <SettingsSection
        title="Provider"
        actions={aiConfig ? (
          <Button
            variant="ghost"
            onClick={handleClear}
            className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            Clear config
          </Button>
        ) : undefined}
      >
        {retiredLaneModels.length > 0 && (
          <div className="mb-5 space-y-3">
            {retiredLaneModels.map((retired) => (
              <Notice key={retired} tone="warning">
                Your saved model {retired} is not offered by {PROVIDER_LABELS[provider]} any more. Choose another.
              </Notice>
            ))}
          </div>
        )}
        <div className="divide-y divide-border/60">
          <SettingsRow label="Provider" htmlFor="ai-setting-1">
            <Select
              id="ai-setting-1"
              value={provider}
              onChange={(v) => setProvider(v as AiProvider)}
              options={(Object.keys(PROVIDER_LABELS) as AiProvider[]).map((p) => ({
                value: p,
                label: `${PROVIDER_LABELS[p]}${keyState.userKeys.has(p) ? ' (your key)' : keyState.orgKeys.has(p) ? ' (org key)' : ''}`,
              }))}
            />
          </SettingsRow>

          {/* One model per assistant lane */}
          <SettingsRow label="Quick model" hint="Runs quick takes, follow-ups, chips." htmlFor="ai-setting-2">
            <Select
              id="ai-setting-2"
              value={customModel ? CUSTOM_MODEL_VALUE : model}
              onChange={handleModelSelect}
              options={modelOptions}
            />
            {customModel && (
              <Input
                id="ai-setting-model-custom"
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                placeholder="e.g., llama-3-70b-instruct"
                aria-label="Custom model id"
                {...VERBATIM_INPUT_PROPS}
                className="mt-2 tabular-nums"
              />
            )}
            {quickPriceCaption && <p className="mt-1.5 text-xs text-muted-foreground">{quickPriceCaption}</p>}
          </SettingsRow>

          <SettingsRow label="Deep model" hint="Runs Deep Dive research." htmlFor="ai-setting-2-deep">
            <Select
              id="ai-setting-2-deep"
              value={customDeepModel ? CUSTOM_MODEL_VALUE : deepModel}
              onChange={handleDeepModelSelect}
              options={modelOptions}
            />
            {customDeepModel && (
              <Input
                id="ai-setting-deep-model-custom"
                type="text"
                value={deepModel}
                onChange={(e) => setDeepModel(e.target.value)}
                placeholder="e.g., llama-3-70b-instruct"
                aria-label="Custom deep model id"
                {...VERBATIM_INPUT_PROPS}
                className="mt-2 tabular-nums"
              />
            )}
            {deepPriceCaption && <p className="mt-1.5 text-xs text-muted-foreground">{deepPriceCaption}</p>}
            {/* Under both pickers: the list feeds the Quick and Deep selects alike. */}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3">
              <p className="text-xs text-muted-foreground">{modelListCaption}</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  onClick={refreshModels}
                  disabled={!apiKey.trim()}
                  loading={modelsBusy}
                  icon={RefreshCw}
                  className="whitespace-nowrap"
                >
                  {modelsBusy ? 'Checking with provider' : 'Refresh models'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleUseSuggestedLanes}
                  disabled={!suggestedLanes.quick && !suggestedLanes.deep}
                >
                  Use suggested
                </Button>
              </div>
            </div>
            {modelsError && <p role="alert" className="mt-1.5 text-xs text-destructive">{modelsError}</p>}
          </SettingsRow>

          <SettingsRow label="API key" htmlFor="ai-setting-3">
            <div className="flex flex-col gap-2 md:flex-row">
              <Input id="ai-setting-3"
                ref={apiKeyRef}
                type={showApiKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  setTestResult(null);
                }}
                placeholder={`Enter your ${PROVIDER_LABELS[provider]} API key`}
                {...VERBATIM_INPUT_PROPS}
                // A key is a secret, not a login: no saved-password offer.
                autoComplete="off"
                leadingIcon={Key}
                className="tabular-nums"
                wrapperClassName="flex-1"
                trailingSlot={
                  <IconButton
                    onClick={() => setShowApiKey(!showApiKey)}
                    aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                    aria-pressed={showApiKey}
                  >
                    {showApiKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </IconButton>
                }
              />
              <Button
                variant="secondary"
                onClick={handleTestConnection}
                disabled={!apiKey.trim()}
                loading={isTesting}
                icon={Zap}
                className="w-full md:w-auto whitespace-nowrap"
              >
                Test
              </Button>
            </div>

            {/* Key info/status */}
            <p className="mt-1.5 text-xs">
              {testResult ? (
                <span className={testResult.success ? 'text-success' : 'text-destructive'}>
                  {testResult.success ? <Check className="w-3 h-3 inline mr-1" /> : <X className="w-3 h-3 inline mr-1" />}
                  {testResult.message}
                </span>
              ) : hasStoredKey ? (
                <span className="text-muted-foreground">
                  <Check className="w-3 h-3 inline mr-1 text-success" aria-hidden="true" />
                  Key loaded from {existingUserKey ? 'your saved keys' : 'organization'}
                </span>
              ) : (
                <span className="text-muted-foreground">
                  {/* Where this key goes when saved, read off the save choices below. */}
                  {shouldPersist
                    ? saveScope === 'org'
                      ? 'Shared with your organization when you save'
                      : 'Saved to your account (encrypted) when you save'
                    : 'Kept for this browser session only'}
                </span>
              )}
            </p>
          </SettingsRow>

          {/* Base URL for OpenAI-Compatible */}
          {provider === 'openai_compatible' && (
            <SettingsRow label="Base URL" hint="Must be on the approved host list." htmlFor="ai-setting-4">
              <Input id="ai-setting-4"
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://api.together.xyz/v1"
                {...VERBATIM_INPUT_PROPS}
                inputMode="url"
                className="tabular-nums"
              />
            </SettingsRow>
          )}
        </div>
      </SettingsSection>

      <SettingsSection title="Privacy and storage">
        <div className="space-y-4">
          <label htmlFor="ai-redact" className="flex min-h-[44px] cursor-pointer items-start gap-3">
            <Checkbox
              id="ai-redact"
              checked={redactPii}
              onCheckedChange={(next) => setRedactPii(next === true)}
              className="mt-0.5"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-foreground">Redact personal data before sending to AI</span>
              <span className={`mt-0.5 block text-sm ${redactPii ? 'text-muted-foreground' : 'text-warning'}`}>{redactLine}</span>
            </span>
          </label>

          <div>
            <label htmlFor="ai-persist" className="flex min-h-[44px] cursor-pointer items-center gap-3">
              <Checkbox
                id="ai-persist"
                checked={shouldPersist}
                onCheckedChange={(next) => choosePersist(next === true)}
              />
              <span className="text-sm font-medium text-foreground">Save API key for future sessions</span>
            </label>

            {/* Indented to the check box's label column: the choice belongs to it. */}
            {shouldPersist && (
              <div role="radiogroup" aria-label="Who can use the saved key" className="pl-7">
                <div
                  onClick={() => chooseScope('user')}
                  className="flex min-h-[44px] cursor-pointer items-center gap-2"
                >
                  <Radio
                    checked={saveScope === 'user'}
                    onChange={() => chooseScope('user')}
                    name="saveScope"
                    aria-label="Save for me only"
                  />
                  <span className="text-sm text-foreground">Save for me only</span>
                </div>
                {canManageMembers && (
                  <div
                    onClick={() => chooseScope('org')}
                    className="flex min-h-[44px] cursor-pointer items-center gap-2"
                  >
                    <Radio
                      checked={saveScope === 'org'}
                      onChange={() => chooseScope('org')}
                      name="saveScope"
                      aria-label="Share with entire organization"
                    />
                    <span className="text-sm text-foreground">Share with entire organization</span>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </SettingsSection>

      {/* Advanced: two numbers most teams never change. */}
      <section className="glass-panel px-4 md:px-6">
        <Disclosure variant="inline" summary={<span className="font-medium">Advanced settings</span>} summaryClassName="min-h-14">
          <div className="divide-y divide-border/60 border-t border-border/60 py-5">
            <SettingsRow label="Temperature" htmlFor="ai-setting-5">
              <Slider id="ai-setting-5"
                min={0}
                max={1}
                step={0.1}
                value={temperature}
                onChange={(e) => setTemperature(parseFloat(e.target.value))}
                aria-valuetext={temperature.toFixed(1)}
              />
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Precise (0)</span>
                <span className="tabular-nums text-foreground">{temperature.toFixed(1)}</span>
                <span>Creative (1)</span>
              </div>
            </SettingsRow>

            <SettingsRow label="Max output tokens" hint="From 256 to 4,096." htmlFor="ai-setting-6">
              <NumberInput id="ai-setting-6"
                value={maxTokens}
                onValueChange={setMaxTokens}
                min={256}
                max={4096}
                step={256}
                className="md:w-40"
              />
            </SettingsRow>
          </div>
        </Disclosure>
      </section>

      {/* Saving applies the config to the session first, so the form stops
          differing from it at once. The bar stays up while the key is being
          written and after a failed write, where Save is the retry. Discard
          is offered only for edits: after a failure there is nothing unsaved
          in the form to put back. */}
      <SettingsSaveBar
        dirty={dirty || saveStatus === 'saving' || saveStatus === 'error'}
        onSave={() => { void handleSave(); }}
        onDiscard={dirty ? handleDiscard : undefined}
        saving={saveStatus === 'saving'}
        error={saveStatus === 'error' ? 'Active for this session, not saved: the key did not reach your saved keys. Save again to retry.' : null}
        blockedReason={blockedReason}
        savedMessage={saveStatus === 'saved' ? 'AI settings saved.' : null}
      />
    </div>
  );
}

export default AiSettingsTabV2;
