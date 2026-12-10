// AI Settings — live model list.
//
// The picker used to read a hardcoded catalog. These tests pin the behaviour
// that keeps it current: a refresh that asks the provider, a caption that says
// when the list was checked, the "Latest" mark per family, the warning for a
// model the provider no longer offers, and the custom-id escape hatch.

import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AiSettingsTabV2 } from '../AiSettingsTabV2';
import { AiKeyState, AiProviderConfig } from '../../../types/aiTypes';
import { writeCachedModels } from '../../../services/modelCatalog';

jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../../contexts/AiContext', () => ({ useAi: jest.fn() }));
jest.mock('../../../hooks/useAiVault', () => ({ useAiKeys: jest.fn() }));
jest.mock('../../../services/aiService', () => ({ listModels: jest.fn() }));

const EMPTY_KEY_STATE: AiKeyState = {
  isLoading: false,
  error: null,
  userKeys: new Map(),
  orgKeys: new Map(),
  userProviders: [],
  orgProviders: [],
};

const CONFIG: AiProviderConfig = {
  provider: 'openai',
  model: 'gpt-5.2',
  apiKey: 'sk-test-key',
  redactPii: true,
  temperature: 0.7,
  maxTokens: 4096,
  aiEnabled: true,
};

let setAiConfig: jest.Mock;
let saveKey: jest.Mock;

/**
 * A cache entry has to be inside the 24h TTL to be read back, so cached-list
 * fixtures are dated relative to now — a hardcoded date silently goes stale and
 * the test fails a day later for no reason of its own.
 */
function justChecked(): string {
  return new Date(Date.now() - 60_000).toISOString();
}

function mockListModels() {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require('../../../services/aiService').listModels as jest.Mock;
}

function setup(aiConfig: AiProviderConfig | null) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useAuth } = require('../../../../contexts/AuthContext');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useAi } = require('../../../contexts/AiContext');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useAiKeys } = require('../../../hooks/useAiVault');

  setAiConfig = jest.fn();
  saveKey = jest.fn().mockResolvedValue(true);

  useAuth.mockReturnValue({ user: { id: 'u1' }, currentOrg: { id: 'o1' }, canManageMembers: false });
  useAi.mockReturnValue({ aiConfig, setAiConfig, isAiEnabled: Boolean(aiConfig), toggleAiEnabled: jest.fn() });
  // One stable object: `getEffectiveKey` is an effect dependency.
  const keys = {
    keyState: EMPTY_KEY_STATE,
    loadKeys: jest.fn().mockResolvedValue(undefined),
    saveKey,
    deleteKey: jest.fn().mockResolvedValue(true),
    getEffectiveKey: jest.fn().mockReturnValue(null),
    clearError: jest.fn(),
  };
  useAiKeys.mockReturnValue(keys);
}

/** Open a lane's picker listbox. `ai-setting-2` is the quick lane. */
async function openPicker(id: string): Promise<HTMLElement> {
  const trigger = document.getElementById(id) as HTMLElement;
  await act(async () => { fireEvent.click(trigger); });
  return screen.getByRole('listbox');
}

async function openModelPicker(): Promise<HTMLElement> {
  return openPicker('ai-setting-2');
}

/** What a lane's trigger currently shows. */
function triggerText(id: string): string {
  return (document.getElementById(id) as HTMLElement).textContent ?? '';
}

beforeEach(() => {
  localStorage.clear();
  mockListModels().mockResolvedValue({
    models: [
      { id: 'gpt-5.4', createdAt: '2026-08-01T00:00:00.000Z', family: 'gpt-5' },
      { id: 'gpt-5.2', createdAt: '2026-06-01T00:00:00.000Z', family: 'gpt-5' },
      { id: 'o4-mini', createdAt: '2026-03-01T00:00:00.000Z', family: 'o4' },
    ],
    fetchedAt: '2026-09-12T10:00:00.000Z',
  });
});

