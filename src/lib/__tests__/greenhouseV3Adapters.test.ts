/**
 * @jest-environment node
 */
// Harvest v3 → v1-shape adapters (supabase/functions/_shared/greenhouseV3Adapters).
//
// Two kinds of check:
//   1. Fetch: each adapter asks v3 for the right endpoint, filters and
//      cursor, through a fake Greenhouse (nothing reaches the network).
//   2. Parity: the backfill's REAL persist functions, pulled out of
//      greenhouse-backfill/index.ts by name (the scripts/test-greenhouse-*
//      pattern), run once on a v1 page and once on the adapter's output for
//      the same Greenhouse objects. The rows they would write must match.
// Fixtures follow the v3 reference examples (harvestdocs.greenhouse.io,
// get_v3-*) and the v1 shapes the persist code reads.
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import * as ts from 'typescript';
import { createV3Session, type V3Credentials } from '../../../supabase/functions/_shared/greenhouseV3';
import { mapStageName } from '../../../supabase/functions/_shared/greenhouse';
import { greenhouseJobEvidence, greenhouseJobEvidenceFingerprint } from '../../../supabase/functions/_shared/greenhouseJobEvidence';
import { interviewStepRows } from '../../../supabase/functions/_shared/greenhouseInterviewStage';
import { normalizeName } from '../../../supabase/functions/_shared/candidateNames';
import {
  JOB_CHILDREN_BY_ID_MAX,
  candidateNameToV1,
  customFieldsToV1,
  departmentsToV1,
  fetchV3CandidateNamePages,
  fetchV3JobIdsWithChildChanges,
  fetchV3JobPages,
  fetchV3JobPagesByIds,
  fetchV3JobStagePages,
  fetchV3LiveJobPostPages,
  fetchV3SourcePages,
  fetchV3UserPages,
  idParity,
  jobPostToV1,
  jobStagesToV1,
  jobsToV1,
  officesToV1,
  sourceToV1,
  sourceTypeMapFromV3,
  userToV1,
  v1CustomFieldKey,
  type JobChildren,
  type JobLookups,
  type V3Job,
} from '../../../supabase/functions/_shared/greenhouseV3Adapters/index';

// ----- Harness ---------------------------------------------------------------

const CREDS: V3Credentials = { clientId: 'client-123', clientSecret: 'secret', subUserId: null };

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

type Route = (url: URL) => { body: unknown[]; next?: string };

/** A fake Greenhouse that answers GETs by path; records every GET URL. */
function fakeGreenhouse(route: Route) {
  const gets: URL[] = [];
  const session = createV3Session(CREDS, {
    now: () => 1_000_000,
    sleep: async () => undefined,
    fetchImpl: async (url, init) => {
      if (url === 'https://auth.greenhouse.io/token') return fakeResponse({ token_type: 'Bearer', access_token: 'tok', expires_in: 3600 });
      expect(init.method).toBe('GET');
      const u = new URL(url);
      gets.push(u);
      const reply = route(u);
      return fakeResponse(reply.body, reply.next ? { link: `<${reply.next}>; rel="next"` } : {});
    },
  });
  return { session, gets, paths: () => gets.map((u) => u.pathname) };
}

function query(u: URL): Record<string, string> {
  return Object.fromEntries(u.searchParams.entries());
}

async function collect<T>(gen: AsyncGenerator<{ rows: T[]; nextUrl: string | null }>): Promise<Array<{ rows: T[]; nextUrl: string | null }>> {
  const out: Array<{ rows: T[]; nextUrl: string | null }> = [];
  for await (const page of gen) out.push(page);
  return out;
}

function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

