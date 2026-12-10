/**
 * A PostgREST error can quote the failing row in `details`. A row is data,
 * so neither the console nor the thrown error may carry it.
 */
import { persistDashboardData } from '../dbService';
import type { Candidate, Requisition } from '../../types';

const mockSend = jest.fn();
jest.mock('../../../lib/supabase', () => ({
  getSupabaseClient: () => ({
    from: () => ({
      upsert: () => {
        const request = { abortSignal: () => request, then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => mockSend().then(resolve, reject) };
        return request;
      },
    }),
  }),
}));
jest.mock('../dataCache', () => ({ invalidateCache: () => Promise.resolve() }));

const CANARY = 'Failing row contains (gh-app-1, Zelda Fixture-Private, ...)';

it('keeps PostgREST details and hints out of the console and the thrown error', async () => {
  const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  mockSend.mockResolvedValue({ error: { code: '23514', message: 'new row violates check constraint', details: CANARY, hint: `Use ${CANARY}` } });
  const req = { req_id: 'r1', req_title: 'Engineer', status: 'Open', opened_at: null } as unknown as Requisition;
  const candidate = { candidate_id: 'gh-app-1', req_id: 'r1', source: 'x', current_stage: 'APPLIED', applied_at: null } as unknown as Candidate;
  const thrown = await persistDashboardData([req], [candidate], [], [], 'org-1').catch((e) => e);
  expect(thrown).toBeInstanceOf(Error);
  expect(thrown.code).toBe('23514');
  expect(JSON.stringify({ ...thrown, message: thrown.message })).not.toContain('Zelda');
  expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('Zelda');
  errorSpy.mockRestore();
});