it('says it is using the built-in list until someone refreshes with a key', () => {
  setup(null);
  render(<AiSettingsTabV2 />);
  expect(screen.getByText('Using the built-in list')).toBeTruthy();
});

it('disables Refresh models until there is a key to ask with', () => {
  setup(null);
  render(<AiSettingsTabV2 />);
  const refresh = screen.getByRole('button', { name: /Refresh models/ }) as HTMLButtonElement;
  expect(refresh.disabled).toBe(true);

  fireEvent.change(screen.getByPlaceholderText('Enter your OpenAI API key'), { target: { value: 'sk-abc' } });
  expect((screen.getByRole('button', { name: /Refresh models/ }) as HTMLButtonElement).disabled).toBe(false);
});

it('refreshes the list from the provider and shows what came back', async () => {
  setup(CONFIG);
  render(<AiSettingsTabV2 />);

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Refresh models/ })); });

  expect(mockListModels()).toHaveBeenCalledWith('openai', { apiKey: 'sk-test-key', baseUrl: undefined });
  await waitFor(() => expect(screen.getByText(/Model list checked .* · 3 models/)).toBeTruthy());

  const listbox = await openModelPicker();
  // The provider's list replaces the built-in one.
  expect(within(listbox).getByText('gpt-5.4')).toBeTruthy();
  expect(within(listbox).getByText('o4-mini')).toBeTruthy();
  expect(within(listbox).queryByText('GPT-4 Turbo')).toBeNull();
  // A known id keeps its friendly name.
  expect(within(listbox).getByText('GPT-5.2')).toBeTruthy();
});

it('marks only the newest model of each family as Latest', async () => {
  setup(CONFIG);
  render(<AiSettingsTabV2 />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Refresh models/ })); });

  const listbox = await openModelPicker();
  const latest = within(listbox).getAllByText('Latest');
  expect(latest).toHaveLength(2);
  const rows = within(listbox).getAllByRole('option').filter(row => within(row).queryByText('Latest'));
  expect(rows.map(row => row.textContent?.includes('gpt-5.4'))).toEqual([true, false]);
  expect(rows[1].textContent).toContain('o4-mini');
});

it('reports a refresh failure instead of pretending the list is current', async () => {
  setup(CONFIG);
  mockListModels().mockResolvedValue({
    models: [],
    fetchedAt: null,
    error: { code: 'invalid_api_key', message: 'Incorrect API key', retryable: false },
  });
  render(<AiSettingsTabV2 />);

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Refresh models/ })); });

  await waitFor(() => expect(screen.getByText('Incorrect API key')).toBeTruthy());
  // The caption still admits the list is the built-in one.
  expect(screen.queryByText(/Model list checked/)).toBeNull();
});

it('warns when the saved model is no longer offered by the provider', async () => {
  writeCachedModels('openai', {
    models: [{ id: 'gpt-5.4', createdAt: '2026-08-01T00:00:00.000Z' }],
    fetchedAt: new Date().toISOString(),
  });
  setup({ ...CONFIG, model: 'gpt-4-32k' });
  render(<AiSettingsTabV2 />);

  expect(screen.getByText(/Your saved model gpt-4-32k is not offered by OpenAI any more\. Choose another\./)).toBeTruthy();

  // It stays selectable so the trigger still shows what is saved.
  const listbox = await openModelPicker();
  expect(within(listbox).getByText('GPT-4 32k')).toBeTruthy();
});

it('does not warn from the built-in list alone', () => {
  setup({ ...CONFIG, model: 'some-model-we-never-heard-of' });
  render(<AiSettingsTabV2 />);
  expect(screen.queryByText(/is not offered by/)).toBeNull();
});

