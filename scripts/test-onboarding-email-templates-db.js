// Proves migration 127 (editable onboarding email wording) on a disposable
// database on the local Postgres: the table is closed to every client role;
// only a super admin may read or save through the two RPCs; both seeded rows
// are today's wording; saving validates (kind, lengths, reply-to, and that
// {workspace} is the only placeholder) and writes an admin_audit row.
// Same shape as test-admin-organizations-db.js: scratch database,
// prerequisite stubs, migrations 115 and 127 applied as written (127 twice),
// users impersonated with request.jwt.claims, node:test assertions.
// Run with: node scripts/test-onboarding-email-templates-db.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const root = path.join(__dirname, '..');
const database = `proddash_onboarding_tpl_${process.pid}_${Date.now()}`;
const connection = ['--host=/tmp', '--port=5432', `--username=${os.userInfo().username}`];
const env = { ...process.env, PGHOST: '/tmp', PGPORT: '5432' };
for (const key of ['PGSERVICE', 'PGSERVICEFILE', 'PGHOSTADDR', 'PGDATABASE', 'PGOPTIONS']) delete env[key];
const psqlArgs = [...connection, '--no-psqlrc', '--quiet', '--tuples-only', '--no-align', '--dbname', database, '--set=ON_ERROR_STOP=1'];