/** Named functions/consts from greenhouse-backfill/index.ts, compiled and run with the given globals. */
function loadBackfill(names: string[], context: Record<string, unknown>): Record<string, any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const file = path.join(__dirname, '../../../supabase/functions/greenhouse-backfill/index.ts');
  const source = ts.createSourceFile('index.ts', fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const declares = (s: ts.Statement, n: string) =>
    (ts.isFunctionDeclaration(s) && s.name?.text === n)
    || (ts.isVariableStatement(s) && s.declarationList.declarations.some((d) => d.name.getText(source) === n));
  const missing = names.filter((n) => !source.statements.some((s) => declares(s, n)));
  if (missing.length) throw new Error(`greenhouse-backfill/index.ts no longer declares: ${missing.join(', ')}`);
  const picked = source.statements.filter((s) => names.some((n) => declares(s, n)));
  const js = ts.transpileModule(picked.map((s) => s.getText(source)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return vm.runInNewContext(`${js}\n({ ${names.join(', ')} })`, { console: { log() {}, warn() {} }, exports: {}, ...context });
}

interface Write { table: string; op: string; rows?: unknown[]; patch?: Record<string, unknown>; filters: Array<[string, unknown]> }

/** Chainable stand-in for the service-role client: reads return `data[table]`, writes are recorded. */
function fakeAdmin(data: Record<string, unknown[]> = {}) {
  const writes: Write[] = [];
  const from = (table: string) => {
    const filters: Array<[string, unknown]> = [];
    let op = 'select';
    let rows: unknown[] | undefined;
    const b: Record<string, unknown> = {};
    const chain = () => b;
    Object.assign(b, {
      select: chain, not: chain, order: chain, limit: chain, range: chain,
      eq: (k: string, v: unknown) => { filters.push([k, v]); return b; },
      in: (k: string, v: unknown) => { filters.push([k, v]); return b; },
      upsert: (r: unknown[]) => { op = 'upsert'; rows = r; writes.push({ table, op, rows: r, filters }); return b; },
      update: (patch: Record<string, unknown>) => { op = 'update'; writes.push({ table, op, patch, filters }); return b; },
      delete: () => { op = 'delete'; writes.push({ table, op, filters }); return b; },
      maybeSingle: async () => ({ data: (data[table] ?? [])[0] ?? null, error: null }),
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve(op === 'upsert' ? { data: rows, error: null } : op === 'select' ? { data: data[table] ?? [], error: null } : { data: null, error: null }).then(resolve, reject),
    });
    return b;
  };
  return { admin: { from }, writes };
}

function pagesOf<T>(...pages: T[][]) {
  return pages.map((rows, i) => ({ rows, nextUrl: i < pages.length - 1 ? `https://harvest.greenhouse.io/v1/x?page=${i + 2}` : null, requestId: null, rateLimit: { limit: null, remaining: null, reset: null }, status: 200, responseHeaders: {} }));
}

function generatorOf<T>(pages: T[]) {
  return () => (async function* () { for (const p of pages) yield p; })();
}

const T0 = '2024-01-01T00:00:00.000Z';
const T1 = '2024-02-01T00:00:00.000Z';

// ----- Custom fields ---------------------------------------------------------

describe('customFieldsToV1', () => {
  it('flattens {name,type,value} to the value, keyed by the slug of the display name', () => {
    const out = customFieldsToV1({
      business_unit: { name: 'Business Unit', type: 'single_select', value: 'BETA' },
      seniority: { name: 'Level', type: 'single_select', value: 'M3 - Manager' },
      multi_select: { name: 'Multi-Select', type: 'multi_select', value: ['A', 'B'] },
      custom_field_13: { name: 'Custom Field 13', type: 'short_text', value: null },
      remote: { name: 'Remote OK', type: 'yes_no', value: true },
    });
    expect(out).toEqual({ business_unit: 'BETA', level: 'M3 - Manager', multi_select: ['A', 'B'], custom_field_13: null, remote_ok: true });
  });

  it('never returns the field label as the value (the business_unit trap)', () => {
    expect(customFieldsToV1({ business_unit: { name: 'Business Unit', type: 'single_select', value: null } })).toEqual({ business_unit: null });
  });

  it('normalizes currency to v1 {value, unit} whether v3 sends value or amount', () => {
    expect(customFieldsToV1({ budget: { name: 'Budget', type: 'currency', value: { amount: 150000, unit: 'USD' } } })).toEqual({ budget: { value: 150000, unit: 'USD' } });
    expect(customFieldsToV1({ budget: { name: 'Budget', type: 'currency', value: { value: '90000', unit: 'EUR' } } })).toEqual({ budget: { value: '90000', unit: 'EUR' } });
  });

  it('unwraps select options sent as objects; leaves ranges and unknown types alone', () => {
    expect(customFieldsToV1({
      cc: { name: 'Cost Center', type: 'single_select', value: { id: 9, name: 'Finance' } },
      ms: { name: 'Tags', type: 'multi_select', value: [{ id: 1, name: 'x' }, 'y'] },
      range: { name: 'Salary Range', type: 'currency_range', value: { min_value: 1, max_value: 2, unit: 'USD' } },
    })).toEqual({ cost_center: 'Finance', tags: ['x', 'y'], salary_range: { min_value: 1, max_value: 2, unit: 'USD' } });
  });

  it('keeps the first non-null value on a key collision, and tolerates empty or flat input', () => {
    expect(customFieldsToV1({ a: { name: 'Region', type: 'short_text', value: null }, b: { name: 'region', type: 'short_text', value: 'EMEA' } })).toEqual({ region: 'EMEA' });
    expect(customFieldsToV1(null)).toEqual({});
    expect(customFieldsToV1({ already_flat: 'x' })).toEqual({ already_flat: 'x' });
  });

  it('slugs the display name the way v1 keyed custom_fields: one underscore per space or hyphen, other punctuation kept', () => {
    expect(v1CustomFieldKey(' Cost Center ')).toBe('cost_center');
    expect(v1CustomFieldKey('Multi-Select')).toBe('multi_select');
    // Keys stored from real v1 payloads.
    expect(v1CustomFieldKey('Cost - Center')).toBe('cost___center');
    expect(v1CustomFieldKey('End Date - Contract')).toBe('end_date___contract');
    expect(v1CustomFieldKey('Start? Date')).toBe('start?_date');
    expect(v1CustomFieldKey('New Hire (Executive) - Time Based Equity Amount')).toBe('new_hire_(executive)___time_based_equity_amount');
  });
});

// ----- Users -----------------------------------------------------------------

const V3_USERS = [
  { id: 1, first_name: 'Admin', last_name: 'User', job_title: null, agency_id: null, created_at: T0, updated_at: T0, primary_email: 'bob_johnson723@localhost.com', name: 'Admin User', deactivated: false, site_admin: true, employee_id: null, linked_candidate_ids: [], office_ids: [], department_ids: [], interviewer_tags: [], emails: ['bob_johnson723@localhost.com'], custom_fields: {} },
  { id: 2, first_name: 'Admin', last_name: 'Sample', job_title: null, agency_id: 1, created_at: '2023-12-30T12:30:30.000Z', updated_at: '2023-12-30T12:30:30.000Z', primary_email: 'sample@example.com', name: 'Admin Sample', deactivated: true, site_admin: false, employee_id: 'current_emp1', linked_candidate_ids: [1], office_ids: [1], department_ids: [1], interviewer_tags: [], emails: ['sample@example.com', 'alias@example.com'], custom_fields: {} },
];
const V1_USERS = [
  { id: 1, name: 'Admin User', first_name: 'Admin', last_name: 'User', primary_email_address: 'bob_johnson723@localhost.com', disabled: false, site_admin: true, emails: ['bob_johnson723@localhost.com'], employee_id: null, created_at: T0, updated_at: T0, linked_candidate_ids: [], departments: [], offices: [] },
  { id: 2, name: 'Admin Sample', first_name: 'Admin', last_name: 'Sample', primary_email_address: 'sample@example.com', disabled: true, site_admin: false, emails: ['sample@example.com', 'alias@example.com'], employee_id: 'current_emp1', created_at: '2023-12-30T12:30:30.000Z', updated_at: '2023-12-30T12:30:30.000Z', linked_candidate_ids: [1], departments: [], offices: [] },
];

describe('users', () => {
  it('maps primary_email → primary_email_address and deactivated → disabled', () => {
    expect(userToV1(V3_USERS[1])).toEqual({
      id: 2, name: 'Admin Sample', first_name: 'Admin', last_name: 'Sample', primary_email_address: 'sample@example.com', disabled: true,
      created_at: '2023-12-30T12:30:30.000Z', updated_at: '2023-12-30T12:30:30.000Z', employee_id: 'current_emp1', site_admin: false, emails: ['sample@example.com', 'alias@example.com'],
    });
  });

  it('persistUsers writes the same rows from the adapter as from v1', async () => {
    const upserts: Array<{ table: string; rows: unknown[] }> = [];
    const { persistUsers } = loadBackfill(['persistUsers', 'isHarvestServiceAccount'], {
      resilientUpsert: async (_a: unknown, table: string, rows: unknown[]) => { upserts.push({ table, rows: plain(rows) }); },
    });
    await persistUsers({}, 'org-1', pagesOf(V1_USERS)[0]);
    await persistUsers({}, 'org-1', pagesOf(V3_USERS.map(userToV1))[0]);
    expect(upserts[1]).toEqual(upserts[0]);
    expect(upserts[1].rows).toContainEqual(expect.objectContaining({ user_id: 'gh-hm-2', email: 'sample@example.com', recruiter_status: 'disabled', ats_created_at: '2023-12-30T12:30:30.000Z' }));
  });

  it('fetches /v3/users with the delta filter, then follows the cursor alone', async () => {
    const gh = fakeGreenhouse((u) => (u.searchParams.has('cursor')
      ? { body: [V3_USERS[1]] }
      : { body: [V3_USERS[0]], next: 'https://harvest.greenhouse.io/v3/users?cursor=abc' }));
    const pages = await collect(fetchV3UserPages(gh.session, { updatedSince: '2026-10-01T00:00:00Z' }));
    expect(pages.map((p) => p.rows.map((r) => r.id))).toEqual([[1], [2]]);
    expect(pages[0].nextUrl).toBe('https://harvest.greenhouse.io/v3/users?cursor=abc');
    expect(gh.gets[0].pathname).toBe('/v3/users');
    expect(query(gh.gets[0])).toEqual({ per_page: '500', updated_at: 'gte|2026-10-01T00:00:00Z' });
    expect(query(gh.gets[1])).toEqual({ cursor: 'abc' });
  });

  it('resumes from a stored cursor URL without adding filters', async () => {
    const gh = fakeGreenhouse(() => ({ body: [V3_USERS[0]] }));
    await collect(fetchV3UserPages(gh.session, { nextUrl: 'https://harvest.greenhouse.io/v3/users?cursor=zz', updatedSince: '2026-10-01T00:00:00Z' }));
    expect(query(gh.gets[0])).toEqual({ cursor: 'zz' });
  });
});

// ----- Offices / departments / sources --------------------------------------

describe('offices, departments, sources', () => {
  it('rebuilds v1 child_ids and office fields', () => {
    expect(departmentsToV1([{ id: 1, name: 'Eng', parent_id: null, external_id: null }, { id: 3, name: 'Platform', parent_id: 1, external_id: 'x' }, { id: 2, name: 'Infra', parent_id: 1 }]))
      .toEqual([
        { id: 1, name: 'Eng', parent_id: null, child_ids: [2, 3], external_id: null },
        { id: 3, name: 'Platform', parent_id: 1, child_ids: [], external_id: 'x' },
        { id: 2, name: 'Infra', parent_id: 1, child_ids: [], external_id: null },
      ]);
    expect(officesToV1([{ id: 1, name: 'Parent office', external_id: null, location: 'San Francisco, CA, USA', parent_id: null, primary_in_house_contact_user_id: 1 }]))
      .toEqual([{ id: 1, name: 'Parent office', location: { name: 'San Francisco, CA, USA' }, primary_contact_user_id: 1, parent_id: null, child_ids: [], external_id: null }]);
  });

  it('builds the source-type map the v1 /sources list gave', async () => {
    const v3 = [{ id: 1, created_at: T0, updated_at: T0, name: 'Former Colleagues', type: { id: 2, name: 'Referral' } }, { id: 3, created_at: T0, updated_at: T0, name: 'Greenhouse Talent Discovery', type: { id: 4, name: 'MyGreenhouse' } }];
    const v1 = [{ id: 1, name: 'Former Colleagues', type: { id: 2, name: 'Referral' } }, { id: 3, name: 'Greenhouse Talent Discovery', type: { id: 4, name: 'MyGreenhouse' } }];
    expect(v3.map(sourceToV1)).toEqual(v1);
    const gh = fakeGreenhouse(() => ({ body: v3 }));
    const fetched = (await collect(fetchV3SourcePages(gh.session))).flatMap((p) => p.rows);
    expect([...sourceTypeMapFromV3(fetched).entries()]).toEqual([['1', 'Referral'], ['3', 'MyGreenhouse']]);
    expect(gh.gets[0].pathname).toBe('/v3/sources');
  });
});

// ----- Candidates (names) ----------------------------------------------------

describe('candidates (names)', () => {
  const v3Row = { id: 77, first_name: 'Pete', last_name: 'Current Person' };

  it('requests only id, first_name, last_name and keeps nothing else', async () => {
    // Greenhouse ignoring `fields` must not leak contact details through.
    const leaky = { ...v3Row, email_addresses: [{ value: 'pete@example.com', type: 'personal' }], phone_numbers: [{ value: '999-555-1212', type: 'mobile' }] };
    const gh = fakeGreenhouse(() => ({ body: [leaky] }));
    const pages = await collect(fetchV3CandidateNamePages(gh.session, { updatedSince: '2026-10-01T00:00:00Z' }));
    expect(gh.gets[0].pathname).toBe('/v3/candidates');
    expect(query(gh.gets[0])).toEqual({ per_page: '500', fields: 'id,first_name,last_name', updated_at: 'gte|2026-10-01T00:00:00Z' });
    expect(pages[0].rows).toEqual([{ id: 77, first_name: 'Pete', last_name: 'Current Person' }]);
    expect(JSON.stringify(pages)).not.toContain('example.com');
    expect(candidateNameToV1({ id: 5 })).toEqual({ id: 5, first_name: null, last_name: null });
  });

  it('processCandidates stores the same names from the adapter as from v1', async () => {
    const run = async (pages: () => AsyncGenerator<unknown>) => {
      const stored: unknown[] = [];
      const { processCandidates } = loadBackfill(['processCandidates', 'PER_INVOCATION_BUDGET_MS'], {
        fetchV3CandidateNamePages: () => pages(),
        normalizeName,
        knownAtsCandidateIds: async (_a: unknown, _o: string, ids: string[]) => new Set(ids.filter((id) => id !== '78')),
        storeCandidateNames: async (_a: unknown, _o: string, entries: unknown[]) => { stored.push(...plain(entries)); return { stored: entries.length, skipped: {} }; },
        recordNameAccess: async () => 1,
        upsertSyncState: async () => undefined,
        deltaCursorFrom: () => null,
      });
      await processCandidates({}, 'org-1', null, Date.now(), { namesIngestEnabled: true }, { v3: {} });
      return stored;
    };
    const v3Rows = [v3Row, { id: 78, first_name: 'Not', last_name: 'Ours' }];
    const gh = fakeGreenhouse(() => ({ body: v3Rows }));
    const fromV3 = await run(() => fetchV3CandidateNamePages(gh.session));
    const fromV1 = await run(generatorOf(pagesOf([{ id: 77, first_name: 'Pete', last_name: 'Current Person' }, { id: 78, first_name: 'Not', last_name: 'Ours' }])));
    expect(fromV3).toEqual(fromV1);
    expect(fromV3).toEqual([{ personKey: 'gh:77', name: 'Pete Current Person' }]);
  });
});

// ----- Job stages ------------------------------------------------------------

const V3_STAGES = [
  { id: 1, created_at: T0, updated_at: T0, name: 'Application Review', active: true, job_id: 1, sort_order: 0 },
  { id: 3, created_at: T0, updated_at: T0, name: 'Phone Interview', active: true, job_id: 1, sort_order: 1 },
  { id: 2, created_at: T0, updated_at: T0, name: 'Take Home Test', active: false, job_id: 1, sort_order: 3 },
];
const V3_JOB_INTERVIEWS = [
  { id: 12, created_at: T0, updated_at: T0, duration: 45, name: 'Hiring Manager Interview', active: true, require_scorecard: true, job_interview_stage_id: 3, sort_order: 2, scheduling_type: 'needs_scheduling', job_id: 1 },
  { id: 11, created_at: T0, updated_at: T0, duration: 30, name: 'Recruiter Phone Screen', active: true, require_scorecard: true, job_interview_stage_id: 3, sort_order: 1, scheduling_type: 'NEEDS_SCHEDULING', job_id: 1 },
  { id: 13, created_at: T0, updated_at: T0, duration: null, name: 'Take Home Test', active: true, require_scorecard: true, job_interview_stage_id: 2, sort_order: 1, scheduling_type: 'take_home_test', job_id: 1 },
];
const V1_STAGES = [
  { id: 1, name: 'Application Review', job_id: 1, priority: 0, created_at: T0, updated_at: T0, interviews: [] },
  { id: 3, name: 'Phone Interview', job_id: 1, priority: 1, created_at: T0, updated_at: T0, interviews: [
    { id: 11, name: 'Recruiter Phone Screen', schedulable: true, estimated_minutes: 30, default_interviewer_users: [], interview_kit: { id: 1, content: '' } },
    { id: 12, name: 'Hiring Manager Interview', schedulable: true, estimated_minutes: 45, default_interviewer_users: [], interview_kit: { id: 2, content: '' } },
  ] },
  { id: 2, name: 'Take Home Test', job_id: 1, priority: 3, created_at: T0, updated_at: T0, interviews: [
    { id: 13, name: 'Take Home Test', schedulable: false, estimated_minutes: null, default_interviewer_users: [], interview_kit: { id: 3, content: '' } },
  ] },
];

describe('job stages', () => {
  it('maps sort_order → priority and nests job_interviews in plan order', () => {
    const [, phone] = jobStagesToV1(V3_STAGES, V3_JOB_INTERVIEWS);
    expect(phone).toEqual({
      id: 3, name: 'Phone Interview', job_id: 1, priority: 1, created_at: T0, updated_at: T0,
      interviews: [
        { id: 11, name: 'Recruiter Phone Screen', schedulable: true, estimated_minutes: 30 },
        { id: 12, name: 'Hiring Manager Interview', schedulable: true, estimated_minutes: 45 },
      ],
    });
  });

  it('fetches interviews for the page\'s stages, 50 stage ids per call', async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: i + 1, name: `S${i + 1}`, job_id: 1, sort_order: i }));
    const gh = fakeGreenhouse((u) => (u.pathname === '/v3/job_interview_stages' ? { body: many } : { body: V3_JOB_INTERVIEWS }));
    const pages = await collect(fetchV3JobStagePages(gh.session, { updatedSince: '2026-10-01T00:00:00Z' }));
    expect(pages[0].rows).toHaveLength(60);
    expect(query(gh.gets[0])).toEqual({ per_page: '500', updated_at: 'gte|2026-10-01T00:00:00Z' });
    const interviewCalls = gh.gets.filter((u) => u.pathname === '/v3/job_interviews');
    expect(interviewCalls.map((u) => u.searchParams.get('job_interview_stage_ids')!.split(',').length)).toEqual([50, 10]);
  });

  it('processJobStages writes the same stage mapping and interview steps from the adapter as from v1', async () => {
    const run = async (pages: () => AsyncGenerator<unknown>) => {
      const { admin, writes } = fakeAdmin();
      const { processJobStages } = loadBackfill(['processJobStages', 'upsertInterviewSteps', 'PER_INVOCATION_BUDGET_MS'], {
        fetchV3JobStagePages: () => pages(), mapStage: mapStageName, interviewStepRows, upsertSyncState: async () => undefined, deltaCursorFrom: () => null,
      });
      await processJobStages(admin, 'org-1', null, Date.now(), { v3: {} });
      return plain(writes.filter((w) => w.op === 'upsert').map((w) => ({ table: w.table, rows: (w.rows as Array<Record<string, unknown>>).map(({ updated_at: _u, ...rest }) => rest) })));
    };
    const gh = fakeGreenhouse((u) => (u.pathname === '/v3/job_interview_stages' ? { body: V3_STAGES } : { body: V3_JOB_INTERVIEWS }));
    const fromV3 = await run(() => fetchV3JobStagePages(gh.session));
    const fromV1 = await run(generatorOf(pagesOf(V1_STAGES)));
    expect(fromV3).toEqual(fromV1);
    expect(fromV3.find((w) => w.table === 'gh_stage_mapping')!.rows.map((r: Record<string, unknown>) => r.gh_stage_id)).toEqual(['1', '3', '2']);
    expect(fromV3.find((w) => w.table === 'gh_interview_steps')!.rows).toContainEqual({ organization_id: 'org-1', gh_interview_id: 11, gh_stage_id: 3, job_id: 1, name: 'Recruiter Phone Screen' });
  });

  it('idParity reports stage ids that would orphan a manual mapping', () => {
    expect(idParity([1, 2, 3, 9], ['1', '2', '3', '4'])).toEqual({ missingInV3: ['9'], extraInV3: ['4'], matched: 3 });
  });
});