it('saves a custom model id typed by the user', async () => {
  setup(CONFIG);
  render(<AiSettingsTabV2 />);

  const listbox = await openModelPicker();
  await act(async () => { fireEvent.click(within(listbox).getByText('Use a custom model id')); });

  // An empty custom id is not savable.
  expect((screen.getByRole('button', { name: /Save changes/ }) as HTMLButtonElement).disabled).toBe(true);

  fireEvent.change(screen.getByLabelText('Custom model id'), { target: { value: ' my-private-model ' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Save changes/ })); });

  await waitFor(() => expect(setAiConfig).toHaveBeenCalled());
  // The custom id is the quick lane's; the general model stays the deep one.
  expect(setAiConfig.mock.calls[0][0]).toMatchObject({ quickModel: 'my-private-model', model: 'gpt-5.2', deepModel: 'gpt-5.2' });
  expect(saveKey.mock.calls[0][5]).toMatchObject({ model: 'gpt-5.2' });
});

it('refreshes the list right after a successful key test', async () => {
  setup(CONFIG);
  render(<AiSettingsTabV2 />);

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Test$/ })); });

  expect(mockListModels()).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(screen.getByText(/Model list checked .* · 3 models/)).toBeTruthy());
  // The provider answered, so the test says so — not merely that the key is spelled right.
  expect(screen.getByText(/Key works · 3 models available/)).toBeTruthy();
});

it('reports the provider\'s rejection when a well-formed key is dead', async () => {
  setup(CONFIG);
  mockListModels().mockResolvedValue({
    models: [],
    fetchedAt: null,
    error: { code: 'invalid_api_key', message: 'Incorrect API key provided', retryable: false },
  });
  render(<AiSettingsTabV2 />);

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Test$/ })); });

  await waitFor(() => expect(screen.getByText(/The provider rejected this key: Incorrect API key provided/)).toBeTruthy());
  expect(screen.queryByText(/Key format looks valid/)).toBeNull();
});

it('does not ask the provider when the key format is wrong', async () => {
  setup({ ...CONFIG, apiKey: 'not-a-key' });
  render(<AiSettingsTabV2 />);

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Test$/ })); });

  expect(mockListModels()).not.toHaveBeenCalled();
  expect(screen.getByText('OpenAI keys should start with "sk-"')).toBeTruthy();
});

it('switches to the new provider newest model, and its live list, on a provider change', async () => {
  writeCachedModels('anthropic', {
    models: [{ id: 'claude-opus-6', displayName: 'Claude Opus 6', createdAt: '2026-09-01T00:00:00.000Z' }],
    fetchedAt: justChecked(),
  });
  setup(CONFIG);
  render(<AiSettingsTabV2 />);

  const providerTrigger = document.getElementById('ai-setting-1') as HTMLElement;
  await act(async () => { fireEvent.click(providerTrigger); });
  await act(async () => { fireEvent.click(within(screen.getByRole('listbox')).getByText('Anthropic')); });

  // Anthropic's cached live list wins over the built-in Claude 5 catalog.
  expect((document.getElementById('ai-setting-2') as HTMLElement).textContent).toContain('Claude Opus 6');
  expect(screen.getByText(/Model list checked .* · 1 models/)).toBeTruthy();
});

it('falls back to the newest built-in model when the new provider has no cached list', async () => {
  setup(CONFIG);
  render(<AiSettingsTabV2 />);

  const providerTrigger = document.getElementById('ai-setting-1') as HTMLElement;
  await act(async () => { fireEvent.click(providerTrigger); });
  await act(async () => { fireEvent.click(within(screen.getByRole('listbox')).getByText('Anthropic')); });

  expect((document.getElementById('ai-setting-2') as HTMLElement).textContent).toContain('Claude Fable 5.1');
});

it('reuses the cached list on mount without calling the provider', () => {
  writeCachedModels('openai', {
    models: [{ id: 'gpt-5.4', displayName: 'gpt-5.4', createdAt: '2026-08-01T00:00:00.000Z' }],
    fetchedAt: justChecked(),
  });
  setup(CONFIG);
  render(<AiSettingsTabV2 />);

  expect(screen.getByText(/Model list checked .* · 1 models/)).toBeTruthy();
  expect(mockListModels()).not.toHaveBeenCalled();
});

