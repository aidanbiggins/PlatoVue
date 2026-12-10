/**
 * Every name on Leader View opens its page: a department its department view,
 * a role its role page, a hiring manager or recruiter their page, an org
 * tile's person their team. A name's click navigates and never also opens the
 * row's drawer; the rest of the row still does. A shared link and the
 * landing (EntityLinksOff) render the same names as the plain text they were,
 * with the org tile's person still inside the tile's own button.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { LeaderViewReport } from '../LeaderViewReport';
import { LeaderOrgTiles } from '../LeaderCharts';
import { EntityLinksOff } from '../../common/EntityLink';
import { buildLeaderView, NO_TEAM, stripLeaderViewIds, type LeaderRoleGroupBy, type LeaderViewOpeners } from '../../../../services/leaderViewService';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { Candidate, Requisition, User } from '../../../../types/entities';
import type { OrgStructurePayload } from '../../../../types/orgStructure';
import { CandidateDisposition, CanonicalStage, LocationRegion, LocationType, RequisitionStatus } from '../../../../types/entities';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false, default: () => false }));
jest.mock('file-saver', () => ({ saveAs: jest.fn() }));

const d = (iso: string) => new Date(iso);
const asOf = d('2026-09-16T12:00:00Z');
function req(o: Partial<Requisition> & { req_id: string }): Requisition {
  return { req_title: 'Engineer', function: 'Engineering', job_family: 'Exempt', level: 'P3', location_type: LocationType.Onsite, location_region: LocationRegion.AMER, location_city: null,
    opened_at: d('2026-07-01T00:00:00Z'), closed_at: null, status: RequisitionStatus.Open, hiring_manager_id: 'hm-a', recruiter_id: 'rec-1', business_unit: 'BETA', headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, ...o } as Requisition;
}
function cand(o: Partial<Candidate> & { candidate_id: string; req_id: string }): Candidate {
  return { name: null, source: 'Other', applied_at: d('2026-08-01T00:00:00Z'), first_contacted_at: null, current_stage: CanonicalStage.SCREEN, current_stage_entered_at: d('2026-09-10T00:00:00Z'), disposition: CandidateDisposition.Active, hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null, ...o } as Candidate;
}
const users: User[] = [
  { user_id: 'hm-a', name: 'Manager A', role: 'HiringManager' } as User,
  { user_id: 'hm-b', name: 'Manager B', role: 'HiringManager' } as User,
  { user_id: 'rec-1', name: 'Recruiter One', role: 'Recruiter' } as User,
  { user_id: 'rec-2', name: 'Recruiter Two', role: 'Recruiter' } as User,
];
const structure = {
  schemaVersion: 2, asOf: '2026-09-15', sourceName: 'chart.xlsx',
  nodes: [
    { id: 'top', parentId: null, name: 'Top Person', title: 'Chief', location: null, employeeId: null, email: null, kind: 'person' },
    { id: 'lead', parentId: 'top', name: 'Lead Person', title: 'VP', location: null, employeeId: null, email: null, kind: 'person' },
    { id: 'na', parentId: 'lead', name: 'Manager A', title: 'Director', location: null, employeeId: null, email: null, kind: 'person' },
    { id: 'nb', parentId: 'lead', name: 'Manager B', title: 'Director', location: null, employeeId: null, email: null, kind: 'person' },
  ],
  matches: { na: ['hm-a'], nb: ['hm-b'] },
} as OrgStructurePayload;
const requisitions = [
  req({ req_id: 'R1', req_number: 'JR1', req_title: 'Product Engineer', hiring_manager_id: 'hm-a', recruiter_id: 'rec-1', business_unit: 'BETA' }),
  req({ req_id: 'R2', req_number: 'JR2', req_title: 'Legal Counsel', hiring_manager_id: 'hm-b', recruiter_id: 'rec-2', business_unit: 'GLOBAL' }),
  req({ req_id: 'R3', req_number: 'JR3', req_title: 'Analyst', hiring_manager_id: 'hm-b', recruiter_id: 'rec-1', business_unit: null }),
];
const candidates = [cand({ candidate_id: 'c1', req_id: 'R1' }), cand({ candidate_id: 'c2', req_id: 'R2', current_stage: CanonicalStage.ONSITE })];
const pack = buildLeaderView({ requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, filters: { dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf } }, structure, rootId: 'lead', depth: 'all', asOf } as Parameters<typeof buildLeaderView>[0]);

let location: { pathname: string; search: string; state: unknown } | null = null;
function Probe() {
  const here = useLocation();
  location = { pathname: here.pathname, search: here.search, state: here.state };
  return null;
}
function openers() {
  const calls: Record<string, jest.Mock> = {};
  const open = new Proxy({}, { get: (_target, key: string) => (calls[key] ??= jest.fn()) }) as unknown as LeaderViewOpeners;
  return { open, calls };
}
function renderReport(groupBy: LeaderRoleGroupBy = 'none') {
  const { open, calls } = openers();
  render(
    <MemoryRouter initialEntries={['/leader?orgRoot=lead']}>
      <Routes><Route path="*" element={<><LeaderViewReport pack={pack} open={open} groupBy={groupBy} onGroupByChange={() => undefined} /><Probe /></>} /></Routes>
    </MemoryRouter>,
  );
  return calls;
}
const table = (name: string) => screen.getByRole('table', { name });
const ROLES = 'Open roles with where each is posted, department, people, status, days open, openings to fill and applications at each stage';
const TEAMS = 'Open roles, pipeline, hires and recruiters per department';
const RECRUITERS = 'Recruiters covering the open roles in this scope';

beforeEach(() => { location = null; });

describe('Leader View names link to their pages', () => {
  it('a department in the Teams table opens its view inside the leader shown; the rest of the row still opens the department drawer', () => {
    const calls = renderReport();
    const teams = table(TEAMS);
    fireEvent.click(within(teams).getByRole('button', { name: 'BETA' }));
    expect(location).toEqual({ pathname: '/leader', search: '?dept=BETA&orgRoot=lead', state: { from: '/leader?orgRoot=lead', fromLabel: 'Leader View' } });
    expect(calls.team).not.toHaveBeenCalled();
    fireEvent.click(within(teams).getAllByRole('row').find(row => row.textContent?.includes('GLOBAL'))!.querySelectorAll('td')[1]);
    expect(calls.team).toHaveBeenCalledTimes(1);
  });

  it('a role with no department links to the roles with none, as the department view reads it', () => {
    renderReport();
    fireEvent.click(within(table(TEAMS)).getByRole('button', { name: NO_TEAM }));
    expect(location?.search).toBe(`?dept=${encodeURIComponent(NO_TEAM)}&orgRoot=lead`);
  });

  it('names the recruiters in the Teams table as links, with their counts beside them', () => {
    renderReport();
    const row = within(table(TEAMS)).getAllByRole('row').find(item => item.textContent?.includes('BETA'))!;
    fireEvent.click(within(row).getByRole('button', { name: 'Recruiter One' }));
    expect(location?.pathname).toBe('/diagnose/recruiter/rec-1');
  });

  it('a role\'s title, hiring manager and recruiter open their pages; the row still opens the role drawer', () => {
    const calls = renderReport();
    const roles = table(ROLES);
    fireEvent.click(within(roles).getByRole('button', { name: 'Product Engineer' }));
    expect(location?.pathname).toBe('/open-req-status/R1');
    expect(calls.role).not.toHaveBeenCalled();
    fireEvent.click(within(roles).getAllByRole('button', { name: 'Manager B' })[0]);
    expect(location?.pathname).toBe('/diagnose/hiring-managers/hm-b');
    fireEvent.click(within(roles).getAllByRole('button', { name: 'Recruiter Two' })[0]);
    expect(location?.pathname).toBe('/diagnose/recruiter/rec-2');
    expect(calls.role).not.toHaveBeenCalled();
    fireEvent.click(within(roles).getAllByRole('row').find(row => row.textContent?.includes('Product Engineer'))!.querySelectorAll('td')[1]);
    expect(calls.role).toHaveBeenCalledTimes(1);
  });

  it('the Recruiters table names each recruiter and the departments they cover as links', () => {
    const calls = renderReport();
    const recruiters = table(RECRUITERS);
    fireEvent.click(within(recruiters).getByRole('button', { name: 'Recruiter Two' }));
    expect(location?.pathname).toBe('/diagnose/recruiter/rec-2');
    fireEvent.click(within(recruiters).getByRole('button', { name: 'GLOBAL' }));
    expect(location?.search).toBe('?dept=GLOBAL');
    expect(calls.recruiter).not.toHaveBeenCalled();
  });

  it('a group heading links to the department, hiring manager or recruiter it groups by, and never a status', () => {
    const headings = (groupBy: LeaderRoleGroupBy) => {
      const view = render(
        <MemoryRouter initialEntries={['/leader']}>
          <Routes><Route path="*" element={<><LeaderViewReport pack={pack} open={openers().open} groupBy={groupBy} onGroupByChange={() => undefined} /><Probe /></>} /></Routes>
        </MemoryRouter>,
      );
      const groups = view.getAllByTestId('role-group').map(group => group.firstElementChild as HTMLElement);
      return { view, groups };
    };
    let current = headings('department');
    fireEvent.click(within(current.groups[0]).getByRole('button'));
    expect(location?.pathname).toBe('/leader');
    expect(location?.search).toMatch(/^\?dept=/);
    current.view.unmount();

    current = headings('hiringManager');
    const managerB = current.groups.find(group => group.textContent?.startsWith('Manager B'))!;
    fireEvent.click(within(managerB).getByRole('button', { name: 'Manager B' }));
    expect(location?.pathname).toBe('/diagnose/hiring-managers/hm-b');
    current.view.unmount();

    current = headings('recruiter');
    const recruiterOne = current.groups.find(group => group.textContent?.startsWith('Recruiter One'))!;
    fireEvent.click(within(recruiterOne).getByRole('button', { name: 'Recruiter One' }));
    expect(location?.pathname).toBe('/diagnose/recruiter/rec-1');
    current.view.unmount();

    current = headings('status');
    for (const group of current.groups) expect(within(group).queryByRole('button')).toBeNull();
  });

  it('an org tile\'s person opens their team; the tile\'s own button still steps down or opens the roles', () => {
    const onOpen = jest.fn();
    render(
      <MemoryRouter initialEntries={['/leader?orgRoot=lead']}>
        <Routes><Route path="*" element={<><LeaderOrgTiles rootId="lead" nodes={pack.orgTree.nodes} hiresDays={90} onOpen={onOpen} /><Probe /></>} /></Routes>
      </MemoryRouter>,
    );
    const tiles = screen.getAllByRole('listitem');
    const tileA = tiles.find(tile => tile.textContent?.includes('Manager A'))!;
    fireEvent.click(within(tileA).getByRole('button', { name: 'Manager A' }));
    expect(location).toEqual({ pathname: '/leader', search: '?orgRoot=na', state: { from: '/leader?orgRoot=lead', fromLabel: 'Leader View' } });
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(within(tileA).getByTitle(/^Open the 1 roles under Manager A$/));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe('a shared link and the landing keep names as plain text', () => {
  const linkButtons = (container: HTMLElement) => Array.from(container.querySelectorAll('button')).filter(button => button.className.includes('underline-offset-4'));

  it('renders no name as a link, whatever the grouping', () => {
    for (const groupBy of ['none', 'department', 'hiringManager', 'recruiter'] as LeaderRoleGroupBy[]) {
      const { container, unmount } = render(
        <MemoryRouter><EntityLinksOff><LeaderViewReport pack={stripLeaderViewIds(pack)} groupBy={groupBy} onGroupByChange={() => undefined} /></EntityLinksOff></MemoryRouter>,
      );
      expect(linkButtons(container)).toEqual([]);
      expect(screen.queryByRole('button', { name: 'BETA' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Product Engineer' })).toBeNull();
      unmount();
    }
  });

  it('keeps an org tile\'s person inside the tile\'s own button', () => {
    render(<MemoryRouter><EntityLinksOff><LeaderOrgTiles rootId="lead" nodes={pack.orgTree.nodes} hiresDays={90} /></EntityLinksOff></MemoryRouter>);
    const tileA = screen.getAllByRole('listitem').find(tile => tile.textContent?.includes('Manager A'))!;
    const buttons = within(tileA).getAllByRole('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].firstElementChild?.textContent).toBe('Manager A');
  });
});
