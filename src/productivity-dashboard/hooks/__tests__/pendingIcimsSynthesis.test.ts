/**
 * pendingIcimsSynthesis Flag Tests
 *
 * Verifies the pendingIcimsSynthesis flag lifecycle:
 *   IMPORT_DATA (with pending) → synthesis completes/fails → flag clears
 *
 * Bug reproduced: if iCIMS synthesis fails, the flag stays true forever,
 * blocking the auto-trigger event generation effect. Events never appear.
 */

// Mock transitive dependencies (same pattern as workerCCDoneReducer.test.ts)
import React from 'react';
import { renderHook, act } from '@testing-library/react';
import { dashboardReducer, initialDashboardState, DashboardProvider } from '../useDashboardContext';

jest.mock('../../services', () => ({
  generateEventsFromCandidates: jest.fn(),
  isEventGenerationNeeded: jest.fn(),
  computeMetrics: jest.fn(),
  computeComparisons: jest.fn(),
}));
jest.mock('../../services/coverageMetricsService', () => ({ computeCoverageMetrics: jest.fn() }));
jest.mock('../../services/repairSuggestionsService', () => ({ generateRepairSuggestions: jest.fn() }));
jest.mock('../../services/dataCache', () => ({ invalidateCache: jest.fn() }));
jest.mock('../../services/configService', () => ({ saveOrgConfig: jest.fn() }));
jest.mock('../../services/dbService', () => ({}));
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: jest.fn() }));
jest.mock('../../contexts/AiContext', () => {
  const React = require('react');
  const ctx = React.createContext({
    aiConfig: {}, updateAiConfig: jest.fn(), aiEnabled: false,
    setAiEnabled: jest.fn(), clearAiKey: jest.fn(),
  });
  return { AiContext: ctx };
});
jest.mock('../useLoadingOperations', () => ({ useLoadingOperations: jest.fn() }));
jest.mock('../useMetricsCalculation', () => ({ useMetricsCalculation: jest.fn() }));
jest.mock('../useDataLifecycle', () => ({ useDataLifecycle: jest.fn() }));
jest.mock('../useEventGeneration', () => ({ useEventGeneration: jest.fn() }));
jest.mock('../useIcimsEventSynthesis', () => ({ useIcimsEventSynthesis: jest.fn() }));

// ---- Provider-level imports (available after jest.mock hoisting) ----
const mockUseAuth = require('../../../contexts/AuthContext').useAuth;
const mockUseLoadingOps = require('../useLoadingOperations').useLoadingOperations;
const mockUseMetrics = require('../useMetricsCalculation').useMetricsCalculation;
const mockUseDataLifecycle = require('../useDataLifecycle').useDataLifecycle;
const mockUseEventGen = require('../useEventGeneration').useEventGeneration;
const mockUseIcimsSynth = require('../useIcimsEventSynthesis').useIcimsEventSynthesis;

