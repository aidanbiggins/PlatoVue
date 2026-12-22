// Data lifecycle hook — import, fetch, reset, clear
// Extracted from useDashboardContext.tsx — manages CSV import pipeline,
// org data loading, refetch, reset, and clear operations.

import { useEffect, useCallback, useRef } from 'react';
import { DEFAULT_CONFIG, DashboardConfig } from '../types/config';
import { trackEvent } from '../services/analyticsService';
import {
  importCsvData,
  extractAllStages,
  autoSuggestMappings,
  createStageMappingConfig,
  calculateDataHealth,
} from '../services';
import { ingestCandidateNames } from '../services/candidateNamesService';
import { assertDemoImportSafe, fetchDashboardDataWithMeta, onReconcileComplete, persistDashboardData, clearAllData, orgHasBareImportIds, orgHasGreenhouseRows, ClearProgress, ImportProgress, FetchProgressCallback } from '../services/dbService';
import { ingestRows } from '../services/ingestService';
import { getDatasetSnapshot, getMetricsSnapshot, saveDatasetSnapshot } from '../services/snapshotStore';
import {
  getBuildId,
  isDataVersionCompatible,
  makeDataVersion,
  makeMetricsVersion,
} from '../services/dataVersion';
import type { DashboardState } from '../types';
import { loadOrgConfig, migrateLocalStorageConfig } from '../services/configService';
import { generateDemoSnapshots, parseDemoDataForSnapshots } from '../utils/sampleDataGenerator';
import { DataSnapshot, SnapshotEvent } from '../types/snapshotTypes';
import { computeCoverageMetrics } from '../services/coverageMetricsService';
import { generateRepairSuggestions } from '../services/repairSuggestionsService';
import { detectUnmappedHeaders } from '../services/csvParser';
import {
  extractAllStatusValues,
  autoSuggestStatusMappings,
  createStatusMappingConfig,
} from '../services/statusNormalization';
import type { ImportSummary } from '../types/resilientImportTypes';
import type { DashboardAction } from './useDashboardContext';
import { runEnrichmentPipeline } from '../services/enrichment';
import { abortIcimsPersist } from './icimsAbort';
import { buildImportedConfig } from '../services/importConfig';
import type { LoadingProgress } from '../types';
import { namespaceImport } from '../services/csvImportNamespace';
import {
  clearStoredImportSource,
  forgetStaleExampleRecord,
  getStoredImportSource,
  isExampleData,
  readExampleDataFlag,
  setStoredImportSource,
  writeExampleDataFlag,
} from '../services/exampleDataFlag';

/** How an upload treats the organization's earlier imported rows. */
export interface CsvImportOptions {
  /** Delete the earlier imported rows first, so rows deleted in the ATS go away. */
  replace?: boolean;
}

/** Why a background refresh is running — only ever used in logs and guards. */
/** Tables the org load fetches, in the order a user would name them. */
const FETCH_TABLE_ORDER = ['requisitions', 'users', 'candidates', 'events'];

/**
 * How long the loading screen stays up after a saved copy opens, so its
 * counter (a 300 ms count-up, then each digit's roll) lands before the page
 * replaces it. Skipped for reduced motion, which shows the number at once.
 */
export const SAVED_COUNT_HOLD_MS = 500;