// ----- Job posts -------------------------------------------------------------

const V3_POSTS = [
  { id: 1, title: 'Engineer', job_id: 4, internal: false, live: true, active: true, featured: false, first_published_at: '2024-02-01T00:00:00.000Z', created_at: T0, updated_at: T0 },
  { id: 2, title: 'Engineer (internal)', job_id: 4, internal: true, live: true, active: true, featured: true, first_published_at: '2024-01-15T00:00:00.000Z', created_at: T0, updated_at: T0 },
  { id: 3, title: 'Designer', job_id: 5, internal: false, live: true, active: true, featured: false, first_published_at: '2024-03-01T00:00:00.000Z', created_at: T0, updated_at: T0 },
  { id: 4, title: 'Designer EU', job_id: 5, internal: false, live: true, active: true, featured: false, first_published_at: '2024-02-20T00:00:00.000Z', created_at: T0, updated_at: T0 },
];
const V1_POSTS = [
  { id: 1, title: 'Engineer', job_id: 4, external: true, internal: false, live: true, active: true, first_published_at: '2024-02-01T00:00:00.000Z' },
  { id: 2, title: 'Engineer (internal)', job_id: 4, external: false, internal: true, live: true, active: true, first_published_at: '2024-01-15T00:00:00.000Z' },
  { id: 3, title: 'Designer', job_id: 5, external: true, internal: false, live: true, active: true, first_published_at: '2024-03-01T00:00:00.000Z' },
  { id: 4, title: 'Designer EU', job_id: 5, external: true, internal: false, live: true, active: true, first_published_at: '2024-02-20T00:00:00.000Z' },
];

