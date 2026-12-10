/**
 * CountingRulesSettings — the org-wide counting rules on one page.
 *
 * The benchmark-sharing switch and the data-window, timezone and interview
 * sections moved here from Organization and access; the switch tests moved
 * with it. The three sub-components read the dashboard context and have
 * their own tests, so they are stubbed here.
 */

import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { CountingRulesSettings } from '../CountingRulesSettings';
import type { OrganizationMembership, UserRole } from '../../../types/auth';

const ORG = { id: 'org-1', name: 'Contoso Ltd', slug: 'contoso', created_at: '2026-01-01T00:00:00Z', created_by: null, deleted_at: null };

const membership = (role: 'admin' | 'member'): OrganizationMembership => ({
  id: 'membership-self', organization_id: ORG.id, organization: ORG, user_id: 'me', role, created_at: '2026-01-01T00:00:00Z',
});

let mockUserRole: UserRole | null = 'member';
let mockMemberships: OrganizationMembership[] = [membership('member')];

jest.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({
    currentOrg: ORG,
    userRole: mockUserRole,
    user: { id: 'me', email: 'me@example.com', memberships: mockMemberships, currentOrgId: ORG.id, isSuperAdmin: false },
  }),
}));

const mockGetOptIn = jest.fn();
const mockSetOptIn = jest.fn();
jest.mock('../../../services/benchmarksService', () => ({
  getBenchmarksOptIn: (...a: any[]) => mockGetOptIn(...a),
  setBenchmarksOptIn: (...a: any[]) => mockSetOptIn(...a),
}));

// Desktop unless a phone test says otherwise (jsdom has no matchMedia).
let mockPhone = false;
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => mockPhone }));

jest.mock('../DataWindowSettings', () => ({ DataWindowSettings: ({ canEdit }: { canEdit: boolean }) => <div data-testid="data-window" data-can-edit={String(canEdit)} /> }));
jest.mock('../TimezoneSettings', () => ({ TimezoneSettings: () => <div data-testid="timezone-settings" /> }));
jest.mock('../OfficeTimeZoneSettings', () => ({ OfficeTimeZoneSettings: () => <div data-testid="office-time-zones" /> }));
jest.mock('../ScorecardOnlyInterviewsSetting', () => ({ ScorecardOnlyInterviewsSetting: () => <div data-testid="scorecard-only-setting" /> }));

beforeEach(() => {
  mockUserRole = 'member';
  mockMemberships = [membership('member')];
  mockGetOptIn.mockReset().mockResolvedValue(false);
  mockSetOptIn.mockReset().mockResolvedValue(undefined);
});

function asAdmin() {
  mockUserRole = 'admin';
  mockMemberships = [membership('admin')];
}

const NAME = 'Share anonymous benchmarks with other PlatoVue customers';
const toggle = () => screen.getByRole('switch', { name: NAME });

describe('CountingRulesSettings sections', () => {
  it('hosts the data window, weeks, interviews and benchmarks for an admin, in that order', async () => {
    asAdmin();
    render(<CountingRulesSettings />);
    const headings = screen.getAllByRole('heading').map(h => h.textContent);
    expect(headings).toEqual(['Data window', 'Weeks and reports', 'Office time zones', 'Interviews', 'Benchmarks']);
    expect(screen.getByTestId('data-window').getAttribute('data-can-edit')).toBe('true');
    expect(screen.getByTestId('timezone-settings')).toBeTruthy();
    expect(screen.getByTestId('office-time-zones')).toBeTruthy();
    expect(screen.getByTestId('scorecard-only-setting')).toBeTruthy();
    await waitFor(() => expect(mockGetOptIn).toHaveBeenCalledWith(ORG.id));
  });

  it('shows the data window read-only, and no admin-only switches, to a plain member', () => {
    render(<CountingRulesSettings />);
    expect(screen.getByTestId('data-window').getAttribute('data-can-edit')).toBe('false');
    expect(screen.queryByTestId('timezone-settings')).toBeNull();
    expect(screen.queryByRole('switch', { name: NAME })).toBeNull();
    expect(mockGetOptIn).not.toHaveBeenCalled();
  });
});

describe('CountingRulesSettings benchmark sharing', () => {
  it('is off by default, with the one-line promise, for an admin', async () => {
    asAdmin();
    render(<CountingRulesSettings />);
    await waitFor(() => expect(mockGetOptIn).toHaveBeenCalledWith(ORG.id));
    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('false'));
    // Where the comparison appears, and when, is in the page's help.
    expect(screen.getByText('Only a median and a count leave your workspace, never names, roles or candidates.')).toBeTruthy();
  });

  it('grants, then revokes', async () => {
    asAdmin();
    render(<CountingRulesSettings />);
    await waitFor(() => expect(toggle().hasAttribute('disabled')).toBe(false));
    fireEvent.click(toggle());
    await waitFor(() => expect(mockSetOptIn).toHaveBeenCalledWith(ORG.id, true));
    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('true'));
    await screen.findByText('Benchmark sharing is on');
    await waitFor(() => expect(toggle().hasAttribute('disabled')).toBe(false));
    fireEvent.click(toggle());
    await waitFor(() => expect(mockSetOptIn).toHaveBeenLastCalledWith(ORG.id, false));
    await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('false'));
  });

  it('rolls back and shows the server message when the change is refused', async () => {
    asAdmin();
    mockSetOptIn.mockRejectedValue(new Error('Only organization admins can change benchmark sharing'));
    render(<CountingRulesSettings />);
    await waitFor(() => expect(toggle().hasAttribute('disabled')).toBe(false));
    fireEvent.click(toggle());
    await screen.findByText('Only organization admins can change benchmark sharing');
    expect(toggle().getAttribute('aria-checked')).toBe('false');
  });
});

describe('CountingRulesSettings on a phone', () => {
  beforeEach(() => { mockPhone = true; asAdmin(); });
  afterEach(() => { mockPhone = false; });

  it('puts the office list last, so the Interviews and Benchmarks switches are not behind it', async () => {
    render(<CountingRulesSettings />);
    const headings = screen.getAllByRole('heading').map(h => h.textContent);
    expect(headings).toEqual(['Data window', 'Weeks and reports', 'Interviews', 'Benchmarks', 'Office time zones']);
    await waitFor(() => expect(mockGetOptIn).toHaveBeenCalledWith(ORG.id));
  });

  it('says the switch saved in a flash, not a notice at the top of the page', async () => {
    render(<CountingRulesSettings />);
    await waitFor(() => expect((toggle() as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(toggle());
    await waitFor(() => expect(screen.getByTestId('flash-status').textContent).toBe('Benchmark sharing is on'));
    expect(screen.getAllByText('Benchmark sharing is on')).toHaveLength(1);
  });
});
