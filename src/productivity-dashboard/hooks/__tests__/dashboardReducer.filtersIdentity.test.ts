/**
 * The filters stay the same object while they hold the same values, so a
 * screen keyed on them (a kept build, a kept report) does not take re-applied
 * access, a lock, the clamp or an empty update for a new question. The roll
 * to a new day asks for a silent recompute, and only when the days move.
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
import { endOfDay } from 'date-fns';
import { dashboardReducer, initialDashboardState, rollActions } from '../useDashboardContext';
import { sameSelection } from '../../utils/filterValues';
import type { DashboardState } from '../../types';

const base = (): DashboardState => ({ ...initialDashboardState, filters: { ...initialDashboardState.filters, hiringManagerIds: ['hm-1'] } });

describe('filters identity', () => {
  it('keeps the filters object through an empty update and re-applied access', () => {
    const state = base();
    expect(dashboardReducer(state, { type: 'SET_FILTERS', payload: {} }).filters).toBe(state.filters);
    expect(dashboardReducer(state, { type: 'SET_FILTERS', payload: { hiringManagerIds: ['hm-1'] } }).filters).toBe(state.filters);
    expect(dashboardReducer(state, { type: 'SET_MEMBER_ACCESS', payload: null }).filters).toBe(state.filters);
  });

  it('keeps a member\'s locked filters the same object when the lock is applied again', () => {
    const access = { pages: null, lockedFilters: { hiringManagerIds: ['hm-1'] }, hideOfferPay: false };
    const locked = dashboardReducer(base(), { type: 'SET_MEMBER_ACCESS', payload: access });
    expect(dashboardReducer(locked, { type: 'SET_MEMBER_ACCESS', payload: { ...access } }).filters).toBe(locked.filters);
    expect(dashboardReducer(locked, { type: 'SET_FILTERS', payload: { recruiterIds: undefined } }).filters).toBe(locked.filters);
  });

  it('hands out new filters when a value changes', () => {
    const state = base();
    const next = dashboardReducer(state, { type: 'SET_FILTERS', payload: { hiringManagerIds: ['hm-1', 'hm-2'] } });
    expect(next.filters).not.toBe(state.filters);
    expect(next.filters.hiringManagerIds).toEqual(['hm-1', 'hm-2']);
  });
});

describe('rollActions', () => {
  const now = new Date(2026, 10, 16, 9, 0);

  it('moves a window that ended yesterday to today as a silent recompute', () => {
    const range = { startDate: new Date(2026, 7, 17), endDate: endOfDay(new Date(2026, 10, 15)) };
    const actions = rollActions(range, now);
    expect(actions.map(a => a.type)).toEqual(['SET_SILENT_RECOMPUTE', 'SET_FILTERS']);
    expect(actions[0]).toEqual({ type: 'SET_SILENT_RECOMPUTE', payload: true });
  });

  it('asks for no silent run when the move leaves the metrics key\'s days where they were', () => {
    // A range a minute short of the end of today: the metrics pass skips the
    // unchanged run, so a silent flag would never be cleared.
    const range = { startDate: new Date(2026, 7, 18), endDate: new Date(endOfDay(now).getTime() - 60_000) };
    expect(rollActions(range, now).map(a => a.type)).toEqual(['SET_FILTERS']);
  });

  it('records the range it dispatches as rolled; the same range set by hand is not', () => {
    const range = { startDate: new Date(2026, 7, 17), endDate: endOfDay(new Date(2026, 10, 15)) };
    const state: DashboardState = { ...base(), filters: { ...base().filters, dateRange: range } };
    const rolled = rollActions(range, now).reduce(dashboardReducer, state);
    expect(rolled.filters.dateRange).not.toBe(range);
    expect(sameSelection(state.filters, rolled.filters)).toBe(true);
    const picked = dashboardReducer(state, { type: 'SET_FILTERS', payload: { dateRange: { ...rolled.filters.dateRange } } });
    expect(sameSelection(state.filters, picked.filters)).toBe(false);
  });

  it('does nothing for a range that already covers today', () => {
    expect(rollActions({ startDate: new Date(2026, 7, 18), endDate: endOfDay(now) }, now)).toEqual([]);
  });
});
