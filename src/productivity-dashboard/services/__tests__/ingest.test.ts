/**
 * ingest — the sequence that turns raw rows into the state the dashboard
 * dispatches, moved off the main thread.
 *
 * The contract that matters: the Worker and the main-thread fallback run the
 * same function, and what comes back over the Worker boundary is the same
 * data — Dates included — as running it here.
 */

jest.mock('../../workers/ingestWorkerLoader', () => ({
  getIngestWorker: jest.fn().mockReturnValue(null),
  terminateIngestWorker: jest.fn(),
}));

/* eslint-disable import/first */
import {
  ingestSync,
  ingestRows,
  epochifyIngestResult,
  rehydrateIngestResult,
  type IngestResult,
} from '../ingestService';
import { transformRawData } from '../rowTransform';
import { computeCoverageMetrics } from '../coverageMetricsService';
import { generateRepairSuggestions } from '../repairSuggestionsService';
import { runEnrichmentPipeline } from '../enrichment';
import { getIngestWorker } from '../../workers/ingestWorkerLoader';

const NOW = new Date('2026-09-09T12:00:00.000Z');

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  (getIngestWorker as jest.Mock).mockReturnValue(null);
});

afterEach(() => {
  jest.useRealTimers();
});

// ---- Fixture: raw rows exactly as Supabase returns them (ISO strings) ----
function rawRows() {
  return {
    requisitions: [
      {
        req_id: 'R1', organization_id: 'org1', title: 'Backend Engineer', status: 'Open',
        recruiter_id: 'U1', hiring_manager_id: 'U2', level: 'IC4', function: 'Engineering',
        opened_at: '2026-06-01T00:00:00Z', closed_at: null, target_start_date: null,
        comp_band_min: '150000', comp_band_mid: '175000', comp_band_max: '200000',
      },
      {
        req_id: 'R2', organization_id: 'org1', title: 'Recruiter', status: 'Open',
        recruiter_id: 'U1', hiring_manager_id: 'U2', level: 'IC3', function: 'G&A',
        opened_at: '2026-07-15T00:00:00Z', closed_at: null, target_start_date: null,
      },
    ],
    candidates: [
      {
        candidate_id: 'C1', req_id: 'R1', organization_id: 'org1', name: 'Candidate One',
        current_stage: 'ONSITE', disposition: null, source: 'Referral',
        applied_at: '2026-06-10T00:00:00Z', first_contacted_at: '2026-06-11T00:00:00Z',
        current_stage_entered_at: '2026-07-01T00:00:00Z',
        hired_at: null, offer_extended_at: null, offer_accepted_at: null,
        offer_rejected_at: null, rejected_at: null, withdrawn_at: null,
        offer_base_salary: null, credited_to_id: 'U1',
      },
      {
        candidate_id: 'C2', req_id: 'R1', organization_id: 'org1', name: 'Candidate Two',
        current_stage: 'HIRED', disposition: 'Hired', source: 'Inbound',
        applied_at: '2026-06-02T00:00:00Z', first_contacted_at: null,
        current_stage_entered_at: '2026-08-20T00:00:00Z',
        hired_at: '2026-08-20T00:00:00Z', offer_extended_at: '2026-08-01T00:00:00Z',
        offer_accepted_at: '2026-08-05T00:00:00Z', offer_rejected_at: null,
        rejected_at: null, withdrawn_at: null, offer_base_salary: '180000',
        credited_to_id: 'U1',
      },
      {
        // Missing applied_at stays missing — nulls propagate, they are not filled in.
        candidate_id: 'C3', req_id: 'R2', organization_id: 'org1', name: 'Candidate Three',
        current_stage: 'APPLIED', disposition: null, source: null,
        applied_at: null, first_contacted_at: null, current_stage_entered_at: null,
        hired_at: null, offer_extended_at: null, offer_accepted_at: null,
        offer_rejected_at: null, rejected_at: null, withdrawn_at: null,
      },
    ],
    events: [
      { event_id: 'E1', req_id: 'R1', candidate_id: 'C1', event_type: 'STAGE_CHANGE', from_stage: 'APPLIED', to_stage: 'SCREEN', event_at: '2026-06-15T00:00:00Z', actor_id: 'U1', metadata: null },
      { event_id: 'E2', req_id: 'R1', candidate_id: 'C2', event_type: 'HIRED', from_stage: 'OFFER', to_stage: 'HIRED', event_at: '2026-08-20T00:00:00Z', actor_id: 'U1', metadata: { note: 'closed' } },
    ],
    users: [
      { user_id: 'U1', organization_id: 'org1', name: 'Rec One', role: 'Recruiter', last_activity_at: '2026-09-01T00:00:00Z', ats_created_at: '2025-01-01T00:00:00Z' },
      { user_id: 'U2', organization_id: 'org1', name: 'HM One', role: 'Hiring Manager', last_activity_at: null, ats_created_at: null },
    ],
  };
}

