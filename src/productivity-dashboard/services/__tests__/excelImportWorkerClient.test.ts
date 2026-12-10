import { runExcelImportInWorker } from '../excelImportWorkerClient';
import { createExcelImportWorker } from '../../workers/excelImportWorkerLoader';

jest.mock('../../workers/excelImportWorkerLoader', () => ({ createExcelImportWorker: jest.fn() }));

const file = new File([], 'report.xlsx');
function transport() {
  const listeners = new Map<string, Set<(event: any) => void>>();
  const worker = {
    addEventListener: (type: string, listener: (event: any) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener: (type: string, listener: (event: any) => void) => listeners.get(type)?.delete(listener),
    postMessage: jest.fn(),
    terminate: jest.fn(),
  };
  (createExcelImportWorker as jest.Mock).mockReturnValue(worker);
  const emit = (type: string, data?: unknown) => listeners.get(type)?.forEach(listener => listener({ data }));
  const reply = (data: Record<string, unknown>) => emit('message', { id: worker.postMessage.mock.calls[0][0].id, ...data });
  const expectClean = () => {
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(Array.from(listeners.values()).every(group => group.size === 0)).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  };
  return { worker, emit, reply, expectClean };
}

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });


it('allows a local fallback only when workers cannot be created', async () => {
  (createExcelImportWorker as jest.Mock).mockReturnValue(null);
  expect(await runExcelImportInWorker(file, 'all')).toBeNull();
});

it('does not start cancelled work', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(runExcelImportInWorker(file, 'all', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
  expect(createExcelImportWorker).not.toHaveBeenCalled();
});

it.each(['all', 'first'] as const)('returns complete %s results and cleans up', async mode => {
  const channel = transport();
  const pending = runExcelImportInWorker(file, mode);
  const result = mode === 'all' ? { candidates: 'candidate_id\nC1', unclassified: [] } : 'req_id\nR1';
  channel.reply({ type: 'started' });
  channel.reply({ type: 'complete', result });
  expect(await pending).toBe(result);
  channel.expectClean();
});

it('terminates processing on cancellation rather than repeating it on the UI thread', async () => {
  const channel = transport();
  const controller = new AbortController();
  const pending = runExcelImportInWorker(file, 'all', controller.signal);
  channel.reply({ type: 'started' });
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  channel.expectClean();
});

it.each(['error', 'messageerror'])('rejects a transport %s without a blocking retry', async type => {
  const channel = transport();
  const pending = runExcelImportInWorker(file, 'all');
  channel.emit(type);
  await expect(pending).rejects.toThrow('Excel processing stopped');
  channel.expectClean();
});

it('bounds missing acknowledgements', async () => {
  const channel = transport();
  const pending = runExcelImportInWorker(file, 'all');
  jest.advanceTimersByTime(5_000);
  await expect(pending).rejects.toThrow('took too long');
  channel.expectClean();
});

it('does not extend the processing budget after duplicate acknowledgements', async () => {
  const channel = transport();
  const pending = runExcelImportInWorker(file, 'all');
  channel.reply({ type: 'started' });
  jest.advanceTimersByTime(60_000);
  channel.reply({ type: 'started' });
  jest.advanceTimersByTime(60_000);
  await expect(pending).rejects.toThrow('took too long');
  channel.expectClean();
});

it('preserves actionable workbook errors', async () => {
  const channel = transport();
  const pending = runExcelImportInWorker(file, 'all');
  channel.reply({ type: 'error', error: 'Duplicate candidate worksheets' });
  await expect(pending).rejects.toThrow('Duplicate candidate worksheets');
  channel.expectClean();
});

it('rejects malformed replies and ignores another request', async () => {
  const channel = transport();
  const pending = runExcelImportInWorker(file, 'all');
  channel.reply({ id: 'other', type: 'complete', result: { unclassified: [] } });
  expect(channel.worker.terminate).not.toHaveBeenCalled();
  channel.reply({ type: 'complete', result: { candidates: 12, unclassified: [] } });
  await expect(pending).rejects.toThrow('Excel processing stopped');
  channel.expectClean();
});

it('cleans up a structured-clone failure', async () => {
  const channel = transport();
  channel.worker.postMessage.mockImplementation(() => { throw new Error('DataCloneError'); });
  await expect(runExcelImportInWorker(file, 'all')).rejects.toThrow('Excel processing stopped');
  channel.expectClean();
});
