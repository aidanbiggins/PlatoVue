// supabase/functions/weekly-digest: the Monday email, its off link, and the
// send sweep, against a fake Supabase client and a fake Resend. No network,
// no real database (weekly_digests and weekly_digest_prefs are migration
// 136's tables, stubbed here), a real WebCrypto.
// Run with: node --test scripts/test-weekly-digest-email.js
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { webcrypto } = require('node:crypto');

const root = path.resolve(__dirname, '..');
const ORG = '10000000-0000-0000-0000-000000000001';
const ORG_UTC = '10000000-0000-0000-0000-000000000002';
const ALICE = '20000000-0000-0000-0000-000000000001';
const BOB = '20000000-0000-0000-0000-000000000002';
const CAROL = '20000000-0000-0000-0000-000000000003';
const GONE = '20000000-0000-0000-0000-900000093004';
const STAFF = '20000000-0000-0000-0000-000000000009';
const SECRET = 'test-unsubscribe-secret-0123456789';
const PLANTED = 'Zelda Fixture-Private';
const EMAILS = { [ALICE]: 'alice@example.test', [BOB]: 'bob@example.test', [CAROL]: 'carol@example.test', [GONE]: 'gone@example.test', [STAFF]: 'staff@example.test' };
// Monday 21 December 2026, 08:00 in Los Angeles (16:00 UTC). The email that
// goes out then reports on the week of Monday 14 December (lastCompleteWeek).
const MONDAY_8AM_LA = Date.parse('2026-12-21T16:00:00Z');
const WEEK = '2026-12-14';
const APP = 'https://app.platovue.com';
const tagged = (p) => `${APP}${p}?src=weekly_email&wk=${WEEK}`;

const transpile = (file) => ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;

function fixedDate(nowMs) {
  return class FixedDate extends Date {
    constructor(...args) { if (args.length === 0) super(nowMs); else super(...args); }
    static now() { return nowMs; }
  };
}

function loadCompose(nowMs = MONDAY_8AM_LA) {
  const exports = {};
  vm.runInNewContext(transpile(path.join(root, 'supabase/functions/weekly-digest/compose.ts')), {
    exports, module: { exports }, crypto: webcrypto, TextEncoder, btoa, atob, Intl, URL, Date: fixedDate(nowMs),
  });
  return exports;
}
const compose = loadCompose();

// A draft as the builder stores it: WeeklyDigestContent from
// src/shared/weeklyDigest.ts (version 'weekly-digest/3'), hand-built to that
// interface. Absolute links on the app's
// origin, already tagged with src and wk.
const HIRES = { key: 'hires', page: 'Command Center', text: '2 hires last week, 1 more than the week before.', href: tagged('/command-center'), chart: { weeks: [{ label: 'Nov 30', hires: 4 }, { label: 'Dec 7', hires: 1 }, { label: 'Dec 14', hires: 2 }] } };
const OFFERS = { key: 'offers', page: 'Offers', text: 'Offers out: 3 live now, below the 26-week high of 6.', href: tagged('/diagnose/offers'), chart: { live: 3, high: 6, weeks: 26 } };
const ACTIVITY = { key: 'activity', page: 'Overview', text: 'Last week: ...', href: tagged('/diagnose/overview'), chart: { stages: [{ name: 'Recruiter screens', last: 12, prior: 15 }, { name: 'HM screens', last: null, prior: null }, { name: 'Onsites', last: 4, prior: 4 }], applied: { last: 1743, prior: 1700 } } };
function content(over = {}) {
  return {
    version: 'weekly-digest/3',
    week: { start: WEEK, end: '2026-12-20', label: 'Dec 14 – Dec 20' },
    timezone: 'America/Los_Angeles',
    what_changed: [HIRES, OFFERS, ACTIVITY],
    roles: {
      basis: 'owned',
      count: 4,
      open: 16,
      more_href: tagged('/open-req-status').replace('?', '?recruiters=rec-1&'),
      everyone: { count: 30, open: 90 },
      items: [
        { req_number: '1001', req_title: 'Account Executive', signal: 'No recorded stage movement', wait: null, idle_days: 12, href: tagged('/open-req-status/REQ-1') },
        { req_number: null, req_title: 'Data Engineer', signal: 'Onsite: longer than the historical comparison', wait: { stage: 'Onsite', days: 24, usual_days: 6 }, idle_days: null, href: tagged('/open-req-status/REQ-2') },
      ],
    },
    actions: { basis: 'owned', items: [{ title: 'Give interview feedback', more: 2, req_number: '1002', req_title: 'Data Engineer', reason: '3d waiting, 1d overdue', href: tagged('/open-req-status/REQ-2') }] },
    streak: { weeks: 3, line: '3 weeks in a row you cleared your actions' },
    ...over,
  };
}
const read = (c, week = WEEK) => compose.readDigestContent(c, week, APP);
const problems = (c, week = WEEK) => [...compose.digestContentProblems(c, week, APP)];
const render = (c, unsubscribeUrl = 'https://proj.supabase.co/functions/v1/weekly-digest?unsubscribe=tok') => {
  const parsed = read(c);
  assert.ok(parsed, `readable: ${problems(c).join(',')}`);
  return compose.composeWeeklyDigest(parsed, { workspace: 'Acme <Hiring>', appUrl: `${APP}/`, unsubscribeUrl });
};

// ---------------------------------------------------------------------------
// compose
// ---------------------------------------------------------------------------