/** What useDataLifecycle used to run inline, step for step. */
function referenceSequence(raw: ReturnType<typeof rawRows>) {
  const data = transformRawData(raw.requisitions, raw.candidates, raw.events, raw.users);
  const coverageMetrics = computeCoverageMetrics(
    data.requisitions, data.candidates, data.events, data.users, 1
  );
  const repairSuggestions = generateRepairSuggestions(
    { unmappedColumns: [], unmappedStages: [], snapshotDate: new Date(), snapshotDateSource: 'import_date' },
    coverageMetrics
  );
  const enriched = runEnrichmentPipeline({
    requisitions: data.requisitions,
    candidates: data.candidates,
    events: data.events,
    users: data.users,
  });
  return {
    requisitions: enriched.requisitions,
    candidates: enriched.candidates,
    events: data.events,
    users: enriched.users,
    dataBoundary: enriched.dataBoundary,
    confidenceSummary: enriched.confidenceSummary,
    coverageMetrics,
    repairSuggestions,
  };
}

describe('ingestSync', () => {
  it('rejects invalid input through the asynchronous API rather than throwing before returning', async () => {
    const pending = ingestRows({ raw: null as any, orgId: 'org1', isDemo: false });
    await expect(pending).rejects.toThrow();
  });

  it('recovers from a malformed asynchronous worker result without stranding the request', async () => {
    const listeners = new Map<string, Set<(event: any) => void>>();
    let requestId = '';
    const worker = {
      terminate: jest.fn(),
      addEventListener: (type: string, listener: (event: any) => void) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(listener);
      },
      removeEventListener: (type: string, listener: (event: any) => void) => listeners.get(type)?.delete(listener),
      postMessage: (message: any) => { requestId = message.id; },
    };
    (getIngestWorker as jest.Mock).mockReturnValue(worker);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const pending = ingestRows({ raw: rawRows(), orgId: 'org1', isDemo: false });
      expect(() => listeners.get('message')?.forEach(listener => listener({
        data: { type: 'ingested', id: requestId, data: { candidates: null } },
      }))).not.toThrow();
      expect((await pending).candidates).toHaveLength(3);
      expect(listeners.get('message')?.size).toBe(0);
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      warn.mockRestore();
    }
  });

  it('produces exactly what the old inline sequence produced', () => {
    const raw = rawRows();
    const expected = referenceSequence(rawRows());
    const actual = ingestSync({ raw, orgId: 'org1', isDemo: false });

    expect(actual.requisitions).toEqual(expected.requisitions);
    expect(actual.candidates).toEqual(expected.candidates);
    expect(actual.events).toEqual(expected.events);
    expect(actual.users).toEqual(expected.users);
    expect(actual.dataBoundary).toEqual(expected.dataBoundary);
    expect(actual.confidenceSummary).toEqual(expected.confidenceSummary);
    expect(actual.coverageMetrics).toEqual(expected.coverageMetrics);
    expect(actual.repairSuggestions).toEqual(expected.repairSuggestions);
  });

  it('rehydrates dates and keeps missing ones null', () => {
    const result = ingestSync({ raw: rawRows(), orgId: 'org1', isDemo: false });
    const c1 = result.candidates.find(c => c.candidate_id === 'C1')!;
    const c3 = result.candidates.find(c => c.candidate_id === 'C3')!;
    expect(c1.applied_at).toBeInstanceOf(Date);
    expect((c1.applied_at as Date).toISOString()).toBe('2026-06-10T00:00:00.000Z');
    expect(c3.applied_at).toBeNull();
    expect(result.requisitions[0].opened_at).toBeInstanceOf(Date);
    expect(result.events[0].event_at).toBeInstanceOf(Date);
    expect(result.users[0].ats_created_at).toBeInstanceOf(Date);
    expect(result.users[1].ats_created_at).toBeNull();
  });

  it('does not synthesize snapshots for a non-demo org', () => {
    const result = ingestSync({ raw: rawRows(), orgId: 'org1', isDemo: false });
    expect(result.snapshots).toBeUndefined();
    expect(result.snapshotEvents).toBeUndefined();
  });

  it('is idempotent — running it twice over the same rows gives the same answer', () => {
    const first = ingestSync({ raw: rawRows(), orgId: 'org1', isDemo: false });
    const second = ingestSync({ raw: rawRows(), orgId: 'org1', isDemo: false });
    expect(second).toEqual(first);
  });

  it('re-enriching already-enriched rows changes nothing (so a refresh cannot drift)', () => {
    const once = ingestSync({ raw: rawRows(), orgId: 'org1', isDemo: false });
    const twice = runEnrichmentPipeline({
      requisitions: once.requisitions,
      candidates: once.candidates,
      events: once.events,
      users: once.users,
    });
    expect(twice.candidates).toEqual(once.candidates);
    expect(twice.requisitions).toEqual(once.requisitions);
    expect(twice.users).toEqual(once.users);
  });
});

