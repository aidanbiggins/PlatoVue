import type { OrgWorkbookRows } from './orgWorkbookParser';
import { createOrgStructureWorker } from '../workers/orgStructureWorkerLoader';

export async function readOrgWorkbook(file: File, signal: AbortSignal): Promise<OrgWorkbookRows> {
  if (!/\.(csv|xlsx|xls)$/i.test(file.name) || !file.size || file.size > 5 * 1024 * 1024) throw new Error('Choose a nonempty CSV or Excel file up to 5 MB. Images are not needed.');
  if (signal.aborted) throw new DOMException('Import cancelled.', 'AbortError');
  const buffer = await file.arrayBuffer();
  if (signal.aborted) throw new DOMException('Import cancelled.', 'AbortError');
  const worker = createOrgStructureWorker();
  if (!worker) {
    const { parseOrgWorkbook } = await import('./orgWorkbookParser');
    if (signal.aborted) throw new DOMException('Import cancelled.', 'AbortError');
    return parseOrgWorkbook(buffer);
  }
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      worker.terminate();
    };
    const fail = (error: Error) => { cleanup(); reject(error); };
    const abort = () => fail(new DOMException('Import cancelled.', 'AbortError'));
    const timeout = setTimeout(() => fail(new Error('Reading this export took too long. Try a smaller file or save the organization sheet as CSV.')), 20000);
    signal.addEventListener('abort', abort, { once: true });
    worker.onerror = () => fail(new Error('The import worker could not read this file. Try again or use a CSV export.'));
    worker.onmessageerror = () => fail(new Error('The import result could not be read. Try a CSV export.'));
    worker.onmessage = (event: MessageEvent<{ result?: OrgWorkbookRows; error?: string }>) => {
      if (event.data.error || !event.data.result) { fail(new Error(event.data.error || 'Could not read this export.')); return; }
      cleanup(); resolve(event.data.result);
    };
    try { worker.postMessage(buffer, [buffer]); } catch { fail(new Error('Could not start the import. Try again.')); }
  });
}