test('a candidate or application field anywhere refuses the draft, naming the field and never its value', () => {
  const planted = content({
    candidate_name: PLANTED,
    roles: { count: 1, items: [{ req_number: null, req_title: 'Account Executive', signal: null, href: tagged('/open-req-status/REQ-1'), candidate_id: 'cand-77', application_id: 'app-88' }] },
  });
  const found = problems(planted);
  assert.ok(found.includes('forbidden_field:candidate_name'), found.join(','));
  assert.ok(found.some(p => p.endsWith('.candidate_id')));
  assert.ok(found.some(p => p.endsWith('.application_id')));
  assert.doesNotMatch(found.join(','), new RegExp(`${PLANTED}|cand-77|app-88`));
  assert.equal(read(planted), null);
  assert.deepEqual(problems(content()), []);
});

test('a draft of another shape or version is refused, never sent as a near-empty email', () => {
  const refused = (c, why, week = WEEK) => { assert.equal(read(c, week), null, why); assert.ok(problems(c, week).length > 0, why); };
  // The shape this function first guessed (before the builder existed): every section would have read as empty.
  refused({
    week_start: WEEK,
    attention: { count: 3, roles: [{ req_id: 'REQ-1', req_title: 'x', reason: null, path: '/open-req-status/REQ-1' }] },
    actions: { items: [{ title: 'x', req_id: null, req_title: null, reason: null, path: '/command-center' }] },
    streak: 3,
    changes: [{ text: 'x', path: '/command-center' }],
  }, 'the old self-defined shape');
  refused({ ...content(), version: 'weekly-digest/1' }, 'another version');
  const { version: _v, ...noVersion } = content();
  refused(noVersion, 'no version');
  refused(content(), 'a week that is not the row\'s', '2026-12-21');
  refused(content({ week: { start: '14 Dec' } }), 'a week that is not a date');
  refused(content({ actions: { basis: 'owned', items: [{ title: 'x', reason: 'y', path: '/command-center' }] } }), 'an action without its link');
  refused(content({ actions: [{ title: 'x', href: tagged('/command-center') }] }), 'actions as a plain list');
  refused(content({ roles: { count: 3, top: [] } }), 'the pack\'s roles shape');
  refused(content({ roles: { count: 1, items: [content().roles.items[0], content().roles.items[1]] } }), 'fewer roles counted than listed');
  refused(content({ roles: { count: 1, items: [{ req_title: '', href: tagged('/open-req-status/1') }] } }), 'a role without a title');
  refused(content({ what_changed: { text: 'x' } }), 'what changed not a list');
  refused(content({ streak: 3 }), 'a streak that is not { weeks }');
  refused(content({ roles: { ...content().roles, basis: undefined } }), 'roles that do not say whose');
  refused(content({ roles: { ...content().roles, more_href: 'https://evil.example/' } }), 'a more link off the app');
  refused(content({ roles: { ...content().roles, open: 3 } }), 'more roles counted than are open');
  refused(content({ what_changed: [{ ...HIRES, chart: undefined }] }), 'a line without its chart');
  refused(content({ what_changed: [{ ...HIRES, chart: { weeks: [{ label: 'Dec 14', hires: -1 }] } }] }), 'a chart number that is not a count');
  refused(content({ what_changed: [{ ...HIRES, key: 'other' }] }), 'a line of an unknown kind');
  // Sections the member may not open are null: left out, not refused.
  assert.deepEqual(problems(content({ roles: null, actions: null, what_changed: [] })), []);
  // A line with nothing to say is left out.
  assert.equal(read(content({ what_changed: [{ ...HIRES, text: '  ' }] })).changes.length, 0);
});

test('a link off the app\'s own origin refuses the draft', () => {
  for (const href of ['https://evil.example/x', 'https://app.platovue.com.evil.example/', 'http://app.platovue.com/open-req-status', ['java', 'script:alert(1)'].join(''), '//evil.example/a', '/open-req-status/REQ-1', 'https://user:pw@app.platovue.com/']) {
    assert.equal(read(content({ what_changed: [{ ...HIRES, text: 'x', href }] })), null, href);
    assert.ok(problems(content({ what_changed: [{ ...HIRES, text: 'x', href }] })).includes('unreadable:what_changed[0].href'), href);
  }
});