// ---- two lanes --------------------------------------------------------------
//
// The assistant sends small work to a cheap model and research to a flagship,
// so settings offers one picker per lane. `model` stays the quick lane's model
// so every caller that knows only `config.model` keeps working.

it('offers a model per lane, both fed by the same live list', async () => {
  setup(CONFIG);
  render(<AiSettingsTabV2 />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Refresh models/ })); });

  expect(screen.getByText(/Quick model/)).toBeTruthy();
  expect(screen.getByText(/takes, follow-ups, chips/)).toBeTruthy();
  expect(screen.getByText(/Deep model/)).toBeTruthy();
  expect(screen.getByText(/Deep Dive research/)).toBeTruthy();

  const deep = await openPicker('ai-setting-2-deep');
  expect(within(deep).getByText('gpt-5.4')).toBeTruthy();
  expect(within(deep).getByText('o4-mini')).toBeTruthy();
  // The same per-family Latest marks as the quick picker.
  expect(within(deep).getAllByText('Latest')).toHaveLength(2);
  expect(within(deep).getByText('Use a custom model id')).toBeTruthy();
});

it('seeds the lanes the way they run: the cheap tier for quick, the general model for deep', () => {
  setup(CONFIG);
  render(<AiSettingsTabV2 />);
  expect(triggerText('ai-setting-2')).toContain('o3-mini');
  expect(triggerText('ai-setting-2-deep')).toContain('GPT-5.2');
});

it('puts the model stored beside a vault key in the deep lane, never the quick one', () => {
  // The org saved gpt-6-astra with its key before the lanes existed. That is
  // the trusted model: research runs on it; the quick lane keeps the cheap tier.
  setup(CONFIG);
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useAiKeys } = require('../../../hooks/useAiVault');
  const keys = useAiKeys();
  keys.getEffectiveKey.mockReturnValue({ apiKey: 'sk-stored', model: 'gpt-6-astra' });
  render(<AiSettingsTabV2 />);
  expect(triggerText('ai-setting-2-deep')).toContain('gpt-6-astra');
  expect(triggerText('ai-setting-2')).toContain('o3-mini');
});

it('restores each lane from the saved lane models', () => {
  setup({ ...CONFIG, model: 'gpt-4o', quickModel: 'gpt-4o-mini', deepModel: 'gpt-5.2' });
  render(<AiSettingsTabV2 />);
  expect(triggerText('ai-setting-2')).toContain('GPT-4o Mini');
  expect(triggerText('ai-setting-2-deep')).toContain('GPT-5.2');
});

it('Use suggested puts the cheap tier in quick and the flagship in deep', async () => {
  setup(CONFIG);
  render(<AiSettingsTabV2 />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Refresh models/ })); });
  await waitFor(() => expect(screen.getByText(/Model list checked/)).toBeTruthy());

  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Use suggested/ })); });

  expect(triggerText('ai-setting-2')).toContain('o4-mini');
  expect(triggerText('ai-setting-2-deep')).toContain('gpt-5.4');
});

it('shows an approximate price per million tokens under each lane', () => {
  setup({ ...CONFIG, quickModel: 'gpt-4o-mini', deepModel: 'gpt-5.2' });
  render(<AiSettingsTabV2 />);
  // Cheap tier and flagship are priced apart, and both carry the ≈.
  expect(screen.getByText(/≈\$0\.15 in \/ \$0\.6 out per million tokens/)).toBeTruthy();
  expect(screen.getByText(/≈\$1\.25 in \/ \$10 out per million tokens/)).toBeTruthy();
});

it('admits it has no price for an id the table does not carry', async () => {
  setup(CONFIG);
  render(<AiSettingsTabV2 />);

  const listbox = await openPicker('ai-setting-2-deep');
  await act(async () => { fireEvent.click(within(listbox).getByText('Use a custom model id')); });
  fireEvent.change(screen.getByLabelText('Custom deep model id'), { target: { value: 'my-private-model' } });

  expect(screen.getByText('No published price on file for this model id')).toBeTruthy();
});

