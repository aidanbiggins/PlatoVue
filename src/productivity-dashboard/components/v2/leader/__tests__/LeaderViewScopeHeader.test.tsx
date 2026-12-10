/**
 * Leader View's header for a department (?dept=) or a team (?orgRoot=): the
 * scope is a labelled fact (Department, Team) with Whole view as a button,
 * and a page opened from a name has a Back above its title, as the role, hiring
 * manager and candidate pages do. The plain page (the sidebar's) has no Back
 * and keeps its scope line. Every replace on the page keeps the router state,
 * so changing the grouping or scoping to a tile never loses Back.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import LeaderViewV2 from '../LeaderViewV2';
import { buildLeaderView, type LeaderOrgNode, type LeaderViewOpeners } from '../../../../services/leaderViewService';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { Requisition, User } from '../../../../types/entities';
import type { OrgStructurePayload } from '../../../../types/orgStructure';
import { LocationRegion, LocationType, RequisitionStatus } from '../../../../types/entities';

let mockWidth = 1440;
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: (breakpoint = 768) => mockWidth < breakpoint, default: (breakpoint = 768) => mockWidth < breakpoint }));

const d = (iso: string) => new Date(iso);
const asOf = d('2026-09-16T12:00:00Z');
function req(o: Partial<Requisition> & { req_id: string }): Requisition {
  return { req_title: 'Engineer', function: 'Engineering', job_family: 'Exempt', level: 'P3', location_type: LocationType.Onsite, location_region: LocationRegion.AMER, location_city: null,
    opened_at: d('2026-07-01T00:00:00Z'), closed_at: null, status: RequisitionStatus.Open, hiring_manager_id: 'hm-a', recruiter_id: 'rec-1', business_unit: 'BETA', headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, ...o } as Requisition;
}
const users: User[] = [{ user_id: 'hm-a', name: 'Manager A', role: 'HiringManager' } as User, { user_id: 'rec-1', name: 'Recruiter One', role: 'Recruiter' } as User];
const requisitions = [req({ req_id: 'R1', business_unit: 'BETA' }), req({ req_id: 'R2', business_unit: 'GLOBAL' })];
const mockStructure = {
  schemaVersion: 2, asOf: '2026-09-15', sourceName: 'chart.xlsx',
  nodes: [
    { id: 'lead', parentId: null, name: 'Lead Person', title: 'VP', location: null, employeeId: null, email: null, kind: 'person' },
    { id: 'na', parentId: 'lead', name: 'Manager A', title: 'Director', location: null, employeeId: null, email: null, kind: 'person' },
    { id: 'nb', parentId: 'lead', name: 'Manager B', title: 'Director', location: null, employeeId: null, email: null, kind: 'person' },
  ],
  matches: { na: ['hm-a'] },
} as OrgStructurePayload;
const build = (rootId: string | null) => buildLeaderView({ requisitions, candidates: [], events: [], users, config: DEFAULT_CONFIG, filters: { dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf } }, structure: mockStructure, rootId, depth: 'all', asOf } as Parameters<typeof buildLeaderView>[0]);
const mockWholePack = build(null);
const mockTeamPack = build('lead');
const mockSelectedPack = { ...mockWholePack, scope: { ...mockWholePack.scope, label: 'Selected hiring managers' } };

const mockState = { isLoading: false, filters: { dateRange: { startDate: d('2026-06-01'), endDate: asOf } }, dataStore: { requisitions, candidates: [], events: [], users, config: DEFAULT_CONFIG, lastImportAt: null } };
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: mockState }) }));
// The pack the page asked for: the team's when a leader is in the address, the chosen hiring managers' when the filter picks some, else the whole workspace's.
jest.mock('../../../../hooks/useOpenReqBuild', () => ({
  useLeaderViewBuild: ({ rootId, filters }: { rootId: string | null; filters: { hiringManagerIds?: string[] } }) => ({
    pack: rootId ? mockTeamPack : filters.hiringManagerIds?.length ? mockSelectedPack : mockWholePack, refreshing: false,
  }),
}));
jest.mock('../../../../hooks/useEntityBrief', () => ({ useEntityBrief: () => ({ brief: null, rows: null, build: null, cutoff: new Date(0), scorecardsReady: false }) }));
jest.mock('../../entity', () => ({ NeedsAMovePanel: () => null, CloseToOfferPanel: () => null }));
jest.mock('../../../../hooks/useOrgStructure', () => ({ useOrgStructure: () => ({ orgId: 'org-1', loading: false, error: null, version: { revision: 1, payload: mockStructure } }) }));
jest.mock('../../../../hooks/dashboardContextObject', () => ({ useMemberAccess: () => null }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1', name: 'Org' }, canManageMembers: true }) }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (name: string) => name, isMasked: false }) }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../../exec-brief/ShareReportButton', () => ({ ShareReportButton: () => null }));
jest.mock('../../../../services/reportShareService', () => ({ createLeaderViewShare: jest.fn(), liveShareAllowed: () => false, LEADER_VIEW_KIND: 'leader-view' }));
// The report is Leader View's own; here only its grouping and "Scope page here", which write the address.
jest.mock('../LeaderViewReport', () => ({
  LeaderViewReport: ({ onGroupByChange, open }: { onGroupByChange: (value: string) => void; open: LeaderViewOpeners }) => (
    <>
      <button type="button" onClick={() => onGroupByChange('recruiter')}>Group by recruiter</button>
      <button type="button" onClick={() => open.scopeTo({ id: 'nb' } as LeaderOrgNode)}>Scope to Manager B</button>
    </>
  ),
}));

const FROM = { from: '/diagnose/hiring-managers/hm-a', fromLabel: 'Manager A' };
let here: { pathname: string; search: string; state: unknown } = { pathname: '', search: '', state: null };
function Probe() {
  const location = useLocation();
  here = { pathname: location.pathname, search: location.search, state: location.state };
  return null;
}
function renderAt(search: string, state: unknown = null) {
  return render(
    <MemoryRouter initialEntries={[{ pathname: '/leader', search, state }]}>
      <Routes>
        <Route path="/leader" element={<><LeaderViewV2 /><Probe /></>} />
        <Route path="*" element={<Probe />} />
      </Routes>
    </MemoryRouter>,
  );
}
const factOf = (term: string) => screen.queryByText(term, { selector: 'dt' })?.nextElementSibling?.textContent ?? null;
const params = () => new URLSearchParams(here.search);

beforeEach(() => { mockWidth = 1440; window.scrollTo = jest.fn(); });

describe('Leader View header for a department or a team', () => {
  it('names the department as a labelled fact, with Whole view as a button', () => {
    renderAt('?dept=BETA');
    expect(factOf('Department')).toBe('BETA');
    expect(screen.queryByText(/^Scope:/)).toBeNull();
    const whole = screen.getByRole('button', { name: 'Whole view' });
    // A bordered button, not text that only underlines on hover.
    expect(whole.className).toMatch(/\bborder\b/);
    fireEvent.click(whole);
    expect(params().has('dept')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Whole view' })).toBeNull();
    expect(screen.getByText('Scope: Whole workspace')).toBeTruthy();
  });

  it('names the team as a labelled fact, and Whole view leaves the team', () => {
    renderAt('?orgRoot=lead&orgDepth=all');
    expect(factOf('Team')).toBe('Lead Person, VP · full reporting chain · 1 of 3 people matched to a hiring-manager account');
    expect(screen.getByText('Lead Person, VP').className).toMatch(/text-foreground/);
    fireEvent.click(screen.getByRole('button', { name: 'Whole view' }));
    expect(params().has('orgRoot')).toBe(false);
    expect(params().has('orgDepth')).toBe(false);
    expect(factOf('Team')).toBeNull();
  });

  it('a department taken inside a team names both, and Whole view goes back to the team first', () => {
    renderAt('?dept=BETA&orgRoot=lead');
    expect(factOf('Team')).toMatch(/^Lead Person, VP/);
    expect(factOf('Department')).toBe('BETA');
    fireEvent.click(screen.getByRole('button', { name: 'Whole view' }));
    expect(params().get('orgRoot')).toBe('lead');
    expect(params().has('dept')).toBe(false);
    expect(factOf('Department')).toBeNull();
    expect(factOf('Team')).toMatch(/^Lead Person, VP/);
  });

  it('a department under hiring managers the filter chose (not one leader) names that scope beside the department', () => {
    const saved = mockState.filters;
    mockState.filters = { ...saved, hiringManagerIds: ['hm-z'] } as typeof saved;
    try {
      renderAt('?dept=BETA');
      expect(factOf('Scope')).toBe('Selected hiring managers');
      expect(factOf('Department')).toBe('BETA');
      expect(factOf('Team')).toBeNull();
    } finally {
      mockState.filters = saved;
    }
  });

  it('opened from a name: Back above the title says where it goes and goes there', () => {
    renderAt('?dept=BETA', FROM);
    const back = screen.getByRole('button', { name: 'Back to Manager A' });
    expect(back.compareDocumentPosition(screen.getByRole('heading', { name: 'Leader View' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(back);
    expect(here.pathname).toBe('/diagnose/hiring-managers/hm-a');
  });

  it('a team opened from a name has Back too', () => {
    renderAt('?orgRoot=lead', { from: '/leader', fromLabel: 'Leader View' });
    expect(screen.getByRole('button', { name: 'Back to Leader View' })).toBeTruthy();
  });

  it('has no Back on the plain page, or on a department opened with no name', () => {
    const { unmount } = renderAt('', FROM);
    expect(screen.queryByRole('button', { name: /^Back/ })).toBeNull();
    unmount();
    renderAt('?dept=BETA');
    expect(screen.queryByRole('button', { name: /^Back/ })).toBeNull();
  });

  it('keeps Back when the grouping changes or the page is scoped to a tile', () => {
    renderAt('?dept=BETA', FROM);
    fireEvent.click(screen.getByRole('button', { name: 'Group by recruiter' }));
    expect(params().get('group')).toBe('recruiter');
    expect(here.state).toEqual(FROM);
    expect(screen.getByRole('button', { name: 'Back to Manager A' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Scope to Manager B' }));
    expect(params().get('orgRoot')).toBe('nb');
    expect(here.state).toEqual(FROM);
    expect(screen.getByRole('button', { name: 'Back to Manager A' })).toBeTruthy();
  });

  it('on a phone: the same facts, a 44px Whole view, and the matched count only when some are not matched', () => {
    mockWidth = 390;
    const { unmount } = renderAt('?dept=BETA&orgRoot=lead');
    expect(factOf('Department')).toBe('BETA');
    expect(factOf('Team')).toBe('Lead Person, VP · full reporting chain · 1 of 3 people matched to a hiring-manager account');
    expect(screen.getByRole('button', { name: 'Whole view' }).className).toMatch(/min-h-\[44px\]/);
    unmount();
    const matched = mockTeamPack.scope.matchedManagers;
    mockTeamPack.scope.matchedManagers = mockTeamPack.scope.people;
    try {
      renderAt('?orgRoot=lead');
      expect(factOf('Team')).toBe('Lead Person, VP · full reporting chain');
    } finally {
      mockTeamPack.scope.matchedManagers = matched;
    }
  });
});
