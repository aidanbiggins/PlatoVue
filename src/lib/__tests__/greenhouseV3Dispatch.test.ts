/**
 * @jest-environment node
 */
// Harvest v3 in greenhouse-backfill:
//   1. The pure rules (_shared/greenhouseV3Dispatch.ts): shadow request
//      parsing, shadow tables, the zero-offers rule.
//   2. The REAL backfill processors (lifted out of greenhouse-backfill/index.ts
//      by name, as the other greenhouse suites do) run against a fake
//      Greenhouse and a fake service-role client: every pass reads v3, a
//      delta pass asks for rows changed since its cursor, and a shadow run
//      writes ONLY gh_shadow_* tables and 'shadow:*' sync-state rows.
// Nothing reaches the network.
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import * as ts from 'typescript';
import { createV3Session } from '../../../supabase/functions/_shared/greenhouseV3';
import { classifyApplicationOutcome, ghEventRow, resolveCanonicalStage } from '../../../supabase/functions/_shared/greenhouse';
import { greenhouseJobEvidence, greenhouseJobEvidenceFingerprint } from '../../../supabase/functions/_shared/greenhouseJobEvidence';
import {
  LIVE_SYNC_TABLES,
  SHADOW_RESOURCES,
  SHADOW_RUN_RESOURCE,
  SHADOW_SYNC_TABLES,
  ZERO_OFFERS_ON_FULL_PASS,
  parseShadowRequest,
  shadowFetchSince,
  shadowStateResource,
  zeroOffersOnFullPass,
} from '../../../supabase/functions/_shared/greenhouseV3Dispatch';
import {
  fetchV3ApplicationPagesV1,
  fetchV3JobIdsWithChildChanges,
  fetchV3JobLookups,
  fetchV3JobPages,
  fetchV3JobPagesByIds,
  fetchV3OfferPagesV1,
  fetchV3OffersForApplicationsV1,
  fetchV3UserPages,
  startV3ApplicationPass,
} from '../../../supabase/functions/_shared/greenhouseV3Adapters/index';
import { runShadowSample } from '../../../supabase/functions/_shared/greenhouseV3Adapters/sample';
import { exactAcceptance, staleOfferEventIds } from '../../../supabase/functions/_shared/greenhouseOfferExact';
import { v3PresenceGreenhouse } from '../../../supabase/functions/_shared/greenhouseV3Adapters/presence';
import { runPresenceStep, type PresenceIO } from '../../../supabase/functions/_shared/greenhousePresence';

// ----- Harness -----------------------------------------------------------------

const ORG = 'org-1';
const T0 = '2026-09-01T00:00:00.000Z';
const CURSOR = '2026-10-01T00:00:00.000Z';

function fakeResponse(body: unknown, headers: Record<string, string> = {}): Response {
  const h = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status: 200,
    ok: true,
    headers: { forEach: (fn: (value: string, key: string) => void) => h.forEach((value, key) => fn(value, key)) },
    body: null,
    json: async () => body,
  } as unknown as Response;
}

/** A fake Harvest v3 answering GETs by path; records every GET. */
function fakeGreenhouse(route: (url: URL) => unknown[]) {
  const gets: URL[] = [];
  const session = createV3Session({ clientId: 'c', clientSecret: 's', subUserId: null }, {
    now: () => 1_000_000,
    sleep: async () => undefined,
    fetchImpl: async (url, init) => {
      if (url === 'https://auth.greenhouse.io/token') return fakeResponse({ token_type: 'Bearer', access_token: 't', expires_in: 3600 });
      expect(init.method).toBe('GET');
      const u = new URL(url);
      gets.push(u);
      return fakeResponse(route(u));
    },
  });
  return { session, gets, paths: () => gets.map((u) => u.pathname) };
}

interface Op { table: string; op: string; rows?: unknown[]; patch?: Record<string, unknown> }

