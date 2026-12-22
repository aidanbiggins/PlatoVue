// Proves the "Your Greenhouse data is in PlatoVue" part of migration 135
// (supabase/migrations/the gh_ready part of migration 135
// into 135; the SQL between its marker lines) on a disposable database on the local Postgres, on top of 126 and
// 127 applied as written: the ledger and the wording table accept 'gh_ready'
// and nothing else new; its seeded wording is the owner's; a super admin can
// save it and nobody else can; a workspace whose first sync had already
// finished is marked done, unsent, and one still syncing is not; the sweep
// posts only while a recent connection has no gh_ready row; it is scheduled
// beside the reminder sweep and closed to the client. Applied twice
// (rerunnable).
// pg_cron, pg_net and vault are stubbed (a jobs table, a calls table, a
// secrets table). Run with: node scripts/test-gh-ready-email-db.js
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const root = path.join(__dirname, '..');
const database = `platovue_gh_ready_${process.pid}_${Date.now()}`;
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

const ADMIN = '30000000-0000-0000-0000-00000000000a';
const SUPER = '30000000-0000-0000-0000-0000000000f0';
const as = (user) => ({ role: 'authenticated', user });

// Workspaces, by what their Greenhouse sync looked like when the migration ran.
const ORG = {
  doneLongAgo: '40000000-0000-0000-0000-000000000001', // connected months ago, both completed
  deltaRunning: '40000000-0000-0000-0000-000000000002', // first pass done, a delta pass running now
  stillSyncing: '40000000-0000-0000-0000-000000000003', // connected yesterday, applications still paging
  jobsOnly: '40000000-0000-0000-0000-900000093004', // jobs done, applications not started
  noSync: '40000000-0000-0000-0000-000000000005', // connected, no sync rows yet
  notConnected: '40000000-0000-0000-0000-000000000006',
};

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
    CREATE TABLE public.organizations (
      id uuid PRIMARY KEY, name text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
      created_by uuid, deleted_at timestamptz
    );
    -- The columns 029/032 give the two Greenhouse tables that this part reads.
    CREATE TABLE public.gh_integrations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      organization_id uuid NOT NULL UNIQUE REFERENCES public.organizations(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),
      created_by uuid
    );
    CREATE TABLE public.gh_sync_state (
      organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
      resource text NOT NULL, status text NOT NULL DEFAULT 'pending', sync_mode text,
      started_at timestamptz, completed_at timestamptz,
      UNIQUE (organization_id, resource)
    );
    -- pg_cron, pg_net and vault, as far as 126 and this part use them.
    CREATE SCHEMA cron;
    CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text UNIQUE, schedule text, command text);
    CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint LANGUAGE sql AS $$
      INSERT INTO cron.job (jobname, schedule, command) VALUES (job_name, schedule, command) RETURNING jobid;
    $$;
    CREATE FUNCTION cron.unschedule(job_name text) RETURNS boolean LANGUAGE sql AS $$
      DELETE FROM cron.job WHERE jobname = job_name RETURNING true;
    $$;
    CREATE SCHEMA net;
    CREATE TABLE net.calls (id bigserial PRIMARY KEY, url text, body jsonb);
    CREATE FUNCTION net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer) RETURNS bigint LANGUAGE sql AS $$
      INSERT INTO net.calls (url, body) VALUES (url, body) RETURNING id;
    $$;
    CREATE SCHEMA vault;
    CREATE TABLE vault.decrypted_secrets (name text PRIMARY KEY, decrypted_secret text);
    INSERT INTO vault.decrypted_secrets VALUES ('gh_cron_secret', 'secret'), ('onboarding_emails_url', 'https://example.test/functions/v1/onboarding-emails');
  `);
  const audit = fs.readFileSync(path.join(root, 'supabase/migrations/115_admin_organizations.sql'), 'utf8');
  sql(audit.slice(0, audit.indexOf('-- 2. The overview')));
  sql(fs.readFileSync(path.join(root, 'supabase/migrations/126_onboarding_emails.sql'), 'utf8'));
  sql(fs.readFileSync(path.join(root, 'supabase/migrations/127_onboarding_email_templates.sql'), 'utf8'));

  // The workspaces as they stood before this part shipped. Creating them
  // posts their welcome through the 126 trigger; those calls are cleared.
  const orgs = Object.entries(ORG).map(([name, id]) => `('${id}', '${name}', now() - interval '90 days', '${ADMIN}')`).join(',\n');
  sql(`INSERT INTO public.organizations (id, name, created_at, created_by) VALUES ${orgs};`);
  sql(`
    INSERT INTO public.gh_integrations (organization_id, created_at, created_by) VALUES
      ('${ORG.doneLongAgo}', now() - interval '80 days', '${ADMIN}'),
      ('${ORG.deltaRunning}', now() - interval '3 days', '${ADMIN}'),
      ('${ORG.stillSyncing}', now() - interval '1 day', '${ADMIN}'),
      ('${ORG.jobsOnly}', now() - interval '2 hours', '${ADMIN}'),
      ('${ORG.noSync}', now() - interval '5 minutes', '${ADMIN}');
    INSERT INTO public.gh_sync_state (organization_id, resource, status, sync_mode, started_at, completed_at) VALUES
      ('${ORG.doneLongAgo}', 'jobs', 'completed', 'delta', now() - interval '20 minutes', now() - interval '19 minutes'),
      ('${ORG.doneLongAgo}', 'applications', 'completed', 'delta', now() - interval '20 minutes', now() - interval '18 minutes'),
      ('${ORG.deltaRunning}', 'jobs', 'completed', 'delta', now() - interval '9 minutes', now() - interval '8 minutes'),
      ('${ORG.deltaRunning}', 'applications', 'running', 'delta', now() - interval '2 minutes', NULL),
      ('${ORG.stillSyncing}', 'jobs', 'completed', 'full', now() - interval '23 hours', now() - interval '22 hours'),
      ('${ORG.stillSyncing}', 'applications', 'paused', 'full', now() - interval '22 hours', NULL),
      ('${ORG.jobsOnly}', 'jobs', 'completed', NULL, now() - interval '100 minutes', now() - interval '90 minutes'),
      ('${ORG.stillSyncing}', 'users', 'completed', 'full', now() - interval '23 hours', now() - interval '23 hours');
    DELETE FROM net.calls;
  `);

  const part = ghReadySql();
  sql(part);
  sql(part); // rerunnable
});
after(() => {
  if (created) execFileSync('dropdb', [...connection, database], { env });
});

test('the ledger accepts gh_ready beside welcome and nudge, and nothing else', () => {
  sql(`INSERT INTO public.onboarding_emails (organization_id, kind) VALUES ('${ORG.notConnected}', 'welcome'), ('${ORG.notConnected}', 'nudge');`);
  fails(`INSERT INTO public.onboarding_emails (organization_id, kind) VALUES ('${ORG.notConnected}', 'digest');`, {}, /onboarding_emails_kind_check/);
  sql(`DELETE FROM public.onboarding_emails WHERE organization_id = '${ORG.notConnected}';`);
  assert.equal(sql(`SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.onboarding_emails'::regclass AND contype = 'c';`), '1', 'one kind check, not two');
  assert.equal(sql(`SELECT count(*) FROM pg_constraint WHERE conrelid = 'public.onboarding_email_templates'::regclass AND contype = 'c';`), '1');
});

