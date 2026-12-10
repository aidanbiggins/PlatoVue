// Tests for server/talentMarket.mjs and api/talent-market.mjs (the talent
// market pilot, 131): matching, BLS parsing, the cache, the PDL credit cap,
// and that a PDL person record is never kept. Fixture lookups and a fake
// Supabase client: no network.
// Run with: node --test scripts/test-talent-market.js
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ORG = '10000000-0000-0000-0000-00000000000a';
const USER = '20000000-0000-0000-0000-000000000001';
const CANARY = 'Zelda Fixture-Private';

const AREA = [
  'state_code\tarea_code\tareatype_code\tarea_name',
  '00\t0000000\tN\tNational',
  '41\t0021660\tM\tEugene, OR',
  '41\t0041420\tM\tSalem, OR',
  '41\t4100006\tM\tBalance of Oregon nonmetropolitan area',
  '06\t0041860\tM\tSan Francisco-Oakland-Fremont, CA',
  '39\t0018140\tM\tColumbus, OH',
].join('\n');
const OCC = [
  'occupation_code\toccupation_name\toccupation_description\tdisplay_level\tselectable\tsort_sequence',
  '170000\tArchitecture and Engineering Occupations\t\t0\tT\t1',
  '172071\tElectrical Engineers\tResearch, design.\t3\tT\t134',
  '172199\tEngineers, All Other\t\t3\tT\t140',
  '172141\tMechanical Engineers\t\t3\tT\t138',
  '533032\tHeavy and Tractor-Trailer Truck Drivers\tDrive a tractor-trailer.\t3\tT\t1053',
  '211021\tDirectors, Religious Activities and Education\t\t3\tT\t300',
].join('\n');
const ALT = [
  'O*NET-SOC Code\tAlternate Title\tShort Title\tSource(s)',
  '17-2071.00\tControls Engineer\tn/a\t08',
  '17-2071.00\tControl Systems Engineer\tn/a\t08',
  '17-2199.08\tControls Engineer\tn/a\t08',
  '17-2141.00\tBuild Engineer\tn/a\t08',
  '53-3032.00\tClass A CDL Driver\tn/a\t08',
  '21-1021.00\tCell Group Director\tn/a\t08',
].join('\n');

let tm;
let api;
before(async () => {
  tm = await import(path.resolve(__dirname, '../server/talentMarket.mjs'));
  api = await import(path.resolve(__dirname, '../api/talent-market.mjs'));
});

function blsBody(values) {
  return { status: 'REQUEST_SUCCEEDED', message: [], Results: { series: Object.entries(values).map(([seriesID, value]) => ({ seriesID, data: [{ year: '2025', period: 'A01', latest: 'true', value }] })) } };
}

function fakeFetch({ bls = {}, pdl = null, calls = [] } = {}) {
  return async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const u = String(url);
    const text = body => ({ ok: true, status: 200, text: async () => body, json: async () => JSON.parse(body) });
    if (u.endsWith('oe.area')) return text(AREA);
    if (u.endsWith('oe.occupation')) return text(OCC);
    if (u.includes('Alternate%20Titles')) return text(ALT);
    if (u.includes('api.bls.gov')) return { ok: true, status: 200, json: async () => blsBody(bls) };
    if (u.includes('peopledatalabs')) return pdl ?? { ok: true, status: 200, json: async () => ({ status: 200, total: 1234, data: [{ full_name: CANARY, work_email: 'zelda@example.com' }] }) };
    throw new Error(`unexpected ${u}`);
  };
}

