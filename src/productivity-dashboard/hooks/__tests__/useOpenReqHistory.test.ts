import { act, renderHook, waitFor } from '@testing-library/react';
import { useOpenReqHistory } from '../useOpenReqHistory';
import { captureOpenReqSnapshot, listOpenReqSnapshots, loadOpenReqSnapshotRecords } from '../../services/openReqSnapshotService';

jest.mock('../../services/openReqSnapshotService', () => ({
  ...jest.requireActual('../../services/openReqSnapshotService'),
  captureOpenReqSnapshot: jest.fn(), listOpenReqSnapshots: jest.fn(), loadOpenReqSnapshotRecords: jest.fn(),
}));
jest.mock('../../../lib/supabase', () => ({ supabase: null }));

const summaries = [12, 5, 1].map(day => ({ id: `capture-${day}`, captured_at: `2026-09-${String(day).padStart(2, '0')}T12:00:00Z`, structure_revision: 1, rule_version: 'v1', record_count: 1 }));
const records = (remaining: number) => [{ reqId: 'req-1', title: 'Engineer', status: 'Open', remaining, activeApplications: 5 }];
function deferred<Value>() {
  let resolve!: (value: Value) => void;
  const promise = new Promise<Value>(complete => { resolve = complete; });
  return { promise, resolve };
}
beforeEach(() => {
  jest.clearAllMocks();
  (listOpenReqSnapshots as jest.Mock).mockResolvedValue(summaries);
  (loadOpenReqSnapshotRecords as jest.Mock).mockImplementation((orgId, id) => Promise.resolve(records(Number(id.split('-')[1]))));
  (captureOpenReqSnapshot as jest.Mock).mockResolvedValue(undefined);
});

it('defaults to the latest pair and allows an older baseline', async () => {
  const { result } = renderHook(() => useOpenReqHistory('org-a', true));
  await waitFor(() => expect(result.current.comparison?.changed).toHaveLength(1));
  expect(result.current.earlier?.id).toBe('capture-5');
  act(() => result.current.selectEarlier('capture-1'));
  expect(result.current.comparison).toBeNull();
  await waitFor(() => expect(result.current.previousRecords[0]?.remaining).toBe(1));
});

it('never labels a late response with a newer selected date', async () => {
  const delayed = deferred<ReturnType<typeof records>>();
  (loadOpenReqSnapshotRecords as jest.Mock).mockImplementation((orgId, id) => id === 'capture-5' ? delayed.promise : Promise.resolve(records(Number(id.split('-')[1]))));
  const { result } = renderHook(() => useOpenReqHistory('org-a', true));
  await waitFor(() => expect(result.current.earlier?.id).toBe('capture-5'));
  act(() => result.current.selectEarlier('capture-1'));
  await waitFor(() => expect(result.current.previousRecords[0]?.remaining).toBe(1));
  await act(async () => { delayed.resolve(records(999)); await delayed.promise; });
  expect(result.current.previousRecords[0].remaining).toBe(1);
});

it('does not load evidence for reversed dates or incompatible rules', async () => {
  const { result } = renderHook(() => useOpenReqHistory('org-a', true));
  await waitFor(() => expect(result.current.comparison).not.toBeNull());
  (loadOpenReqSnapshotRecords as jest.Mock).mockClear();
  act(() => result.current.selectLater('capture-1'));
  expect(result.current.issue).toMatch(/before/);
  expect(result.current.comparison).toBeNull();
  expect(loadOpenReqSnapshotRecords).not.toHaveBeenCalled();
  (listOpenReqSnapshots as jest.Mock).mockResolvedValue([{ ...summaries[0], rule_version: 'v2' }, summaries[1]]);
  await act(async () => { await result.current.reload(); });
  expect(result.current.issue).toMatch(/different counting rules/);
  expect(loadOpenReqSnapshotRecords).not.toHaveBeenCalled();
});

it('hides old workspace results immediately and ignores late responses', async () => {
  const delayed = deferred<typeof summaries>();
  (listOpenReqSnapshots as jest.Mock).mockImplementation(orgId => orgId === 'org-a' ? delayed.promise : Promise.resolve([]));
  const { result, rerender } = renderHook(({ orgId }) => useOpenReqHistory(orgId, true), { initialProps: { orgId: 'org-a' } });
  rerender({ orgId: 'org-b' });
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { delayed.resolve(summaries); await delayed.promise; });
  expect(result.current.snapshots).toEqual([]);
  expect(result.current.comparison).toBeNull();
});

