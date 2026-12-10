/**
 * OD-01: a mapping with no Hired job stage saves. Hires come from the
 * disposition and hired_at, like Rejected and Withdrew, so a missing Hired
 * stage is a line in the notice, never the reason the save is blocked.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { StageMappingSettingsV2 } from '../StageMappingSettingsV2';
import { CanonicalStage } from '../../../types/entities';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../OpenReqStageVisibilitySettings', () => ({ OpenReqStageVisibilitySettings: () => null }));
jest.mock('../../../services/analyticsService', () => ({ trackEvent: jest.fn() }));
const mockDashboard = {
  state: {
    dataStore: {
      candidates: [{ candidate_id: 'a', req_id: 'r', current_stage: 'Phone Screen', current_stage_entered_at: null }],
      events: [],
      requisitions: [],
      users: [],
      config: {
        stageMapping: {
          mappings: [
            { atsStage: 'Phone Screen', canonicalStage: CanonicalStage.SCREEN },
            { atsStage: 'HM Interview', canonicalStage: CanonicalStage.HM_SCREEN },
            { atsStage: 'Onsite', canonicalStage: CanonicalStage.ONSITE },
            { atsStage: 'Offer', canonicalStage: CanonicalStage.OFFER },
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

it('names a missing Hired stage without blocking the save', () => {
  render(<StageMappingSettingsV2 />);
  expect(screen.getByText(/No ATS stage maps to Hired\. You can still save/)).toBeTruthy();
  expect(screen.queryByText(/to save\.$/)).toBeNull();
  expect(screen.queryByText(/No ATS stage maps to Screen/)).toBeNull();
});