function fakeDb({ choices = [], cache = [], allowCredit = true, member = true } = {}) {
  const writes = [];
  const rpcs = [];
  const rows = { talent_market_choices: [...choices], talent_market_cache: [...cache] };
  const from = table => {
    const filters = {};
    const api = {
      select() { return api; },
      eq(k, v) { filters[k] = v; return api; },
      in() { return api; },
      maybeSingle: async () => ({ data: rows[table].find(r => Object.entries(filters).every(([k, v]) => r[k] === v)) ?? null, error: null }),
      upsert: async row => { for (const r of [].concat(row)) { writes.push({ table, row: r }); rows[table] = rows[table].filter(x => !(x.source === r.source && x.query_key === r.query_key && x.kind === r.kind && x.key === r.key)); rows[table].push(r); } return { error: null }; },
      then: resolve => resolve({ data: rows[table].filter(r => Object.entries(filters).every(([k, v]) => r[k] === v)), error: null }),
    };
    return api;
  };
  return { from, rpc: async (name, args) => { rpcs.push({ name, args }); return { data: name === 'is_org_member' ? member : allowCredit }; }, writes, rpcs };
}

const METRO_EE = {
  OEUN000000000000017207101: '198750', OEUN000000000000017207113: '120630',
  OEUM002166000000017207101: '480', OEUM002166000000017207113: '110280', OEUM002166000000017207117: '0.85',
};

test('parses BLS areas with their states, and detailed occupations only', () => {
  const areas = tm.parseAreas(AREA);
  assert.deepEqual(areas.find(a => a.code === '0041860').cities, ['san francisco', 'oakland', 'fremont']);
  assert.deepEqual(areas.find(a => a.code === '4100006').states, ['OR']);
  assert.equal(areas.some(a => a.code === '0000000'), false);
  const occ = tm.parseOccupations(OCC);
  assert.equal(occ.has('170000'), false);
  assert.equal(occ.get('172071'), 'Electrical Engineers');
});

test('an office is its metro by name; a place that is not a metro gets the state to pick from; remote is the US', () => {
  const areas = tm.parseAreas(AREA);
  assert.equal(tm.matchPlace(areas, 'Eugene, OR').match.code, '0021660');
  assert.equal(tm.matchPlace(areas, 'San Francisco, CA').match.code, '0041860');
  const lakeside = tm.matchPlace(areas, 'Lakeside, OR');
  assert.equal(lakeside.match, null);
  assert.deepEqual(lakeside.options.map(o => o.name), ['Balance of Oregon nonmetropolitan area', 'Eugene, OR', 'Salem, OR']);
  assert.deepEqual(tm.matchPlace(areas, 'USA - Remote').match, { code: '0000000', name: 'United States', national: true });
  assert.equal(tm.matchPlace(areas, 'AMER').match, null);
});

test('a title matches occupations that share its last word; seniority words are ignored', () => {
  const occ = tm.parseOccupations(OCC);
  const index = tm.buildTitleIndex(ALT, occ);
  const controls = tm.matchOccupation(index, occ, 'Controls Engineer');
  assert.deepEqual(controls.slice(0, 2).map(m => m.code).sort(), ['172071', '172199']);
  assert.equal(controls[0].exact, true);
  // "Cell" alone would pull in a religious director; the job is an engineer.
  const build = tm.matchOccupation(index, occ, 'Sr. Build Cloud Engineer');
  assert.equal(build[0].code, '172141');
  assert.equal(build.some(m => m.code === '211021'), false);
  assert.equal(tm.matchOccupation(index, occ, 'Class A Driver')[0].code, '533032');
});

test('BLS figures: metro and national, a suppressed cell is null, never zero', async () => {
  const fetch = fakeFetch({ bls: { ...METRO_EE, OEUM002166000000017207117: '-' } });
  const out = await tm.fetchBls(fetch, {}, '0021660', '172071');
  assert.equal(out.year, 2025);
  assert.deepEqual(out.area, { employment: 480, medianWage: 110280, locationQuotient: null });
  assert.deepEqual(out.national, { employment: 198750, medianWage: 120630 });
  const national = await tm.fetchBls(fakeFetch({ bls: METRO_EE }), {}, '0000000', '172071');
  assert.equal(national.area, null);
});