function sql(input, { role, user } = {}) {
  const prefix = role
    ? `SET ROLE ${role}; SELECT set_config('request.jwt.claims', ${user ? `'{"sub":"${user}","role":"${role}"}'` : `''`}, false) \\g /dev/null\n`
    : '';
  return execFileSync('psql', psqlArgs, { env, encoding: 'utf8', input: prefix + input, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}
function fails(input, opts, pattern) {
  assert.throws(() => sql(input, opts), (error) => {
    assert.match(String(error.stderr || error.message), pattern);
    return true;
  });
}

const ADMIN_A = '20000000-0000-0000-0000-00000000000a';
const SUPER = '20000000-0000-0000-0000-0000000000f0';
const as = (user) => ({ role: 'authenticated', user });

let created = false;
before(() => {
  execFileSync('createdb', [...connection, database], { env });
  created = true;
  sql(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
    END $$;
    CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid;
    $$;
    GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
    GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
    CREATE TABLE public.super_admins (user_id uuid PRIMARY KEY);
    CREATE FUNCTION public.is_super_admin() RETURNS boolean LANGUAGE sql SECURITY DEFINER STABLE SET search_path = '' AS $$
      SELECT EXISTS (SELECT 1 FROM public.super_admins WHERE user_id = auth.uid());
    $$;
    INSERT INTO public.super_admins VALUES ('${SUPER}');
  `);
  // 115 creates admin_audit; its overview function needs tables this test does not stub,
  // so only the audit table block is applied here.
  const audit = fs.readFileSync(path.join(root, 'supabase/migrations/115_admin_organizations.sql'), 'utf8');
  sql(audit.slice(0, audit.indexOf('-- 2. The overview')));
  const migration = fs.readFileSync(path.join(root, 'supabase/migrations/127_onboarding_email_templates.sql'), 'utf8');
  sql(migration);
  sql(migration); // idempotent
});
after(() => {
  if (created) execFileSync('dropdb', [...connection, database], { env });
});

const list = (user) => sql(`SELECT row_to_json(t) FROM public.admin_onboarding_email_templates() t;`, as(user)).split('\n').filter(Boolean).map(l => JSON.parse(l));
const save = (user, kind, over = {}) => {
  const f = { subject: 'Hello', body: 'Para one\n\nPara two', button: 'Open PlatoVue', footer: 'Footer', reply: null, ...over };
  const q = (v) => (v === null ? 'NULL' : `$q$${v}$q$`);
  return sql(`SELECT row_to_json(t) FROM public.admin_save_onboarding_email_template(${q(kind)}, ${q(f.subject)}, ${q(f.body)}, ${q(f.button)}, ${q(f.footer)}, ${q(f.reply)}) t;`, as(user));
};

test('the table is closed to every client role', () => {
  for (const role of ['anon', 'authenticated']) {
    fails(`SELECT * FROM public.onboarding_email_templates;`, { role, user: role === 'anon' ? undefined : SUPER }, /permission denied/);
    fails(`UPDATE public.onboarding_email_templates SET subject = 'x';`, { role, user: role === 'anon' ? undefined : SUPER }, /permission denied/);
  }
});

test('a non super admin and anon are refused, read or save, with no audit row', () => {
  fails(`SELECT * FROM public.admin_onboarding_email_templates();`, as(ADMIN_A), /Only super admins/);
  fails(`SELECT * FROM public.admin_onboarding_email_templates();`, { role: 'anon' }, /permission denied|Only super admins/);
  fails(`SELECT * FROM public.admin_save_onboarding_email_template('welcome','s','b','Open','f',NULL);`, as(ADMIN_A), /Only super admins/);
  fails(`SELECT * FROM public.admin_save_onboarding_email_template('welcome','s','b','Open','f',NULL);`, { role: 'anon' }, /permission denied|Only super admins/);
  assert.equal(sql(`SELECT count(*) FROM public.admin_audit;`), '0');
  assert.equal(sql(`SELECT subject FROM public.onboarding_email_templates WHERE kind = 'welcome';`), 'Your PlatoVue workspace is ready');
});

test('a super admin reads both seeded rows, today\'s wording, and the read is audited', () => {
  const rows = list(SUPER);
  assert.deepEqual(rows.map(r => r.kind), ['welcome', 'nudge']);
  const welcome = rows[0];
  assert.equal(welcome.subject, 'Your PlatoVue workspace is ready');
  assert.equal(welcome.button_label, 'Open PlatoVue');
  assert.equal(welcome.footer, 'You are getting this because you created a PlatoVue workspace.');
  assert.equal(welcome.reply_to, null);
  assert.equal(welcome.body.split('\n\n')[0], 'Your PlatoVue workspace "{workspace}" is ready.');
  assert.match(welcome.body, /\n3\. Upload a CSV or Excel export from any other ATS\.$/);
  assert.equal(rows[1].body.split('\n\n')[0], 'Your workspace "{workspace}" has no data yet.');
  assert.equal(rows[1].footer, 'This is the only reminder we will send.');
  assert.equal(sql(`SELECT count(*) FROM public.admin_audit WHERE action = 'view_onboarding_email_templates' AND user_id = '${SUPER}';`), '1');
});

test('a super admin saves a kind: the row is returned, stamped, and audited without the wording', () => {
  const saved = JSON.parse(save(SUPER, 'nudge', { subject: '  Still empty, {workspace}  ', body: 'Hi {workspace}.\nSecond line.\n\nBye', footer: '', reply: 'help@platovue.com' }));
  assert.equal(saved.kind, 'nudge');
  assert.equal(saved.subject, 'Still empty, {workspace}');
  assert.equal(saved.body, 'Hi {workspace}.\nSecond line.\n\nBye', 'single newlines and blank lines are kept');
  assert.equal(saved.footer, '', 'an empty footer is allowed');
  assert.equal(saved.reply_to, 'help@platovue.com');
  assert.equal(saved.updated_by, SUPER);
  assert.ok(saved.updated_at);
  assert.equal(list(SUPER).find(r => r.kind === 'welcome').subject, 'Your PlatoVue workspace is ready', 'the other kind is untouched');
  const audit = JSON.parse(sql(`SELECT row_to_json(a) FROM public.admin_audit a WHERE action = 'save_onboarding_email_template' ORDER BY id DESC LIMIT 1;`));
  assert.equal(audit.user_id, SUPER);
  assert.deepEqual(audit.details, { kind: 'nudge' });
  const cleared = JSON.parse(save(SUPER, 'nudge', { reply: '   ' }));
  assert.equal(cleared.reply_to, null, 'a blank reply-to clears it');
});

test('validation: kind, lengths, reply-to and placeholders', () => {
  const bad = (kind, over, pattern) => assert.throws(() => save(SUPER, kind, over), (e) => { assert.match(String(e.stderr || e.message), pattern); return true; });
  bad('other', {}, /Unknown email/);
  bad('welcome', { subject: '   ' }, /subject must be 1 to 150/);
  bad('welcome', { subject: 'x'.repeat(151) }, /subject must be 1 to 150/);
  bad('welcome', { subject: 'a\nb' }, /single line/);
  bad('welcome', { body: '' }, /body must be 1 to 4000/);
  bad('welcome', { body: 'x'.repeat(4001) }, /body must be 1 to 4000/);
  bad('welcome', { button: '' }, /button label must be 1 to 40/);
  bad('welcome', { button: 'x'.repeat(41) }, /button label must be 1 to 40/);
  bad('welcome', { footer: 'x'.repeat(301) }, /footer must be at most 300/);
  for (const reply of ['nope', 'a@b', 'a@b.com, c@d.com', 'A <a@b.com>', 'a b@c.com']) bad('welcome', { reply }, /Reply-to must be one email/);
  bad('welcome', { body: '\n \n' }, /body must be 1 to 4000/);
  bad('welcome', { button: '\t' }, /button label must be 1 to 40/);
  bad('welcome', { subject: '\n' }, /subject must be 1 to 150/);
  bad('welcome', { reply: '{name}@x.com' }, /Reply-to must be one email/);
  bad('welcome', { body: 'Hi {name}' }, /Only the \{workspace\} placeholder/);
  bad('welcome', { subject: '{workspace} {org}' }, /Only the \{workspace\} placeholder/);
  bad('welcome', { footer: 'stray }' }, /Only the \{workspace\} placeholder/);
  bad('welcome', { button: '{{workspace}}' }, /Only the \{workspace\} placeholder/);
  // Boundaries pass.
  save(SUPER, 'welcome', { subject: 'x'.repeat(150), body: 'x'.repeat(4000), button: 'x'.repeat(40), footer: 'x'.repeat(300), reply: 'a.b+c@sub.example.com' });
  save(SUPER, 'welcome', { body: 'Hi {workspace}, {workspace}' });
});