it('does not fetch history while closed or without a workspace', () => {
  renderHook(() => useOpenReqHistory(undefined, true));
  renderHook(() => useOpenReqHistory('org-a', false));
  expect(listOpenReqSnapshots).not.toHaveBeenCalled();
});

it('prevents duplicate captures in the same render and reloads after success', async () => {
  const pending = deferred<void>();
  (captureOpenReqSnapshot as jest.Mock).mockReturnValue(pending.promise);
  const { result } = renderHook(() => useOpenReqHistory('org-a', true));
  await waitFor(() => expect(result.current.loading).toBe(false));
  let first!: Promise<void>;
  act(() => { first = result.current.capture(); void result.current.capture(); });
  expect(captureOpenReqSnapshot).toHaveBeenCalledTimes(1);
  await act(async () => { pending.resolve(); await first; });
  expect(result.current.capturing).toBe(false);
  expect(listOpenReqSnapshots).toHaveBeenCalledTimes(2);
});

it('surfaces failed evidence reads and recovers on reload', async () => {
  (loadOpenReqSnapshotRecords as jest.Mock).mockRejectedValueOnce(new Error('Offline'));
  const { result } = renderHook(() => useOpenReqHistory('org-a', true));
  await waitFor(() => expect(result.current.error).toBe('Offline'));
  expect(result.current.comparison).toBeNull();
  await act(async () => { await result.current.reload(); });
  await waitFor(() => expect(result.current.comparison).not.toBeNull());
  expect(result.current.error).toBeNull();
});

it('clears an unconfirmed capture error when history is reloaded', async () => {
  (captureOpenReqSnapshot as jest.Mock).mockRejectedValueOnce(new Error('Capture not confirmed. Reload history.'));
  const { result } = renderHook(() => useOpenReqHistory('org-a', true));
  await waitFor(() => expect(result.current.loading).toBe(false));
  await act(async () => { await result.current.capture(); });
  expect(result.current.error).toMatch(/not confirmed/);
  await act(async () => { await result.current.reload(); });
  await waitFor(() => expect(result.current.comparison).not.toBeNull());
  expect(result.current.error).toBeNull();
});

it('does not restore evidence after the history drawer closes', async () => {
  const delayed = deferred<ReturnType<typeof records>>();
  (loadOpenReqSnapshotRecords as jest.Mock).mockReturnValue(delayed.promise);
  const { result, rerender } = renderHook(({ open }) => useOpenReqHistory('org-a', open), { initialProps: { open: true } });
  await waitFor(() => expect(result.current.comparing).toBe(true));
  rerender({ open: false });
  await act(async () => { delayed.resolve(records(5)); await delayed.promise; });
  expect(result.current.snapshots).toEqual([]);
  expect(result.current.comparison).toBeNull();
});

it('does not reload a new workspace when an older workspace capture finishes', async () => {
  const pending = deferred<void>();
  (captureOpenReqSnapshot as jest.Mock).mockReturnValue(pending.promise);
  const { result, rerender } = renderHook(({ orgId }) => useOpenReqHistory(orgId, true), { initialProps: { orgId: 'org-a' } });
  await waitFor(() => expect(result.current.loading).toBe(false));
  let capture!: Promise<void>;
  act(() => { capture = result.current.capture(); });
  (listOpenReqSnapshots as jest.Mock).mockResolvedValue([]);
  rerender({ orgId: 'org-b' });
  await waitFor(() => expect(result.current.loading).toBe(false));
  const calls = (listOpenReqSnapshots as jest.Mock).mock.calls.length;
  expect(result.current.capturing).toBe(true);
  await act(async () => { await result.current.capture(); });
  expect(captureOpenReqSnapshot).toHaveBeenCalledTimes(1);
  await act(async () => { pending.resolve(); await capture; });
  expect(listOpenReqSnapshots).toHaveBeenCalledTimes(calls);
  expect(result.current.snapshots).toEqual([]);
  expect(result.current.capturing).toBe(false);
});
