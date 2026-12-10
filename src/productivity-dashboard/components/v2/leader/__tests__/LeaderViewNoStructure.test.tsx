/**
 * Leader View with no published org structure: there is no leader to choose,
 * so the subtitle names the scope without telling the reader to pick one,
 * and the notice carries the one way to fix it.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import LeaderViewV2 from '../LeaderViewV2';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { BUTTON } from '../../../common/buttonStyles';

const mockState = { isLoading: false, filters: { dateRange: { startDate: new Date('2026-06-01'), endDate: new Date('2026-09-29') } }, dataStore: { requisitions: [], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: null } };
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: mockState }) }));
jest.mock('../../../../hooks/useOrgStructure', () => ({ useOrgStructure: () => ({ orgId: 'org-1', loading: false, error: null, version: null }) }));
const mockAuth = { currentOrg: { id: 'org-1', name: 'Org' }, canManageMembers: true };
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (name: string) => name, isMasked: false }) }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../../exec-brief/ShareReportButton', () => ({ ShareReportButton: () => null }));
jest.mock('../../../../services/reportShareService', () => ({ createLeaderViewShare: jest.fn(), liveShareAllowed: () => false, LEADER_VIEW_KIND: 'leader-view' }));

it('names the scope, and offers the org structure set-up as the way to scope it', () => {
  render(
    <MemoryRouter initialEntries={['/leader']}>
      <Routes>
        <Route path="/leader" element={<LeaderViewV2 />} />
        <Route path="/settings/org-structure" element={<p>Org structure settings</p>} />
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.queryByText(/choose a leader in the Hiring manager filter/)).toBeNull();
  expect(screen.getByText(/Publish an org structure to scope this page/)).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Set up org structure' }));
  expect(screen.getByText('Org structure settings')).not.toBeNull();
});

it('says who it covers on the scope line, and makes the set-up the primary action', () => {
  render(
    <MemoryRouter initialEntries={['/leader']}>
      <Routes>
        <Route path="/leader" element={<LeaderViewV2 />} />
      </Routes>
    </MemoryRouter>,
  );
  expect(screen.getByText('Scope: Whole workspace')).not.toBeNull();
  const setUp = screen.getByRole('button', { name: 'Set up org structure' });
  // The primary variant's own token (the rest of BUTTON.primary is the shared base).
  const primaryOnly = BUTTON.primary.split(/\s+/).filter(t => t && !BUTTON.secondary.split(/\s+/).includes(t));
  expect(primaryOnly.length).toBeGreaterThan(0);
  for (const token of primaryOnly) expect(setUp.className.split(/\s+/)).toContain(token);
});

it('tells a member who publishes the org structure instead of a button to an admin page', () => {
  // ia-19: Settings › Org structure is admin-only, so a member's button led to "Admins manage these settings".
  mockAuth.canManageMembers = false;
  try {
    render(
      <MemoryRouter initialEntries={['/leader']}>
        <Routes>
          <Route path="/leader" element={<LeaderViewV2 />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.queryByRole('button', { name: 'Set up org structure' })).toBeNull();
    expect(screen.getByText(/An organization admin publishes the org structure in Settings › Org structure/)).not.toBeNull();
    // The Funnel report is built from the structure and set up by admins: no related link for a member.
    fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
    expect(screen.queryByRole('menuitem', { name: /Funnel report/ })).toBeNull();
    expect(screen.getByRole('menuitem', { name: /Open req status/ })).not.toBeNull();
  } finally {
    mockAuth.canManageMembers = true;
  }
});
