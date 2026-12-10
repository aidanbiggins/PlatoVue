import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemberAccessEditor } from '../MemberAccessEditor';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { DEFAULT_CONFIG } from '../../../../types/config';

jest.mock('../../../../../lib/supabase', () => ({ supabase: null }));
jest.mock('../../../../hooks/dashboardContextObject', () => ({ useDashboard: jest.fn() }));
// The page list comes from the sidebar, whose provider import is stubbed as the sidebar's own tests do.
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
// The published org chart the team lock follows; none unless a test sets one.
let mockStructure: { version: unknown; loading: boolean; error: string | null } = { version: null, loading: false, error: null };
jest.mock('../../../../hooks/useOrgStructure', () => ({ useOrgStructure: () => mockStructure }));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { useDashboard } = require('../../../../hooks/dashboardContextObject');
beforeEach(() => { mockStructure = { version: null, loading: false, error: null }; });

const users = [
  { user_id: 'gh-recruiter-7', name: 'Jamie Recruiter', email: 'jamie@example.com' },
  { user_id: 'gh-hm-7', name: 'Jamie Recruiter', email: 'jamie@example.com' },
];

function renderEditor(onSave = jest.fn(), filters: Record<string, unknown> = {}) {
  useDashboard.mockReturnValue({
    state: {
      dataStore: { users, requisitions: [{ req_id: 'r1', recruiter_id: 'gh-recruiter-7' }], config: DEFAULT_CONFIG },
      filters: { dateRange: { startDate: new Date(2026, 6, 1), endDate: new Date(2026, 9, 1) }, useWeighted: false, normalizeByLoad: false, ...filters },
    },
  });
  render(
    <DataMaskingProvider>
      <MemberAccessEditor open member={{ userId: 'u1', email: 'Jamie@example.com' }} access={null} onSave={onSave} onClose={jest.fn()} />
    </DataMaskingProvider>,
  );
  return onSave;
}

