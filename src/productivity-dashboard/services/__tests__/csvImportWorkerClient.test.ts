import { runCsvImportInWorker } from '../csvImportWorkerClient';
import { createCsvImportWorker } from '../../workers/csvImportWorkerLoader';
import type { CsvImportResult } from '../csvParser';

jest.mock('../../workers/csvImportWorkerLoader', () => ({ createCsvImportWorker: jest.fn() }));

const input = { requisitionsCsv: 'reqs', candidatesCsv: 'candidates', eventsCsv: 'events', usersCsv: 'users' };
const result = (): CsvImportResult => {
  const entity = () => ({ data: [], errors: [], warnings: [], rowCount: 0, successCount: 0 });
  return { requisitions: entity(), candidates: entity(), events: entity(), users: entity(), isValid: true, criticalErrors: [] };
};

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
  (createCsvImportWorker as jest.Mock).mockReturnValue(worker);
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

describe('cancellable CSV parsing transport', () => {
  it('returns null for unsupported workers so the caller can use the same local parser', async () => {
    (createCsvImportWorker as jest.Mock).mockReturnValue(null);
    expect(await runCsvImportInWorker(input)).toBeNull();
  });

  it('does not start a worker for an already cancelled import', async () => {
    const controller = new AbortController();
    controller.abort();
    expect(await runCsvImportInWorker(input, controller.signal)).toBeNull();
    expect(createCsvImportWorker).not.toHaveBeenCalled();
  });

  it('returns the complete parser result without rewriting dates or validation details', async () => {
    const channel = transport();
    const pending = runCsvImportInWorker(input);
    const parsed = result();
    parsed.candidates.data = [{ candidate_id: 'C1', applied_at: new Date('2026-01-01T00:00:00Z') }] as any;
    channel.reply({ type: 'started' });
    channel.reply({ type: 'complete', result: parsed });
    expect(await pending).toBe(parsed);
    channel.expectClean();
  });

  it('terminates CPU work immediately when the import is cancelled', async () => {
    const channel = transport();
    const controller = new AbortController();
    const pending = runCsvImportInWorker(input, controller.signal);
    channel.reply({ type: 'started' });
    controller.abort();
    expect(await pending).toBeNull();
    channel.reply({ type: 'complete', result: result() });
    channel.expectClean();
  });

  it.each(['error', 'messageerror'])('disposes the worker after a %s event', async type => {
    const channel = transport();
    const pending = runCsvImportInWorker(input);
    channel.emit(type);
    expect(await pending).toBeNull();
    channel.expectClean();
  });

  it('does not wait forever for acknowledgement', async () => {
    const channel = transport();
    const pending = runCsvImportInWorker(input);
    jest.advanceTimersByTime(5_000);
    expect(await pending).toBeNull();
    channel.expectClean();
  });

  it('does not let repeated acknowledgements extend the completion deadline', async () => {
    const channel = transport();
    const pending = runCsvImportInWorker(input);
    channel.reply({ type: 'started' });
    jest.advanceTimersByTime(60_000);
    channel.reply({ type: 'started' });
    jest.advanceTimersByTime(60_000);
    expect(await pending).toBeNull();
    channel.expectClean();
  });

  it('rejects a malformed result and ignores a reply with the wrong request identity', async () => {
    const channel = transport();
    const pending = runCsvImportInWorker(input);
    channel.reply({ id: 'someone-else', type: 'complete', result: result() });
    expect(channel.worker.terminate).not.toHaveBeenCalled();
    channel.reply({ type: 'complete', result: { isValid: true } });
    expect(await pending).toBeNull();
    channel.expectClean();
  });

  it('cleans up when a payload cannot be cloned', async () => {
    const channel = transport();
    channel.worker.postMessage.mockImplementation(() => { throw new Error('DataCloneError'); });
    expect(await runCsvImportInWorker(input)).toBeNull();
    channel.expectClean();
  });
});
