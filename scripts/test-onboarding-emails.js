// onboarding-emails/compose.ts: who is due which email, and what it says.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(path.join(__dirname, '../supabase/functions/onboarding-emails/compose.ts'), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
const mod = { exports: {} };
vm.runInNewContext(js, { module: mod, exports: mod.exports });
const { isDue, composeOnboardingEmail, hasOwnData, ghReadyDecision, ghFirstSyncDone, isOnboardingKind } = mod.exports;

const now = new Date('2026-10-17T12:00:00Z');
const hoursAgo = h => new Date(now.getTime() - h * 3600e3).toISOString();
const org = (over = {}) => ({ id: 'o1', name: 'Vandelay', created_at: hoursAgo(1), created_by: 'u1', deleted_at: null, ...over });
const ctx = (over = {}) => ({ now, creatorIsSuperAdmin: false, hasData: false, ...over });

test('welcome goes to the creator of a live workspace', () => {
  assert.equal(isDue('welcome', org(), ctx()), true);
});

test('no email for a deleted workspace, one with no creator, or a super admin test workspace', () => {
  assert.equal(isDue('welcome', org({ deleted_at: hoursAgo(0) }), ctx()), false);
  assert.equal(isDue('welcome', org({ created_by: null }), ctx()), false);
  assert.equal(isDue('welcome', org(), ctx({ creatorIsSuperAdmin: true })), false);
  assert.equal(isDue('nudge', org({ created_at: hoursAgo(50) }), ctx({ creatorIsSuperAdmin: true })), false);
});

test('the reminder waits 48 hours, needs an empty workspace, and stops after a week', () => {
  assert.equal(isDue('nudge', org({ created_at: hoursAgo(47) }), ctx()), false);
  assert.equal(isDue('nudge', org({ created_at: hoursAgo(48) }), ctx()), true);
  assert.equal(isDue('nudge', org({ created_at: hoursAgo(100) }), ctx({ hasData: true })), false);
  assert.equal(isDue('nudge', org({ created_at: hoursAgo(7 * 24) }), ctx()), false);
});

test('a workspace holding only example data still gets the reminder (owner, 2026-12-21)', () => {
  const facts = (over = {}) => ({ anyRequisition: true, exampleDataAt: null, greenhouseConnected: false, ...over });
  assert.equal(hasOwnData(facts({ anyRequisition: false })), false, 'empty');
  assert.equal(hasOwnData(facts()), true, 'imported or synced rows');
  assert.equal(hasOwnData(facts({ exampleDataAt: '2026-12-20T10:00:00Z' })), false, 'example data only');
  assert.equal(hasOwnData(facts({ exampleDataAt: '2026-12-20T10:00:00Z', greenhouseConnected: true })), true, 'connected to Greenhouse');
  // A flag the function could not read (null) is "not example data", as before 133.
  assert.equal(hasOwnData(facts({ exampleDataAt: null })), true);
  const stale = org({ created_at: hoursAgo(60) });
  assert.equal(isDue('nudge', stale, ctx({ hasData: hasOwnData(facts({ exampleDataAt: '2026-12-20T10:00:00Z' })) })), true);
  assert.equal(isDue('nudge', stale, ctx({ hasData: hasOwnData(facts()) })), false);
});

