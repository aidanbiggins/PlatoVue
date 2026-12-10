/**
 * The Organizations overview client: one RPC, rows typed and nulls kept.
 */

import { fetchOrganizationsOverview } from '../adminOrganizationsService';

const mockRpc = jest.fn();
jest.mock('../../../lib/supabase', () => ({
  supabase: { rpc: (...a: any[]) => mockRpc(...a) },
}));

beforeEach(() => { mockRpc.mockReset(); });

it('calls admin_organizations_overview once and types the rows, keeping nulls', async () => {
  mockRpc.mockResolvedValue({
    data: [{
      organization_id: 'a', name: 'Acme', created_at: '2026-05-01T00:00:00Z', deleted_at: null,
      members: '3', admins: '1', has_greenhouse: true, greenhouse_last_sync: '2026-10-09T02:00:00Z',
      requisitions: 7, candidates: 30, events: 90, data_window_days: null, timezone: null,
      benchmarks_opt_in: false, mcp_show_people_names: true, mcp_calls_30d: 1, mcp_last_call: null,
      mcp_snapshot_built_at: null, mcp_pack_built_at: '2026-10-09T03:05:00Z',
    }],
    error: null,
  });
  const rows = await fetchOrganizationsOverview();
  expect(mockRpc).toHaveBeenCalledTimes(1);
  expect(mockRpc).toHaveBeenCalledWith('admin_organizations_overview');
  expect(rows).toHaveLength(1);
  expect(rows[0].members).toBe(3);
  expect(rows[0].data_window_days).toBeNull();
  expect(rows[0].timezone).toBeNull();
  expect(rows[0].mcp_last_call).toBeNull();
  expect(rows[0].mcp_show_people_names).toBe(true);
  expect(rows[0].mcp_pack_built_at).toBe('2026-10-09T03:05:00Z');
});

it('surfaces the server error (a non super admin is refused there, not here)', async () => {
  mockRpc.mockResolvedValue({ data: null, error: { message: 'Only super admins can list organizations' } });
  await expect(fetchOrganizationsOverview()).rejects.toMatchObject({ message: /Only super admins/ });
});
