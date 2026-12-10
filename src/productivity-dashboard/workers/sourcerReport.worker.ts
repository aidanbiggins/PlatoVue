// Weeks start on Monday everywhere in PlatoVue. The main bundle loads this
// setting at startup; a worker is its own bundle and must load it too, or
// every weekly number it computes starts on Sunday while the drawers that
// open those numbers start on Monday: the chart said 8 for one week and
// the drawer listed 1 from the week before it.
import '../../weekStart';
import { computeSourcerReport, type SourcerReportInput } from '../services/sourcerReportService';

const workerScope = globalThis as unknown as Worker;

workerScope.addEventListener('message', (event: MessageEvent<{ type: string; id: string; input: SourcerReportInput }>) => {
  if (event.data?.type !== 'measure') return;
  const { id, input } = event.data;
  workerScope.postMessage({ type: 'started', id });
  try {
    workerScope.postMessage({ type: 'complete', id, result: computeSourcerReport(input) });
  } catch {
    workerScope.postMessage({ type: 'error', id });
  }
});