it('restricts a member to chosen pages, hides pay, and locks them to their own reqs by email', () => {
  const onSave = renderEditor();
  fireEvent.click(screen.getByRole('button', { name: 'Restricted' }));
  fireEvent.click(screen.getByRole('button', { name: 'None' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Recruiter' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Open req status' }));
  fireEvent.click(screen.getByRole('checkbox', { name: /Hide base salary/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Their own reqs as recruiter' }));
  // Only the record that owns reqs, not the hiring manager record.
  expect(within(screen.getByTestId('access-lock-summary')).getByText(/Jamie Recruiter/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Save access' }));
  expect(onSave).toHaveBeenCalledWith({
    // In the sidebar's order: Roles before People.
    pages: ['tab:open-req-status', 'diagnose:recruiter'],
    lockedFilters: { recruiterIds: ['gh-recruiter-7'] },
    hideOfferPay: true,
  });
});

it('lists the pages by the sidebar sections, and not the two views folded into other pages', () => {
  renderEditor();
  fireEvent.click(screen.getByRole('button', { name: 'Restricted' }));
  const legends = Array.from(document.querySelectorAll('legend')).map(l => l.textContent);
  expect(legends).toEqual(['Top level', 'Roles', 'Results', 'People', 'Process', 'Plan']);
  expect(screen.getByRole('checkbox', { name: 'Command Center' })).toBeTruthy();
  expect(screen.getByRole('checkbox', { name: 'Data health' })).toBeTruthy();
  expect(screen.queryByRole('checkbox', { name: 'HM friction' })).toBeNull();
  expect(screen.queryByRole('checkbox', { name: 'Rebalancer' })).toBeNull();
});

it('reads an old row that names a folded page as a grant for the page it folded into, and saves only the parent', () => {
  useDashboard.mockReturnValue({
    state: {
      dataStore: { users, requisitions: [], config: DEFAULT_CONFIG },
      filters: { dateRange: { startDate: new Date(2026, 6, 1), endDate: new Date(2026, 9, 1) }, useWeighted: false, normalizeByLoad: false },
    },
  });
  const onSave = jest.fn();
  render(
    <DataMaskingProvider>
      <MemberAccessEditor open member={{ userId: 'u1', email: null }} access={{ pages: ['group:command-center', 'diagnose:hm-friction', 'plan:capacity-rebalancer'], lockedFilters: null, hideOfferPay: false }} onSave={onSave} onClose={jest.fn()} />
    </DataMaskingProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Restricted' }));
  expect(screen.getByRole('checkbox', { name: 'Hiring managers' }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('checkbox', { name: 'Capacity' }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('checkbox', { name: 'Overview' }).getAttribute('aria-checked')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: 'Save access' }));
  expect(onSave).toHaveBeenCalledWith({ pages: ['group:command-center', 'diagnose:hiring-managers', 'plan:capacity'], lockedFilters: null, hideOfferPay: false });
});

it('will not save a restriction with no pages', () => {
  renderEditor();
  fireEvent.click(screen.getByRole('button', { name: 'Restricted' }));
  fireEvent.click(screen.getByRole('button', { name: 'None' }));
  expect(screen.getByRole('alert').textContent).toMatch(/at least one page/);
  expect((screen.getByRole('button', { name: 'Save access' }) as HTMLButtonElement).disabled).toBe(true);
});

it('can copy the admin\'s own filters as the lock, and saves full access as full', () => {
  const onSave = renderEditor(jest.fn(), { functions: ['Engineering'] });
  fireEvent.click(screen.getByRole('button', { name: 'Restricted' }));
  fireEvent.click(screen.getByRole('button', { name: 'Use my current filters' }));
  expect(within(screen.getByTestId('access-lock-summary')).getByText(/Engineering/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Full access' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save access' }));
  expect(onSave).toHaveBeenCalledWith({ pages: null, lockedFilters: null, hideOfferPay: false });
});

it('closes whole-team pages while filters are fixed, and will not save a restriction that opens nothing', () => {
  renderEditor();
  fireEvent.click(screen.getByRole('button', { name: 'Restricted' }));
  fireEvent.click(screen.getByRole('button', { name: 'None' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Capacity' }));
  expect((screen.getByRole('button', { name: 'Save access' }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Their own reqs as recruiter' }));
  // Capacity cannot apply the fixed filters: greyed out, and nothing else is ticked.
  expect((screen.getByRole('checkbox', { name: 'Capacity' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getAllByText(/cannot apply fixed filters/).length).toBeGreaterThan(0);
  expect((screen.getByRole('button', { name: 'Save access' }) as HTMLButtonElement).disabled).toBe(true);
});

it('locks to their own reqs as hiring manager, and says in words why a button is off', () => {
  useDashboard.mockReturnValue({
    state: {
      dataStore: { users, requisitions: [{ req_id: 'r1', recruiter_id: 'someone-else', hiring_manager_id: 'gh-hm-7' }], config: DEFAULT_CONFIG },
      filters: { dateRange: { startDate: new Date(2026, 6, 1), endDate: new Date(2026, 9, 1) }, useWeighted: false, normalizeByLoad: false },
    },
  });
  const onSave = jest.fn();
  render(
    <DataMaskingProvider>
      <MemberAccessEditor open member={{ userId: 'u1', email: 'Jamie@example.com' }} access={null} onSave={onSave} onClose={jest.fn()} />
    </DataMaskingProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Restricted' }));
  // Nobody with this email owns a req as recruiter: the reason is on screen, not only a tooltip.
  expect((screen.getByRole('button', { name: 'Their own reqs as recruiter' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText(/No recruiter who owns reqs has the email Jamie@example.com/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Their own reqs as hiring manager' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save access' }));
  expect(onSave.mock.calls[0][0].lockedFilters).toEqual({ hiringManagerIds: ['gh-hm-7'] });
});


describe('their team as hiring manager', () => {
  const node = (id: string, parentId: string | null) => ({ id, parentId, name: id, title: null, location: null, employeeId: null, email: null, kind: 'person' });
  const teamUsers = [
    { user_id: 'gh-hm-odile', name: 'Odile Whitfield', email: 'odile@example.com' },
    { user_id: 'gh-hm-bastian', name: 'Bastian Ferraro', email: 'bastian@example.com' },
    { user_id: 'gh-hm-desmond', name: 'Desmond Lee', email: 'desmond@example.com' },
  ];
  function renderOdile(onSave = jest.fn()) {
    useDashboard.mockReturnValue({
      state: {
        dataStore: {
          users: teamUsers,
          requisitions: [{ req_id: 'r1', hiring_manager_id: 'gh-hm-odile' }, { req_id: 'r2', hiring_manager_id: 'gh-hm-bastian' }, { req_id: 'r3', hiring_manager_id: 'gh-hm-desmond' }],
          config: DEFAULT_CONFIG,
        },
        filters: { dateRange: { startDate: new Date(2026, 6, 1), endDate: new Date(2026, 9, 1) }, useWeighted: false, normalizeByLoad: false },
      },
    });
    render(
      <DataMaskingProvider>
        <MemberAccessEditor open member={{ userId: 'u1', email: 'odile@example.com' }} access={null} onSave={onSave} onClose={jest.fn()} />
      </DataMaskingProvider>,
    );
    return onSave;
  }

  it('locks to their own records with the team marker, and says how many managers it reaches today', () => {
    mockStructure = {
      loading: false, error: null,
      version: { payload: { schemaVersion: 2, asOf: '2026-10-01', sourceName: 'c', nodes: [node('odile', null), node('bastian', 'odile'), node('desmond', 'bastian')], matches: { odile: 'gh-hm-odile', bastian: 'gh-hm-bastian', desmond: 'gh-hm-desmond' } } },
    };
    const onSave = renderOdile();
    fireEvent.click(screen.getByRole('button', { name: 'Restricted' }));
    fireEvent.click(screen.getByRole('button', { name: "Their team's reqs as hiring manager" }));
    const summary = screen.getByTestId('access-lock-summary');
    expect(within(summary).getByText(/Odile Whitfield/)).toBeTruthy();
    expect(within(summary).getByText(/& team/)).toBeTruthy();
    expect(within(summary).getByText(/Today that is 3 hiring managers with reqs/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save access' }));
    expect(onSave.mock.calls[0][0].lockedFilters).toEqual({ hiringManagerIds: ['gh-hm-odile'], hiringManagerScope: ['team'] });
  });

  it('is off, with the reason, when no chart is published or they are not in it', () => {
    renderOdile();
    fireEvent.click(screen.getByRole('button', { name: 'Restricted' }));
    expect((screen.getByRole('button', { name: "Their team's reqs as hiring manager" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/No org chart is published/)).toBeTruthy();
  });
});
