/**
 * dbService persist/read mappers — round-trip completeness.
 *
 * Every field the read path rehydrates has to be written by the persist path,
 * or a reload silently drops it. Events additionally need their parser-assigned
 * event_id: without it the DB mints a fresh uuid per import and re-importing
 * the same file duplicates the whole event stream.
 */
import { persistDashboardData, transformRawData } from '../dbService';
import {
  CandidateDisposition, CandidateSource, EventType,
  LocationRegion, LocationType, RequisitionStatus,
  type Candidate, type Event, type Requisition,
} from '../../types';

const upserted: Record<string, any[]> = {};

jest.mock('../../../lib/supabase', () => {
  const stub = {
    from: (table: string) => ({
      upsert: (rows: any[]) => {
        // Lets a test stand in for a tenant whose schema is missing a column.
        const reject = (global as any).__upsertReject__;
        const error = reject ? reject(table, rows) : null;
        if (error) return Promise.resolve({ error });
        const bucket = (global as any).__upserted__;
        bucket[table] = [...(bucket[table] ?? []), ...rows];
        return Promise.resolve({ error: null });
      },
    }),
  };
  return {
    __esModule: true,
    default: stub,
    supabase: stub,
    getSupabaseClient: () => stub,
    isLocalhost: false,
    ALLOW_SERVICE_ROLE: false,
  };
});

jest.mock('../dataCache', () => ({
  __esModule: true,
  getCachedData: jest.fn(),
  setCachedData: jest.fn(),
  invalidateCache: jest.fn(),
}));

(global as any).__upserted__ = upserted;

const ORG = 'org-1';

const req: Requisition = {
  req_id: 'REQ-1',
  req_title: 'Software Engineer',
  function: 'Engineering',
  job_family: 'Engineering',
  level: 'IC3',
  location_type: LocationType.Remote,
  location_region: LocationRegion.AMER,
  location_city: null,
  comp_band_min: 150000,
  comp_band_mid: 170000,
  comp_band_max: 190000,
  comp_currency: 'USD',
  opened_at: new Date('2026-01-05T00:00:00.000Z'),
  closed_at: null,
  status: RequisitionStatus.Open,
  hiring_manager_id: 'hm-1',
  recruiter_id: 'rec-1',
  business_unit: null,
  headcount_type: null,
  priority: null,
  target_start_date: null,
  candidate_slate_required: false,
  search_firm_used: false,
};

const candidate: Candidate = {
  candidate_id: 'CAND-1',
  name: 'Ada L',
  req_id: 'REQ-1',
  source: CandidateSource.Inbound,
  applied_at: new Date('2026-01-10T00:00:00.000Z'),
  first_contacted_at: null,
  current_stage: 'Offer',
  current_stage_entered_at: null,
  disposition: CandidateDisposition.Rejected,
  hired_at: null,
  rejected_at: new Date('2026-02-20T00:00:00.000Z'),
  withdrawn_at: new Date('2026-02-21T00:00:00.000Z'),
  offer_extended_at: new Date('2026-02-01T00:00:00.000Z'),
  offer_accepted_at: null,
  offer_declined_at: new Date('2026-02-15T00:00:00.000Z'),
  offer_base_salary: 165000,
  offer_currency: 'USD',
  rejection_reason: 'Comp expectations',
  raw_status: 'Hired - Recruited',
};

const event: Event = {
  event_id: 'evt_app_CAND-1',
  candidate_id: 'CAND-1',
  req_id: 'REQ-1',
  event_type: EventType.STAGE_CHANGE,
  from_stage: null,
  to_stage: 'Application',
  actor_user_id: 'system',
  event_at: new Date('2026-01-10T00:00:00.000Z'),
  metadata_json: JSON.stringify({ source: 'icims_timestamp' }),
};