it('saves both lanes, with the general model kept equal to the quick one', async () => {
  setup(CONFIG);
  render(<AiSettingsTabV2 />);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Refresh models/ })); });

  const deep = await openPicker('ai-setting-2-deep');
  await act(async () => { fireEvent.click(within(deep).getByText('gpt-5.4')); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Save changes/ })); });

  await waitFor(() => expect(setAiConfig).toHaveBeenCalled());
  // The quick picker was seeded with the cheap tier the lane runs on; the deep
  // model doubles as the general default every other AI feature reads.
  expect(setAiConfig.mock.calls[0][0]).toMatchObject({
    model: 'gpt-5.4',
    quickModel: 'o3-mini',
    deepModel: 'gpt-5.4',
  });
});

it('falls the deep lane back to the quick model rather than saving nothing', async () => {
  setup(CONFIG);
  render(<AiSettingsTabV2 />);

  const deep = await openPicker('ai-setting-2-deep');
  await act(async () => { fireEvent.click(within(deep).getByText('Use a custom model id')); });
  // The deep id is now empty, but the quick lane is still valid, so Save works.
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Save changes/ })); });

  await waitFor(() => expect(setAiConfig).toHaveBeenCalled());
  expect(setAiConfig.mock.calls[0][0]).toMatchObject({ model: 'o3-mini', quickModel: 'o3-mini', deepModel: 'o3-mini' });
});

it('takes a custom id in the deep lane and saves it', async () => {
  setup(CONFIG);
  render(<AiSettingsTabV2 />);

  const deep = await openPicker('ai-setting-2-deep');
  await act(async () => { fireEvent.click(within(deep).getByText('Use a custom model id')); });
  fireEvent.change(screen.getByLabelText('Custom deep model id'), { target: { value: ' my-deep-model ' } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Save changes/ })); });

  await waitFor(() => expect(setAiConfig).toHaveBeenCalled());
  expect(setAiConfig.mock.calls[0][0]).toMatchObject({ model: 'my-deep-model', deepModel: 'my-deep-model' });
});

it('warns once when both lanes name the same retired model', () => {
  writeCachedModels('openai', {
    models: [{ id: 'gpt-5.4', createdAt: '2026-08-01T00:00:00.000Z' }],
    fetchedAt: new Date().toISOString(),
  });
  setup({ ...CONFIG, model: 'gpt-4-32k', quickModel: 'gpt-4-32k', deepModel: 'gpt-4-32k' });
  render(<AiSettingsTabV2 />);
  expect(screen.getAllByText(/is not offered by OpenAI any more/)).toHaveLength(1);
});

it('warns about each lane when the lanes name different retired models', () => {
  writeCachedModels('openai', {
    models: [{ id: 'gpt-5.4', createdAt: '2026-08-01T00:00:00.000Z' }],
    fetchedAt: new Date().toISOString(),
  });
  setup({ ...CONFIG, quickModel: 'gpt-4o-mini', deepModel: 'gpt-4-32k' });
  render(<AiSettingsTabV2 />);
  expect(screen.getByText(/Your saved model gpt-4o-mini is not offered/)).toBeTruthy();
  expect(screen.getByText(/Your saved model gpt-4-32k is not offered/)).toBeTruthy();
});

it('says AI is off until a key is saved, and badges the section with the same hasKey Ask reads', () => {
  setup(null);
  const { unmount } = render(<AiSettingsTabV2 />);
  expect(screen.getByText('Off until you save a key below.')).toBeTruthy();
  expect(screen.getByText('Off · no key')).toBeTruthy();
  unmount();

  setup(CONFIG);
  render(<AiSettingsTabV2 />);
  expect(screen.queryByText('Off until you save a key below.')).toBeNull();
  expect(screen.getByText('On · OpenAI')).toBeTruthy();
});
