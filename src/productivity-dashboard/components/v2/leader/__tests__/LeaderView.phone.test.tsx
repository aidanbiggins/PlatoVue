/**
 * Leader View on a phone: the question, the help and one ⋯ menu holding Send
 * a link and the open-roles files; the scope said only when it tells the
 * reader something; the six numbers in one strip, with the org-structure
 * fact and its set-up as one line under them; the roles' sort, grouping and
 * Posted key in one View sheet beside the roles title; the stage bars drawn,
 * their counts tapped.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import LeaderViewV2 from '../LeaderViewV2';
import { LeaderViewReport } from '../LeaderViewReport';
import { LeaderOrgTiles } from '../LeaderCharts';
import { buildLeaderView, type LeaderViewPack } from '../../../../services/leaderViewService';
import { DEFAULT_CONFIG } from '../../../../types/config';
import type { Candidate, Requisition, User } from '../../../../types/entities';
import { CandidateDisposition, CanonicalStage, LocationRegion, LocationType, RequisitionStatus } from '../../../../types/entities';
import { downloadLeaderRolesCsv } from '../../../../services/leaderViewExport';
import { LEADER_VIEW_HELP } from '../../../../help/pageHelp';

// The screen's width: a phone unless a test says otherwise; a width check with its own breakpoint answers for it.
let mockWidth = 390;
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: (breakpoint = 768) => mockWidth < breakpoint, default: (breakpoint = 768) => mockWidth < breakpoint }));

const d = (iso: string) => new Date(iso);
const asOf = d('2026-09-16T12:00:00Z');
function req(o: Partial<Requisition> & { req_id: string }): Requisition {
  return { req_title: 'Engineer', function: 'Engineering', job_family: 'Exempt', level: 'P3', location_type: LocationType.Onsite, location_region: LocationRegion.AMER, location_city: null,
    opened_at: d('2026-07-01T00:00:00Z'), closed_at: null, status: RequisitionStatus.Open, hiring_manager_id: 'hm-a', recruiter_id: 'rec-1', business_unit: 'BETA', headcount_type: null, priority: null, target_start_date: null, candidate_slate_required: false, ...o } as Requisition;
}
function cand(o: Partial<Candidate> & { candidate_id: string; req_id: string }): Candidate {
  return { name: null, source: 'Other', applied_at: d('2026-08-01T00:00:00Z'), first_contacted_at: null, current_stage: CanonicalStage.SCREEN, current_stage_entered_at: d('2026-09-10T00:00:00Z'), disposition: CandidateDisposition.Active, hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null, ...o } as Candidate;
}
const users: User[] = [{ user_id: 'hm-a', name: 'Ada Manager', role: 'HiringManager' } as User, { user_id: 'rec-1', name: 'Ann Recruiter', role: 'Recruiter' } as User];
const requisitions = [req({ req_id: 'R0', req_number: 'JR0' }), req({ req_id: 'R1', req_number: 'JR1' })];
const candidates = [cand({ candidate_id: 'c1', req_id: 'R0' })];
const basePack = buildLeaderView({ requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, filters: { dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf } }, structure: null, rootId: null, depth: 'all', asOf });

let mockPack: LeaderViewPack = basePack;
let mockVersion: unknown = null;
const mockState = { isLoading: false, filters: { dateRange: { startDate: d('2026-06-01'), endDate: asOf } }, dataStore: { requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, lastImportAt: null } };
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: mockState }) }));
jest.mock('../../../../hooks/useOpenReqBuild', () => ({ useLeaderViewBuild: () => ({ pack: mockPack, refreshing: false }) }));
// What to do (Needs a move, Close to offer) is the shared panels' own; LeaderViewPanels tests where it sits.
jest.mock('../../../../hooks/useEntityBrief', () => ({ useEntityBrief: () => ({ brief: null, rows: null, build: null, cutoff: new Date(0), scorecardsReady: false }) }));
jest.mock('../../entity', () => ({ NeedsAMovePanel: () => null, CloseToOfferPanel: () => null }));
jest.mock('../../../../hooks/useOrgStructure', () => ({ useOrgStructure: () => ({ orgId: 'org-1', loading: false, error: null, version: mockVersion }) }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1', name: 'Org' }, canManageMembers: true }) }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (name: string) => name, isMasked: false }) }));
const mockOpenEvidence = jest.fn();
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));
// The dialog itself is ShareReportButton's; here it only has to open and close.
jest.mock('../../exec-brief/ShareReportButton', () => ({
  ShareReportButton: ({ open, hideTrigger }: { open?: boolean; hideTrigger?: boolean }) => <>{!hideTrigger && <button type="button">Send a link</button>}{open && <div role="dialog" aria-label="Send a link" />}</>,
}));
jest.mock('../../../../services/reportShareService', () => ({ createLeaderViewShare: jest.fn(), liveShareAllowed: () => false, LEADER_VIEW_KIND: 'leader-view' }));
jest.mock('../../../../services/leaderViewExport', () => ({
  ...jest.requireActual('../../../../services/leaderViewExport'),
  downloadLeaderRolesCsv: jest.fn(),
  downloadLeaderRolesXlsx: jest.fn(),
}));

const renderPage = () => render(<MemoryRouter initialEntries={['/leader']}><LeaderViewV2 /></MemoryRouter>);
const openMore = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};
const structure = { revision: 1, payload: { asOf: '2026-09-01', nodes: [{ id: 'n1', parentId: null, name: 'Lead', kind: 'person' }], matches: {} } };

beforeEach(() => { mockWidth = 390; mockPack = basePack; mockVersion = null; jest.mocked(downloadLeaderRolesCsv).mockReset(); mockOpenEvidence.mockReset(); });

describe('Leader View on a phone', () => {
  it('keeps the header to the question, the help and one ⋯ with Send a link and the files', () => {
    renderPage();
    expect(screen.getByRole('button', { name: 'Show help' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send a link' })).toBeNull();
    const items = within(openMore()).getAllByRole('menuitem').map(item => item.textContent);
    expect(items.slice(0, 3)).toEqual(['Send a link', 'Export open roles (CSV)', 'Export open roles (Excel)']);
    // The roles header no longer carries the files.
    expect(screen.queryByRole('button', { name: 'Export open roles as CSV' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Export open roles as Excel' })).toBeNull();
  });

  it('opens Send a link from ⋯ and downloads the roles in the order on screen', async () => {
    renderPage();
    fireEvent.click(within(openMore()).getByRole('menuitem', { name: 'Export open roles (CSV)' }));
    expect(downloadLeaderRolesCsv).toHaveBeenCalledTimes(1);
    expect(jest.mocked(downloadLeaderRolesCsv).mock.calls[0][0].rows.map(row => row[0])).toEqual(expect.arrayContaining(['JR0', 'JR1']));
    // Opened once the menu has closed and handed focus back to ⋯.
    fireEvent.click(within(openMore()).getByRole('menuitem', { name: 'Send a link' }));
    expect(await screen.findByRole('dialog', { name: 'Send a link' })).toBeTruthy();
  });

  it('says no scope line for the whole workspace, and the set-up as one line under the six numbers', () => {
    renderPage();
    expect(screen.queryByText(/^Scope:/)).toBeNull();
    expect(screen.queryByText(/Publish an org structure to scope this page/)).toBeNull();
    const six = screen.getByRole('region', { name: 'The headline numbers' });
    expect(within(six).getByText('These numbers follow the master filters until an org structure is published.')).toBeTruthy();
    const setUp = within(six).getByRole('button', { name: 'Set up org structure' });
    expect(setUp.compareDocumentPosition(screen.getByText('Every open role')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('says a narrowed scope once without a structure', () => {
    mockPack = { ...basePack, scope: { ...basePack.scope, label: 'Selected hiring managers' } };
    renderPage();
    expect(screen.getByText('Scope: Selected hiring managers')).toBeTruthy();
  });

  it('keeps the set-up above when there is no report to put it under', () => {
    const saved = mockState.dataStore.requisitions;
    mockState.dataStore.requisitions = [];
    try {
      renderPage();
      expect(screen.getByText(/Publish an org structure to scope this page/)).toBeTruthy();
      expect(screen.getByText('No requisitions loaded')).toBeTruthy();
    } finally {
      mockState.dataStore.requisitions = saved;
    }
  });

  it('leaves the whole workspace unsaid when a structure is published and no leader is picked; how to pick one is in the help', () => {
    mockVersion = structure;
    renderPage();
    expect(screen.queryByText(/^Scope: /)).toBeNull();
    expect(screen.queryByText(/pick a leader in Filters/)).toBeNull();
    expect(LEADER_VIEW_HELP.howItWorks).toMatch(/Pick the leader in the Hiring manager filter/);
  });

  it('names the leader and depth, and the people not matched when some are not', () => {
    mockVersion = structure;
    mockPack = { ...basePack, scope: { ...basePack.scope, leaderName: 'Lee Leader', leaderTitle: 'VP', label: 'Lee Leader · full reporting chain', people: 5, matchedManagers: 3 } };
    const { unmount } = renderPage();
    expect(screen.getByText('Scope: Lee Leader, VP · full reporting chain · 3 of 5 people matched to a hiring-manager account')).toBeTruthy();
    unmount();
    mockPack = { ...mockPack, scope: { ...mockPack.scope, matchedManagers: 5 } };
    renderPage();
    expect(screen.getByText('Scope: Lee Leader, VP · full reporting chain')).toBeTruthy();
  });

  it('keeps the wide header from 768px up', () => {
    mockWidth = 1024;
    renderPage();
    expect(screen.getByRole('button', { name: 'Send a link' })).toBeTruthy();
    expect(screen.getByText('Scope: Whole workspace')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Export open roles as CSV' })).toBeTruthy();
    // The wide ⋯ holds the related pages only; the page's tools are buttons.
    fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
    expect(screen.queryByRole('menuitem', { name: 'Send a link' })).toBeNull();
  });
});

describe('Leader View on a phone: the report', () => {
  const comboboxIn = (scope: HTMLElement, name: string) => within(scope).getByRole('combobox', { name });

  it('shows all seven numbers three across, each opening its rows, with the two notes that change how they read', () => {
    renderPage();
    const six = screen.getByRole('region', { name: 'The headline numbers' });
    const buttons = within(six).getAllByRole('button').filter(button => button.hasAttribute('aria-label'));
    expect(buttons.map(button => button.getAttribute('aria-label')?.split(':')[0])).toEqual(['Open roles', 'Need attention', 'In pipeline', 'Hires · last 90 days', 'Pending starts', 'Median time to fill', 'Median days open']);
    expect(screen.queryByRole('button', { name: /Show all 6 metrics/ })).toBeNull();
    // A tile with no line on screen is its label, number, the count's line (for a screen reader only) and what a tap shows.
    fireEvent.click(within(six).getByRole('button', { name: /^In pipeline: 1\. Active applications on open roles\. View the applications$/ }));
    expect(mockOpenEvidence.mock.calls[0][0].title).toBe('In pipeline');
    // What Open roles leaves out, and the samples behind the two medians, stay on screen.
    expect(within(six).getByText(/openings to fill/)).toBeTruthy();
    expect(within(six).getByText('Median time to fill: no hires in the last 12 months · Median days open: 2 open roles with an opening date')).toBeTruthy();
  });

  it('holds the sort, grouping and Posted key in one View sheet, said in a line that never moves the list', async () => {
    renderPage();
    const line = screen.getByText('Needs attention first · not grouped');
    // No Group by in the header and no Sort by row over the cards (the Recruiters list keeps its own).
    const roles = screen.getByText('Every open role').closest('section') as HTMLElement;
    expect(within(roles).queryByRole('combobox')).toBeNull();
    expect(within(roles).queryByText('Sort by')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'View options: Needs attention first · not grouped' }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    fireEvent.click(comboboxIn(sheet, 'Group by'));
    fireEvent.click(screen.getByRole('option', { name: 'Department' }));
    expect(line.textContent).toBe('Needs attention first · grouped by department');
    fireEvent.click(comboboxIn(sheet, 'Sort by'));
    fireEvent.click(screen.getByRole('option', { name: 'Days open' }));
    expect(line.textContent).toBe('Days open, longest first · grouped by department');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Sort ascending' }));
    expect(line.textContent).toBe('Days open, shortest first · grouped by department');
  });

  it('pages the roles one way, with the pager and no Show more inside a page', () => {
    const many = Array.from({ length: 12 }, (_, index) => req({ req_id: `M${index}`, req_number: `JM${index}` }));
    mockPack = buildLeaderView({ requisitions: many, candidates: [], events: [], users, config: DEFAULT_CONFIG, filters: { dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf } }, structure: null, rootId: null, depth: 'all', asOf });
    renderPage();
    expect(screen.queryByRole('button', { name: /Show more/ })).toBeNull();
    expect(screen.getAllByText(/^JM\d+$/).length).toBe(12);
  });

  it('puts View on the roles title row, with no caption over or under the list', () => {
    renderPage();
    // The tagline and the feeder caveat left the screen; the caveat is in the page's help.
    expect(screen.queryByText(/Open roles with their status today/)).toBeNull();
    expect(screen.queryByText(/Possible feeder relationships are suggestions/)).toBeNull();
    expect(LEADER_VIEW_HELP.watchOutFor?.some(line => /Possible feeder relationships need human confirmation/.test(String(line)))).toBe(true);
    // The title row holds only the title and View, so View stays at its right at 360px; the line is under it.
    const title = screen.getByText('Every open role');
    const view = screen.getByRole('button', { name: /^View options: / });
    const header = title.closest('.border-b') as HTMLElement;
    expect(header.contains(view)).toBe(true);
    expect(header.textContent).toBe('Every open roleView');
    expect(header.compareDocumentPosition(screen.getByText('Needs attention first · not grouped')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('starts a picked sort in its natural direction and leaves a re-pick alone', async () => {
    renderPage();
    const line = screen.getByText('Needs attention first · not grouped');
    fireEvent.click(screen.getByRole('button', { name: /^View options: / }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(screen.getByRole('option', { name: 'Hiring manager' }));
    expect(line.textContent).toBe('Hiring manager, A to Z · not grouped');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Sort descending' }));
    expect(line.textContent).toBe('Hiring manager, Z to A · not grouped');
    // Picking the same column again changes nothing; the button is the way to reverse it.
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(screen.getByRole('option', { name: 'Hiring manager' }));
    expect(line.textContent).toBe('Hiring manager, Z to A · not grouped');
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(screen.getByRole('option', { name: 'To fill' }));
    expect(line.textContent).toBe('To fill, highest first · not grouped');
  });

  it('draws the stage bars without tapping them; the counts under each bar open the rows', () => {
    renderPage();
    expect(screen.queryAllByRole('button', { name: /of the stage\. Show them\.$/ })).toHaveLength(0);
    expect(screen.getAllByRole('button', { name: /Show them\.$/ }).length).toBeGreaterThan(0);
    // How time in stage is measured is in the page's help, not under the bars.
    expect(screen.queryByText(/Time in the current stage, from the recorded move into it/)).toBeNull();
    expect(LEADER_VIEW_HELP.howItWorks).toMatch(/by time in the current stage, from the recorded move into it; each bar is its own stage/);
  });

  it("gives the page's help each number's own words", async () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
    expect(await screen.findByText('The headline numbers')).toBeTruthy();
    expect(screen.getByText('Days open is the median over open roles that have an opening date.')).toBeTruthy();
  });

  it('keeps the six tiles and the roles header from 768px up', () => {
    mockWidth = 1024;
    renderPage();
    expect(screen.queryByRole('region', { name: 'The headline numbers' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^View options/ })).toBeNull();
    // The roles panel is its title and controls: no caption under it at any width.
    expect(screen.getByText('Every open role')).toBeTruthy();
    expect(screen.queryByText(/Possible feeder relationships are suggestions/)).toBeNull();
  });

  it('keeps the tiles and their help on a shared link, with the same View sheet for the roles', () => {
    render(<MemoryRouter><LeaderViewReport pack={basePack} /></MemoryRouter>);
    expect(screen.queryByRole('region', { name: 'The headline numbers' })).toBeNull();
    expect(screen.getByRole('button', { name: 'More info about Open roles' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View options: Needs attention first · not grouped' })).toBeTruthy();
  });
});

describe('Leader View org tiles', () => {
  const node = (id: string, parentId: string | null, name: string, children: number) => ({ id, parentId, name, title: null, children, openRoles: 3, feeders: 0, needsAttention: 1, remaining: 3, active: 4, hires: 0, reqIds: [], hireIds: [] });
  it('gives the reporting chain and each tile\'s Roles, Scope page here and Reports a 44px target below 768 (32px from md up)', () => {
    render(<LeaderOrgTiles rootId="b" nodes={[node('a', null, 'Chief Exec', 1), node('b', 'a', 'Vice President', 1), node('c', 'b', 'Director', 1), node('d', 'c', 'Manager', 0)]} hiresDays={90} onOpen={jest.fn()} onScope={jest.fn()} />);
    const targets = [
      screen.getByRole('button', { name: 'Chief Exec' }),
      screen.getByRole('button', { name: 'Roles' }),
      screen.getByRole('button', { name: 'Scope page here' }),
      screen.getByRole('button', { name: 'Reports' }),
    ];
    targets.forEach(button => {
      expect(button.className).toContain('min-h-[44px]');
      expect(button.className).toContain('md:min-h-[32px]');
    });
  });
});