/** Chainable stand-in for the service-role client. Reads return `data[table]`; every table touched is recorded. */
function fakeAdmin(data: Record<string, unknown[]> = {}) {
  const ops: Op[] = [];
  const from = (table: string) => {
    let op = 'select';
    let rows: unknown[] | undefined;
    const b: Record<string, unknown> = {};
    const chain = () => b;
    Object.assign(b, {
      select: chain, not: chain, order: chain, limit: chain, range: chain, eq: chain, in: chain, is: chain, like: chain, gte: chain,
      upsert: (r: unknown[]) => { op = 'upsert'; rows = r; ops.push({ table, op, rows: JSON.parse(JSON.stringify(r)) }); return b; },
      update: (patch: Record<string, unknown>) => { op = 'update'; ops.push({ table, op, patch }); return b; },
      delete: () => { op = 'delete'; ops.push({ table, op }); return b; },
      maybeSingle: async () => ({ data: (data[table] ?? [])[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        if (op === 'select') ops.push({ table, op });
        return Promise.resolve(op === 'upsert' ? { data: rows, error: null } : op === 'select' ? { data: data[table] ?? [], error: null } : { data: null, error: null }).then(resolve, reject);
      },
    });
    return b;
  };
  return { admin: { from }, ops };
}

/** Named declarations from greenhouse-backfill/index.ts, compiled and run with the given globals. */
function loadBackfill(names: string[], context: Record<string, unknown>): Record<string, any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const file = path.join(__dirname, '../../../supabase/functions/greenhouse-backfill/index.ts');
  const source = ts.createSourceFile('index.ts', fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const declares = (s: ts.Statement, n: string) =>
    ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name?.text === n)
    || (ts.isVariableStatement(s) && s.declarationList.declarations.some((d) => d.name.getText(source) === n));
  const missing = names.filter((n) => !source.statements.some((s) => declares(s, n)));
  if (missing.length) throw new Error(`greenhouse-backfill/index.ts no longer declares: ${missing.join(', ')}`);
  const picked = source.statements.filter((s) => names.some((n) => declares(s, n)));
  const js = ts.transpileModule(picked.map((s) => s.getText(source)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return vm.runInNewContext(`${js}\n({ ${names.join(', ')} })`, { console: { log() {}, warn() {} }, exports: {}, Date, Error, ...context });
}

/** Records gh_sync_state writes as [resource, patch]. */
function stateRecorder() {
  const calls: Array<[string, Record<string, unknown>]> = [];
  return { calls, upsertSyncState: async (_a: unknown, _o: string, resource: string, patch: Record<string, unknown>) => { calls.push([resource, { ...patch }]); } };
}

function v1Page<T>(rows: T[], nextUrl: string | null = null) {
  return { rows, nextUrl, requestId: null, rateLimit: { limit: null, remaining: null, reset: null }, status: 200, responseHeaders: {} };
}

const BASE_NAMES = ['processResource', 'PER_INVOCATION_BUDGET_MS', 'deltaCursorFrom', 'DELTA_OVERLAP_MS'];
const OPTS = { reqNumberSource: 'auto', fieldMapping: {} };

// =============================================================================
// 1. Pure rules
// =============================================================================

describe('dispatch rules', () => {
  it('parses a shadow request', () => {
    const now = Date.parse('2026-10-04T00:00:00.000Z');
    const all = parseShadowRequest({ resources: ['all'] }, now);
    expect(all).toEqual({ ok: true, request: { resources: [...SHADOW_RESOURCES], since: '2026-06-06T00:00:00.000Z', reset: false } });
    const some = parseShadowRequest({ resources: ['offers', 'users'], since: '2026-08-01T00:00:00Z', reset: true }, now);
    expect(some).toEqual({ ok: true, request: { resources: ['users', 'offers'], since: '2026-08-01T00:00:00.000Z', reset: true } });
    expect(parseShadowRequest({ resources: ['candidates'] }, now)).toMatchObject({ ok: false });
    expect(parseShadowRequest({ resources: [] }, now)).toMatchObject({ ok: false });
    expect(parseShadowRequest({ resources: ['users'], since: 'yesterday' }, now)).toMatchObject({ ok: false });
    expect(parseShadowRequest({ resources: ['users'], since: '2027-01-01' }, now)).toMatchObject({ ok: false });
    expect(parseShadowRequest('all', now)).toMatchObject({ ok: false });
  });

  it('parses a sample diagnostic on its own, and nothing else with it', () => {
    const now = Date.parse('2026-10-04T00:00:00.000Z');
    expect(parseShadowRequest({ sample: { resource: 'offers', ids: [900000110004, '900000111004', 900000110004] } }, now)).toEqual({
      ok: true,
      request: { resources: [], since: '', reset: false, sample: { resource: 'offers', ids: [900000110004, 900000111004] } },
    });
    expect(parseShadowRequest({ sample: { resource: 'offers', ids: [1] }, resources: ['offers'] }, now)).toMatchObject({ ok: false });
    expect(parseShadowRequest({ sample: { resource: 'offers', ids: [1] }, reset: true }, now)).toMatchObject({ ok: false });
    expect(parseShadowRequest({ sample: { resource: 'candidates', ids: [1] } }, now)).toMatchObject({ ok: false });
    expect(parseShadowRequest({ sample: { resource: 'jobs', ids: [] } }, now)).toMatchObject({ ok: false });
    expect(parseShadowRequest({ sample: { resource: 'jobs', ids: [-1] } }, now)).toMatchObject({ ok: false });
    expect(parseShadowRequest({ sample: { resource: 'jobs', ids: Array.from({ length: 51 }, (_, i) => i + 1) } }, now)).toMatchObject({ ok: false });
  });

  it('scopes shadow fetches: small resources and offers in full, activity by the window', () => {
    const since = '2026-06-06T00:00:00.000Z';
    for (const r of ['users', 'jobs', 'job_stages', 'job_posts', 'offers'] as const) expect(shadowFetchSince(r, since)).toBeNull();
    expect(shadowFetchSince('applications', since)).toBe(since);
    expect(shadowFetchSince('scheduled_interviews', since)).toBe('2026-05-07T00:00:00.000Z');
    expect(shadowFetchSince('scorecards', since)).toBe('2026-05-07T00:00:00.000Z');
    expect(shadowStateResource('users')).toBe('shadow:users');
  });

  it('shadow tables are a one-to-one copy of every table persist writes', () => {
    expect(Object.keys(SHADOW_SYNC_TABLES).sort()).toEqual(Object.keys(LIVE_SYNC_TABLES).sort());
    for (const [k, v] of Object.entries(SHADOW_SYNC_TABLES)) expect(v).toBe(`gh_shadow_${k}`);
  });

  it('zero offers is an error only on a full pass that saw none', () => {
    expect(zeroOffersOnFullPass({ deltaCursor: null, rowsSeenBefore: 0, v3RowsThisInvocation: 0 })).toBe(true);
    expect(zeroOffersOnFullPass({ deltaCursor: CURSOR, rowsSeenBefore: 0, v3RowsThisInvocation: 0 })).toBe(false);
    expect(zeroOffersOnFullPass({ deltaCursor: null, rowsSeenBefore: 500, v3RowsThisInvocation: 0 })).toBe(false);
    expect(zeroOffersOnFullPass({ deltaCursor: null, rowsSeenBefore: 0, v3RowsThisInvocation: 3 })).toBe(false);
  });
});

// =============================================================================
// 2. The real processors
// =============================================================================

const V3_USERS = [{ id: 7, name: 'Ada Recruiter', first_name: 'Ada', last_name: 'Recruiter', primary_email: 'ada@example.com', deactivated: false, created_at: T0, updated_at: T0 }];
const V1_USERS = [{ id: 7, name: 'Ada Recruiter', first_name: 'Ada', last_name: 'Recruiter', primary_email_address: 'ada@example.com', disabled: false, created_at: T0, updated_at: T0 }];

function usersRuntime() {
  const upserts: Array<{ table: string; rows: Array<Record<string, unknown>> }> = [];
  const state = stateRecorder();
  const fns = loadBackfill([...BASE_NAMES, 'processUsers', 'persistUsers', 'isHarvestServiceAccount'], {
    fetchV3UserPages,
    upsertSyncState: state.upsertSyncState,
    resilientUpsert: async (_a: unknown, table: string, rows: Array<Record<string, unknown>>) => { upserts.push({ table, rows: JSON.parse(JSON.stringify(rows)) }); },
  });
  return { ...fns, upserts, state };
}

describe('users through processResource', () => {
  it('reads v3 and writes the users rows the v1 payload wrote', async () => {
    const gh = fakeGreenhouse(() => V3_USERS);
    const viaV3 = usersRuntime();
    const result = await viaV3.processResource({}, ORG, 'users', null, Date.now(), OPTS, { v3: gh.session });
    expect(result.status).toBe('completed');
    expect(gh.paths()).toEqual(['/v3/users']);
    expect(viaV3.upserts.map((u) => u.table)).toEqual(['users']);
    expect(new Set(viaV3.state.calls.map(([r]) => r))).toEqual(new Set(['users']));
    expect(viaV3.state.calls[0][1]).toMatchObject({ status: 'running', api_version: 'v3' });

    const fromV1Shape = usersRuntime();
    await fromV1Shape.persistUsers({}, ORG, v1Page(V1_USERS));
    expect(viaV3.upserts).toEqual(fromV1Shape.upserts);
  });

  it('a delta pass asks only for rows changed since the cursor and stamps the next one', async () => {
    const gh = fakeGreenhouse(() => V3_USERS);
    const rt = usersRuntime();
    const state = { organization_id: ORG, resource: 'users', sync_mode: 'delta', status: 'paused', started_at: T0, last_activity_after: CURSOR };
    await rt.processResource({}, ORG, 'users', state, Date.now(), OPTS, { v3: gh.session });
    expect(gh.gets).toHaveLength(1);
    expect(gh.gets[0].pathname).toBe('/v3/users');
    expect(Object.fromEntries(gh.gets[0].searchParams)).toEqual({ per_page: '500', updated_at: `gte|${CURSOR}` });
    const done = rt.state.calls.find(([, p]) => p.status === 'completed')!;
    expect(done[1].last_activity_after).toBe('2026-08-31T23:45:00.000Z'); // pass start minus the 15-minute overlap
  });
});

// ----- Jobs: child-change re-pull on a v3 delta pass ----------------------------

const PERSIST_JOBS_NAMES = [
  'persistJobs', 'countMeaningfulJobChanges', 'JOB_VISIBLE_FIELDS', 'ghIdOrFallback', 'resolveFunction', 'resolveOptional', 'resolveRegion',
  'REGION_VALUES', 'sourceValue', 'firstName', 'normKey', 'customFieldValue', 'customFieldMoney', 'moneyFromRule', 'compBand', 'resolveReqNumber',
];

describe('jobs: v3 delta pass', () => {
  it('also re-pulls jobs whose owners, hiring managers or openings changed since the cursor', async () => {
    const gh = fakeGreenhouse((u) => {
      if (u.pathname === '/v3/jobs') return u.searchParams.get('ids') === '4' ? [{ id: 4, name: 'Engineer', status: 'open', opened_at: T0, office_ids: [], custom_fields: {} }] : [];
      if (u.pathname === '/v3/job_owners' && u.searchParams.get('updated_at')) return [{ id: 1, job_id: 4 }];
      if (u.pathname === '/v3/job_owners') return [{ id: 1, job_id: 4, user_id: 22, type: 'recruiter', responsible: true }];
      return [];
    });
    const upserts: Array<{ table: string; rows: Array<Record<string, unknown>> }> = [];
    const state = stateRecorder();
    const { admin } = fakeAdmin();
    const { processJobs } = loadBackfill(['processJobs', 'PER_INVOCATION_BUDGET_MS', 'deltaCursorFrom', 'DELTA_OVERLAP_MS', ...PERSIST_JOBS_NAMES], {
      fetchV3JobLookups, fetchV3JobPages, fetchV3JobIdsWithChildChanges, fetchV3JobPagesByIds,
      greenhouseJobEvidence, greenhouseJobEvidenceFingerprint,
      upsertSyncState: state.upsertSyncState,
      resilientUpsert: async (_a: unknown, table: string, rows: Array<Record<string, unknown>>) => { upserts.push({ table, rows: JSON.parse(JSON.stringify(rows)) }); },
    });
    const result = await processJobs(admin, ORG, { last_activity_after: CURSOR, started_at: T0 }, Date.now(), OPTS, { v3: gh.session });
    expect(result.status).toBe('completed');
    const childChecks = gh.gets.filter((u) => u.searchParams.get('updated_at') === `gte|${CURSOR}`).map((u) => u.pathname);
    expect(childChecks).toEqual(expect.arrayContaining(['/v3/jobs', '/v3/job_owners', '/v3/job_hiring_managers', '/v3/openings']));
    expect(upserts).toHaveLength(1);
    expect(upserts[0]).toMatchObject({ table: 'requisitions', rows: [{ req_id: 'gh-job-4', recruiter_id: 'gh-recruiter-22' }] });
  });
});

// ----- Applications + offers in a shadow run ------------------------------------

const V3_APPLICATIONS = [
  // Rejected: v3 nulls the stage id; the last stage comes from /v3/application_stages.
  { id: 101, candidate_id: 9001, job_id: 7, created_at: '2026-08-01T10:00:00.000Z', last_activity_at: '2026-09-20T10:00:00.000Z', rejected_at: '2026-09-20T10:00:00.000Z', status: 'rejected', job_interview_stage_id: null, stage_name: null, rejection_reason_id: 31, source_id: 11, referrer_id: null, prospect: false },
  { id: 102, candidate_id: 9002, job_id: 7, created_at: '2026-09-02T10:00:00.000Z', last_activity_at: '2026-09-25T10:00:00.000Z', rejected_at: null, status: 'in_process', job_interview_stage_id: 502, stage_name: 'Onsite', rejection_reason_id: null, source_id: 11, referrer_id: null, prospect: false },
];

function shadowGreenhouse(offers: unknown[]) {
  return fakeGreenhouse((u) => {
    switch (u.pathname) {
      case '/v3/sources': return [{ id: 11, name: 'LinkedIn', type: { id: 3, name: 'Prospecting' } }];
      case '/v3/rejection_reasons': return [{ id: 31, name: 'Lacking skills', type: { id: 1, key: 'WE_REJECTED_THEM', name: 'We rejected them' } }];
      case '/v3/applications': return V3_APPLICATIONS;
      case '/v3/application_stages': return [
        { application_id: 101, job_interview_stage_id: 500, entered_at: '2026-08-01T10:00:00.000Z', current: false },
        { application_id: 101, job_interview_stage_id: 501, entered_at: '2026-08-10T10:00:00.000Z', current: true },
      ];
      case '/v3/job_interview_stages': return [{ id: 501, job_id: 7, name: 'Recruiter Phone Screen' }];
      case '/v3/offers': return offers;
      default: return [];
    }
  });
}

function shadowRuntime(data: Record<string, unknown[]>) {
  const { admin, ops } = fakeAdmin(data);
  const state = stateRecorder();
  const writes: Array<{ table: string; rows: Array<Record<string, unknown>> }> = [];
  const fns = loadBackfill([
    ...BASE_NAMES, 'processApplications', 'persistApplications', 'loadStageMapping', 'loadStageNameMapping', 'logV3Differences',
    'processOffers', 'persistOffers', 'offerWasDeclined', 'customKeyFor', 'offerText', 'offerNumber', 'yesNo', 'customFieldMoney',
    'moneyFromRule', 'normKey', 'customFieldValue', 'OFFER_TERM_DEFAULT_KEYS', 'OFFER_EXPIRY_KEYS', 'offerExpiry',
  ], {
    startV3ApplicationPass, fetchV3ApplicationPagesV1, fetchV3OfferPagesV1, fetchV3OffersForApplicationsV1, exactAcceptance, staleOfferEventIds,
    resolveCanonicalStage, classifyApplicationOutcome, eventRow: ghEventRow,
    zeroOffersOnFullPass, ZERO_OFFERS_ON_FULL_PASS,
    upsertSyncState: state.upsertSyncState,
    resilientUpsert: async (_a: unknown, table: string, rows: Array<Record<string, unknown>>) => { writes.push({ table, rows: JSON.parse(JSON.stringify(rows)) }); },
  });
  return { ...fns, admin, ops, state, writes };
}

describe('shadow run routing', () => {
  const shadowRun = (resource: string) => ({ v3: null as unknown, tables: SHADOW_SYNC_TABLES, stateResource: shadowStateResource(resource as never), shadow: true });

  it('applications and offers write only gh_shadow_* tables and shadow:* state rows', async () => {
    const gh = shadowGreenhouse([{ id: 1, application_id: 101, version: 1, status: 'Accepted', sent_on: '2026-09-10', starts_on: '2026-10-15', resolved_at: '2026-09-12T15:00:00.000Z', custom_fields: {} }]);
    const rt = shadowRuntime({
      gh_stage_mapping: [
        { gh_stage_id: '501', gh_stage_name: 'Recruiter Phone Screen', canonical_stage: 'SCREEN' },
        { gh_stage_id: '502', gh_stage_name: 'Onsite', canonical_stage: 'ONSITE' },
      ],
      gh_shadow_candidates: [{ candidate_id: 'gh-app-101', req_id: 'gh-job-7', disposition: 'Rejected' }],
    });
    const apps = await rt.processResource(rt.admin, ORG, 'applications', { last_activity_after: CURSOR }, Date.now(), OPTS, { ...shadowRun('applications'), v3: gh.session });
    expect(apps.status).toBe('completed');
    const offers = await rt.processResource(rt.admin, ORG, 'offers', null, Date.now(), OPTS, { ...shadowRun('offers'), v3: gh.session });
    expect(offers.status).toBe('completed');

    // Writes: shadow tables only.
    const written = new Set([...rt.writes.map((w) => w.table), ...rt.ops.filter((o) => o.op !== 'select').map((o) => o.table)]);
    expect([...written].sort()).toEqual(['gh_shadow_candidates', 'gh_shadow_events']);
    // Reads: org config from the live mapping; its own rows from the shadow.
    const read = new Set(rt.ops.filter((o) => o.op === 'select').map((o) => o.table));
    expect(read.has('gh_stage_mapping')).toBe(true);
    expect(read.has('gh_shadow_candidates')).toBe(true);
    expect(read.has('candidates')).toBe(false);
    expect(read.has('events')).toBe(false);
    // State: shadow rows only.
    expect(new Set(rt.state.calls.map(([r]) => r))).toEqual(new Set(['shadow:applications', 'shadow:offers']));

    // Open question 4: the rejected application keeps the stage it was rejected in.
    const cands = rt.writes.find((w) => w.table === 'gh_shadow_candidates')!.rows;
    expect(cands.find((c) => c.candidate_id === 'gh-app-101')).toMatchObject({ current_stage: 'SCREEN', disposition: 'Rejected', source_type: 'Prospecting' });
    expect(cands.find((c) => c.candidate_id === 'gh-app-102')).toMatchObject({ current_stage: 'ONSITE', raw_status: 'active' });
    expect(gh.gets.find((u) => u.pathname === '/v3/application_stages')!.searchParams.get('application_ids')).toBe('101');
    // Offers: date-only sent_on keeps the OFFER_EXTENDED id midnight-UTC.
    const offerEvents = rt.writes.filter((w) => w.table === 'gh_shadow_events').flatMap((w) => w.rows).filter((e) => String(e.event_type).startsWith('OFFER'));
    expect(offerEvents.map((e) => e.event_type).sort()).toEqual(['OFFER_ACCEPTED', 'OFFER_EXTENDED']);
    expect(offerEvents.find((e) => e.event_type === 'OFFER_EXTENDED')!.event_at).toBe('2026-09-10');
  });

  it('zero offers on a full v3 pass fails loudly instead of writing no hires', async () => {
    const gh = shadowGreenhouse([]);
    const rt = shadowRuntime({});
    await expect(rt.processOffers(rt.admin, ORG, null, Date.now(), {}, { ...shadowRun('offers'), v3: gh.session })).rejects.toThrow(ZERO_OFFERS_ON_FULL_PASS);
    expect(rt.state.calls.some(([, p]) => p.status === 'completed')).toBe(false);
  });

  it('zero offers on a delta pass is just a quiet window', async () => {
    const gh = shadowGreenhouse([]);
    const rt = shadowRuntime({});
    const result = await rt.processOffers(rt.admin, ORG, { last_activity_after: CURSOR }, Date.now(), {}, { v3: gh.session });
    expect(result.status).toBe('completed');
    expect(gh.gets[0].searchParams.get('updated_at')).toBe(`gte|${CURSOR}`);
  });

  it('never learns interview steps from Greenhouse in a shadow run (that writes live config)', () => {
    const { InterviewStepStages } = loadBackfill(['InterviewStepStages', 'MAX_JOB_STAGE_LOOKUPS'], {});
    expect(new InterviewStepStages({}, ORG, {}).canLearn()).toBe(true);
    expect(new InterviewStepStages({}, ORG, {}, false).canLearn()).toBe(false);
  });
});

// ----- runShadow: ordering, reset, window ----------------------------------------

describe('runShadow', () => {
  function runtime(stateRows: Record<string, Record<string, unknown>>, results: Record<string, string>) {
    const { admin, ops } = fakeAdmin();
    const state = stateRecorder();
    const processed: Array<{ resource: string; run: Record<string, unknown>; state: Record<string, unknown> }> = [];
    const { runShadow } = loadBackfill(['runShadow', 'SHADOW_TABLE_NAMES', 'PER_INVOCATION_BUDGET_MS'], {
      SHADOW_SYNC_TABLES, SHADOW_RUN_RESOURCE, shadowStateResource, shadowFetchSince,
      HarvestV3CursorRejected: class extends Error {}, HarvestError: class extends Error {},
      loadSyncState: async (_a: unknown, _o: string, key: string) => stateRows[key] ?? null,
      upsertSyncState: state.upsertSyncState,
      processResource: async (_a: unknown, _o: string, resource: string, st: Record<string, unknown>, _s: number, _opts: unknown, run: Record<string, unknown>) => {
        processed.push({ resource, run, state: st });
        return { rows_persisted: 1, status: results[resource] ?? 'completed' };
      },
    });
    return { runShadow, admin, ops, state, processed };
  }

  const request = { resources: ['users', 'jobs', 'job_posts', 'applications'], since: '2026-06-06T00:00:00.000Z', reset: false };
  const SESSION = { fake: 'session' };

  it('runs resources in order with shadow tables and state rows, and stops at the first that has not completed', async () => {
    const rt = runtime({ 'shadow:users': { status: 'completed', rows_persisted: 10 } }, { jobs: 'paused' });
    const out = await rt.runShadow(rt.admin, SESSION, ORG, request, OPTS, Date.now());
    expect(out.httpStatus).toBe(200);
    expect(out.body).toMatchObject({ shadow: true, done: false, since: '2026-06-06T00:00:00.000Z' });
    expect(rt.processed.map((p) => p.resource)).toEqual(['jobs']);
    expect(rt.processed[0].run).toMatchObject({ v3: SESSION, tables: SHADOW_SYNC_TABLES, stateResource: 'shadow:jobs', shadow: true });
    expect(rt.state.calls.map(([r]) => r).every((r) => r.startsWith('shadow:'))).toBe(true);
    expect(rt.ops.filter((o) => o.op !== 'select')).toEqual([]);
  });

  it('starts activity resources at the window and records the window once', async () => {
    const rt = runtime({}, {});
    const out = await rt.runShadow(rt.admin, SESSION, ORG, request, OPTS, Date.now());
    expect(out.body).toMatchObject({ done: true });
    expect(rt.processed.find((p) => p.resource === 'applications')!.state).toMatchObject({ last_activity_after: '2026-06-06T00:00:00.000Z', sync_mode: 'delta' });
    expect(rt.processed.find((p) => p.resource === 'jobs')!.state).toMatchObject({ last_activity_after: null, sync_mode: 'full' });
    expect(rt.state.calls.filter(([r]) => r === SHADOW_RUN_RESOURCE).map(([, p]) => p.status)).toEqual(['running', 'completed']);
    expect(rt.state.calls.find(([r]) => r === SHADOW_RUN_RESOURCE)![1]).toMatchObject({ last_activity_after: '2026-06-06T00:00:00.000Z' });
  });

  it('a run in flight keeps its stored window', async () => {
    const rt = runtime({ [SHADOW_RUN_RESOURCE]: { last_activity_after: '2026-05-01T00:00:00.000Z' } }, {});
    const out = await rt.runShadow(rt.admin, SESSION, ORG, { ...request, since: '2026-07-01T00:00:00.000Z' }, OPTS, Date.now());
    expect(out.body).toMatchObject({ since: '2026-05-01T00:00:00.000Z' });
  });

  it('reset deletes only shadow tables and shadow state rows', async () => {
    const rt = runtime({}, {});
    await rt.runShadow(rt.admin, SESSION, ORG, { ...request, reset: true }, OPTS, Date.now());
    const deleted = rt.ops.filter((o) => o.op === 'delete').map((o) => o.table);
    expect(deleted.filter((t) => t !== 'gh_sync_state').sort()).toEqual(Object.values(SHADOW_SYNC_TABLES).sort());
    expect(deleted.every((t) => t.startsWith('gh_shadow_') || t === 'gh_sync_state')).toBe(true);
  });
});

// =============================================================================
// shadow.sample: the redacted diagnostic
// =============================================================================

describe('shadow sample (read-only, redacted)', () => {
  it('returns offer custom fields as label, type, derived v1 key and only non-personal values', async () => {
    const gh = fakeGreenhouse((u) => (u.pathname === '/v3/offers' ? [{
      id: 5, application_id: 900000110004, version: 1, status: 'Accepted', sent_on: '2026-09-01', starts_on: null,
      resolved_at: '2026-09-08T12:00:00.000Z', created_at: 'c', updated_at: 'u', candidate_note: 'free text',
      custom_fields: {
        annual_salary: { name: 'Compensation', type: 'currency', value: { value: '150000.0', unit: 'USD', frequency: 'Annually', rationale: 'Matches what Somebody Else earns' } },
        'expire_date_offer_1700000003.0000003': { name: 'Expire Date', type: 'date', value: '2026-09-10' },
        employee_id: { name: 'Employee ID', type: 'short_text', value: 'E-12345' },
        direct_supervisor: { name: 'Direct Supervisor', type: 'user', value: { id: 9, name: 'Somebody', email: 'x@y' } },
        flat: 'loose',
      },
    }] : []));
    const out = await runShadowSample(gh.session, { resource: 'offers', ids: [900000110004, 1] });
    expect(gh.gets.map((u) => [u.pathname, u.searchParams.get('application_ids')])).toEqual([['/v3/offers', '900000110004,1']]);
    const offer = (out.offers as Array<Record<string, any>>)[0]; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(offer).toMatchObject({ id: 5, status: 'Accepted', sent_on: '2026-09-01', resolved_at: '2026-09-08T12:00:00.000Z' });
    expect(offer).not.toHaveProperty('candidate_note');
    expect(offer._keys).toContain('candidate_note');
    // Currency values carry free text (rationale): only amount, unit and frequency come back.
    expect(offer.custom_fields.annual_salary).toMatchObject({
      name: 'Compensation', v1_key: 'compensation',
      value: { value: '150000.0', unit: 'USD', frequency: 'Annually', rationale: { redacted: { type: 'string', length: 32 } } },
    });
    expect(offer.custom_fields['expire_date_offer_1700000003.0000003']).toMatchObject({ v1_key: 'expire_date', value: '2026-09-10' });
    expect(offer.custom_fields.employee_id).toEqual({ keyed: true, name: 'Employee ID', type: 'short_text', v1_key: 'employee_id', value_shape: { type: 'string', length: 7 }, entry_keys: ['name', 'type', 'value'] });
    expect(offer.custom_fields.direct_supervisor).not.toHaveProperty('value');
    expect(offer.custom_fields.flat).toEqual({ keyed: false, value_shape: { type: 'string', length: 5 } });
    expect(JSON.stringify(out)).not.toMatch(/E-12345|Somebody|x@y|free text|loose|earns/);
    expect(out.not_returned).toEqual([1]);
  });

  it('reads interviews with their panels, scorecards with every timestamp, applications with stage history, jobs with owners', async () => {
    const gh = fakeGreenhouse((u) => {
      if (u.pathname === '/v3/interviews') return [{ id: 7, application_id: 2, status: 'complete', starts_at: 's', ends_at: null, external_event_id: 'abc', location: 'Room 1' }];
      if (u.pathname === '/v3/interviewers') return [{ id: 70, interview_id: 7, user_id: 3, scorecard_id: 4, email: 'p@x' }];
      if (u.pathname === '/v3/scorecards') return [{ id: 4, application_id: 2, status: 'complete', created_at: 'c', submitted_at: 's', notes: 'secret' }];
      if (u.pathname === '/v3/applications') return [{ id: 2, status: 'rejected', job_interview_stage_id: null, stage_name: null }];
      if (u.pathname === '/v3/application_stages') return [{ id: 21, application_id: 2, job_interview_stage_id: 11, entered_at: null, exited_at: null, current: false }];
      if (u.pathname === '/v3/job_interview_stages') return [{ id: 11, job_id: 9, name: 'Hiring Manager Review' }];
      if (u.pathname === '/v3/job_owners') return [{ id: 2, job_id: 9, user_id: 5, type: 'recruiter', responsible: false }, { id: 1, job_id: 9, user_id: 6, type: 'recruiter', responsible: true }];
      if (u.pathname === '/v3/job_hiring_managers') return [{ id: 3, job_id: 9, user_id: 8, created_at: 'c' }];
      return [];
    });
    const iv = await runShadowSample(gh.session, { resource: 'interviews', ids: [7] });
    expect(iv.interviews).toEqual([expect.objectContaining({ id: 7, ends_at: null, has_external_event_id: true })]);
    expect(JSON.stringify(iv)).not.toMatch(/Room 1|p@x|"abc"/);
    const sc = await runShadowSample(gh.session, { resource: 'scorecards', ids: [4] });
    expect(sc.scorecards).toEqual([expect.objectContaining({ created_at: 'c', submitted_at: 's' })]);
    expect(JSON.stringify(sc)).not.toMatch(/secret/);
    const ap = await runShadowSample(gh.session, { resource: 'applications', ids: [2] });
    expect(ap.application_stages).toEqual([expect.objectContaining({ id: 21, job_interview_stage_id: 11, entered_at: null })]);
    expect(ap.stage_definitions).toEqual([expect.objectContaining({ id: 11, name: 'Hiring Manager Review' })]);
    const jobs = await runShadowSample(gh.session, { resource: 'jobs', ids: [9, 10] });
    expect((jobs.job_owners as Array<{ id: number }>).map((r) => r.id)).toEqual([1, 2]);
    expect(jobs.not_returned).toEqual([10]);
    expect(new Set(gh.gets.map((u) => u.hostname))).toEqual(new Set(['harvest.greenhouse.io']));
  });
});

// =============================================================================
// Presence sweep on Harvest v3
// =============================================================================

describe('presence sweep on v3', () => {
  /** A fake v3 with two pages of ids and a per-id lookup; records every GET. */
  function fakeV3Applications(pages: number[][], existing: Set<number>) {
    const gets: URL[] = [];
    const session = createV3Session({ clientId: 'c', clientSecret: 's', subUserId: null }, {
      now: () => 1_000_000,
      sleep: async () => undefined,
      fetchImpl: async (url, init) => {
        if (url === 'https://auth.greenhouse.io/token') return fakeResponse({ token_type: 'Bearer', access_token: 't', expires_in: 3600 });
        expect(init.method).toBe('GET');
        const u = new URL(url);
        gets.push(u);
        const ids = u.searchParams.get('ids');
        if (ids) return fakeResponse(ids.split(',').map(Number).filter((id) => existing.has(id)).map((id) => ({ id })));
        const n = Number(u.searchParams.get('cursor') ?? 0);
        const next = n + 1 < pages.length ? { link: `<https://harvest.greenhouse.io/v3/applications?cursor=${n + 1}>; rel="next"` } : {};
        return fakeResponse(pages[n].map((id) => ({ id, status: 'active' })), next);
      },
    });
    return { session, gets };
  }

  it('walks /v3/applications ids only (every status, prospects included) and follows the cursor alone', async () => {
    const gh = fakeV3Applications([[1, 2], [3]], new Set());
    const io = v3PresenceGreenhouse(gh.session);
    const first = await io.listPage(null);
    expect(first.ids).toEqual([1, 2]);
    expect(gh.gets[0].pathname).toBe('/v3/applications');
    expect(Object.fromEntries(gh.gets[0].searchParams)).toEqual({ per_page: '500', fields: 'id' });
    const second = await io.listPage(first.nextUrl);
    expect(second).toEqual({ ids: [3], nextUrl: null });
    expect(Object.fromEntries(gh.gets[1].searchParams)).toEqual({ cursor: '1' });
  });

  it('calls an application gone only when an ids lookup answers without it', async () => {
    const gh = fakeV3Applications([[]], new Set([7]));
    const io = v3PresenceGreenhouse(gh.session);
    expect(await io.applicationExists(7)).toBe(true);
    expect(await io.applicationExists(8)).toBe(false);
    expect(Object.fromEntries(gh.gets[1].searchParams)).toEqual({ ids: '8', fields: 'id' });
  });

  it('runs a whole sweep on v3 and marks only the unseen application v3 does not return', async () => {
    const gh = fakeV3Applications([[1, 2], [3]], new Set([1, 2, 3, 4]));
    const seen = new Set<number>();
    const marked: string[] = [];
    const db = ['gh-app-1', 'gh-app-2', 'gh-app-3', 'gh-app-4', 'gh-app-5'];
    const io: PresenceIO = {
      ...v3PresenceGreenhouse(gh.session),
      clearSeen: async () => seen.clear(),
      recordSeen: async (_s, _c, ids) => { ids.forEach((id) => seen.add(id)); },
      pending: async () => {
        const ids = db.filter((c) => !seen.has(Number(c.slice(7))) && !marked.includes(c));
        return { total: 1000, pending: ids.length, marked: marked.length, ids };
      },
      mark: async (ids) => { marked.push(...ids); return ids.length; },
      finish: async () => 0,
      save: async () => undefined,
    };
    const result = await runPresenceStep(io, null, { now: () => Date.parse('2026-10-05T00:00:00Z'), outOfTime: () => false });
    expect(result).toMatchObject({ status: 'completed', marked: 1 });
    expect(marked).toEqual(['gh-app-5']); // 4 was missed by the walk but v3 still has it
    expect(gh.gets.every((u) => u.hostname === 'harvest.greenhouse.io' && u.pathname === '/v3/applications')).toBe(true);
  });
});
