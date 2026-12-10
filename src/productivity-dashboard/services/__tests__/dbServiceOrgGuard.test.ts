/**
 * dbService org_id Guard — Regression tests.
 *
 * Proves that null/empty org_id cannot trigger destructive paths.
 * These are defense-in-depth invariants: every exported mutating function
 * must reject falsy org_id before touching the database.
 */

// Provide a truthy mock client so the "client not configured" check passes
// and execution reaches the org_id guards we're testing.
import {
  fetchDashboardData,
  persistDashboardData,
  clearAllData,
  deleteAllOrgData,
  createSnapshotFromImport,
} from '../dbService';

jest.mock('../../../lib/supabase', () => {
  const stub = { from: jest.fn() };
  return {
    __esModule: true,
    default: stub,
    supabase: stub,
    getSupabaseClient: () => stub,
    isLocalhost: false,
    ALLOW_SERVICE_ROLE: false,
  };
});

describe('dbService org_id guard invariants', () => {
  it('createSnapshotFromImport throws on empty string org_id', async () => {
    await expect(
      createSnapshotFromImport([], [], '', {})
    ).rejects.toThrow('organizationId is required');
  });

  it('persistDashboardData throws on empty string org_id', async () => {
    await expect(
      persistDashboardData([], [], [], [], '')
    ).rejects.toThrow('Organization ID is required');
  });

  it('clearAllData throws on null org_id', async () => {
    await expect(
      clearAllData(null)
    ).rejects.toThrow('orgId is required');
  });

  it('deleteAllOrgData throws on empty string org_id', async () => {
    await expect(
      deleteAllOrgData('')
    ).rejects.toThrow('orgId is required');
  });

  it('fetchDashboardData returns empty data on null org_id (non-destructive)', async () => {
    const result = await fetchDashboardData(null);
    expect(result.requisitions).toEqual([]);
    expect(result.candidates).toEqual([]);
    expect(result.events).toEqual([]);
    expect(result.users).toEqual([]);
  });
});
