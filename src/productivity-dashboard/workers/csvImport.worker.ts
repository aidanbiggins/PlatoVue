// Weeks start on Monday everywhere in PlatoVue. The main bundle loads this
// setting at startup; a worker is its own bundle and must load it too, or
// every weekly number it computes starts on Sunday while the drawers that
// open those numbers start on Monday: the chart said 8 for one week and
// the drawer listed 1 from the week before it.
import '../../weekStart';
import { importCsvData } from '../services/csvParser';
import type { CsvImportInput } from '../services/csvImportWorkerClient';

const workerScope = globalThis as unknown as Worker;

workerScope.addEventListener('message', (event: MessageEvent<{ type: string; id: string; input: CsvImportInput }>) => {
  if (event.data?.type !== 'parse') return;
  const { id, input } = event.data;
  workerScope.postMessage({ type: 'started', id });
  try {
    const result = importCsvData(input.requisitionsCsv, input.candidatesCsv, input.eventsCsv, input.usersCsv, input.columnMapping);
    workerScope.postMessage({ type: 'complete', id, result });
  } catch (error) {
    workerScope.postMessage({ type: 'error', id, error: error instanceof Error ? error.message : 'CSV parsing failed' });
  }
});