describe('persistDashboardData — column coverage', () => {
  beforeAll(async () => {
    for (const k of Object.keys(upserted)) delete upserted[k];
    await persistDashboardData([req], [candidate], [event], [], ORG);
  });

  it('writes the candidate terminal timestamps and offer terms', () => {
    const row = upserted.candidates[0];
    expect(row.rejected_at).toBe('2026-02-20T00:00:00.000Z');
    expect(row.withdrawn_at).toBe('2026-02-21T00:00:00.000Z');
    // The DB column for a candidate declining an offer is offer_rejected_at.
    expect(row.offer_rejected_at).toBe('2026-02-15T00:00:00.000Z');
    expect(row.rejection_reason).toBe('Comp expectations');
    expect(row.offer_base_salary).toBe(165000);
    expect(row.offer_currency).toBe('USD');
  });

  // hireClassifier reads raw_status to set is_recruited_hire / hire_type. The
  // persist mapper never wrote the column, so every reload from the DB lost the
  // ATS status string and reclassified those hires as unknown.
  it('writes the sourcer, prospect flag, raw source and planned start the parser read', async () => {
    for (const k of Object.keys(upserted)) delete upserted[k];
    await persistDashboardData([req], [{ ...candidate, sourced_by_id: 'u-9', is_prospect: true, raw_source: 'LinkedIn Recruiter', planned_start_at: new Date('2026-03-02T00:00:00.000Z') }], [], [], ORG);
    const row = upserted.candidates[0];
    expect(row.sourced_by_id).toBe('u-9');
    expect(row.is_prospect).toBe(true);
    expect(row.raw_source).toBe('LinkedIn Recruiter');
    expect(row.planned_start_at).toBe('2026-03-02T00:00:00.000Z');
    for (const k of Object.keys(upserted)) delete upserted[k];
    await persistDashboardData([req], [candidate], [event], [], ORG);
  });

  it('writes the candidate raw ATS status so hire classification survives a reload', () => {
    const row = upserted.candidates[0];
    expect(row).toHaveProperty('raw_status');
    expect(row.raw_status).toBe('Hired - Recruited');
  });

  it('writes null, not undefined, when the candidate has no raw status', async () => {
    for (const k of Object.keys(upserted)) delete upserted[k];
    const { raw_status, ...noStatus } = candidate;
    await persistDashboardData([req], [noStatus], [event], [], ORG);
    expect(upserted.candidates[0].raw_status).toBeNull();
  });

  it('writes the requisition comp band', () => {
    const row = upserted.requisitions[0];
    expect(row.comp_band_min).toBe(150000);
    expect(row.comp_band_mid).toBe(170000);
    expect(row.comp_band_max).toBe(190000);
    expect(row.comp_currency).toBe('USD');
  });

  it('writes an org-scoped event_id so re-importing the same file cannot duplicate events', () => {
    const row = upserted.events[0];
    // events_pkey is global, so the parser id is namespaced by organization.
    expect(row.event_id).toBe(`${ORG}:evt_app_CAND-1`);
    expect(row.metadata).toEqual({ source: 'icims_timestamp' });
  });

  it('collapses events that share an event_id (one upsert cannot touch a PK twice)', async () => {
    for (const k of Object.keys(upserted)) delete upserted[k];
    await persistDashboardData([req], [candidate], [event, { ...event, to_stage: 'Screen' }], [], ORG);
    expect(upserted.events).toHaveLength(1);
    expect(upserted.events[0].to_stage).toBe('Screen'); // last copy wins
  });

  it('gives two orgs different event_ids for the same ATS candidate id', async () => {
    for (const k of Object.keys(upserted)) delete upserted[k];
    await persistDashboardData([req], [candidate], [event], [], ORG);
    const first = upserted.events.map(r => r.event_id);
    for (const k of Object.keys(upserted)) delete upserted[k];
    await persistDashboardData([req], [candidate], [event], [], 'org-2');
    expect(upserted.events.map(r => r.event_id)).not.toEqual(first);
    expect(upserted.events[0].event_id).toBe('org-2:evt_app_CAND-1');
  });

  it('mints the same ids when the same file is imported twice, in any row order', async () => {
    const noId = { ...event, event_id: undefined as unknown as string, to_stage: 'Screen' };
    const other = { ...event, event_id: undefined as unknown as string, to_stage: 'Onsite' };

    for (const k of Object.keys(upserted)) delete upserted[k];
    await persistDashboardData([req], [candidate], [noId, other], [], ORG);
    const firstPass = upserted.events.map(r => r.event_id).sort();

    for (const k of Object.keys(upserted)) delete upserted[k];
    await persistDashboardData([req], [candidate], [other, noId], [], ORG);
    expect(upserted.events.map(r => r.event_id).sort()).toEqual(firstPass);
    expect(firstPass.every(id => id.startsWith(`${ORG}:CAND-1|STAGE_CHANGE|`))).toBe(true);
  });

  it('tags every row with the organization', () => {
    for (const table of ['requisitions', 'candidates', 'events']) {
      expect(upserted[table].every(r => r.organization_id === ORG)).toBe(true);
    }
  });
});

/**
 * A tenant that has not applied the latest migration answers the upsert with
 * PGRST204 ("Could not find the 'x' column ... in the schema cache"). The
 * import must degrade to missing that field, not abort: the retry used to
 * cover requisitions.target_start_date only, so the first candidate chunk
 * killed the whole import on any org without candidates.raw_status.
 */
