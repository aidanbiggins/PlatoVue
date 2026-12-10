/**
 * ChaseList — collapsed by person, filtered by text and escalation, with
 * the ATS link on every row that has both ids. Which recruiters' roles it
 * covers is the master Recruiters filter's job: the list has no picker.
 *
 * Rows carry candidate ids only. The candidate cell is <CandidateLabel>,
 * which resolves names for the rows on screen (expanded groups) when the
 * account may see them, applies the per-device mask, and otherwise prints
 * the truthful id-derived label ("Application 1").
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { ChaseList, groupChase } from '../ChaseList';
import { DEFAULT_INTERVIEWER_LOAD_CONFIG, type ChaseItem } from '../../../../services/interviewerLoadService';

const mockUseAuth = jest.fn();
const mockResolve = jest.fn();
const mockOrgHasNames = jest.fn();
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: (...a: unknown[]) => mockResolve(...a),
  organizationHasCandidateNames: (...a: unknown[]) => mockOrgHasNames(...a),
}));

const ORG = '10000000-0000-0000-0000-000000000001';
/** A synthetic name that must only ever appear for a permitted, unmasked viewer. */
const CANARY = 'Zed Fixture-Private';

const item = (o: Partial<ChaseItem>): ChaseItem => ({
  interviewerId: 'i1', interviewerName: 'Ian Engineer', candidateId: 'gh-app-1', atsCandidateId: '9',
  reqId: 'R1', reqTitle: 'Engineer', recruiterId: 'rec1', recruiterName: 'Rae Recruiter',
  kit: 'Onsite Panel', endedAt: new Date('2026-09-01T10:00:00Z'), hoursOverdue: 30, escalate: false, ...o,
});
const mask = (v: string) => v;

const CHASE: ChaseItem[] = [
  item({ candidateId: 'gh-app-1', hoursOverdue: 100, escalate: true }),
  item({ candidateId: 'gh-app-2', hoursOverdue: 10, reqTitle: 'Analyst', recruiterId: 'rec2', recruiterName: 'Sam Sourcer' }),
  // No ATS person id: the row gets no Greenhouse link rather than a guessed one.
  item({ interviewerId: 'i2', interviewerName: 'Jo Engineer', candidateId: 'gh-app-3', hoursOverdue: 5, atsCandidateId: null }),
];

function renderList(chase: ChaseItem[], masked = false, config = DEFAULT_INTERVIEWER_LOAD_CONFIG) {
  localStorage.setItem('dataMaskingEnabled', String(masked));
  return render(
    <DataMaskingProvider>
      <ChaseList chase={chase} config={config} mask={mask} />
    </DataMaskingProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true });
  mockResolve.mockResolvedValue({ names: new Map([['gh-app-1', CANARY]]), status: 'ok' });
  mockOrgHasNames.mockResolvedValue(true);
});

describe('groupChase', () => {
  it('groups by interviewer, most owed first, items most overdue first', () => {
    const g = groupChase(CHASE);
    expect(g.map(x => x.name)).toEqual(['Ian Engineer', 'Jo Engineer']);
    expect(g[0].items.map(x => x.candidateId)).toEqual(['gh-app-1', 'gh-app-2']);
    expect(g[0].escalate).toBe(1);
  });
});

