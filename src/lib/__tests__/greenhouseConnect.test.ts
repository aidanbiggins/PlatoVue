/**
 * @jest-environment node
 */
// Connecting Greenhouse with a Harvest v3 credential only (migration 103):
//   1. The pure write rule (_shared/greenhouseConnect.ts#v3ConnectWrite): a new
//      org gets an insert with no v1 key, every resource on v3 and the
//      scheduled sync on; an existing row gets ONLY the four v3 columns (the
//      Contoso guard: no updated_at, switch, sync flag or v1 key).
//   2. The REAL validateV3 from greenhouse-validate-key/index.ts (lifted by
//      name, as the other greenhouse suites do) against a fake Greenhouse and
//      a fake service-role client. Nothing reaches the network.
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';
import * as ts from 'typescript';
import { HarvestError } from '../../../supabase/functions/_shared/greenhouse';
import { createV3Session, normalizeSubUserId, v3CredentialProblem } from '../../../supabase/functions/_shared/greenhouseV3';
import { ORGANIZATION_DELETED_MESSAGE, ORG_HAS_DATA_MESSAGE, V3_ONLY_NOT_READY_MESSAGE, organizationRefusal, v3ConnectWrite } from '../../../supabase/functions/_shared/greenhouseConnect';

const ORG = 'org-new';
const USER = 'user-admin';
const BLOB = { ciphertext: 'cipher', iv: 'iv', version: 1 };
const AT = '2026-10-07T12:00:00.000Z';

describe('v3ConnectWrite', () => {
  it('creates a v3-only row for a new org: no v1 key, sync on', () => {
    const write = v3ConnectWrite({ exists: false, organizationId: ORG, userId: USER, clientId: 'client-1', encryptedSecret: BLOB, subUserId: null, validatedAt: AT });
    expect(write.kind).toBe('insert');
    if (write.kind !== 'insert') return;
    expect(write.row).toEqual({
      organization_id: ORG,
      encrypted_api_key: null,
      v3_client_id: 'client-1',
      encrypted_v3_client_secret: BLOB,
      v3_sub_user_id: null,
      v3_validated_at: AT,
      sync_enabled: true,
      validation_error: null,
      created_by: USER,
      updated_by: USER,
    });
    // A race with another admin falls back to the credential-only update.
    expect(Object.keys(write.patchOnConflict).sort()).toEqual(['encrypted_v3_client_secret', 'v3_client_id', 'v3_sub_user_id', 'v3_validated_at']);
  });

  it('writes exactly the four v3 columns on an existing row (its sync flag and updated_at stay)', () => {
    const write = v3ConnectWrite({ exists: true, organizationId: ORG, userId: USER, clientId: 'client-1', encryptedSecret: BLOB, subUserId: '42', validatedAt: AT });
    expect(write).toEqual({
      kind: 'update',
      patch: { v3_client_id: 'client-1', encrypted_v3_client_secret: BLOB, v3_sub_user_id: '42', v3_validated_at: AT },
    });
    if (write.kind !== 'update') return;
    for (const forbidden of ['updated_at', 'updated_by', 'harvest_api_version', 'encrypted_api_key', 'sync_enabled', 'created_by', 'organization_id']) {
      expect(write.patch).not.toHaveProperty(forbidden);
    }
  });

  it('never carries the plaintext secret', () => {
    for (const exists of [true, false]) {
      const write = v3ConnectWrite({ exists, organizationId: ORG, userId: USER, clientId: 'client-1', encryptedSecret: BLOB, subUserId: null, validatedAt: AT });
      expect(JSON.stringify(write)).not.toContain('plain-secret');
    }
  });
});

// ----- The real validateV3 ------------------------------------------------------

/** The Fetch API Response the function builds; this Jest environment has none. */
class FakeResponse {
  status: number;
  private readonly text: string;
  constructor(body: string, init?: { status?: number }) {
    this.text = body;
    this.status = init?.status ?? 200;
  }
  async json(): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
    return JSON.parse(this.text);
  }
}

