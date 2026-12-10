/**
 * The Funnel report on a phone: Send a link stays beside the question (the
 * page's job is the link), Save as PDF and Download Excel are in the
 * header's one ⋯ menu with the related pages; the report leads, built in an
 * Edit report sheet with one line saying what it covers; each group's open
 * roles have one View button; each Roles included list is folded.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PipelineReviewV2 from '../PipelineReviewV2';
import { useOrgStructure } from '../../../../hooks/useOrgStructure';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { CandidateDisposition, RequisitionStatus, type Candidate, type Requisition } from '../../../../types/entities';
import { downloadPipelineReviewXlsx } from '../../../../services/pipelineReviewExport';

// The screen's width: a phone unless a test says otherwise; a width check with its own breakpoint answers for it.
let mockWidth = 390;
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: (breakpoint = 768) => mockWidth < breakpoint, default: (breakpoint = 768) => mockWidth < breakpoint }));

const requisitions = [{ req_id: 'r1', req_number: 'JR1', req_title: 'Engineer', status: RequisitionStatus.Open, hiring_manager_id: 'hm-1', recruiter_id: 'rec-1', opened_at: new Date('2026-07-01'), raw_data: {} }] as unknown as Requisition[];
const candidates = [{ candidate_id: 'c1', req_id: 'r1', disposition: CandidateDisposition.Active, current_stage: 'SCREEN', applied_at: new Date('2026-09-01') }] as unknown as Candidate[];
const mockState = { isLoading: false, filters: { dateRange: { startDate: new Date('2026-06-01'), endDate: new Date('2026-09-29') } }, dataStore: { requisitions, candidates, events: [], users: [{ user_id: 'hm-1', name: 'Hal Manager' }], config: DEFAULT_CONFIG, lastImportAt: null } };
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: mockState, interviewStages: null }) }));
jest.mock('../../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../../hooks/dashboardContextObject'),
  useDashboard: () => ({ state: mockState, interviewStages: null }),
}));
jest.mock('../../../../hooks/useOrgStructure', () => ({ useOrgStructure: jest.fn() }));
jest.mock('../../../../hooks/useOpenReqTargets', () => ({ useOpenReqTargets: () => ({ ready: true, values: new Map(), error: null, reload: jest.fn(), save: jest.fn() }) }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1', name: 'Org' }, canManageMembers: true }) }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (name: string) => name, isMasked: false }), useDataMasking: () => ({ mask: (name: string) => name }) }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../../exec-brief/ShareReportButton', () => ({ ShareReportButton: ({ hideTrigger }: { hideTrigger?: boolean }) => (hideTrigger ? null : <button type="button">Send a link</button>) }));
jest.mock('../../../../services/reportShareService', () => ({ createPipelineReviewShare: jest.fn(), PIPELINE_REVIEW_KIND: 'pipeline-review' }));
jest.mock('../../../../services/pipelineReviewExport', () => ({ downloadPipelineReviewXlsx: jest.fn() }));

const structure = { orgId: 'org-1', loading: false, error: null, version: { revision: 1, payload: { asOf: '2026-09-01', nodes: [{ id: 'n1', parentId: null, name: 'Lee Leader', kind: 'person' }], matches: { n1: ['hm-1'] } } } };
const renderPage = (search = '?group=Sales:n1&weeks=8&detail=0') => render(<MemoryRouter initialEntries={[`/pipeline-review${search}`]}><PipelineReviewV2 /></MemoryRouter>);
const openMore = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

beforeEach(() => {
  mockWidth = 390;
  jest.mocked(downloadPipelineReviewXlsx).mockReset();
  jest.mocked(useOrgStructure).mockReturnValue(structure as unknown as ReturnType<typeof useOrgStructure>);
});

describe('The Funnel report on a phone', () => {
  it('keeps Send a link beside the question and puts PDF and Excel in the one ⋯', () => {
    renderPage();
    expect(screen.getByRole('button', { name: 'Send a link' })).toBeTruthy();
    // One overflow menu, not two.
    expect(screen.queryByRole('button', { name: 'More export options' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save as PDF' })).toBeNull();
    const menu = openMore();
    const items = within(menu).getAllByRole('menuitem').map(item => item.textContent);
    expect(items.slice(0, 2)).toEqual(['Save as PDF', 'Download Excel']);
    // The file starts inside the tap.
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Download Excel' }));
    expect(downloadPipelineReviewXlsx).toHaveBeenCalledTimes(1);
  });

  it('says the filter note under the header and what the report covers under Edit report', () => {
    renderPage();
    expect(screen.getByText("Master filters don't apply to this report")).toBeTruthy();
    expect(screen.queryByText(/Weekly funnel counts for groups of your org chart/)).toBeNull();
    expect(screen.getByText(/^1 group · last 8 weeks · as of .* · 8 columns$/)).toBeTruthy();
  });

  it('builds the report in an Edit report sheet, each choice rewriting the line in place', async () => {
    renderPage();
    // The builder is not on the page; the report leads.
    expect(screen.queryByRole('region', { name: 'Build the report' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add a group' })).toBeNull();
    const line = screen.getByText(/^1 group · last 8 weeks/);
    fireEvent.click(screen.getByRole('button', { name: 'Edit report' }));
    const sheet = await screen.findByRole('dialog', { name: 'Edit report' });
    expect(within(sheet).getByRole('button', { name: 'Add a group' })).toBeTruthy();
    expect(within(sheet).queryByRole('button', { name: 'Jump to report' })).toBeNull();
    fireEvent.click(within(sheet).getByRole('button', { name: '12' }));
    expect(line.textContent).toMatch(/^1 group · last 12 weeks · as of .* · 8 columns$/);
  });

  it('points an empty report at Edit report, with a button to it', async () => {
    renderPage('');
    expect(screen.getByRole('heading', { name: 'No groups yet' })).toBeTruthy();
    expect(screen.getByText(/^In Edit report, add a group, give it a name/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Build the report' }));
    expect(await screen.findByRole('dialog', { name: 'Edit report' })).toBeTruthy();
  });

  it('folds each Roles included list under its heading', () => {
    renderPage();
    const roles = screen.getByRole('region', { name: 'Roles included in Sales' });
    const fold = within(roles).getByRole('button', { name: /Roles included · Sales/ });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(fold);
    expect(fold.getAttribute('aria-expanded')).toBe('true');
  });

  it("gives each group's open roles one View button and a line saying how they are set", async () => {
    renderPage('?group=Sales:n1&weeks=8');
    const panels = screen.getAllByRole('region', { name: 'Sales: open roles' });
    const panel = panels[panels.length - 1];
    expect(within(panel).queryByRole('group', { name: 'Compare pipeline metrics' })).toBeNull();
    const line = within(panel).getByText('Needs attention first');
    // The title row is the list's control row: the title on the left, View at its right, the line under it.
    const view = within(panel).getByRole('button', { name: 'View options: Needs attention first' });
    const titleRow = within(panel).getByRole('heading', { name: /^Open Req Status · / }).parentElement?.parentElement as HTMLElement;
    expect(titleRow.contains(view)).toBe(true);
    expect(titleRow.className).not.toContain('flex-wrap');
    expect(titleRow.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(view);
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    ['Sort by', 'Boxes show'].forEach(label => expect(within(sheet).getByText(label)).toBeTruthy());
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stale' }));
    expect(line.textContent).toBe('Needs attention first · boxes: stale');
  });

  it('keeps the wide page from 768px up', () => {
    mockWidth = 1024;
    renderPage();
    expect(screen.getByRole('button', { name: 'Save as PDF' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Download Excel' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Build the report' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit report' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Roles included · Sales/ })).toBeNull();
    // The wide ⋯ holds the related pages only; the page's tools are buttons.
    fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
    expect(screen.queryByRole('menuitem', { name: 'Save as PDF' })).toBeNull();
  });
});
