// A member's locked filters hold through every filter change and a reset (memberAccessService).
import { dashboardReducer, initialDashboardState } from '../useDashboardContext';
import type { MemberAccess } from '../../services/memberAccessService';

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

const recruiterOnly: MemberAccess = { pages: ['diagnose:recruiter'], lockedFilters: { recruiterIds: ['gh-recruiter-1', 'gh-hm-1'] }, hideOfferPay: true };

describe('the dashboard reducer', () => {
  it('holds a locked filter through every change, a reset included', () => {
    let state = dashboardReducer(initialDashboardState, { type: 'SET_MEMBER_ACCESS', payload: recruiterOnly });
    expect(state.filters.recruiterIds).toEqual(['gh-recruiter-1', 'gh-hm-1']);
    state = dashboardReducer(state, { type: 'SET_FILTERS', payload: { recruiterIds: undefined, levels: ['P3'] } });
    expect(state.filters.recruiterIds).toEqual(['gh-recruiter-1', 'gh-hm-1']);
    expect(state.filters.levels).toEqual(['P3']);
    state = dashboardReducer(state, { type: 'RESET' });
    expect(state.memberAccess).toBe(recruiterOnly);
    expect(state.filters.recruiterIds).toEqual(['gh-recruiter-1', 'gh-hm-1']);
  });
  it('frees the filters when the restriction is lifted', () => {
    let state = dashboardReducer(initialDashboardState, { type: 'SET_MEMBER_ACCESS', payload: recruiterOnly });
    state = dashboardReducer(state, { type: 'SET_MEMBER_ACCESS', payload: null });
    state = dashboardReducer(state, { type: 'SET_FILTERS', payload: { recruiterIds: [] } });
    expect(state.filters.recruiterIds).toEqual([]);
  });
  it('frees a dimension the next access does not lock, so one organization\'s lock never stays on', () => {
    let state = dashboardReducer(initialDashboardState, { type: 'SET_MEMBER_ACCESS', payload: recruiterOnly });
    state = dashboardReducer(state, { type: 'SET_FILTERS', payload: { levels: ['P3'] } });
    // Switching organization: not read yet, then this one's access (none).
    state = dashboardReducer(state, { type: 'SET_MEMBER_ACCESS', payload: 'pending' });
    expect(state.filters.recruiterIds).toBeUndefined();
    expect(state.filters.levels).toEqual(['P3']);
    state = dashboardReducer(state, { type: 'SET_MEMBER_ACCESS', payload: null });
    expect(state.filters.recruiterIds).toBeUndefined();
  });
});