describe('job posts', () => {
  it('derives external = !internal', () => {
    expect(jobPostToV1(V3_POSTS[0])).toMatchObject({ internal: false, external: true });
    expect(jobPostToV1(V3_POSTS[1])).toMatchObject({ internal: true, external: false });
    expect(jobPostToV1({ id: 9, job_id: 1 })).toMatchObject({ internal: false, external: false });
  });

  it('asks for live, active posts without post bodies', async () => {
    const gh = fakeGreenhouse(() => ({ body: V3_POSTS }));
    await collect(fetchV3LiveJobPostPages(gh.session));
    expect(gh.gets[0].pathname).toBe('/v3/job_posts');
    expect(query(gh.gets[0])).toEqual({ per_page: '500', live: 'true', active: 'true', fields: 'id,job_id,title,internal,live,active,first_published_at,created_at,updated_at' });
  });

  it('processJobPosts stamps the same posting dates from the adapter as from v1', async () => {
    const run = async (pages: () => AsyncGenerator<unknown>) => {
      const { admin, writes } = fakeAdmin({ requisitions: [
        { req_id: 'gh-job-4', posted_external_at: null, posted_internal_at: null, posting_checked_at: T0 },
        { req_id: 'gh-job-5', posted_external_at: null, posted_internal_at: null, posting_checked_at: T0 },
      ] });
      const { processJobPosts } = loadBackfill(['processJobPosts'], { fetchV3LiveJobPostPages: () => pages(), upsertSyncState: async () => undefined, deltaCursorFrom: () => null });
      await processJobPosts(admin, 'org-1', null, { v3: {} });
      return plain(writes.filter((w) => w.op === 'update').map((w) => ({ patch: w.patch, req: w.filters.find(([k]) => k === 'req_id')?.[1] })));
    };
    const gh = fakeGreenhouse(() => ({ body: V3_POSTS }));
    const fromV3 = await run(() => fetchV3LiveJobPostPages(gh.session));
    const fromV1 = await run(generatorOf(pagesOf(V1_POSTS)));
    expect(fromV3).toEqual(fromV1);
    expect(fromV3).toEqual([
      { req: 'gh-job-4', patch: { posted_external_at: '2024-02-01T00:00:00.000Z', posted_internal_at: '2024-01-15T00:00:00.000Z' } },
      { req: 'gh-job-5', patch: { posted_external_at: '2024-02-20T00:00:00.000Z' } },
    ]);
  });
});

