/**
 * The review-queue data boundary in the dashboard provider: review-queue
 * requisitions, their applications and their events leave the store once,
 * and a change that touches neither the rows nor the marks hands back the
 * same arrays, so the metrics Worker is not re-sent the rows.
 */
import { renderHook } from '@testing-library/react';
import { initialDashboardState, useWithoutReviewQueues } from '../useDashboardContext';
import type { DashboardState } from '../../types';
import type { Candidate, Event, Requisition } from '../../types/entities';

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

type Store = DashboardState['dataStore'];

const requisitions = [{ req_id: 'role' }, { req_id: 'reviewpool' }] as Requisition[];
const candidates = [
  { candidate_id: 'live', req_id: 'role' },
  { candidate_id: 'parked', req_id: 'reviewpool' },
] as Candidate[];
const events = [
  { event_id: 'e1', candidate_id: 'live', req_id: 'role' },
  { event_id: 'e2', candidate_id: 'parked', req_id: 'reviewpool' },
] as Event[];
const base: Store = { ...initialDashboardState.dataStore, requisitions, candidates, events };
const marked = (store: Store, purposes: Record<string, 'hiring' | 'review_queue'>): Store =>
  ({ ...store, config: { ...store.config, requisitionPurposes: purposes } });

describe('useWithoutReviewQueues', () => {
  it('hands back the loaded store itself when nothing is marked', () => {
    const { result } = renderHook(({ store }) => useWithoutReviewQueues(store), { initialProps: { store: base } });
    expect(result.current).toBe(base);
  });

  it('drops the queue requisition, its applications and its events', () => {
    const store = marked(base, { reviewpool: 'review_queue' });
    const { result } = renderHook(() => useWithoutReviewQueues(store));
    expect(result.current.requisitions.map(r => r.req_id)).toEqual(['role']);
    expect(result.current.candidates.map(c => c.candidate_id)).toEqual(['live']);
    expect(result.current.events.map(e => e.event_id)).toEqual(['e1']);
    expect(result.current.config).toBe(store.config);
  });

  it('keeps the same arrays when only an unrelated part of the config changes', () => {
    const first = marked(base, { reviewpool: 'review_queue' });
    const { result, rerender } = renderHook(({ store }) => useWithoutReviewQueues(store), { initialProps: { store: first } });
    const before = result.current;
    // A new config object with the same marks (e.g. another setting saved).
    rerender({ store: { ...first, config: { ...first.config, requisitionPurposes: { reviewpool: 'review_queue' }, greenhouseAppHost: 'x' } } });
    expect(result.current.requisitions).toBe(before.requisitions);
    expect(result.current.candidates).toBe(before.candidates);
    expect(result.current.events).toBe(before.events);
  });

  it('brings a queue back when it is restored to hiring', () => {
    const first = marked(base, { reviewpool: 'review_queue' });
    const { result, rerender } = renderHook(({ store }) => useWithoutReviewQueues(store), { initialProps: { store: first } });
    expect(result.current.candidates).toHaveLength(1);
    const restored = marked(base, { reviewpool: 'hiring' });
    rerender({ store: restored });
    expect(result.current).toBe(restored);
    expect(result.current.candidates).toHaveLength(2);
  });
});
