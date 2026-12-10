import { act, renderHook } from '@testing-library/react';
import { useEventGeneration } from '../useEventGeneration';
import { runInWorker } from '../eventGenerationWorkerClient';
import type { DashboardState, Event } from '../../types';

jest.mock('../eventGenerationWorkerClient', () => ({ runInWorker: jest.fn() }));
jest.mock('../../services', () => ({ generateEventsFromCandidates: jest.fn(), isEventGenerationNeeded: () => true }));
jest.mock('../../utils/sampleDataGenerator', () => ({ generateSnapshotsFromLoadedData: jest.fn() }));
jest.mock('../../services/coverageMetricsService', () => ({ computeCoverageMetrics: jest.fn() }));
jest.mock('../../services/repairSuggestionsService', () => ({ generateRepairSuggestions: jest.fn() }));
jest.mock('../../services/dataCache', () => ({ invalidateCache: () => Promise.resolve() }));

const initialState = { dataStore: { candidates: [{ candidate_id: 'first' }], requisitions: [], events: [], importSource: 'csv' } } as unknown as DashboardState;

it.each(['organization', 'dataset', 'unmount'])('discards generated activity after a %s change', async change => {
  let finishWorker: (result: Awaited<ReturnType<typeof runInWorker>>) => void = () => {};
  (runInWorker as jest.Mock).mockImplementation(() => new Promise(resolve => { finishWorker = resolve; }));
  const dispatch = jest.fn();
  const hook = renderHook(({ orgId, state }) => useEventGeneration(state, dispatch, { id: orgId }), { initialProps: { orgId: 'first', state: initialState } });
  const pending = hook.result.current.generateEvents(undefined, undefined, { skipPersist: true });
  if (change === 'organization') {
    hook.rerender({ orgId: 'second', state: initialState });
    hook.rerender({ orgId: 'first', state: initialState });
  } else if (change === 'dataset') {
    hook.rerender({ orgId: 'first', state: { ...initialState, dataStore: { ...initialState.dataStore, candidates: [] } } });
  } else {
    hook.unmount();
  }
  await act(async () => { finishWorker({ events: [{ event_id: 'late' } as Event], stats: { eventsGenerated: 1 } }); });
  expect(await pending).toMatchObject({ success: false, eventsGenerated: 0 });
  expect(dispatch).not.toHaveBeenCalled();
});