// ----- Jobs ------------------------------------------------------------------

const LOOKUPS: JobLookups = {
  departments: new Map([[1, { id: 1, name: 'tech department', parent_id: null, external_id: null }]]),
  offices: new Map([[1, { id: 1, name: 'Current office', location: 'New York, NY, USA', parent_id: null, external_id: null }], [2, { id: 2, name: 'Parent office', location: 'San Francisco, CA, USA', parent_id: null, external_id: null }]]),
  closeReasons: new Map([[1, { id: 1, name: 'Hire - Backfill' }]]),
};

const V3_JOBS: V3Job[] = [
  {
    id: 4, name: 'My Hiring Plan', requisition_id: 'req-1', confidential: true, created_at: '2024-01-08T00:00:00.000Z', updated_at: '2024-01-08T00:00:00.000Z',
    is_template: null, copied_from_id: 1, opened_at: '2024-01-08T00:00:00.000Z', closed_at: null, status: 'open', office_ids: [1, 2], department_id: 1,
    custom_fields: {
      business_unit: { name: 'Business Unit', type: 'single_select', value: 'BETA' },
      cost_center: { name: 'Cost Center', type: 'single_select', value: 'Engineering - BETA' },
      seniority: { name: 'Level', type: 'single_select', value: 'M3 - Manager' },
      employment_type: { name: 'Employment Type', type: 'single_select', value: 'Full-time' },
      budget: { name: 'Budget', type: 'currency', value: { amount: 150000, unit: 'USD' } },
      multi_select: { name: 'Multi-Select', type: 'multi_select', value: ['A', 'B'] },
      custom_field_13: { name: 'Custom Field 13', type: 'short_text', value: 'text' },
    },
  },
  { id: 2, name: 'Template', requisition_id: 'req-2', confidential: false, created_at: T0, updated_at: T0, is_template: true, copied_from_id: null, opened_at: T0, closed_at: T0, status: 'closed', office_ids: [], department_id: null, custom_fields: {} },
  { id: 5, name: 'Draft plan', requisition_id: null, confidential: false, created_at: T0, updated_at: T0, is_template: null, copied_from_id: null, opened_at: null, closed_at: null, status: 'draft', office_ids: [], department_id: null, custom_fields: null },
];