describe('date transport across the Worker boundary', () => {
  it('epochify → rehydrate is the identity', () => {
    const reference = ingestSync({ raw: rawRows(), orgId: 'org1', isDemo: false });
    const shipped = epochifyIngestResult(ingestSync({ raw: rawRows(), orgId: 'org1', isDemo: false }));

    // On the wire the big arrays carry numbers, not Dates.
    expect(typeof (shipped.candidates[0] as any).applied_at).toBe('number');
    expect(typeof (shipped.events[0] as any).event_at).toBe('number');

    const back = rehydrateIngestResult(shipped);
    expect(back.requisitions).toEqual(reference.requisitions);
    expect(back.candidates).toEqual(reference.candidates);
    expect(back.events).toEqual(reference.events);
    expect(back.users).toEqual(reference.users);
  });

  it('leaves nulls alone — an absent date must not become 1970', () => {
    const shipped = epochifyIngestResult(ingestSync({ raw: rawRows(), orgId: 'org1', isDemo: false }));
    const c3 = shipped.candidates.find(c => c.candidate_id === 'C3')!;
    expect((c3 as any).applied_at).toBeNull();
    const back = rehydrateIngestResult(shipped);
    expect(back.candidates.find(c => c.candidate_id === 'C3')!.applied_at).toBeNull();
  });
});