describe('ChaseList', () => {
  it('starts collapsed, shows the count and the oldest, and expands one person', async () => {
    renderList(CHASE);
    expect(screen.getByText('Scorecards to chase (3, 2 people)')).toBeTruthy();
    expect(screen.queryByText('Analyst')).toBeNull();
    // Nothing is on screen yet, so no name is asked for.
    expect(mockResolve).not.toHaveBeenCalled();
    const ian = screen.getByRole('button', { name: /Ian Engineer/ });
    expect(ian.getAttribute('aria-expanded')).toBe('false');
    // The toggle lies under the header line (the name over it is a link), so it carries the line as its name.
    expect(ian.getAttribute('aria-label')).toContain('2 scorecards owed · oldest 4d overdue');
    expect(ian.getAttribute('aria-label')).toContain('1 to escalate');
    fireEvent.click(ian);
    expect(ian.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('Analyst')).toBeTruthy();
    // Only the expanded rows are resolved (D7), never Jo's collapsed row.
    await waitFor(() => expect(mockResolve).toHaveBeenCalledTimes(1));
    expect(mockResolve).toHaveBeenCalledWith(ORG, ['gh-app-1', 'gh-app-2'], expect.anything());
    // The permitted viewer sees the name; the row without one keeps its truthful label.
    await waitFor(() => expect(screen.getByText(CANARY)).toBeTruthy());
    expect(screen.getByText('Application 2')).toBeTruthy();
    // Both Ian rows carry an ATS person id, so both link into Greenhouse, labelled by what the row prints.
    const links = screen.getAllByRole('link', { name: /in Greenhouse$/ });
    expect(links).toHaveLength(2);
    expect(screen.getByRole('link', { name: `Open ${CANARY} in Greenhouse` }).getAttribute('href')).toBe('https://app.greenhouse.io/people/9?application_id=1');
    expect(screen.getByRole('link', { name: 'Open Application 2 in Greenhouse' }).getAttribute('href')).toBe('https://app.greenhouse.io/people/9?application_id=2');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('gives no Greenhouse link to a row without an ATS person id', async () => {
    renderList(CHASE);
    fireEvent.click(screen.getByRole('button', { name: /Jo Engineer/ }));
    await waitFor(() => expect(mockResolve).toHaveBeenCalledWith(ORG, ['gh-app-3'], expect.anything()));
    expect(screen.getByText('Application 3')).toBeTruthy();
    expect(screen.queryByRole('link', { name: /in Greenhouse$/ })).toBeNull();
  });

  it('prints the id-derived label, one notice and no name for an account without the grant', async () => {
    mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: false });
    const { container } = renderList(CHASE);
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
    expect(screen.getByRole('status').textContent).toMatch(/hidden for your account/);
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByText('Application 1')).toBeTruthy();
    expect(screen.getByText('Application 3')).toBeTruthy();
    expect(container.innerHTML).not.toContain(CANARY);
    expect(mockResolve).not.toHaveBeenCalled();
    // The link stays: the id is opaque and Greenhouse enforces its own access (D12).
    expect(screen.getByRole('link', { name: 'Open Application 1 in Greenhouse' })).toBeTruthy();
  });

  it('masks a resolved name on this device when the toggle is on', async () => {
    const { container } = renderList(CHASE, true);
    fireEvent.click(screen.getByRole('button', { name: /Ian Engineer/ }));
    await waitFor(() => expect(screen.getByText(/^Person_/)).toBeTruthy());
    expect(container.innerHTML).not.toContain(CANARY);
  });

  it('expands and collapses everyone at once', () => {
    renderList(CHASE);
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    expect(screen.getAllByRole('button', { expanded: true })).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
    expect(screen.queryAllByRole('button', { expanded: true })).toHaveLength(0);
  });

  it('filters to escalations and by text, with no recruiter picker of its own', () => {
    renderList(CHASE);
    // The master Recruiters filter scopes the list; there is no second picker beside it.
    expect(screen.queryByRole('combobox', { name: 'Recruiter' })).toBeNull();
    expect(screen.queryByText('All recruiters')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Escalate only' }));
    expect(screen.getByText('Scorecards to chase (1 of 3, 1 person)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Escalate only' }));

    const filter = screen.getByLabelText('Filter scorecards to chase');
    fireEvent.change(filter, { target: { value: 'jo eng' } });
    expect(screen.getByText('Scorecards to chase (1 of 3, 1 person)')).toBeTruthy();
    // The candidate matches on the label every account sees, the id-derived one.
    fireEvent.change(filter, { target: { value: 'application 2' } });
    expect(screen.getByText('Scorecards to chase (1 of 3, 1 person)')).toBeTruthy();
    // The search still finds a recruiter's name on the rows.
    fireEvent.change(filter, { target: { value: 'sam sourcer' } });
    expect(screen.getByText('Scorecards to chase (1 of 3, 1 person)')).toBeTruthy();
    fireEvent.change(filter, { target: { value: 'nobody' } });
    expect(screen.getByText('Nothing matches these filters.')).toBeTruthy();
  });

  it('says so when nothing is overdue', () => {
    renderList([]);
    expect(screen.getByText('No scorecard is more than 24 hours overdue.')).toBeTruthy();
  });

  it('reads the chase mark from the report config, not a fixed 24 hours', () => {
    renderList([], false, { ...DEFAULT_INTERVIEWER_LOAD_CONFIG, chaseAfterHours: 12 });
    expect(screen.getByText('No scorecard is more than 12 hours overdue.')).toBeTruthy();
  });
});
