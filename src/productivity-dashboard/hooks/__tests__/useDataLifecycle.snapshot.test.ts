/**
 * Startup: paint from last visit, then check the server.
 *
 * A return visit used to spend ~10s on a blank-ish screen — cache read, date
 * rehydration, enrichment, then 5-6s of metrics while every tab showed
 * skeletons. Now the last visit's enriched rows and numbers go up in under two
 * seconds and the server check happens behind them.
 *
 * The rules this covers: a snapshot is painted only when this build produced
 * it with this config; its numbers only when the filters also match; and the
 * check that follows replaces the rows only when something actually changed.
 */

import { renderHook, act } from '@testing-library/react';
import { SAVED_COUNT_HOLD_MS, useDataLifecycle } from '../useDataLifecycle';
import { DEFAULT_CONFIG } from '../../types/config';
import { configFingerprint, filtersFingerprint, getBuildId } from '../../services/dataVersion';
import type { DashboardAction } from '../useDashboardContext';
import { subDays } from 'date-fns';

jest.mock('../../services', () => ({
  importCsvData: jest.fn(),
  extractAllStages: jest.fn(),
  autoSuggestMappings: jest.fn(),
  createStageMappingConfig: jest.fn(),
  calculateDataHealth: jest.fn(),
}));
jest.mock('../../services/dbService', () => ({
  fetchDashboardDataWithMeta: jest.fn(),
  persistDashboardData: jest.fn(),
  clearAllData: jest.fn(),
  onReconcileComplete: jest.fn(),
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
jest.mock('../../services/piiService', () => ({ anonymizeCandidatesWithSummary: jest.fn() }));
jest.mock('../../services/analyticsService', () => ({ trackEvent: jest.fn() }));
jest.mock('../../utils/sampleDataGenerator', () => ({
  generateDemoSnapshots: jest.fn(),
  parseDemoDataForSnapshots: jest.fn(),
}));
jest.mock('../../services/coverageMetricsService', () => ({ computeCoverageMetrics: jest.fn() }));
jest.mock('../../services/repairSuggestionsService', () => ({ generateRepairSuggestions: jest.fn() }));
jest.mock('../../services/csvParser', () => ({ detectUnmappedHeaders: jest.fn() }));

const now = new Date('2026-09-09T12:00:00Z');
const FILTERS = {
  dateRange: { startDate: subDays(now, 90), endDate: now },
  useWeighted: false,
  normalizeByLoad: false,
} as any;

/** A dataVersion this build, with this config, would accept. */
const goodDataVersion = () => `MARK-A|${configFingerprint(DEFAULT_CONFIG)}|${getBuildId()}`;

function snapshotRecord(dataVersion: string) {
  return {
    orgId: 'org1',
    dataVersion,
    savedAt: Date.now() - 5 * 60_000,
    requisitions: [{ req_id: 'R1' }],
    candidates: [{ candidate_id: 'C1' }],
    events: [],
    users: [{ user_id: 'U1' }],
    isDemo: false,
    counts: { requisitions: 1, candidates: 1, events: 0, users: 1 },
  };
}

function metricsRecord(metricsVersion: string) {
  return {
    orgId: 'org1',
    metricsVersion,
    savedAt: Date.now() - 5 * 60_000,
    overview: { totalHires: 7 },
    hmFriction: [],
    qualityMetrics: null,
    weeklyTrends: [],
    ccWorkerData: null,
  };
}

function fetchResult(rows: any = {}, metaOverrides: any = {}) {
  const raw = {
    requisitions: rows.requisitions ?? [{ req_id: 'R1' }],
    candidates: rows.candidates ?? [{ candidate_id: 'C1' }],
    events: rows.events ?? [],
    users: rows.users ?? [{ user_id: 'U1' }],
  };
  return {
    raw,
    meta: {
      source: 'cache',
      syncMark: 'MARK-B',
      priorSyncMark: 'MARK-A',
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

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Mount the hook and let the org-load effect settle. */
async function mount(state: any = { filters: FILTERS, dataStore: { dataVersion: null } }) {
  let hook: any;
  const dispatch = jest.fn();
  await act(async () => {
    hook = renderHook(() => useDataLifecycle(dispatch, { id: 'org1' }, true, DEFAULT_CONFIG, state));
  });
  return { hook, dispatch };
}

/** The background refresh is deliberately deferred so the first paint commits. */
async function letBackgroundRefreshRun() {
  await act(async () => { await delay(700); });
}

const typesOf = (dispatch: jest.Mock) =>
  dispatch.mock.calls.map(([a]: [DashboardAction]) => a.type);
const actionsOf = (dispatch: jest.Mock, type: string) =>
  dispatch.mock.calls.map(([a]: [DashboardAction]) => a).filter((a: any) => a.type === type);

describe('useDataLifecycle — startup snapshot', () => {
  let db: any;
  let snapshots: any;
  let ingest: any;

  // Reduced motion: the loading screen's count-up hold (SAVED_COUNT_HOLD_MS)
  // is skipped, so these tests time the startup itself. The hold has its own
  // test below.
  let reduceMotion = true;
  beforeAll(() => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (query: string) => ({ matches: reduceMotion && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }),
    });
  });
  afterEach(() => { reduceMotion = true; });

  beforeEach(() => {
    db = require('../../services/dbService');
    db.fetchDashboardDataWithMeta.mockResolvedValue(fetchResult());
    db.onReconcileComplete.mockReturnValue(() => { });

    snapshots = require('../../services/snapshotStore');
    snapshots.getDatasetSnapshot.mockResolvedValue(null);
    snapshots.getMetricsSnapshot.mockResolvedValue(null);
    snapshots.saveDatasetSnapshot.mockReturnValue(undefined);

    ingest = require('../../services/ingestService');
    ingest.ingestRows.mockImplementation(async ({ raw }: any) => ({
      requisitions: raw.requisitions,
      candidates: raw.candidates,
      events: raw.events,
      users: raw.users,
      dataBoundary: {} as any,
      confidenceSummary: {} as any,
      coverageMetrics: {} as any,
      repairSuggestions: [],
    }));

    const config = require('../../services/configService');
    config.loadOrgConfig.mockResolvedValue(null);
    config.migrateLocalStorageConfig.mockResolvedValue(undefined);
  });

  it('shows the saved copy\'s rows on the loading counter and holds briefly before painting', async () => {
    reduceMotion = false;
    const dv = goodDataVersion();
    snapshots.getDatasetSnapshot.mockResolvedValue(snapshotRecord(dv));
    db.fetchDashboardDataWithMeta.mockResolvedValue(fetchResult({}, { changed: false, priorSyncMark: 'MARK-A' }));
    const dispatch = jest.fn();
    await act(async () => { renderHook(() => useDataLifecycle(dispatch, { id: 'org1' }, true, DEFAULT_CONFIG, { filters: FILTERS, dataStore: { dataVersion: dv } })); });
    const progress = actionsOf(dispatch, 'SET_LOADING_PROGRESS').map((a: any) => a.payload);
    const saved = progress[progress.length - 1];
    expect(saved.fromSaved).toBe(true);
    expect(saved.phase).toBe('cache');
    expect(Object.values(saved.tables).every((t: any) => t.done)).toBe(true);
    // Not painted yet: the counter has its moment.
    expect(actionsOf(dispatch, 'HYDRATE_SNAPSHOT')).toHaveLength(0);
    await act(async () => { await delay(SAVED_COUNT_HOLD_MS + 50); });
    expect(actionsOf(dispatch, 'HYDRATE_SNAPSHOT')).toHaveLength(1);
  });

  it('(a) paints rows and numbers, then finds the server has nothing new', async () => {
    const dv = goodDataVersion();
    snapshots.getDatasetSnapshot.mockResolvedValue(snapshotRecord(dv));
    snapshots.getMetricsSnapshot.mockResolvedValue(
      metricsRecord(`${dv}|${filtersFingerprint(FILTERS)}`)
    );
    db.fetchDashboardDataWithMeta.mockResolvedValue(
      fetchResult({}, { changed: false, priorSyncMark: 'MARK-A' })
    );

    const { dispatch } = await mount({ filters: FILTERS, dataStore: { dataVersion: dv } });

    const hydrate = actionsOf(dispatch, 'HYDRATE_SNAPSHOT');
    expect(hydrate).toHaveLength(1);
    expect(hydrate[0].payload.metrics).not.toBeNull();
    expect(hydrate[0].payload.metrics.overview).toEqual({ totalHires: 7 });
    expect(hydrate[0].payload.dataset.dataVersion).toBe(dv);
    // Nothing was fetched or ingested to get that on screen.
    expect(db.fetchDashboardDataWithMeta).not.toHaveBeenCalled();
    expect(ingest.ingestRows).not.toHaveBeenCalled();

    await letBackgroundRefreshRun();

    expect(db.fetchDashboardDataWithMeta).toHaveBeenCalledTimes(1);
    expect(typesOf(dispatch)).not.toContain('REPLACE_DATA');
    expect(ingest.ingestRows).not.toHaveBeenCalled();
    const freshness = actionsOf(dispatch, 'SET_FRESHNESS').map((a: any) => a.payload.state);
    expect(freshness).toEqual(['checking', 'fresh']);
  });

  it('(b) swaps newer rows in quietly when the server has changes', async () => {
    const dv = goodDataVersion();
    snapshots.getDatasetSnapshot.mockResolvedValue(snapshotRecord(dv));
    snapshots.getMetricsSnapshot.mockResolvedValue(
      metricsRecord(`${dv}|${filtersFingerprint(FILTERS)}`)
    );
    db.fetchDashboardDataWithMeta.mockResolvedValue(
      fetchResult({ candidates: [{ candidate_id: 'C1' }, { candidate_id: 'C2' }] }, { changed: true })
    );

    const { dispatch } = await mount({ filters: FILTERS, dataStore: { dataVersion: dv } });
    await letBackgroundRefreshRun();

    const replace = actionsOf(dispatch, 'REPLACE_DATA');
    expect(replace).toHaveLength(1);
    expect(replace[0].payload.dataset.candidates).toHaveLength(2);
    // The new rows carry the new mark, so the metrics key moves with them.
    expect(replace[0].payload.dataset.dataVersion.startsWith('MARK-B|')).toBe(true);
    // And a replace never blanks the screen: nothing after the paint asks
    // for a loading state again.
    expect(typesOf(dispatch)).not.toContain('IMPORT_DATA');
    const afterPaint = dispatch.mock.calls
      .map(([a]: [DashboardAction]) => a)
      .slice(typesOf(dispatch).indexOf('HYDRATE_SNAPSHOT') + 1);
    expect(afterPaint.filter((a: any) => a.type === 'SET_LOADING' && a.payload === true)).toHaveLength(0);
    expect(snapshots.saveDatasetSnapshot).toHaveBeenCalled();
  });

  it('(c) discards a snapshot from another build — a new build never paints an old build\'s numbers', async () => {
    snapshots.getDatasetSnapshot.mockResolvedValue(
      snapshotRecord(`MARK-A|${configFingerprint(DEFAULT_CONFIG)}|older-build-hash`)
    );

    const { dispatch } = await mount();

    expect(typesOf(dispatch)).not.toContain('HYDRATE_SNAPSHOT');
    expect(db.fetchDashboardDataWithMeta).toHaveBeenCalledWith('org1', expect.any(Function), { windowDays: null });
    expect(actionsOf(dispatch, 'IMPORT_DATA')).toHaveLength(1);
  });

  it('(d) discards a snapshot built under a different config', async () => {
    snapshots.getDatasetSnapshot.mockResolvedValue(
      snapshotRecord(`MARK-A|a-different-config-fingerprint|${getBuildId()}`)
    );

    const { dispatch } = await mount();

    expect(typesOf(dispatch)).not.toContain('HYDRATE_SNAPSHOT');
    expect(actionsOf(dispatch, 'IMPORT_DATA')).toHaveLength(1);
  });

  it('(e) paints the rows but not the numbers when the filter window has moved', async () => {
    const dv = goodDataVersion();
    snapshots.getDatasetSnapshot.mockResolvedValue(snapshotRecord(dv));
    snapshots.getMetricsSnapshot.mockResolvedValue(metricsRecord(`${dv}|a-different-window`));

    const { dispatch } = await mount({ filters: FILTERS, dataStore: { dataVersion: dv } });

    const hydrate = actionsOf(dispatch, 'HYDRATE_SNAPSHOT');
    expect(hydrate).toHaveLength(1);
    expect(hydrate[0].payload.metrics).toBeNull();
    expect(hydrate[0].payload.dataset.requisitions).toHaveLength(1);
  });

  it('(f) a reconcile rebuilds even when the delta says nothing changed', async () => {
    const dv = goodDataVersion();
    snapshots.getDatasetSnapshot.mockResolvedValue(snapshotRecord(dv));
    snapshots.getMetricsSnapshot.mockResolvedValue(
      metricsRecord(`${dv}|${filtersFingerprint(FILTERS)}`)
    );
    db.fetchDashboardDataWithMeta.mockResolvedValue(
      fetchResult({}, { changed: false, priorSyncMark: 'MARK-A' })
    );
    let reconcileListener: ((orgId: string) => void) | null = null;
    db.onReconcileComplete.mockImplementation((fn: any) => { reconcileListener = fn; return () => { }; });

    const { dispatch } = await mount({ filters: FILTERS, dataStore: { dataVersion: dv } });
    await letBackgroundRefreshRun();
    expect(typesOf(dispatch)).not.toContain('REPLACE_DATA');

    // A full re-pull can drop rows no tombstone recorded, so it always rebuilds.
    await act(async () => {
      reconcileListener!('org1');
      await delay(50);
    });

    expect(actionsOf(dispatch, 'REPLACE_DATA')).toHaveLength(1);
  });

  it('(g) ignores a manual refresh while the startup check is still running', async () => {
    const dv = goodDataVersion();
    snapshots.getDatasetSnapshot.mockResolvedValue(snapshotRecord(dv));
    snapshots.getMetricsSnapshot.mockResolvedValue(
      metricsRecord(`${dv}|${filtersFingerprint(FILTERS)}`)
    );
    let release: (v: any) => void = () => { };
    db.fetchDashboardDataWithMeta.mockImplementationOnce(
      () => new Promise(resolve => { release = resolve; })
    );

    const { hook, dispatch } = await mount({ filters: FILTERS, dataStore: { dataVersion: dv } });
    // Let the deferred startup refresh start, then park it.
    await act(async () => { await delay(700); });
    expect(db.fetchDashboardDataWithMeta).toHaveBeenCalledTimes(1);

    await act(async () => {
      const second = hook.result.current.refetchData();
      release(fetchResult({}, { changed: true }));
      await second;
      await delay(50);
    });

    // One check, one replace: the manual click did not start a second pass.
    expect(db.fetchDashboardDataWithMeta).toHaveBeenCalledTimes(1);
    expect(actionsOf(dispatch, 'REPLACE_DATA')).toHaveLength(1);
  });
});
