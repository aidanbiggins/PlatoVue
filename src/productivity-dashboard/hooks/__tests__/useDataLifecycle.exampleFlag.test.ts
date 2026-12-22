/**
 * The example-data flag on the server (migration 133), as the data lifecycle
 * reads and writes it:
 * - a reload in a browser that never loaded the example data still shows it
 *   as example data (the server's flag), and a missing column falls back to
 *   this browser's record;
 * - a demo load marks the organization before it saves the rows, so a save
 *   that stops halfway can be retried (and the retry replaces the rows);
 * - Clear data and a Replace import clear the mark, and stop if they cannot;
 * - a file cannot be added on top of example data another browser loaded.
 *
 * Same mock layout as useDataLifecycle.test.ts (CRA resetMocks: return
 * values are set again in beforeEach).
 */

import { renderHook, act } from '@testing-library/react';
import { useDataLifecycle } from '../useDataLifecycle';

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
jest.mock('../../services/exampleDataFlag', () => ({
  ...jest.requireActual('../../services/exampleDataFlag'),
  readExampleDataFlag: jest.fn(),
  writeExampleDataFlag: jest.fn(),
}));
jest.mock('../../services/ingestService', () => ({ ingestRows: jest.fn() }));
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
jest.mock('../../services/analyticsService', () => ({ trackEvent: jest.fn() }));
jest.mock('../../utils/sampleDataGenerator', () => ({
  generateDemoSnapshots: jest.fn(),
  parseDemoDataForSnapshots: jest.fn(),
}));
jest.mock('../../services/coverageMetricsService', () => ({ computeCoverageMetrics: jest.fn() }));
jest.mock('../../services/repairSuggestionsService', () => ({ generateRepairSuggestions: jest.fn() }));
jest.mock('../../services/csvParser', () => ({ detectUnmappedHeaders: jest.fn() }));

const ORG = 'org-example';

function validImportResult() {
  return {
    isValid: true,
    criticalErrors: [],
    requisitions: { data: [{ id: 'r1' }], rowCount: 1, warnings: [] },
    candidates: { data: [{ id: 'c1' }], rowCount: 1, warnings: [], names: {} },
    events: { data: [{ id: 'e1' }], rowCount: 1, warnings: [] },
    users: { data: [{ id: 'u1' }], rowCount: 1, warnings: [] },
  };
}

function fetchResult(requisitions: unknown[] = [], meta: Record<string, unknown> = {}) {
  return {
    raw: { requisitions, candidates: [], events: [], users: [] },
    meta: {
      source: 'full',
      syncMark: '2026-12-01T00:00:00Z',
      priorSyncMark: null,
      changed: true,
      counts: { requisitions: requisitions.length, candidates: 0, events: 0, users: 0 },
      ...meta,
    },
  };
}

type HookState = Parameters<typeof useDataLifecycle>[4];

async function renderAndSettle(dispatch: jest.Mock, state?: HookState) {
  let hook: ReturnType<typeof renderHook<ReturnType<typeof useDataLifecycle>, unknown>>;
  await act(async () => {
    hook = renderHook(() => useDataLifecycle(dispatch, { id: ORG }, true, undefined, state));
  });
  return hook!;
}

const importDataPayloads = (dispatch: jest.Mock) =>
  dispatch.mock.calls.filter(([action]) => action.type === 'IMPORT_DATA').map(([action]) => action.payload);

