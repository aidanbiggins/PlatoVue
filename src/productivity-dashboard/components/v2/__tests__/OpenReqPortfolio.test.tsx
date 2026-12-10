import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { OpenReqPortfolio } from '../OpenReqPortfolio';
import { ReportingLinesOn } from '../common/personLine';
import type { OpenReqRow } from '../../../services/openReqStatusService';

// The portfolio's pipeline cells read the store to name the requisition and
// owners on their evidence rows, and open the shared drawer. Both are mocked
// here so this suite keeps testing the table, not the dashboard provider.
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], users: [] } } }),
}));
jest.mock('../evidence', () => ({
  useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }),
}));

const row = {
  req: { req_id: 'req-1', req_number: 'JR101', req_title: 'Platform Engineer', function: 'Engineering', recruiter_id: 'recruiter-1', opened_at: new Date('2026-09-01') },
  managerIds: ['manager-1', 'manager-2'], remaining: 2, applications: Array.from({ length: 3 }, () => ({})),
  stages: [{ name: 'Native interview', canonical: 'ONSITE', count: 3 }],
  signals: [], condition: 'Unable to assess', lastActivity: { at: new Date('2026-09-11T12:00:00Z'), label: 'Interview completed' },
} as unknown as OpenReqRow;
const users = new Map([['manager-1', 'Private manager'], ['manager-2', 'Private manager'], ['recruiter-1', 'Private recruiter']]);

it('offers direct, keyboard-accessible entry points into the correct evidence', () => {
  const onSelect = jest.fn();
  render(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={users} mask={() => 'Masked person'} onSelect={onSelect} />);
  expect(screen.getByRole('table', { name: 'Compare open requisitions' })).not.toBeNull();
  expect(screen.queryByText(/Private/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Platform Engineer' }));
  expect(onSelect).toHaveBeenLastCalledWith('req-1', 'overview');
  fireEvent.click(screen.getByRole('button', { name: 'Opening evidence for JR101' }));
  expect(onSelect).toHaveBeenLastCalledWith('req-1', 'openings');
  fireEvent.click(screen.getByRole('button', { name: 'Pipeline for JR101: Review 0, Screen 0, Interview 3, Offer 0, Other 0' }));
  expect(onSelect).toHaveBeenLastCalledWith('req-1', 'pipeline');
  expect(screen.getByText('No verified date to measure pipeline inactivity')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Review stage history' }));
  expect(onSelect).toHaveBeenLastCalledWith('req-1', 'overview');
});

it('keeps unknown openings visibly different from zero and removes repeated posting caveats', () => {
  render(<OpenReqPortfolio rows={[{ ...row, remaining: null }]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} />);
  expect(screen.getByRole('button', { name: 'Opening evidence for JR101' }).textContent).toBe('Unknown');
  expect(screen.getByRole('button', { name: 'Confirm opening count' })).not.toBeNull();
  expect(screen.queryByText(/LinkedIn/)).toBeNull();
  expect(screen.queryByText(/on track/i)).toBeNull();
});

it('leads the next step with its label and puts the evidence number where the eye lands', () => {
  const stalled = { ...row, condition: 'Needs attention', movementBusinessDays: 30, signals: [{ id: 'no-movement', title: 'No movement' }] } as unknown as OpenReqRow;
  render(<OpenReqPortfolio rows={[stalled]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} />);
  const step = screen.getByRole('button', { name: 'Review stalled movement' });
  const evidence = document.getElementById(step.getAttribute('aria-describedby') as string) as HTMLElement;
  expect(evidence.textContent).toBe('Flagged: 30 business days without movement');
  expect(evidence.querySelector('strong')?.textContent).toBe('30');
});

it('keeps the people in their own labelled column and the department beside the req number', () => {
  render(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={users} mask={() => 'Masked person'} onSelect={jest.fn()} />);
  expect(screen.getByText('HM').tagName).toBe('DT');
  expect(screen.getByText('Recruiter').tagName).toBe('DT');
  expect(screen.getByText('JR101').closest('p')?.textContent).toBe('JR101 · Engineering');
});

it('says a target is loading or not loaded, rather than offering to set one, until the shared targets are read', () => {
  const onTarget = jest.fn();
  const { rerender } = render(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} onTarget={onTarget} targetFor={() => ({ date: null, source: 'Not loaded' })} />);
  expect(screen.getByText('Target not loaded')).not.toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit shared target for JR101' })).toBeNull();

  rerender(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} onTarget={onTarget} targetFor={() => ({ date: null, source: 'Unavailable' })} />);
  expect(screen.getByRole('button', { name: 'Edit shared target for JR101' }).textContent).toBe('Set target start');
});

it('shows the target read-only where there is nothing to edit it with', () => {
  render(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} targetFor={() => ({ date: '2026-11-04', source: 'TTF SLA' })} />);
  expect(screen.queryByRole('button', { name: 'Edit shared target for JR101' })).toBeNull();
  expect(screen.getByText('Target Nov 4')).not.toBeNull();
});

