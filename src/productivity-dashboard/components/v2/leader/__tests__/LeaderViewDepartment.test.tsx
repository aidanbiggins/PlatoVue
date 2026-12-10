/**
 * Leader View for one department (?dept=, routes/entityPaths departmentPath):
 * the roles whose department is that one, grouped as the Teams table groups
 * them, inside the master filters; the header names it (Department) with the
 * way back to the whole view, and a link sent from here carries the same scope. A
 * department no role has, or one the filters leave out, says why instead.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import LeaderViewV2 from '../LeaderViewV2';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { RequisitionStatus, type Requisition } from '../../../../types/entities';
import type { MetricFilters } from '../../../../types/metrics';
import type { LeaderViewPack } from '../../../../services/leaderViewService';

const req = (id: string, bu: string | null): Requisition => ({
  req_id: id, req_title: `Role ${id}`, status: RequisitionStatus.Open, recruiter_id: 'rec-1', hiring_manager_id: 'hm-1', business_unit: bu, opened_at: new Date('2026-09-01'),
} as Requisition);
const baseFilters: MetricFilters = { dateRange: { startDate: new Date('2026-06-01'), endDate: new Date('2026-10-29') }, useWeighted: false, normalizeByLoad: false };
const mockState = {
  isLoading: false,
  filters: baseFilters,
  dataStore: { requisitions: [req('r1', 'Sales'), req('r2', 'Eng'), req('r3', null), req('r4', 'Sales ')], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: null },
};
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: mockState }) }));
jest.mock('../../../../hooks/dashboardContextObject', () => ({ useMemberAccess: jest.fn() }));
jest.mock('../../../../hooks/useOrgStructure', () => ({ useOrgStructure: () => ({ orgId: 'org-1', loading: false, error: null, version: null }) }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1', name: 'Org' }, canManageMembers: true }) }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (name: string) => name, isMasked: false }) }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
let mockShare: { create: (days: number, mode: string) => unknown } | null = null;
jest.mock('../../exec-brief/ShareReportButton', () => ({ ShareReportButton: ({ share }: { share: { create: (days: number, mode: string) => unknown } }) => { mockShare = share; return null; } }));
jest.mock('../../../../services/reportShareService', () => ({ createLeaderViewShare: jest.fn(), liveShareAllowed: () => false, LEADER_VIEW_KIND: 'leader-view' }));
// The report itself is Leader View's own; here, which roles it was handed.
jest.mock('../LeaderViewReport', () => ({ LeaderViewReport: ({ pack }: { pack: LeaderViewPack }) => <p>{`roles: ${pack.roles.map(role => role.reqId).sort().join(',')}`}</p> }));

const { useMemberAccess } = jest.requireMock('../../../../hooks/dashboardContextObject') as { useMemberAccess: jest.Mock };
const { createLeaderViewShare } = jest.requireMock('../../../../services/reportShareService') as { createLeaderViewShare: jest.Mock };

let search = '';
function Probe() { search = useLocation().search; return null; }
function renderAt(query: string) {
  return render(
    <MemoryRouter initialEntries={[`/leader${query}`]}>
      <Routes><Route path="/leader" element={<><LeaderViewV2 /><Probe /></>} /></Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  mockState.filters = baseFilters;
  mockShare = null;
  useMemberAccess.mockReturnValue(null);
});

describe('Leader View for one department', () => {
  it('shows the department\'s roles (its business unit, as the Teams table trims it), names it, and goes back to the whole view', () => {
    renderAt('?dept=Sales');
    expect(screen.getByText('roles: r1,r4')).toBeTruthy();
    // A labelled fact, not a grey "Scope:" line.
    expect(screen.getByText('Department', { selector: 'dt' }).nextElementSibling?.textContent).toBe('Sales');
    expect(screen.queryByText('Scope: Sales')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Whole view' }));
    expect(new URLSearchParams(search).has('dept')).toBe(false);
    expect(screen.getByText('roles: r1,r2,r3,r4')).toBeTruthy();
    expect(screen.getByText('Scope: Whole workspace')).toBeTruthy();
  });

  it('reads "No department recorded" as the roles with none, as the Teams table does', () => {
    renderAt(`?dept=${encodeURIComponent('No department recorded')}`);
    expect(screen.getByText('roles: r3')).toBeTruthy();
  });

  it('sends a link with the department as its scope', () => {
    renderAt('?dept=Sales');
    mockShare!.create(7, 'snapshot');
    const args = createLeaderViewShare.mock.calls[0][0];
    expect(args.scope.filters.businessUnits).toEqual(['Sales', 'Sales ']);
    expect(args.pack.scope.label).toBe('Sales');
  });

  it('stays inside the master filters, and says so when they leave the department out', () => {
    mockState.filters = { ...baseFilters, businessUnits: ['Eng'] };
    renderAt('?dept=Sales');
    expect(screen.getByText('This department is outside your current filters')).toBeTruthy();
    expect(screen.queryByText(/^roles:/)).toBeNull();
  });

  it('tells a member locked to other departments they have no access, and an unknown department that it is not found', () => {
    mockState.filters = { ...baseFilters, businessUnits: ['Eng'] };
    useMemberAccess.mockReturnValue({ pages: null, lockedFilters: { businessUnits: ['Eng'] }, hideOfferPay: false });
    const { unmount } = renderAt('?dept=Sales');
    expect(screen.getByText("You don't have access to this department")).toBeTruthy();
    expect(screen.queryByText(/^roles:/)).toBeNull();
    unmount();
    useMemberAccess.mockReturnValue(null);
    mockState.filters = baseFilters;
    renderAt('?dept=Legal');
    expect(screen.getByText('Department not found')).toBeTruthy();
  });
});