describe('ingestRows', () => {
  it('does not create or run work for a cancelled operation', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(ingestRows({ raw: rawRows(), orgId: 'org1', isDemo: false }, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(getIngestWorker).not.toHaveBeenCalled();
  });

  it('terminates cancelled work without running the expensive fallback', async () => {
    const worker = { addEventListener: jest.fn(), removeEventListener: jest.fn(), postMessage: jest.fn(), terminate: jest.fn() };
    (getIngestWorker as jest.Mock).mockReturnValue(worker);
    const controller = new AbortController();
    const pending = ingestRows({ raw: rawRows(), orgId: 'org1', isDemo: false }, controller.signal);
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    controller.abort();
    await rejected;
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(worker.removeEventListener).toHaveBeenCalledTimes(3);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('runs on this thread when there is no Worker', async () => {
    const result = await ingestRows({ raw: rawRows(), orgId: 'org1', isDemo: false });
    expect(result.candidates).toHaveLength(3);
    expect(result.requisitions[0].opened_at).toBeInstanceOf(Date);
  });

  it('takes the Worker\'s answer and rehydrates it', async () => {
    const listeners: Record<string, ((e: any) => void)[]> = { message: [], error: [], messageerror: [] };
    const posted: any[] = [];
    const worker: any = {
      terminate: jest.fn(),
      addEventListener: (type: string, fn: any) => listeners[type].push(fn),
      removeEventListener: (type: string, fn: any) => {
        listeners[type] = listeners[type].filter(l => l !== fn);
      },
      postMessage: (msg: any) => {
        posted.push(msg);
        // Exactly what workers/ingest.worker.ts does.
        const result = epochifyIngestResult(ingestSync({
          raw: msg.raw, orgId: msg.orgId, isDemo: !!msg.isDemo,
        }));
        listeners.message.forEach(l => l({ data: { type: 'ack', id: msg.id } }));
        listeners.message.forEach(l => l({ data: { type: 'ingested', id: msg.id, data: result } }));
      },
    };
    (getIngestWorker as jest.Mock).mockReturnValue(worker);

    const result = await ingestRows({ raw: rawRows(), orgId: 'org1', isDemo: false });

    expect(posted[0].type).toBe('ingest');
    const reference = ingestSync({ raw: rawRows(), orgId: 'org1', isDemo: false });
    expect(result.candidates).toEqual(reference.candidates);
    expect(result.requisitions).toEqual(reference.requisitions);
    expect(result.events).toEqual(reference.events);
    // Listeners are removed once the answer lands.
    expect(listeners.message).toHaveLength(0);
  });

  it('falls back to this thread when the Worker reports an error', async () => {
    const listeners: Record<string, ((e: any) => void)[]> = { message: [], error: [], messageerror: [] };
    const worker: any = {
      terminate: jest.fn(),
      addEventListener: (type: string, fn: any) => listeners[type].push(fn),
      removeEventListener: (type: string, fn: any) => {
        listeners[type] = listeners[type].filter(l => l !== fn);
      },
      postMessage: (msg: any) => {
        listeners.message.forEach(l => l({ data: { type: 'error', id: msg.id, error: 'boom' } }));
      },
    };
    (getIngestWorker as jest.Mock).mockReturnValue(worker);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => { });

    const result = await ingestRows({ raw: rawRows(), orgId: 'org1', isDemo: false });
    expect(result.candidates).toHaveLength(3);
    warn.mockRestore();
  });

  it('falls back to this thread when the Worker never acknowledges', async () => {
    const listeners: Record<string, ((e: any) => void)[]> = { message: [], error: [], messageerror: [] };
    const worker: any = {
      terminate: jest.fn(),
      addEventListener: (type: string, fn: any) => listeners[type].push(fn),
      removeEventListener: () => { },
      postMessage: () => { /* silence */ },
    };
    (getIngestWorker as jest.Mock).mockReturnValue(worker);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => { });

    const pending: Promise<IngestResult> = ingestRows({ raw: rawRows(), orgId: 'org1', isDemo: false });
    jest.advanceTimersByTime(5_000);
    const result = await pending;
    expect(result.candidates).toHaveLength(3);
    warn.mockRestore();
  });

  it('falls back when an acknowledged worker never finishes and cleans up its listeners', async () => {
    const listeners: Record<string, ((event: any) => void)[]> = { message: [], error: [], messageerror: [] };
    const worker = {
      terminate: jest.fn(),
      addEventListener: (type: string, listener: any) => listeners[type].push(listener),
      removeEventListener: (type: string, listener: any) => { listeners[type] = listeners[type].filter(candidate => candidate !== listener); },
      postMessage: (message: any) => listeners.message.forEach(listener => listener({ data: { type: 'ack', id: message.id } })),
    };
    (getIngestWorker as jest.Mock).mockReturnValue(worker);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const pending = ingestRows({ raw: rawRows(), orgId: 'org1', isDemo: false });
    jest.advanceTimersByTime(5_000);
    expect(warn).not.toHaveBeenCalled();
    jest.advanceTimersByTime(115_000);
    expect((await pending).candidates).toHaveLength(3);
    expect(listeners.message).toHaveLength(0);
    expect(listeners.error).toHaveLength(0);
    expect(jest.getTimerCount()).toBe(0);
    warn.mockRestore();
  });
});