test('the function wiring: the example-data flag is read on its own and a failed read keeps today\'s behaviour', () => {
  const index = fs.readFileSync(path.join(__dirname, '../supabase/functions/onboarding-emails/index.ts'), 'utf8');
  const nudge = index.slice(index.indexOf("if (kind === 'nudge')"), index.indexOf('if (!isDue('));
  assert.match(nudge, /from\('organizations'\)\.select\('example_data_at'\)/);
  assert.match(nudge, /!flagError && typeof flag\?\.example_data_at === 'string'/);
  assert.match(nudge, /greenhouseConnected = !!ghError \|\|/);
  assert.match(nudge, /hasData = hasOwnData\(/);
  // The org lists the sweep reads stay on today's columns, so a missing column cannot fail the sweep.
  assert.doesNotMatch(index.slice(index.indexOf('const outcomes')), /example_data_at/);
});

test('the emails name the workspace and link to the app, and carry nothing else about it', () => {
  for (const kind of ['welcome', 'nudge']) {
    const e = composeOnboardingEmail(kind, { name: 'Acme <Hiring>' }, 'https://app.platovue.com/');
    assert.match(e.text, /"Acme <Hiring>"/);
    assert.match(e.text, /https:\/\/app\.platovue\.com\/$/m);
    assert.match(e.html, /Acme &lt;Hiring&gt;/);
    assert.doesNotMatch(e.html, /<Hiring>/);
    assert.doesNotMatch(e.text, /\d+ (reqs|candidates|hires)/);
  }
  assert.equal(composeOnboardingEmail('welcome', { name: 'x' }, 'https://app.platovue.com').subject, 'Your PlatoVue workspace is ready');
  assert.match(composeOnboardingEmail('nudge', { name: 'x' }, 'https://app.platovue.com').text, /only reminder/);
});

// The seeded template rows (migration 127), with the workspace name as {workspace}.
const migration = fs.readFileSync(path.join(__dirname, '../supabase/migrations/127_onboarding_email_templates.sql'), 'utf8');
function seeded(kind) {
  const block = migration.slice(migration.indexOf(`\n('${kind}',`) + 1);
  const [, subject, body, button, footer] = block.match(/^\('[a-z]+',\s*'([^']*)',\s*\$t\$([\s\S]*?)\$t\$,\s*'([^']*)',\s*'([^']*)'\)/);
  return { subject, body, button_label: button, footer };
}

test('the seeded templates render exactly the built-in wording', () => {
  for (const kind of ['welcome', 'nudge']) {
    for (const name of ['Vandelay', 'Acme <Hiring> & "Co"', "O'Neil $& $1"]) {
      const builtIn = composeOnboardingEmail(kind, { name }, 'https://app.platovue.com/');
      const fromTemplate = composeOnboardingEmail(kind, { name }, 'https://app.platovue.com/', seeded(kind));
      assert.deepEqual(fromTemplate, builtIn);
    }
  }
});

test('a template fills {workspace} everywhere, escapes the html and keeps line breaks', () => {
  const t = { subject: 'Hi {workspace}\r\nBcc: x', body: 'One {workspace}\nline two\n\n\n  \nSecond <b>', button_label: 'Go {workspace}', footer: 'Foot {workspace} & more' };
  const e = composeOnboardingEmail('welcome', { name: 'A&B <x>' }, 'https://app.platovue.com', t);
  assert.equal(e.subject, 'Hi A&B <x> Bcc: x', 'a subject is one line');
  assert.equal(e.text, 'One A&B <x>\nline two\nSecond <b>\n\nGo A&B <x>: https://app.platovue.com/\n\nFoot A&B <x> & more');
  assert.match(e.html, /One A&amp;B &lt;x&gt;<br>line two/);
  assert.match(e.html, /Second &lt;b&gt;/);
  assert.doesNotMatch(e.html, /<b>|<x>/);
  assert.match(e.html, />Go A&amp;B &lt;x&gt;<\/a>/);
});

test('an empty footer leaves no footer line', () => {
  const e = composeOnboardingEmail('nudge', { name: 'x' }, 'https://app.platovue.com', { subject: 's', body: 'b', button_label: 'Open', footer: '' });
  assert.equal(e.text, 'b\n\nOpen: https://app.platovue.com/');
  assert.doesNotMatch(e.html, /color:#6b7280/);
});

test('the function wiring: stored template, reply_to, and a super-admin-only test send', () => {
  const index = fs.readFileSync(path.join(__dirname, '../supabase/functions/onboarding-emails/index.ts'), 'utf8');
  assert.match(index, /from\('onboarding_email_templates'\)/);
  assert.match(index, /reply_to: replyTo/);
  const test = index.slice(index.indexOf('test_to_self === true'), index.indexOf('const { data: supers }'));
  assert.match(test, /if \(scheduled \|\| !caller\) return json\(\{ error: 'forbidden' \}, 403\)/);
  assert.doesNotMatch(test, /onboarding_emails'\)|enabled/, 'a test send never touches the ledger or the enabled switch');
  assert.match(test, /sendEmail\(caller\.email/);
});

// Pinned from the wording as shipped in a79497e3 (before the wording became editable): the built-in
// fallback must keep producing exactly this when no template row can be read.
const PINNED = {
  "welcome": {
    "subject": "Your PlatoVue workspace is ready",
    "text": "Your PlatoVue workspace \"Vandelay\" is ready.\nThere are three ways to start:\n1. See it with example data. One click, and you can open every page.\n2. Connect Greenhouse. It syncs every 10 minutes. A Greenhouse Site Admin creates the credential, and PlatoVue gives you the steps to send them.\n3. Upload a CSV or Excel export from any other ATS.\n\nOpen PlatoVue: https://app.platovue.com/\n\nYou are getting this because you created a PlatoVue workspace.",
    "html": "<!doctype html><html><body style=\"margin:0;padding:24px;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827\">\n<div style=\"max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:24px\">\n<p style=\"margin:0 0 14px;font-size:15px;line-height:1.5\">Your PlatoVue workspace &quot;Vandelay&quot; is ready.</p>\n<p style=\"margin:0 0 14px;font-size:15px;line-height:1.5\">There are three ways to start:</p>\n<p style=\"margin:0 0 14px;font-size:15px;line-height:1.5\">1. See it with example data. One click, and you can open every page.<br>2. Connect Greenhouse. It syncs every 10 minutes. A Greenhouse Site Admin creates the credential, and PlatoVue gives you the steps to send them.<br>3. Upload a CSV or Excel export from any other ATS.</p>\n<p style=\"margin:20px 0\"><a href=\"https://app.platovue.com/\" style=\"display:inline-block;background:#f59e0b;color:#111827;text-decoration:none;font-weight:600;padding:10px 16px;border-radius:8px\">Open PlatoVue</a></p>\n<p style=\"margin:0;font-size:13px;color:#6b7280\">You are getting this because you created a PlatoVue workspace.</p>\n</div></body></html>"
  },
  "nudge": {
    "subject": "Your PlatoVue workspace is still empty",
    "text": "Your workspace \"Vandelay\" has no data yet.\nThe quickest way to look around is the example data. It is one click from the first screen.\nWhen you want your own numbers, connect Greenhouse or upload a CSV export.\n\nOpen PlatoVue: https://app.platovue.com/\n\nThis is the only reminder we will send.",
    "html": "<!doctype html><html><body style=\"margin:0;padding:24px;background:#f6f7f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111827\">\n<div style=\"max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e7eb;border-radius:12px;padding:24px\">\n<p style=\"margin:0 0 14px;font-size:15px;line-height:1.5\">Your workspace &quot;Vandelay&quot; has no data yet.</p>\n<p style=\"margin:0 0 14px;font-size:15px;line-height:1.5\">The quickest way to look around is the example data. It is one click from the first screen.</p>\n<p style=\"margin:0 0 14px;font-size:15px;line-height:1.5\">When you want your own numbers, connect Greenhouse or upload a CSV export.</p>\n<p style=\"margin:20px 0\"><a href=\"https://app.platovue.com/\" style=\"display:inline-block;background:#f59e0b;color:#111827;text-decoration:none;font-weight:600;padding:10px 16px;border-radius:8px\">Open PlatoVue</a></p>\n<p style=\"margin:0;font-size:13px;color:#6b7280\">This is the only reminder we will send.</p>\n</div></body></html>"
  }
};

test('the built-in fallback is byte-for-byte the wording that shipped', () => {
  for (const kind of ['welcome', 'nudge']) {
    assert.deepEqual(JSON.parse(JSON.stringify(composeOnboardingEmail(kind, { name: 'Vandelay' }, 'https://app.platovue.com'))), PINNED[kind]);
    assert.deepEqual(JSON.parse(JSON.stringify(composeOnboardingEmail(kind, { name: 'Vandelay' }, 'https://app.platovue.com', null))), PINNED[kind]);
  }
});

// ---- "Your Greenhouse data is in PlatoVue" (owner call 7, 2026-12-21) --------------

// The gh_ready SQL: between its markers, in the draft or, once the main
// session has folded it, in migration 135.
function ghReadySql() {
  const migrations = path.join(__dirname, '../supabase/migrations');
  const draft = path.join(migrations, '135_part_gh_ready_email.sql.draft');
  const file = fs.existsSync(draft) ? draft : path.join(migrations, fs.readdirSync(migrations).find(f => /^135_.*\.sql$/.test(f)) ?? '135_missing.sql');
  const text = fs.readFileSync(file, 'utf8');
  const begin = text.indexOf('-- >>> gh_ready email: begin');
  const end = text.indexOf('-- <<< gh_ready email: end');
  if (begin < 0 || end < begin) throw new Error(`${path.basename(file)} has no gh_ready email markers`);
  return text.slice(begin, end);
}
const ghDraft = ghReadySql();
function seededGhReady() {
  const block = ghDraft.slice(ghDraft.indexOf("\n('gh_ready',") + 1);
  const [, subject, body, button, footer] = block.match(/^\('[a-z_]+',\s*'([^']*)',\s*\$t\$([\s\S]*?)\$t\$,\s*'([^']*)',\s*'([^']*)'\)/);
  return { subject, body, button_label: button, footer };
}

test('gh_ready: the owner\'s wording, built in and seeded alike, with the workspace name and a link only', () => {
  const e = composeOnboardingEmail('gh_ready', { name: 'Acme <Hiring>' }, 'https://app.platovue.com');
  assert.equal(e.subject, 'Your Greenhouse data is in PlatoVue');
  assert.equal(e.text, [
    'Your workspace "Acme <Hiring>" finished its first Greenhouse sync. Your roles and candidates are ready to look at.',
    'From now on it syncs every 10 minutes.',
    '',
    'Open PlatoVue: https://app.platovue.com/',
    '',
    'You are getting this because you connected Greenhouse to PlatoVue.',
  ].join('\n'));
  assert.match(e.html, /Acme &lt;Hiring&gt;/);
  assert.doesNotMatch(e.html, /<Hiring>/);
  assert.doesNotMatch(e.text, /\d+ (reqs|roles|candidates|interviews|hires)/, 'no counts from the workspace');
  for (const name of ['Northwind', 'Acme <Hiring> & "Co"', "O'Neil $& $1"]) {
    assert.deepEqual(
      composeOnboardingEmail('gh_ready', { name }, 'https://app.platovue.com/', seededGhReady()),
      composeOnboardingEmail('gh_ready', { name }, 'https://app.platovue.com/'),
    );
  }
});

test('gh_ready: the kinds a test send and the save accept', () => {
  for (const kind of ['welcome', 'nudge', 'gh_ready']) assert.equal(isOnboardingKind(kind), true);
  for (const kind of ['digest', '', null, undefined, 'GH_READY']) assert.equal(isOnboardingKind(kind), false);
});

const connectedAt = hoursAgo(3);
const sync = (resource, over = {}) => ({ resource, status: 'completed', sync_mode: 'full', started_at: hoursAgo(2.5), completed_at: hoursAgo(2), ...over });
const decide = (over = {}) => ghReadyDecision({
  now,
  org: { created_by: 'u1', deleted_at: null },
  integration: { created_at: connectedAt, created_by: 'u2' },
  syncRows: [sync('jobs'), sync('applications')],
  alreadySent: false,
  superAdminIds: new Set(['staff']),
  ...over,
});

test('gh_ready: due once jobs and applications finished their first pull after the connection', () => {
  assert.equal(decide(), 'due');
  // Applications still paging, or not started, or failed: not yet.
  assert.equal(decide({ syncRows: [sync('jobs'), sync('applications', { status: 'paused', completed_at: null })] }), 'not_ready');
  assert.equal(decide({ syncRows: [sync('jobs')] }), 'not_ready');
  assert.equal(decide({ syncRows: [sync('jobs'), sync('applications', { status: 'failed', completed_at: null })] }), 'not_ready');
  assert.equal(decide({ syncRows: [] }), 'not_ready');
  // Interviews, scorecards and offers are not waited for (the waiting screen opens on these two).
  assert.equal(decide({ syncRows: [sync('jobs'), sync('applications'), sync('scheduled_interviews', { status: 'running', completed_at: null })] }), 'due');
  // A delta pass starts only after a completed one, so a running delta counts as done.
  assert.equal(decide({ syncRows: [sync('jobs'), sync('applications', { status: 'running', sync_mode: 'delta', started_at: hoursAgo(0.1), completed_at: null })] }), 'due');
});

test('gh_ready: a completion older than the connection does not count', () => {
  assert.equal(ghFirstSyncDone([sync('jobs', { completed_at: hoursAgo(4) }), sync('applications')], connectedAt), false);
  assert.equal(ghFirstSyncDone([sync('jobs'), sync('applications')], connectedAt), true);
  assert.equal(ghFirstSyncDone([sync('jobs'), sync('applications')], 'not a date'), false);
});

test('gh_ready: once only, and never for an old connection, a deleted workspace, staff or a missing connector', () => {
  assert.equal(decide({ alreadySent: true }), 'already_sent', 'the ledger row wins, sent or claimed');
  assert.equal(decide({ integration: { created_at: hoursAgo(7 * 24), created_by: 'u2' } }), 'too_old');
  assert.equal(decide({ integration: { created_at: hoursAgo(400 * 24), created_by: 'u2' } }), 'too_old', 'connected long ago');
  assert.equal(decide({ integration: { created_at: hoursAgo(7 * 24 - 1), created_by: 'u2' }, syncRows: [sync('jobs', { completed_at: hoursAgo(1) }), sync('applications', { completed_at: hoursAgo(1) })] }), 'due');
  assert.equal(decide({ integration: { created_at: hoursAgo(-1), created_by: 'u2' } }), 'too_old', 'a connection in the future is not trusted');
  assert.equal(decide({ org: null }), 'org_gone');
  assert.equal(decide({ org: { created_by: 'u1', deleted_at: hoursAgo(1) } }), 'org_gone');
  assert.equal(decide({ integration: { created_at: connectedAt, created_by: null } }), 'no_connector');
  assert.equal(decide({ integration: { created_at: connectedAt, created_by: 'staff' } }), 'staff', 'a super admin connected it');
  assert.equal(decide({ org: { created_by: 'staff', deleted_at: null } }), 'staff', 'a super admin created the workspace');
});

test('gh_ready: the function wiring — the connector gets it, behind the same switch, dry run and ledger claim', () => {
  const index = fs.readFileSync(path.join(__dirname, '../supabase/functions/onboarding-emails/index.ts'), 'utf8');
  const sweep = index.slice(index.indexOf("body?.kind === 'gh_ready_sweep'"));
  assert.match(sweep, /from\('gh_integrations'\)\.select\('organization_id, created_at, created_by'\)\s*\.gte\('created_at', from\)/);
  const ready = index.slice(index.indexOf('async function handleGhReady'), index.indexOf('const outcomes'));
  assert.match(ready, /from\('onboarding_emails'\)\.select\('kind'\)\.eq\('organization_id', orgId\)\.eq\('kind', kind\)/, 'reads the ledger first');
  assert.match(ready, /ghReadyDecision\(\{ now, org: org \?\? null, integration,/);
  assert.match(ready, /getUserById\(integration\.created_by\)/, 'the admin who connected, not the workspace creator');
  assert.doesNotMatch(ready, /getUserById\(org/);
  assert.match(ready, /return deliver\(kind, org as OnboardingOrg, to\)/);
  // deliver: a dry run claims nothing; otherwise the claim comes before the send, and only the claimer sends.
  const deliver = index.slice(index.indexOf('async function deliver'), index.indexOf('async function handleGhReady'));
  const dry = deliver.indexOf('if (dryRun)');
  const claim = deliver.indexOf("ignoreDuplicates: true");
  const notClaimed = deliver.indexOf("if (!claimed || claimed.length === 0) return");
  const send = deliver.indexOf('sendEmail(to,');
  assert.ok(dry >= 0 && claim > dry && notClaimed > claim && send > notClaimed, 'dry run, then claim, then send');
  assert.match(index, /const dryRun = body\?\.dry_run === true \|\| !enabled;/, 'off until ONBOARDING_EMAILS_ENABLED=1');
  // A test send takes any of the three kinds.
  const testSend = index.slice(index.indexOf('test_to_self === true'), index.indexOf('const { data: supers }'));
  assert.match(testSend, /isOnboardingKind\(body\?\.kind\)/);
  // Logs carry kinds and counts, never an address.
  for (const line of index.split('\n').filter(l => l.includes('console.log'))) assert.doesNotMatch(line, /\bto\b[^_]|email\b(?!s)/);
});
