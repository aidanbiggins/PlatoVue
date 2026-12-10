import { useCallback, useEffect, useMemo, useState } from 'react';
import { sameView } from './keptReport';
import { buildInterviewCalendar, slimInterviewCalendarInput, type InterviewCalendarData, type InterviewCalendarInput } from '../services/interviewCalendarService';

interface CalendarState {
  input: InterviewCalendarInput;
  /** The dataset epoch it was built in (keptReport.ts). */
  view: readonly unknown[];
  data: InterviewCalendarData | null;
  error: string | null;
}

const FAILED = 'The interview calendar could not be built. Your data is unchanged. Please try again.';

/**
 * The interview calendar, built off the main thread: parsing every interview
 * and scorecard record is a whole-dataset pass. Only interview and scorecard
 * events and the candidates they mention cross into the worker.
 */
export function useInterviewCalendar(input: InterviewCalendarInput, datasetEpoch: number) {
  const { requisitions, candidates, events, users, config, now, historyCutoff, bookedKits } = input;
  const stableInput = useMemo(
    () => slimInterviewCalendarInput({ requisitions, candidates, events, users, config, now, historyCutoff, bookedKits }),
    [requisitions, candidates, events, users, config, now, historyCutoff, bookedKits]
  );
  const view = useMemo(() => [datasetEpoch], [datasetEpoch]);
  const [result, setResult] = useState<CalendarState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => { setResult(null); setAttempt(value => value + 1); }, []);
  const hasData = requisitions.length > 0;

  useEffect(() => {
    if (!hasData) return;
    const controller = new AbortController();
    const run = async () => {
      try {
        let data: InterviewCalendarData | null;
        if (process.env.NODE_ENV === 'production') {
          const { runInterviewCalendarInWorker } = await import('../services/interviewCalendarWorkerClient');
          if (controller.signal.aborted) return;
          data = await runInterviewCalendarInWorker(stableInput, controller.signal);
        } else {
          data = buildInterviewCalendar(stableInput);
        }
        if (controller.signal.aborted) return;
        setResult({ input: stableInput, view, data, error: data ? null : FAILED });
      } catch {
        if (!controller.signal.aborted) setResult({ input: stableInput, view, data: null, error: FAILED });
      }
    };
    void run();
    return () => controller.abort();
  }, [stableInput, view, hasData, attempt]);

  // While a refresh rebuilds, the last good calendar stays on screen: a sync
  // every few minutes must not blank the page or close what is open on it.
  // So does a settings change (the clock switch), but never across datasets:
  // another org's or another import's calendar is never shown.
  const current = result?.input === stableInput ? result : null;
  const building = hasData && current === null;
  const kept = building && sameView(result?.view, view) ? result?.data ?? null : null;
  return { data: current?.data ?? kept, error: current?.error ?? null, building, retry };
}
