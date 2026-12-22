/**
 * The Example data chip, the tab_view `example` field, Greenhouse connect's
 * "Remove example data" and allowSynthesis all read dataStore.importSource.
 * The data lifecycle now sets isDemo from the server's flag (migration 133);
 * here the reducer carries it to importSource on a load (IMPORT_DATA) and on
 * a quiet rebuild that only relabels the rows (REPLACE_DATA).
 */

// Mock the transitive import graph so useDashboardContext loads under Jest.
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
jest.mock('../../contexts/AiContext', () => ({ AiContext: { Provider: 'div' } }));
jest.mock('../useLoadingOperations', () => ({ useLoadingOperations: jest.fn() }));
jest.mock('../useMetricsCalculation', () => ({ useMetricsCalculation: jest.fn() }));
jest.mock('../useDataLifecycle', () => ({ useDataLifecycle: jest.fn() }));
jest.mock('../useEventGeneration', () => ({ useEventGeneration: jest.fn() }));
jest.mock('../useIcimsEventSynthesis', () => ({ useIcimsEventSynthesis: jest.fn() }));

/* eslint-disable import/first */
import { dashboardReducer, initialDashboardState } from '../useDashboardContext';
import type { DatasetPayload } from '../useDashboardContext';

const dataset = (isDemo: boolean): DatasetPayload => ({
  requisitions: [{ req_id: 'R1' } as any],
  candidates: [],
  events: [],
  users: [],
  dataVersion: 'MARK|cfg|build',
  isDemo,
  coverageMetrics: { overall: 0.9 } as any,
  repairSuggestions: [],
});

it('a load the server flags as example data is labelled example data', () => {
  const state = dashboardReducer(initialDashboardState, { type: 'IMPORT_DATA', payload: dataset(true) as any });
  expect(state.dataStore.importSource).toBe('demo');
});

it('a quiet rebuild relabels rows first painted as real data', () => {
  const painted = dashboardReducer(initialDashboardState, { type: 'IMPORT_DATA', payload: dataset(false) as any });
  expect(painted.dataStore.importSource).toBe('csv');
  const rebuilt = dashboardReducer(painted, { type: 'REPLACE_DATA', payload: { dataset: dataset(true) } });
  expect(rebuilt.dataStore.importSource).toBe('demo');
});
