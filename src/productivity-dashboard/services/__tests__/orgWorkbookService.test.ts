import { readOrgWorkbook } from '../orgWorkbookService';
import { createOrgStructureWorker } from '../../workers/orgStructureWorkerLoader';

jest.mock('../../workers/orgStructureWorkerLoader', () => ({ createOrgStructureWorker: jest.fn() }));

const resultRows = { headers: ['Name'], rows: [{ Name: 'Example Leader' }] };
const file = () => ({ name: 'org.xlsx', size: 8, arrayBuffer: jest.fn().mockResolvedValue(new ArrayBuffer(8)) }) as unknown as File;
async function flushFileRead() {
  for (let turn = 0; turn < 10; turn++) await Promise.resolve();
}

const worker = () => ({ terminate: jest.fn(), postMessage: jest.fn(), onmessage: null, onmessageerror: null, onerror: null });

beforeEach(() => { jest.useFakeTimers(); jest.clearAllMocks(); });
afterEach(() => { jest.useRealTimers(); });

it('terminates the worker after delivering rows', async () => {
  const active = worker();
  (createOrgStructureWorker as jest.Mock).mockReturnValue(active);
  const pending = readOrgWorkbook(file(), new AbortController().signal);
  await flushFileRead();
  (active.onmessage as unknown as (event: unknown) => void)({ data: { result: resultRows } });
  await expect(pending).resolves.toEqual(resultRows);
  expect(active.terminate).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

it('cancels an in-flight parse without leaving a worker running', async () => {
  const active = worker();
  (createOrgStructureWorker as jest.Mock).mockReturnValue(active);
  const controller = new AbortController();
  const pending = readOrgWorkbook(file(), controller.signal);
  const rejection = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  await flushFileRead();
  controller.abort();
  await rejection;
  expect(active.terminate).toHaveBeenCalledTimes(1);
});

it('does not start a worker when cancelled while reading the file', async () => {
  const controller = new AbortController();
  const pending = readOrgWorkbook(file(), controller.signal);
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(createOrgStructureWorker).not.toHaveBeenCalled();
});

it('ends unresponsive imports with a useful retry message', async () => {
  const active = worker();
  (createOrgStructureWorker as jest.Mock).mockReturnValue(active);
  const pending = readOrgWorkbook(file(), new AbortController().signal);
  const rejection = expect(pending).rejects.toThrow(/too long/);
  await flushFileRead();
  jest.advanceTimersByTime(20000);
  await rejection;
  expect(active.terminate).toHaveBeenCalledTimes(1);
});

it('surfaces parser errors and terminates failed workers', async () => {
  const active = worker();
  (createOrgStructureWorker as jest.Mock).mockReturnValue(active);
  const pending = readOrgWorkbook(file(), new AbortController().signal);
  const rejection = expect(pending).rejects.toThrow('Invalid columns');
  await flushFileRead();
  (active.onmessage as unknown as (event: unknown) => void)({ data: { error: 'Invalid columns' } });
  await rejection;
  expect(active.terminate).toHaveBeenCalledTimes(1);
});

it('rejects unsupported file types before reading or starting a worker', async () => {
  await expect(readOrgWorkbook({ ...file(), name: 'portrait.png' }, new AbortController().signal)).rejects.toThrow(/CSV or Excel/);
  expect(createOrgStructureWorker).not.toHaveBeenCalled();
});