test('a first sync that finished before the release is marked done, unsent; one still running is not', () => {
  const rows = sql(`SELECT organization_id || '|' || coalesce(resend_id, '-') || '|' || coalesce(error, '-') FROM public.onboarding_emails WHERE kind = 'gh_ready' ORDER BY organization_id;`)
    .split('\n').filter(Boolean);
  assert.deepEqual(rows, [
    `${ORG.doneLongAgo}|-|not_sent_first_sync_before_release`,
    `${ORG.deltaRunning}|-|not_sent_first_sync_before_release`,
  ]);
});

test('the seeded wording is the owner\'s, and welcome and nudge are untouched', () => {
  const row = JSON.parse(sql(`SELECT row_to_json(t) FROM public.onboarding_email_templates t WHERE kind = 'gh_ready';`));
  assert.equal(row.subject, 'Your Greenhouse data is in PlatoVue');
  assert.equal(row.body, 'Your workspace "{workspace}" finished its first Greenhouse sync. Your roles and candidates are ready to look at.\n\nFrom now on it syncs every 10 minutes.');
  assert.equal(row.button_label, 'Open PlatoVue');
  assert.equal(row.footer, 'You are getting this because you connected Greenhouse to PlatoVue.');
  assert.equal(row.reply_to, null);
  assert.equal(sql(`SELECT subject FROM public.onboarding_email_templates WHERE kind = 'welcome';`), 'Your PlatoVue workspace is ready');
  assert.equal(sql(`SELECT subject FROM public.onboarding_email_templates WHERE kind = 'nudge';`), 'Your PlatoVue workspace is still empty');
  fails(`INSERT INTO public.onboarding_email_templates (kind, subject, body, footer) VALUES ('digest', 's', 'b', 'f');`, {}, /onboarding_email_templates_kind_check/);
});

