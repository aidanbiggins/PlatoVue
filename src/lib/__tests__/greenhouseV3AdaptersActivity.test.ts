// Harvest v3 adapters (supabase/functions/_shared/greenhouseV3Adapters/):
// applications, offers, interviews, scorecards.
//
// Two kinds of check:
//   1. Shape: a v3 fixture (built from the harvestdocs.greenhouse.io reference
//      examples) maps to exactly the v1 object the backfill reads.
//   2. Parity: the ACTUAL persist functions from greenhouse-backfill/index.ts
//      (lifted out of the file by name, the way scripts/test-greenhouse-*.js
//      do) run once on a v1 fixture and once on the adapted v3 fixture, and
//      must write identical candidate and event rows, event ids included.
// Nothing reaches Greenhouse: fetchers run against a fake fetch.
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import * as ts from 'typescript';
import {
  classifyApplicationOutcome,
  ghEventRow,
  resolveCanonicalStage,
} from '../../../supabase/functions/_shared/greenhouse';
import {
  resolveInterviewStage,
  scheduledInterviewStep,
  scorecardStep,
} from '../../../supabase/functions/_shared/greenhouseInterviewStage';
import { createV3Session } from '../../../supabase/functions/_shared/greenhouseV3';
import {
  applicationToV1,
  applicationsToV1,
  fetchV3Applications,
  lastStageFromHistory,
  loadApplicationPageLookups,
  loadApplicationTaxonomies,
  sourceTypeMapFromV3,
  type ApplicationLookups,
  type V3Application,
} from '../../../supabase/functions/_shared/greenhouseV3Adapters/applications';
import {
  V3_TO_V1_OFFER_STATUS,
  fetchV3Offers,
  flattenCustomFields,
  offerToV1,
  offersToV1,
  type V3Offer,
} from '../../../supabase/functions/_shared/greenhouseV3Adapters/offers';
import {
  fetchV3Interviews,
  groupInterviewers,
  interviewToV1,
  interviewsToV1,
  loadInterviewPageLookups,
  type InterviewLookups,
  type V3Interview,
} from '../../../supabase/functions/_shared/greenhouseV3Adapters/interviews';
import {
  RECOMMENDATION_MAPPING_APPROVED,
  V3_TO_V1_RECOMMENDATION_PENDING_APPROVAL,
  fetchV3Scorecards,
  loadScorecardPageLookups,
  scorecardToV1,
  scorecardsToV1,
  type ScorecardLookups,
  type V3Scorecard,
} from '../../../supabase/functions/_shared/greenhouseV3Adapters/scorecards';
import { dateOnly, v3Gte, v3ListRequest } from '../../../supabase/functions/_shared/greenhouseV3Adapters/v3Fetch';

// ----- The real persist code, lifted out of the backfill --------------------

const BACKFILL = path.join(__dirname, '../../../supabase/functions/greenhouse-backfill/index.ts');
const backfill = ts.createSourceFile('backfill.ts', fs.readFileSync(BACKFILL, 'utf8'), ts.ScriptTarget.Latest, true);