function prefersReducedMotionNow(): boolean {
  try {
    return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export type RefreshReason = 'startup' | 'manual' | 'sync' | 'reconcile';

export function useDataLifecycle(
  dispatch: React.Dispatch<DashboardAction>,
  currentOrg: { id: string } | null,
  canImportData: boolean,
  config?: DashboardConfig,
  /**
   * Read-only view of the parts of state the refresh needs (filters for the
   * metrics key, `dataVersion` for "is the screen built on these rows?").
   * Taken through refs so the callbacks stay stable.
   */
  state?: Pick<DashboardState, 'filters' | 'dataStore'>
) {
  // Org id this effect last ran for. `undefined` means "first run" — there is
  // nothing on screen yet, so a first load must not RESET (that would fight
  // the initial state and re-run the empty-state paths).
  const previousOrgIdRef = useRef<string | null | undefined>(undefined);

  // Live reads for the refresh path. Refs, not deps: a filter change must not
  // recreate `refreshFromServer` (and with it every consumer's memo).
  const configRef = useRef<DashboardConfig | undefined>(config);
  configRef.current = config;
  const filtersRef = useRef(state?.filters);
  filtersRef.current = state?.filters;
  const dataVersionRef = useRef<string | null>(state?.dataStore?.dataVersion ?? null);
  dataVersionRef.current = state?.dataStore?.dataVersion ?? null;
  // Whether the rows on screen are shown as example data.
  const shownDemoRef = useRef(state?.dataStore?.importSource === 'demo');
  shownDemoRef.current = state?.dataStore?.importSource === 'demo';
  const importEpochRef = useRef(0);
  const importInFlightRef = useRef<symbol | null>(null);
  const clearInFlightRef = useRef<symbol | null>(null);
  const importAbortRef = useRef<AbortController | null>(null);
  const loadAbortRef = useRef<AbortController | null>(null);
  const refreshAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const orgIdRef = useRef<string | null>(currentOrg?.id ?? null);
  if (orgIdRef.current !== (currentOrg?.id ?? null)) importEpochRef.current += 1;
  orgIdRef.current = currentOrg?.id ?? null;
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      importEpochRef.current += 1;
      importAbortRef.current?.abort();
      loadAbortRef.current?.abort();
      refreshAbortRef.current?.abort();
    };
  }, []);
  useEffect(() => () => { importAbortRef.current?.abort(); refreshAbortRef.current?.abort(); }, [currentOrg?.id]);
  const refreshInFlightRef = useRef<{ orgId: string; epoch: number; promise: Promise<{ success: boolean; error?: string }> } | null>(null);

  /**
   * Ask the server what changed and, only if something did, swap the rows in
   * behind the numbers already on screen. Never shows a skeleton and never
   * clears what is rendered.
   */
  const refreshFromServer = useCallback(async (reason: RefreshReason): Promise<{ success: boolean; error?: string }> => {
    const orgId = orgIdRef.current;
    if (!orgId) return { success: false, error: 'No organization selected' };
    if (importInFlightRef.current || clearInFlightRef.current) {
      return { success: false, error: 'Data is being imported or cleared. Please wait before refreshing.' };
    }
    const epoch = importEpochRef.current;
    const running = refreshInFlightRef.current;
    if (reason !== 'reconcile' && running?.orgId === orgId && running.epoch === epoch) return running.promise;
    refreshAbortRef.current?.abort();
    const controller = new AbortController();
    refreshAbortRef.current = controller;
    const stillCurrent = () => !controller.signal.aborted && mountedRef.current && orgIdRef.current === orgId && importEpochRef.current === epoch;

    const pending = (async () => {
      dispatch({ type: 'SET_FRESHNESS', payload: { state: 'checking', checkedAt: null } });
      try {
        const started = Date.now();
        const [{ raw, meta }, serverDemo] = await Promise.all([
          fetchDashboardDataWithMeta(orgId, undefined, { windowDays: configRef.current?.dataWindowDays ?? null }),
          readExampleDataFlag(orgId),
        ]);
        if (!stillCurrent()) return { success: true };
        forgetStaleExampleRecord(orgId, serverDemo);
        // The server's flag can differ from what the first paint showed (a
        // saved copy from before another browser loaded or cleared example
        // data): then the rows are rebuilt under the right label. A read that
        // fails keeps the label on screen.
        const isDemo = serverDemo === null
          ? shownDemoRef.current || isExampleData(orgId, null)
          : isExampleData(orgId, serverDemo);

        // A reconcile rewrote the cache from a full pull; it can drop rows the
        // tombstone triggers never saw, so it always rebuilds.
        const forced = reason === 'reconcile';
        const base = dataVersionRef.current;
        // Is what is on screen actually built on the rows this delta started
        // from? If the last snapshot write failed, it is not, and "nothing
        // changed" would leave older numbers up.
        const screenMatchesCache =
          !!base && !!meta.priorSyncMark && base.startsWith(`${meta.priorSyncMark}|`);

        if (!forced && !meta.changed && screenMatchesCache && isDemo === shownDemoRef.current) {
          dispatch({ type: 'SET_FRESHNESS', payload: { state: 'fresh', checkedAt: new Date() } });
          console.log(`[Refresh] Up to date (${reason}, ${Date.now() - started}ms)`);
          return { success: true };
        }

        if (raw.requisitions.length === 0) {
          // The org's rows are gone (cleared, or membership changed).
          console.log(`[Refresh] No rows for org ${orgId} — resetting`);
          dispatch({ type: 'RESET' });
          return { success: true };
        }

        const cfg = configRef.current;
        const ingested = await ingestRows({ raw, orgId, isDemo, config: cfg }, controller.signal);
        if (!stillCurrent()) return { success: true };

        const dataVersion = makeDataVersion(meta.syncMark, cfg);
        const dataset = {
          requisitions: ingested.requisitions,
          candidates: ingested.candidates,
          events: ingested.events,
          users: ingested.users,
          dataVersion,
          isDemo,
          snapshots: ingested.snapshots,
          snapshotEvents: ingested.snapshotEvents,
          coverageMetrics: ingested.coverageMetrics,
          repairSuggestions: ingested.repairSuggestions,
          dataBoundary: ingested.dataBoundary,
          confidenceSummary: ingested.confidenceSummary,
        };
        dispatch({ type: 'REPLACE_DATA', payload: { dataset } });
        saveDatasetSnapshot(orgId, dataVersion, { ...dataset, isDemo });
        console.log(
          `[Refresh] ${reason}: ${meta.source}, ${meta.counts.requisitions} reqs / `
          + `${meta.counts.candidates} cands / ${meta.counts.events} events in ${Date.now() - started}ms — recomputing quietly`
        );
        return { success: true };
      } catch (err: any) {
        const message = err instanceof Error ? err.message : 'Failed to check for updates';
        console.warn(`[Refresh] ${reason} failed:`, message);
        if (stillCurrent()) {
          dispatch({ type: 'SET_FRESHNESS', payload: { state: 'error', checkedAt: new Date() } });
        }
        return { success: false, error: message };
      }
    })().finally(() => {
      if (refreshInFlightRef.current?.promise === pending) refreshInFlightRef.current = null;
      if (refreshAbortRef.current === controller) refreshAbortRef.current = null;
    });
    refreshInFlightRef.current = { orgId, epoch, promise: pending };
    return pending;
  }, [dispatch]);

  // A background reconcile rewrites the cache from a full pull. Rebuild the
  // screen from it — deltas cannot see a row that vanished without a tombstone.
  useEffect(() => onReconcileComplete((orgId) => {
    if (orgIdRef.current !== orgId) return;
    void refreshFromServer('reconcile');
  }), [refreshFromServer]);

  // Load data when org changes
  useEffect(() => {
    const orgId = currentOrg?.id;
    const previousOrgId = previousOrgIdRef.current;
    previousOrgIdRef.current = orgId ?? null;

    if (!orgId) {
      // No org selected (including sign-out) - reset to empty state
      dispatch({ type: 'RESET' });
      return;
    }

    // Org switch: drop org A's rows before org B's load begins. The layout
    // only hands the screen to the loader when there is no data, so without
    // this the previous org's KPIs, reqs and recruiters stayed rendered for
    // the whole of the new org's fetch.
    if (previousOrgId && previousOrgId !== orgId) {
      dispatch({ type: 'RESET' });
    }

    // Cancellation token: a slow load for the previous org must never dispatch
    // its rows (or clear the spinner) after the user switched orgs.
    let cancelled = false;
    const loadEpoch = importEpochRef.current;
    const isCancelled = () => cancelled || !mountedRef.current || importEpochRef.current !== loadEpoch;
    const controller = new AbortController();
    loadAbortRef.current = controller;

    async function loadOrgData() {
      dispatch({ type: 'SET_LOADING', payload: true });
      dispatch({ type: 'SET_LOADING_STATUS', payload: 'Connecting...' });
      const progress: LoadingProgress = { phase: 'connecting', startedAt: Date.now(), tables: {} };
      const publish = () => dispatch({ type: 'SET_LOADING_PROGRESS', payload: { ...progress, tables: { ...progress.tables } } });
      publish();
      try {
        if (typeof performance !== 'undefined' && performance.mark) performance.mark('data-fetch-start');
        // Try to migrate any legacy localStorage config first
        await migrateLocalStorageConfig(orgId!);
        if (isCancelled()) return;

        // Load config from Supabase. When the org has none, fall back to the
        // defaults — keeping the previous org's stage/status/column mappings
        // would silently apply (and later save) org A's mapping under org B.
        const orgConfig = await loadOrgConfig(orgId!);
        if (isCancelled()) return;
        console.log(orgConfig
          ? '[Dashboard] Loaded org config from Supabase'
          : '[Dashboard] No saved org config — using defaults');
        const effectiveConfig = orgConfig ?? DEFAULT_CONFIG;
        dispatch({ type: 'SET_CONFIG', payload: effectiveConfig });

        // ── Paint from last visit, then check the server ──────────────
        // A snapshot is only safe to show when this build produced it with
        // this config; anything else is discarded and the normal path runs.
        const paintStart = Date.now();
        const snapshot = await getDatasetSnapshot(orgId!);
        if (isCancelled()) return;
        if (snapshot && isDataVersionCompatible(snapshot.dataVersion, effectiveConfig, getBuildId())) {
          const wantedMetricsVersion = makeMetricsVersion(snapshot.dataVersion, filtersRef.current, effectiveConfig);
          const metricsSnap = await getMetricsSnapshot(orgId!);
          if (isCancelled()) return;
          const metrics = metricsSnap && metricsSnap.metricsVersion === wantedMetricsVersion
            ? {
                metricsVersion: metricsSnap.metricsVersion,
                overview: metricsSnap.overview,
                hmFriction: metricsSnap.hmFriction,
                qualityMetrics: metricsSnap.qualityMetrics,
                weeklyTrends: metricsSnap.weeklyTrends,
                weeklyTrendsAsOf: metricsSnap.weeklyTrendsAsOf,
                ccWorkerData: metricsSnap.ccWorkerData,
              }
            : null;
          // Show the rows that just opened on the loading screen's counter,
          // and keep it up long enough for the count to land (owner,
          // 2026-10-11: the numbers never got a chance to count up).
          progress.phase = 'cache';
          progress.fromSaved = true;
          progress.tables = {
            requisitions: { rows: snapshot.requisitions.length, estimate: null, done: true },
            users: { rows: snapshot.users.length, estimate: null, done: true },
            candidates: { rows: snapshot.candidates.length, estimate: null, done: true },
            events: { rows: snapshot.events.length, estimate: null, done: true },
          };
          publish();
          if (!prefersReducedMotionNow()) await new Promise(resolve => setTimeout(resolve, SAVED_COUNT_HOLD_MS));
          if (isCancelled()) return;
          dispatch({ type: 'SET_ERROR', payload: null });
          dispatch({
            type: 'HYDRATE_SNAPSHOT',
            payload: {
              dataset: {
                requisitions: snapshot.requisitions,
                candidates: snapshot.candidates,
                events: snapshot.events,
                users: snapshot.users,
                dataVersion: snapshot.dataVersion,
                isDemo: snapshot.isDemo,
                snapshots: snapshot.snapshots,
                snapshotEvents: snapshot.snapshotEvents,
                coverageMetrics: snapshot.coverageMetrics,
                repairSuggestions: snapshot.repairSuggestions,
                dataBoundary: snapshot.dataBoundary,
                confidenceSummary: snapshot.confidenceSummary,
              },
              metrics,
            },
          });
          const ageMin = Math.round((Date.now() - snapshot.savedAt) / 60_000);
          console.log(
            `[Startup] Painted from snapshot (data ${ageMin}m old, metrics ${metrics ? 'hit' : 'miss'}) `
            + `in ${Date.now() - paintStart}ms`
          );
          // Let the first paint commit before the network and the ingest run.
          setTimeout(() => { if (!isCancelled()) void refreshFromServer('startup'); }, 500);
          return;
        }

        // Progress callback for data fetch — updates loading status message
        const fetchedTables = new Set<string>();
        const rowsByTable = new Map<string, number>();
        const onFetchProgress: FetchProgressCallback = (table, loaded, total, rowsSoFar, estimate, finalRows, savedCounts) => {
          if (isCancelled()) return;
          if (table === 'cache' && savedCounts) {
            // The saved copy's rows are in hand: the counter counts them.
            for (const [name, rows] of Object.entries(savedCounts)) progress.tables[name] = { rows, estimate: null, done: true };
            progress.fromSaved = true;
          }
          if (table !== 'cache' && table !== 'delta') {
            const prior = progress.tables[table] ?? { rows: 0, estimate: null, done: false };
            progress.phase = 'fetching';
            progress.tables[table] = finalRows !== undefined
              ? { rows: finalRows, estimate: prior.estimate, done: true }
              : { rows: rowsSoFar ?? prior.rows, estimate: estimate ?? prior.estimate, done: false };
            publish();
          } else {
            progress.phase = table;
            publish();
          }
          if (rowsSoFar !== undefined) {
            // A page landed for a table still in flight: show movement.
            rowsByTable.set(table, rowsSoFar);
            const totalRows = Array.from(rowsByTable.values()).reduce((a, b) => a + b, 0);
            const remaining = FETCH_TABLE_ORDER.filter(t => !fetchedTables.has(t));
            dispatch({
              type: 'SET_LOADING_STATUS',
              payload: `Loading ${remaining.join(' and ')} · ${totalRows.toLocaleString()} rows so far...`,
            });
            return;
          }
          if (table === 'cache') {
            dispatch({ type: 'SET_LOADING_STATUS', payload: 'Loading from cache...' });
          } else if (table === 'delta') {
            // Cached rows are already in hand; only the changes since the last
            // load are being fetched.
            dispatch({ type: 'SET_LOADING_STATUS', payload: 'Checking for updates...' });
          } else {
            // Name what is still being waited on, not what just finished:
            // "Loading Requisitions (2/4)" read as if requisitions were the
            // slow part while candidates and events were.
            fetchedTables.add(table);
            const remaining = FETCH_TABLE_ORDER.filter(t => !fetchedTables.has(t));
            const what = remaining.length > 0 ? remaining.join(' and ') : table;
            dispatch({ type: 'SET_LOADING_STATUS', payload: `Loading ${what} (${loaded}/${total} done)...` });
          }
        };

        const [{ raw, meta }, serverDemo] = await Promise.all([
          fetchDashboardDataWithMeta(orgId!, onFetchProgress, { windowDays: effectiveConfig.dataWindowDays ?? null }),
          readExampleDataFlag(orgId!),
        ]);
        if (isCancelled()) return;
        forgetStaleExampleRecord(orgId!, serverDemo);
        if (raw.requisitions.length > 0) {
          // Example data by the server's flag, in any browser (or by this
          // browser's own record when the server cannot say).
          const isDemo = isExampleData(orgId!, serverDemo);

          if (typeof performance !== 'undefined' && performance.mark) {
            performance.mark('data-fetch-end');
            performance.measure('data-fetch', 'data-fetch-start', 'data-fetch-end');
          }

          // Transform, coverage and enrichment run in the ingest Worker when
          // there is one — that is ~1.5s of frozen UI for a large org.
          dispatch({ type: 'SET_LOADING_STATUS', payload: 'Processing data...' });
          progress.phase = 'processing';
          publish();
          console.time('[Dashboard] ingest');
          const ingested = await ingestRows({ raw, orgId: orgId!, isDemo, config: effectiveConfig }, controller.signal);
          console.timeEnd('[Dashboard] ingest');

          if (isCancelled()) return;
          console.log('[Dashboard] Dispatching IMPORT_DATA');
          if (typeof performance !== 'undefined' && performance.mark) performance.mark('state-commit-start');
          const dataVersion = makeDataVersion(meta.syncMark, effectiveConfig);
          // A healthy load clears any banner left by a previously failed org.
          dispatch({ type: 'SET_ERROR', payload: null });
          dispatch({
            type: 'IMPORT_DATA',
            payload: {
              requisitions: ingested.requisitions,
              candidates: ingested.candidates,
              events: ingested.events,
              users: ingested.users,
              isDemo,
              snapshots: ingested.snapshots,
              snapshotEvents: ingested.snapshotEvents,
              coverageMetrics: ingested.coverageMetrics,
              repairSuggestions: ingested.repairSuggestions,
              dataBoundary: ingested.dataBoundary,
              confidenceSummary: ingested.confidenceSummary,
              dataVersion,
            }
          });
          // Next visit paints these rows before the network is touched.
          saveDatasetSnapshot(orgId!, dataVersion, {
            requisitions: ingested.requisitions,
            candidates: ingested.candidates,
            events: ingested.events,
            users: ingested.users,
            isDemo,
            snapshots: ingested.snapshots,
            snapshotEvents: ingested.snapshotEvents,
            coverageMetrics: ingested.coverageMetrics,
            repairSuggestions: ingested.repairSuggestions,
            dataBoundary: ingested.dataBoundary,
            confidenceSummary: ingested.confidenceSummary,
          });
        } else {
          // Org has no data yet (RESET also clears any stale error banner)
          dispatch({ type: 'RESET' });
        }
      } catch (err) {
        if (isCancelled()) return;
        console.error('Failed to load data from Supabase:', err);
        dispatch({ type: 'SET_ERROR', payload: 'Failed to load organization data' });
      } finally {
        // Never clear the spinner belonging to a newer org's load.
        if (!isCancelled()) dispatch({ type: 'SET_LOADING', payload: false });
      }
    }
    loadOrgData();

    return () => { cancelled = true; controller.abort(); };
  }, [currentOrg?.id, dispatch, refreshFromServer]);

  const importCSVs = useCallback(async (
    requisitionsCsv: string,
    candidatesCsv: string,
    eventsCsv: string,
    usersCsv: string,
    isDemo: boolean = false,
    onProgress?: (progress: ImportProgress) => void,
    storeNames: boolean = false,
    columnMappingOverride?: import('../types/config').ColumnMappingConfig,
    importOptions: CsvImportOptions = {}
  ): Promise<{ success: boolean; errors: string[]; summary?: ImportSummary; candidatesCsvForWorker?: string; acceptedCandidatesForWorker?: import('../types').Candidate[]; customMappingsForWorker?: import('../types/config').ColumnMappingConfig; importContextForWorker?: import('../types/icimsSynthesis').IcimsSynthesisImportContext }> => {
    // Check permissions - only admins can import
    if (!canImportData && (!isDemo || currentOrg?.id)) {
      return { success: false, errors: ['Only organization admins can import data'] };
    }

    // Check org is selected
    if (!isDemo && !currentOrg?.id) {
      return { success: false, errors: ['No organization selected. Please create or join an organization first.'] };
    }

    if (importInFlightRef.current) {
      return { success: false, errors: ['An import is already running. Please wait for it to finish before starting another.'] };
    }
    if (clearInFlightRef.current) {
      return { success: false, errors: ['Data is being cleared. Please wait for deletion to finish before importing.'] };
    }
    const operation = Symbol('import');
    const controller = new AbortController();
    importAbortRef.current = controller;
    importInFlightRef.current = operation;
    const epoch = ++importEpochRef.current;
    loadAbortRef.current?.abort();
    refreshAbortRef.current?.abort();
    const importOrgId = currentOrg?.id ?? null;
    const isCurrent = () => mountedRef.current && orgIdRef.current === importOrgId && importEpochRef.current === epoch;
    const stopped = () => ({ success: false, errors: ['The organization changed during import. Any saved records belong to the original organization; switch back to check them.'] });
    const reportProgress = onProgress ? (progress: ImportProgress) => { if (isCurrent()) onProgress(progress); } : undefined;

    dispatch({ type: 'SET_LOADING', payload: true });

    try {
      // Report parsing phase
      onProgress?.({
        phase: 'parsing',
        step: 1,
        totalSteps: 1,
        table: 'CSV',
        rowsProcessed: 0,
        totalRows: 0,
        status: 'processing'
      });

      // Use override if provided (avoids race condition with async dispatch)
      console.time('[Ingest] 3-importCsvData');
      const effectiveMapping = columnMappingOverride || config?.columnMapping;
      let workerResult: import('../services/csvParser').CsvImportResult | null = null;
      if (process.env.NODE_ENV === 'production') {
        try {
          const { runCsvImportInWorker } = await import('../services/csvImportWorkerClient');
          if (!isCurrent()) return stopped();
          workerResult = await runCsvImportInWorker({ requisitionsCsv, candidatesCsv, eventsCsv, usersCsv, columnMapping: effectiveMapping }, controller.signal);
        } catch {
          console.warn('[Ingest] CSV worker unavailable; using the local parser.');
        }
      }
      if (!isCurrent()) return stopped();
      let result = workerResult ?? importCsvData(requisitionsCsv, candidatesCsv, eventsCsv, usersCsv, effectiveMapping);
      console.timeEnd('[Ingest] 3-importCsvData');
      console.log(`[Ingest] Parsed: ${result.requisitions.rowCount} reqs, ${result.candidates.rowCount} cands, ${result.events.rowCount} events, ${result.users.rowCount} users`);

      // Store raw headers from the primary CSV for the settings UI
      const Papa = require('papaparse');
      const headerPreview = Papa.parse(requisitionsCsv, { preview: 1, header: true });
      const rawHeaders: string[] = headerPreview.meta.fields || [];

      // Report parsing complete
      onProgress?.({
        phase: 'parsing',
        step: 1,
        totalSteps: 1,
        table: 'CSV',
        rowsProcessed: result.requisitions.rowCount + result.candidates.rowCount,
        totalRows: result.requisitions.rowCount + result.candidates.rowCount,
        status: 'complete'
      });

      if (!result.isValid) {
        dispatch({ type: 'SET_ERROR', payload: result.criticalErrors.join('; ') });
        return { success: false, errors: result.criticalErrors };
      }

      // What the organization holds now: example data by the server's flag
      // (this browser's record when the server cannot say); else this
      // browser's CSV mark.
      const serverDemo = currentOrg?.id ? await readExampleDataFlag(currentOrg.id) : null;
      if (!isCurrent()) return stopped();
      if (currentOrg?.id) forgetStaleExampleRecord(currentOrg.id, serverDemo);
      const priorSource = currentOrg?.id
        ? (isExampleData(currentOrg.id, serverDemo) ? 'demo' : (getStoredImportSource(currentOrg.id) === 'csv' ? 'csv' : null))
        : null;

      // A real import into an organization: replace its earlier imported rows
      // when the importer chose to, then give the new rows ids unique to the
      // organization unless its earlier CSV rows carry bare ids (adding to
      // those keeps their ids, so nothing duplicates). See csvImportNamespace.
      let replaced = false;
      if (!isDemo && currentOrg?.id) {
        if (importOptions.replace) {
          if (await orgHasGreenhouseRows(currentOrg.id)) {
            throw new Error('This organization syncs from Greenhouse, so an import cannot replace its data. Choose Add and update instead. Nothing was deleted or imported.');
          }
          await clearAllData(currentOrg.id);
          // As Clear data does: the organization starts over, demo or not.
          clearStoredImportSource(currentOrg.id);
          if (await writeExampleDataFlag(currentOrg.id, false) === 'failed') {
            // Saving real rows under the example mark would let a Greenhouse
            // connect delete them as example data.
            throw new Error('The earlier data was deleted (Replace my data), but its example-data mark could not be removed, so the file was not imported. Import the file again.');
          }
          replaced = true;
          if (!isCurrent()) return stopped();
        } else {
          if (priorSource && priorSource !== 'csv') {
            throw new Error('Switching between demo and real data requires a separate organization, Replace my data, or an explicit Clear data action first. Nothing was deleted or imported.');
          }
        }
        if (!(await orgHasBareImportIds(currentOrg.id))) result = namespaceImport(result, currentOrg.id);
        if (!isCurrent()) return stopped();
      }

      // Names never ride on the rows. They travel beside them to the
      // protected name store when the importer chose to keep them, after the
      // rows themselves are persisted; otherwise they are dropped here.
      const candidatesData = result.candidates.data;
      const nameEntries = Object.entries(result.candidates.names ?? {}).map(([candidate_id, name]) => ({ candidate_id, name }));
      let namesOutcome: ImportSummary['names'] = nameEntries.length
        ? { found: nameEntries.length, stored: 0, skipped: 0, failed: 0, leftOut: !storeNames }
        : undefined;

      // Persist to Supabase (including demo data so it survives org switches)
      if (currentOrg?.id) {
        const previousSource = replaced ? null : priorSource;
        const currentSource = isDemo ? 'demo' : 'csv';
        if (previousSource && previousSource !== currentSource) {
          throw new Error('Switching between demo and real data requires a separate organization or an explicit Clear data action first. Nothing was deleted or imported.');
        }
        if (isDemo) {
          await assertDemoImportSafe(currentOrg.id, previousSource === 'demo');
          if (!isCurrent()) return stopped();
          // The server says this organization already holds example data
          // (a load that stopped halfway, or an earlier one): replace it
          // rather than stack a second set beside it. Only on the server's
          // word, never this browser's alone.
          if (serverDemo === true) {
            await clearAllData(currentOrg.id);
            if (!isCurrent()) return stopped();
          }
          // Marked before the rows are saved, so a save that fails halfway
          // still leaves an organization known to hold example data, which a
          // retry may replace. Rows saved without the mark would read as real
          // data in every browser, so a mark that fails stops the load with
          // nothing saved; before 133 ('unavailable') it goes ahead as before.
          if (await writeExampleDataFlag(currentOrg.id, true) === 'failed') {
            throw new Error('Could not mark this organization as holding example data, so nothing was saved. Try again.');
          }
          if (!isCurrent()) return stopped();
        }

        console.time('[Ingest] 4-persistDashboardData');
        const persist = importOptions.replace && !isDemo
          ? (...args: Parameters<typeof persistDashboardData>) => persistDashboardData(...args).catch((error: unknown) => {
            // Replace already cleared the organization: say so, or the
            // importer reads the failure as "nothing changed".
            throw new Error(`The earlier data was deleted (Replace my data), but saving the new file failed: ${error instanceof Error ? error.message : String(error)} Import the file again.`);
          })
          : persistDashboardData;
        await persist(
          result.requisitions.data,
          candidatesData,
          result.events.data,
          result.users.data,
          currentOrg.id,
          reportProgress
        );
        console.timeEnd('[Ingest] 4-persistDashboardData');
        // Store import source in localStorage so we know if it was demo data on reload
        setStoredImportSource(currentOrg.id, currentSource);

        if (storeNames && nameEntries.length > 0 && namesOutcome) {
          console.time('[Ingest] 4b-candidateNames');
          const outcome = await ingestCandidateNames(currentOrg.id, nameEntries);
          if (!isCurrent()) return stopped();
          namesOutcome = { ...namesOutcome, stored: outcome.stored, skipped: outcome.skipped, failed: outcome.failed };
          console.timeEnd('[Ingest] 4b-candidateNames');
        }
      }

      if (!isCurrent()) return stopped();

      // Generate snapshot data for demo mode (enables SLA tracking in bottlenecks tab)
      let snapshots: DataSnapshot[] | undefined;
      let snapshotEvents: SnapshotEvent[] | undefined;
      if (isDemo) {
        const parsed = parseDemoDataForSnapshots(candidatesCsv, eventsCsv);
        const orgId = currentOrg?.id || 'demo-org';
        const sessionId = `demo_${Date.now().toString(36)}`;
        const snapshotData = generateDemoSnapshots(parsed.candidates, parsed.events, orgId, sessionId);
        snapshots = snapshotData.snapshots;
        snapshotEvents = snapshotData.snapshotEvents;
      }

      // Compute coverage metrics for resilient import
      console.time('[Ingest] 5-computeCoverageMetrics');
      const snapshotCount = snapshots?.length ?? 1;
      const coverageMetrics = computeCoverageMetrics(
        result.requisitions.data,
        candidatesData,
        result.events.data,
        result.users.data,
        snapshotCount
      );

      // Detect actual unmapped columns from the requisitions CSV
      const { preview: mappingPreview } = detectUnmappedHeaders(requisitionsCsv, effectiveMapping);

      // Pre-compute unmapped status values for repair suggestions
      const earlyStatusValues = extractAllStatusValues(result.requisitions.data);
      const earlyStatusSuggestions = autoSuggestStatusMappings(earlyStatusValues);
      const earlyStatusConfig = createStatusMappingConfig(earlyStatusSuggestions, earlyStatusValues);

      // Generate repair suggestions based on coverage
      const repairSuggestions = generateRepairSuggestions(
        {
          unmappedColumns: mappingPreview.unmapped,
          unmappedStages: [],
          unmappedStatuses: earlyStatusConfig.unmappedValues,
          snapshotDate: new Date(),
          snapshotDateSource: 'import_date',
        },
        coverageMetrics
      );
      console.timeEnd('[Ingest] 5-computeCoverageMetrics');

      // Run enrichment pipeline on imported data
      console.time('[Ingest] 5.5-enrichmentPipeline');
      const enriched = runEnrichmentPipeline({
        requisitions: result.requisitions.data,
        candidates: candidatesData,
        events: result.events.data,
        users: result.users.data,
      });
      console.timeEnd('[Ingest] 5.5-enrichmentPipeline');

      if (result.requisitions.data.length + candidatesData.length + result.events.data.length > 10000) {
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        if (!isCurrent()) return stopped();
      }

      console.time('[Ingest] 6-IMPORT_DATA-dispatch');
      dispatch({
        type: 'IMPORT_DATA',
        payload: {
          requisitions: enriched.requisitions,
          candidates: enriched.candidates,
          events: result.events.data,
          users: enriched.users,
          isDemo,
          snapshots,
          snapshotEvents,
          coverageMetrics,
          repairSuggestions,
          pendingIcimsSynthesis: result.pendingEventSynthesis,
          dataBoundary: enriched.dataBoundary,
          confidenceSummary: enriched.confidenceSummary,
        }
      });

      console.timeEnd('[Ingest] 6-IMPORT_DATA-dispatch');

      // Let React paint imported data immediately, then compute secondary
      // config and data health in the next idle slot. These only affect the
      // Settings panels and don't block the main dashboard views.
      dispatch({ type: 'SET_LOADING', payload: false });

      setTimeout(() => {
        if (!isCurrent()) return;
        console.time('[Ingest] 7-deferred-config-health');

        // Auto-detect and suggest stage mappings
        const allStages = extractAllStages(result.candidates.data, result.events.data);
        const suggestions = autoSuggestMappings(allStages);
        const stageMappingConfig = createStageMappingConfig(suggestions, allStages);

        // Reuse status mapping config computed earlier (for repair suggestions)
        const statusMappingConfig = earlyStatusConfig;

        const newConfig = buildImportedConfig(
          configRef.current, stageMappingConfig, statusMappingConfig, rawHeaders
        );

        dispatch({ type: 'SET_CONFIG', payload: newConfig });

        // Calculate data health
        const dataHealth = calculateDataHealth(
          result.requisitions.data,
          result.candidates.data,
          result.events.data,
          result.users.data,
          newConfig
        );
        dispatch({ type: 'SET_DATA_HEALTH', payload: dataHealth });

        console.timeEnd('[Ingest] 7-deferred-config-health');
      }, 0);

      trackEvent('csv_upload', {
        row_count: result.requisitions.rowCount + result.candidates.rowCount,
        source: isDemo ? 'demo' : 'csv',
      });

      // Build optional import summary
      const warningsByEntity = {
        requisitions: result.requisitions.warnings.length,
        candidates: result.candidates.warnings.length,
        events: result.events.warnings.length,
        users: result.users.warnings.length,
      };
      const totalWarnings = warningsByEntity.requisitions + warningsByEntity.candidates + warningsByEntity.events + warningsByEntity.users;
      const warningSamples = [
        ...result.requisitions.warnings.slice(0, 3),
        ...result.candidates.warnings.slice(0, 3),
        ...result.events.warnings.slice(0, 2),
        ...result.users.warnings.slice(0, 2),
      ].map(w => ({ row: w.row ?? 0, field: w.field ?? '', message: w.message }));

      const summary: ImportSummary = {
        counts: {
          requisitions: result.requisitions.rowCount,
          candidates: result.candidates.rowCount,
          events: result.events.rowCount,
          users: result.users.rowCount,
        },
        warnings: {
          total: totalWarnings,
          byEntity: warningsByEntity,
          samples: warningSamples,
        },
        coverageMetrics,
        repairSuggestions,
        unmappedColumns: mappingPreview.unmapped,
        names: namesOutcome,
        // Synthesis is now blocking — the wrapper in useDashboardContext will await it.
        // Still pass the flag so the wrapper knows whether to run synthesis.
        pendingEventSynthesis: result.pendingEventSynthesis,
      };

      // When pending iCIMS synthesis, pass raw CSV + accepted candidates for the worker,
      // plus the full import context needed for accurate post-synthesis coverage recompute.
      if (result.pendingEventSynthesis && candidatesCsv) {
        return {
          success: true,
          errors: [],
          summary,
          candidatesCsvForWorker: candidatesCsv,
          acceptedCandidatesForWorker: candidatesData,
          customMappingsForWorker: effectiveMapping,
          importContextForWorker: {
            requisitions: result.requisitions.data,
            users: result.users.data,
            existingEvents: result.events.data,
            snapshotCount,
            unmappedColumns: mappingPreview.unmapped,
            unmappedStatuses: earlyStatusConfig.unmappedValues,
          },
        };
      }

      return { success: true, errors: [], summary };
    } catch (error: any) {
      if (!isCurrent()) return stopped();
      // The code and message only: a PostgREST error object can quote the
      // failing row, and a row is data.
      console.error('Import failed:', error?.code ?? '', error instanceof Error ? error.message : String(error?.message ?? error));
      let message = 'Unknown error during import';

      if (error?.code === '42501') {
        message = 'Database Permission Error: your account cannot import into this organization. Ask an organization admin to check your access.';
      } else if (error?.status === 401 || error?.message?.includes('Unauthorized')) {
        message = 'Unauthorized: your session may have expired. Sign in again, then retry the import.';
      } else if (error instanceof Error) {
        message = error.message;
      }

      dispatch({ type: 'SET_ERROR', payload: message });
      return { success: false, errors: [message] };
    } finally {
      if (importInFlightRef.current === operation) importInFlightRef.current = null;
      if (importAbortRef.current === controller) importAbortRef.current = null;
      if (isCurrent()) dispatch({ type: 'SET_LOADING', payload: false });
    }
  }, [canImportData, currentOrg?.id, dispatch, config?.columnMapping]);

  /**
   * The sidebar refresh button. Same path as the automatic checks: no
   * full-screen loader, no skeletons — the numbers on screen stay up until
   * newer ones are ready.
   */
  const refetchData = useCallback(async (): Promise<{ success: boolean; error?: string }> => {
    if (!currentOrg?.id) {
      return { success: false, error: 'No organization selected' };
    }
    dispatch({ type: 'SET_ERROR', payload: null });
    return refreshFromServer('manual');
  }, [currentOrg?.id, dispatch, refreshFromServer]);

  const reset = useCallback(() => {
    importEpochRef.current += 1;
    importAbortRef.current?.abort();
    loadAbortRef.current?.abort();
    refreshAbortRef.current?.abort();
    dispatch({ type: 'RESET' });
  }, [dispatch]);

  const clearPersistedData = useCallback(async (
    onProgress?: (progress: ClearProgress) => void
  ) => {
    // Check permissions
    if (!canImportData) {
      return { success: false, error: 'Only organization admins can clear data' };
    }

    const orgId = currentOrg?.id;
    if (!orgId) return { success: false, error: 'No organization selected' };
    if (importInFlightRef.current || clearInFlightRef.current) {
      return { success: false, error: 'An import or clear is already running. Please wait for it to finish.' };
    }
    const operation = Symbol('clear');
    clearInFlightRef.current = operation;
    const clearEpoch = ++importEpochRef.current;
    importAbortRef.current?.abort();
    loadAbortRef.current?.abort();
    refreshAbortRef.current?.abort();
    const isCurrent = () => mountedRef.current && importEpochRef.current === clearEpoch && orgIdRef.current === orgId;

    // Abort any in-flight iCIMS persist to prevent lock contention during delete
    abortIcimsPersist();
    // RESET first to stop event generation and all background work.
    // Without this, concurrent DB writes hold locks that cause statement
    // timeouts during the delete.
    dispatch({ type: 'RESET' });
    dispatch({ type: 'SET_LOADING', payload: true });
    try {
      await clearAllData(orgId, progress => { if (isCurrent()) onProgress?.(progress); });
      clearStoredImportSource(orgId);
      if (await writeExampleDataFlag(orgId, false) === 'failed') {
        throw new Error('The data was deleted, but its example-data mark could not be removed. Choose Clear data again.');
      }
      if (!isCurrent()) return { success: true };
      dispatch({ type: 'RESET' });
      dispatch({ type: 'SET_LOADING', payload: false });
      return { success: true };
    } catch (error: any) {
      console.error('Clear data failed:', error);
      const message = error instanceof Error ? error.message : 'Unknown error clearing data';
      if (!isCurrent()) return { success: false, error: message };
      dispatch({ type: 'SET_ERROR', payload: message });
      dispatch({ type: 'SET_LOADING', payload: false });
      return { success: false, error: message };
    } finally {
      if (clearInFlightRef.current === operation) clearInFlightRef.current = null;
    }
  }, [canImportData, currentOrg?.id, dispatch]);

  return { importCSVs, refetchData, refreshFromServer, reset, clearPersistedData };
}