describe('pendingIcimsSynthesis flag lifecycle', () => {
  it('should default to false in initial state', () => {
    expect(initialDashboardState.pendingIcimsSynthesis).toBe(false);
  });

  it('should set pendingIcimsSynthesis=true on IMPORT_DATA when payload has it', () => {
    const result = dashboardReducer(initialDashboardState, {
      type: 'IMPORT_DATA',
      payload: {
        requisitions: [],
        candidates: [],
        events: [],
        users: [],
        isDemo: false,
        pendingIcimsSynthesis: true,
      },
    });
    expect(result.pendingIcimsSynthesis).toBe(true);
  });

  it('should NOT set pendingIcimsSynthesis when payload omits it', () => {
    const result = dashboardReducer(initialDashboardState, {
      type: 'IMPORT_DATA',
      payload: {
        requisitions: [],
        candidates: [],
        events: [],
        users: [],
        isDemo: false,
      },
    });
    expect(result.pendingIcimsSynthesis).toBe(false);
  });

  it('should NOT set pendingIcimsSynthesis when payload has it as false', () => {
    const result = dashboardReducer(initialDashboardState, {
      type: 'IMPORT_DATA',
      payload: {
        requisitions: [],
        candidates: [],
        events: [],
        users: [],
        isDemo: false,
        pendingIcimsSynthesis: false,
      },
    });
    expect(result.pendingIcimsSynthesis).toBe(false);
  });

  it('should clear pendingIcimsSynthesis on UPDATE_CANDIDATE_STAGES (success path)', () => {
    const stateWithPending = { ...initialDashboardState, pendingIcimsSynthesis: true };
    const result = dashboardReducer(stateWithPending, {
      type: 'UPDATE_CANDIDATE_STAGES',
      payload: {
        updates: [{ candidate_id: 'C1', current_stage: 'Interview', current_stage_entered_at: '2025-07-01' }],
      },
    } as any);
    expect(result.pendingIcimsSynthesis).toBe(false);
  });

  it('should clear pendingIcimsSynthesis on UPDATE_CANDIDATE_STAGES with empty updates (error recovery)', () => {
    // KEY TEST: When synthesis fails, the error handler dispatches
    // UPDATE_CANDIDATE_STAGES with empty updates to clear the flag.
    const stateWithPending = { ...initialDashboardState, pendingIcimsSynthesis: true };
    const result = dashboardReducer(stateWithPending, {
      type: 'UPDATE_CANDIDATE_STAGES',
      payload: { updates: [] },
    } as any);
    expect(result.pendingIcimsSynthesis).toBe(false);
  });

  it('should clear pendingIcimsSynthesis on RESET', () => {
    const stateWithPending = { ...initialDashboardState, pendingIcimsSynthesis: true };
    const result = dashboardReducer(stateWithPending, { type: 'RESET' } as any);
    expect(result.pendingIcimsSynthesis).toBe(false);
  });

  it('should preserve events added via ADD_EVENTS while pendingIcimsSynthesis is true', () => {
    const stateWithPending = {
      ...initialDashboardState,
      pendingIcimsSynthesis: true,
    };
    const mockEvent = {
      event_id: 'evt_icims_001',
      candidate_id: 'C1',
      req_id: 'R1',
      event_type: 'STAGE_CHANGE',
      from_stage: null,
      to_stage: 'Interview',
      actor_user_id: null,
      event_at: new Date('2025-07-01'),
      metadata_json: null,
    };

    const result = dashboardReducer(stateWithPending, {
      type: 'ADD_EVENTS',
      payload: [mockEvent],
    } as any);

    expect(result.dataStore.events).toHaveLength(1);
    expect(result.dataStore.events[0].event_id).toBe('evt_icims_001');
    // Flag is NOT cleared by ADD_EVENTS — only UPDATE_CANDIDATE_STAGES clears it
    expect(result.pendingIcimsSynthesis).toBe(true);
  });

  it('should reproduce the full happy path: import → synthesis → events arrive → flag clears', () => {
    let state = initialDashboardState;

    // Step 1: Import with pending synthesis
    state = dashboardReducer(state, {
      type: 'IMPORT_DATA',
      payload: {
        requisitions: [{ req_id: 'R1' }],
        candidates: [{ candidate_id: 'C1', req_id: 'R1', current_stage: 'Applied' }],
        events: [],
        users: [],
        isDemo: false,
        pendingIcimsSynthesis: true,
      },
    } as any);
    expect(state.pendingIcimsSynthesis).toBe(true);
    expect(state.dataStore.events).toHaveLength(0);

    // Step 2: Worker sends events
    state = dashboardReducer(state, {
      type: 'ADD_EVENTS',
      payload: [{ event_id: 'evt_icims_001', candidate_id: 'C1', req_id: 'R1' }],
    } as any);
    expect(state.dataStore.events).toHaveLength(1);
    expect(state.pendingIcimsSynthesis).toBe(true); // Still pending — waiting for stage updates

    // Step 3: Worker sends stage updates — clears flag
    state = dashboardReducer(state, {
      type: 'UPDATE_CANDIDATE_STAGES',
      payload: {
        updates: [{ candidate_id: 'C1', current_stage: 'Interview', current_stage_entered_at: '2025-07-01' }],
      },
    } as any);
    expect(state.pendingIcimsSynthesis).toBe(false);
    expect(state.dataStore.events).toHaveLength(1);
  });

  it('should reproduce the error path: import → synthesis fails → flag still clears', () => {
    let state = initialDashboardState;

    // Step 1: Import with pending synthesis
    state = dashboardReducer(state, {
      type: 'IMPORT_DATA',
      payload: {
        requisitions: [],
        candidates: [],
        events: [],
        users: [],
        isDemo: false,
        pendingIcimsSynthesis: true,
      },
    });
    expect(state.pendingIcimsSynthesis).toBe(true);

    // Step 2: Synthesis fails — error handler dispatches empty update
    state = dashboardReducer(state, {
      type: 'UPDATE_CANDIDATE_STAGES',
      payload: { updates: [] },
    } as any);
    expect(state.pendingIcimsSynthesis).toBe(false);
    // Auto-trigger can now fire since flag is cleared
  });
});

