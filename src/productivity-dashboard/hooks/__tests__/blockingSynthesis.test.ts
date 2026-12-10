/**
 * blockingSynthesis — tests for the blocking iCIMS event persistence contract.
 *
 * Tests persistToSupabase directly (extracted to icimsEventPersist.ts, no import.meta).
 *
 * Verifies:
 *  1. persistToSupabase does not resolve until all chunks (events + candidates) complete
 *  2. abortIcimsPersist stops further chunk writes
 *  3. onProgress receives persist phase ticks for both event and candidate chunks
 *  4. Partial persistence failure surfaces in PersistResult
 *  5. Progress total includes candidate chunks
 */

import { persistToSupabase } from '../icimsEventPersist';
import { abortIcimsPersist, resetIcimsPersistAbort } from '../icimsAbort';
import type { Event } from '../../types';
import type { SynthesisProgressCallback } from '../icimsAbort';

// ---- Mock supabase ----

const mockUpsert = jest.fn();

jest.mock('../../../lib/supabase', () => ({
  supabase: {
    from: (table: string) => ({
      upsert: (...args: any[]) => mockUpsert(table, ...args),
    }),
  },
}));

// ---- Helpers ----

function makeFakeEvent(id: string): Event {
  return {
    event_id: id,
    candidate_id: 'c1',
    req_id: 'r1',
    event_type: 'STAGE_CHANGE',
    from_stage: 'Applied',
    to_stage: 'Screen',
    actor_user_id: null,
    event_at: new Date('2025-01-15'),
    metadata_json: null,
  } as Event;
}

function makeStageUpdate(id: string) {
  return {
    candidate_id: id,
    current_stage: 'Screen',
    current_stage_entered_at: '2025-02-01T00:00:00.000Z',
  };
}