const V3_CHILDREN: JobChildren = {
  owners: [
    { id: 503, job_id: 4, user_id: 31, type: 'coordinator', responsible: true },
    { id: 502, job_id: 4, user_id: 22, type: 'recruiter', responsible: true },
    { id: 501, job_id: 4, user_id: 21, type: 'recruiter', responsible: false },
    { id: 504, job_id: 4, user_id: 41, type: 'sourcer', responsible: false },
  ],
  hiringManagers: [
    { id: 602, job_id: 4, user_id: 12 },
    { id: 601, job_id: 4, user_id: 11 },
  ],
  openings: [
    { id: 102, job_id: 4, opening_id: null, application_id: null, close_reason_id: null, sort_order: 2, opened_at: '2024-01-08T00:00:00.000Z', closed_at: null, open: true },
    { id: 101, job_id: 4, opening_id: 'JR-1', application_id: 555, close_reason_id: 1, sort_order: 1, opened_at: '2023-11-01T00:00:00.000Z', closed_at: '2024-01-05T00:00:00.000Z', open: false },
  ],
};

/** The same three jobs as v1 /jobs returned them. */
const V1_JOBS = [
  {
    id: 4, name: 'My Hiring Plan', requisition_id: 'req-1', notes: 'notes', confidential: true, status: 'open', created_at: '2024-01-08T00:00:00.000Z', opened_at: '2024-01-08T00:00:00.000Z', closed_at: null, updated_at: '2024-01-08T00:00:00.000Z', is_template: false, copied_from_id: 1,
    departments: [{ id: 1, name: 'tech department', parent_id: null, child_ids: [], external_id: null }],
    offices: [{ id: 1, name: 'Current office', location: { name: 'New York, NY, USA' }, primary_contact_user_id: 1, parent_id: null, child_ids: [], external_id: null }, { id: 2, name: 'Parent office', location: { name: 'San Francisco, CA, USA' }, primary_contact_user_id: 1, parent_id: null, child_ids: [], external_id: null }],
    hiring_team: {
      hiring_managers: [{ id: 11, first_name: 'H', last_name: 'One', name: 'H One', employee_id: null }, { id: 12, first_name: 'H', last_name: 'Two', name: 'H Two', employee_id: null }],
      recruiters: [{ id: 21, first_name: 'R', last_name: 'One', name: 'R One', employee_id: null, responsible: false }, { id: 22, first_name: 'R', last_name: 'Two', name: 'R Two', employee_id: null, responsible: true }],
      coordinators: [{ id: 31, first_name: 'C', last_name: 'One', name: 'C One', employee_id: null, responsible: true }],
      sourcers: [{ id: 41, first_name: 'S', last_name: 'One', name: 'S One', employee_id: null }],
    },
    openings: [
      { id: 101, opening_id: 'JR-1', status: 'closed', opened_at: '2023-11-01T00:00:00.000Z', closed_at: '2024-01-05T00:00:00.000Z', application_id: 555, close_reason: { id: 1, name: 'Hire - Backfill' } },
      { id: 102, opening_id: null, status: 'open', opened_at: '2024-01-08T00:00:00.000Z', closed_at: null, application_id: null, close_reason: null },
    ],
    custom_fields: { business_unit: 'BETA', cost_center: 'Engineering - BETA', level: 'M3 - Manager', employment_type: 'Full-time', budget: { value: 150000, unit: 'USD' }, multi_select: ['A', 'B'], custom_field_13: 'text' },
    keyed_custom_fields: {},
  },
  { id: 2, name: 'Template', requisition_id: 'req-2', notes: null, confidential: false, status: 'closed', created_at: T0, opened_at: T0, closed_at: T0, updated_at: T0, is_template: true, copied_from_id: null, departments: [], offices: [], hiring_team: { hiring_managers: [], recruiters: [], coordinators: [], sourcers: [] }, openings: [], custom_fields: {} },
  { id: 5, name: 'Draft plan', requisition_id: null, notes: null, confidential: false, status: 'draft', created_at: T0, opened_at: null, closed_at: null, updated_at: T0, is_template: false, copied_from_id: null, departments: [], offices: [], hiring_team: { hiring_managers: [], recruiters: [], coordinators: [], sourcers: [] }, openings: [], custom_fields: {} },
];

const FIELD_MAPPING = {
  function: { source: 'department' },
  region: { source: 'office' },
  level: { source: 'custom:level' },
  job_family: { source: 'custom:employment_type', values: { 'Full-time': 'FTE' } },
  comp_max: { source: 'custom:budget' },
};

const PERSIST_JOBS_NAMES = [
  'persistJobs', 'countMeaningfulJobChanges', 'JOB_VISIBLE_FIELDS', 'ghIdOrFallback', 'resolveFunction', 'resolveOptional', 'resolveRegion',
  'REGION_VALUES', 'sourceValue', 'firstName', 'normKey', 'customFieldValue', 'customFieldMoney', 'moneyFromRule', 'compBand', 'resolveReqNumber',
];

