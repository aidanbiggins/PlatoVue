import { act, renderHook, waitFor } from '@testing-library/react';
import { useOpenReqTargets } from '../useOpenReqTargets';
import { loadReqTargets, saveReqTarget } from '../../services/openReqTargets';
import type { ReqTargetVersion } from '../../services/openReqTargets';

jest.mock('../../services/openReqTargets', () => ({ loadReqTargets: jest.fn(), saveReqTarget: jest.fn() }));
const version = (revision: number): ReqTargetVersion => ({ req_id: 'role', revision, target_date: '2026-10-01', updated_by: 'member', updated_at: '2026-09-12T12:00:00Z' });
beforeEach(() => jest.resetAllMocks());
it('hides stale workspace targets and rejects late saves into another workspace', async () => {
  jest.mocked(loadReqTargets).mockResolvedValue([version(1)]);
  let complete!: (value: ReqTargetVersion) => void;
  jest.mocked(saveReqTarget).mockReturnValue(new Promise(resolve => { complete = resolve; }));
  const { result, rerender } = renderHook(({ org }) => useOpenReqTargets(org, ['role']), { initialProps: { org: 'first' } });
  await waitFor(() => expect(result.current.ready).toBe(true));
  let save!: Promise<ReqTargetVersion>;
  act(() => { save = result.current.save('role', 1, '2026-10-02'); });
  const rejected = expect(save).rejects.toThrow('Workspace changed');
  rerender({ org: 'second' });
  await act(async () => { complete(version(2)); await rejected; });
  expect(result.current.values.get('role')?.revision).toBe(1);
});
it('refreshes shared changes on focus and does not fall back silently when offline', async () => {
  jest.mocked(loadReqTargets).mockResolvedValueOnce([version(1)]).mockResolvedValueOnce([version(2)]).mockRejectedValueOnce(new Error('Offline'));
  const { result } = renderHook(() => useOpenReqTargets('workspace', ['role']));
  await waitFor(() => expect(result.current.ready).toBe(true));
  act(() => { window.dispatchEvent(new Event('focus')); });
  await waitFor(() => expect(result.current.values.get('role')?.revision).toBe(2));
  await act(async () => { await result.current.reload(); });
  expect(result.current.ready).toBe(false);
  await expect(result.current.save('role', 2, '2026-10-02')).rejects.toThrow('Reload');
});