describe('persistToSupabase (blocking contract)', () => {
  beforeEach(() => {
    resetIcimsPersistAbort();
    mockUpsert.mockReset();
    mockUpsert.mockImplementation(() => Promise.resolve({ error: null }));
  });

  // ---- Test 1: Blocks until all chunks complete ----

  it('does not resolve until all upserts (events + candidates) complete', async () => {
    // Use a delayed mock that resolves after a short delay (simulates DB latency)
    // but resolves fast enough to not hit the 30s upsert timeout.
    const upsertOrder: string[] = [];
    let candidateResolve: ((v: any) => void) | null = null;

    mockUpsert.mockImplementation((table: string) => {
      upsertOrder.push(table);
      if (table === 'candidates') {
        // Hold the candidate upsert — we'll release it manually
        return new Promise(resolve => { candidateResolve = resolve; });
      }
      return Promise.resolve({ error: null });
    });

    const events = [makeFakeEvent('e1')];
    const stageUpdates = [makeStageUpdate('c1')];

    let resolved = false;
    const promise = persistToSupabase(events, stageUpdates, 'org-1').then(() => {
      resolved = true;
    });

    // Give async code time to reach the candidate upsert
    await new Promise(r => setTimeout(r, 50));

    // Events done, but candidate upsert still pending — persist not resolved
    expect(resolved).toBe(false);
    expect(candidateResolve).not.toBeNull();

    // Release the candidate upsert
    candidateResolve!({ error: null });
    await promise;

    expect(resolved).toBe(true);
    expect(upsertOrder).toContain('events');
    expect(upsertOrder).toContain('candidates');
  });

  // ---- Test 2: Abort stops further writes ----

  it('stops remaining chunks when abortIcimsPersist is called', async () => {
    // Generate enough events for 3 chunks (chunkSize=2000)
    const manyEvents = Array.from({ length: 5000 }, (_, i) => makeFakeEvent(`e${i}`));
    const stageUpdates = [makeStageUpdate('c1')];

    let upsertCallCount = 0;
    mockUpsert.mockImplementation(() => {
      upsertCallCount++;
      // Abort after first batch of event chunks
      if (upsertCallCount >= 3) {
        abortIcimsPersist();
      }
      return Promise.resolve({ error: null });
    });

    const result = await persistToSupabase(manyEvents, stageUpdates, 'org-1');

    // With 5000 events / 2000 chunk = 3 chunks in 1 batch (concurrency=3).
    // Abort fires during the first batch; candidate chunks should be skipped.
    expect(result.aborted).toBe(true);
    // No candidate upserts should have run
    const candidateCalls = mockUpsert.mock.calls.filter(
      ([table]: [string]) => table === 'candidates'
    );
    expect(candidateCalls.length).toBe(0);
  });

  // ---- Test 3: Progress includes both event and candidate chunks ----

  it('reports progress for both event and candidate chunks', async () => {
    const events = [makeFakeEvent('e1')];
    const stageUpdates = [makeStageUpdate('c1')];
    const mockOnProgress: SynthesisProgressCallback = jest.fn();

    await persistToSupabase(events, stageUpdates, 'org-1', mockOnProgress);

    const calls = (mockOnProgress as jest.Mock).mock.calls;
    expect(calls.length).toBeGreaterThanOrEqual(2); // at least 1 event + 1 candidate

    // Total should be 2 (1 event chunk + 1 candidate chunk)
    const totals = calls.map(([, , total]: [string, number, number]) => total);
    expect(totals[0]).toBe(2);

    // Final call should have current === total
    const lastCall = calls[calls.length - 1];
    expect(lastCall[1]).toBe(lastCall[2]);
  });

  // ---- Test 4: Partial failure surfaces in result ----

  it('returns failedEventChunks when an event chunk fails', async () => {
    let callCount = 0;
    mockUpsert.mockImplementation((table: string) => {
      callCount++;
      // Fail the first event upsert
      if (table === 'events' && callCount === 1) {
        return Promise.resolve({ error: { message: 'DB error' } });
      }
      return Promise.resolve({ error: null });
    });

    const events = [makeFakeEvent('e1')];
    const result = await persistToSupabase(events, [], 'org-1');

    expect(result.failedEventChunks).toBe(1);
    expect(result.totalEventChunks).toBe(1);
  });

  it('returns failedCandidateChunks when a candidate chunk fails', async () => {
    mockUpsert.mockImplementation((table: string) => {
      if (table === 'candidates') {
        return Promise.resolve({ error: { message: 'Candidate DB error' } });
      }
      return Promise.resolve({ error: null });
    });

    const events = [makeFakeEvent('e1')];
    const stageUpdates = [makeStageUpdate('c1')];
    const result = await persistToSupabase(events, stageUpdates, 'org-1');

    expect(result.failedCandidateChunks).toBe(1);
    expect(result.totalCandidateChunks).toBe(1);
    // Event chunks should succeed
    expect(result.failedEventChunks).toBe(0);
  });

  // ---- Test 5: Zero events = zero chunks ----

  it('skips persistence and returns empty result when no events', async () => {
    const result = await persistToSupabase([], [], 'org-1');

    expect(result.totalEventChunks).toBe(0);
    expect(result.totalCandidateChunks).toBe(0);
    // supabase.from().upsert was never called (0 chunks to persist)
    // The dynamic import still happens, but no upserts
  });

  // ---- Test 6: Candidate-only progress reaches 100% ----

  it('progress current equals total after all chunks finish', async () => {
    const events = Array.from({ length: 3000 }, (_, i) => makeFakeEvent(`e${i}`));
    const stageUpdates = Array.from({ length: 100 }, (_, i) => makeStageUpdate(`c${i}`));
    const mockOnProgress: SynthesisProgressCallback = jest.fn();

    await persistToSupabase(events, stageUpdates, 'org-1', mockOnProgress);

    const calls = (mockOnProgress as jest.Mock).mock.calls;
    const lastCall = calls[calls.length - 1];

    // Last progress tick: current === total
    expect(lastCall[1]).toBe(lastCall[2]);
    // Total = 2 event chunks (3000/2000) + 1 candidate chunk = 3
    expect(lastCall[2]).toBe(3);
  });
});