async function persistJobsRows(jobs: unknown[], reqNumberSource = 'auto') {
  const { admin, writes } = fakeAdmin();
  const upserts: Array<Record<string, unknown>> = [];
  const { persistJobs } = loadBackfill(PERSIST_JOBS_NAMES, {
    greenhouseJobEvidence, greenhouseJobEvidenceFingerprint,
    resilientUpsert: async (_a: unknown, _t: string, rows: Array<Record<string, unknown>>) => { upserts.push(...plain(rows)); },
  });
  await persistJobs(admin, 'org-1', pagesOf(jobs)[0], { reqNumberSource, fieldMapping: FIELD_MAPPING });
  return { upserts, deletes: plain(writes.filter((w) => w.op === 'delete')) };
}

describe('jobs', () => {
  it('rebuilds the v1 job object persistJobs reads', () => {
    const [job] = jobsToV1(V3_JOBS, V3_CHILDREN, LOOKUPS);
    expect(job.hiring_team).toEqual({
      hiring_managers: [{ id: 11 }, { id: 12 }],
      recruiters: [{ id: 21, responsible: false }, { id: 22, responsible: true }],
      coordinators: [{ id: 31, responsible: true }],
      sourcers: [{ id: 41 }],
    });
    expect(job.openings).toEqual([
      { id: 101, opening_id: 'JR-1', status: 'closed', opened_at: '2023-11-01T00:00:00.000Z', closed_at: '2024-01-05T00:00:00.000Z', application_id: 555, close_reason: { id: 1, name: 'Hire - Backfill' } },
      { id: 102, opening_id: null, status: 'open', opened_at: '2024-01-08T00:00:00.000Z', closed_at: null, application_id: null, close_reason: null },
    ]);
    expect(job.departments.map((d) => d.name)).toEqual(['tech department']);
    expect(job.offices.map((o) => o.name)).toEqual(['Current office', 'Parent office']);
    expect(job.custom_fields).toMatchObject({ business_unit: 'BETA', cost_center: 'Engineering - BETA', level: 'M3 - Manager', budget: { value: 150000, unit: 'USD' } });
  });

  it('lists owners by user id, so with no responsible owner the recruiter is the one v1 credited', async () => {
    // A job with three recruiter rows, none responsible; live (v1) credits
    // user 9000104004, the lowest user id,
    // though its assignment row is the newest.
    const owners = [
      { id: 9000105004, job_id: 4, user_id: 9000106004, type: 'recruiter', responsible: false },
      { id: 9000107004, job_id: 4, user_id: 9000108004, type: 'recruiter', responsible: false },
      { id: 9000109004, job_id: 4, user_id: 9000104004, type: 'recruiter', responsible: false },
    ];
    const [job] = jobsToV1([V3_JOBS[0]], { owners, hiringManagers: [], openings: [] }, LOOKUPS);
    expect(job.hiring_team.recruiters.map((r) => r.id)).toEqual([9000104004, 9000106004, 9000108004]);
    const written = await persistJobsRows([job]);
    expect(written.upserts[0].recruiter_id).toBe('gh-recruiter-9000104004');
    // A responsible owner still wins wherever it sits.
    const [withLead] = jobsToV1([V3_JOBS[0]], { owners: owners.map((o) => ({ ...o, responsible: o.user_id === 9000108004 })), hiringManagers: [], openings: [] }, LOOKUPS);
    expect((await persistJobsRows([withLead])).upserts[0].recruiter_id).toBe('gh-recruiter-9000108004');
  });

  it('an unknown department, office or close reason keeps its id with a null name', () => {
    const [job] = jobsToV1([{ ...V3_JOBS[0], department_id: 99, office_ids: [98] }], { ...V3_CHILDREN, openings: [{ id: 7, job_id: 4, open: false, closed_at: T1, close_reason_id: 97 }] }, LOOKUPS);
    expect(job.departments).toEqual([{ id: 99, name: null, parent_id: null, external_id: null }]);
    expect(job.offices[0]).toMatchObject({ id: 98, name: null });
    expect(job.openings[0]).toMatchObject({ status: 'closed', close_reason: { id: 97, name: null } });
  });

  it('an opening without the open flag is open until it has a closed_at', () => {
    const [job] = jobsToV1([V3_JOBS[0]], { owners: [], hiringManagers: [], openings: [{ id: 1, job_id: 4, closed_at: null }, { id: 2, job_id: 4, closed_at: T1 }] }, LOOKUPS);
    expect(job.openings.map((o) => o.status)).toEqual(['open', 'closed']);
  });

  it('persistJobs stores no location type when Greenhouse gives none, from v1 and from v3', async () => {
    const fromV1 = await persistJobsRows(V1_JOBS);
    const fromV3 = await persistJobsRows(jobsToV1(V3_JOBS, V3_CHILDREN, LOOKUPS));
    for (const row of [...fromV1.upserts, ...fromV3.upserts]) expect(row.location_type).toBeNull();
  });

  it('persistJobs writes the same requisition rows from the adapter as from v1', async () => {
    const fromV1 = await persistJobsRows(V1_JOBS);
    const fromV3 = await persistJobsRows(jobsToV1(V3_JOBS, V3_CHILDREN, LOOKUPS));
    expect(fromV3).toEqual(fromV1);
    const req = fromV3.upserts.find((r) => r.req_id === 'gh-job-4')!;
    expect(req).toMatchObject({
      business_unit: 'BETA', cost_center: 'Engineering - BETA', function: 'tech department', location_region: 'Current office', location_city: 'Current office',
      level: 'M3 - Manager', job_family: 'FTE', comp_band_max: 150000, comp_currency: 'USD',
      recruiter_id: 'gh-recruiter-22', hiring_manager_id: 'gh-hm-11', status: 'Open', raw_status: 'open', openings_count: 2,
      first_opening_opened_at: '2023-11-01T00:00:00.000Z', req_number: 'req-1',
    });
    expect((req.raw_data as Record<string, unknown>).openings).toEqual([
      { id: 101, opening_id: 'JR-1', status: 'closed', opened_at: '2023-11-01T00:00:00.000Z', closed_at: '2024-01-05T00:00:00.000Z', close_reason: 'Hire - Backfill', application_id: 555 },
      { id: 102, opening_id: null, status: 'open', opened_at: '2024-01-08T00:00:00.000Z', closed_at: null, close_reason: null, application_id: null },
    ]);
    expect((req.raw_data as Record<string, unknown>).hiring_manager_ids).toEqual(['gh-hm-11', 'gh-hm-12']);
    expect(fromV3.upserts.map((r) => r.req_id)).toEqual(['gh-job-4', 'gh-job-5']);
    expect(fromV3.upserts.find((r) => r.req_id === 'gh-job-5')).toMatchObject({ status: 'OnHold', recruiter_id: 'gh-recruiter-unknown', hiring_manager_id: 'gh-hm-unknown', openings_count: 0, business_unit: null });
    expect(fromV3.deletes[0].filters).toContainEqual(['req_id', ['gh-job-2']]);
  });

  it('req numbers resolve the same way for every req_number_source', async () => {
    for (const source of ['requisition_id', 'opening_id', 'job_id', 'custom:custom_field_13', 'auto']) {
      const fromV1 = await persistJobsRows(V1_JOBS, source);
      const fromV3 = await persistJobsRows(jobsToV1(V3_JOBS, V3_CHILDREN, LOOKUPS), source);
      expect(fromV3.upserts.map((r) => r.req_number)).toEqual(fromV1.upserts.map((r) => r.req_number));
    }
  });

  it('documents the trap: a raw v3 job would set business unit to the field label', async () => {
    const raw = await persistJobsRows([{ ...V3_JOBS[0], hiring_team: {}, openings: [] }]);
    expect(raw.upserts[0].business_unit).toBe('Business Unit');
  });

  it('fetches lookups once, then each small page\'s children by job_ids', async () => {
    const gh = fakeGreenhouse((u) => {
      switch (u.pathname) {
        case '/v3/jobs': return u.searchParams.has('cursor') ? { body: [V3_JOBS[2]] } : { body: [V3_JOBS[0], V3_JOBS[1]], next: 'https://harvest.greenhouse.io/v3/jobs?cursor=p2' };
        case '/v3/departments': return { body: [...LOOKUPS.departments.values()] };
        case '/v3/offices': return { body: [...LOOKUPS.offices.values()] };
        case '/v3/close_reasons': return { body: [...LOOKUPS.closeReasons.values()] };
        case '/v3/job_owners': return { body: V3_CHILDREN.owners };
        case '/v3/job_hiring_managers': return { body: V3_CHILDREN.hiringManagers };
        case '/v3/openings': return { body: V3_CHILDREN.openings };
        default: throw new Error(`unexpected ${u.pathname}`);
      }
    });
    const pages = await collect(fetchV3JobPages(gh.session, { updatedSince: '2026-10-01T00:00:00Z' }));
    expect(pages.map((p) => p.rows.map((j) => j.id))).toEqual([[4, 2], [5]]);
    expect(pages[0].rows[0]).toEqual(jobsToV1(V3_JOBS, V3_CHILDREN, LOOKUPS)[0]);
    expect(gh.paths().filter((p) => ['/v3/departments', '/v3/offices', '/v3/close_reasons'].includes(p))).toEqual(['/v3/departments', '/v3/offices', '/v3/close_reasons']);
    const jobsCall = gh.gets.find((u) => u.pathname === '/v3/jobs')!;
    expect(query(jobsCall)).toEqual({ per_page: '500', updated_at: 'gte|2026-10-01T00:00:00Z' });
    const ownerCalls = gh.gets.filter((u) => u.pathname === '/v3/job_owners');
    expect(ownerCalls.map((u) => u.searchParams.get('job_ids'))).toEqual(['4,2', '5']);
  });

  it('a big page pulls every job\'s children once and reuses them', async () => {
    const many: V3Job[] = Array.from({ length: JOB_CHILDREN_BY_ID_MAX + 1 }, (_, i) => ({ id: i + 1000, name: `J${i}`, status: 'open', office_ids: [], department_id: null, custom_fields: {} }));
    const gh = fakeGreenhouse((u) => {
      if (u.pathname === '/v3/jobs') return u.searchParams.has('cursor') ? { body: [V3_JOBS[0]] } : { body: many, next: 'https://harvest.greenhouse.io/v3/jobs?cursor=p2' };
      if (u.pathname === '/v3/job_owners') return { body: V3_CHILDREN.owners };
      if (u.pathname === '/v3/job_hiring_managers') return { body: V3_CHILDREN.hiringManagers };
      if (u.pathname === '/v3/openings') return { body: V3_CHILDREN.openings };
      return { body: [] };
    });
    const pages = await collect(fetchV3JobPages(gh.session, {}, { lookups: LOOKUPS }));
    expect(pages[1].rows[0].hiring_team.recruiters).toEqual([{ id: 21, responsible: false }, { id: 22, responsible: true }]);
    const childCalls = gh.gets.filter((u) => ['/v3/job_owners', '/v3/job_hiring_managers', '/v3/openings'].includes(u.pathname));
    expect(childCalls).toHaveLength(3);
    expect(childCalls.every((u) => !u.searchParams.has('job_ids'))).toBe(true);
    expect(gh.paths()).not.toContain('/v3/departments');
  });

  it('finds jobs whose hiring team or openings changed, and re-pulls them by id', async () => {
    const gh = fakeGreenhouse((u) => {
      if (u.pathname === '/v3/job_owners') return { body: [{ id: 1, job_id: 4 }] };
      if (u.pathname === '/v3/job_hiring_managers') return { body: [{ id: 2, job_id: 7 }] };
      if (u.pathname === '/v3/openings') return { body: [{ id: 3, job_id: 4 }, { id: 4, job_id: null }] };
      if (u.pathname === '/v3/jobs') return { body: [V3_JOBS[0]] };
      return { body: [] };
    });
    expect(await fetchV3JobIdsWithChildChanges(gh.session, '2026-10-01T00:00:00Z')).toEqual([4, 7]);
    expect(gh.gets.slice(0, 3).map(query)).toEqual(Array(3).fill({ per_page: '500', updated_at: 'gte|2026-10-01T00:00:00Z', fields: 'id,job_id' }));
    const pages = await collect(fetchV3JobPagesByIds(gh.session, [4, 7, 4], { lookups: LOOKUPS }));
    expect(query(gh.gets.find((u) => u.pathname === '/v3/jobs')!)).toEqual({ per_page: '500', ids: '4,7' });
    expect(pages[0].rows[0].id).toBe(4);
  });
});
