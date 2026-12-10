/**
 * The Open Req build client against the worker's own message handler, joined
 * by a fake Worker that clones every message the way postMessage does.
 */
import { openReqParityFixture, PARITY_CUTOFF } from './fixtures/openReqParityFixture';
import { buildOpenReqStatus } from '../openReqBuild';
import { buildLeaderView } from '../leaderViewService';
import { createOpenReqBuildHandler, type OpenReqBuildIn, type OpenReqBuildOut } from '../openReqBuildWorkerCore';
import { buildLeaderViewInWorker, buildOpenReqStatusInWorker, IDLE_RELEASE_MS, resetOpenReqBuildClient, ROW_SLICE } from '../openReqBuildClient';
import { createOpenReqBuildWorker } from '../../workers/openReqBuildWorkerLoader';

jest.mock('../../workers/openReqBuildWorkerLoader', () => ({ createOpenReqBuildWorker: jest.fn() }));

function clone<T>(value: T, seen = new Map<unknown, unknown>()): T {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value) as T;
  if (value instanceof Date) return new Date(value.getTime()) as unknown as T;
  if (value instanceof Map) { const copy = new Map(); seen.set(value, copy); for (const [k, v] of value) copy.set(clone(k, seen), clone(v, seen)); return copy as unknown as T; }
  if (value instanceof Set) { const copy = new Set(); seen.set(value, copy); for (const v of value) copy.add(clone(v, seen)); return copy as unknown as T; }
  const copy: Record<string, unknown> | unknown[] = Array.isArray(value) ? [] : {};
  seen.set(value, copy);
  for (const key of Object.keys(value)) (copy as Record<string, unknown>)[key] = clone((value as Record<string, unknown>)[key], seen);
  return copy as T;
}

class FakeWorker {
  sent: OpenReqBuildIn[] = [];
  terminated = false;
  private listeners = new Map<string, Set<(event: { data: unknown }) => void>>();
  private handle: (message: OpenReqBuildIn) => void;
  constructor(private intercept?: (message: OpenReqBuildIn, deliver: () => void) => void) {
    this.handle = createOpenReqBuildHandler((message: OpenReqBuildOut) => {
      const data = clone(message);
      setTimeout(() => this.listeners.get('message')?.forEach(listener => listener({ data })), 0);
    });
  }
  addEventListener(type: string, listener: (event: { data: unknown }) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: { data: unknown }) => void) { this.listeners.get(type)?.delete(listener); }
  postMessage(message: OpenReqBuildIn) {
    const data = clone(message);
    this.sent.push(data);
    const deliver = () => setTimeout(() => this.handle(data), 0);
    if (this.intercept) this.intercept(data, deliver); else deliver();
  }
  emit(type: string) { this.listeners.get(type)?.forEach(listener => listener({ data: null })); }
  terminate() { this.terminated = true; }
}

const { requisitions, candidates, events, users, config } = openReqParityFixture();
const rows = { requisitions, candidates, events, users };
const cutoff = PARITY_CUTOFF;

beforeEach(() => {
  resetOpenReqBuildClient();
  (createOpenReqBuildWorker as jest.Mock).mockReset();
});

it('builds Open Req Status in the worker exactly as the main thread does, over the page\'s own rows', async () => {
  const worker = new FakeWorker();
  (createOpenReqBuildWorker as jest.Mock).mockReturnValue(worker);
  const build = await buildOpenReqStatusInWorker(rows, config, cutoff);
  const direct = buildOpenReqStatus(rows, config, cutoff);
  expect(build).not.toBeNull();
  expect(build!.inventory).toStrictEqual(direct.inventory);
  expect(build!.pipelineEvidence.visibleStages).toStrictEqual(direct.pipelineEvidence.visibleStages);
  build!.inventory.forEach((row, at) => {
    expect(row.req).toBe(direct.inventory[at].req);
    expect(build!.pipelineEvidence(row)).toStrictEqual(direct.pipelineEvidence(direct.inventory[at]));
  });
  // Rows went in slices, events in more than one.
  const slices = worker.sent.filter(message => message.type === 'rows');
  expect(slices.filter(message => message.type === 'rows' && message.entity === 'events').length).toBe(Math.ceil(events.length / ROW_SLICE));
  expect(slices.every(message => message.type === 'rows' && message.rows.length <= ROW_SLICE)).toBe(true);
});

