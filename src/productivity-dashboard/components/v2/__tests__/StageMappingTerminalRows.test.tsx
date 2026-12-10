/**
 * settings-07: Rejected and Withdrew come from the disposition, not from a job
 * stage, so a row that is (or maps to) one reads "Outcome · from disposition"
 * and is not counted as unmapped, the same rule validateStageMappingCompleteness
 * applies. The mapping that is saved does not change.
 */
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { StageMappingSettingsV2 } from '../StageMappingSettingsV2';
import { CanonicalStage } from '../../../types/entities';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../OpenReqStageVisibilitySettings', () => ({ OpenReqStageVisibilitySettings: () => null }));
jest.mock('../../../services/analyticsService', () => ({ trackEvent: jest.fn() }));

const cand = (id: string, stage: string) => ({ candidate_id: id, req_id: 'r', current_stage: stage, current_stage_entered_at: null });
const mockDashboard = {
  state: {
    dataStore: {
      candidates: [cand('a', 'Phone Screen'), cand('b', 'Withdrawn'), cand('c', 'Declined by us'), cand('d', 'Mystery Stage')],
      events: [],
      requisitions: [],
      users: [],
      config: {
        stageMapping: {
          mappings: [
            { atsStage: 'Phone Screen', canonicalStage: CanonicalStage.SCREEN },
            { atsStage: 'Declined by us', canonicalStage: CanonicalStage.REJECTED },
          ],
          unmappedStages: [],
          isComplete: false,
        },
      },
    },
  },
  updateConfig: jest.fn(),
  refreshMetrics: jest.fn(),
  aiConfig: null,
  isAiEnabled: false,
};
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => mockDashboard }));

it('shows terminal rows as outcomes and leaves them out of the unmapped count', () => {
  render(<StageMappingSettingsV2 />);
  // 'Withdrawn' (unmapped, named for the outcome) and 'Declined by us' (mapped to Rejected).
  expect(screen.getAllByText('Outcome · from disposition')).toHaveLength(2);
  // Only 'Mystery Stage' is unmapped.
  expect(screen.getAllByText('Unmapped')).toHaveLength(1);
  const unmappedTile = screen.getByRole('button', { name: /unmapped$/ });
  expect(unmappedTile.textContent).toBe('1unmapped');
});

it('names the AI settings page in the turn-on-AI line', () => {
  render(<StageMappingSettingsV2 />);
  expect(screen.getByText(/turn on AI in/)).toBeTruthy();
});

it('offers outcome stages as a suggestion the admin applies, never applied silently', () => {
  render(<StageMappingSettingsV2 />);
  // 'Withdrawn' is unmapped and named for the outcome; the unmapped count is unchanged.
  const region = screen.getByRole('region', { name: 'Outcome stage suggestions' });
  expect(region.textContent).toContain('Withdrawn');
  expect(screen.getAllByText('Unmapped')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: /Apply 1 change/ }));
  expect(screen.queryByRole('region', { name: 'Outcome stage suggestions' })).toBeNull();
});
