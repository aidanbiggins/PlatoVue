/**
 * The Sourcers report stays on screen through a refresh that asks the same
 * question: the range rolling to a new day keeps it up while the new day is
 * measured; a filter change or a range picked by hand drops it, and a failed
 * run under the new range shows its error.
 */
import { renderHook, waitFor } from '@testing-library/react';
import { useSourcerReport } from '../useSourcerReport';
import { runSourcerReportInWorker } from '../../services/sourcerReportWorkerClient';
import { markRolled } from '../../utils/filterValues';

jest.mock('../../services/sourcerReportWorkerClient', () => ({ runSourcerReportInWorker: jest.fn() }));

const originalEnvironment = process.env.NODE_ENV;
beforeEach(() => { Object.assign(process.env, { NODE_ENV: 'production' }); });
afterEach(() => { Object.assign(process.env, { NODE_ENV: originalEnvironment }); });

const day = (offset: number, end = false) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  if (end) d.setHours(23, 59, 59, 999); else d.setHours(0, 0, 0, 0);
  return d;
};
const rows = { requisitions: [{ req_id: 'R1', status: 'Open' } as any], candidates: [], events: [], users: [], stageMapping: [] as any };
const yesterdays = { dateRange: { startDate: day(-91), endDate: day(-1, true) }, recruiterIds: ['U1'] } as any;
const todays = { dateRange: { startDate: day(-90), endDate: day(0, true) }, recruiterIds: ['U1'] } as any;
markRolled(todays.dateRange, yesterdays.dateRange);
// A past window of the same length, picked by hand, then "Last 90 days".
const past = { dateRange: { startDate: day(-150), endDate: day(-60, true) }, recruiterIds: ['U1'] } as any;
const picked = { dateRange: { startDate: day(-90), endDate: day(0, true) }, recruiterIds: ['U1'] } as any;
const pending = () => new Promise(() => {});

describe('useSourcerReport', () => {
  it('keeps the report up while a rolled range is measured', async () => {
    const first = { sourcers: [] } as any;
    (runSourcerReportInWorker as jest.Mock).mockResolvedValueOnce(first).mockReturnValueOnce(pending());
    const { result, rerender } = renderHook(({ filters }) => useSourcerReport({ ...rows, filters }, 1), { initialProps: { filters: yesterdays } });
    await waitFor(() => expect(result.current.report).toBe(first));
    rerender({ filters: todays });
    await waitFor(() => expect(runSourcerReportInWorker).toHaveBeenCalledTimes(2));
    expect(result.current.report).toBe(first);
    expect(result.current.measuring).toBe(false);
  });

  it('drops the report for another filter', async () => {
    (runSourcerReportInWorker as jest.Mock).mockResolvedValueOnce({ sourcers: [] }).mockReturnValueOnce(pending());
    const { result, rerender } = renderHook(({ filters }) => useSourcerReport({ ...rows, filters }, 1), { initialProps: { filters: yesterdays } });
    await waitFor(() => expect(result.current.report).not.toBeNull());
    rerender({ filters: { ...todays, recruiterIds: ['U2'] } });
    expect(result.current.report).toBeNull();
    expect(result.current.measuring).toBe(true);
  });

  it('drops the report for a range picked by hand that lines up with a roll', async () => {
    (runSourcerReportInWorker as jest.Mock).mockResolvedValueOnce({ sourcers: [] }).mockReturnValueOnce(pending());
    const { result, rerender } = renderHook(({ filters }) => useSourcerReport({ ...rows, filters }, 1), { initialProps: { filters: past } });
    await waitFor(() => expect(result.current.report).not.toBeNull());
    rerender({ filters: picked });
    expect(result.current.report).toBeNull();
    expect(result.current.measuring).toBe(true);
  });

  it('shows the error when the run for a range picked by hand fails', async () => {
    (runSourcerReportInWorker as jest.Mock).mockResolvedValueOnce({ sourcers: [] }).mockRejectedValueOnce(new Error('worker'));
    const { result, rerender } = renderHook(({ filters }) => useSourcerReport({ ...rows, filters }, 1), { initialProps: { filters: past } });
    await waitFor(() => expect(result.current.report).not.toBeNull());
    rerender({ filters: picked });
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.report).toBeNull();
  });
});
