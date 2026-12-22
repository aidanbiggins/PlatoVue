import { assertDemoImportSafe } from '../dbService';

const mockRows = jest.fn();
jest.mock('../../../lib/supabase', () => {
  const client = {
    from: (table: string) => ({
      select: () => ({
        eq: (column: string, orgId: string) => ({ limit: () => mockRows(table, column, orgId) }),
      }),
    }),
  };
  return { supabase: client, default: client, getSupabaseClient: () => client, isLocalhost: false, ALLOW_SERVICE_ROLE: false };
});

beforeEach(() => mockRows.mockResolvedValue({ data: [], error: null }));

it('allows an empty organization after checking its ATS connection and existing data', async () => {
  await expect(assertDemoImportSafe('demo-org', false)).resolves.toBeUndefined();
  expect(mockRows).toHaveBeenCalledWith('gh_integrations', 'organization_id', 'demo-org');
  expect(mockRows).toHaveBeenCalledWith('requisitions', 'organization_id', 'demo-org');
});

it('blocks a connected organization even if its browser claims it holds demo data', async () => {
  mockRows.mockResolvedValueOnce({ data: [{ id: 'integration' }], error: null });
  await expect(assertDemoImportSafe('real-org', true)).rejects.toThrow('connected to Greenhouse');
});

it('blocks an unclassified nonempty organization', async () => {
  mockRows.mockResolvedValueOnce({ data: [], error: null }).mockResolvedValueOnce({ data: [{ req_id: 'real-req' }], error: null });
  await expect(assertDemoImportSafe('real-org', false)).rejects.toThrow('already has data');
});

it('allows a known demo refresh but still checks its connection', async () => {
  await expect(assertDemoImportSafe('demo-org', true)).resolves.toBeUndefined();
  expect(mockRows).toHaveBeenCalledTimes(1);
});

it('lets a retry through after a save that stopped halfway, once the server flag says example data', async () => {
  // The half-saved load left rows; the caller passes the server's flag (migration 133) as existingDemo.
  mockRows.mockResolvedValueOnce({ data: [], error: null }).mockResolvedValueOnce({ data: [{ req_id: 'half-saved' }], error: null });
  await expect(assertDemoImportSafe('demo-org', true)).resolves.toBeUndefined();
  expect(mockRows).not.toHaveBeenCalledWith('requisitions', 'organization_id', 'demo-org');
});

it.each(['42501', 'NETWORK'])('fails closed when the ATS check fails with %s', async code => {
  mockRows.mockResolvedValue({ data: null, error: { code } });
  await expect(assertDemoImportSafe('org', false)).rejects.toThrow('Cannot check the ATS connection');
});

it('fails closed when the existing-data check fails', async () => {
  mockRows.mockResolvedValueOnce({ data: [], error: null }).mockResolvedValueOnce({ data: null, error: { code: '42501' } });
  await expect(assertDemoImportSafe('org', false)).rejects.toThrow('Cannot verify');
});