// ===== Provider-level contract tests =====

describe('importCSVs blocks on synthesis (provider contract)', () => {
  let synthResolve: ((v: any) => void) | null = null;
  let mockSynthesizeFn: jest.Mock;
  let mockImportCSVsFn: jest.Mock;

  beforeEach(() => {
    synthResolve = null;

    // Synthesis mock — returns a promise we control
    mockSynthesizeFn = jest.fn().mockImplementation(() =>
      new Promise(resolve => { synthResolve = resolve; })
    );
    mockUseIcimsSynth.mockReturnValue({ synthesizeIcimsEvents: mockSynthesizeFn });

    // Data lifecycle mock — returns import result with pending synthesis
    mockImportCSVsFn = jest.fn().mockResolvedValue({
      success: true,
      errors: [],
      summary: {
        counts: { requisitions: 1, candidates: 1, events: 0, users: 1 },
        warnings: { total: 0, byEntity: { requisitions: 0, candidates: 0, events: 0, users: 0 }, samples: [] },
        coverageMetrics: null,
        repairSuggestions: [],
        unmappedColumns: [],
        pendingEventSynthesis: true,
      },
      candidatesCsvForWorker: 'csv-data',
      acceptedCandidatesForWorker: [{ candidate_id: 'c1' }],
      customMappingsForWorker: undefined,
      importContextForWorker: undefined,
    });
    mockUseDataLifecycle.mockReturnValue({
      importCSVs: mockImportCSVsFn,
      refetchData: jest.fn(),
      reset: jest.fn(),
      clearPersistedData: jest.fn(),
    });

    // Other hook mocks
    mockUseAuth.mockReturnValue({ currentOrg: { id: 'org-1' }, canImportData: true });
    mockUseLoadingOps.mockReturnValue({
      startOperation: jest.fn(), updateOperation: jest.fn(),
      completeOperation: jest.fn(), failOperation: jest.fn(),
      clearOperations: jest.fn(), setDataReady: jest.fn(),
    });
    mockUseMetrics.mockReturnValue({ refreshMetrics: jest.fn() });
    mockUseEventGen.mockReturnValue({
      generateEvents: jest.fn(), needsEventGeneration: false,
      regenerateDemoSnapshots: jest.fn(),
    });
  });

  function renderProvider() {
    const captured: any = {};
    function Consumer() {
      const ctx = require('../useDashboardContext').useDashboard();
      Object.assign(captured, ctx);
      return null;
    }
    renderHook(() => {}, {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        React.createElement(DashboardProvider, null,
          React.createElement(Consumer),
          children
        )
      ),
    });
    return captured;
  }

  it('importCSVs does not resolve until synthesizeIcimsEvents resolves', async () => {
    const ctx = renderProvider();

    let importResolved = false;
    let importResult: any;

    const importPromise = act(async () => {
      importResult = await ctx.importCSVs('reqs', 'cands', 'events', 'users');
      importResolved = true;
    });

    // Give import time to call synthesizeIcimsEvents
    await new Promise(r => setTimeout(r, 50));

    // Synthesis was called
    expect(mockSynthesizeFn).toHaveBeenCalledTimes(1);
    // But importCSVs hasn't resolved yet — synthesis is still pending
    expect(importResolved).toBe(false);

    // Resolve synthesis
    synthResolve!({ success: true, eventsGenerated: 100, coverageMetrics: null, repairSuggestions: [] });
    await importPromise;

    expect(importResolved).toBe(true);
    expect(importResult.success).toBe(true);
    // Summary should be patched with synthesis event count
    expect(importResult.summary.counts.events).toBe(100);
    expect(importResult.summary.pendingEventSynthesis).toBe(false);
  });

  it('importCSVs surfaces persistPartialFailure in summary', async () => {
    const ctx = renderProvider();

    // Make synthesis resolve immediately with partial failure
    mockSynthesizeFn.mockResolvedValue({
      success: false,
      eventsGenerated: 50,
      persistPartialFailure: true,
      coverageMetrics: null,
      repairSuggestions: [],
    });

    let importResult: any;
    await act(async () => {
      importResult = await ctx.importCSVs('reqs', 'cands', 'events', 'users');
    });

    expect(importResult.summary.persistPartialFailure).toBe(true);
    expect(importResult.summary.counts.events).toBe(50);
  });
});
