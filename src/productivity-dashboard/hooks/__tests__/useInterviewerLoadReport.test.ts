import { act, renderHook, waitFor } from '@testing-library/react';
import { useInterviewerLoadReport } from '../useInterviewerLoadReport';
import { computeInterviewerLoad, type InterviewerLoadInput } from '../../services/interviewerLoadService';
import { runInterviewerLoadInWorker } from '../../services/interviewerLoadWorkerClient';
import { markRolled } from '../../utils/filterValues';

jest.mock('../../services/interviewerLoadWorkerClient', () => ({ runInterviewerLoadInWorker: jest.fn() }));

const originalEnvironment = process.env.NODE_ENV;
const input = (): InterviewerLoadInput => ({ requisitions: [{ req_id: 'R1', status: 'Open' } as any], candidates: [], events: [], users: [] });
const report = () => computeInterviewerLoad(input());

beforeEach(() => { Object.assign(process.env, { NODE_ENV: 'production' }); });
afterEach(() => { Object.assign(process.env, { NODE_ENV: originalEnvironment }); });

describe('on-demand interviewer report', () => {
  it('calculates when mounted, independently of the global metrics run', async () => {
    const measured = report();
    const records = input();
    (runInterviewerLoadInWorker as jest.Mock).mockResolvedValue(measured);
    const { result } = renderHook(() => useInterviewerLoadReport(records, 1));
    await waitFor(() => expect(result.current.report).toBe(measured));
    expect(result.current.error).toBeNull();
  });

  it('does not recalculate when only unrelated dashboard state changes', async () => {
    const records = input();
    (runInterviewerLoadInWorker as jest.Mock).mockResolvedValue(report());
    const { result, rerender } = renderHook(() => useInterviewerLoadReport({ ...records }, 1));
    await waitFor(() => expect(result.current.measuring).toBe(false));
    rerender();
    expect(runInterviewerLoadInWorker).toHaveBeenCalledTimes(1);
  });

  it('recalculates when the scorecard-only switch changes', async () => {
    const records = input();
    (runInterviewerLoadInWorker as jest.Mock).mockResolvedValue(report());
    const { result, rerender } = renderHook(({ config }) => useInterviewerLoadReport({ ...records, config }, 1), { initialProps: { config: { countScorecardOnlyInterviews: true } } });
    await waitFor(() => expect(result.current.measuring).toBe(false));
    rerender({ config: { countScorecardOnlyInterviews: false } });
    await waitFor(() => expect(runInterviewerLoadInWorker).toHaveBeenCalledTimes(2));
    expect((runInterviewerLoadInWorker as jest.Mock).mock.calls[1][0].config).toEqual({ countScorecardOnlyInterviews: false });
  });

  it('sends the store\'s interview records (for the length medians) only when a source filter makes the view a slice', async () => {
    (runInterviewerLoadInWorker as jest.Mock).mockResolvedValue(report());
    const booked = { event_id: 'e1', candidate_id: 'C1', req_id: 'R1', event_type: 'INTERVIEW_COMPLETED', event_at: new Date(), metadata_json: null } as any;
    const stageChange = { ...booked, event_id: 'e2', event_type: 'STAGE_CHANGE' };
    const storeEvents = [booked, stageChange];
    const storeCandidates = [{ candidate_id: 'C1' }, { candidate_id: 'C9' }] as any[];
    const records = { ...input(), storeEvents, storeCandidates };
    const { result } = renderHook(() => useInterviewerLoadReport(records, 1));
    await waitFor(() => expect(result.current.measuring).toBe(false));
    const sent = (runInterviewerLoadInWorker as jest.Mock).mock.calls[0][0] as InterviewerLoadInput;
    expect(sent.storeEvents).toEqual([booked]);
    expect(sent.storeCandidates).toEqual([{ candidate_id: 'C1' }]);
  });

  it('slims the view and the store once per dataset, not again on every filter change', async () => {
    (runInterviewerLoadInWorker as jest.Mock).mockResolvedValue(report());
    const booked = { event_id: 'e1', candidate_id: 'C1', req_id: 'R1', event_type: 'INTERVIEW_COMPLETED', event_at: new Date(), metadata_json: null } as any;
    const records = { ...input(), events: [booked], candidates: [{ candidate_id: 'C1' }] as any[], storeEvents: [booked, { ...booked, event_id: 'e2' }], storeCandidates: [{ candidate_id: 'C1' }] as any[] };
    const { result, rerender } = renderHook(({ filters }) => useInterviewerLoadReport({ ...records, filters }, 1), { initialProps: { filters: {} as any } });
    await waitFor(() => expect(result.current.measuring).toBe(false));
    rerender({ filters: { recruiterIds: ['U2'] } });
    await waitFor(() => expect(runInterviewerLoadInWorker).toHaveBeenCalledTimes(2));
    const [first, second] = (runInterviewerLoadInWorker as jest.Mock).mock.calls.map(c => c[0] as InterviewerLoadInput);
    expect(second.filters).toEqual({ recruiterIds: ['U2'] });
    // The same slimmed arrays: no whole-store pass on the main thread for a filter change.
    expect(second.events).toBe(first.events);
    expect(second.candidates).toBe(first.candidates);
    expect(second.storeEvents).toBe(first.storeEvents);
    expect(second.storeCandidates).toBe(first.storeCandidates);
  });

  it('cancels obsolete filters and never publishes their late result', async () => {
    let finishOld: (value: ReturnType<typeof report>) => void = () => {};
    const oldReport = report();
    const newReport = report();
    (runInterviewerLoadInWorker as jest.Mock)
      .mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }))
      .mockResolvedValueOnce(newReport);
    const records = input();
    const { result, rerender } = renderHook(({ filters }) => useInterviewerLoadReport({ ...records, filters }, 1), { initialProps: { filters: {} as any } });
    await waitFor(() => expect(runInterviewerLoadInWorker).toHaveBeenCalledTimes(1));
    const firstSignal = (runInterviewerLoadInWorker as jest.Mock).mock.calls[0][1];
    rerender({ filters: { recruiterIds: ['U2'] } });
    await waitFor(() => expect(result.current.report).toBe(newReport));
    expect(firstSignal.aborted).toBe(true);
    await act(async () => { finishOld(oldReport); });
    expect(result.current.report).toBe(newReport);
  });

  it('cancels CPU work on navigation away', async () => {
    const records = input();
    (runInterviewerLoadInWorker as jest.Mock).mockReturnValue(new Promise(() => {}));
    const { unmount } = renderHook(() => useInterviewerLoadReport(records, 1));
    await waitFor(() => expect(runInterviewerLoadInWorker).toHaveBeenCalledTimes(1));
    const signal = (runInterviewerLoadInWorker as jest.Mock).mock.calls[0][1];
    unmount();
    expect(signal.aborted).toBe(true);
  });

  it('shows a recoverable failure instead of measuring forever', async () => {
    const records = input();
    (runInterviewerLoadInWorker as jest.Mock).mockResolvedValueOnce(null).mockResolvedValueOnce(report());
    const { result } = renderHook(() => useInterviewerLoadReport(records, 1));
    await waitFor(() => expect(result.current.error).toMatch(/try again/i));
    expect(result.current.measuring).toBe(false);
    act(() => { result.current.retry(); });
    await waitFor(() => expect(result.current.report).not.toBeNull());
    expect(result.current.error).toBeNull();
  });

  it('handles a rejected calculation without an unhandled promise', async () => {
    const records = input();
    (runInterviewerLoadInWorker as jest.Mock).mockRejectedValue(new Error('Broken worker'));
    const { result } = renderHook(() => useInterviewerLoadReport(records, 1));
    await waitFor(() => expect(result.current.error).not.toBeNull());
    expect(result.current.measuring).toBe(false);
  });

  describe('a Greenhouse sync (newer rows of the same dataset)', () => {
    const filters = {} as any;
    const synced = (): InterviewerLoadInput => ({ ...input(), requisitions: [{ req_id: 'R1', status: 'Open' } as any] });

    it('keeps the report on screen, never measuring, until the new one is ready', async () => {
      const first = report();
      const second = report();
      let finish: (value: ReturnType<typeof report>) => void = () => {};
      (runInterviewerLoadInWorker as jest.Mock)
        .mockResolvedValueOnce(first)
        .mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
      const { result, rerender } = renderHook(({ rows, epoch }) => useInterviewerLoadReport({ ...rows, filters }, epoch), { initialProps: { rows: input(), epoch: 1 } });
      await waitFor(() => expect(result.current.report).toBe(first));

      rerender({ rows: synced(), epoch: 1 });
      await waitFor(() => expect(runInterviewerLoadInWorker).toHaveBeenCalledTimes(2));
      expect(result.current.report).toBe(first);
      expect(result.current.measuring).toBe(false);

      await act(async () => { finish(second); });
      expect(result.current.report).toBe(second);
    });

    it('a failed refresh leaves the report as it was, with no failure panel', async () => {
      const first = report();
      (runInterviewerLoadInWorker as jest.Mock).mockResolvedValueOnce(first).mockResolvedValueOnce(null);
      const { result, rerender } = renderHook(({ rows }) => useInterviewerLoadReport({ ...rows, filters }, 1), { initialProps: { rows: input() } });
      await waitFor(() => expect(result.current.report).toBe(first));
      rerender({ rows: synced() });
      await waitFor(() => expect(runInterviewerLoadInWorker).toHaveBeenCalledTimes(2));
      await act(async () => {});
      expect(result.current.report).toBe(first);
      expect(result.current.error).toBeNull();
      expect(result.current.measuring).toBe(false);
    });

    it('a filter change is a new question: the old report goes', async () => {
      (runInterviewerLoadInWorker as jest.Mock).mockResolvedValueOnce(report()).mockReturnValueOnce(new Promise(() => {}));
      const { result, rerender } = renderHook(({ f }) => useInterviewerLoadReport({ ...input(), filters: f }, 1), { initialProps: { f: filters } });
      await waitFor(() => expect(result.current.report).not.toBeNull());
      rerender({ f: { recruiterIds: ['U2'] } as any });
      expect(result.current.report).toBeNull();
      expect(result.current.measuring).toBe(true);
    });

    it('the range rolling to a new day keeps the report up while the new day is measured', async () => {
      const first = report();
      (runInterviewerLoadInWorker as jest.Mock).mockResolvedValueOnce(first).mockReturnValueOnce(new Promise(() => {}));
      const today = new Date();
      const day = (offset: number, end = false) => { const d = new Date(today); d.setDate(d.getDate() + offset); if (end) d.setHours(23, 59, 59, 999); else d.setHours(0, 0, 0, 0); return d; };
      const yesterdays = { dateRange: { startDate: day(-91), endDate: day(-1, true) }, recruiterIds: ['U1'] } as any;
      const { result, rerender } = renderHook(({ f }) => useInterviewerLoadReport({ ...input(), filters: f }, 1), { initialProps: { f: yesterdays } });
      await waitFor(() => expect(result.current.report).toBe(first));
      const rolled = { startDate: day(-90), endDate: day(0, true) };
      markRolled(rolled, yesterdays.dateRange);
      rerender({ f: { dateRange: rolled, recruiterIds: ['U1'] } as any });
      await waitFor(() => expect(runInterviewerLoadInWorker).toHaveBeenCalledTimes(2));
      expect(result.current.report).toBe(first);
      expect(result.current.measuring).toBe(false);
    });

    it('a past window picked by hand, then the same length ending today, is a new question', async () => {
      (runInterviewerLoadInWorker as jest.Mock).mockResolvedValueOnce(report()).mockReturnValueOnce(new Promise(() => {}));
      const today = new Date();
      const day = (offset: number, end = false) => { const d = new Date(today); d.setDate(d.getDate() + offset); if (end) d.setHours(23, 59, 59, 999); else d.setHours(0, 0, 0, 0); return d; };
      const past = { dateRange: { startDate: day(-120), endDate: day(-30, true) }, recruiterIds: ['U1'] } as any;
      const { result, rerender } = renderHook(({ f }) => useInterviewerLoadReport({ ...input(), filters: f }, 1), { initialProps: { f: past } });
      await waitFor(() => expect(result.current.report).not.toBeNull());
      rerender({ f: { dateRange: { startDate: day(-90), endDate: day(0, true) }, recruiterIds: ['U1'] } as any });
      expect(result.current.report).toBeNull();
      expect(result.current.measuring).toBe(true);
    });

    it('a failed run for a range picked by hand shows its error, not the old window\'s report', async () => {
      (runInterviewerLoadInWorker as jest.Mock).mockResolvedValueOnce(report()).mockRejectedValueOnce(new Error('worker'));
      const today = new Date();
      const day = (offset: number, end = false) => { const d = new Date(today); d.setDate(d.getDate() + offset); if (end) d.setHours(23, 59, 59, 999); else d.setHours(0, 0, 0, 0); return d; };
      const past = { dateRange: { startDate: day(-120), endDate: day(-30, true) }, recruiterIds: ['U1'] } as any;
      // The same rows every render, so the failed run is the last one.
      const records = input();
      const { result, rerender } = renderHook(({ f }) => useInterviewerLoadReport({ ...records, filters: f }, 1), { initialProps: { f: past } });
      await waitFor(() => expect(result.current.report).not.toBeNull());
      rerender({ f: { dateRange: { startDate: day(-90), endDate: day(0, true) }, recruiterIds: ['U1'] } as any });
      await waitFor(() => expect(result.current.error).not.toBeNull());
      expect(result.current.report).toBeNull();
    });

    it('a new dataset (another org, an import) never shows the old report', async () => {
      (runInterviewerLoadInWorker as jest.Mock).mockResolvedValueOnce(report()).mockReturnValueOnce(new Promise(() => {}));
      const { result, rerender } = renderHook(({ rows, epoch }) => useInterviewerLoadReport({ ...rows, filters }, epoch), { initialProps: { rows: input(), epoch: 1 } });
      await waitFor(() => expect(result.current.report).not.toBeNull());
      rerender({ rows: synced(), epoch: 2 });
      expect(result.current.report).toBeNull();
      expect(result.current.measuring).toBe(true);
    });
  });

  it('does no work for an empty dataset', () => {
    const { result } = renderHook(() => useInterviewerLoadReport({ requisitions: [], candidates: [], events: [], users: [] }, 1));
    expect(result.current.measuring).toBe(false);
    expect(runInterviewerLoadInWorker).not.toHaveBeenCalled();
  });
});