/** Named declarations from greenhouse-validate-key/index.ts, compiled and run with the given globals. */
function loadValidateKey(names: string[], context: Record<string, unknown>): Record<string, any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const file = path.join(__dirname, '../../../supabase/functions/greenhouse-validate-key/index.ts');
  const source = ts.createSourceFile('index.ts', fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const declares = (s: ts.Statement, n: string) => ts.isFunctionDeclaration(s) && s.name?.text === n;
  const missing = names.filter((n) => !source.statements.some((s) => declares(s, n)));
  if (missing.length) throw new Error(`greenhouse-validate-key/index.ts no longer declares: ${missing.join(', ')}`);
  const picked = source.statements.filter((s) => names.some((n) => declares(s, n)));
  const js = ts.transpileModule(picked.map((s) => s.getText(source)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return vm.runInNewContext(`${js}\n({ ${names.join(', ')} })`, { console: { log() {}, warn() {}, error() {} }, exports: {}, Date, Error, JSON, Array, String, Promise, Response: FakeResponse, ...context });
}

type Op = { table: string; op: 'select' | 'insert' | 'update'; payload?: Record<string, unknown>; eqs: Array<[string, unknown]> };

/** A service-role client that answers from `tables` and records every call. */
function fakeAdmin(opts: {
  integration?: { id: string } | null;
  requisitions?: Array<{ req_id: string }>;
  insertError?: { code: string } | null;
  updateError?: { code: string } | null;
}) {
  const ops: Op[] = [];
  const from = (table: string) => {
    const entry: Op = { table, op: 'select', eqs: [] };
    const b: Record<string, unknown> = {
      select: () => b,
      eq: (col: string, val: unknown) => { entry.eqs.push([col, val]); return b; },
      limit: () => b,
      maybeSingle: async () => { ops.push(entry); return { data: table === 'gh_integrations' ? opts.integration ?? null : null, error: null }; },
      insert: (row: Record<string, unknown>) => { entry.op = 'insert'; entry.payload = row; return b; },
      update: (patch: Record<string, unknown>) => { entry.op = 'update'; entry.payload = patch; return b; },
      then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
        ops.push(entry);
        const result = entry.op === 'insert'
          ? { data: null, error: opts.insertError ?? null }
          : entry.op === 'update'
            ? { data: null, error: opts.updateError ?? null }
            : { data: table === 'requisitions' ? opts.requisitions ?? [] : [], error: null };
        return Promise.resolve(result).then(resolve, reject);
      },
    };
    return b;
  };
  return { admin: { from }, ops };
}

/** Greenhouse as the v3 probe sees it. */
function fakeGreenhouse(opts: { tokenStatus?: number; usersStatus?: number; offers?: unknown[] } = {}) {
  const calls: string[] = [];
  const fail = (status: number) => new HarvestError({ status, message: `HTTP ${status}`, requestId: null, responseHeaders: {} });
  return {
    calls,
    getV3Token: async () => { calls.push('token'); if (opts.tokenStatus) throw fail(opts.tokenStatus); return 'token'; },
    harvestV3Fetch: async (_s: unknown, req: { pathOrUrl: string }) => {
      calls.push(req.pathOrUrl);
      if (req.pathOrUrl === '/v3/users' && opts.usersStatus) throw fail(opts.usersStatus);
      return { rows: req.pathOrUrl === '/v3/offers' ? opts.offers ?? [{ id: 1 }] : [{ id: 1 }] };
    },
  };
}

function validator(gh: ReturnType<typeof fakeGreenhouse>) {
  const encrypted: string[] = [];
  const { validateV3 } = loadValidateKey(['validateV3', 'v3Failure', 'jsonResponse'], {
    createV3Session,
    getV3Token: gh.getV3Token,
    harvestV3Fetch: gh.harvestV3Fetch,
    normalizeSubUserId,
    v3CredentialProblem,
    encryptForVault: async (plain: string) => { encrypted.push(plain); return BLOB; },
    HarvestError,
    v3ConnectWrite,
    ORG_HAS_DATA_MESSAGE,
    V3_ONLY_NOT_READY_MESSAGE,
  });
  return { validateV3, encrypted };
}

const INPUT = { client_id: 'client-1', client_secret: 'plain-secret', sub_user_id: null };

describe('greenhouse-validate-key validateV3', () => {
  it('connects a new org with a v3 credential alone: inserts the v3-only row and asks for discovery', async () => {
    const gh = fakeGreenhouse();
    const { admin, ops } = fakeAdmin({ integration: null, requisitions: [] });
    const { validateV3, encrypted } = validator(gh);
    const res: FakeResponse = await validateV3(admin, ORG, USER, INPUT, {});
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, version: 'v3', created: true, offers_visible: true, warning: null, next_step: 'call greenhouse-discover' });
    expect(gh.calls).toEqual(['token', '/v3/users', '/v3/offers']);
    expect(encrypted).toEqual(['plain-secret']);
    const insert = ops.find((o) => o.op === 'insert');
    expect(insert?.table).toBe('gh_integrations');
    expect(insert?.payload).toMatchObject({ organization_id: ORG, encrypted_api_key: null, sync_enabled: true, created_by: USER });
    expect(JSON.stringify(insert?.payload)).not.toContain('plain-secret');
    expect(JSON.stringify(body)).not.toContain('plain-secret');
    expect(ops.some((o) => o.op === 'update')).toBe(false);
  });

  it('updates only the v3 columns on an existing row and never checks for existing data', async () => {
    const gh = fakeGreenhouse({ offers: [] });
    const { admin, ops } = fakeAdmin({ integration: { id: 'integration-1' }, requisitions: [{ req_id: 'REQ-1' }] });
    const { validateV3 } = validator(gh);
    const res: FakeResponse = await validateV3(admin, ORG, USER, { ...INPUT, sub_user_id: '42' }, {});
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, created: false, offers_visible: false, next_step: null });
    expect(body.warning).toMatch(/returned no offers/);
    expect(ops.some((o) => o.table === 'requisitions')).toBe(false);
    expect(ops.some((o) => o.op === 'insert')).toBe(false);
    const update = ops.find((o) => o.op === 'update');
    expect(Object.keys(update?.payload ?? {}).sort()).toEqual(['encrypted_v3_client_secret', 'v3_client_id', 'v3_sub_user_id', 'v3_validated_at']);
    expect(update?.eqs).toEqual([['organization_id', ORG]]);
  });

  it('refuses a new connection into a workspace that already holds rows, before calling Greenhouse', async () => {
    const gh = fakeGreenhouse();
    const { admin, ops } = fakeAdmin({ integration: null, requisitions: [{ req_id: 'DEMO-1' }] });
    const { validateV3, encrypted } = validator(gh);
    const res: FakeResponse = await validateV3(admin, ORG, USER, INPUT, {});
    const body = await res.json();

    expect(res.status).toBe(409);
    expect(body).toEqual({ ok: false, reason: 'org_has_data', message: ORG_HAS_DATA_MESSAGE });
    expect(gh.calls).toEqual([]);
    expect(encrypted).toEqual([]);
    expect(ops.some((o) => o.op === 'insert' || o.op === 'update')).toBe(false);
  });

  it('stores nothing when Greenhouse refuses the credential', async () => {
    const gh = fakeGreenhouse({ tokenStatus: 401 });
    const { admin, ops } = fakeAdmin({ integration: null, requisitions: [] });
    const { validateV3, encrypted } = validator(gh);
    const res: FakeResponse = await validateV3(admin, ORG, USER, INPUT, {});
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body).toMatchObject({ ok: false, reason: 'unauthorized' });
    expect(encrypted).toEqual([]);
    expect(ops.some((o) => o.op === 'insert' || o.op === 'update')).toBe(false);
  });

  it('falls back to the credential-only update when another admin created the row first', async () => {
    const gh = fakeGreenhouse();
    const { admin, ops } = fakeAdmin({ integration: null, requisitions: [], insertError: { code: '23505' } });
    const { validateV3 } = validator(gh);
    const res: FakeResponse = await validateV3(admin, ORG, USER, INPUT, {});
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ ok: true, created: false, next_step: null });
    const update = ops.find((o) => o.op === 'update');
    expect(Object.keys(update?.payload ?? {}).sort()).toEqual(['encrypted_v3_client_secret', 'v3_client_id', 'v3_sub_user_id', 'v3_validated_at']);
  });

  it('says the v3-only connection is not switched on yet when migration 103 is not applied (the null v1 key is refused)', async () => {
    const gh = fakeGreenhouse();
    const { admin } = fakeAdmin({ integration: null, requisitions: [], insertError: { code: '23502' } });
    const { validateV3 } = validator(gh);
    const res: FakeResponse = await validateV3(admin, ORG, USER, INPUT, {});
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, reason: 'not_ready', message: V3_ONLY_NOT_READY_MESSAGE });
  });

  it('reports any other failed persist', async () => {
    const gh = fakeGreenhouse();
    const { admin } = fakeAdmin({ integration: null, requisitions: [], insertError: { code: '42501' } });
    const { validateV3 } = validator(gh);
    const res: FakeResponse = await validateV3(admin, ORG, USER, INPUT, {});
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'persist failed' });
  });

  it('Settings shows the same words as the function', () => {
    const settings = fs.readFileSync(path.resolve(__dirname, '../../productivity-dashboard/components/v2/GreenhouseIntegrationSettings.tsx'), 'utf8');
    expect(settings).toContain(`'${V3_ONLY_NOT_READY_MESSAGE}'`);
  });

  it('rejects malformed input before any lookup', async () => {
    const gh = fakeGreenhouse();
    const { admin, ops } = fakeAdmin({ integration: null });
    const { validateV3 } = validator(gh);
    const res: FakeResponse = await validateV3(admin, ORG, USER, { client_id: '', client_secret: 'x' }, {});
    expect(res.status).toBe(400);
    expect((await res.json()).reason).toBe('invalid_input');
    expect(ops).toEqual([]);
  });
});

