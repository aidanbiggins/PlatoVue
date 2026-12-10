import { useCallback, useEffect, useMemo, useState } from 'react';
import { sameView, useViewFilters } from './keptReport';
import { computeInterviewerLoad, slimInterviewerLoadInput, type InterviewerLoadInput, type InterviewerLoadReport } from '../services/interviewerLoadService';

interface ReportState {
  input: InterviewerLoadInput;
  /** What it was measured for: it stays on screen through a refresh while this still matches (keptReport.ts). */
  view: readonly unknown[];
  report: InterviewerLoadReport | null;
  error: string | null;
}

export function useInterviewerLoadReport(input: InterviewerLoadInput, datasetEpoch: number) {
  const { requisitions, candidates, events, users, filters, config, now, greenhouseAppHost, bookedKits, storeEvents, storeCandidates } = input;
  // Only what the report reads crosses into the worker: interview and
  // scorecard events and the candidates they mention, not the whole store.
  // The store's interview records cross too when a source filter is on: the
  // estimated interview lengths are built from them, never from the slice.
  // The slimming walks every row, so it runs once per dataset; a filter or
  // settings change only re-wraps the rows already slimmed.
  const slimRows = useMemo(
    () => slimInterviewerLoadInput({ requisitions, candidates, events, users, storeEvents, storeCandidates }),
    [requisitions, candidates, events, users, storeEvents, storeCandidates]
  );
  const stableInput = useMemo(
    () => ({ ...slimRows, filters, config, now, greenhouseAppHost, bookedKits }),
    [slimRows, filters, config, now, greenhouseAppHost, bookedKits]
  );
  const viewFilters = useViewFilters(filters);
  const view = useMemo(() => [viewFilters, config, now, greenhouseAppHost, datasetEpoch], [viewFilters, config, now, greenhouseAppHost, datasetEpoch]);
  const [result, setResult] = useState<ReportState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => { setResult(null); setAttempt(value => value + 1); }, []);
  const hasData = requisitions.length > 0;

  useEffect(() => {
    if (!hasData) return;
    const controller = new AbortController();
    const run = async () => {
      try {
        let report: InterviewerLoadReport | null;
        if (process.env.NODE_ENV === 'production') {
          const { runInterviewerLoadInWorker } = await import('../services/interviewerLoadWorkerClient');
          if (controller.signal.aborted) return;
          report = await runInterviewerLoadInWorker(stableInput, controller.signal);
        } else {
          report = computeInterviewerLoad(stableInput);
        }
        if (controller.signal.aborted) return;
        if (report) setResult({ input: stableInput, view, report, error: null });
        else setResult(prev => keepThroughFailure(prev, view, stableInput));
      } catch {
        if (!controller.signal.aborted) setResult(prev => keepThroughFailure(prev, view, stableInput));
      }
    };
    void run();
    return () => controller.abort();
  }, [stableInput, view, hasData, attempt]);

  const current = result?.input === stableInput ? result : null;
  // Newer rows from a sync are being measured: the last report stays up.
  const kept = !current && result?.report && sameView(result.view, view) ? result : null;
  return { report: (current ?? kept)?.report ?? null, error: current?.error ?? null, measuring: hasData && !current && !kept, retry };
}

/** A failed refresh leaves the report on screen as it was; with none to keep, the failure shows. */
function keepThroughFailure(prev: ReportState | null, view: readonly unknown[], input: InterviewerLoadInput): ReportState {
  return prev?.report && sameView(prev.view, view)
    ? prev
    : { input, view, report: null, error: 'Interviewer load could not be calculated. Your data is unchanged. Please try again.' };
}