it('sends the rows once for any number of builds over them', async () => {
  const worker = new FakeWorker();
  (createOpenReqBuildWorker as jest.Mock).mockReturnValue(worker);
  await buildOpenReqStatusInWorker(rows, config, cutoff);
  const firstSlices = worker.sent.filter(message => message.type === 'rows').length;
  const pack = await buildLeaderViewInWorker(rows, { config, filters: {} as never, structure: null, rootId: null, depth: 'all', asOf: cutoff, masked: false });
  expect(worker.sent.filter(message => message.type === 'rows').length).toBe(firstSlices);
  const direct = buildLeaderView({ ...rows, config, filters: {} as never, structure: null, rootId: null, depth: 'all', asOf: cutoff });
  // generatedAt is the moment of each build.
  expect({ ...pack!, generatedAt: null }).toStrictEqual({ ...direct, generatedAt: null });
});

it('sends the rows again when the worker no longer holds them', async () => {
  let dropped = false;
  const worker: FakeWorker = new FakeWorker((message, deliver) => {
    // The first build request finds a worker that lost its rows.
    if (message.type === 'ors' && !dropped) { dropped = true; message.key = -1; }
    deliver();
  });
  (createOpenReqBuildWorker as jest.Mock).mockReturnValue(worker);
  const build = await buildOpenReqStatusInWorker(rows, config, cutoff);
  expect(build).not.toBeNull();
  expect(worker.sent.filter(message => message.type === 'ors').length).toBe(2);
  expect(worker.sent.filter(message => message.type === 'rows' && message.reset).length).toBe(2);
});

it('answers null so the page builds itself when the worker fails, is missing or the call is cancelled', async () => {
  (createOpenReqBuildWorker as jest.Mock).mockReturnValue(null);
  expect(await buildOpenReqStatusInWorker(rows, config, cutoff)).toBeNull();

  resetOpenReqBuildClient();
  const broken = new FakeWorker((message, deliver) => { if (message.type !== 'ors') deliver(); else setTimeout(() => broken.emit('error'), 0); });
  (createOpenReqBuildWorker as jest.Mock).mockReturnValue(broken);
  expect(await buildOpenReqStatusInWorker(rows, config, cutoff)).toBeNull();
  expect(broken.terminated).toBe(true);
  // A failed worker is not tried again this session.
  expect(await buildOpenReqStatusInWorker(rows, config, cutoff)).toBeNull();

  resetOpenReqBuildClient();
  (createOpenReqBuildWorker as jest.Mock).mockReturnValue(new FakeWorker());
  const controller = new AbortController();
  const cancelled = buildOpenReqStatusInWorker(rows, config, cutoff, controller.signal);
  controller.abort();
  expect(await cancelled).toBeNull();
});

it('lets the worker and its copy of the rows go once nothing has been asked for a while', async () => {
  const first = new FakeWorker();
  const second = new FakeWorker();
  (createOpenReqBuildWorker as jest.Mock).mockReturnValueOnce(first).mockReturnValueOnce(second);
  const timers = jest.spyOn(global, 'setTimeout');
  expect(await buildOpenReqStatusInWorker(rows, config, cutoff)).not.toBeNull();
  const release = timers.mock.calls.filter(([, delay]) => delay === IDLE_RELEASE_MS).pop();
  timers.mockRestore();
  expect(release).toBeDefined();
  expect(first.terminated).toBe(false);
  (release![0] as () => void)();
  expect(first.terminated).toBe(true);
  // The next visit starts a fresh worker and streams the rows to it again.
  expect(await buildOpenReqStatusInWorker(rows, config, cutoff)).not.toBeNull();
  expect(second.sent.filter(message => message.type === 'rows' && message.reset).length).toBe(1);
  expect(second.sent.filter(message => message.type === 'ors').length).toBe(1);
});
