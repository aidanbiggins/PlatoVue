import { act, renderHook } from '@testing-library/react';
import { useTablePagination } from '../useTablePagination';
import { useIsMobile } from '../useIsMobile';

jest.mock('../useIsMobile', () => ({ useIsMobile: jest.fn() }));

beforeEach(() => { (useIsMobile as jest.Mock).mockReturnValue(false); });

describe('bounded desktop tables', () => {
  it('keeps all records reachable without rendering every row at once', () => {
    const rows = Array.from({ length: 61 }, (_, index) => index);
    const { result } = renderHook(() => useTablePagination(rows));
    expect(result.current.pageRows).toEqual(rows.slice(0, 25));
    expect(result.current.pagination?.totalItems).toBe(61);
    act(() => { result.current.pagination?.onPageChange(2); });
    expect(result.current.pageRows).toEqual(rows.slice(50));
  });

  it('resets after the dataset or sort order changes', () => {
    const rows = Array.from({ length: 61 }, (_, index) => index);
    const { result, rerender } = renderHook(({ data }) => useTablePagination(data), { initialProps: { data: rows } });
    act(() => { result.current.pagination?.onPageChange(2); });
    const sorted = [...rows].reverse();
    rerender({ data: sorted });
    expect(result.current.pagination?.page).toBe(0);
    expect(result.current.pageRows).toEqual(sorted.slice(0, 25));
  });

  describe('a table that names what the reader changes (resetOn)', () => {
    const page3 = (sort: string) => {
      const rows = Array.from({ length: 61 }, (_, index) => index);
      const hook = renderHook(({ data, key }) => useTablePagination(data, 25, [key]), { initialProps: { data: rows, key: sort } });
      act(() => { hook.result.current.pagination?.onPageChange(2); });
      return hook;
    };

    it('newer rows from a sync keep the reader on their page', () => {
      const { result, rerender } = page3('name');
      const synced = Array.from({ length: 62 }, (_, index) => index);
      rerender({ data: synced, key: 'name' });
      expect(result.current.pagination?.page).toBe(2);
      expect(result.current.pageRows).toEqual(synced.slice(50));
    });

    it('a sync that shortens the list clamps to the last page', () => {
      const { result, rerender } = page3('name');
      rerender({ data: Array.from({ length: 30 }, (_, index) => index), key: 'name' });
      expect(result.current.pagination?.page).toBe(1);
    });

    it('a new sort goes back to page 1', () => {
      const { result, rerender } = page3('name');
      rerender({ data: Array.from({ length: 61 }, (_, index) => 60 - index), key: 'hours' });
      expect(result.current.pagination?.page).toBe(0);
      rerender({ data: Array.from({ length: 61 }, (_, index) => index), key: 'name' });
      expect(result.current.pagination?.page).toBe(0);
    });

    it('an empty list (a report being measured for new filters) goes back to page 1', () => {
      const { result, rerender } = page3('name');
      rerender({ data: [], key: 'name' });
      rerender({ data: Array.from({ length: 61 }, (_, index) => index), key: 'name' });
      expect(result.current.pagination?.page).toBe(0);
    });
  });

  it('passes every row to the mobile cards own bounded pager', () => {
    (useIsMobile as jest.Mock).mockReturnValue(true);
    const rows = Array.from({ length: 61 }, (_, index) => index);
    const { result } = renderHook(() => useTablePagination(rows));
    expect(result.current.pageRows).toBe(rows);
    expect(result.current.pagination).toBeUndefined();
  });
});