describe('useDataLifecycle and the server example-data flag', () => {
  let dispatch: jest.Mock;
  let dbService: any;
  let flag: any;

  beforeEach(() => {
    localStorage.clear();
    dispatch = jest.fn();
    const services = require('../../services');
    services.importCsvData.mockReturnValue(validImportResult());
    services.extractAllStages.mockReturnValue([]);
    services.autoSuggestMappings.mockReturnValue(new Map());
    services.createStageMappingConfig.mockReturnValue({});
    services.calculateDataHealth.mockReturnValue({ overallHealthScore: 80 });

    dbService = require('../../services/dbService');
    dbService.assertDemoImportSafe.mockResolvedValue(undefined);
    dbService.fetchDashboardDataWithMeta.mockResolvedValue(fetchResult());
    dbService.persistDashboardData.mockResolvedValue(undefined);
    dbService.clearAllData.mockResolvedValue(undefined);
    dbService.orgHasBareImportIds.mockResolvedValue(true);
    dbService.orgHasGreenhouseRows.mockResolvedValue(false);
    dbService.onReconcileComplete.mockReturnValue(() => {});

    flag = require('../../services/exampleDataFlag');
    // Before 133 is applied: the server cannot say, and the write has nowhere to go.
    flag.readExampleDataFlag.mockResolvedValue(null);
    flag.writeExampleDataFlag.mockResolvedValue('unavailable');

    require('../../services/ingestService').ingestRows.mockImplementation(async ({ raw }: any) => ({
      requisitions: raw.requisitions,
      candidates: raw.candidates,
      events: raw.events,
      users: raw.users,
    }));
    const snapshotStore = require('../../services/snapshotStore');
    snapshotStore.getDatasetSnapshot.mockResolvedValue(null);
    snapshotStore.getMetricsSnapshot.mockResolvedValue(null);
    const configService = require('../../services/configService');
    configService.loadOrgConfig.mockResolvedValue(null);
    configService.migrateLocalStorageConfig.mockResolvedValue(undefined);
    const generator = require('../../utils/sampleDataGenerator');
    generator.generateDemoSnapshots.mockReturnValue({ snapshots: [], snapshotEvents: [] });
    generator.parseDemoDataForSnapshots.mockReturnValue({ candidates: [], events: [] });
    require('../../services/coverageMetricsService').computeCoverageMetrics.mockReturnValue({ overall: 0.8 });
    require('../../services/repairSuggestionsService').generateRepairSuggestions.mockReturnValue([]);
    require('../../services/csvParser').detectUnmappedHeaders.mockReturnValue({ preview: { mapped: [], unmapped: [], allRawHeaders: [] }, sampleRow: {} });
  });

  describe('reading it on load', () => {
    it('a browser with nothing stored shows the rows as example data when the server says so', async () => {
      dbService.fetchDashboardDataWithMeta.mockResolvedValue(fetchResult([{ id: 'r1' }]));
      flag.readExampleDataFlag.mockResolvedValue(true);
      await renderAndSettle(dispatch);
      expect(flag.readExampleDataFlag).toHaveBeenCalledWith(ORG);
      expect(importDataPayloads(dispatch)).toEqual([expect.objectContaining({ isDemo: true })]);
      // Ingest synthesizes only for example data (allowSynthesis keys on it).
      expect(require('../../services/ingestService').ingestRows).toHaveBeenCalledWith(expect.objectContaining({ isDemo: true }), expect.anything());
      // The server's word is not copied into this browser's record.
      expect(localStorage.getItem(`importSource_${ORG}`)).toBeNull();
    });

    it('the server saying "real data" shows real data', async () => {
      dbService.fetchDashboardDataWithMeta.mockResolvedValue(fetchResult([{ id: 'r1' }]));
      flag.readExampleDataFlag.mockResolvedValue(false);
      await renderAndSettle(dispatch);
      expect(importDataPayloads(dispatch)).toEqual([expect.objectContaining({ isDemo: false })]);
    });

    it('the server saying "real data" wins over this browser\'s stale demo record, and forgets it', async () => {
      dbService.fetchDashboardDataWithMeta.mockResolvedValue(fetchResult([{ id: 'r1' }]));
      localStorage.setItem(`importSource_${ORG}`, 'demo');
      flag.readExampleDataFlag.mockResolvedValue(false);
      await renderAndSettle(dispatch);
      expect(importDataPayloads(dispatch)).toEqual([expect.objectContaining({ isDemo: false })]);
      expect(localStorage.getItem(`importSource_${ORG}`)).toBeNull();
    });

    it('before the migration (no answer), falls back to this browser\'s record, as before', async () => {
      dbService.fetchDashboardDataWithMeta.mockResolvedValue(fetchResult([{ id: 'r1' }]));
      localStorage.setItem(`importSource_${ORG}`, 'demo');
      await renderAndSettle(dispatch);
      expect(importDataPayloads(dispatch)).toEqual([expect.objectContaining({ isDemo: true })]);

      dispatch.mockClear();
      localStorage.clear();
      await renderAndSettle(dispatch);
      expect(importDataPayloads(dispatch)).toEqual([expect.objectContaining({ isDemo: false })]);
    });

    it('a refresh with nothing new still rebuilds when the screen\'s label disagrees with the server', async () => {
      const state = {
        filters: {} as any,
        dataStore: { dataVersion: '2026-12-01T00:00:00Z|cfg', importSource: 'csv' } as any,
      };
      const hook = await renderAndSettle(dispatch, state);
      dispatch.mockClear();
      dbService.fetchDashboardDataWithMeta.mockResolvedValue(
        fetchResult([{ id: 'r1' }], { changed: false, priorSyncMark: '2026-12-01T00:00:00Z' }),
      );
      flag.readExampleDataFlag.mockResolvedValue(true);
      await act(async () => { await hook.result.current.refetchData(); });
      const replaced = dispatch.mock.calls.filter(([action]) => action.type === 'REPLACE_DATA');
      expect(replaced).toHaveLength(1);
      expect(replaced[0][0].payload.dataset.isDemo).toBe(true);

      // Agreeing labels and nothing new: no rebuild.
      dispatch.mockClear();
      flag.readExampleDataFlag.mockResolvedValue(false);
      await act(async () => { await hook.result.current.refetchData(); });
      expect(dispatch.mock.calls.filter(([action]) => action.type === 'REPLACE_DATA')).toHaveLength(0);
    });

    it('a refresh whose flag read fails keeps the example label on screen', async () => {
      const state = {
        filters: {} as any,
        dataStore: { dataVersion: '2026-12-01T00:00:00Z|cfg', importSource: 'demo' } as any,
      };
      const hook = await renderAndSettle(dispatch, state);
      dispatch.mockClear();
      dbService.fetchDashboardDataWithMeta.mockResolvedValue(fetchResult([{ id: 'r1' }], { changed: true }));
      flag.readExampleDataFlag.mockResolvedValue(null);
      await act(async () => { await hook.result.current.refetchData(); });
      const replaced = dispatch.mock.calls.filter(([action]) => action.type === 'REPLACE_DATA');
      expect(replaced).toHaveLength(1);
      expect(replaced[0][0].payload.dataset.isDemo).toBe(true);
    });
  });

  describe('writing it on a demo load', () => {
    it('marks the organization before saving the rows', async () => {
      const hook = await renderAndSettle(dispatch);
      let response: any;
      await act(async () => { response = await hook.result.current.importCSVs('r', 'c', 'e', 'u', true); });
      expect(response.success).toBe(true);
      expect(flag.writeExampleDataFlag).toHaveBeenCalledWith(ORG, true);
      expect(flag.writeExampleDataFlag.mock.invocationCallOrder[0]).toBeLessThan(dbService.persistDashboardData.mock.invocationCallOrder[0]);
      expect(dbService.assertDemoImportSafe.mock.invocationCallOrder[0]).toBeLessThan(flag.writeExampleDataFlag.mock.invocationCallOrder[0]);
      expect(localStorage.getItem(`importSource_${ORG}`)).toBe('demo');
      // A fresh organization: nothing to replace.
      expect(dbService.clearAllData).not.toHaveBeenCalled();
    });

    it('a save that fails after the mark lets a retry through, and the retry replaces the half-saved rows', async () => {
      const hook = await renderAndSettle(dispatch);
      dbService.persistDashboardData.mockRejectedValueOnce(new Error('Failed to upsert candidates'));
      let first: any;
      await act(async () => { first = await hook.result.current.importCSVs('r', 'c', 'e', 'u', true); });
      expect(first.success).toBe(false);
      expect(flag.writeExampleDataFlag).toHaveBeenCalledWith(ORG, true);
      // This browser never recorded it: the save did not finish.
      expect(localStorage.getItem(`importSource_${ORG}`)).toBeNull();

      // The retry: the server now says the organization holds example data.
      flag.readExampleDataFlag.mockResolvedValue(true);
      let second: any;
      await act(async () => { second = await hook.result.current.importCSVs('r', 'c', 'e', 'u', true); });
      expect(second.success).toBe(true);
      expect(dbService.assertDemoImportSafe).toHaveBeenLastCalledWith(ORG, true);
      expect(dbService.clearAllData).toHaveBeenCalledWith(ORG);
      expect(dbService.clearAllData.mock.invocationCallOrder[0]).toBeLessThan(dbService.persistDashboardData.mock.invocationCallOrder[1]);
      expect(localStorage.getItem(`importSource_${ORG}`)).toBe('demo');
    });

    it('before the migration (nowhere to write the mark) the load goes ahead as before', async () => {
      flag.writeExampleDataFlag.mockResolvedValue('unavailable');
      const hook = await renderAndSettle(dispatch);
      let response: any;
      await act(async () => { response = await hook.result.current.importCSVs('r', 'c', 'e', 'u', true); });
      expect(response.success).toBe(true);
      expect(dbService.persistDashboardData).toHaveBeenCalled();
      expect(localStorage.getItem(`importSource_${ORG}`)).toBe('demo');
    });

    it('a mark that fails stops the load with nothing saved (unmarked rows would read as real data)', async () => {
      flag.writeExampleDataFlag.mockResolvedValue('failed');
      const hook = await renderAndSettle(dispatch);
      let response: any;
      await act(async () => { response = await hook.result.current.importCSVs('r', 'c', 'e', 'u', true); });
      expect(response.success).toBe(false);
      expect(response.errors[0]).toMatch(/nothing was saved/);
      expect(dbService.persistDashboardData).not.toHaveBeenCalled();
      expect(localStorage.getItem(`importSource_${ORG}`)).toBeNull();
    });

    it('a stale demo record in this browser does not skip the existing-data check when the server says no', async () => {
      localStorage.setItem(`importSource_${ORG}`, 'demo');
      flag.readExampleDataFlag.mockResolvedValue(false);
      const hook = await renderAndSettle(dispatch);
      await act(async () => { await hook.result.current.importCSVs('r', 'c', 'e', 'u', true); });
      expect(dbService.assertDemoImportSafe).toHaveBeenCalledWith(ORG, false);
    });

    it('only the server\'s word replaces rows: this browser\'s record alone does not clear', async () => {
      localStorage.setItem(`importSource_${ORG}`, 'demo');
      const hook = await renderAndSettle(dispatch);
      await act(async () => { await hook.result.current.importCSVs('r', 'c', 'e', 'u', true); });
      expect(dbService.assertDemoImportSafe).toHaveBeenCalledWith(ORG, true);
      expect(dbService.clearAllData).not.toHaveBeenCalled();
    });
  });

  describe('a file import', () => {
    it('cannot be added on top of example data another browser loaded', async () => {
      flag.readExampleDataFlag.mockResolvedValue(true);
      const hook = await renderAndSettle(dispatch);
      let response: any;
      await act(async () => { response = await hook.result.current.importCSVs('r', 'c', 'e', 'u', false); });
      expect(response.success).toBe(false);
      expect(response.errors[0]).toMatch(/Switching between demo and real data/);
      expect(dbService.persistDashboardData).not.toHaveBeenCalled();
    });

    it('can be added where the server says the example data is gone, even if this browser remembers it', async () => {
      localStorage.setItem(`importSource_${ORG}`, 'demo');
      flag.readExampleDataFlag.mockResolvedValue(false);
      const hook = await renderAndSettle(dispatch);
      let response: any;
      await act(async () => { response = await hook.result.current.importCSVs('r', 'c', 'e', 'u', false); });
      expect(response.success).toBe(true);
      expect(dbService.persistDashboardData).toHaveBeenCalled();
      expect(localStorage.getItem(`importSource_${ORG}`)).toBe('csv');
    });

    it('Replace clears the mark after deleting, before saving the file', async () => {
      flag.readExampleDataFlag.mockResolvedValue(true);
      flag.writeExampleDataFlag.mockResolvedValue('saved');
      const hook = await renderAndSettle(dispatch);
      let response: any;
      await act(async () => { response = await hook.result.current.importCSVs('r', 'c', 'e', 'u', false, undefined, false, undefined, { replace: true }); });
      expect(response.success).toBe(true);
      expect(flag.writeExampleDataFlag).toHaveBeenCalledWith(ORG, false);
      expect(dbService.clearAllData.mock.invocationCallOrder[0]).toBeLessThan(flag.writeExampleDataFlag.mock.invocationCallOrder[0]);
      expect(flag.writeExampleDataFlag.mock.invocationCallOrder[0]).toBeLessThan(dbService.persistDashboardData.mock.invocationCallOrder[0]);
      expect(localStorage.getItem(`importSource_${ORG}`)).toBe('csv');
    });

    it('Replace saves nothing when the mark cannot be cleared, and says the earlier data is gone', async () => {
      flag.readExampleDataFlag.mockResolvedValue(true);
      flag.writeExampleDataFlag.mockResolvedValue('failed');
      const hook = await renderAndSettle(dispatch);
      let response: any;
      await act(async () => { response = await hook.result.current.importCSVs('r', 'c', 'e', 'u', false, undefined, false, undefined, { replace: true }); });
      expect(response.success).toBe(false);
      expect(response.errors[0]).toMatch(/earlier data was deleted .*could not be removed/);
      expect(dbService.persistDashboardData).not.toHaveBeenCalled();
    });
  });

  describe('Clear data', () => {
    it('clears the mark and this browser\'s record', async () => {
      localStorage.setItem(`importSource_${ORG}`, 'demo');
      flag.writeExampleDataFlag.mockResolvedValue('saved');
      const hook = await renderAndSettle(dispatch);
      let response: any;
      await act(async () => { response = await hook.result.current.clearPersistedData(); });
      expect(response.success).toBe(true);
      expect(flag.writeExampleDataFlag).toHaveBeenCalledWith(ORG, false);
      expect(localStorage.getItem(`importSource_${ORG}`)).toBeNull();
    });

    it('works before the migration (nowhere to clear)', async () => {
      const hook = await renderAndSettle(dispatch);
      let response: any;
      await act(async () => { response = await hook.result.current.clearPersistedData(); });
      expect(response.success).toBe(true);
    });

    it('reports a mark it could not clear, so a Greenhouse connect does not go ahead on it', async () => {
      flag.writeExampleDataFlag.mockResolvedValue('failed');
      const hook = await renderAndSettle(dispatch);
      let response: any;
      await act(async () => { response = await hook.result.current.clearPersistedData(); });
      expect(response.success).toBe(false);
      expect(response.error).toMatch(/example-data mark could not be removed/);
    });
  });
});
