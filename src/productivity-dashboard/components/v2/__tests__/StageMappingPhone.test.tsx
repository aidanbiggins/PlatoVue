/**
 * Stage mapping on a phone: the card shows one button. When AI can answer it
 * is Suggest with AI, and Match by name (which rewrites every unsaved
 * mapping) waits in the card's ⋯ with its caveat as the item's second line.
 * When AI is off, Match by name is the button, with its caveat under it and
 * where AI is turned on, in place of a greyed button.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { StageMappingSettingsV2 } from '../StageMappingSettingsV2';
import { StageSuggestionsPanel } from '../StageSuggestionsPanel';
import { CanonicalStage } from '../../../types/entities';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true }));
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../OpenReqStageVisibilitySettings', () => ({ OpenReqStageVisibilitySettings: () => null }));
jest.mock('../../../services/analyticsService', () => ({ trackEvent: jest.fn() }));

const dataStore = {
  candidates: [
    { candidate_id: 'a', req_id: 'r', current_stage: 'Phone Screen', current_stage_entered_at: null },
    { candidate_id: 'b', req_id: 'r', current_stage: 'Onsite Interview', current_stage_entered_at: null },
  ],
  events: [],
  requisitions: [],
  users: [],
  // Saved: Phone Screen as an HM screen, so matching by name changes it.
  config: { stageMapping: { mappings: [{ atsStage: 'Phone Screen', canonicalStage: 'HM_SCREEN' }], unmappedStages: [], isComplete: false } },
};
// One stable value per AI state: the component re-reads its stages whenever
// the store's arrays change, so a fresh object per render would loop.
const mockAiOff = { state: { dataStore }, updateConfig: jest.fn(), refreshMetrics: jest.fn(), aiConfig: null, isAiEnabled: false };
const mockAiOn = { ...mockAiOff, aiConfig: { provider: 'openai', apiKey: 'sk-test', model: 'gpt' }, isAiEnabled: true };
let mockAi = false;
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => (mockAi ? mockAiOn : mockAiOff) }));

const renderPage = () => render(<MemoryRouter><StageMappingSettingsV2 /></MemoryRouter>);

describe('Stage mapping on a phone', () => {
  test('AI on: Suggest with AI is the one button, Match by name is in the ⋯', async () => {
    mockAi = true;
    renderPage();
    expect(screen.getByRole('button', { name: /Suggest with AI/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Match by name/ })).toBeNull();
    fireEvent.keyDown(screen.getByRole('button', { name: 'More for ATS stage mappings' }), { key: 'ArrowDown' });
    const item = within(screen.getByRole('menu')).getByRole('menuitem', { name: 'Match by name' });
    const hint = document.getElementById(item.getAttribute('aria-describedby') as string);
    expect(hint?.textContent).toBe('Replaces every mapping with a keyword guess, no review');
    fireEvent.click(item);
    // It edits the unsaved mapping, so the save bar says so.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toBeTruthy());
  });

  test('AI off: Match by name stays visible with its caveat, and the line says where to turn AI on', () => {
    mockAi = false;
    renderPage();
    expect(screen.getByRole('button', { name: /Match by name/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Suggest with AI/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^More for/ })).toBeNull();
    expect(screen.getByText(/To get AI suggestions, turn on AI in/)).toBeTruthy();
    // Match by name's caveat stays next to the button.
    const button = screen.getByRole('button', { name: /Match by name/ });
    const line = screen.getByText(/Match by name replaces every mapping with a keyword guess, no review\./);
    expect(button.nextElementSibling).toBe(line);
    expect(screen.getByRole('button', { name: 'Settings › AI assistance' })).toBeTruthy();
  });

  test('a proposed change\'s check box is labelled by its stage, so its whole row takes the tap', () => {
    render(
      <StageSuggestionsPanel
        suggestions={[{ stage: 'Candidate Withdrew', canonical: CanonicalStage.WITHDREW, confidence: 'high', reason: 'Name says so' }]}
        inventory={[{ stage: 'Candidate Withdrew', candidatesNow: 3, eventsSeen: 3, current: null }]}
        unanswered={[]}
        onApply={jest.fn()}
        onDismiss={jest.fn()}
      />,
    );
    const box = screen.getByRole('checkbox', { name: 'Apply change for Candidate Withdrew' });
    const row = box.closest('label') as HTMLElement;
    expect(row.className).toContain('min-h-[44px]');
    expect(row.textContent).toContain('Candidate Withdrew');
    // Said once: the label is the stage's name on a phone.
    expect(screen.getAllByText('Candidate Withdrew')).toHaveLength(1);
  });
});
