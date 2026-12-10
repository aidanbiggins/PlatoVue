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
const { isDue, composeOnboardingEmail } = mod.exports;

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