test('the whole answer: occupation and metro named, BLS cached per organization, PDL not configured without a key', async () => {
  tm.clearLookupCache();
  const calls = [];
  const db = fakeDb();
  const answer = await tm.talentMarket({ db, fetch: fakeFetch({ bls: METRO_EE, calls }), env: {} }, { organizationId: ORG, userId: USER, title: 'Controls Engineer', office: 'Eugene, OR' });
  assert.equal(answer.place.code, '0021660');
  assert.equal(answer.place.how, 'named');
  assert.equal(answer.bls.status, 'ready');
  assert.equal(answer.pdl.status, 'not_configured');
  assert.equal(calls.filter(c => c.url.includes('peopledatalabs')).length, 0);
  assert.equal(db.writes.filter(w => w.row.source === 'bls').length, 1);
  // A second ask reads the cache, not BLS.
  const before = calls.filter(c => c.url.includes('api.bls.gov')).length;
  await tm.talentMarket({ db, fetch: fakeFetch({ bls: METRO_EE, calls }), env: {} }, { organizationId: ORG, userId: USER, title: 'Controls Engineer', office: 'Eugene, OR', soc: answer.occupation.code });
  assert.equal(calls.filter(c => c.url.includes('api.bls.gov')).length, before);
});

test('PDL: one credit claimed, only the total kept, the person record never stored or returned', async () => {
  tm.clearLookupCache();
  const db = fakeDb();
  const answer = await tm.talentMarket({ db, fetch: fakeFetch({ bls: METRO_EE }), env: { PDL_API_KEY: 'k', PDL_ENABLED: '1' } }, { organizationId: ORG, userId: USER, title: 'Controls Engineer', office: 'Eugene, OR' });
  assert.equal(answer.pdl.status, 'ready');
  assert.equal(answer.pdl.total, 1234);
  assert.equal(db.rpcs.filter(r => r.name === 'claim_pdl_credit').length, 1);
  const everything = JSON.stringify({ answer, writes: db.writes });
  assert.equal(everything.includes(CANARY), false);
  assert.equal(everything.includes('zelda@example.com'), false);
  assert.deepEqual(db.writes.find(w => w.row.source === 'pdl').row.result, { total: 1234 });
});

test('PDL: off until switched on; the monthly cap stops the call; a zero is shown but never cached', async () => {
  tm.clearLookupCache();
  const calls = [];
  const waiting = await tm.talentMarket({ db: fakeDb(), fetch: fakeFetch({ bls: METRO_EE, calls }), env: { PDL_API_KEY: 'k' } }, { organizationId: ORG, userId: USER, title: 'Controls Engineer', office: 'Eugene, OR' });
  assert.equal(waiting.pdl.status, 'not_enabled');
  assert.equal(calls.filter(c => c.url.includes('peopledatalabs')).length, 0);
  const capped = await tm.talentMarket({ db: fakeDb({ allowCredit: false }), fetch: fakeFetch({ bls: METRO_EE, calls }), env: { PDL_API_KEY: 'k', PDL_ENABLED: '1' } }, { organizationId: ORG, userId: USER, title: 'Controls Engineer', office: 'Eugene, OR' });
  assert.equal(capped.pdl.status, 'cap_reached');
  assert.equal(calls.filter(c => c.url.includes('peopledatalabs')).length, 0);
  const zeroDb = fakeDb();
  const none = await tm.talentMarket({ db: zeroDb, fetch: fakeFetch({ bls: METRO_EE, pdl: { ok: false, status: 404, json: async () => ({ status: 404, total: 0 }) } }), env: { PDL_API_KEY: 'k', PDL_ENABLED: '1' } }, { organizationId: ORG, userId: USER, title: 'Controls Engineer', office: 'Eugene, OR' });
  assert.equal(none.pdl.total, 0);
  assert.equal(zeroDb.writes.some(w => w.row.source === 'pdl'), false);
});

