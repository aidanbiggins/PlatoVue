import { persistDashboardData } from '../dbService';
import type { User } from '../../types';

const mockSend = jest.fn();

jest.mock('../../../lib/supabase', () => ({
  getSupabaseClient: () => ({
    from: (table: string) => ({
      upsert: (rows: unknown[]) => {
        let signal: AbortSignal | undefined;
        const request = {
          abortSignal: (value: AbortSignal) => { signal = value; return request; },
          then: (resolve: (value: unknown) => void, reject: (error: unknown) => void) => mockSend(table, rows, signal).then(resolve, reject),
        };
        return request;
      },
    }),
  }),
}));

jest.mock('../dataCache', () => ({ invalidateCache: () => Promise.resolve() }));

const users = (count: number) => Array.from({ length: count }, (_, index) => ({ user_id: `USER-${index}`, name: 'Synthetic user', role: 'Recruiter' })) as User[];
const flush = async () => { for (let index = 0; index < 30; index += 1) await Promise.resolve(); };

beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
  mockSend.mockReset().mockResolvedValue({ error: null });
});

afterEach(() => { jest.useRealTimers(); });

describe('database import transport lifecycle', () => {
  it('removes the timeout after a successful chunk', async () => {
    await persistDashboardData([], [], [], users(1), 'org-1');
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('aborts a timed-out HTTP request before returning control for a retry', async () => {
    let requestSignal: AbortSignal | undefined;
    mockSend.mockImplementation((_table, _rows, signal) => {
      requestSignal = signal;
      return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('Aborted'))));
    });
    const outcome = persistDashboardData([], [], [], users(1), 'org-1').catch(error => error);
    await flush();
    jest.advanceTimersByTime(30_000);
    expect((await outcome).message).toMatch(/timed out/i);
    expect(requestSignal?.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('does not announce a failed batch while another write in that batch is still running', async () => {
    let finishSibling: ((value: { error: null }) => void) | undefined;
    mockSend.mockImplementationOnce(() => Promise.resolve({ error: { message: 'Write refused', code: '42501' } }));
    mockSend.mockImplementationOnce(() => new Promise(resolve => { finishSibling = resolve; }));
    let settled = false;
    const outcome = persistDashboardData([], [], [], users(2001), 'org-1').catch(error => { settled = true; return error; });
    await flush();
    expect(mockSend).toHaveBeenCalledTimes(2);
    expect(settled).toBe(false);
    finishSibling?.({ error: null });
    expect((await outcome).message).toMatch(/Write refused/);
    expect(jest.getTimerCount()).toBe(0);
  });
});
