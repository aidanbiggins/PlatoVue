import { act, renderHook } from '@testing-library/react';
import { useIcimsEventSynthesis } from '../useIcimsEventSynthesis';
import type { DashboardState, Event } from '../../types';
import { runInWorker } from '../icimsWorkerClient';
import { persistToSupabase } from '../icimsEventPersist';

jest.mock('../icimsWorkerClient', () => ({ runInWorker: jest.fn() }));
jest.mock('../icimsEventPersist', () => ({ persistToSupabase: jest.fn() }));
jest.mock('../../services/csvParser', () => ({ synthesizeEventsFromParsedRows: jest.fn() }));
jest.mock('../../services/dataCache', () => ({ invalidateCache: () => Promise.resolve() }));
jest.mock('../../services/coverageMetricsService', () => ({ computeCoverageMetrics: () => ({}) }));
jest.mock('../../services/repairSuggestionsService', () => ({ generateRepairSuggestions: () => [] }));

const state = { dataStore: { requisitions: [], candidates: [], events: [], users: [] } } as unknown as DashboardState;
const event = { event_id: 'event-1', candidate_id: 'candidate-1', req_id: 'req-1' } as Event;
const worker = runInWorker as jest.MockedFunction<typeof runInWorker>;
const persist = persistToSupabase as jest.MockedFunction<typeof persistToSupabase>;

it('discards worker results after changing organizations, even when switching back', async () => {
  let finishWorker: (result: Awaited<ReturnType<typeof runInWorker>>) => void = () => {};
  worker.mockImplementation(() => new Promise(resolve => { finishWorker = resolve; }));
  const dispatch = jest.fn();
  const hook = renderHook(({ orgId }) => useIcimsEventSynthesis(state, dispatch, { id: orgId }), { initialProps: { orgId: 'first' } });
  const pending = hook.result.current.synthesizeIcimsEvents('csv', []);
  hook.rerender({ orgId: 'second' });
  hook.rerender({ orgId: 'first' });
  await act(async () => { finishWorker({ events: [event], updatedCandidates: [] }); });
  expect(await pending).toMatchObject({ success: false, cancelled: true });
  expect(dispatch).not.toHaveBeenCalled();
  expect(persist).not.toHaveBeenCalled();
});

it('does not clear the next organization’s pending state when persistence finishes', async () => {
  worker.mockResolvedValue({ events: [event], updatedCandidates: [] });
  let finishPersist: (result: Awaited<ReturnType<typeof persistToSupabase>>) => void = () => {};
  persist.mockImplementation(() => new Promise(resolve => { finishPersist = resolve; }));
  const dispatch = jest.fn();
  const hook = renderHook(({ orgId }) => useIcimsEventSynthesis(state, dispatch, { id: orgId }), { initialProps: { orgId: 'first' } });
  let pending: ReturnType<typeof hook.result.current.synthesizeIcimsEvents>;
  await act(async () => { pending = hook.result.current.synthesizeIcimsEvents('csv', []); });
  expect(persist).toHaveBeenCalled();
  hook.rerender({ orgId: 'second' });
  dispatch.mockClear();
  await act(async () => { finishPersist({ failedEventChunks: 0, totalEventChunks: 1, failedCandidateChunks: 0, totalCandidateChunks: 0 }); });
  expect(await pending!).toMatchObject({ success: false, cancelled: true });
  expect(dispatch).not.toHaveBeenCalled();
});

it('discards late work after unmount', async () => {
  let finishWorker: (result: Awaited<ReturnType<typeof runInWorker>>) => void = () => {};
  worker.mockImplementation(() => new Promise(resolve => { finishWorker = resolve; }));
  const dispatch = jest.fn();
  const hook = renderHook(() => useIcimsEventSynthesis(state, dispatch, { id: 'first' }));
  const pending = hook.result.current.synthesizeIcimsEvents('csv', []);
  hook.unmount();
  finishWorker({ events: [event], updatedCandidates: [] });
  expect(await pending).toMatchObject({ cancelled: true });
  expect(dispatch).not.toHaveBeenCalled();
});
