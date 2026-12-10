/**
 * Leader View says what to do first: Needs a move and Close to offer over
 * exactly the open roles the page lists for its scope (a team, a department
 * or the whole view), above the report, naming the page for Back. A
 * department link the data or the filters leave empty shows why, with no
 * panels. The shared link renders the report alone (SharedReportPage), so the
 * panels live on the signed-in page only.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import LeaderViewV2 from '../LeaderViewV2';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { RequisitionStatus, type Requisition } from '../../../../types/entities';
import type { MetricFilters } from '../../../../types/metrics';
import type { EntityScope } from '../../../../hooks/useEntityBrief';
import type { LeaderViewPack } from '../../../../services/leaderViewService';

const req = (id: string, bu: string | null, status = RequisitionStatus.Open): Requisition => ({
  req_id: id, req_title: `Role ${id}`, status, recruiter_id: 'rec-1', hiring_manager_id: 'hm-1', business_unit: bu, opened_at: new Date('2026-09-01'),
} as Requisition);
const baseFilters: MetricFilters = { dateRange: { startDate: new Date('2026-06-01'), endDate: new Date('2026-10-29') }, useWeighted: false, normalizeByLoad: false };
const mockState = {
  isLoading: false,
  filters: baseFilters,
  dataStore: { requisitions: [req('r1', 'Sales'), req('r2', 'Eng'), req('r3', null), req('r4', 'Sales', RequisitionStatus.OnHold)], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: null },
};
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: mockState }) }));
jest.mock('../../../../hooks/dashboardContextObject', () => ({ useMemberAccess: jest.fn() }));
jest.mock('../../../../hooks/useOrgStructure', () => ({ useOrgStructure: () => ({ orgId: 'org-1', loading: false, error: null, version: null }) }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1', name: 'Org' }, canManageMembers: true }) }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (name: string) => name, isMasked: false }) }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../../exec-brief/ShareReportButton', () => ({ ShareReportButton: () => null }));
jest.mock('../../../../services/reportShareService', () => ({ createLeaderViewShare: jest.fn(), liveShareAllowed: () => false, LEADER_VIEW_KIND: 'leader-view' }));
// The report and the panels are their own; here, where they sit and what they were handed.
jest.mock('../LeaderViewReport', () => ({ LeaderViewReport: ({ pack }: { pack: LeaderViewPack }) => <section aria-label="Report">{`roles: ${pack.roles.map(role => role.reqId).sort().join(',')}`}</section> }));
// The real Leader build, recorded: the rows it is handed.
const mockLeaderInputs: Array<Record<string, unknown>> = [];
jest.mock('../../../../hooks/useOpenReqBuild', () => {
  const actual = jest.requireActual('../../../../hooks/useOpenReqBuild');
  return { ...actual, useLeaderViewBuild: (input: Record<string, unknown>) => { mockLeaderInputs.push(input); return actual.useLeaderViewBuild(input); } };
});
const mockBrief = { brief: null, rows: null, build: null, cutoff: new Date(0), scorecardsReady: false };
jest.mock('../../../../hooks/useEntityBrief', () => ({ useEntityBrief: jest.fn() }));
jest.mock('../../entity', () => ({
  NeedsAMovePanel: ({ brief, from }: { brief: unknown; from?: string }) => <section aria-label="Needs a move" data-from={from} data-brief={brief === mockBrief ? 'held' : 'other'} />,
  CloseToOfferPanel: ({ brief, from }: { brief: unknown; from?: string }) => <section aria-label="Close to offer" data-from={from} data-brief={brief === mockBrief ? 'held' : 'other'} />,
}));

const { useMemberAccess } = jest.requireMock('../../../../hooks/dashboardContextObject') as { useMemberAccess: jest.Mock };
const { useEntityBrief } = jest.requireMock('../../../../hooks/useEntityBrief') as { useEntityBrief: jest.Mock };

function renderAt(query: string) {
  return render(
    <MemoryRouter initialEntries={[`/leader${query}`]}>
      <Routes><Route path="/leader" element={<LeaderViewV2 />} /></Routes>
    </MemoryRouter>,
  );
}
/** The scope the panels were last built for. */
const lastScope = () => useEntityBrief.mock.calls[useEntityBrief.mock.calls.length - 1][0] as EntityScope;
const reqIdsOf = (scope: EntityScope) => (scope.kind === 'reqs' ? [...scope.reqIds].sort() : null);

beforeEach(() => {
  mockLeaderInputs.length = 0;
  mockState.filters = baseFilters;
  useMemberAccess.mockReturnValue(null);
  useEntityBrief.mockReset();
  useEntityBrief.mockReturnValue(mockBrief);
});

describe('Leader View: what to do', () => {
  it('reads the roles the page lists (on-hold ones included) and puts both panels above the report, naming the page for Back', () => {
    renderAt('');
    expect(screen.getByRole('region', { name: 'Report' }).textContent).toBe('roles: r1,r2,r3,r4');
    expect(reqIdsOf(lastScope())).toEqual(['r1', 'r2', 'r3', 'r4']);
    // Built over the pack's own rows: the worker gets one set of rows for both builds.
    const briefStore = useEntityBrief.mock.calls[useEntityBrief.mock.calls.length - 1][1].store;
    const leaderInput = mockLeaderInputs[mockLeaderInputs.length - 1];
    for (const list of ['requisitions', 'candidates', 'events', 'users'] as const) expect(briefStore[list]).toBe(leaderInput[list]);
    const regions = screen.getAllByRole('region').map(region => region.getAttribute('aria-label'));
    expect(regions).toEqual(['Needs a move', 'Close to offer', 'Report']);
    for (const name of ['Needs a move', 'Close to offer']) {
      const panel = screen.getByRole('region', { name });
      expect(panel.getAttribute('data-from')).toBe('Leader View');
      expect(panel.getAttribute('data-brief')).toBe('held');
    }
  });

  it('follows a department link: the panels read that department\'s roles only', () => {
    renderAt('?dept=Sales');
    expect(screen.getByRole('region', { name: 'Report' }).textContent).toBe('roles: r1,r4');
    expect(reqIdsOf(lastScope())).toEqual(['r1', 'r4']);
  });

  it('follows the master filters when no department is named', () => {
    mockState.filters = { ...baseFilters, businessUnits: ['Eng'] };
    renderAt('');
    expect(reqIdsOf(lastScope())).toEqual(['r2']);
  });

  it('shows no panels where the page shows why there is no report', () => {
    const { unmount } = renderAt('?dept=Nowhere');
    expect(screen.getByText('Department not found')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Needs a move' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Close to offer' })).toBeNull();
    unmount();

    mockState.filters = { ...baseFilters, businessUnits: ['Eng'] };
    renderAt('?dept=Sales');
    expect(screen.getByText('This department is outside your current filters')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Needs a move' })).toBeNull();
  });

  it('shows no panels to a member whose locked filters leave the department out', () => {
    mockState.filters = { ...baseFilters, businessUnits: ['Eng'] };
    useMemberAccess.mockReturnValue({ pages: null, lockedFilters: { businessUnits: ['Eng'] }, hideOfferPay: false });
    renderAt('?dept=Sales');
    expect(screen.getByText('You don\'t have access to this department')).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Needs a move' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Close to offer' })).toBeNull();
  });
});
