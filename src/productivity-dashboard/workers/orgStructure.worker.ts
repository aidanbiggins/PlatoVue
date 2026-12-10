// Weeks start on Monday everywhere in PlatoVue. The main bundle loads this
// setting at startup; a worker is its own bundle and must load it too, or
// every weekly number it computes starts on Sunday while the drawers that
// open those numbers start on Monday: the chart said 8 for one week and
// the drawer listed 1 from the week before it.
import '../../weekStart';
import { parseOrgWorkbook } from '../services/orgWorkbookParser';

const workerScope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<ArrayBuffer>) => void) | null;
  postMessage: (message: unknown) => void;
};

workerScope.onmessage = event => {
  try {
    workerScope.postMessage({ result: parseOrgWorkbook(event.data) });
  } catch (error) {
    workerScope.postMessage({ error: error instanceof Error ? error.message : 'Could not read this export.' });
  }
};