test('every link is absolute and tagged src=weekly_email&wk=<week>, the off link is not, and the html is escaped', () => {
  const email = render(content());
  const hrefs = [...email.html.matchAll(/href="([^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&'));
  assert.ok(hrefs.length >= 6);
  for (const href of hrefs) assert.match(href, /^https:\/\//, href);
  const appLinks = hrefs.filter(h => h.startsWith(`${APP}/`));
  assert.ok(appLinks.length >= 5);
  for (const href of appLinks) {
    const u = new URL(href);
    assert.equal(u.searchParams.get('src'), 'weekly_email', href);
    assert.equal(u.searchParams.get('wk'), WEEK, href);
  }
  assert.ok(appLinks.includes(tagged('/open-req-status')), 'the "more" line');
  assert.ok(appLinks.includes(tagged('/')), 'Open PlatoVue');
  assert.ok(hrefs.includes('https://proj.supabase.co/functions/v1/weekly-digest?unsubscribe=tok'), 'the off link, untagged');
  for (const line of email.text.split('\n').filter(l => /:\/\//.test(l))) assert.match(line.trim(), /(^|: )https:\/\//, line);
  assert.ok(email.text.split('\n').map(l => l.trim()).includes(tagged('/open-req-status/REQ-1')));
  assert.match(email.html, /Acme &lt;Hiring&gt;/);
  assert.doesNotMatch(email.html, /<Hiring>/);
});

test('the subject is one line and counts the roles that need you; none says just "Your PlatoVue week"', () => {
  assert.equal(render(content()).subject, 'Your PlatoVue week: 4 of your roles need you');
  assert.equal(render(content({ roles: { ...content().roles, count: 1, open: 9, items: [] } })).subject, 'Your PlatoVue week: 1 of your roles needs you');
  assert.equal(render(content({ roles: { ...content().roles, count: 0, open: 9, items: [] } })).subject, 'Your PlatoVue week');
  assert.equal(render(content({ roles: null })).subject, 'Your PlatoVue week');
  // Someone who owns no role is never told that roles need them.
  const scope = render(content({ roles: { ...content().roles, basis: 'scope', everyone: null }, actions: { ...content().actions, basis: 'scope' } }));
  assert.ok(render(content()).html.includes('/open-req-status?recruiters=rec-1&amp;src=weekly_email'), 'the rest open on their own roles');
  assert.equal(scope.subject, 'Your PlatoVue week');
  assert.match(scope.text, /Roles that need attention\n4 of 16 open roles/);
  assert.match(scope.text, /\nOpen actions\n/);
  assert.doesNotMatch(scope.text, /your roles|need you|\nYour actions/i);
  for (const c of [content(), content({ roles: null })]) assert.doesNotMatch(render(c).subject, /[\r\n]/);
});

test('sections in order, the streak line only from 2 weeks, the footer and the off link', () => {
  const email = render(content());
  const order = ['PlatoVue: Acme <Hiring>, week of Dec 14 – Dec 20', '2 hires last week, 1 more than the week before.', 'Hires each week: Nov 30 4, Dec 7 1, Dec 14 2', 'Your roles that need you', '4 of your 16 open roles', '1001 Account Executive (No recorded stage move in 12 weekdays)', 'Data Engineer (Onsite: the typical person there has waited 24 days; usually 6 days)', '2 more on Open req status', 'All the roles you can see: 30 of 90 need attention', 'Your actions', 'Give interview feedback (1002 Data Engineer: 3 days waiting, 1 day overdue. 2 more on this role)', '3 weeks in a row you cleared your actions', 'Offers out: 3 live now', 'Interviews held last week', 'Recruiter screens: 12, 3 fewer than the week before', 'HM screens: not recorded', 'Onsites: 4, the same as the week before', '1,743 applications received, 43 more than the week before.', 'You get this every Monday because you are a member of Acme <Hiring> on PlatoVue.', 'Turn off this email: https://proj.supabase.co/functions/v1/weekly-digest?unsubscribe=tok'];
  let at = -1;
  for (const piece of order) { const i = email.text.indexOf(piece); assert.ok(i > at, `${piece} in order`); at = i; }
  assert.match(email.text, /2 more on Open req status/);
  assert.match(email.html, /Turn off this email<\/a>/);
  assert.doesNotMatch(render(content({ streak: { weeks: 1, line: null } })).text, /in a row/);
  assert.doesNotMatch(render(content({ streak: null })).text, /in a row/);
  // Command Center closed: no actions section, and no streak with it.
  assert.doesNotMatch(render(content({ actions: null })).text, /Your actions|in a row/);
  // No roles need the member: said once, plainly.
  assert.match(render(content({ roles: { ...content().roles, count: 0, open: 9, items: [] } })).text, /None of your roles needs you this week\./);
});

test('charts draw the draft\'s own numbers as table cells, to one scale; an unknown count draws no bar and is never 0', () => {
  const { html } = render(content());
  // Hires columns: the tallest week fills the plot, the rest in proportion, only last week in the brand blue.
  const columns = [...html.matchAll(/width="24" height="(\d+)" bgcolor="(#[0-9a-f]+)"/g)].map(m => [Number(m[1]), m[2]]);
  assert.deepEqual(columns, [[84, '#94a3b8'], [21, '#94a3b8'], [42, '#0284c7']]);
  // Waits 24 and 6 days; offers 3 of 6; interviews 12, 15, 4, 4 of 15.
  const bars = [...html.matchAll(/<td width="(\d+)%" height="12" bgcolor="(#[0-9a-f]+)"/g)].map(m => [Number(m[1]), m[2]]);
  assert.deepEqual(bars, [[100, '#0284c7'], [25, '#94a3b8'], [50, '#0284c7'], [100, '#94a3b8'], [80, '#0284c7'], [100, '#94a3b8'], [27, '#0284c7'], [27, '#94a3b8']]);
  assert.match(html, /HM screens<\/td>.*?Not recorded/s);
  assert.match(html, /width:25%"><tr><td height="8"/, '4 of 16 open roles');
  assert.doesNotMatch(html, /<svg|<script|<canvas/);
  // A week of no hires keeps its 0 and draws no column.
  const none = render(content({ what_changed: [{ ...HIRES, chart: { weeks: [{ label: 'Dec 7', hires: 0 }, { label: 'Dec 14', hires: 2 }] } }] })).html;
  assert.equal([...none.matchAll(/width="24" height="/g)].length, 1);
  // Nothing to compare the offers with: the count alone, no bar.
  assert.doesNotMatch(render(content({ roles: null, what_changed: [{ ...OFFERS, chart: { live: 3, high: null, weeks: 26 } }] })).html, /height="12"/);
});

test('the header carries the brand: the app\'s icon at one fixed address, and the name as text', () => {
  const { html } = render(content());
  const images = [...html.matchAll(/<img src="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(images, [`${APP}/favicon-192.png`], 'one image, no reader or week in its address');
  assert.match(html, />PlatoVue<\/td>/);
  assert.match(html, /Dec 14 – Dec 20/);
});

test('the email\'s own links name the workspace the builder\'s links name', () => {
  const href = `${tagged('/command-center')}&workspace=${ORG}`;
  const { html } = render(content({ what_changed: [{ ...HIRES, href }] }));
  assert.ok(html.includes(`${APP}/?src=weekly_email&amp;wk=${WEEK}&amp;workspace=${ORG}`));
  assert.ok(html.includes(`${APP}/open-req-status?src=weekly_email&amp;wk=${WEEK}&amp;workspace=${ORG}`));
});

test('every email carries List-Unsubscribe and List-Unsubscribe-Post pointing at the off link', () => {
  const email = render(content(), 'https://proj.supabase.co/functions/v1/weekly-digest?unsubscribe=abc');
  assert.equal(email.headers['List-Unsubscribe'], '<https://proj.supabase.co/functions/v1/weekly-digest?unsubscribe=abc>');
  assert.equal(email.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
});

test('the send time: the week reported on is last week; it goes from the next Monday 07:00 organization time, that week only', () => {
  const at = (iso) => new Date(iso);
  const LA = 'America/Los_Angeles';
  assert.equal(compose.reportWeekStart(at('2026-12-21T16:00:00Z'), LA), '2026-12-14');
  // Sunday 23:30 in Los Angeles is Monday 07:30 UTC: the week of the 14th is still running there.
  assert.equal(compose.currentWeekStart(at('2026-12-21T07:30:00Z'), LA), '2026-12-14');
  assert.equal(compose.reportWeekStart(at('2026-12-21T07:30:00Z'), LA), '2026-12-07');
  assert.equal(compose.sendDue('2026-12-14', at('2026-12-21T07:30:00Z'), LA), 'not_this_week');
  assert.equal(compose.reportWeekStart(at('2026-12-21T07:30:00Z'), 'UTC'), '2026-12-14');
  // Monday 06:59 and 07:00 in Los Angeles (PST, UTC-8).
  assert.equal(compose.sendDue('2026-12-14', at('2026-12-21T14:59:00Z'), LA), 'not_yet');
  assert.equal(compose.sendDue('2026-12-14', at('2026-12-21T15:00:00Z'), LA), 'due');
  // Later that week still goes (a retry); the following Monday it is two weeks old and never goes.
  assert.equal(compose.sendDue('2026-12-14', at('2026-12-24T15:00:00Z'), LA), 'due');
  assert.equal(compose.sendDue('2026-12-14', at('2026-12-28T16:00:00Z'), LA), 'not_this_week');
  // The week still running is not sent.
  assert.equal(compose.sendDue('2026-12-21', at('2026-12-24T15:00:00Z'), LA), 'not_this_week');
  // The Monday after clocks go forward (Sunday 14 March 2027): 07:00 PDT is 14:00 UTC.
  assert.equal(compose.sendDue('2027-03-08', at('2027-03-15T13:59:00Z'), LA), 'not_yet');
  assert.equal(compose.sendDue('2027-03-08', at('2027-03-15T14:00:00Z'), LA), 'due');
  assert.equal(compose.safeTimezone('Not/AZone'), 'UTC');
  assert.equal(compose.safeTimezone(undefined), 'UTC');
  // A year boundary counts calendar days.
  assert.equal(compose.currentWeekStart(at('2027-01-01T12:00:00Z'), 'UTC'), '2026-12-28');
  assert.equal(compose.reportWeekStart(at('2027-01-04T08:00:00Z'), 'UTC'), '2026-12-28');
});

test('the allowlist: unset or empty means no limit', () => {
  assert.equal(compose.parseAllowlist(undefined), null);
  assert.equal(compose.parseAllowlist(' , '), null);
  assert.deepEqual([...compose.parseAllowlist(` ${ALICE.toUpperCase()} ,${BOB}`)], [ALICE, BOB]);
});

// ---------------------------------------------------------------------------
// The function, against a fake Supabase and a fake Resend
// ---------------------------------------------------------------------------

function seedDb(over = {}) {
  return {
    organizations: [{ id: ORG, name: 'Acme Hiring', deleted_at: null }, { id: ORG_UTC, name: 'Utc Org', deleted_at: null }],
    organization_settings: [{ organization_id: ORG, config: { timezone: 'America/Los_Angeles' } }],
    organization_members: [ALICE, BOB, CAROL].map(user_id => ({ organization_id: ORG, user_id, role: 'member' })),
    super_admins: [{ user_id: STAFF }],
    weekly_digest_prefs: [],
    weekly_digests: [ALICE, BOB, CAROL, GONE].map(user_id => ({ organization_id: ORG, user_id, week_start: WEEK, content: content(), status: 'draft', skip_reason: null, resend_id: null, error: null, sent_at: null })),
    ...over,
  };
}

function fakeAdmin(db, failTables = []) {
  const writes = [];
  function exec(s) {
    if (failTables.includes(s.table)) return { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    const table = db[s.table] ?? (db[s.table] = []);
    const match = (r) => s.filters.every(f => f(r));
    if (s.op === 'update') {
      writes.push({ table: s.table, op: 'update', values: s.values });
      const hit = table.filter(match);
      for (const r of hit) Object.assign(r, s.values);
      return { data: s.cols ? hit.map(r => ({ ...r })) : null, error: null };
    }
    if (s.op === 'upsert') {
      writes.push({ table: s.table, op: 'upsert', values: s.values });
      const keys = s.opts.onConflict.split(',');
      const i = table.findIndex(r => keys.every(k => r[k] === s.values[k]));
      if (i >= 0) Object.assign(table[i], s.values); else table.push({ ...s.values });
      return { data: null, error: null };
    }
    let rows = table.filter(match);
    if (s.order) rows = [...rows].sort((a, b) => (a[s.order.col] < b[s.order.col] ? -1 : a[s.order.col] > b[s.order.col] ? 1 : 0) * (s.order.ascending ? 1 : -1));
    if (s.limit != null) rows = rows.slice(0, s.limit);
    if (s.single) return { data: rows[0] ? { ...rows[0] } : null, error: null };
    return { data: rows.map(r => ({ ...r })), error: null };
  }
  function builder(tableName) {
    const s = { table: tableName, filters: [], op: 'select', limit: null };
    const b = {
      select(cols) { s.cols = cols; return b; },
      eq(col, v) { s.filters.push(r => r[col] === v); return b; },
      gte(col, v) { s.filters.push(r => r[col] >= v); return b; },
      order(col, opts = {}) { s.order = { col, ascending: opts.ascending !== false }; return b; },
      limit(n) { s.limit = n; return b; },
      maybeSingle() { s.single = true; return b; },
      update(values) { s.op = 'update'; s.values = values; return b; },
      upsert(values, opts) { s.op = 'upsert'; s.values = values; s.opts = opts; return b; },
      // The filter and the write happen in one step, as one UPDATE does in Postgres.
      then(resolve, reject) { return Promise.resolve().then(() => exec(s)).then(resolve, reject); },
    };
    return b;
  }
  return {
    writes,
    from: (t) => builder(t),
    auth: {
      getUser: async (jwt) => (jwt === 'jwt-staff' ? { data: { user: { id: STAFF, email: EMAILS[STAFF] } }, error: null }
        : jwt === 'jwt-alice' ? { data: { user: { id: ALICE, email: EMAILS[ALICE] } }, error: null }
          : { data: { user: null }, error: { message: 'bad jwt' } }),
      admin: { getUserById: async (id) => ({ data: { user: EMAILS[id] ? { id, email: EMAILS[id] } : null }, error: null }) },
    },
  };
}

function runtime({ db = seedDb(), env = {}, nowMs = MONDAY_8AM_LA, resendStatus = 200, failTables = [] } = {}) {
  let handler;
  const logs = [];
  const sends = [];
  const admin = fakeAdmin(db, failTables);
  const fullEnv = { SUPABASE_URL: 'https://proj.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'service-role', GH_CRON_SECRET: 'cron-secret', RESEND_API_KEY: 're_test', DIGEST_UNSUB_SECRET: SECRET, ...env };
  const fakeFetch = async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails');
    sends.push({ headers: init.headers, body: JSON.parse(init.body) });
    const status = typeof resendStatus === 'function' ? resendStatus(sends.length) : resendStatus;
    return new Response(JSON.stringify(status === 200 ? { id: `re_${sends.length}` } : { message: `rejected ${sends[sends.length - 1].body.to[0]}` }), { status });
  };
  const recordingConsole = { log: (...a) => logs.push(a.map(String).join(' ')), error: (...a) => logs.push(a.map(String).join(' ')), warn: (...a) => logs.push(a.map(String).join(' ')) };
  const modules = new Map();
  const context = {
    console: recordingConsole, URL, Request, Response, Headers, TextEncoder, TextDecoder, atob, btoa, setTimeout, clearTimeout, Intl,
    crypto: webcrypto, fetch: fakeFetch, Date: fixedDate(nowMs), Deno: { env: { get: (k) => fullEnv[k] } },
  };
  const load = (filename) => {
    if (modules.has(filename)) return modules.get(filename);
    const exports = {};
    modules.set(filename, exports);
    vm.runInNewContext(transpile(filename), {
      ...context, exports,
      require: (specifier) => {
        if (specifier.includes('deno.land')) return { serve: (cb) => { handler = cb; } };
        if (specifier.includes('esm.sh')) return { createClient: () => admin };
        if (specifier.endsWith('/cors.ts')) return { buildCorsHeaders: (_req, extra = {}) => ({ allowed: true, headers: { 'Access-Control-Allow-Origin': 'https://www.platovue.com', ...extra } }) };
        return load(path.resolve(path.dirname(filename), specifier));
      },
    }, { filename });
    return exports;
  };
  load(path.join(root, 'supabase/functions/weekly-digest/index.ts'));
  return { handler, logs, sends, db, admin };
}

const ENABLED = { DIGEST_EMAILS_ENABLED: '1' };
async function sweep(handler, body = {}, headers = { 'x-gh-cron-secret': 'cron-secret' }) {
  const res = await handler(new Request('https://proj.supabase.co/functions/v1/weekly-digest', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
}
async function unsubscribe(handler, token, method = 'GET') {
  const res = await handler(new Request(`https://proj.supabase.co/functions/v1/weekly-digest?unsubscribe=${encodeURIComponent(token)}`, {
    method, ...(method === 'POST' ? { headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' } : {}),
  }));
  return { status: res.status, type: res.headers.get('content-type'), text: await res.text() };
}
const row = (db, user) => db.weekly_digests.find(r => r.user_id === user);
const snapshot = (db) => JSON.stringify(db);

test('unsubscribe: a good token turns the email off without sign-in, by link or one-click POST, every time', async () => {
  const rt = runtime();
  const token = await compose.unsubscribeToken(SECRET, ALICE, ORG);
  const first = await unsubscribe(rt.handler, token);
  assert.equal(first.status, 200);
  assert.match(first.type, /^text\/plain/);
  assert.equal(first.text.trim(), 'You will not get the Monday email from Acme Hiring any more. You can turn it back on in PlatoVue under Settings.');
  assert.deepEqual(rt.db.weekly_digest_prefs.map(({ user_id, organization_id, enabled }) => ({ user_id, organization_id, enabled })), [{ user_id: ALICE, organization_id: ORG, enabled: false }]);
  const again = await unsubscribe(rt.handler, token, 'POST');
  assert.equal(again.status, 200);
  assert.equal(again.text, first.text);
  assert.equal(rt.db.weekly_digest_prefs.length, 1, 'idempotent: still one row');
  assert.equal(rt.db.weekly_digest_prefs[0].enabled, false);
  // A setting turned back on in the app is turned off again by the link.
  rt.db.weekly_digest_prefs[0].enabled = true;
  assert.equal((await unsubscribe(rt.handler, token)).status, 200);
  assert.equal(rt.db.weekly_digest_prefs[0].enabled, false);
});

test('unsubscribe: forged and garbled tokens get a 400 plain page and change nothing', async () => {
  const rt = runtime();
  const forged = await compose.unsubscribeToken('some-other-secret', ALICE, ORG);
  const good = Buffer.from(await compose.unsubscribeToken(SECRET, ALICE, ORG), 'base64url').toString();
  const [, , sig] = good.split('|');
  const swapped = Buffer.from(`${BOB}|${ORG}|${sig}`).toString('base64url');
  const twoParts = Buffer.from(`${ALICE}|${ORG}`).toString('base64url');
  const notIds = Buffer.from(`alice|acme|${sig}`).toString('base64url');
  for (const token of [forged, swapped, twoParts, notIds, '', '%%%', 'abc', 'x'.repeat(600)]) {
    const res = await unsubscribe(rt.handler, token);
    assert.equal(res.status, 400, `token ${token.slice(0, 20)}`);
    assert.match(res.type, /^text\/plain/);
    assert.equal(res.text.trim(), 'This link is not valid. You can turn the Monday email off in PlatoVue under Settings.');
  }
  assert.equal(rt.db.weekly_digest_prefs.length, 0);
  assert.equal(rt.admin.writes.length, 0);
});

test('unsubscribe without the secret configured refuses rather than guessing', async () => {
  const rt = runtime({ env: { DIGEST_UNSUB_SECRET: '' } });
  const res = await unsubscribe(rt.handler, await compose.unsubscribeToken(SECRET, ALICE, ORG));
  assert.equal(res.status, 503);
  assert.equal(rt.db.weekly_digest_prefs.length, 0);
});

test('off unless DIGEST_EMAILS_ENABLED=1: the sweep sends nothing and writes nothing', async () => {
  for (const env of [{}, { DIGEST_EMAILS_ENABLED: 'true' }, { DIGEST_EMAILS_ENABLED: '0' }]) {
    const rt = runtime({ env });
    const before = snapshot(rt.db);
    const res = await sweep(rt.handler);
    assert.equal(res.status, 200);
    assert.equal(res.body.enabled, false);
    assert.equal(res.body.dry_run, true);
    assert.equal(rt.sends.length, 0);
    assert.equal(rt.admin.writes.length, 0);
    assert.equal(snapshot(rt.db), before);
    assert.deepEqual(res.body.user_ids.would_send.sort(), [ALICE, BOB, CAROL].sort());
  }
});

test('dry_run answers with counts and user ids only and writes nothing, even when on', async () => {
  const db = seedDb();
  db.weekly_digest_prefs.push({ user_id: BOB, organization_id: ORG, enabled: false });
  const rt = runtime({ db, env: ENABLED });
  const before = snapshot(rt.db);
  const res = await sweep(rt.handler, { dry_run: true });
  assert.equal(res.body.dry_run, true);
  assert.deepEqual(res.body.counts, { would_send: 2, would_skip_unsubscribed: 1, would_skip_not_member: 1 });
  assert.deepEqual(res.body.user_ids.would_send.sort(), [ALICE, CAROL].sort());
  assert.equal(rt.sends.length, 0);
  assert.equal(rt.admin.writes.length, 0);
  assert.equal(snapshot(rt.db), before);
  const text = JSON.stringify(res.body);
  assert.doesNotMatch(text, /@|subject|Roles that need you|Account Executive/);
});

test('claim: two sweeps at once send each draft once, with the org:user:week idempotency key and the off-link headers', async () => {
  const rt = runtime({ env: ENABLED });
  const [a, b] = await Promise.all([sweep(rt.handler), sweep(rt.handler)]);
  assert.equal(rt.sends.length, 3, 'Alice, Bob and Carol, once each');
  assert.equal((a.body.counts.sent ?? 0) + (b.body.counts.sent ?? 0), 3);
  assert.equal((a.body.counts.already_claimed ?? 0) + (b.body.counts.already_claimed ?? 0), 3);
  assert.deepEqual(rt.sends.map(s => s.body.to[0]).sort(), [EMAILS[ALICE], EMAILS[BOB], EMAILS[CAROL]].sort());
  for (const s of rt.sends) {
    const user = Object.keys(EMAILS).find(id => EMAILS[id] === s.body.to[0]);
    assert.equal(s.headers['Idempotency-Key'], `${ORG}:${user}:${WEEK}`);
    assert.match(s.body.headers['List-Unsubscribe'], /^<https:\/\/proj\.supabase\.co\/functions\/v1\/weekly-digest\?unsubscribe=[A-Za-z0-9_%-]+>$/);
    assert.equal(s.body.headers['List-Unsubscribe-Post'], 'List-Unsubscribe=One-Click');
    assert.equal(s.body.subject, 'Your PlatoVue week: 4 of your roles need you');
    // The link in the header is this member's own.
    const token = decodeURIComponent(s.body.headers['List-Unsubscribe'].match(/unsubscribe=([^>]+)>/)[1]);
    assert.deepEqual({ ...(await compose.verifyUnsubscribeToken(SECRET, token)) }, { userId: user, organizationId: ORG });
  }
  for (const user of [ALICE, BOB, CAROL]) {
    const r = row(rt.db, user);
    assert.equal(r.status, 'sent');
    assert.match(r.resend_id, /^re_\d$/);
    assert.ok(r.sent_at);
  }
  assert.equal(row(rt.db, GONE).status, 'skipped');
  assert.equal(row(rt.db, GONE).skip_reason, 'not_member');
  assert.equal(JSON.stringify(row(rt.db, GONE).sent_action_ids), '[]');
  // A third sweep finds nothing left to send.
  await sweep(rt.handler);
  assert.equal(rt.sends.length, 3);
  for (const line of rt.logs) assert.doesNotMatch(line, /@/);
});

test('the allowlist limits who is sent to; everyone else\'s draft is left as it was', async () => {
  const rt = runtime({ env: { ...ENABLED, DIGEST_ALLOWLIST: `${ALICE}, ${GONE}` } });
  const bobBefore = JSON.stringify(row(rt.db, BOB));
  const res = await sweep(rt.handler);
  assert.deepEqual(rt.sends.map(s => s.body.to[0]), [EMAILS[ALICE]]);
  assert.equal(res.body.counts.not_allowlisted, 2);
  assert.equal(JSON.stringify(row(rt.db, BOB)), bobBefore);
  assert.equal(row(rt.db, CAROL).status, 'draft');
  assert.equal(row(rt.db, ALICE).status, 'sent');
});

test('the first week: earlier drafts are held untouched, that week goes, and a bad value sends nothing', async () => {
  const held = runtime({ env: { ...ENABLED, DIGEST_FIRST_WEEK: '2026-12-28' } });
  const res = await sweep(held.handler);
  assert.equal(held.sends.length, 0);
  assert.equal(res.body.counts.before_first_week, 4);
  assert.equal(held.admin.writes.length, 0);
  const on = runtime({ env: { ...ENABLED, DIGEST_FIRST_WEEK: WEEK } });
  await sweep(on.handler);
  assert.equal(on.sends.length, 3);
  for (const bad of ['2026-12-29', '2026-02-30', 'Jan 4', '2027-13-01']) {
    const off = runtime({ env: { ...ENABLED, DIGEST_FIRST_WEEK: bad } });
    assert.equal((await sweep(off.handler)).status, 500, bad);
    assert.equal(off.sends.length, 0, bad);
    assert.equal(off.admin.writes.length, 0, bad);
  }
});

test('turned off since the draft was built: skipped, not sent', async () => {
  const db = seedDb();
  db.weekly_digest_prefs.push({ user_id: CAROL, organization_id: ORG, enabled: false }, { user_id: BOB, organization_id: ORG, enabled: true });
  const rt = runtime({ db, env: ENABLED });
  await sweep(rt.handler);
  assert.deepEqual(rt.sends.map(s => s.body.to[0]).sort(), [EMAILS[ALICE], EMAILS[BOB]].sort());
  assert.equal(row(rt.db, CAROL).status, 'skipped');
  assert.equal(row(rt.db, CAROL).skip_reason, 'unsubscribed');
  // Never sent: it carries no actions into next week's streak check.
  assert.equal(JSON.stringify(row(rt.db, CAROL).sent_action_ids), '[]');
});

test('nothing goes before Monday 07:00 organization time; a draft two weeks old or for the week still running never goes', async () => {
  const early = runtime({ env: ENABLED, nowMs: Date.parse('2026-12-21T14:30:00Z') });
  const res = await sweep(early.handler);
  assert.equal(early.sends.length, 0);
  assert.equal(res.body.counts.not_yet, 4);
  for (const week of ['2026-12-07', '2026-12-21']) {
    // Two weeks old, or the week still running: neither goes.
    const db = seedDb();
    for (const r of db.weekly_digests) { r.week_start = week; r.content = { ...r.content, week: { ...r.content.week, start: week } }; }
    const off = runtime({ db, env: ENABLED });
    const res2 = await sweep(off.handler);
    assert.equal(off.sends.length, 0, week);
    assert.equal(res2.body.counts.not_this_week, 4, week);
    assert.equal(off.admin.writes.length, 0, week);
  }
});

test('a failed timezone read sends nothing for that organization rather than guessing UTC', async () => {
  const rt = runtime({ env: ENABLED, failTables: ['organization_settings'] });
  const res = await sweep(rt.handler);
  assert.equal(rt.sends.length, 0);
  assert.equal(res.body.counts.org_failed, 4);
  assert.equal(rt.admin.writes.length, 0);
});

test('without DIGEST_UNSUB_SECRET nothing is sent and nothing is claimed', async () => {
  const rt = runtime({ env: { ...ENABLED, DIGEST_UNSUB_SECRET: '' } });
  const res = await sweep(rt.handler);
  assert.equal(res.status, 500);
  assert.equal(rt.sends.length, 0);
  assert.equal(rt.admin.writes.length, 0);
});

test('a dry run names a refused draft\'s fields, not its values; live, a refused draft is marked failed and the rest go', async () => {
  const db = seedDb();
  row(db, ALICE).content = content({ actions: { basis: 'owned', items: [{ title: 'x', more: 0, reason: 'y', path: '/command-center' }] } });
  row(db, BOB).content = content({ candidate_name: PLANTED, actions: [] });
  const dry = runtime({ db: JSON.parse(JSON.stringify(db)), env: ENABLED });
  const res = await sweep(dry.handler, { dry_run: true });
  assert.deepEqual(res.body.user_ids.would_send, [CAROL]);
  assert.deepEqual(res.body.content_problems[ALICE], ['unreadable:actions.items[0].href']);
  assert.deepEqual(res.body.content_problems[BOB].sort(), ['forbidden_field:candidate_name', 'unreadable:actions']);
  assert.doesNotMatch(JSON.stringify(res.body), new RegExp(PLANTED));
  const live = runtime({ db, env: ENABLED });
  await sweep(live.handler);
  assert.equal(row(live.db, ALICE).status, 'failed');
  assert.equal(row(live.db, BOB).status, 'failed');
  assert.equal(row(live.db, BOB).error, 'content_refused');
  assert.equal(row(live.db, CAROL).status, 'sent');
  assert.deepEqual(live.sends.map(s => s.body.to[0]), [EMAILS[CAROL]]);
});

test('a draft with a candidate field is refused, not sent', async () => {
  const db = seedDb();
  row(db, ALICE).content = content({ candidate_name: PLANTED });
  const rt = runtime({ db, env: ENABLED });
  await sweep(rt.handler);
  assert.ok(!rt.sends.some(s => s.body.to[0] === EMAILS[ALICE]));
  assert.equal(row(rt.db, ALICE).status, 'failed');
  assert.equal(row(rt.db, ALICE).error, 'content_refused');
  for (const s of rt.sends) assert.doesNotMatch(JSON.stringify(s.body), new RegExp(PLANTED));
});

test('a provider refusal stores an error code only; a busy provider puts the row back for the next hour', async () => {
  const refused = runtime({ env: ENABLED, resendStatus: 422 });
  await sweep(refused.handler);
  for (const user of [ALICE, BOB, CAROL]) {
    assert.equal(row(refused.db, user).status, 'failed');
    assert.equal(row(refused.db, user).error, 'resend_422');
  }
  assert.doesNotMatch(JSON.stringify(refused.db.weekly_digests), /@/);
  const busy = runtime({ env: ENABLED, resendStatus: (n) => (n === 1 ? 429 : 200) });
  const res = await sweep(busy.handler);
  assert.equal(res.body.counts.retry_next_run, 1);
  assert.equal(busy.db.weekly_digests.filter(r => r.status === 'draft').length, 1);
  assert.equal(busy.db.weekly_digests.filter(r => r.status === 'draft')[0].error, 'resend_429');
});

test('only the scheduled secret or a signed-in super admin may run the sweep', async () => {
  const rt = runtime({ env: ENABLED });
  assert.equal((await sweep(rt.handler, {}, {})).status, 403);
  assert.equal((await sweep(rt.handler, {}, { 'x-gh-cron-secret': 'wrong-secret' })).status, 403);
  assert.equal((await sweep(rt.handler, {}, { authorization: 'Bearer jwt-alice' })).status, 403);
  assert.equal(rt.sends.length, 0);
  const staff = await sweep(rt.handler, { dry_run: true }, { authorization: 'Bearer jwt-staff' });
  assert.equal(staff.status, 200);
  assert.equal(staff.body.dry_run, true);
});

test('test_to_self: a super admin only, to their own address, records nothing, and its off link is theirs', async () => {
  const rt = runtime();
  const before = snapshot(rt.db);
  assert.equal((await sweep(rt.handler, { test_to_self: true, organization_id: ORG })).status, 403, 'the scheduled secret is refused');
  assert.equal((await sweep(rt.handler, { test_to_self: true, organization_id: ORG }, { authorization: 'Bearer jwt-alice' })).status, 403);
  const mine = await sweep(rt.handler, { test_to_self: true, organization_id: ORG }, { authorization: 'Bearer jwt-staff' });
  assert.equal(mine.status, 200);
  assert.equal(mine.body.sample, true, 'no draft of their own: the made-up sample');
  const member = await sweep(rt.handler, { test_to_self: true, organization_id: ORG, user_id: ALICE }, { authorization: 'Bearer jwt-staff' });
  assert.equal(member.body.sample, false);
  assert.equal(rt.sends.length, 2);
  for (const s of rt.sends) {
    assert.deepEqual(s.body.to, [EMAILS[STAFF]]);
    const token = decodeURIComponent(s.body.headers['List-Unsubscribe'].match(/unsubscribe=([^>]+)>/)[1]);
    assert.deepEqual({ ...(await compose.verifyUnsubscribeToken(SECRET, token)) }, { userId: STAFF, organizationId: ORG });
  }
  assert.match(rt.sends[0].body.text, /Sample role/);
  assert.match(rt.sends[1].body.text, /Account Executive/);
  assert.equal(rt.admin.writes.length, 0);
  assert.equal(snapshot(rt.db), before);
});
