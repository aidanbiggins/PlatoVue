/**
 * Applications deleted in the ATS leave the store once, at the data boundary
 * in the dashboard provider, with every event of theirs, before review
 * queues and the source filter. With nothing removed the store (and every
 * array in it) keeps its identity, so the metrics Worker is not re-sent rows.
 */
import { renderHook } from '@testing-library/react';
import { initialDashboardState, useWithoutRemovedApplications, useWithoutReviewQueues } from '../useDashboardContext';
import { withoutRemovedApplications } from '../../services/removedInAts';
import { transformRawData } from '../../services/rowTransform';
import { CANDIDATE_COLUMNS, selectFor } from '../../services/tableColumns';
import type { DashboardState } from '../../types';
import type { Candidate, Event, Requisition } from '../../types/entities';
import type { SnapshotEvent } from '../../types/snapshotTypes';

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

const REMOVED_AT = new Date('2026-10-04T06:00:00Z');
const requisitions = [{ req_id: 'gh-job-1' }, { req_id: 'reviewpool' }] as Requisition[];
const live = { candidate_id: 'gh-app-1', req_id: 'gh-job-1', removed_in_ats_at: null } as Candidate;
// The production case: deleted in Greenhouse, still Active with a pending offer here.
const deleted = { candidate_id: 'gh-app-900000094004', req_id: 'gh-job-1', current_stage: 'OFFER', offer_extended_at: new Date('2026-10-02'), removed_in_ats_at: REMOVED_AT } as unknown as Candidate;
const parked = { candidate_id: 'gh-app-2', req_id: 'reviewpool' } as Candidate;
const events = [
  { event_id: 'e-live', candidate_id: 'gh-app-1', req_id: 'gh-job-1', event_type: 'STAGE_CHANGE' },
  { event_id: 'e-offer', candidate_id: 'gh-app-900000094004', req_id: 'gh-job-1', event_type: 'OFFER_EXTENDED' },
  { event_id: 'e-interview', candidate_id: 'gh-app-900000094004', req_id: 'gh-job-1', event_type: 'INTERVIEW_COMPLETED' },
  { event_id: 'e-scorecard', candidate_id: 'gh-app-900000094004', req_id: 'gh-job-1', event_type: 'FEEDBACK_SUBMITTED' },
  { event_id: 'e-parked', candidate_id: 'gh-app-2', req_id: 'reviewpool', event_type: 'STAGE_CHANGE' },
] as Event[];
const snapshotEvents = [
  { id: 's-live', candidate_id: 'gh-app-1', req_id: 'gh-job-1' },
  { id: 's-deleted', candidate_id: 'gh-app-900000094004', req_id: 'gh-job-1' },
] as unknown as SnapshotEvent[];
const base: Store = { ...initialDashboardState.dataStore, requisitions, candidates: [live, deleted, parked], events, snapshotEvents };

describe('withoutRemovedApplications', () => {
  it('drops the removed application and every event of its own: offer, interviews, scorecards, stage moves', () => {
    const out = withoutRemovedApplications(base);
    expect(out.candidates.map(c => c.candidate_id)).toEqual(['gh-app-1', 'gh-app-2']);
    expect(out.events.map(e => e.event_id)).toEqual(['e-live', 'e-parked']);
    expect(out.snapshotEvents?.map(e => (e as unknown as { id: string }).id)).toEqual(['s-live']);
    expect(out.requisitions).toBe(base.requisitions);
    expect(out.users).toBe(base.users);
    expect(out.config).toBe(base.config);
  });

  it('hands back the same store when nothing is removed', () => {
    const store: Store = { ...base, candidates: [live, parked] };
    expect(withoutRemovedApplications(store)).toBe(store);
  });

  it('keeps an id another application still uses (a CSV can reuse ids across requisitions)', () => {
    const reused = [{ ...live, candidate_id: 'x', req_id: 'gh-job-1' }, { ...live, candidate_id: 'x', req_id: 'reviewpool', removed_in_ats_at: REMOVED_AT }] as Candidate[];
    const out = withoutRemovedApplications({ candidates: reused, events: [{ event_id: 'e', candidate_id: 'x' } as Event] });
    expect(out.candidates).toHaveLength(1);
    expect(out.events).toHaveLength(1);
  });
});

describe('useWithoutRemovedApplications (the provider boundary)', () => {
  it('drops the removed application and its events before anything counts', () => {
    const { result } = renderHook(() => useWithoutRemovedApplications(base));
    expect(result.current.candidates.map(c => c.candidate_id)).toEqual(['gh-app-1', 'gh-app-2']);
    expect(result.current.events.map(e => e.event_id)).toEqual(['e-live', 'e-parked']);
  });

  it('keeps the store, and every array, when nothing is removed', () => {
    const store: Store = { ...base, candidates: [live, parked] };
    const { result } = renderHook(({ s }) => useWithoutRemovedApplications(s), { initialProps: { s: store } });
    expect(result.current).toBe(store);
    expect(result.current.events).toBe(store.events);
  });

  it('keeps the same arrays when only the config changes', () => {
    const { result, rerender } = renderHook(({ s }) => useWithoutRemovedApplications(s), { initialProps: { s: base } });
    const before = result.current;
    rerender({ s: { ...base, config: { ...base.config, greenhouseAppHost: 'x' } } });
    expect(result.current.candidates).toBe(before.candidates);
    expect(result.current.events).toBe(before.events);
  });

  it('brings an application back when a later sweep clears its mark', () => {
    const { result, rerender } = renderHook(({ s }) => useWithoutRemovedApplications(s), { initialProps: { s: base } });
    expect(result.current.candidates).toHaveLength(2);
    const back = { ...base, candidates: [live, { ...deleted, removed_in_ats_at: null }, parked] };
    rerender({ s: back });
    expect(result.current).toBe(back);
    expect(result.current.events).toHaveLength(5);
  });

  it('composes with the review-queue boundary: each drops its own rows, once', () => {
    const marked: Store = { ...base, config: { ...base.config, requisitionPurposes: { reviewpool: 'review_queue' } } };
    const { result } = renderHook(() => useWithoutReviewQueues(useWithoutRemovedApplications(marked)));
    expect(result.current.candidates.map(c => c.candidate_id)).toEqual(['gh-app-1']);
    expect(result.current.events.map(e => e.event_id)).toEqual(['e-live']);
    expect(result.current.requisitions.map(r => r.req_id)).toEqual(['gh-job-1']);
  });
});

describe('the mark reaches the boundary from the database', () => {
  it('is in the candidate column list the loaders select', () => {
    expect(CANDIDATE_COLUMNS).toContain('removed_in_ats_at');
    expect(selectFor('candidates').split(',')).toContain('removed_in_ats_at');
  });

  it('comes through the row transform as a date, and as null when unset or absent', () => {
    const { candidates } = transformRawData([], [
      { candidate_id: 'gh-app-1', removed_in_ats_at: '2026-10-04T06:00:00+00:00' },
      { candidate_id: 'gh-app-2', removed_in_ats_at: null },
      { candidate_id: 'gh-app-3' },
    ], [], []);
    expect(candidates[0].removed_in_ats_at).toEqual(new Date('2026-10-04T06:00:00Z'));
    expect(candidates[1].removed_in_ats_at).toBeNull();
    expect(candidates[2].removed_in_ats_at).toBeNull();
    expect(withoutRemovedApplications({ candidates, events: [] }).candidates.map(c => c.candidate_id)).toEqual(['gh-app-2', 'gh-app-3']);
  });
});