it('says a target is loading while the shared targets are read', () => {
  render(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} onTarget={jest.fn()} targetFor={() => ({ date: null, source: 'Loading' })} />);
  expect(screen.getByText('Target loading…')).not.toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit shared target for JR101' })).toBeNull();
});

it('opens a person\'s page from their name, and narrows the master filter only from the explicit button beside it', () => {
  const onPerson = jest.fn();
  const onOpenPerson = jest.fn();
  const named = new Map([['manager-1', 'Ana Lee'], ['manager-2', 'Bo Chan'], ['recruiter-1', 'Cy Diaz']]);
  render(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={named} mask={name => name} onSelect={jest.fn()} onPerson={onPerson} onOpenPerson={onOpenPerson} />);
  const manager = screen.getByRole('button', { name: 'Bo Chan: open their page' });
  expect(manager.textContent).toBe('Bo Chan');
  fireEvent.click(manager);
  expect(onOpenPerson).toHaveBeenLastCalledWith('hiringManager', 'manager-2');
  expect(onPerson).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Cy Diaz: open their page' }));
  expect(onOpenPerson).toHaveBeenLastCalledWith('recruiter', 'recruiter-1');
  const only = screen.getByRole('button', { name: "Only Bo Chan's roles" });
  fireEvent.click(only);
  expect(onPerson).toHaveBeenLastCalledWith('hiringManager', 'manager-2');
  fireEvent.click(screen.getByRole('button', { name: "Only Cy Diaz's roles" }));
  expect(onPerson).toHaveBeenLastCalledWith('recruiter', 'recruiter-1');
  expect(screen.getByText('HM').nextElementSibling?.textContent).toBe('Ana Lee, Bo Chan');
});

it('keeps the names as plain text where nothing can open or filter by them (a shared link)', () => {
  render(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={users} mask={() => 'Masked person'} onSelect={jest.fn()} />);
  expect(screen.queryByRole('button', { name: /open their page|Only .* roles/ })).toBeNull();
  expect(screen.getByText('Recruiter').nextElementSibling?.textContent).toBe('Masked person');
  expect(screen.getByText('HM').nextElementSibling?.textContent).toBe('Masked person');
});

it('links to the role page only when the page can be opened', () => {
  const onOpenRole = jest.fn();
  const { rerender } = render(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} onOpenRole={onOpenRole} />);
  fireEvent.click(screen.getByRole('button', { name: 'Role page for Platform Engineer' }));
  expect(onOpenRole).toHaveBeenCalledWith('req-1');
  // A shared link or the landing passes no handler: no dead link to a sign-in wall.
  rerender(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} />);
  expect(screen.queryByRole('button', { name: 'Role page for Platform Engineer' })).toBeNull();
});

it('says how long a role has been open in words, not as a reported age', () => {
  render(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-10-23')} users={users} mask={name => name} onSelect={jest.fn()} />);
  expect(screen.getByText('Open 52 days')).not.toBeNull();
  expect(screen.queryByText(/Reported age/)).toBeNull();
});

it('names a target\'s source in plain words', () => {
  const { rerender } = render(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} targetFor={() => ({ date: '2026-11-04', source: 'TTF SLA' })} />);
  expect(screen.getByText(/time-to-fill goal/)).not.toBeNull();
  rerender(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} targetFor={() => ({ date: '2026-11-04', source: 'Source target' })} />);
  expect(screen.getByText(/from ATS/)).not.toBeNull();
  rerender(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} targetFor={() => ({ date: '2026-11-04', source: 'Shared override' })} />);
  expect(screen.getByText(/set by your team/)).not.toBeNull();
});

