/**
 * Open req status on a phone: the header's one More menu, the totals in one row,
 * the View sheet and the line that says what the list holds, a copied link
 * said in a flash and the shared-targets warning in one compact line.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OpenReqStatus from '../OpenReqStatus';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Requisition } from '../../../types/entities';
import type { EvidenceRequest } from '../../../types/evidence';
import { OPENINGS_NO_ROWS } from '../openReqWords';

// A phone: every width check answers yes (a test that needs the wide page turns it off).
let mockPhone = true;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone, default: () => mockPhone }));

const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../hooks/useOrgStructure', () => ({ useOrgStructure: jest.fn() }));
const mockTargets: { error: string | null } = { error: null };
const mockReloadTargets = jest.fn();
jest.mock('../../../hooks/useOpenReqTargets', () => ({ useOpenReqTargets: () => ({ ready: !mockTargets.error, values: new Map(), error: mockTargets.error, reload: mockReloadTargets, save: jest.fn() }) }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useDataMasking: () => ({ mask: (value: string) => value }) }));
jest.mock('../OpenReqHistory', () => ({ OpenReqHistory: () => null }));
jest.mock('../OpenReqDetail', () => ({ OpenReqDetail: () => null }));
jest.mock('../OpenReqPortfolio', () => ({ OpenReqPortfolio: () => null }));

const requisitions = [
  { req_id: 'alpha', req_number: 'REQ-1', req_title: 'Alpha Engineer', status: RequisitionStatus.Open, hiring_manager_id: 'manager-1', raw_data: { openings: [{ id: 'a1', status: 'open', opened_at: '2026-07-01', application_id: null }] } },
  { req_id: 'beta', req_number: 'REQ-2', req_title: 'Beta Engineer', status: RequisitionStatus.Open, hiring_manager_id: 'manager-1', raw_data: { openings: [{ id: 'b1', status: 'open', opened_at: '2026-07-01', application_id: null }] } },
] as unknown as Requisition[];
const candidates = [
  { candidate_id: 'gh-app-1', ats_candidate_id: '1', name: null, req_id: 'alpha', disposition: CandidateDisposition.Active, current_stage: 'SCREEN', applied_at: new Date('2026-09-01T12:00:00') },
  { candidate_id: 'gh-app-2', ats_candidate_id: '2', name: null, req_id: 'alpha', disposition: CandidateDisposition.Active, current_stage: 'SCREEN', applied_at: new Date('2026-09-02T12:00:00') },
] as unknown as Candidate[];

const initialState = (rows = requisitions, people = candidates) => ({
  isLoading: false,
  freshness: { state: 'fresh', checkedAt: new Date() },
  filters: {},
  dataStore: { requisitions: rows, candidates: people, events: [], users: [{ user_id: 'manager-1', name: 'Manager One' }], config: DEFAULT_CONFIG, lastImportAt: new Date('2026-09-12T12:00:00Z') },
} as unknown as ReturnType<typeof useDashboard>['state']);
const setState = (state = initialState()) => jest.mocked(useDashboard).mockReturnValue({ state } as ReturnType<typeof useDashboard>);
const View = ({ search = '' }: { search?: string }) => <MemoryRouter initialEntries={[`/open-req-status${search}`]}><OpenReqStatus /></MemoryRouter>;
const lastRequest = (): EvidenceRequest => mockOpenEvidence.mock.calls[mockOpenEvidence.mock.calls.length - 1][0];

const openMore = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};
const clipboard = (writeText: jest.Mock) => Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });

beforeEach(() => {
  jest.clearAllMocks();
  mockPhone = true;
  mockTargets.error = null;
  setState();
  jest.mocked(useOrgStructure).mockReturnValue({ orgId: 'org-1', loading: false, error: null, version: null } as ReturnType<typeof useOrgStructure>);
});

describe('Open req status on a phone', () => {
  it('keeps the header to the question, the help and one More menu', () => {
    render(<View />);
    expect(screen.getByRole('button', { name: 'Show help' })).toBeTruthy();
    // Scope (when it is the whole workspace), related pages, copy link and Tools are off the face.
    expect(screen.queryByText(/^Scope:/)).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Related pages' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Copy link/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Portfolio tools' })).toBeNull();
    fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
    const items = within(screen.getByRole('menu')).getAllByRole('menuitem').map(item => item.textContent);
    expect(items.slice(0, 4)).toEqual(['Next useful steps', 'Inventory history', 'Reconcile counts', 'Copy link to this view']);
    // Which roles are listed, the sort and the help each have one home elsewhere.
    ['Data gaps', 'Paused roles', 'How to read this view', 'Needs attention first'].forEach(name => expect(items).not.toContain(name));
  });

  it('shows the totals in one row, with Need attention as the list\'s switch, said in place under the search', () => {
    render(<View />);
    const summary = screen.getByRole('region', { name: 'Portfolio summary' });
    fireEvent.click(within(summary).getByRole('button', { name: /^Open roles: 2\. Paused roles and review queues not counted/ }));
    expect(lastRequest().title).toBe('Open roles');
    fireEvent.click(within(summary).getByRole('button', { name: /^Openings to fill: 2\. Known for 2 of 2 roles/ }));
    expect(lastRequest().title).toBe('Openings to fill');
    // The phone drawer folds its description, so why there are no rows leads it.
    expect(render(<>{lastRequest().summary}</>).container.textContent).toBe(OPENINGS_NO_ROWS);
    expect(screen.getByText('Paused roles and review queues not counted')).toBeTruthy();
    // No second switch for the same thing.
    expect(screen.queryByRole('button', { name: 'Needs attention' })).toBeNull();
    const line = screen.getByText('All roles · needs attention first');
    const attention = within(summary).getByRole('button', { name: /^Need attention: / });
    expect(attention.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(attention);
    expect(attention.getAttribute('aria-pressed')).toBe('true');
    // The same line, new words: the list does not move.
    expect(line.textContent).toBe('Needs attention · needs attention first');
    fireEvent.click(attention);
    expect(attention.getAttribute('aria-pressed')).toBe('false');
    expect(line.textContent).toBe('All roles · needs attention first');
    // What the totals leave out is under the list.
    expect(screen.getByText('No paused roles in this scope')).toBeTruthy();
  });

  it('holds which roles are listed, the sort, grouping and the boxes in the View sheet', async () => {
    render(<View />);
    const line = screen.getByText('All roles · needs attention first');
    fireEvent.click(screen.getByRole('button', { name: 'View options: All roles · needs attention first' }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    ['Show', 'Sort by', 'Group by', 'Boxes show'].forEach(label => expect(within(sheet).getByText(label)).toBeTruthy());
    expect(within(sheet).queryByRole('button', { name: 'How to read this view' })).toBeNull();
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Include paused roles' }));
    expect(line.textContent).toBe('All roles + paused · needs attention first');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stale' }));
    expect(line.textContent).toBe('All roles + paused · needs attention first · boxes: stale');
  });

  it('says the longest view in short words that keep HM as written', () => {
    const { unmount } = render(<View search="?paused=1&sort=stage:SCREEN&group=hiringManager&pipeline=recent" />);
    // Fits its two lines at 360px (measured in the app's font: 36px tall).
    expect(screen.getByText('All roles + paused · most at Recruiter screen first · grouped by hiring manager · boxes: added 7d')).toBeTruthy();
    unmount();
    render(<View search="?view=paused&sort=stage:HM_SCREEN" />);
    expect(screen.getByText('Paused roles · most at HM screen first')).toBeTruthy();
  });

  it('says a copied link in a flash over the tab bar, not a notice above the list', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    clipboard(writeText);
    render(<View />);
    const flash = screen.getByTestId('flash-status');
    expect(flash.textContent).toBe('');
    fireEvent.click(within(openMore()).getByRole('menuitem', { name: 'Copy link to this view' }));
    await waitFor(() => expect(flash.textContent).toBe('Link copied'));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(new URLSearchParams(new URL(writeText.mock.calls[0][0]).search).get('workspace')).toBe('org-1');
    expect(screen.queryByText(/Live view copied/)).toBeNull();
  });

  it('keeps the link in the page to copy by hand when the phone refuses the clipboard', async () => {
    clipboard(jest.fn().mockRejectedValue(new Error('denied')));
    render(<View />);
    fireEvent.click(within(openMore()).getByRole('menuitem', { name: 'Copy link to this view' }));
    const link = await screen.findByRole('textbox', { name: 'Shared view link' });
    expect((link as HTMLInputElement).value).toContain('workspace=org-1');
    expect(screen.getByText(/Automatic copying is unavailable/)).toBeTruthy();
    expect(screen.getByTestId('flash-status').textContent).toBe('');
  });

  it('says shared target dates did not load in one compact line with Retry', () => {
    mockTargets.error = 'Network down';
    render(<View />);
    const lead = screen.getByText('Shared target dates did not load.');
    const notice = lead.closest('[role="status"]') as HTMLElement;
    expect(notice.textContent).toBe('Shared target dates did not load. Each role shows "Target not loaded" until they do; nothing has been changed. Retry');
    fireEvent.click(within(notice).getByRole('button', { name: 'Retry' }));
    expect(mockReloadTargets).toHaveBeenCalledTimes(1);
  });
});

describe('Open req status at 768 and wider', () => {
  it('keeps the titled shared-targets notice and no flash', () => {
    mockPhone = false;
    mockTargets.error = 'Network down';
    render(<View />);
    expect(screen.getByText('Shared target dates did not load')).toBeTruthy();
    expect(screen.queryByText('Shared target dates did not load.')).toBeNull();
    expect(screen.getByText('Each role shows "Target not loaded" until they do; nothing has been changed.')).toBeTruthy();
    expect(screen.queryByTestId('flash-status')).toBeNull();
    // Wider screens show the page's tools as actions; their ⋯ holds the related pages only.
    fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
    expect(screen.queryByRole('menuitem', { name: /Copy link/ })).toBeNull();
    expect(screen.getByText('Scope: Whole workspace')).toBeTruthy();
  });

  it('keeps the openings drawer as it was: the reason in its description, no summary', () => {
    mockPhone = false;
    render(<View />);
    fireEvent.click(screen.getAllByRole('button', { name: /Openings to fill/ })[0]);
    expect(lastRequest().description).toBe(OPENINGS_NO_ROWS);
    expect(lastRequest().summary).toBeUndefined();
  });
});
