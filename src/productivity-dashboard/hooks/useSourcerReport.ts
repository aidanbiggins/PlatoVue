import { useCallback, useEffect, useMemo, useState } from 'react';
import { sameView, useViewFilters } from './keptReport';
import { computeSourcerReport, slimSourcerInput, type SourcerReportInput, type SourcerReport } from '../services/sourcerReportService';

interface ReportState {
  input: SourcerReportInput;
  /** What it was measured for: it stays on screen through a refresh while this still matches (keptReport.ts). */
  view: readonly unknown[];
  report: SourcerReport | null;
  error: string | null;
}

/**
 * The report's input as a screen holds it: `bookedKits` is the dashboard's
 * set (bookedKitsOf over the whole loaded store), turned here into the
 * sorted list that crosses into the worker.
 */
export type SourcerReportHookInput = Omit<SourcerReportInput, 'bookedKits'> & { bookedKits?: ReadonlySet<string> };

export function useSourcerReport(input: SourcerReportHookInput, datasetEpoch: number) {
  const { requisitions, candidates, events, users, filters, stageMapping, now, greenhouseAppHost, countScorecardOnlyInterviews, timezone, interviewSteps, bookedKits: kitSet } = input;
  const bookedKits = useMemo(() => (kitSet ? [...kitSet].sort() : undefined), [kitSet]);
  // Only what the report reads crosses into the worker: sourced and
  // period-added candidates with their stage entries, and the applications
  // interviewed in the period with their interview records, not the whole store.
  const stableInput = useMemo(
    () => slimSourcerInput({ requisitions, candidates, events, users, filters, stageMapping, now, greenhouseAppHost, countScorecardOnlyInterviews, timezone, interviewSteps, bookedKits }),
    [requisitions, candidates, events, users, filters, stageMapping, now, greenhouseAppHost, countScorecardOnlyInterviews, timezone, interviewSteps, bookedKits]
  );
  const viewFilters = useViewFilters(filters);
  const view = useMemo(
    () => [viewFilters, stageMapping, now, greenhouseAppHost, countScorecardOnlyInterviews, timezone, interviewSteps, datasetEpoch],
    [viewFilters, stageMapping, now, greenhouseAppHost, countScorecardOnlyInterviews, timezone, interviewSteps, datasetEpoch]
  );
  const [result, setResult] = useState<ReportState | null>(null);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => { setResult(null); setAttempt(value => value + 1); }, []);
  const hasData = requisitions.length > 0;

  useEffect(() => {
    if (!hasData) return;
    const controller = new AbortController();
    const run = async () => {
      try {
        let report: SourcerReport | null;
        if (process.env.NODE_ENV === 'production') {
          const { runSourcerReportInWorker } = await import('../services/sourcerReportWorkerClient');
          if (controller.signal.aborted) return;
          report = await runSourcerReportInWorker(stableInput, controller.signal);
        } else {
          report = computeSourcerReport(stableInput);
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
function keepThroughFailure(prev: ReportState | null, view: readonly unknown[], input: SourcerReportInput): ReportState {
  return prev?.report && sameView(prev.view, view)
    ? prev
    : { input, view, report: null, error: 'The sourcer report could not be calculated. Your data is unchanged. Please try again.' };
}