it('sorts from the shared column headers, and from a "Sort by" picker where the headers are not on screen', () => {
  const onSort = jest.fn();
  render(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} sort="priority" onSort={onSort} />);
  fireEvent.click(screen.getByRole('columnheader', { name: /^Latest activity/ }));
  expect(onSort).toHaveBeenLastCalledWith('activity');
  fireEvent.click(screen.getByRole('columnheader', { name: /^Role & team/ }));
  expect(onSort).toHaveBeenLastCalledWith('title');
  expect(screen.getByRole('columnheader', { name: /^Next step/ }).getAttribute('aria-sort')).toBe('descending');
  expect(screen.getByText('Sort by')).not.toBeNull();
});

it('draws no picker and no sortable headers without a sort', () => {
  render(<OpenReqPortfolio rows={[row]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} />);
  expect(screen.queryByText('Sort by')).toBeNull();
  expect(screen.getByRole('columnheader', { name: 'Role & team' }).getAttribute('aria-sort')).toBeNull();
});

// The card itself is the app shell's layer (common/ReportingLineHover); a name only carries the mark.
describe('the reporting line on owner names', () => {
  const single = { ...row, managerIds: ['manager-1'] } as unknown as OpenReqRow;
  const inLayer = (ui: React.ReactElement) => render(<ReportingLinesOn.Provider value={{ idsForName: () => [] }}>{ui}</ReportingLinesOn.Provider>);

  it('marks both owners for the card, with no native tooltip to cover it', () => {
    inLayer(<OpenReqPortfolio rows={[single]} cutoff={new Date('2026-09-12')} users={users} mask={name => `Masked ${name.split(' ')[1]}`} onSelect={jest.fn()} onOpenPerson={jest.fn()} />);
    const manager = screen.getByRole('button', { name: 'Masked manager: open their page' });
    expect(manager.getAttribute('data-person-line')).toBe('manager-1');
    expect(manager.getAttribute('title')).toBeNull();
    const recruiter = screen.getByRole('button', { name: 'Masked recruiter: open their page' });
    expect(recruiter.getAttribute('data-person-line')).toBeTruthy();
    expect(recruiter.getAttribute('title')).toBeNull();
  });

  it('keeps the name a plain link: a click opens their page', () => {
    const onOpenPerson = jest.fn();
    inLayer(<OpenReqPortfolio rows={[single]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} onOpenPerson={onOpenPerson} />);
    fireEvent.click(screen.getByRole('button', { name: 'Private manager: open their page' }));
    expect(onOpenPerson).toHaveBeenCalledWith('hiringManager', 'manager-1');
  });

  it('makes a plain name focusable, so keyboard and touch reach the line where the name opens no page', () => {
    inLayer(<OpenReqPortfolio rows={[single]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} />);
    const name = screen.getByText('Private manager');
    expect(name.getAttribute('tabindex')).toBe('0');
    expect(name.getAttribute('data-person-line')).toBe('manager-1');
  });

  it("carries every account of a name shown once, so the card finds whichever is in the chart", () => {
    const twoAccounts = { ...row, managerIds: ['manager-2', 'manager-1'] } as unknown as OpenReqRow;
    inLayer(<OpenReqPortfolio rows={[twoAccounts]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} onOpenPerson={jest.fn()} />);
    expect(screen.getByRole('button', { name: 'Private manager: open their page' }).getAttribute('data-person-line')).toBe('manager-2 manager-1');
  });

  it('adds nothing outside the app shell (a shared link): no mark, no extra focus stop, the title stays', () => {
    render(<OpenReqPortfolio rows={[single]} cutoff={new Date('2026-09-12')} users={users} mask={name => name} onSelect={jest.fn()} onOpenPerson={jest.fn()} />);
    const manager = screen.getByRole('button', { name: 'Private manager: open their page' });
    expect(manager.getAttribute('title')).toBe("Open Private manager's page");
    expect(manager.getAttribute('data-person-line')).toBeNull();
  });
});
