import { openDashboardDB, setCachedData, getCachedData } from '../dataCache';

const originalIndexedDB = global.indexedDB;
const openRequests: any[] = [];
const transactions: any[] = [];
let database: any;
let automaticOpen = true;

beforeEach(() => {
  jest.useFakeTimers();
  openRequests.length = 0;
  transactions.length = 0;
  automaticOpen = true;
  database = {
    version: 3,
    objectStoreNames: { contains: () => true },
    close: jest.fn(),
    transaction: jest.fn(() => {
      const transaction: any = { error: null, oncomplete: null, onabort: null, onerror: null, abort: jest.fn() };
      const request: any = { result: undefined, error: null, onsuccess: null, onerror: null };
      transaction.objectStore = () => ({
        put: () => { Promise.resolve().then(() => request.onsuccess?.()); return request; },
        get: () => { Promise.resolve().then(() => request.onsuccess?.()); return request; },
      });
      transactions.push(transaction);
      return transaction;
    }),
  };
  Object.defineProperty(global, 'indexedDB', { configurable: true, value: {
    open: jest.fn(() => {
      const request: any = { result: database, error: null, onsuccess: null, onerror: null, onblocked: null };
      openRequests.push(request);
      if (automaticOpen) Promise.resolve().then(() => request.onsuccess?.());
      return request;
    }),
  } });
});

afterEach(() => {
  Object.defineProperty(global, 'indexedDB', { configurable: true, value: originalIndexedDB });
  jest.useRealTimers();
});

const flush = async () => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); };
const rows = { requisitions: [], candidates: [], events: [], users: [] };

describe('IndexedDB connection and commit lifecycle', () => {
  it('waits for transaction commit and releases the connection afterward', async () => {
    let finished = false;
    const pending = setCachedData('org1', rows, { syncMark: 'MARK', fullSyncAt: 1 }).then(() => { finished = true; });
    await flush();
    expect(finished).toBe(false);
    transactions[0].oncomplete?.();
    await pending;
    expect(database.close).toHaveBeenCalledTimes(1);
  });

  it('closes a read connection after the transaction completes', async () => {
    const pending = getCachedData('org1');
    await flush();
    transactions[0].oncomplete?.();
    expect(await pending).toBeNull();
    expect(database.close).toHaveBeenCalledTimes(1);
  });

  it('aborts a stalled read and falls back rather than leaving the loader pending', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const pending = getCachedData('org1');
      await flush();
      jest.advanceTimersByTime(10000);
      expect(await pending).toBeNull();
      expect(transactions[0].abort).toHaveBeenCalledTimes(1);
      expect(database.close).toHaveBeenCalledTimes(1);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      warn.mockRestore();
    }
  });

  it('does not keep an old tab connection blocking a newer cache schema', async () => {
    await openDashboardDB();
    database.onversionchange?.();
    expect(database.close).toHaveBeenCalledTimes(1);
  });

  it('recovers from a self-healed database version newer than this build requests', async () => {
    automaticOpen = false;
    const pending = openDashboardDB().catch(error => error);
    openRequests[0].error = new DOMException('Newer version already exists', 'VersionError');
    openRequests[0].onerror?.();
    expect(indexedDB.open).toHaveBeenCalledTimes(2);
    expect((indexedDB.open as jest.Mock).mock.calls[1]).toEqual(['platovue-cache']);
    openRequests[1].onsuccess?.();
    expect(await pending).toBe(database);
  });

  it('bounds a blocked cache open so loading can fall back to the server', async () => {
    automaticOpen = false;
    let settled = false;
    const pending = openDashboardDB().then(() => { settled = true; }, () => { settled = true; });
    openRequests[0].onblocked?.();
    jest.advanceTimersByTime(5000);
    await flush();
    expect(settled).toBe(true);
    await pending;
    openRequests[0].onsuccess?.();
    expect(database.close).toHaveBeenCalledTimes(1);
  });
});
