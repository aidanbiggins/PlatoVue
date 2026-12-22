/**
 * The super-admin Organizations page: role guard, rows, the deleted toggle,
 * search and the audit notice. Rendered with mocked service data; the
 * component never writes anything (the audit row is the server's).
 */

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { OrganizationsInternalV2 } from '../OrganizationsInternalV2';

let mockRole: string | null = 'super_admin';
jest.mock('../../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ userRole: mockRole }),
}));

const mockFetch = jest.fn();
const mockFirstVisit = jest.fn();
jest.mock('../../../../services/adminOrganizationsService', () => ({
  fetchOrganizationsOverview: (...a: any[]) => mockFetch(...a),
  fetchFirstVisitFunnel: (...a: any[]) => mockFirstVisit(...a),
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
  org({ organization_id: 'contoso', name: 'Contoso Ltd', members: 5, admins: 2, has_greenhouse: true, greenhouse_last_sync: hoursAgo(2), requisitions: 1000, candidates: 50000, events: 120000, data_window_days: 400, timezone: 'America/Los_Angeles', mcp_show_people_names: true, mcp_calls_30d: 45, mcp_last_call: hoursAgo(5), mcp_snapshot_built_at: hoursAgo(6) }),
  org({ organization_id: 'betaorg', name: 'Beta Org', created_at: '2026-04-29T00:00:00Z', requisitions: 100 }),
  org({ organization_id: 'gone', name: 'Gone Inc', created_at: '2026-01-01T00:00:00Z', deleted_at: '2026-09-01T00:00:00Z', members: 0, admins: 0 }),
];

beforeEach(() => { mockRole = 'super_admin'; mockFetch.mockReset(); mockFirstVisit.mockReset(); });

it('loads the first-visit readout only when its view is chosen (each load is audited)', async () => {
  mockFetch.mockResolvedValue(ROWS);
  mockFirstVisit.mockResolvedValue([]);
  render(<OrganizationsInternalV2 />);
  await screen.findByText('Contoso Ltd');
  expect(mockFirstVisit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'First visit' }));
  expect(await screen.findByText('No new organizations')).toBeTruthy();
  expect(mockFirstVisit).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Every view of this page is logged.')).toBeTruthy();
});

it('is not available to anyone but a super admin, and never calls the service for them', () => {
  mockRole = 'admin';
  render(<OrganizationsInternalV2 />);
  expect(screen.getByText('Not available')).toBeTruthy();
  expect(mockFetch).not.toHaveBeenCalled();
});

it('renders one row per live organization with what it has connected, and hides deleted ones by default', async () => {
  mockFetch.mockResolvedValue(ROWS);
  render(<OrganizationsInternalV2 />);
  expect(await screen.findByText('Contoso Ltd')).toBeTruthy();
  expect(mockFetch).toHaveBeenCalledTimes(1);
  // The counts; the audit notice says once that every view is logged.
  expect(screen.getByText('2 live organizations · 1 deleted')).toBeTruthy();
  expect(screen.getByText('Every view of this page is logged.')).toBeTruthy();
  const contoso = screen.getByText('Contoso Ltd').closest('tr')!;
  expect(within(contoso).getByText('Connected')).toBeTruthy();
  expect(within(contoso).getByText(/45 in 30 d/)).toBeTruthy();
  expect(within(contoso).getByText('America/Los_Angeles')).toBeTruthy();
  expect(within(contoso).getByText('400 d')).toBeTruthy();
  expect(within(contoso).getByText('On')).toBeTruthy();
  const betaorg = screen.getByText('Beta Org').closest('tr')!;
  expect(within(betaorg).getByText('Not connected')).toBeTruthy();
  expect(within(betaorg).getByText('Never')).toBeTruthy();
  expect(within(betaorg).getByText('UTC (unset)')).toBeTruthy();
  expect(within(betaorg).getByText('all')).toBeTruthy();
  expect(screen.queryByText('Gone Inc')).toBeNull();
  // Most recent connector call first.
  const names = screen.getAllByRole('row').slice(1).map(r => r.textContent || '');
  expect(names[0]).toContain('Contoso Ltd');
});

it('shows deleted organizations with a badge when asked, and search narrows by name', async () => {
  mockFetch.mockResolvedValue(ROWS);
  render(<OrganizationsInternalV2 />);
  await screen.findByText('Contoso Ltd');
  fireEvent.click(screen.getByRole('switch', { name: 'Show deleted organizations' }));
  const gone = (await screen.findByText('Gone Inc')).closest('tr')!;
  expect(within(gone).getByText('deleted')).toBeTruthy();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search organizations' }), { target: { value: 'beta' } });
  expect(screen.getByText('Beta Org')).toBeTruthy();
  expect(screen.queryByText('Contoso Ltd')).toBeNull();
  fireEvent.change(screen.getByRole('searchbox', { name: 'Search organizations' }), { target: { value: 'zzz' } });
  expect(screen.getByText('No organizations match')).toBeTruthy();
});

it('says so when the load fails', async () => {
  mockFetch.mockRejectedValue(new Error('boom'));
  render(<OrganizationsInternalV2 />);
  expect((await screen.findByRole('alert')).textContent).toMatch(/couldn.t load organizations/i);
});

it('says no organizations yet when there are none and no search, and keeps the header and audit note', async () => {
  mockFetch.mockResolvedValue([]);
  render(<OrganizationsInternalV2 />);
  expect(await screen.findByText('No organizations yet')).toBeTruthy();
  expect(screen.getByText('Organizations appear here when someone signs up or is invited.')).toBeTruthy();
  expect(screen.getByText('Every view of this page is logged.')).toBeTruthy();
  expect(screen.queryByText('No organizations match')).toBeNull();
});

it('keeps the header and audit note above a failed load', async () => {
  mockFetch.mockRejectedValue(new Error('boom'));
  render(<OrganizationsInternalV2 />);
  await screen.findByRole('alert');
  expect(screen.getByRole('heading', { name: 'Organizations' })).toBeTruthy();
  expect(screen.getByText('Every view of this page is logged.')).toBeTruthy();
});
