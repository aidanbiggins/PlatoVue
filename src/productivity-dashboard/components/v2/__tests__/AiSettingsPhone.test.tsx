/**
 * AI assistance on a phone: the key box is a screen and a half below "Off
 * until you save a key below", so that line carries an "Add your key" jump
 * that scrolls to the box and puts the cursor in it.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { AiSettingsTabV2 } from '../AiSettingsTabV2';
import { AiKeyState, AiProviderConfig } from '../../../types/aiTypes';

const mockPhone = jest.fn();
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone() }));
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

const WITH_KEY: AiProviderConfig = {
  provider: 'openai',
  model: 'gpt-5.2',
  apiKey: 'sk-test-key',
  redactPii: true,
  temperature: 0.7,
  maxTokens: 4096,
  aiEnabled: true,
};

function setup(aiConfig: AiProviderConfig | null) {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useAuth } = require('../../../../contexts/AuthContext');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useAi } = require('../../../contexts/AiContext');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useAiKeys } = require('../../../hooks/useAiVault');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  require('../../../services/aiService').listModels.mockResolvedValue({ models: [] });
  useAuth.mockReturnValue({ user: { id: 'u1' }, currentOrg: { id: 'o1' }, canManageMembers: false });
  useAi.mockReturnValue({ aiConfig, setAiConfig: jest.fn(), isAiEnabled: Boolean(aiConfig), toggleAiEnabled: jest.fn() });
  // One stable object: `getEffectiveKey` is an effect dependency.
  const keys = {
    keyState: EMPTY_KEY_STATE,
    loadKeys: jest.fn().mockResolvedValue(undefined),
    saveKey: jest.fn().mockResolvedValue(true),
    deleteKey: jest.fn().mockResolvedValue(true),
    getEffectiveKey: jest.fn().mockReturnValue(null),
    clearError: jest.fn(),
  };
  useAiKeys.mockReturnValue(keys);
}

beforeEach(() => localStorage.clear());

describe('AI assistance: Add your key', () => {
  test('a phone with no key jumps to the API key box and focuses it', () => {
    mockPhone.mockReturnValue(true);
    setup(null);
    const scrolled = jest.fn();
    Element.prototype.scrollIntoView = scrolled;
    render(<AiSettingsTabV2 />);
    expect(screen.getByText('Off until you save a key below.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add your key' }));
    const box = document.getElementById('ai-setting-3');
    expect(scrolled).toHaveBeenCalledWith({ block: 'center' });
    expect(document.activeElement).toBe(box);
  });

  test('no jump once a key is saved, and none from 768px up', () => {
    mockPhone.mockReturnValue(true);
    setup(WITH_KEY);
    const { unmount } = render(<AiSettingsTabV2 />);
    expect(screen.queryByRole('button', { name: 'Add your key' })).toBeNull();
    unmount();
    mockPhone.mockReturnValue(false);
    setup(null);
    render(<AiSettingsTabV2 />);
    expect(screen.getByText('Off until you save a key below.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add your key' })).toBeNull();
  });
});