// A deleted organization keeps its admins' memberships, so each Greenhouse
// function refuses it by its organizations row before it touches Greenhouse
// or the integration (migration 108; the scheduler skips it too).
describe('organizationRefusal', () => {
  it('lets a live organization through', () => {
    expect(organizationRefusal({ deleted_at: null })).toBeNull();
  });

  it('refuses a deleted organization with 410 and says why', () => {
    expect(organizationRefusal({ deleted_at: '2026-10-01T00:00:00Z' })).toEqual({ status: 410, reason: 'organization_deleted', message: ORGANIZATION_DELETED_MESSAGE });
  });

  it('refuses an organization that does not exist with 404', () => {
    expect(organizationRefusal(null)).toMatchObject({ status: 404, reason: 'organization_not_found' });
  });

  const functionsDir = path.join(__dirname, '../../../supabase/functions');
  it.each([
    ['greenhouse-validate-key', 'validateV3(admin, organizationId'],
    ['greenhouse-backfill', 'runShadowSample(session'],
    ['greenhouse-discover', ".from('gh_integrations')"],
  ])('%s checks the organization before it acts', (fn, firstAction) => {
    const source = fs.readFileSync(path.join(functionsDir, fn, 'index.ts'), 'utf8');
    const guard = source.indexOf('organizationRefusal(orgRow)');
    expect(guard).toBeGreaterThan(-1);
    expect(source.indexOf(".from('organizations')")).toBeLessThan(guard);
    expect(guard).toBeLessThan(source.indexOf(firstAction));
  });
});
