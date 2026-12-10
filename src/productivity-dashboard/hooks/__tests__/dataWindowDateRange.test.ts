/**
 * The master date range never starts before the admin data window.
 *
 * Rows from before the window were never loaded, so a range reaching back
 * there reads the missing days as days when nothing happened. One reducer
 * rule moves the start to the window's first whole day, whichever way the
 * range was set (a shared link, a custom date, the "All" preset, a roll), and
 * again when the window arrives in the config after the link's filters.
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
import { endOfDay, startOfDay, subDays, subYears } from 'date-fns';
import { dashboardReducer, initialDashboardState } from '../useDashboardContext';
import type { DashboardAction } from '../useDashboardContext';
import type { DashboardState } from '../../types';
import { DEFAULT_CONFIG } from '../../types/config';
import { dataWindowStart } from '../../services/dataWindowService';
import { readFiltersFromSearch } from '../../utils/urlState';
import { rollDateRange } from '../../utils/rollingDateRange';

const NOW = new Date(2026, 8, 29, 10, 0);
const WINDOW_DAYS = 400;

function apply(state: DashboardState, ...actions: DashboardAction[]): DashboardState {
  return actions.reduce(dashboardReducer, state);
}

const withWindow: DashboardAction = { type: 'SET_CONFIG', payload: { ...DEFAULT_CONFIG, dataWindowDays: WINDOW_DAYS } };

describe('the master date range starts at the data window', () => {
  let windowStart: Date;

  beforeEach(() => {
    jest.useFakeTimers('modern');
    jest.setSystemTime(NOW);
    windowStart = dataWindowStart(WINDOW_DAYS, NOW)!;
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('moves the start of a shared link\'s range to the window', () => {
    const fromUrl = readFiltersFromSearch('?start=2024-01-01&end=2026-09-29');
    const state = apply(initialDashboardState, withWindow, { type: 'SET_FILTERS', payload: fromUrl });
    expect(state.filters.dateRange.startDate.getTime()).toBe(windowStart.getTime());
    // The end was inside the window and stays where the link put it.
    expect(state.filters.dateRange.endDate.getTime()).toBe(fromUrl.dateRange!.endDate.getTime());
  });

  it('holds a fixed range to the window again when rows loaded under a newer cutoff arrive', () => {
    const end = new Date(2026, 5, 30, 23, 59, 59, 999);
    const set = apply(initialDashboardState, withWindow, { type: 'SET_FILTERS', payload: { dateRange: { startDate: windowStart, endDate: end } } });
    expect(set.filters.dateRange.startDate.getTime()).toBe(windowStart.getTime());
    // Three days later a background reconcile swaps in rows cut at the new cutoff.
    const later = new Date(2026, 9, 2, 10, 0);
    jest.setSystemTime(later);
    const replaced = apply(set, {
      type: 'REPLACE_DATA',
      payload: { dataset: { requisitions: [], candidates: [], events: [], users: [], dataVersion: 'v2', isDemo: false, coverageMetrics: null, repairSuggestions: [] } as never },
    });
    expect(replaced.filters.dateRange.startDate.getTime()).toBe(dataWindowStart(WINDOW_DAYS, later)!.getTime());
    expect(replaced.filters.dateRange.endDate.getTime()).toBe(end.getTime());
  });

  it('moves the start of a custom range to the window', () => {
    const end = new Date(2026, 5, 30, 23, 59, 59, 999);
    const state = apply(initialDashboardState, withWindow, {
      type: 'SET_FILTERS',
      payload: { dateRange: { startDate: new Date(2025, 0, 1), endDate: end } },
    });
    expect(state.filters.dateRange.startDate.getTime()).toBe(windowStart.getTime());
    expect(state.filters.dateRange.endDate.getTime()).toBe(end.getTime());
  });

  it('starts "All" (five years back when nothing is known) at the window', () => {
    const end = endOfDay(NOW);
    const state = apply(initialDashboardState, withWindow, {
      type: 'SET_FILTERS',
      payload: { dateRange: { startDate: subYears(end, 5), endDate: end } },
    });
    expect(state.filters.dateRange).toEqual({ startDate: windowStart, endDate: end });
  });

  it('turns a range entirely before the window into the window up to the end of today', () => {
    const state = apply(initialDashboardState, withWindow, {
      type: 'SET_FILTERS',
      payload: { dateRange: { startDate: new Date(2024, 0, 1), endDate: new Date(2024, 11, 31, 23, 59, 59, 999) } },
    });
    expect(state.filters.dateRange).toEqual({ startDate: windowStart, endDate: endOfDay(NOW) });
  });

  it('leaves a range inside the window alone', () => {
    const before = apply(initialDashboardState, withWindow);
    const range = { startDate: startOfDay(subDays(NOW, 30)), endDate: endOfDay(NOW) };
    const state = apply(before, { type: 'SET_FILTERS', payload: { dateRange: range } });
    expect(state.filters.dateRange).toBe(range);
    // Setting a window that the range already sits inside changes nothing.
    expect(apply(state, withWindow).filters).toBe(state.filters);
  });

  it('does not clamp without a window (CSV and demo data)', () => {
    const range = { startDate: new Date(2020, 0, 1), endDate: endOfDay(NOW) };
    const state = apply(initialDashboardState, { type: 'SET_FILTERS', payload: { dateRange: range } });
    expect(state.filters.dateRange).toBe(range);
    const everything = apply(state, { type: 'SET_CONFIG', payload: { ...DEFAULT_CONFIG, dataWindowDays: null } });
    expect(everything.filters.dateRange).toBe(range);
  });

  it('clamps when the config arrives after the link\'s filters', () => {
    const fromUrl = readFiltersFromSearch('?start=2024-01-01&end=2026-09-29');
    const early = apply(initialDashboardState, { type: 'SET_FILTERS', payload: fromUrl });
    // No window known yet: the link's range stands.
    expect(early.filters.dateRange.startDate.getTime()).toBe(new Date(2024, 0, 1).getTime());
    const state = apply(early, withWindow);
    expect(state.filters.dateRange.startDate.getTime()).toBe(windowStart.getTime());
    expect(state.filters.dateRange.endDate.getTime()).toBe(fromUrl.dateRange!.endDate.getTime());
  });

  it('keeps a rolled range inside the window', () => {
    const yesterday = subDays(NOW, 1);
    const clamped = apply(initialDashboardState, withWindow, {
      type: 'SET_FILTERS',
      payload: { dateRange: { startDate: subYears(yesterday, 5), endDate: endOfDay(yesterday) } },
    });
    const rolled = apply(clamped, { type: 'SET_FILTERS', payload: { dateRange: rollDateRange(clamped.filters.dateRange, NOW) } });
    expect(rolled.filters.dateRange.startDate.getTime()).toBeGreaterThanOrEqual(windowStart.getTime());
    expect(rolled.filters.dateRange.endDate.getTime()).toBe(endOfDay(NOW).getTime());
  });
});