function lift(names: string[]): string {
  const found = new Set<string>();
  const statements = backfill.statements.filter((s) => {
    if (ts.isFunctionDeclaration(s) && s.name && names.includes(s.name.text)) { found.add(s.name.text); return true; }
    if (ts.isVariableStatement(s)) {
      const hit = s.declarationList.declarations.map((d) => d.name.getText(backfill)).filter((n) => names.includes(n));
      hit.forEach((n) => found.add(n));
      return hit.length > 0;
    }
    return false;
  });
  const missing = names.filter((n) => !found.has(n));
  if (missing.length) throw new Error(`backfill no longer defines: ${missing.join(', ')}`);
  return ts.transpileModule(statements.map((s) => s.getText(backfill)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
}

type Rows = Record<string, Array<Record<string, any>>>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ORG = 'org-1';

function capture(writes: Rows) {
  return async (_admin: unknown, table: string, values: unknown[]) => {
    (writes[table] ??= []).push(...JSON.parse(JSON.stringify(values)));
  };
}

/** candidates rows the offer / interview / scorecard passes look req ids up in. */
const KNOWN = [
  { candidate_id: 'gh-app-101', req_id: 'gh-job-7', disposition: 'Hired' },
  { candidate_id: 'gh-app-102', req_id: 'gh-job-7', disposition: 'Active' },
  { candidate_id: 'gh-app-103', req_id: 'gh-job-7', disposition: 'Rejected' },
  { candidate_id: 'gh-app-104', req_id: 'gh-job-7', disposition: 'Active' },
];

function fakeAdmin() {
  return {
    from: () => ({
      select: () => ({ eq: () => ({ in: async (_col: string, ids: string[]) => ({ data: KNOWN.filter((c) => ids.includes(c.candidate_id)), error: null }) }) }),
      delete: () => ({ eq: () => ({ eq: () => ({ in: async () => ({ error: null }) }) }) }),
    }),
  };
}

const lookupReqIds = async (_a: unknown, _o: string, ids: string[]) =>
  new Map(KNOWN.filter((c) => ids.includes(c.candidate_id)).map((c) => [c.candidate_id, c.req_id]));

const APPLICATIONS_CODE = lift(['persistApplications']);
async function persistApplications(rows: unknown[], stageMap = new Map<string, string>(), sourceTypeById = new Map<string, string>()): Promise<Rows> {
  const writes: Rows = {};
  const fn = vm.runInNewContext(`${APPLICATIONS_CODE}\npersistApplications`, {
    console, resolveCanonicalStage, classifyApplicationOutcome, eventRow: ghEventRow, resilientUpsert: capture(writes),
  });
  await fn({}, ORG, { rows }, stageMap, new Map(), sourceTypeById);
  return writes;
}

const OFFERS_CODE = lift([
  'persistOffers', 'offerWasDeclined', 'customKeyFor', 'offerText', 'offerNumber', 'yesNo', 'customFieldMoney',
  'moneyFromRule', 'normKey', 'customFieldValue', 'OFFER_TERM_DEFAULT_KEYS', 'OFFER_EXPIRY_KEYS', 'offerExpiry',
]);
async function persistOffers(rows: unknown[], fieldMapping: Record<string, unknown> = {}): Promise<Rows> {
  const writes: Rows = {};
  const fn = vm.runInNewContext(`${OFFERS_CODE}\npersistOffers`, {
    console, exports: {}, eventRow: ghEventRow, resilientUpsert: capture(writes),
  });
  await fn(fakeAdmin(), ORG, { rows }, fieldMapping);
  return writes;
}

const INTERVIEWS_CODE = lift(['persistScheduledInterviews', 'interviewerUserId', 'carriedBookingFields', 'movedFields']);
async function persistInterviews(rows: unknown[]): Promise<Rows> {
  const writes: Rows = {};
  const fn = vm.runInNewContext(`${INTERVIEWS_CODE}\npersistScheduledInterviews`, {
    console,
    scheduledInterviewStep,
    resolveInterviewStage,
    primeInterviewSteps: async () => undefined,
    recordInterviewNames: async () => undefined,
    lookupInterviewMeta: async () => new Map(),
    relinkRebooks: async () => 0,
    lookupEventTimes: async () => new Map(),
    lookupReqIds,
    resilientUpsert: capture(writes),
  });
  await fn({}, ORG, { rows }, new Map(), new Map(), { stepStages: new Map() });
  return writes;
}

const SCORECARDS_CODE = lift(['persistScorecards', 'interviewerUserId', 'answerWordCount']);
async function persistScorecards(rows: unknown[]): Promise<Rows> {
  const writes: Rows = {};
  const fn = vm.runInNewContext(`${SCORECARDS_CODE}\npersistScorecards`, {
    console,
    scorecardStep,
    resolveInterviewStage,
    primeInterviewSteps: async () => undefined,
    lookupReqIds,
    resilientUpsert: capture(writes),
  });
  await fn({}, ORG, { rows }, new Map(), new Map(), { stepStages: new Map() });
  return writes;
}

// ----- A fake Greenhouse for the fetchers -----------------------------------

function fakeGreenhouse(reply: (url: URL) => unknown[] = () => []) {
  const calls: Array<{ url: URL; method: string }> = [];
  const session = createV3Session({ clientId: 'c', clientSecret: 's', subUserId: null }, {
    now: () => 1_000_000,
    sleep: async () => undefined,
    fetchImpl: async (input, init) => {
      const url = new URL(input);
      calls.push({ url, method: String(init.method) });
      const body = url.hostname === 'auth.greenhouse.io'
        ? { token_type: 'Bearer', access_token: 't', expires_in: 3600 }
        : reply(url);
      return {
        status: 200,
        ok: true,
        headers: { forEach: () => undefined },
        body: null,
        json: async () => body,
      } as unknown as Response;
    },
  });
  const gets = () => calls.filter((c) => c.url.hostname === 'harvest.greenhouse.io');
  return { session, calls, gets };
}

async function drain<T>(gen: AsyncGenerator<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const x of gen) out.push(x);
  return out;
}

// =============================================================================
// Helpers
// =============================================================================

describe('v3Fetch helpers', () => {
  it('builds the pipe-delimited gte filter the live stage-history pass already sends', () => {
    expect(v3Gte('2026-10-01T00:00:00.000Z')).toBe('gte|2026-10-01T00:00:00.000Z');
    expect(v3ListRequest('/v3/offers', 'updated_at', { since: '2026-10-01T00:00:00Z' })).toEqual({
      pathOrUrl: '/v3/offers', query: { per_page: 500, updated_at: 'gte|2026-10-01T00:00:00Z' },
    });
    // A full pass has no filter; a stored cursor is followed exactly as given.
    expect(v3ListRequest('/v3/offers', 'updated_at', {})).toEqual({ pathOrUrl: '/v3/offers', query: { per_page: 500 } });
    const next = 'https://harvest.greenhouse.io/v3/offers?cursor=abc';
    expect(v3ListRequest('/v3/offers', 'updated_at', { nextUrl: next, since: 'x' })).toEqual({ pathOrUrl: next });
  });

  it('reduces a v3 _on value to its date and notices a real time of day', () => {
    expect(dateOnly('2024-01-01')).toEqual({ date: '2024-01-01', hadTime: false });
    expect(dateOnly('2024-01-01T00:00:00.000Z')).toEqual({ date: '2024-01-01', hadTime: false });
    expect(dateOnly('2024-01-01T15:30:00.000Z')).toEqual({ date: '2024-01-01', hadTime: true });
    expect(dateOnly(null)).toEqual({ date: null, hadTime: false });
    expect(dateOnly('not a date')).toEqual({ date: null, hadTime: false });
  });
});

// =============================================================================
// Applications
// =============================================================================

describe('applications adapter', () => {
  const lookups = (): ApplicationLookups => ({
    sources: new Map([
      [11, { id: 11, name: 'LinkedIn (Prospecting)', type: { id: 3, name: 'Prospecting' } }],
      [12, { id: 12, name: 'Jobs page on your website', type: { id: 1, name: 'Company marketing' } }],
    ]),
    referrers: new Map([
      [21, { id: 21, user_id: 4080, name: 'Kate Austen' }],
      [22, { id: 22, user_id: null, name: 'External Agency' }],
    ]),
    rejectionReasons: new Map([
      [31, { id: 31, name: 'Lacking skill(s)/qualification(s)', type: { id: 1, key: 'WE_REJECTED_THEM', name: 'We rejected them' } }],
      [32, { id: 32, name: 'Took another offer', type: { id: 2, key: 'THEY_REJECTED_US', name: 'They rejected us' } }],
      [33, { id: 33, name: 'On another job', type: { id: 1, key: 'WE_REJECTED_THEM', name: 'We rejected them' } }],
    ]),
    stages: new Map([
      [501, { id: 501, job_id: 7, name: 'Recruiter Phone Screen' }],
      [502, { id: 502, job_id: 7, name: 'Onsite' }],
      [503, { id: 503, job_id: 7, name: 'Offer' }],
    ]),
  });

  // v3 reference example, filled in.
  const v3Active: V3Application = {
    id: 101, candidate_id: 9001, job_id: 7, prospective_job_ids: [], created_at: '2026-03-01T12:30:30.123Z',
    last_activity_at: '2026-03-05T00:00:00.000Z', rejected_at: null, status: 'in_process', stage_id: 88001,
    job_interview_stage_id: 501, stage_name: 'Recruiter Phone Screen', rejection_reason_id: null, source_id: 11,
    referrer_id: 21, prospect: false,
  };

  it('maps a v3 application to exactly the v1 object persistApplications reads', () => {
    expect(applicationToV1(v3Active, lookups())).toEqual({
      id: 101,
      candidate_id: 9001,
      jobs: [{ id: 7 }],
      applied_at: '2026-03-01T12:30:30.123Z',
      last_activity_at: '2026-03-05T00:00:00.000Z',
      rejected_at: null,
      status: 'active',
      current_stage: { id: 501, name: 'Recruiter Phone Screen' },
      rejection_reason: null,
      source: { id: 11, public_name: 'LinkedIn (Prospecting)' },
      credited_to: { id: 4080 },
      prospect: false,
    });
  });

  // The same five applications as v1 returned them and as v3 returns them.
  const v1Rows = [
    { id: 101, candidate_id: 9001, jobs: [{ id: 7 }], applied_at: '2026-03-01T12:30:30.123Z', last_activity_at: '2026-03-05T00:00:00.000Z', rejected_at: null, status: 'active', current_stage: { id: 501, name: 'Recruiter Phone Screen' }, rejection_reason: null, source: { id: 11, public_name: 'LinkedIn (Prospecting)' }, credited_to: { id: 4080, name: 'Kate Austen' }, prospect: false },
    { id: 102, candidate_id: 9002, jobs: [{ id: 7 }], applied_at: '2026-03-02T09:00:00.000Z', rejected_at: '2026-03-10T10:00:00.000Z', status: 'rejected', current_stage: { id: 502, name: 'Onsite' }, rejection_reason: { id: 31, name: 'Lacking skill(s)/qualification(s)', type: { id: 1, name: 'We rejected them' } }, source: { id: 12, public_name: 'Jobs page on your website' }, credited_to: null, prospect: false },
    { id: 103, candidate_id: 9003, jobs: [{ id: 7 }], applied_at: '2026-03-03T09:00:00.000Z', rejected_at: '2026-03-11T10:00:00.000Z', status: 'rejected', current_stage: { id: 502, name: 'Onsite' }, rejection_reason: { id: 32, name: 'Took another offer', type: { id: 2, name: 'They rejected us' } }, source: null, credited_to: null, prospect: false },
    { id: 104, candidate_id: 9004, jobs: [{ id: 7 }], applied_at: '2026-03-04T09:00:00.000Z', rejected_at: '2026-03-12T10:00:00.000Z', status: 'rejected', current_stage: { id: 501, name: 'Recruiter Phone Screen' }, rejection_reason: { id: 33, name: 'On another job', type: { id: 1, name: 'We rejected them' } }, source: null, credited_to: null, prospect: false },
    // v1 docs: "A hired application no longer has a current stage."
    { id: 105, candidate_id: 9005, jobs: [{ id: 7 }], applied_at: '2026-03-05T09:00:00.000Z', rejected_at: null, status: 'hired', current_stage: null, rejection_reason: null, source: { id: 12, public_name: 'Jobs page on your website' }, credited_to: null, prospect: false },
  ];
  const v3Rows: V3Application[] = [
    v3Active,
    { id: 102, candidate_id: 9002, job_id: 7, created_at: '2026-03-02T09:00:00.000Z', rejected_at: '2026-03-10T10:00:00.000Z', status: 'rejected', job_interview_stage_id: null, stage_name: null, rejection_reason_id: 31, source_id: 12, referrer_id: null, prospect: false },
    { id: 103, candidate_id: 9003, job_id: 7, created_at: '2026-03-03T09:00:00.000Z', rejected_at: '2026-03-11T10:00:00.000Z', status: 'rejected', job_interview_stage_id: null, stage_name: null, rejection_reason_id: 32, source_id: null, referrer_id: null, prospect: false },
    { id: 104, candidate_id: 9004, job_id: 7, created_at: '2026-03-04T09:00:00.000Z', rejected_at: '2026-03-12T10:00:00.000Z', status: 'rejected', job_interview_stage_id: null, stage_name: null, rejection_reason_id: 33, source_id: null, referrer_id: null, prospect: false },
    { id: 105, candidate_id: 9005, job_id: 7, created_at: '2026-03-05T09:00:00.000Z', rejected_at: null, status: 'hired', job_interview_stage_id: null, stage_name: null, rejection_reason_id: null, source_id: 12, referrer_id: null, prospect: false },
  ];
  // v3 nulls the stage on terminal applications; /v3/application_stages still has it.
  // 105's history names its Offer stage; v1 named none for a hire.
  const lastStages = new Map([[102, 502], [103, 502], [104, 501], [105, 503]]);
  const stageMap = new Map([['501', 'SCREEN'], ['502', 'ONSITE'], ['503', 'OFFER']]);

  it('writes identical candidate and event rows (event ids included) through the real persistApplications', async () => {
    const l = { ...lookups(), lastStageByApplication: lastStages };
    const { rows, report } = applicationsToV1(v3Rows, l);
    const sourceTypes = sourceTypeMapFromV3(l.sources.values());
    const fromV1 = await persistApplications(v1Rows, stageMap, sourceTypes);
    const fromV3 = await persistApplications(rows, stageMap, sourceTypes);
    expect(fromV3).toEqual(fromV1);
    // Outcomes the classifier must still see: reject, withdraw, transfer, hire.
    const disp = Object.fromEntries(fromV3.candidates.map((c) => [c.candidate_id, c.disposition]));
    expect(disp).toEqual({ 'gh-app-101': 'Active', 'gh-app-102': 'Rejected', 'gh-app-103': 'Withdrawn', 'gh-app-104': 'Transferred', 'gh-app-105': 'Hired' });
    expect(fromV3.candidates.find((c) => c.candidate_id === 'gh-app-101')).toMatchObject({ raw_status: 'active', sourced_by_id: 'gh-recruiter-4080', source_type: 'Prospecting', current_stage: 'SCREEN' });
    expect(fromV3.events.map((e) => e.event_id)).toEqual(expect.arrayContaining([
      `gh-evt-101-applied-${Date.parse('2026-03-01T12:30:30.123Z')}`,
      `gh-evt-102-rejected-${Date.parse('2026-03-10T10:00:00.000Z')}`,
      `gh-evt-103-withdrew-${Date.parse('2026-03-11T10:00:00.000Z')}`,
    ]));
    expect(report).toEqual({ status_in_process_to_active: 1, stage_from_application_stages: 3, stage_name_from_lookup: 3 });
    // Hires read APPLIED, as every live v1 hire does (every one checked).
    expect(fromV3.candidates.find((c) => c.candidate_id === 'gh-app-105')!.current_stage).toBe('APPLIED');
  });

  it('gives a hired application no current stage even when v3 still names one, and says so', () => {
    const l = { ...lookups(), lastStageByApplication: lastStages };
    const { rows, report } = applicationsToV1([{ ...v3Rows[4], job_interview_stage_id: 503, stage_name: 'Offer' }], l);
    expect(rows[0].current_stage).toBeNull();
    expect(report).toEqual({ stage_dropped_on_hired: 1 });
  });

  it('counts terminal applications whose stage v3 no longer gives, instead of inventing one', async () => {
    const { rows, report } = applicationsToV1([v3Rows[1]], lookups());
    expect(rows[0].current_stage).toBeNull();
    expect(report.stage_missing_on_terminal).toBe(1);
    // What persist then writes: the APPLIED fallback, not the onsite stage v1 had. This is why the caller must pass lastStageByApplication.
    const written = await persistApplications(rows, stageMap);
    expect(written.candidates[0].current_stage).toBe('APPLIED');
  });

  it('keeps APPLIED event ids only when created_at equals v1 applied_at to the millisecond', async () => {
    const v1 = await persistApplications([v1Rows[0]], stageMap);
    const same = await persistApplications(applicationsToV1([v3Active], lookups()).rows, stageMap);
    const shifted = await persistApplications(applicationsToV1([{ ...v3Active, created_at: '2026-03-01T12:30:30.000Z' }], lookups()).rows, stageMap);
    const appliedId = (w: Rows) => w.events.find((e) => e.to_stage === 'APPLIED')!.event_id;
    expect(appliedId(same)).toBe(appliedId(v1));
    expect(appliedId(shifted)).not.toBe(appliedId(v1)); // would duplicate the APPLIED event
  });

  it('loses sourcer credit when the referrer is not a Greenhouse user, and says so', () => {
    const { rows, report } = applicationsToV1([{ ...v3Active, referrer_id: 22 }, { ...v3Active, id: 106, referrer_id: 99 }], lookups());
    expect(rows.map((r) => r.credited_to)).toEqual([null, null]);
    expect(report).toMatchObject({ referrer_without_user: 1, referrer_not_in_lookup: 1 });
  });

  it('skips jobless prospects like v1, and takes a prospect\'s jobs from prospective_job_ids', () => {
    const { rows, report } = applicationsToV1([
      { ...v3Active, id: 201, job_id: null, prospective_job_ids: [], prospect: true },
      { ...v3Active, id: 202, job_id: null, prospective_job_ids: [8, 9], prospect: true },
    ], lookups());
    expect(rows.map((r) => [r.id, r.jobs])).toEqual([[202, [{ id: 8 }, { id: 9 }]]]);
    expect(report).toMatchObject({ skipped_no_job: 1, prospect_jobs_from_prospective_job_ids: 1 });
  });

  it('keeps converted, passes unknown statuses through, and counts lookups it could not resolve', () => {
    const { rows, report } = applicationsToV1([
      { ...v3Active, id: 301, status: 'converted' },
      { ...v3Active, id: 302, status: 'archived' },
      { ...v3Active, id: 303, source_id: 77, rejection_reason_id: 78 },
      { ...v3Active, id: 304, stage_name: null, job_interview_stage_id: 999 },
    ], lookups());
    expect(rows.map((r) => r.status)).toEqual(['converted', 'archived', 'active', 'active']);
    expect(rows[2].source).toEqual({ id: 77 }); // persist then writes source 'Other', as v1 did for a nameless source
    expect(rows[2].rejection_reason).toBeNull();
    expect(rows[3].current_stage).toEqual({ id: 999 });
    expect(report).toMatchObject({ status_unknown_passed_through: 1, source_not_in_lookup: 1, rejection_reason_not_in_lookup: 1, stage_name_missing: 1 });
  });

  it('maps rejection types by their stable key, not the display label', () => {
    const l = lookups();
    l.rejectionReasons.set(40, { id: 40, name: 'Relabelled', type: { id: 2, key: 'THEY_REJECTED_US', name: 'Candidate said no' } });
    const v1 = applicationToV1({ ...v3Active, status: 'rejected', rejected_at: '2026-03-09T00:00:00Z', rejection_reason_id: 40 }, l)!;
    expect(v1.rejection_reason).toEqual({ name: 'Relabelled', type: { name: 'They rejected us' } });
    expect(classifyApplicationOutcome(v1).disposition).toBe('Withdrawn');
  });

  it('picks the last stage from stage history: the current row, else the latest entry', () => {
    expect(lastStageFromHistory([
      { application_id: 1, job_interview_stage_id: 10, entered_at: '2026-01-01T00:00:00Z', current: false },
      { application_id: 1, job_interview_stage_id: 11, entered_at: '2026-01-05T00:00:00Z', current: false },
      { application_id: 2, job_interview_stage_id: 20, entered_at: '2026-01-09T00:00:00Z', current: false },
      { application_id: 2, job_interview_stage_id: 21, entered_at: '2026-01-02T00:00:00Z', current: true },
    ])).toEqual(new Map([[1, 11], [2, 21]]));
  });

  it('fetches with the v3 delta filter, all rejection reasons, and ids 50 at a time (GET only)', async () => {
    const gh = fakeGreenhouse((url) => {
      if (url.pathname === '/v3/referrers') return (url.searchParams.get('ids') ?? '').split(',').map((id) => ({ id: Number(id), user_id: Number(id) + 1 }));
      return [];
    });
    await drain(fetchV3Applications(gh.session, { since: '2026-10-01T00:00:00.000Z' }));
    const first = gh.gets()[0].url;
    expect(first.pathname).toBe('/v3/applications');
    expect(first.searchParams.get('last_activity_at')).toBe('gte|2026-10-01T00:00:00.000Z');
    expect(first.searchParams.get('per_page')).toBe('500');
    expect(first.searchParams.has('skip_count')).toBe(false);

    await loadApplicationTaxonomies(gh.session);
    const reasons = gh.gets().find((c) => c.url.pathname === '/v3/rejection_reasons')!.url;
    expect(reasons.searchParams.get('include_defaults')).toBe('true');

    const rows = Array.from({ length: 120 }, (_, i) => ({ ...v3Active, id: 1000 + i, referrer_id: 5000 + i }));
    const l = { ...lookups(), referrers: new Map() };
    await loadApplicationPageLookups(gh.session, rows, l);
    const refCalls = gh.gets().filter((c) => c.url.pathname === '/v3/referrers');
    expect(refCalls.map((c) => c.url.searchParams.get('ids')!.split(',').length)).toEqual([50, 50, 20]);
    expect(l.referrers.get(5000)).toEqual({ id: 5000, user_id: 5001 });
    expect(gh.calls.filter((c) => c.method !== 'GET').every((c) => c.url.hostname === 'auth.greenhouse.io')).toBe(true);
  });
});

// =============================================================================
// Offers
// =============================================================================

describe('offers adapter', () => {
  // v3 reference example shape.
  const accepted: V3Offer = {
    id: 1, application_id: 101, version: 2, status: 'Accepted', sent_on: '2026-08-01T00:00:00.000Z', starts_on: '2026-09-15',
    resolved_at: '2026-08-05T17:42:10.000Z',
    // Keyed by v3 name_key, which is often NOT the v1 key: the shapes below are
    // an example tenant's offer form. v1 keyed custom_fields by a
    // slug of the DISPLAY name ("Compensation" → compensation).
    custom_fields: {
      equity_type: { name: 'Equity Type', type: 'single_select', value: 'RSU' },
      'equity_offer_1700000001.0000001': { name: 'Total Equity Amount', type: 'number', value: 4000 },
      'sign_on_bonus_offer_1700000002.0000002': { name: 'Sign On Bonus', type: 'yes_no', value: 'Yes' },
      sign_on_bonus_amount: { name: 'Sign On Bonus Amount', type: 'currency', value: { amount: 10000, unit: 'USD' } },
      annual_salary: { name: 'Compensation', type: 'currency', value: { amount: 150000, unit: 'USD' } },
      'expire_date_offer_1700000003.0000003': { name: 'Expire Date', type: 'date', value: '2026-08-08' },
      end_date: { name: 'End Date - Contract', type: 'date', value: null },
    },
  };
  /** The same fields as v1 /offers listed them. */
  const v1CustomFields = {
    equity_type: 'RSU', total_equity_amount: 4000, sign_on_bonus: 'Yes', sign_on_bonus_amount: { value: 10000, unit: 'USD' },
    compensation: { value: 150000, unit: 'USD' }, expire_date: '2026-08-08', end_date___contract: null,
  };

  it('maps a v3 offer to exactly the v1 object persistOffers reads', () => {
    expect(offerToV1(accepted)).toEqual({
      id: 1,
      application_id: 101,
      sent_at: '2026-08-01',
      resolved_at: '2026-08-05T17:42:10.000Z',
      starts_at: '2026-09-15',
      status: 'accepted',
      custom_fields: v1CustomFields,
    });
  });

  it('maps every v3 status to the lower-case v1 word persist compares', () => {
    expect(V3_TO_V1_OFFER_STATUS).toEqual({ created: 'unresolved', accepted: 'accepted', rejected: 'rejected', deprecated: 'deprecated' });
    for (const [v3, v1] of [['Created', 'unresolved'], ['Accepted', 'accepted'], ['Rejected', 'rejected'], ['Deprecated', 'deprecated'], ['ACCEPTED', 'accepted']]) {
      expect(offerToV1({ ...accepted, status: v3 })!.status).toBe(v1);
    }
    const { rows, report } = offersToV1([{ ...accepted, status: 'Voided' }]);
    expect(rows[0].status).toBe('voided');
    expect(report.status_unknown_lowercased).toBe(1);
  });

  const fieldMapping = { offer_salary: { source: 'custom:compensation' } };
  // v1 listed an application's versions oldest first (Contoso: the superseded version came before the current one).
  const v1Rows = [
    { id: 2, application_id: 101, sent_at: '2026-07-20', resolved_at: null, starts_at: '2026-09-01', status: 'deprecated', custom_fields: {} },
    { id: 1, application_id: 101, sent_at: '2026-08-01', resolved_at: '2026-08-05T17:42:10.000Z', starts_at: '2026-09-15', status: 'accepted',
      custom_fields: v1CustomFields },
    { id: 3, application_id: 102, sent_at: '2026-08-02', resolved_at: '2026-08-09T10:00:00.000Z', starts_at: null, status: 'rejected', custom_fields: {} },
    { id: 4, application_id: 104, sent_at: null, resolved_at: null, starts_at: '2026-10-01', status: 'unresolved', custom_fields: {} },
  ];
  const v3Rows: V3Offer[] = [
    accepted,
    { id: 2, application_id: 101, version: 1, status: 'Deprecated', sent_on: '2026-07-20', starts_on: '2026-09-01', resolved_at: null, custom_fields: {} },
    { id: 3, application_id: 102, version: 1, status: 'Rejected', sent_on: '2026-08-02', starts_on: null, resolved_at: '2026-08-09T10:00:00.000Z', custom_fields: {} },
    { id: 4, application_id: 104, version: 1, status: 'Created', sent_on: null, starts_on: '2026-10-01', resolved_at: null, custom_fields: {} },
  ];

  it('writes identical candidate and event rows (hires, declines, terms, event ids) through the real persistOffers', async () => {
    const fromV1 = await persistOffers(v1Rows, fieldMapping);
    const { rows, report } = offersToV1(v3Rows);
    const fromV3 = await persistOffers(rows, fieldMapping);
    expect(fromV3).toEqual(fromV1);
    const hire = fromV3.candidates.find((c) => c.candidate_id === 'gh-app-101')!;
    expect(hire).toMatchObject({
      hired_at: '2026-08-05T17:42:10.000Z', offer_accepted_at: '2026-08-05T17:42:10.000Z', planned_start_at: '2026-09-15',
      offer_extended_at: '2026-07-20', offer_base_salary: 150000, offer_currency: 'USD', offer_equity_type: 'RSU',
      offer_equity_amount: 4000, offer_sign_on_bonus: true, offer_sign_on_bonus_amount: 10000, offer_sign_on_bonus_currency: 'USD',
      offer_expires_at: '2026-08-08',
    });
    expect(fromV3.candidates.find((c) => c.candidate_id === 'gh-app-102')!.offer_rejected_at).toBe('2026-08-09T10:00:00.000Z');
    expect(fromV3.events.map((e) => e.event_id).sort()).toEqual([
      `gh-evt-101-offer_accepted-${Date.parse('2026-08-05T17:42:10.000Z')}`,
      `gh-evt-101-offer_extended-${Date.parse('2026-07-20')}`,
      `gh-evt-102-offer_declined-${Date.parse('2026-08-09T10:00:00.000Z')}`,
      `gh-evt-102-offer_extended-${Date.parse('2026-08-02')}`,
    ].sort());
    expect(report).toEqual({});
  });

  it('re-keys offer fields by the v1 slug of the display name: v3 name_keys miss every salary, expiry and sign-on rule', async () => {
    // What the step-3 adapter wrote (value unwrapped, v3 name_key kept): the
    // shadow run's every salary, expiry, sign-on flag and
    // equity amounts all came out null this way.
    const keptNameKeys = Object.fromEntries(Object.entries(accepted.custom_fields!).map(([k, f]) => [k, f?.value ?? null]));
    const before = await persistOffers([{ ...offerToV1(accepted)!, custom_fields: keptNameKeys }], fieldMapping);
    expect(before.candidates[0]).toMatchObject({ offer_expires_at: null, offer_equity_amount: null, offer_sign_on_bonus: null });
    expect(before.candidates[0].offer_base_salary).toBeUndefined();
    const after = await persistOffers([offerToV1(accepted)!], fieldMapping);
    expect(after.candidates[0]).toMatchObject({
      offer_base_salary: 150000, offer_currency: 'USD', offer_expires_at: '2026-08-08', offer_equity_amount: 4000, offer_sign_on_bonus: true,
    });
    expect(after.candidates[0].raw_data.offer_custom_field_keys).toEqual(Object.keys(v1CustomFields));
  });

  it('keeps the newest version\'s terms when versions share a sent date, whatever order v3 pages them in', async () => {
    // Two versions sent the same day; v3 lists version 2 first, and the shadow took
    // version 1's salary (v1 and live: version 2's).
    const cf = (amount: string) => ({ annual_salary: { name: 'Compensation', type: 'currency', value: { value: amount, unit: 'USD' } } });
    const v1Version: V3Offer = { id: 9000099004, application_id: 101, version: 1, status: 'Deprecated', sent_on: '2026-01-15', starts_on: null, resolved_at: null, custom_fields: cf('100000.0') };
    const v2Version: V3Offer = { id: 9000100004, application_id: 101, version: 2, status: 'Rejected', sent_on: '2026-01-15', starts_on: null, resolved_at: '2026-01-20T12:00:00.000Z', custom_fields: cf('105000.0') };
    const { rows } = offersToV1([v2Version, v1Version]);
    expect(rows.map((r) => r.id)).toEqual([9000099004, 9000100004]);
    const written = await persistOffers(rows, fieldMapping);
    expect(written.candidates[0].offer_base_salary).toBe(105000);
  });

  it('demonstrates the two silent traps the adapter closes: capitalised status and keyed custom fields', async () => {
    const raw = await persistOffers([{ ...accepted, sent_at: '2026-08-01', custom_fields: { equity_type: { name: 'Equity Type', type: 'single_select', value: null } } }]);
    // Raw v3 rows: no hire at all, and the equity type reads as the field LABEL.
    expect(raw.candidates[0].hired_at).toBeUndefined();
    expect(raw.candidates[0].offer_equity_type).toBe('Equity Type');
    const adapted = await persistOffers([offerToV1({ ...accepted, custom_fields: { equity_type: { name: 'Equity Type', type: 'single_select', value: null } } })]);
    expect(adapted.candidates[0].hired_at).toBe('2026-08-05T17:42:10.000Z');
    expect(adapted.candidates[0].offer_equity_type).toBeNull();
  });

  it('keeps OFFER_EXTENDED ids only while v1 sent_at was a date: a stored v1 time of day would change them', async () => {
    const idOf = (w: Rows) => w.events.find((e) => e.event_type === 'OFFER_EXTENDED')!.event_id;
    const v3 = await persistOffers([offerToV1({ ...accepted, sent_on: '2026-08-01' })]);
    expect(idOf(v3)).toBe(idOf(await persistOffers([{ ...v1Rows[1], sent_at: '2026-08-01' }])));
    expect(idOf(v3)).not.toBe(idOf(await persistOffers([{ ...v1Rows[1], sent_at: '2026-08-01T14:03:00.000Z' }])));
    const { rows, report } = offersToV1([{ ...accepted, sent_on: '2026-08-01T14:03:00.000Z' }]);
    expect(rows[0].sent_at).toBe('2026-08-01');
    expect(report.sent_on_had_time).toBe(1);
  });

  it('flattens keyed custom fields and keeps any other shape as-is (counted)', () => {
    const report = {};
    expect(flattenCustomFields({ key_a: { name: 'A', type: 'short_text', value: 'x' }, b: null, c: 'flat' as never }, report)).toEqual({ a: 'x', b: null, c: 'flat' });
    expect(report).toEqual({ custom_field_not_keyed_shape: 2 });
    expect(flattenCustomFields(null)).toBeNull();
  });

  it('fetches every offer version with the updated_at delta filter', async () => {
    const gh = fakeGreenhouse();
    await drain(fetchV3Offers(gh.session, { since: '2026-10-01T00:00:00.000Z' }));
    const url = gh.gets()[0].url;
    expect(url.pathname).toBe('/v3/offers');
    expect(url.searchParams.get('updated_at')).toBe('gte|2026-10-01T00:00:00.000Z');
    expect(url.searchParams.has('current_only')).toBe(false);
  });
});

// =============================================================================
// Interviews
// =============================================================================

describe('interviews adapter', () => {
  const lookups = (): InterviewLookups => ({
    jobInterviews: new Map([
      [601, { id: 601, name: 'Recruiter Phone Screen', job_interview_stage_id: 501, job_id: 7 }],
      [602, { id: 602, name: 'Onsite Panel', job_interview_stage_id: 502, job_id: 7 }],
    ]),
    interviewersByInterview: groupInterviewers([
      { id: 9002, interview_id: 71, user_id: 302, scorecard_id: 8002, response_status: 'accepted' },
      { id: 9001, interview_id: 71, user_id: 301, scorecard_id: 8001, response_status: 'needs_action' },
      { id: 9003, interview_id: 71, user_id: null, scorecard_id: null, response_status: 'accepted' },
      { id: 9004, interview_id: 72, user_id: 303, scorecard_id: 8003, response_status: 'tentative' },
    ]),
  });
  const complete: V3Interview = {
    id: 71, application_id: 102, job_id: 7, job_interview_id: 602, status: 'complete',
    starts_at: '2026-03-08T15:00:00.000Z', ends_at: '2026-03-08T16:00:00.000Z', organizer_id: 400,
  };
  const scheduled: V3Interview = {
    id: 72, application_id: 101, job_id: 7, job_interview_id: 601, status: 'scheduled',
    starts_at: '2026-10-08T15:00:00.000Z', ends_at: '2026-10-08T15:30:00.000Z', organizer_id: null,
  };

  it('maps a v3 interview + panel + step to exactly the v1 scheduled_interview persist reads', () => {
    expect(interviewToV1(complete, lookups())).toEqual({
      id: 71,
      application_id: 102,
      status: 'complete',
      start: { date_time: '2026-03-08T15:00:00.000Z' },
      end: { date_time: '2026-03-08T16:00:00.000Z' },
      interview: { id: 602, name: 'Onsite Panel' },
      organizer: { id: 400 },
      interviewers: [
        { id: 301, response_status: 'needs_action', scorecard_id: 8001 },
        { id: 302, response_status: 'accepted', scorecard_id: 8002 },
      ],
    });
  });

  it('writes identical stage, completion and scheduled rows (ids and gh_interview_id) through the real persist', async () => {
    const v1Rows = [
      { id: 71, application_id: 102, status: 'complete', start: { date_time: '2026-03-08T15:00:00.000Z' }, end: { date_time: '2026-03-08T16:00:00.000Z' }, interview: { id: 602, name: 'Onsite Panel' }, organizer: { id: 400, name: 'Coordinator' }, interviewers: [{ id: 301, response_status: 'needs_action', scorecard_id: 8001 }, { id: 302, response_status: 'accepted', scorecard_id: 8002 }] },
      { id: 72, application_id: 101, status: 'scheduled', start: { date_time: '2026-10-08T15:00:00.000Z' }, end: { date_time: '2026-10-08T15:30:00.000Z' }, interview: { id: 601, name: 'Recruiter Phone Screen' }, organizer: null, interviewers: [{ id: 303, response_status: 'tentative', scorecard_id: 8003 }] },
    ];
    const { rows, report } = interviewsToV1([complete, scheduled], lookups());
    const fromV1 = await persistInterviews(v1Rows);
    const fromV3 = await persistInterviews(rows);
    expect(fromV3).toEqual(fromV1);
    const done = fromV3.events.find((e) => e.event_id === 'gh-evt-102-int-71')!;
    expect(done).toMatchObject({ event_type: 'INTERVIEW_COMPLETED', to_stage: 'ONSITE', actor_user_id: 'gh-recruiter-400' });
    expect(done.metadata).toMatchObject({ gh_interview_id: 602, interviewer_ids: ['gh-hm-301', 'gh-hm-302'], scorecards_due: 2, responses: { 'gh-hm-301': 'needs_action', 'gh-hm-302': 'accepted' } });
    expect(fromV3.events.find((e) => e.event_id === 'gh-evt-101-int-72')).toMatchObject({ event_type: 'INTERVIEW_SCHEDULED', to_stage: 'SCREEN' });
    expect(fromV3.events.map((e) => e.event_id)).toEqual(expect.arrayContaining(['gh-evt-102-stage-ONSITE', 'gh-evt-101-stage-SCREEN']));
    expect(report).toEqual({ external_interviewer_dropped: 1 });
  });

  it('drops to_be_scheduled placeholders, passes v3-only statuses through, and keeps all-day dates out of date_time', async () => {
    const { rows, report } = interviewsToV1([
      { ...complete, id: 81, status: 'to_be_scheduled', starts_at: null, ends_at: null },
      { ...complete, id: 82, status: 'collect_feedback' },
      { ...complete, id: 83, starts_at: null, ends_at: null, all_day_start_on: '2026-03-09', all_day_end_on: '2026-03-10' },
      { ...complete, id: 84, job_interview_id: 999 },
    ], lookups());
    expect(rows.map((r) => r.id)).toEqual([82, 83, 84]);
    expect(rows[1].start).toEqual({ date: '2026-03-09' });
    expect(rows[2].interview).toEqual({ id: 999, name: null });
    expect(report).toMatchObject({ dropped_to_be_scheduled: 1, status_new_in_v3: 1, all_day: 1, job_interview_name_missing: 1 });
    // persist: collect_feedback is a stage entry only (no completion), all-day and nameless rows are skipped, as v1.
    const written = await persistInterviews(rows);
    expect(written.events.map((e) => e.event_id)).toEqual(['gh-evt-102-stage-ONSITE']);
  });

  it('drops calendar-less interviews (a start, no end, not all-day) that v1 /scheduled_interviews never listed', async () => {
    // Shape seen repeatedly in a shadow run: status
    // complete, starts_at = an odd instant (when feedback came in), ends_at
    // null. None of them existed in live; every live interview has an end.
    const noEnd = { ...complete, id: 91, starts_at: '2026-01-15T21:30:50.000Z', ends_at: null };
    const { rows, report } = interviewsToV1([noEnd, complete], lookups());
    expect(rows.map((r) => r.id)).toEqual([71]);
    expect(report).toMatchObject({ dropped_unscheduled_no_end: 1 });
    const written = await persistInterviews(rows);
    expect(written.events.map((e) => e.event_id)).not.toContain('gh-evt-102-int-91');
    // Without the drop, persist wrote a completion and dated the stage entry at the feedback instant.
    const leaked = await persistInterviews([{ ...interviewToV1(complete, lookups())!, id: 91, start: { date_time: noEnd.starts_at }, end: { date_time: null } }]);
    expect(leaked.events.map((e) => e.event_id)).toEqual(expect.arrayContaining(['gh-evt-102-int-91', 'gh-evt-102-stage-ONSITE']));
    // The panel lookup skips them too.
    const gh = fakeGreenhouse();
    await loadInterviewPageLookups(gh.session, [noEnd], { interviewersByInterview: new Map(), jobInterviews: new Map() });
    expect(gh.gets()).toHaveLength(0);
  });

  it('fetches interviews by updated_at, then panels and steps by id', async () => {
    const gh = fakeGreenhouse((url) => {
      if (url.pathname === '/v3/interviewers') return [{ id: 1, interview_id: 71, user_id: 5, scorecard_id: 6, response_status: 'accepted' }];
      if (url.pathname === '/v3/job_interviews') return [{ id: 602, name: 'Onsite Panel' }];
      return [];
    });
    await drain(fetchV3Interviews(gh.session, { since: '2026-10-01T00:00:00.000Z' }));
    expect(gh.gets()[0].url.searchParams.get('updated_at')).toBe('gte|2026-10-01T00:00:00.000Z');
    const l: InterviewLookups = { interviewersByInterview: new Map(), jobInterviews: new Map() };
    await loadInterviewPageLookups(gh.session, [complete, { ...complete, id: 99, status: 'to_be_scheduled' }], l);
    const panel = gh.gets().find((c) => c.url.pathname === '/v3/interviewers')!.url;
    expect(panel.searchParams.get('interview_ids')).toBe('71');
    expect(l.interviewersByInterview.get(71)).toHaveLength(1);
    expect(l.jobInterviews.get(602)?.name).toBe('Onsite Panel');
  });
});

// =============================================================================
// Scorecards
// =============================================================================

describe('scorecards adapter', () => {
  const lookups = (): ScorecardLookups => ({
    kits: new Map([[701, { id: 701, job_interview_id: 602, job_id: 7 }]]),
    jobInterviews: new Map([[602, { id: 602, name: 'Onsite Panel' }]]),
    answersByScorecard: new Map([[8001, [
      { id: 1, scorecard_id: 8001, answer: 'Strong systems design depth', boolean_value: null, value: 'Strong systems design depth' },
      { id: 2, scorecard_id: 8001, answer: null, boolean_value: true, value: true },
    ]]]),
  });
  // v3 reference example shape.
  const sc: V3Scorecard = {
    id: 8001, application_id: 102, interview_kit_id: 701, interviewer_id: 301, submitter_id: 300, status: 'complete',
    submitted_at: '2026-03-09T11:00:00.000Z', interviewed_at: '2026-03-08T15:00:00.000Z', candidate_rating: 'strong_no',
    notes: 'Clear communicator', private_notes: 'Comp expectations high',
  };

  it('dates feedback at the scorecard creation time, as v1 did, not at v3 submitted_at', async () => {
    // A scorecard: live event_at = v3 created_at; v3 submitted_at is ten
    // minutes later.
    const card = { ...sc, created_at: '2026-01-15T03:00:00.000Z', submitted_at: '2026-01-15T03:10:00.000Z' };
    expect(scorecardToV1(card, lookups())!.submitted_at).toBe('2026-01-15T03:00:00.000Z');
    const written = await persistScorecards([scorecardToV1(card, lookups())]);
    expect(written.events[0].event_at).toBe('2026-01-15T03:00:00.000Z');
    // No created_at (never seen, but tolerated): the submit time.
    expect(scorecardToV1(sc, lookups())!.submitted_at).toBe('2026-03-09T11:00:00.000Z');
  });

  it('carries the rating mapping the owner approved on 2026-10-04', () => {
    expect(RECOMMENDATION_MAPPING_APPROVED).toBe(true);
    expect(V3_TO_V1_RECOMMENDATION_PENDING_APPROVAL).toEqual({
      strong_no: 'definitely_not', no: 'no', yes: 'yes', strong_yes: 'strong_yes', no_decision: 'no_decision',
    });
  });

  it('maps a v3 scorecard to exactly the v1 object persistScorecards reads', () => {
    expect(scorecardToV1(sc, lookups())).toEqual({
      id: 8001,
      application_id: 102,
      submitted_at: '2026-03-09T11:00:00.000Z',
      interview: 'Onsite Panel',
      interview_step: { id: 602, name: 'Onsite Panel' },
      submitted_by: { id: 300 },
      interviewer: { id: 301 },
      overall_recommendation: 'definitely_not',
      questions: [
        { answer: 'Clear communicator' },
        { answer: 'Comp expectations high' },
        { answer: 'Strong systems design depth' },
        { answer: 'Yes' },
      ],
      interviewed_at: '2026-03-08T15:00:00.000Z',
    });
    // A card Greenhouse holds no interview day for: null, never the submission time.
    expect(scorecardToV1({ ...sc, interviewed_at: null }, lookups())!.interviewed_at).toBeNull();
  });

  it('writes an identical FEEDBACK_SUBMITTED row (id, step join key, answer words) through the real persist', async () => {
    const v1 = {
      id: 8001, application_id: 102, submitted_at: '2026-03-09T11:00:00.000Z', interview: 'Onsite Panel',
      interview_step: { id: 602, name: 'Onsite Panel' }, submitted_by: { id: 300 }, interviewer: { id: 301 },
      overall_recommendation: 'definitely_not',
      interviewed_at: '2026-03-08T15:00:00.000Z',
      questions: [
        { id: null, question: 'Key Take-Aways', answer: 'Clear communicator' },
        { id: null, question: 'Private Notes', answer: 'Comp expectations high' },
        { id: 1, question: 'Design depth?', answer: 'Strong systems design depth' },
        { id: 2, question: 'Would you hire?', answer: 'Yes' },
      ],
    };
    const fromV1 = await persistScorecards([v1]);
    const { rows, report } = scorecardsToV1([sc, { ...sc, id: 8009, status: 'draft', submitted_at: null }], lookups());
    const fromV3 = await persistScorecards(rows);
    expect(fromV3).toEqual(fromV1);
    expect(fromV3.events[0]).toMatchObject({
      event_id: 'gh-evt-102-fb-8001', event_type: 'FEEDBACK_SUBMITTED', to_stage: 'ONSITE', actor_user_id: 'gh-hm-300',
      metadata: { scorecard_id: 8001, gh_interview_id: 602, interview_name: 'Onsite Panel', interviewer_id: 'gh-hm-301', overall_recommendation: 'definitely_not', answer_words: 10, interviewed_at: '2026-03-08T15:00:00.000Z' },
    });
    expect(report).toEqual({ dropped_draft: 1 });
    // No interview day on the card: the event says so with null, so a reader dates the sitting by submission and says that.
    const noDay = await persistScorecards([{ ...v1, interviewed_at: null }]);
    expect((noDay.events[0] as { metadata: { interviewed_at: unknown } }).metadata.interviewed_at).toBeNull();
  });

  it('joins to the same step id the interview adapter writes', async () => {
    const iv = interviewToV1(
      { id: 71, application_id: 102, job_interview_id: 602, status: 'complete', starts_at: '2026-03-08T15:00:00.000Z', ends_at: '2026-03-08T16:00:00.000Z' },
      { interviewersByInterview: new Map(), jobInterviews: new Map([[602, { id: 602, name: 'Onsite Panel' }]]) },
    )!;
    const ivEvents = await persistInterviews([iv]);
    const fbEvents = await persistScorecards([scorecardToV1(sc, lookups())!]);
    const ivStep = ivEvents.events.find((e) => e.event_type === 'INTERVIEW_COMPLETED')!.metadata.gh_interview_id;
    expect(fbEvents.events[0].metadata.gh_interview_id).toBe(ivStep);
  });

  it('finds the step through the panel row when the kit gives none, and counts what it cannot place', () => {
    const l = lookups();
    l.kits.clear();
    l.interviewerByScorecard = new Map([[8001, { id: 9001, interview_id: 71, user_id: 301, scorecard_id: 8001 }]]);
    l.interviews = new Map([[71, { id: 71, job_interview_id: 602 }]]);
    const { rows, report } = scorecardsToV1([sc, { ...sc, id: 8002, candidate_rating: 'mixed' }], l);
    expect(rows[0].interview_step).toEqual({ id: 602, name: 'Onsite Panel' });
    expect(rows[1].interview_step).toBeNull();
    expect(rows[1].overall_recommendation).toBeNull();
    expect(report).toMatchObject({ step_from_interviewer_row: 1, step_missing: 1, rating_unmapped: 1 });
  });

  it('counts answers it cannot word-count instead of pretending they were empty', () => {
    const l = lookups();
    l.answersByScorecard!.set(8001, [{ id: 3, scorecard_id: 8001, answer: null, boolean_value: null, value: 12345 }]);
    expect(scorecardsToV1([sc], l).report).toMatchObject({ select_answer_not_counted: 1 });
    expect(scorecardsToV1([sc], { ...l, answersByScorecard: undefined }).report).toMatchObject({ answers_not_loaded: 1 });
  });

  it('fetches complete scorecards by updated_at, then kits, steps and answers by id', async () => {
    const gh = fakeGreenhouse((url) => {
      if (url.pathname === '/v3/interview_kits') return [{ id: 701, job_interview_id: 602 }];
      if (url.pathname === '/v3/job_interviews') return [{ id: 602, name: 'Onsite Panel' }];
      if (url.pathname === '/v3/scorecard_question_answers') return [{ id: 1, scorecard_id: 8001, answer: 'ok' }];
      return [];
    });
    await drain(fetchV3Scorecards(gh.session, { since: '2026-10-01T00:00:00.000Z' }));
    const first = gh.gets()[0].url;
    expect(first.searchParams.get('status')).toBe('complete');
    expect(first.searchParams.get('updated_at')).toBe('gte|2026-10-01T00:00:00.000Z');
    const l: ScorecardLookups = { kits: new Map(), jobInterviews: new Map() };
    await loadScorecardPageLookups(gh.session, [sc], l);
    expect(l.kits.get(701)?.job_interview_id).toBe(602);
    expect(l.jobInterviews.get(602)?.name).toBe('Onsite Panel');
    expect(l.answersByScorecard?.get(8001)).toEqual([{ id: 1, scorecard_id: 8001, answer: 'ok' }]);
    expect(gh.gets().some((c) => c.url.pathname === '/v3/interviewers')).toBe(false);
  });
});
