// settings-02: Data health says when a funnel stage has no ATS stage mapped to
// it, by the rule Stage mapping warns with, and admins get the way there.
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { StageMappingGapNotice } from '../StageMappingGapNotice';
import { missingFunnelStageMappings } from '../../../services/stageNormalization';
import { CanonicalStage, type Candidate } from '../../../types';

const mockAuth = { canManageMembers: true };
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => mockAuth }));

const cand = (stage: string) => ({ candidate_id: stage, current_stage: stage } as unknown as Candidate);

describe('missingFunnelStageMappings', () => {
  it('reads the saved mapping, else the name match, and never lists Hired', () => {
    expect(missingFunnelStageMappings([], [], [])).toEqual([]);
    const saved = [
      { atsStage: 'Phone', canonicalStage: CanonicalStage.SCREEN },
      { atsStage: 'Panel', canonicalStage: CanonicalStage.ONSITE },
    ];
    expect(missingFunnelStageMappings(saved, [cand('Phone')], [])).toEqual([CanonicalStage.HM_SCREEN, CanonicalStage.OFFER]);
  });

  it('counts a stage in the data already named for the missing funnel stage', () => {
    const saved = [
      { atsStage: 'Phone', canonicalStage: CanonicalStage.SCREEN },
      { atsStage: 'Panel', canonicalStage: CanonicalStage.ONSITE },
    ];
    expect(missingFunnelStageMappings(saved, [cand('Phone'), cand('OFFER')], [])).toEqual([CanonicalStage.HM_SCREEN]);
  });
});

describe('StageMappingGapNotice', () => {
  const saved = [{ atsStage: 'Phone', canonicalStage: CanonicalStage.SCREEN }, { atsStage: 'Panel', canonicalStage: CanonicalStage.ONSITE }];
  const renderIt = () => render(
    <MemoryRouter initialEntries={['/diagnose/data-health']}>
      <Routes>
        <Route path="/diagnose/data-health" element={<StageMappingGapNotice savedMappings={saved} candidates={[cand('Phone')]} events={[]} />} />
        <Route path="/settings/stage-mapping" element={<p>Stage mapping page</p>} />
      </Routes>
    </MemoryRouter>,
  );
  afterEach(() => { mockAuth.canManageMembers = true; });

  it('names the stages and opens Stage mapping for an admin', () => {
    renderIt();
    expect(screen.getByText('No ATS stage maps to HM screen and Offer')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings › Stage mapping' }));
    expect(screen.getByText('Stage mapping page')).toBeTruthy();
  });

  it('gives a member the sentence without a link to an admin page', () => {
    mockAuth.canManageMembers = false;
    renderIt();
    expect(screen.getByText('No ATS stage maps to HM screen and Offer')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Open Settings › Stage mapping' })).toBeNull();
  });

  it('renders nothing when every funnel stage is mapped', () => {
    const full = [CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE, CanonicalStage.OFFER].map((stage, i) => ({ atsStage: `S${i}`, canonicalStage: stage }));
    const { container } = render(<StageMappingGapNotice savedMappings={full} candidates={[cand('S0')]} events={[]} />);
    expect(container.textContent).toBe('');
  });
});
