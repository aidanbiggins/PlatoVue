/**
 * useDataLifecycle hook tests
 *
 * Tests the data import/fetch/reset/clear pipeline:
 * - Permission checks (canImportData gate)
 * - CSV import pipeline (parse → persist → dispatch)
 * - Error code mapping (42501, 401)
 * - Org data loading on org change
 * - Refetch, reset, clear operations
 * - Candidate names (D9): "Store names" posts them to the protected store
 *   only after the rows persist; "Leave names out" drops them. A name never
 *   rides on a row, a dispatch or a persisted payload.
 *
 * NOTE: CRA sets `resetMocks: true`, so all jest.fn() implementations
 * are cleared between tests. We use explicit factories to avoid loading
 * the real services barrel (import.meta.url), then re-establish return
 * values in beforeEach.
 */

import { renderHook, act } from '@testing-library/react';
import { useDataLifecycle } from '../useDataLifecycle';
import { DEFAULT_CONFIG } from '../../types/config';
import type { DashboardAction } from '../useDashboardContext';

// ---- Mock factories (avoid loading real barrel due to import.meta.url) ----

jest.mock('../../services', () => ({
  importCsvData: jest.fn(),
  extractAllStages: jest.fn(),
  autoSuggestMappings: jest.fn(),
  createStageMappingConfig: jest.fn(),
  calculateDataHealth: jest.fn(),
}));

jest.mock('../../services/dbService', () => ({
  assertDemoImportSafe: jest.fn(),
  fetchDashboardDataWithMeta: jest.fn(),
  persistDashboardData: jest.fn(),
  clearAllData: jest.fn(),
  orgHasBareImportIds: jest.fn(),
  orgHasGreenhouseRows: jest.fn(),
  onReconcileComplete: jest.fn(),
}));

jest.mock('../../services/ingestService', () => ({
  ingestRows: jest.fn(),
}));

jest.mock('../../services/snapshotStore', () => ({
  getDatasetSnapshot: jest.fn(),
  getMetricsSnapshot: jest.fn(),
  saveDatasetSnapshot: jest.fn(),
}));

jest.mock('../../services/configService', () => ({
  loadOrgConfig: jest.fn(),
  saveOrgConfig: jest.fn(),
  migrateLocalStorageConfig: jest.fn(),
}));

jest.mock('../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  ingestCandidateNames: jest.fn(),
}));

jest.mock('../../services/analyticsService', () => ({
  trackEvent: jest.fn(),
}));

jest.mock('../../utils/sampleDataGenerator', () => ({
  generateDemoSnapshots: jest.fn(),
  parseDemoDataForSnapshots: jest.fn(),
  generateSnapshotsFromLoadedData: jest.fn(),
}));

jest.mock('../../services/coverageMetricsService', () => ({
  computeCoverageMetrics: jest.fn(),
}));

jest.mock('../../services/repairSuggestionsService', () => ({
  generateRepairSuggestions: jest.fn(),
}));

jest.mock('../../services/csvParser', () => ({
  detectUnmappedHeaders: jest.fn(),
}));

// ---- Helpers ----

/** A synthetic name that must never appear on a row, in a dispatch or in a persisted payload. */
const FIXTURE_NAME = 'Test Candidate One';

/**
 * What `importCsvData` returns. Candidate rows carry no name; the names the
 * CSV held come back beside the rows in `candidates.names` (D9).
 */
function validImportResult(
  opts: { names?: Record<string, string> } = { names: { c1: FIXTURE_NAME } }
) {
  return {
    isValid: true,
    criticalErrors: [],
    requisitions: { data: [{ id: 'r1' }], rowCount: 1, warnings: [] },
    candidates: { data: [{ id: 'c1' }], rowCount: 1, warnings: [], names: opts.names },
    events: { data: [{ id: 'e1' }], rowCount: 1, warnings: [] },
    users: { data: [{ id: 'u1' }], rowCount: 1, warnings: [] },
  };
}

function invalidImportResult() {
  return {
    isValid: false,
    criticalErrors: ['Missing required columns'],
    requisitions: { data: [], rowCount: 0 },
    candidates: { data: [], rowCount: 0 },
    events: { data: [], rowCount: 0 },
    users: { data: [], rowCount: 0 },
  };
}

/** What `fetchDashboardDataWithMeta` returns: raw rows plus where they came from. */
function fetchResult(rows: Partial<{ requisitions: any[]; candidates: any[]; events: any[]; users: any[] }> = {}, metaOverrides: any = {}) {
  const raw = {
    requisitions: rows.requisitions ?? [],
    candidates: rows.candidates ?? [],
    events: rows.events ?? [],
    users: rows.users ?? [],
  };
  return {
    raw,
    meta: {
      source: 'full',
      syncMark: '2026-09-09T00:00:00Z',
      priorSyncMark: null,
      changed: true,
      counts: {
        requisitions: raw.requisitions.length,
        candidates: raw.candidates.length,
        events: raw.events.length,
        users: raw.users.length,
      },
      ...metaOverrides,
    },
  };
}

/** Render hook and wait for initial loadOrgData effect to settle */
async function renderAndSettle(
  dispatch: jest.Mock,
  currentOrg: { id: string } | null,
  canImportData: boolean
) {
  let hookResult: ReturnType<typeof renderHook<ReturnType<typeof useDataLifecycle>, any>>;
  await act(async () => {
    hookResult = renderHook(() => useDataLifecycle(dispatch, currentOrg, canImportData));
  });
  return hookResult!;
}