test('a visitor outside the organization is told the count is for members, not that credits ran out', async () => {
  tm.clearLookupCache();
  const out = await tm.talentMarket({ db: fakeDb({ allowCredit: false, member: false }), fetch: fakeFetch({ bls: METRO_EE }), env: { PDL_API_KEY: 'k', PDL_ENABLED: '1' } }, { organizationId: ORG, userId: USER, title: 'Controls Engineer', office: 'Eugene, OR' });
  assert.equal(out.pdl.status, 'members_only');
});

test('BLS over its daily limit says so', async () => {
  tm.clearLookupCache();
  const fetch = async (url, init) => (String(url).includes('api.bls.gov') ? { ok: true, status: 200, json: async () => ({ status: 'REQUEST_NOT_PROCESSED', message: ['daily threshold for total number of requests allocated to the user has been reached.'] }) } : fakeFetch()(url, init));
  const out = await tm.talentMarket({ db: fakeDb(), fetch, env: {} }, { organizationId: ORG, userId: USER, title: 'Controls Engineer', office: 'Eugene, OR' });
  assert.equal(out.bls.status, 'error');
  assert.match(out.bls.reason, /daily limit/);
});

test('an admin pick is saved as the organization choice and read back next time', async () => {
  tm.clearLookupCache();
  const db = fakeDb();
  await tm.talentMarket({ db, fetch: fakeFetch({ bls: METRO_EE }), env: {} }, { organizationId: ORG, userId: USER, title: 'Controls Engineer', office: 'Lakeside, OR', areaCode: '0021660', save: true });
  const saved = db.writes.find(w => w.table === 'talent_market_choices');
  assert.deepEqual({ kind: saved.row.kind, key: saved.row.key, code: saved.row.code }, { kind: 'place', key: 'Lakeside, OR', code: '0021660' });
  const again = await tm.talentMarket({ db, fetch: fakeFetch({ bls: METRO_EE }), env: {} }, { organizationId: ORG, userId: USER, title: 'Controls Engineer', office: 'Lakeside, OR' });
  assert.equal(again.place.how, 'saved');
  assert.equal(again.place.name, 'Eugene, OR');
});

test('the route: sign-in required, members only, bad input refused', async () => {
  const jose = await import('jose');
  const pair = await jose.generateKeyPair('ES256');
  const jwk = await jose.exportJWK(pair.publicKey);
  jwk.kid = 'k'; jwk.alg = 'ES256';
  const jwks = jose.createLocalJWKSet({ keys: [jwk] });
  const env = { SUPABASE_URL: 'https://proj.supabase.co', REACT_APP_SUPABASE_ANON_KEY: 'anon' };
  const token = await new jose.SignJWT({ role: 'authenticated' }).setProtectedHeader({ alg: 'ES256', kid: 'k' }).setSubject(USER).setIssuer('https://proj.supabase.co/auth/v1').setExpirationTime('1h').sign(pair.privateKey);
  const member = fakeDb();
  const orgRow = { id: ORG };
  const dbFor = isMember => ({ ...member, from: t => (t === 'organizations' ? { select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: isMember ? orgRow : null }) } : member.from(t)) });
  const call = (handler, body, auth = token) => handler(new Request('https://x/api/talent-market', { method: 'POST', headers: auth ? { authorization: `Bearer ${auth}` } : {}, body: JSON.stringify(body) }));
  const ok = api.createHandler({ env, jwks, fetch: fakeFetch({ bls: METRO_EE }), createClient: async () => dbFor(true), log: () => {} });
  const outsider = api.createHandler({ env, jwks, fetch: fakeFetch({ bls: METRO_EE }), createClient: async () => dbFor(false), log: () => {} });
  assert.equal((await call(ok, { organization_id: ORG, title: 'Controls Engineer' }, null)).status, 401);
  assert.equal((await call(ok, { organization_id: 'not-a-uuid', title: 'x' })).status, 400);
  assert.equal((await call(outsider, { organization_id: ORG, title: 'Controls Engineer', office: 'Eugene, OR' })).status, 403);
  const res = await call(ok, { organization_id: ORG, title: 'Controls Engineer', office: 'Eugene, OR' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).place.name, 'Eugene, OR');
});
