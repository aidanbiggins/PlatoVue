/**
 * The Organizations page on a phone: the Organizations | First visit |
 * Onboarding emails switch between whole views stays one visible picker under
 * the question (never a ⋯ item), and "Every view of this page is logged" is said once,
 * under the list. The one control row is the search and View; Show deleted
 * and the sort are in the View sheet, and one line under the search says how
 * the list is set (the counts the header used to say).
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { OrganizationsInternalV2 } from '../OrganizationsInternalV2';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true }));
jest.mock('../../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ userRole: 'super_admin' }),
}));

const mockFetch = jest.fn();
jest.mock('../../../../services/adminOrganizationsService', () => ({
  fetchOrganizationsOverview: (...a: any[]) => mockFetch(...a),
}));
const mockTemplates = jest.fn();
jest.mock('../../../../services/onboardingEmailTemplatesService', () => ({
  fetchOnboardingEmailTemplates: (...a: any[]) => mockTemplates(...a),
  saveOnboardingEmailTemplate: jest.fn(),
  sendOnboardingEmailTest: jest.fn(),
}));

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();
const org = (over: Record<string, unknown>) => ({
  organization_id: 'x', name: 'X', created_at: '2026-05-17T00:00:00Z', deleted_at: null,
  members: 1, admins: 1, has_greenhouse: false, greenhouse_last_sync: null,
  requisitions: 0, candidates: 0, events: 0, data_window_days: null, timezone: null,
  benchmarks_opt_in: false, mcp_show_people_names: false,
  mcp_calls_30d: 0, mcp_last_call: null, mcp_snapshot_built_at: null, mcp_pack_built_at: null,
  ...over,
});

const ROWS = [
  org({ organization_id: 'contoso', name: 'Contoso Ltd', members: 5, admins: 2, mcp_calls_30d: 45, mcp_last_call: hoursAgo(5) }),
  org({ organization_id: 'betaorg', name: 'Beta Org', created_at: '2026-04-29T00:00:00Z' }),
  org({ organization_id: 'gone', name: 'Gone Inc', created_at: '2026-01-01T00:00:00Z', deleted_at: '2026-09-01T00:00:00Z', members: 0, admins: 0 }),
];

beforeEach(() => {
  mockFetch.mockResolvedValue(ROWS);
  mockTemplates.mockResolvedValue([]);
});

describe('Organizations on a phone', () => {
  test('the view switch sits under the question; the audit line is said once, under the list', async () => {
    const { container } = render(<OrganizationsInternalV2 />);
    await screen.findByText('Contoso Ltd');
    // Three views do not fit one row at 360px, so a phone picks them from a list.
    fireEvent.click(screen.getByRole('combobox', { name: 'View' }));
    expect(await screen.findByRole('option', { name: 'Organizations' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'First visit' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'Onboarding emails' })).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: 'Organizations' }));
    await waitFor(() => expect(screen.queryByRole('option')).toBeNull());
    // Not also a ⋯ item.
    expect(screen.queryByRole('button', { name: 'More for this page' })).toBeNull();
    const audit = screen.getAllByText('Every view of this page is logged.');
    expect(audit).toHaveLength(1);
    // Last in the page, after the list.
    expect(container.firstElementChild?.lastElementChild).toBe(audit[0]);
  });

  test('Onboarding emails is the other view: the switch swaps the page for the editor, and back', async () => {
    render(<OrganizationsInternalV2 />);
    await screen.findByText('Contoso Ltd');
    fireEvent.click(screen.getByRole('combobox', { name: 'View' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Onboarding emails' }));
    await waitFor(() => expect(mockTemplates).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText('Contoso Ltd')).toBeNull();
    // The switch stays in the same place, so the way back is one pick.
    fireEvent.click(screen.getByRole('combobox', { name: 'View' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Organizations' }));
    expect(await screen.findByText('Contoso Ltd')).toBeTruthy();
  });
});

describe('Organizations search, View and state line on a phone', () => {
  test('one row of search and View, and one line with the counts and the order', async () => {
    render(<OrganizationsInternalV2 />);
    await screen.findByText('Contoso Ltd');
    expect(screen.getByRole('searchbox', { name: 'Search organizations' })).toBeTruthy();
    expect(screen.queryByRole('switch', { name: 'Show deleted organizations' })).toBeNull();
    expect(screen.queryByText(/every view is logged/)).toBeNull();
    expect(screen.queryByText('Sort by')).toBeNull();
    expect(screen.getByText('2 live · 1 deleted, hidden · most recent connector call first')).toBeTruthy();
  });

  test('the sheet shows deleted organizations and sorts; the line says so', async () => {
    render(<OrganizationsInternalV2 />);
    await screen.findByText('Contoso Ltd');
    fireEvent.click(screen.getByRole('button', { name: /^View options:/ }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    fireEvent.click(within(sheet).getByRole('switch', { name: 'Show deleted organizations' }));
    expect(await screen.findByText('Gone Inc')).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Name, A to Z' }));
    await waitFor(() => expect(screen.getByText('2 live · 1 deleted, shown · name, A to Z')).toBeTruthy());
  });
});