describe('useDataLifecycle', () => {
  let dispatch: jest.Mock;
  let services: any;
  let dbService: any;
  let configService: any;
  let candidateNames: any;
  let sampleDataGenerator: any;

  beforeEach(() => {
    dispatch = jest.fn();

    // CRA resetMocks: true clears all jest.fn() implementations.
    // Re-establish return values via require (same mock instances).
    services = require('../../services');
    services.importCsvData.mockReturnValue(undefined);
    services.extractAllStages.mockReturnValue(['Applied', 'Screen']);
    services.autoSuggestMappings.mockReturnValue(new Map());
    services.createStageMappingConfig.mockReturnValue({});
    services.calculateDataHealth.mockReturnValue({ overallHealthScore: 80 });

    dbService = require('../../services/dbService');
    dbService.fetchDashboardDataWithMeta.mockResolvedValue(fetchResult());
    dbService.persistDashboardData.mockResolvedValue(undefined);
    dbService.clearAllData.mockResolvedValue(undefined);
    // An organization whose earlier CSV rows carry bare ids keeps them.
    dbService.orgHasBareImportIds.mockResolvedValue(true);
    dbService.orgHasGreenhouseRows.mockResolvedValue(false);
    dbService.onReconcileComplete.mockReturnValue(() => {});

    // The ingest Worker is not available under Jest; the hook calls the same
    // pipeline through `ingestRows`, mocked here to pass the rows through.
    require('../../services/ingestService').ingestRows.mockImplementation(
      async ({ raw }: any) => ({
        requisitions: raw.requisitions,
        candidates: raw.candidates,
        events: raw.events,
        users: raw.users,
        dataBoundary: { overallMinDate: null, overallMaxDate: null, totalRows: 0, likelyTruncated: false, fieldBoundaries: [] },
        confidenceSummary: { overallConfidence: 'high', metrics: [] },
        coverageMetrics: { overall: 0.8 },
        repairSuggestions: [],
      })
    );

    const snapshotStore = require('../../services/snapshotStore');
    snapshotStore.getDatasetSnapshot.mockResolvedValue(null);
    snapshotStore.getMetricsSnapshot.mockResolvedValue(null);
    snapshotStore.saveDatasetSnapshot.mockReturnValue(undefined);

    configService = require('../../services/configService');
    configService.loadOrgConfig.mockResolvedValue(null);
    configService.saveOrgConfig.mockReturnValue(undefined);
    configService.migrateLocalStorageConfig.mockResolvedValue(undefined);

    candidateNames = require('../../services/candidateNamesService');
    candidateNames.ingestCandidateNames.mockImplementation(
      async (_orgId: string, entries: Array<{ candidate_id: string; name: string }>) => ({
        stored: entries.length,
        skipped: 0,
        failed: 0,
      })
    );

    require('../../services/analyticsService').trackEvent.mockReturnValue(undefined);

    sampleDataGenerator = require('../../utils/sampleDataGenerator');
    sampleDataGenerator.generateDemoSnapshots.mockReturnValue({ snapshots: [], snapshotEvents: [] });
    sampleDataGenerator.parseDemoDataForSnapshots.mockReturnValue({ candidates: [], events: [] });
    sampleDataGenerator.generateSnapshotsFromLoadedData.mockReturnValue({ snapshots: [], snapshotEvents: [] });

    require('../../services/coverageMetricsService').computeCoverageMetrics.mockReturnValue({ overall: 0.8 });
    require('../../services/repairSuggestionsService').generateRepairSuggestions.mockReturnValue([]);
    require('../../services/csvParser').detectUnmappedHeaders.mockReturnValue({
      preview: { mapped: [], unmapped: [], allRawHeaders: [] },
      sampleRow: {},
    });
  });

  // ---- importCSVs ----

  describe('importCSVs', () => {
    it('does not publish an old organization import after switching away and back', async () => {
      services.importCsvData.mockReturnValue(validImportResult());
      let finishPersist: () => void = () => {};
      dbService.persistDashboardData.mockImplementation(() => new Promise<void>(resolve => { finishPersist = resolve; }));
      let hook: ReturnType<typeof renderHook<ReturnType<typeof useDataLifecycle>, { org: { id: string } }>>;
      await act(async () => { hook = renderHook(({ org }) => useDataLifecycle(dispatch, org, true), { initialProps: { org: { id: 'org1' } } }); });
      let pending: ReturnType<ReturnType<typeof useDataLifecycle>['importCSVs']>;
      act(() => { pending = hook!.result.current.importCSVs('r', 'c', 'e', 'u'); });
      await act(async () => { hook!.rerender({ org: { id: 'org2' } }); });
      await act(async () => { hook!.rerender({ org: { id: 'org1' } }); });
      dispatch.mockClear();
      let response: Awaited<typeof pending> | undefined;
      await act(async () => { finishPersist(); response = await pending; });
      expect(response?.success).toBe(false);
      expect(response?.errors[0]).toContain('organization changed');
      expect(dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'IMPORT_DATA' }));
    });

    it('does not publish an import after its owner unmounts', async () => {
      services.importCsvData.mockReturnValue(validImportResult());
      let finishPersist: () => void = () => {};
      dbService.persistDashboardData.mockImplementation(() => new Promise<void>(resolve => { finishPersist = resolve; }));
      const hook = await renderAndSettle(dispatch, { id: 'org1' }, true);
      let pending: ReturnType<typeof hook.result.current.importCSVs>;
      act(() => { pending = hook.result.current.importCSVs('r', 'c', 'e', 'u'); });
      hook.unmount();
      dispatch.mockClear();
      await act(async () => { finishPersist(); await pending; });
      expect(dispatch).not.toHaveBeenCalled();
    });

    it('rejects overlapping imports before they can write in a different order', async () => {
      services.importCsvData.mockReturnValue(validImportResult());
      let finishPersist: () => void = () => {};
      dbService.persistDashboardData.mockImplementation(() => new Promise<void>(resolve => { finishPersist = resolve; }));
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      let first: ReturnType<typeof result.current.importCSVs>;
      act(() => { first = result.current.importCSVs('r', 'c', 'e', 'u'); });
      // The first import checks the organization's ids before it persists.
      await act(async () => {});
      const second = await result.current.importCSVs('r', 'c', 'e', 'u');
      expect(second.success).toBe(false);
      expect(second.errors[0]).toContain('already running');
      expect(dbService.persistDashboardData).toHaveBeenCalledTimes(1);
      await act(async () => { finishPersist(); await first; });
    });

    it('requires explicit clearing instead of automatically deleting the old source', async () => {
      services.importCsvData.mockReturnValue(validImportResult());
      localStorage.setItem('importSource_org1', 'demo');
      dbService.clearAllData.mockRejectedValueOnce(new Error('Could not clear the previous dataset'));
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      let response: Awaited<ReturnType<typeof result.current.importCSVs>> | undefined;
      await act(async () => { response = await result.current.importCSVs('r', 'c', 'e', 'u'); });
      expect(response?.success).toBe(false);
      expect(response?.errors[0]).toContain('Nothing was deleted or imported');
      expect(dbService.clearAllData).not.toHaveBeenCalled();
      expect(dbService.persistDashboardData).not.toHaveBeenCalled();
      localStorage.removeItem('importSource_org1');
    });

    it('rejects non-admin import for real data', async () => {
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, false);

      let response: any;
      await act(async () => {
        response = await result.current.importCSVs('', '', '', '', false);
      });

      expect(response).toEqual({
        success: false,
        errors: ['Only organization admins can import data'],
      });
    });

    it('does not let non-admin demo imports modify an organization', async () => {
      services.importCsvData.mockReturnValue(validImportResult());

      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, false);

      let response: any;
      await act(async () => {
        response = await result.current.importCSVs('', '', '', '', true);
      });

      expect(response.success).toBe(false);
      expect(dbService.persistDashboardData).not.toHaveBeenCalled();
      expect(dbService.clearAllData).not.toHaveBeenCalled();
    });

    it('rejects import when no org selected (non-demo)', async () => {
      const { result } = await renderAndSettle(dispatch, null, true);

      let response: any;
      await act(async () => {
        response = await result.current.importCSVs('', '', '', '', false);
      });

      expect(response.success).toBe(false);
      expect(response.errors[0]).toMatch(/No organization selected/);
    });

    it('dispatches IMPORT_DATA on valid CSV', async () => {
      services.importCsvData.mockReturnValue(validImportResult());

      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      dispatch.mockClear();

      await act(async () => {
        await result.current.importCSVs('r', 'c', 'e', 'u', false);
      });

      const importActions = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'IMPORT_DATA'
      );
      expect(importActions).toHaveLength(1);
      expect(importActions[0][0].payload.requisitions).toHaveLength(1);
    });

    it('returns errors on invalid CSV', async () => {
      services.importCsvData.mockReturnValue(invalidImportResult());

      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);

      let response: any;
      await act(async () => {
        response = await result.current.importCSVs('r', 'c', 'e', 'u');
      });

      expect(response.success).toBe(false);
      expect(response.errors).toContain('Missing required columns');
    });

    it('dispatches SET_ERROR on invalid CSV', async () => {
      services.importCsvData.mockReturnValue(invalidImportResult());

      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      dispatch.mockClear();

      await act(async () => {
        await result.current.importCSVs('r', 'c', 'e', 'u');
      });

      const errorCalls = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'SET_ERROR'
      );
      expect(errorCalls.length).toBeGreaterThanOrEqual(1);
    });

    describe('replace or add (owner 2026-10-25)', () => {
      const realRows = () => ({
        isValid: true, criticalErrors: [],
        requisitions: { data: [{ req_id: 'REQ-1', recruiter_id: 'rec-1', hiring_manager_id: 'hm-unknown' }], rowCount: 1, warnings: [] },
        candidates: { data: [{ candidate_id: 'C1', req_id: 'REQ-1' }], rowCount: 1, warnings: [] },
        events: { data: [], rowCount: 0, warnings: [] },
        users: { data: [{ user_id: 'rec-1' }], rowCount: 1, warnings: [] },
      });

      it('replace clears the organization before writing the new rows', async () => {
        services.importCsvData.mockReturnValue(validImportResult());
        const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
        await act(async () => { await result.current.importCSVs('r', 'c', 'e', 'u', false, undefined, false, undefined, { replace: true }); });
        expect(dbService.clearAllData).toHaveBeenCalledWith('org1');
        expect(dbService.clearAllData.mock.invocationCallOrder[0]).toBeLessThan(dbService.persistDashboardData.mock.invocationCallOrder[0]);
      });

      it('add and update never clears', async () => {
        services.importCsvData.mockReturnValue(validImportResult());
        const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
        await act(async () => { await result.current.importCSVs('r', 'c', 'e', 'u', false, undefined, false, undefined, { replace: false }); });
        expect(dbService.clearAllData).not.toHaveBeenCalled();
        expect(dbService.persistDashboardData).toHaveBeenCalled();
      });

      it('refuses to replace a Greenhouse-synced organization, deleting nothing', async () => {
        services.importCsvData.mockReturnValue(validImportResult());
        dbService.orgHasGreenhouseRows.mockResolvedValue(true);
        const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
        let response: any;
        await act(async () => { response = await result.current.importCSVs('r', 'c', 'e', 'u', false, undefined, false, undefined, { replace: true }); });
        expect(response.success).toBe(false);
        expect(dbService.clearAllData).not.toHaveBeenCalled();
        expect(dbService.persistDashboardData).not.toHaveBeenCalled();
      });

      it('gives a new import ids unique to the organization, and keeps bare ids where earlier rows have them', async () => {
        services.importCsvData.mockReturnValue(realRows());
        dbService.orgHasBareImportIds.mockResolvedValue(false);
        const fresh = await renderAndSettle(dispatch, { id: 'org1' }, true);
        await act(async () => { await fresh.result.current.importCSVs('r', 'c', 'e', 'u'); });
        const [reqs, cands, , users] = dbService.persistDashboardData.mock.calls[0];
        expect(reqs[0]).toMatchObject({ req_id: 'org1:REQ-1', req_number: 'REQ-1', recruiter_id: 'org1:rec-1' });
        expect(cands[0]).toMatchObject({ candidate_id: 'org1:C1', req_id: 'org1:REQ-1' });
        expect(users[0].user_id).toBe('org1:rec-1');
      });
    });

    it('persists data to Supabase', async () => {
      services.importCsvData.mockReturnValue(validImportResult());

      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);

      await act(async () => {
        await result.current.importCSVs('r', 'c', 'e', 'u');
      });

      expect(dbService.persistDashboardData).toHaveBeenCalledWith(
        expect.any(Array),
        expect.any(Array),
        expect.any(Array),
        expect.any(Array),
        'org1',
        undefined
      );
    });

    it('auto-detects stage mappings after import', async () => {
      services.importCsvData.mockReturnValue(validImportResult());

      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      dispatch.mockClear();

      await act(async () => {
        await result.current.importCSVs('r', 'c', 'e', 'u');
      });

      // Stage mapping is deferred to setTimeout(0) — flush it
      await act(async () => {
        await new Promise(r => setTimeout(r, 0));
      });

      expect(services.extractAllStages).toHaveBeenCalled();
      expect(services.autoSuggestMappings).toHaveBeenCalled();
      expect(services.createStageMappingConfig).toHaveBeenCalled();

      const configCalls = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'SET_CONFIG'
      );
      expect(configCalls).toHaveLength(1);
    });

    it('calculates data health after import', async () => {
      services.importCsvData.mockReturnValue(validImportResult());

      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      dispatch.mockClear();

      await act(async () => {
        await result.current.importCSVs('r', 'c', 'e', 'u');
      });

      // Data health is deferred to setTimeout(0) — flush it
      await act(async () => {
        await new Promise(r => setTimeout(r, 0));
      });

      expect(services.calculateDataHealth).toHaveBeenCalled();
      const healthCalls = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'SET_DATA_HEALTH'
      );
      expect(healthCalls).toHaveLength(1);
    });

    describe('candidate names (D9: beside the rows, never on them)', () => {
      const STORE_NAMES = true;
      const LEAVE_NAMES_OUT = false;

      it('posts names to the protected store only after the rows persist when storeNames=true', async () => {
        services.importCsvData.mockReturnValue(validImportResult());
        const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);

        let response: any;
        await act(async () => {
          response = await result.current.importCSVs('r', 'c', 'e', 'u', false, undefined, STORE_NAMES);
        });

        expect(response.success).toBe(true);
        expect(candidateNames.ingestCandidateNames).toHaveBeenCalledTimes(1);
        expect(candidateNames.ingestCandidateNames).toHaveBeenCalledWith('org1', [
          { candidate_id: 'c1', name: FIXTURE_NAME },
        ]);
        // Rows first, names second: nothing reaches the store ahead of the rows it belongs to.
        expect(dbService.persistDashboardData.mock.invocationCallOrder[0])
          .toBeLessThan(candidateNames.ingestCandidateNames.mock.invocationCallOrder[0]);
        expect(response.summary.names).toEqual({ found: 1, stored: 1, skipped: 0, failed: 0, leftOut: false });
      });

      it('leaves names out when storeNames=false (the default)', async () => {
        services.importCsvData.mockReturnValue(validImportResult());
        const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);

        let response: any;
        await act(async () => {
          response = await result.current.importCSVs('r', 'c', 'e', 'u', false, undefined, LEAVE_NAMES_OUT);
        });

        expect(response.success).toBe(true);
        expect(candidateNames.ingestCandidateNames).not.toHaveBeenCalled();
        expect(response.summary.names).toEqual({ found: 1, stored: 0, skipped: 0, failed: 0, leftOut: true });
      });

      it('never puts a name on a persisted row or in the dispatched dataset', async () => {
        services.importCsvData.mockReturnValue(validImportResult());
        const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
        dispatch.mockClear();

        await act(async () => {
          await result.current.importCSVs('r', 'c', 'e', 'u', false, undefined, STORE_NAMES);
        });

        const persistCall = dbService.persistDashboardData.mock.calls[0];
        const persistedCandidates = persistCall[1];
        expect(persistedCandidates.map((c: any) => c.id)).toEqual(['c1']);
        expect(persistedCandidates[0]).not.toHaveProperty('name');
        expect(JSON.stringify(persistCall)).not.toContain(FIXTURE_NAME);

        const importActions = dispatch.mock.calls.filter(
          ([a]: [DashboardAction]) => a.type === 'IMPORT_DATA'
        );
        expect(importActions).toHaveLength(1);
        const dispatched = importActions[0][0].payload.candidates;
        expect(dispatched.map((c: any) => c.id)).toEqual(['c1']);
        expect(dispatched[0]).not.toHaveProperty('name');
        expect(JSON.stringify(importActions[0][0].payload)).not.toContain(FIXTURE_NAME);
      });

      it('does not post names when the rows failed to persist', async () => {
        services.importCsvData.mockReturnValue(validImportResult());
        dbService.persistDashboardData.mockRejectedValueOnce(new Error('insert failed'));
        const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);

        let response: any;
        await act(async () => {
          response = await result.current.importCSVs('r', 'c', 'e', 'u', false, undefined, STORE_NAMES);
        });

        expect(response.success).toBe(false);
        expect(candidateNames.ingestCandidateNames).not.toHaveBeenCalled();
      });

      it('reports a store chunk that failed without failing the import', async () => {
        services.importCsvData.mockReturnValue(validImportResult());
        candidateNames.ingestCandidateNames.mockResolvedValue({ stored: 0, skipped: 0, failed: 1 });
        const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);

        let response: any;
        await act(async () => {
          response = await result.current.importCSVs('r', 'c', 'e', 'u', false, undefined, STORE_NAMES);
        });

        expect(response.success).toBe(true);
        expect(response.summary.names).toEqual({ found: 1, stored: 0, skipped: 0, failed: 1, leftOut: false });
      });

      it('has no names line and never calls the store when the CSV carried no names', async () => {
        services.importCsvData.mockReturnValue(validImportResult({ names: undefined }));
        const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);

        let response: any;
        await act(async () => {
          response = await result.current.importCSVs('r', 'c', 'e', 'u', false, undefined, STORE_NAMES);
        });

        expect(response.success).toBe(true);
        expect(candidateNames.ingestCandidateNames).not.toHaveBeenCalled();
        expect(response.summary.names).toBeUndefined();
      });

      it('does not post names when there is no organization to persist to', async () => {
        services.importCsvData.mockReturnValue(validImportResult());
        const { result } = await renderAndSettle(dispatch, null, true);

        await act(async () => {
          await result.current.importCSVs('r', 'c', 'e', 'u', true, undefined, STORE_NAMES);
        });

        expect(dbService.persistDashboardData).not.toHaveBeenCalled();
        expect(candidateNames.ingestCandidateNames).not.toHaveBeenCalled();
      });
    });

    it('maps RLS error code 42501', async () => {
      services.importCsvData.mockReturnValue(validImportResult());
      dbService.persistDashboardData.mockRejectedValueOnce({ code: '42501' });

      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);

      let response: any;
      await act(async () => {
        response = await result.current.importCSVs('r', 'c', 'e', 'u');
      });

      expect(response.success).toBe(false);
      expect(response.errors[0]).toMatch(/permission/i);
    });

    it('maps 401 unauthorized error', async () => {
      services.importCsvData.mockReturnValue(validImportResult());
      dbService.persistDashboardData.mockRejectedValueOnce({ status: 401 });

      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);

      let response: any;
      await act(async () => {
        response = await result.current.importCSVs('r', 'c', 'e', 'u');
      });

      expect(response.success).toBe(false);
      expect(response.errors[0]).toMatch(/Unauthorized/i);
    });

    it('reports progress callback during parsing', async () => {
      services.importCsvData.mockReturnValue(validImportResult());
      const onProgress = jest.fn();

      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);

      await act(async () => {
        await result.current.importCSVs('r', 'c', 'e', 'u', false, onProgress);
      });

      expect(onProgress).toHaveBeenCalledWith(
        expect.objectContaining({ phase: 'parsing', status: 'processing' })
      );
      expect(onProgress).toHaveBeenCalledWith(
        expect.objectContaining({ phase: 'parsing', status: 'complete' })
      );
    });
  });

  // ---- loadOrgData (effect) ----

  describe('loadOrgData effect', () => {
    it('dispatches RESET when no org is selected', async () => {
      await act(async () => {
        renderHook(() => useDataLifecycle(dispatch, null, true));
      });

      const resetCalls = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'RESET'
      );
      expect(resetCalls).toHaveLength(1);
    });

    it('loads config and data when org is selected', async () => {
      dbService.fetchDashboardDataWithMeta.mockResolvedValue(
        fetchResult({ requisitions: [{ id: 'r1' }], candidates: [{ id: 'c1' }] })
      );

      await act(async () => {
        renderHook(() => useDataLifecycle(dispatch, { id: 'org1' }, true));
      });

      expect(configService.migrateLocalStorageConfig).toHaveBeenCalledWith('org1');
      expect(configService.loadOrgConfig).toHaveBeenCalledWith('org1');
      expect(dbService.fetchDashboardDataWithMeta).toHaveBeenCalledWith('org1', expect.any(Function), { windowDays: null });
    });

    it('dispatches IMPORT_DATA when org has data', async () => {
      dbService.fetchDashboardDataWithMeta.mockResolvedValue(
        fetchResult({ requisitions: [{ id: 'r1' }], candidates: [{ id: 'c1' }] })
      );

      await act(async () => {
        renderHook(() => useDataLifecycle(dispatch, { id: 'org1' }, true));
      });

      const importCalls = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'IMPORT_DATA'
      );
      expect(importCalls).toHaveLength(1);
    });

    it('dispatches RESET when org has no data', async () => {
      await act(async () => {
        renderHook(() => useDataLifecycle(dispatch, { id: 'org1' }, true));
      });

      const resetCalls = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'RESET'
      );
      expect(resetCalls).toHaveLength(1);
    });

    it('dispatches the default config when the org has none saved', async () => {
      // Otherwise the previous org's stage/status/column mappings stay in effect
      // and get written back under the new org on the next save.
      configService.loadOrgConfig.mockResolvedValue(null);

      await act(async () => {
        renderHook(() => useDataLifecycle(dispatch, { id: 'org1' }, true));
      });

      const configCalls = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'SET_CONFIG'
      );
      expect(configCalls).toHaveLength(1);
      expect(configCalls[0][0].payload).toBe(DEFAULT_CONFIG);
    });

    it('dispatches the saved config when the org has one', async () => {
      const savedConfig = { ...DEFAULT_CONFIG, lastUpdatedBy: 'user' };
      configService.loadOrgConfig.mockResolvedValue(savedConfig);

      await act(async () => {
        renderHook(() => useDataLifecycle(dispatch, { id: 'org1' }, true));
      });

      const configCalls = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'SET_CONFIG'
      );
      expect(configCalls).toHaveLength(1);
      expect(configCalls[0][0].payload).toBe(savedConfig);
    });

    it('clears a stale error banner on a successful load', async () => {
      dbService.fetchDashboardDataWithMeta.mockResolvedValue(
        fetchResult({ requisitions: [{ id: 'r1' }], candidates: [{ id: 'c1' }] })
      );

      await act(async () => {
        renderHook(() => useDataLifecycle(dispatch, { id: 'org1' }, true));
      });

      const types = dispatch.mock.calls.map(([a]: [DashboardAction]) => a.type);
      const clearIndex = dispatch.mock.calls.findIndex(
        ([a]: [DashboardAction]) => a.type === 'SET_ERROR' && a.payload === null
      );
      expect(clearIndex).toBeGreaterThanOrEqual(0);
      // Cleared before the new org's rows land, so no banner survives the switch.
      expect(clearIndex).toBeLessThan(types.lastIndexOf('IMPORT_DATA'));
    });

    it('dispatches RESET as soon as the org id changes, before the new load', async () => {
      // The layout only full-screens the loader when there is no data, so
      // without this RESET org A's KPIs stayed on screen for the whole of
      // org B's fetch — the user read one org's numbers under another's name.
      dbService.fetchDashboardDataWithMeta.mockResolvedValue(
        fetchResult({ requisitions: [{ id: 'r1' }] })
      );

      let hook: any;
      await act(async () => {
        hook = renderHook(
          ({ org }: { org: { id: string } }) => useDataLifecycle(dispatch, org, true),
          { initialProps: { org: { id: 'org1' } } }
        );
      });
      dispatch.mockClear();

      await act(async () => {
        hook.rerender({ org: { id: 'org2' } });
      });

      const types = dispatch.mock.calls.map(([a]: [DashboardAction]) => a.type);
      expect(types[0]).toBe('RESET');
      expect(types.indexOf('RESET')).toBeLessThan(types.lastIndexOf('IMPORT_DATA'));
    });

    it('does not RESET on the first load, or when the org id is unchanged', async () => {
      dbService.fetchDashboardDataWithMeta.mockResolvedValue(
        fetchResult({ requisitions: [{ id: 'r1' }] })
      );

      let hook: any;
      await act(async () => {
        hook = renderHook(
          ({ org }: { org: { id: string } }) => useDataLifecycle(dispatch, org, true),
          { initialProps: { org: { id: 'org1' } } }
        );
      });
      await act(async () => {
        // New object, same id — React re-runs nothing, but guard the identity case.
        hook.rerender({ org: { id: 'org1' } });
      });

      const resets = dispatch.mock.calls.filter(([a]: [DashboardAction]) => a.type === 'RESET');
      expect(resets).toHaveLength(0);
    });

    it('dispatches RESET when the org goes away (sign-out)', async () => {
      dbService.fetchDashboardDataWithMeta.mockResolvedValue(
        fetchResult({ requisitions: [{ id: 'r1' }] })
      );

      let hook: any;
      await act(async () => {
        hook = renderHook(
          ({ org }: { org: { id: string } | null }) => useDataLifecycle(dispatch, org, true),
          { initialProps: { org: { id: 'org1' } as { id: string } | null } }
        );
      });
      dispatch.mockClear();

      await act(async () => {
        hook.rerender({ org: null });
      });

      const resets = dispatch.mock.calls.filter(([a]: [DashboardAction]) => a.type === 'RESET');
      expect(resets).toHaveLength(1);
    });

    it('a slow load for the previous org never dispatches after the org switched', async () => {
      // Big org (org1) is still fetching when the user switches to a small org
      // (org2). org1's late rows must not overwrite org2's, and org1's `finally`
      // must not clear org2's spinner.
      let resolveSlow: (value: any) => void = () => {};
      const slowFetch = new Promise(resolve => { resolveSlow = resolve; });

      dbService.fetchDashboardDataWithMeta
        .mockImplementationOnce(() => slowFetch)
        .mockImplementationOnce(() => Promise.resolve(fetchResult({ requisitions: [{ id: 'r2' }] })));

      let hook: any;
      await act(async () => {
        hook = renderHook(
          ({ org }: { org: { id: string } }) => useDataLifecycle(dispatch, org, true),
          { initialProps: { org: { id: 'org1' } } }
        );
      });
      // org1 is now parked on its fetch.
      expect(dbService.fetchDashboardDataWithMeta.mock.calls[0][0]).toBe('org1');

      // Switch orgs while org1's fetch is still pending, and let org2 finish.
      await act(async () => {
        hook.rerender({ org: { id: 'org2' } });
      });
      await act(async () => {});

      const importsBefore = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'IMPORT_DATA'
      );
      expect(importsBefore).toHaveLength(1);
      expect(importsBefore[0][0].payload.requisitions[0].req_id ?? importsBefore[0][0].payload.requisitions[0].id).toBe('r2');

      dispatch.mockClear();

      // org1 finally answers — every dispatch from it must be suppressed.
      await act(async () => {
        resolveSlow(fetchResult({ requisitions: [{ id: 'r1' }] }));
      });
      await act(async () => {});

      const types = dispatch.mock.calls.map(([a]: [DashboardAction]) => a.type);
      expect(types).not.toContain('IMPORT_DATA');
      expect(types).not.toContain('RESET');
      expect(dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'SET_LOADING' && a.payload === false
      )).toHaveLength(0);
    });

    it('dispatches SET_ERROR on fetch failure', async () => {
      dbService.fetchDashboardDataWithMeta.mockRejectedValueOnce(new Error('Network error'));

      await act(async () => {
        renderHook(() => useDataLifecycle(dispatch, { id: 'org1' }, true));
      });

      const errorCalls = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'SET_ERROR'
      );
      expect(errorCalls).toHaveLength(1);
      expect(errorCalls[0][0].payload).toMatch(/Failed to load/);
    });
  });

  // ---- refetchData ----

  describe('refetchData', () => {
    it('shares an in-flight failure instead of reporting premature success', async () => {
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      let rejectFetch: (error: Error) => void = () => {};
      dbService.fetchDashboardDataWithMeta.mockImplementationOnce(() => new Promise((resolve, reject) => { rejectFetch = reject; }));
      const first = result.current.refetchData();
      const second = result.current.refetchData();
      let secondSettled = false;
      void second.then(() => { secondSettled = true; });
      await Promise.resolve();
      expect(secondSettled).toBe(false);
      await act(async () => {
        rejectFetch(new Error('Connection interrupted'));
        expect(await first).toEqual({ success: false, error: 'Connection interrupted' });
        expect(await second).toEqual({ success: false, error: 'Connection interrupted' });
      });
    });

    it('does not start a refresh while an import is persisting', async () => {
      services.importCsvData.mockReturnValue(validImportResult());
      let finishPersist: () => void = () => {};
      // Made up front: the import reaches the save a few awaits later.
      const persisting = new Promise<void>(resolve => { finishPersist = resolve; });
      dbService.persistDashboardData.mockImplementationOnce(() => persisting);
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      dbService.fetchDashboardDataWithMeta.mockClear();
      const pending = result.current.importCSVs('r', 'c', 'e', 'u');
      expect((await result.current.refetchData()).success).toBe(false);
      expect(dbService.fetchDashboardDataWithMeta).not.toHaveBeenCalled();
      await act(async () => { finishPersist(); await pending; });
    });

    it('returns error when no org selected', async () => {
      const { result } = await renderAndSettle(dispatch, null, true);

      let response: any;
      await act(async () => {
        response = await result.current.refetchData();
      });

      expect(response.success).toBe(false);
      expect(response.error).toMatch(/No organization/);
    });

    it('swaps newer rows in behind the numbers on screen (REPLACE_DATA, no skeleton)', async () => {
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      dispatch.mockClear();

      dbService.fetchDashboardDataWithMeta.mockResolvedValueOnce(
        fetchResult({ requisitions: [{ id: 'r1' }], candidates: [{ id: 'c1' }] })
      );

      await act(async () => {
        const response = await result.current.refetchData();
        expect(response.success).toBe(true);
      });

      const replaceCalls = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'REPLACE_DATA'
      );
      expect(replaceCalls).toHaveLength(1);
      expect(replaceCalls[0][0].payload.dataset.requisitions).toHaveLength(1);
      // The manual refresh must never blank the screen it is refreshing.
      const types = dispatch.mock.calls.map(([a]: [DashboardAction]) => a.type);
      expect(types).not.toContain('IMPORT_DATA');
      expect(types.filter((t: string) => t === 'SET_LOADING')).toHaveLength(0);
    });

    it('says "fresh" and recomputes nothing when the server has nothing new', async () => {
      // The screen is built on the rows the delta started from (its
      // `dataVersion` carries that mark), so "nothing changed" is trustworthy.
      const state: any = { filters: undefined, dataStore: { dataVersion: 'MARK|cfg|build' } };
      let hook: any;
      await act(async () => {
        hook = renderHook(() => useDataLifecycle(dispatch, { id: 'org1' }, true, undefined, state));
      });
      dispatch.mockClear();

      dbService.fetchDashboardDataWithMeta.mockResolvedValueOnce(
        fetchResult({ requisitions: [{ id: 'r1' }] }, { changed: false, priorSyncMark: 'MARK', source: 'cache' })
      );

      await act(async () => {
        await hook.result.current.refetchData();
      });

      const actions = dispatch.mock.calls.map(([a]: [DashboardAction]) => a);
      expect(actions.map((a: DashboardAction) => a.type)).not.toContain('REPLACE_DATA');
      const freshness = actions.filter((a: any) => a.type === 'SET_FRESHNESS');
      expect(freshness.map((a: any) => a.payload.state)).toEqual(['checking', 'fresh']);
    });

    it('rebuilds when the screen is not built on the rows the delta started from', async () => {
      // A failed snapshot write leaves older rows on screen than the cache
      // holds; "nothing changed" would then leave stale numbers up.
      const state: any = { filters: undefined, dataStore: { dataVersion: 'OLDER|cfg|build' } };
      let hook: any;
      await act(async () => {
        hook = renderHook(() => useDataLifecycle(dispatch, { id: 'org1' }, true, undefined, state));
      });
      dispatch.mockClear();

      dbService.fetchDashboardDataWithMeta.mockResolvedValueOnce(
        fetchResult({ requisitions: [{ id: 'r1' }] }, { changed: false, priorSyncMark: 'MARK', source: 'cache' })
      );

      await act(async () => {
        await hook.result.current.refetchData();
      });

      expect(dispatch.mock.calls.map(([a]: [DashboardAction]) => a.type)).toContain('REPLACE_DATA');
    });

    it('ignores a second refresh while one is in flight', async () => {
      let resolveFetch: (v: any) => void = () => {};
      const pending = new Promise(resolve => { resolveFetch = resolve; });
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      dispatch.mockClear();
      dbService.fetchDashboardDataWithMeta.mockClear();

      dbService.fetchDashboardDataWithMeta.mockImplementationOnce(() => pending);

      let first: any;
      let second: any;
      await act(async () => {
        first = result.current.refetchData();
        second = result.current.refetchData();
        resolveFetch(fetchResult({ requisitions: [{ id: 'r1' }] }));
        await first;
        await second;
      });

      // One check, one replace — the second call was dropped, not queued.
      expect(dbService.fetchDashboardDataWithMeta).toHaveBeenCalledTimes(1);
      expect(dispatch.mock.calls.filter(([a]: [DashboardAction]) => a.type === 'REPLACE_DATA')).toHaveLength(1);
    });

    it('dispatches RESET when refetch finds no data', async () => {
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      dispatch.mockClear();

      dbService.fetchDashboardDataWithMeta.mockResolvedValueOnce(fetchResult());

      await act(async () => {
        await result.current.refetchData();
      });

      const resetCalls = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'RESET'
      );
      expect(resetCalls).toHaveLength(1);
    });
  });

  // ---- reset ----

  describe('reset', () => {
    it('does not restore a bootstrap response after reset', async () => {
      let finishLoad: (value: ReturnType<typeof fetchResult>) => void = () => {};
      dbService.fetchDashboardDataWithMeta.mockImplementationOnce(() => new Promise(resolve => { finishLoad = resolve; }));
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      act(() => { result.current.reset(); });
      dispatch.mockClear();
      await act(async () => { finishLoad(fetchResult({ requisitions: [{ id: 'old' }] })); });
      expect(dispatch).not.toHaveBeenCalled();
      expect(require('../../services/ingestService').ingestRows).not.toHaveBeenCalled();
    });

    it('does not replace an imported dataset with a slower bootstrap response', async () => {
      let finishLoad: (value: ReturnType<typeof fetchResult>) => void = () => {};
      dbService.fetchDashboardDataWithMeta.mockImplementationOnce(() => new Promise(resolve => { finishLoad = resolve; }));
      services.importCsvData.mockReturnValue(validImportResult());
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      await act(async () => { await result.current.importCSVs('r', 'c', 'e', 'u'); });
      dispatch.mockClear();
      await act(async () => { finishLoad(fetchResult({ requisitions: [{ id: 'old' }] })); });
      const staleActions = dispatch.mock.calls.filter(([action]) => ['IMPORT_DATA', 'REPLACE_DATA', 'RESET', 'SET_LOADING', 'SET_LOADING_STATUS', 'SET_ERROR'].includes(action.type));
      expect(staleActions).toHaveLength(0);
      expect(require('../../services/ingestService').ingestRows).not.toHaveBeenCalled();
    });

    it('dispatches RESET action', async () => {
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      dispatch.mockClear();

      act(() => {
        result.current.reset();
      });

      expect(dispatch).toHaveBeenCalledWith({ type: 'RESET' });
    });
  });

  // ---- clearPersistedData ----

  describe('clearPersistedData', () => {
    it('a reconcile supersedes a pending refresh and suppresses its late data', async () => {
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      let finishOld: (value: ReturnType<typeof fetchResult>) => void = () => {};
      dbService.fetchDashboardDataWithMeta.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
      dispatch.mockClear();
      const oldRefresh = result.current.refreshFromServer('manual');
      const onReconcile = dbService.onReconcileComplete.mock.calls[0][0];
      await act(async () => { onReconcile('org1'); });
      expect(dispatch).toHaveBeenCalledWith({ type: 'RESET' });
      dispatch.mockClear();
      await act(async () => {
        finishOld(fetchResult({ requisitions: [{ id: 'obsolete' }] }));
        await oldRefresh;
      });
      expect(dispatch).not.toHaveBeenCalled();
      expect(require('../../services/ingestService').ingestRows).not.toHaveBeenCalled();
    });

    it('blocks imports, refreshes, and a second clear until deletion settles', async () => {
      let finishClear: () => void = () => {};
      dbService.clearAllData.mockImplementationOnce(() => new Promise<void>(resolve => { finishClear = resolve; }));
      services.importCsvData.mockReturnValue(validImportResult());
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      dbService.fetchDashboardDataWithMeta.mockClear();
      const pending = result.current.clearPersistedData();
      expect((await result.current.importCSVs('r', 'c', 'e', 'u')).success).toBe(false);
      expect((await result.current.refetchData()).success).toBe(false);
      expect((await result.current.clearPersistedData()).success).toBe(false);
      expect(dbService.persistDashboardData).not.toHaveBeenCalled();
      expect(dbService.fetchDashboardDataWithMeta).not.toHaveBeenCalled();
      expect(dbService.clearAllData).toHaveBeenCalledTimes(1);
      await act(async () => { finishClear(); await pending; });
    });

    it('does not delete rows while an import is still writing them', async () => {
      services.importCsvData.mockReturnValue(validImportResult());
      let finishPersist: () => void = () => {};
      const persisting = new Promise<void>(resolve => { finishPersist = resolve; });
      dbService.persistDashboardData.mockImplementationOnce(() => persisting);
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      const pending = result.current.importCSVs('r', 'c', 'e', 'u');
      await act(async () => {});
      expect((await result.current.clearPersistedData()).success).toBe(false);
      expect(dbService.clearAllData).not.toHaveBeenCalled();
      await act(async () => { finishPersist(); await pending; });
    });

    it('rejects when canImportData is false', async () => {
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, false);

      let response: any;
      await act(async () => {
        response = await result.current.clearPersistedData();
      });

      expect(response.success).toBe(false);
      expect(response.error).toMatch(/Only organization admins/);
    });

    it('calls clearAllData and dispatches RESET on success', async () => {
      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      dispatch.mockClear();

      await act(async () => {
        const response = await result.current.clearPersistedData();
        expect(response.success).toBe(true);
      });

      expect(dbService.clearAllData).toHaveBeenCalledWith('org1', expect.any(Function));

      // 2 RESETs: one pre-clear (stops background work / lock contention),
      // one post-clear (ensures clean state)
      const resetCalls = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'RESET'
      );
      expect(resetCalls).toHaveLength(2);
    });

    it('passes progress callback to clearAllData', async () => {
      const onProgress = jest.fn();

      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);

      await act(async () => {
        await result.current.clearPersistedData(onProgress);
      });

      expect(dbService.clearAllData).toHaveBeenCalledWith('org1', expect.any(Function));
      const reportProgress = dbService.clearAllData.mock.calls[0][1];
      reportProgress({ phase: 'deleting', current: 1, total: 2 });
      expect(onProgress).toHaveBeenCalledWith({ phase: 'deleting', current: 1, total: 2 });
    });

    it('does not reset the new organization when an old clear finishes', async () => {
      let finishClear: () => void = () => {};
      dbService.clearAllData.mockImplementationOnce(() => new Promise<void>(resolve => { finishClear = resolve; }));
      const hook = renderHook(({ org }) => useDataLifecycle(dispatch, org, true, DEFAULT_CONFIG), { initialProps: { org: { id: 'org1' } } });
      await act(async () => {});
      const onProgress = jest.fn();
      const pending = hook.result.current.clearPersistedData(onProgress);
      await act(async () => { hook.rerender({ org: { id: 'org2' } }); });
      dispatch.mockClear();
      dbService.clearAllData.mock.calls[0][1]({ phase: 'deleting', current: 1, total: 2 });
      await act(async () => { finishClear(); await pending; });
      expect(dispatch).not.toHaveBeenCalled();
      expect(onProgress).not.toHaveBeenCalled();
    });

    it('dispatches SET_ERROR on clear failure', async () => {
      dbService.clearAllData.mockRejectedValueOnce(new Error('DB locked'));

      const { result } = await renderAndSettle(dispatch, { id: 'org1' }, true);
      dispatch.mockClear();

      await act(async () => {
        const response = await result.current.clearPersistedData();
        expect(response.success).toBe(false);
      });

      const errorCalls = dispatch.mock.calls.filter(
        ([a]: [DashboardAction]) => a.type === 'SET_ERROR'
      );
      expect(errorCalls).toHaveLength(1);
      expect(errorCalls[0][0].payload).toMatch(/DB locked/);
    });
  });
});
