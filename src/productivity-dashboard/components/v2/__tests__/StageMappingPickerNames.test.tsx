/**
 * Stage mapping pickers are named by a hidden label, not by the ATS stage's
 * own text as an id: real stage names carry spaces, and a space splits an
 * aria-labelledby list into ids that do not exist.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { StageMappingSettingsV2, sameStageMappings } from '../StageMappingSettingsV2';
import { CanonicalStage } from '../../../types/entities';

let mockIsMobile = false;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockIsMobile }));
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../OpenReqStageVisibilitySettings', () => ({ OpenReqStageVisibilitySettings: () => null }));
jest.mock('../../../services/analyticsService', () => ({ trackEvent: jest.fn() }));
// One stable value: the component re-reads its stages whenever the store's
// arrays change, so a fresh object per render would loop.
const mockDashboard = {
  state: {
    dataStore: {
      candidates: [
        { candidate_id: 'a', req_id: 'r', current_stage: 'Phone Screen', current_stage_entered_at: null },
        { candidate_id: 'b', req_id: 'r', current_stage: 'Application Review', current_stage_entered_at: null },
      ],
      events: [],
      requisitions: [],
      users: [],
      config: { stageMapping: { mappings: [], unmappedStages: [], isComplete: false } },
    },
  },
  updateConfig: jest.fn(),
  refreshMetrics: jest.fn(),
  aiConfig: null,
  isAiEnabled: false,
};
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => mockDashboard,
}));

it.each([false, true])('names every picker for its stage (phone layout: %s)', (phone) => {
  mockIsMobile = phone;
  render(<StageMappingSettingsV2 />);
  for (const stage of ['Phone Screen', 'Application Review']) {
    const picker = screen.getByRole('combobox', { name: `Funnel stage for ${stage}` });
    expect(picker.getAttribute('aria-labelledby')).not.toMatch(/\s/);
  }
});

describe('unsaved stage mappings', () => {
  const saved = [
    { atsStage: 'Phone Screen', canonicalStage: CanonicalStage.SCREEN },
    { atsStage: 'Application Review', canonicalStage: CanonicalStage.APPLIED },
  ];

  it('is clean when every stage maps where the saved mapping sends it, in any order', () => {
    expect(sameStageMappings([...saved].reverse(), saved)).toBe(true);
  });

  it('is dirty after a change, and clean again once the row is set back', () => {
    const changed = [saved[1], { atsStage: 'Phone Screen', canonicalStage: CanonicalStage.HM_SCREEN }];
    expect(sameStageMappings(changed, saved)).toBe(false);
    const restored = [saved[1], { atsStage: 'Phone Screen', canonicalStage: CanonicalStage.SCREEN }];
    expect(sameStageMappings(restored, saved)).toBe(true);
  });

  it('is dirty when a stage is unmapped or newly mapped', () => {
    expect(sameStageMappings([saved[0]], saved)).toBe(false);
    expect(sameStageMappings([...saved, { atsStage: 'Offer', canonicalStage: CanonicalStage.OFFER }], saved)).toBe(false);
  });

  it('opens without a save bar', () => {
    mockIsMobile = false;
    render(<StageMappingSettingsV2 />);
    expect(screen.queryByRole('button', { name: /^save/i })).toBeNull();
  });
});