test('a super admin reads and saves the gh_ready wording; anyone else is refused', () => {
  const kinds = sql(`SELECT kind FROM public.admin_onboarding_email_templates();`, as(SUPER)).split('\n');
  assert.deepEqual(kinds, ['welcome', 'nudge', 'gh_ready']);
  const saved = JSON.parse(sql(`SELECT row_to_json(t) FROM public.admin_save_onboarding_email_template('gh_ready', 'Ready, {workspace}', 'Body', 'Open PlatoVue', 'Foot', NULL) t;`, as(SUPER)));
  assert.equal(saved.kind, 'gh_ready');
  assert.equal(saved.subject, 'Ready, {workspace}');
  assert.equal(saved.updated_by, SUPER);
  assert.deepEqual(JSON.parse(sql(`SELECT details FROM public.admin_audit WHERE action = 'save_onboarding_email_template' ORDER BY id DESC LIMIT 1;`)), { kind: 'gh_ready' });
  fails(`SELECT * FROM public.admin_save_onboarding_email_template('gh_ready', 's', 'b', 'Open', 'f', NULL);`, as(ADMIN), /Only super admins/);
  fails(`SELECT * FROM public.admin_save_onboarding_email_template('digest', 's', 'b', 'Open', 'f', NULL);`, as(SUPER), /Unknown email/);
  // The rules from 127 still hold for the new kind.
  fails(`SELECT * FROM public.admin_save_onboarding_email_template('gh_ready', 's', 'Hi {name}', 'Open', 'f', NULL);`, as(SUPER), /Only the \{workspace\} placeholder/);
  fails(`SELECT * FROM public.admin_save_onboarding_email_template('gh_ready', 'a' || chr(10) || 'b', 'b', 'Open', 'f', NULL);`, as(SUPER), /single line/);
});

test('the tables and the sweep stay closed to the client', () => {
  for (const role of ['anon', 'authenticated']) {
    const opts = { role, user: role === 'anon' ? undefined : ADMIN };
    fails(`SELECT * FROM public.onboarding_emails;`, opts, /permission denied/);
    fails(`SELECT * FROM public.onboarding_email_templates;`, opts, /permission denied/);
    fails(`SELECT public.onboarding_gh_ready_sweep();`, opts, /permission denied/);
  }
});

test('the sweep is scheduled every 10 minutes beside the reminder sweep', () => {
  assert.equal(sql(`SELECT schedule || '|' || command FROM cron.job WHERE jobname = 'onboarding-gh-ready-sweep';`), '5-59/10 * * * *|select public.onboarding_gh_ready_sweep()');
  assert.equal(sql(`SELECT count(*) FROM cron.job WHERE jobname = 'onboarding-gh-ready-sweep';`), '1', 'rerunning does not add a second job');
  assert.equal(sql(`SELECT count(*) FROM cron.job WHERE jobname = 'onboarding-nudge-sweep';`), '1');
});

test('the sweep posts only while a connection from the last 7 days has no gh_ready row', () => {
  const calls = () => sql(`SELECT coalesce(string_agg(body::text, ','), '') FROM net.calls;`);
  sql(`DELETE FROM net.calls;`);
  sql(`SELECT public.onboarding_gh_ready_sweep();`);
  assert.equal(calls(), '{"kind": "gh_ready_sweep"}', 'three recent connections are still open');

  // Every recent connection has its row (sent, or claimed): nothing to look at.
  sql(`DELETE FROM net.calls;
       INSERT INTO public.onboarding_emails (organization_id, kind) VALUES ('${ORG.stillSyncing}', 'gh_ready'), ('${ORG.jobsOnly}', 'gh_ready'), ('${ORG.noSync}', 'gh_ready');
       SELECT public.onboarding_gh_ready_sweep();`);
  assert.equal(calls(), '');

  // A connection older than 7 days with no row is not looked at either.
  sql(`DELETE FROM public.onboarding_emails WHERE kind = 'gh_ready' AND organization_id = '${ORG.doneLongAgo}';
       SELECT public.onboarding_gh_ready_sweep();`);
  assert.equal(calls(), '');

  // A new connection opens it again; the reminder sweep's job is untouched.
  sql(`INSERT INTO public.organizations (id, name, created_by) VALUES ('${ORG.notConnected.replace(/6$/, '7')}', 'fresh', '${ADMIN}');
       DELETE FROM net.calls;
       INSERT INTO public.gh_integrations (organization_id, created_by) VALUES ('${ORG.notConnected.replace(/6$/, '7')}', '${ADMIN}');
       SELECT public.onboarding_gh_ready_sweep();`);
  assert.equal(calls(), '{"kind": "gh_ready_sweep"}');
});

test('the sweep never fails its caller: unseeded secrets are a warning, not an error', () => {
  sql(`DELETE FROM net.calls; DELETE FROM vault.decrypted_secrets WHERE name = 'onboarding_emails_url';`);
  sql(`SELECT public.onboarding_gh_ready_sweep();`);
  assert.equal(sql(`SELECT count(*) FROM net.calls;`), '0');
});
