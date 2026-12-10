// The ledger hook: a failed read is retryable from the panel, and a new data
// version reads again, without an organisation change or a remount.

import { renderHook, act, waitFor } from '@testing-library/react';
import { useHiresLedger } from '../useHiresLedger';

jest.mock('../../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../services/hiresLedgerService', () => ({
  fetchHiresLedger: jest.fn(),
  invalidateHiresLedger: jest.fn(),
  invalidateHiresLedgerForVersion: jest.fn(),
  peekHiresLedger: jest.fn(),
}));

const svc = () => jest.requireMock('../../services/hiresLedgerService') as { fetchHiresLedger: jest.Mock; invalidateHiresLedger: jest.Mock; invalidateHiresLedgerForVersion: jest.Mock; peekHiresLedger: jest.Mock };

describe('useHiresLedger', () => {
  it('reports an error, then reads again on retry, past the cache', async () => {
    svc().fetchHiresLedger.mockRejectedValueOnce(new Error('statement timeout')).mockResolvedValueOnce([{ candidate_id: 'a' }]);
    const { result } = renderHook(() => useHiresLedger('org-1'));
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.rows).toEqual([]);

    act(() => result.current.retry());
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.rows).toEqual([{ candidate_id: 'a' }]);
    expect(svc().invalidateHiresLedger).toHaveBeenCalledWith('org-1');
    expect(svc().fetchHiresLedger).toHaveBeenCalledTimes(2);
  });

  it('reads again when the data version changes, keeping the history it has (still ready) meanwhile', async () => {
    svc().fetchHiresLedger.mockResolvedValueOnce([{ candidate_id: 'a' }]).mockResolvedValueOnce([{ candidate_id: 'a' }, { candidate_id: 'b' }]);
    const { result, rerender } = renderHook(({ v }: { v: string }) => useHiresLedger('org-1', v), { initialProps: { v: 'v1' } });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(svc().invalidateHiresLedgerForVersion).not.toHaveBeenCalled();

    rerender({ v: 'v2' });
    // A refresh is not a first load: the chart keeps its complete history, average and trend.
    expect(result.current.status).toBe('ready');
    expect(result.current.rows).toEqual([{ candidate_id: 'a' }]);
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    // Once per (organisation, version), however many pages read the history.
    expect(svc().invalidateHiresLedgerForVersion).toHaveBeenCalledWith('org-1', 'v2');
  });

  it('is idle without an organisation', () => {
    const { result } = renderHook(() => useHiresLedger(null));
    expect(result.current.status).toBe('idle');
    expect(svc().fetchHiresLedger).not.toHaveBeenCalled();
  });

  it('is ready with no rows when there is no client, so the chart draws from the loaded rows', () => {
    const client = jest.requireMock('../../../lib/supabase') as { supabase: unknown };
    const saved = client.supabase;
    client.supabase = null;
    try {
      // With or without an organisation: there is no ledger to wait for.
      const { result } = renderHook(() => useHiresLedger('org-1'));
      expect(result.current.status).toBe('ready');
      expect(result.current.rows).toEqual([]);
      const { result: noOrg } = renderHook(() => useHiresLedger(null));
      expect(noOrg.current.status).toBe('ready');
      expect(svc().fetchHiresLedger).not.toHaveBeenCalled();
    } finally {
      client.supabase = saved;
    }
  });

  it('starts ready from the last read that landed, so a page opened later never draws loaded rows first', () => {
    svc().peekHiresLedger.mockReturnValueOnce([{ candidate_id: 'seen' }]);
    svc().fetchHiresLedger.mockResolvedValueOnce([{ candidate_id: 'seen' }]);
    const { result } = renderHook(() => useHiresLedger('org-1', 'v1'));
    expect(result.current.status).toBe('ready');
    expect(result.current.rows).toEqual([{ candidate_id: 'seen' }]);
  });
});