describe('persistDashboardData — missing column falls back instead of failing', () => {
  const schemaCacheError = (column: string, table: string) => ({
    code: 'PGRST204',
    message: `Could not find the '${column}' column of '${table}' in the schema cache`,
  });

  afterEach(() => { (global as any).__upsertReject__ = undefined; });

  it('retries the candidate upsert without raw_status when the column does not exist', async () => {
    for (const k of Object.keys(upserted)) delete upserted[k];
    (global as any).__upsertReject__ = (table: string, rows: any[]) =>
      table === 'candidates' && 'raw_status' in rows[0]
        ? schemaCacheError('raw_status', 'candidates')
        : null;

    await persistDashboardData([req], [candidate], [event], [], ORG);

    expect(upserted.candidates).toHaveLength(1);
    expect(upserted.candidates[0]).not.toHaveProperty('raw_status');
    // Everything else still lands, including the rest of the candidate row.
    expect(upserted.candidates[0].rejection_reason).toBe('Comp expectations');
    expect(upserted.events).toHaveLength(1);
  });

  it('reads the longer column name first so offer_rejected_at is not mistaken for rejected_at', async () => {
    for (const k of Object.keys(upserted)) delete upserted[k];
    (global as any).__upsertReject__ = (table: string, rows: any[]) =>
      table === 'candidates' && 'offer_rejected_at' in rows[0]
        ? schemaCacheError('offer_rejected_at', 'candidates')
        : null;

    await persistDashboardData([req], [candidate], [event], [], ORG);

    expect(upserted.candidates[0]).not.toHaveProperty('offer_rejected_at');
    expect(upserted.candidates[0].rejected_at).toBe('2026-02-20T00:00:00.000Z');
  });

  it('still strips requisitions.target_start_date', async () => {
    for (const k of Object.keys(upserted)) delete upserted[k];
    (global as any).__upsertReject__ = (table: string, rows: any[]) =>
      table === 'requisitions' && 'target_start_date' in rows[0]
        ? schemaCacheError('target_start_date', 'requisitions')
        : null;

    await persistDashboardData([req], [candidate], [event], [], ORG);

    expect(upserted.requisitions[0]).not.toHaveProperty('target_start_date');
  });

  it('rethrows an error that is not a missing optional column', async () => {
    for (const k of Object.keys(upserted)) delete upserted[k];
    (global as any).__upsertReject__ = (table: string) =>
      table === 'candidates' ? { code: '42501', message: 'permission denied for table candidates' } : null;

    await expect(persistDashboardData([req], [candidate], [event], [], ORG))
      .rejects.toThrow(/permission denied/);
  });

  it('does not strip an optional field when a permission error happens to name it', async () => {
    for (const key of Object.keys(upserted)) delete upserted[key];
    const rejected = jest.fn((table: string, rows: any[]) =>
      table === 'candidates' && 'raw_status' in rows[0]
        ? { code: '42501', message: 'permission denied for raw_status' }
        : null);
    (global as any).__upsertReject__ = rejected;
    await expect(persistDashboardData([req], [candidate], [event], [], ORG)).rejects.toThrow(/permission denied/);
    expect(rejected.mock.calls.filter(([table]) => table === 'candidates')).toHaveLength(1);
    expect(upserted.candidates).toBeUndefined();
  });
});

describe('transformRawData — read path', () => {
  it('rehydrates terminal timestamps and maps offer_rejected_at to offer_declined_at', () => {
    const { candidates } = transformRawData([], [{
      candidate_id: 'CAND-1',
      req_id: 'REQ-1',
      rejected_at: '2026-02-20T00:00:00.000Z',
      withdrawn_at: '2026-02-21T00:00:00.000Z',
      offer_rejected_at: '2026-02-15T00:00:00.000Z',
      offer_base_salary: '165000',
    }], [], []);
    expect(candidates[0].rejected_at?.toISOString()).toBe('2026-02-20T00:00:00.000Z');
    expect(candidates[0].withdrawn_at?.toISOString()).toBe('2026-02-21T00:00:00.000Z');
    expect(candidates[0].offer_declined_at?.toISOString()).toBe('2026-02-15T00:00:00.000Z');
    expect(candidates[0].offer_base_salary).toBe(165000);
  });

  it('rehydrates raw_status, and leaves it undefined when the column is null', () => {
    const { candidates } = transformRawData([], [
      { candidate_id: 'CAND-1', req_id: 'REQ-1', raw_status: 'Hired - Recruited' },
      { candidate_id: 'CAND-2', req_id: 'REQ-1', raw_status: null },
    ], [], []);
    expect(candidates[0].raw_status).toBe('Hired - Recruited');
    // Null column stays absent — never the string "null".
    expect(candidates[1].raw_status).toBeUndefined();
  });

  it('round-trips raw_status: what persist writes is what the read path returns', async () => {
    for (const k of Object.keys(upserted)) delete upserted[k];
    await persistDashboardData([req], [candidate], [event], [], ORG);
    const { candidates } = transformRawData([], upserted.candidates, [], []);
    expect(candidates[0].raw_status).toBe(candidate.raw_status);
  });

  it('exposes the jsonb metadata column as metadata_json', () => {
    const { events } = transformRawData([], [], [{
      event_id: 'evt_1',
      candidate_id: 'CAND-1',
      req_id: 'REQ-1',
      event_type: 'STAGE_CHANGE',
      event_at: '2026-01-10T00:00:00.000Z',
      metadata: { source: 'icims_timestamp' },
    }], []);
    expect(events[0].metadata_json).toBe('{"source":"icims_timestamp"}');
    expect((events[0] as any).metadata).toBeUndefined();
  });

  it('keeps metadata_json null when the row has no metadata', () => {
    const { events } = transformRawData([], [], [{
      event_id: 'evt_2',
      candidate_id: 'CAND-1',
      req_id: 'REQ-1',
      event_type: 'STAGE_CHANGE',
      event_at: '2026-01-10T00:00:00.000Z',
      metadata: null,
    }], []);
    expect(events[0].metadata_json).toBeNull();
  });
});
