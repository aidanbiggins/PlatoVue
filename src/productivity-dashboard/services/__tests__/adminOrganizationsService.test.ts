/**
 * The Organizations overview client: one RPC, rows typed and nulls kept.
 */

import { fetchFirstVisitFunnel, fetchOrganizationsOverview } from '../adminOrganizationsService';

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

it('reads the first-visit funnel: nulls kept, events typed, unknown types and non-code values dropped', async () => {
  mockRpc.mockResolvedValue({
    data: [{
      organization_id: 'a', name: 'Alder Hiring', created_at: '2026-12-01T18:00:00Z', deleted_at: null, timezone: 'America/Los_Angeles',
      has_greenhouse: true, creator_email_confirmed: null, first_run_shown: null, sample_data_loaded: '1', sample_data_failed: 1,
      sample_data_failed_classes: ['persist', 7], gh_connect_succeeded: 1, gh_first_sync_ready: 1, gh_first_sync_minutes: 37,
      csv_import_succeeded: 0, first_value_shown: 0, first_value_opened: 0, return_days: 2,
      events: [
        { id: 'e1', type: 'sample_data_failed', at: '2026-12-01T18:06:00Z', codes: { error_class: 'persist', nested: { x: 1 } } },
        { id: 'e2', type: 'tab_view', at: '2026-12-01T18:07:00Z', codes: {} },
        { id: 'e3', type: 'session_started', at: 'not a date', codes: {} },
      ],
    }],
    error: null,
  });
  const [row] = await fetchFirstVisitFunnel();
  expect(mockRpc).toHaveBeenCalledWith('admin_first_visit_funnel');
  expect(row.first_run_shown).toBeNull();
  expect(row.creator_email_confirmed).toBeNull();
  expect(row.sample_data_loaded).toBe(1);
  expect(row.sample_data_failed_classes).toEqual(['persist']);
  expect(row.gh_first_sync_minutes).toBe(37);
  expect(row.events).toEqual([{ id: 'e1', type: 'sample_data_failed', at: new Date('2026-12-01T18:06:00Z'), codes: { error_class: 'persist' } }]);
});
