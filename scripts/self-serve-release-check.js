#!/usr/bin/env node
// Self-serve release gate. Reads production (read-only) and says, in release
// order, what is in place and what is not:
//
//   1. migrations 103-108 applied (103: a v3-only Greenhouse row can exist;
//      104: org creation capped at 3 per account, deleted ones included, and
//      RPC-only; 105: invites listed only to a proven session; 106: anon
//      write paths closed; 107: sign-up hook and the Google-link trigger;
//      108: a deleted organization stops syncing),
//   2. greenhouse-validate-key (accepts a v3 credential with no v1 row),
//      greenhouse-backfill and greenhouse-discover deployed from this branch
//      (all three refuse a deleted organization),
//   3. Auth settings: password changes re-authenticated, passwords at least 8
//      characters, and email sign-up open to anyone: a mail sender connected,
//      an email cap above 2 an hour, addresses confirmed by an emailed link
//      (mailer_autoconfirm off) and the 107 hook off. Until a sender is
//      connected the hook stays on and new accounts are Google only, which
//      leaves everyone without a Google account at a dead end; the login page
//      and the landing read the same public settings and open email sign-up
//      by themselves once it is safe.
//   4. only then the app (self-serve), then the landing (landing-v2), whose
//      "Get started free … connect Greenhouse" is false until 1-3 hold.
//
// Exit 0 only when every blocking check passes. CAPTCHA and the leaked-password
// check print as warnings.
//
//   node scripts/self-serve-release-check.js                    read-only
//   node scripts/self-serve-release-check.js --apply-auth-config
//       step 3's safety settings, and only once 107 is applied (a hook
//       pointing at a missing function would refuse every sign-up): the hook
//       on while sign-ups are auto-confirmed, re-authentication, 8 characters.
//       Writes production.
//   node scripts/self-serve-release-check.js --open-email-signup [--email-cap=N]
//       once a mail sender is connected (Auth > SMTP): addresses confirmed by
//       an emailed link and the 107 hook off, in one change, so anyone can
//       sign up with an email address. --email-cap sets the hourly email cap
//       in the same change; without it the cap must already be above 2.
//       Writes production.
//
// The Supabase CLI login in the macOS keychain is the token; it is never
// printed. Nothing here creates accounts or data.

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const API = 'https://api.supabase.com/v1/projects';
const HOOK_URI = 'pg-functions://postgres/public/hook_before_user_created';
const REF = process.env.SUPABASE_PROJECT_REF
  || (() => { try { return fs.readFileSync(path.join(__dirname, '../supabase/.temp/project-ref'), 'utf8').trim(); } catch { return ''; } })();

function token() {
  if (process.env.SUPABASE_ACCESS_TOKEN) return process.env.SUPABASE_ACCESS_TOKEN;
  const raw = execFileSync('security', ['find-generic-password', '-s', 'Supabase CLI', '-w'], { encoding: 'utf8' }).trim();
  return raw.startsWith('go-keyring-base64:') ? Buffer.from(raw.slice('go-keyring-base64:'.length), 'base64').toString('utf8') : raw;
}

async function api(tok, method, urlPath, body) {
  const res = await fetch(`${API}/${REF}${urlPath}`, {
    method,
    headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${urlPath}: HTTP ${res.status}`);
  const type = res.headers.get('content-type') || '';
  return type.includes('json') ? res.json() : Buffer.from(await res.arrayBuffer());
}

/** One read-only query returning a single row of named booleans/values. */
async function row(tok, sql) {
  const rows = await api(tok, 'POST', '/database/query', { query: sql, read_only: true });
  return rows[0] || {};
}

const results = [];
function check(step, label, ok, detail = '', blocking = true) {
  results.push({ step, label, ok: Boolean(ok), detail, blocking });
}

async function migrations(tok) {
  const m = await row(tok, `
    select
      (select is_nullable = 'YES' from information_schema.columns where table_schema='public' and table_name='gh_integrations' and column_name='encrypted_api_key') as m103_nullable,
      exists(select 1 from pg_constraint where conname='gh_integrations_has_credential' and conrelid='public.gh_integrations'::regclass) as m103_constraint,
      exists(select 1 from information_schema.columns where table_schema='public' and table_name='gh_integrations' and column_name='has_harvest_v1_key') as m103_flag,
      not has_function_privilege('anon','public.create_organization(text,text,uuid)','execute') as m104_anon_rpc,
      coalesce(pg_get_functiondef('public.create_organization(text,text,uuid)'::regprocedure) like '%organization_creations%', false)
        and coalesce(pg_get_functiondef('public.create_organization(text)'::regprocedure) like '%organization_creations%', false) as m104_cap,
      to_regclass('public.organization_creations') is not null
        and exists(select 1 from pg_trigger where tgname='record_organization_creation' and tgrelid='public.organizations'::regclass)
        and exists(select 1 from pg_trigger where tgname='organizations_keep_creator' and tgrelid='public.organizations'::regclass) as m104_ledger,
      not exists(select 1 from pg_policy where polrelid='public.organizations'::regclass and polname='organizations_insert') as m104_no_insert_policy,
      not has_table_privilege('authenticated','public.organizations','INSERT') as m104_no_insert_grant,
      to_regprocedure('public.session_proves_email()') is not null as m105_fn,
      not has_function_privilege('anon','public.my_pending_invites()','execute') as m105_anon,
      coalesce(pg_get_functiondef('public.my_pending_invites()'::regprocedure) like '%session_proves_email%', false) as m105_listing,
      not exists(select 1 from pg_policy where polname in ('data_snapshots_insert_policy','data_snapshots_update_policy','snapshot_requisitions_insert_policy','snapshot_requisitions_update_policy','snapshots_insert_policy','snapshots_update_policy','Authenticated users can insert snapshots.','Authenticated users can view snapshots.')) as m106_policies,
      not has_table_privilege('anon','public.data_snapshots','INSERT') and not has_table_privilege('anon','public.snapshot_requisitions','UPDATE') as m106_grants,
      not has_function_privilege('anon','public.refresh_data_window_profiles()','execute') and not has_function_privilege('authenticated','public.refresh_key_boundaries()','execute') as m106_refresh,
      to_regprocedure('public.hook_before_user_created(jsonb)') is not null as m107_hook,
      case when to_regprocedure('public.hook_before_user_created(jsonb)') is null then false
           else has_function_privilege('supabase_auth_admin','public.hook_before_user_created(jsonb)','execute')
                and not has_function_privilege('anon','public.hook_before_user_created(jsonb)','execute') end as m107_hook_grants,
      exists(select 1 from pg_trigger where tgname='revoke_planted_password_on_link' and tgrelid='auth.identities'::regclass) as m107_trigger,
      pg_get_functiondef('public.gh_scheduled_sync()'::regprocedure) like '%deleted_at is null%'
        and pg_get_functiondef('public.juicebox_scheduled_sync()'::regprocedure) like '%deleted_at IS NULL%' as m108_sync
  `);
  check(1, '103 gh_integrations.encrypted_api_key is nullable', m.m103_nullable && m.m103_constraint && m.m103_flag);
  check(1, '104 create_organization: no anon, 3 per account ever (deleted ones count), creator fixed, RPC-only', m.m104_anon_rpc && m.m104_cap && m.m104_ledger && m.m104_no_insert_policy && m.m104_no_insert_grant);
  check(1, '105 invites listed only to a proven session; anon cannot list', m.m105_fn && m.m105_anon && m.m105_listing);
  check(1, '106 snapshot write policies and refresh RPCs closed to anon', m.m106_policies && m.m106_grants && m.m106_refresh);
  check(1, '107 sign-up hook function and Google-link trigger in place', m.m107_hook && m.m107_hook_grants && m.m107_trigger);
  check(1, '108 the Greenhouse and Juicebox schedulers skip deleted organizations', m.m108_sync);
  return m;
}

async function functions(tok) {
  const marker = async (slug, mustHave, mustNot) => {
    const meta = await api(tok, 'GET', `/functions/${slug}`);
    const body = (await api(tok, 'GET', `/functions/${slug}/body`)).toString('latin1');
    return { meta, ok: mustHave.every((m) => body.includes(m)) && mustNot.every((m) => !body.includes(m)) };
  };
  const vk = await marker('greenhouse-validate-key', ['V3_ONLY_NOT_READY_MESSAGE', 'v3ConnectWrite', 'organizationRefusal'], ['Connect Greenhouse with the Harvest API key first', 'harvestFetch']);
  check(2, 'greenhouse-validate-key connects a new org with a v3 credential alone, never a deleted org', vk.ok, `version ${vk.meta.version}`);
  check(2, 'greenhouse-validate-key keeps verify_jwt on', vk.meta.verify_jwt === true);
  const bf = await marker('greenhouse-backfill', ['the stored Harvest v3 credential could not be opened', 'organizationRefusal'], ['harvestFetch', 'effectiveApiSwitch']);
  check(2, 'greenhouse-backfill reads Harvest v3 only, never for a deleted org', bf.ok, `version ${bf.meta.version}`);
  check(2, 'greenhouse-backfill keeps verify_jwt off (cron calls it; deploy with --no-verify-jwt)', bf.meta.verify_jwt === false);
  const ds = await marker('greenhouse-discover', ['greenhouseDiscovery', 'organizationRefusal'], ['v1DiscoverySource']);
  check(2, 'greenhouse-discover reads Harvest v3, never for a deleted org', ds.ok, `version ${ds.meta.version}`);
  check(2, 'greenhouse-discover keeps verify_jwt on', ds.meta.verify_jwt === true);
}

async function auth(tok) {
  const c = await api(tok, 'GET', '/config/auth');
  const autoconfirm = c.mailer_autoconfirm !== false;
  const hookOn = c.hook_before_user_created_enabled === true && c.hook_before_user_created_uri === HOOK_URI;
  // While sign-ups are auto-confirmed anyone could register an address they
  // do not own, so the 107 hook refuses email sign-ups; once addresses are
  // confirmed by link the hook must be off, or email sign-up stays invite-only.
  check(3, autoconfirm
    ? 'Before User Created hook on while sign-ups are auto-confirmed'
    : 'Before User Created hook off now that addresses are confirmed by link', autoconfirm ? hookOn : !c.hook_before_user_created_enabled,
  autoconfirm ? 'run --apply-auth-config once 107 is applied' : 'still on: email sign-up stays invite-only; run --open-email-signup');
  check(3, 'changing a password needs a recent sign-in', c.security_update_password_require_reauthentication === true);
  check(3, 'passwords at least 8 characters', Number(c.password_min_length) >= 8, `now ${c.password_min_length}`);
  // Self-serve means anyone can sign up, not only people with a Google account.
  check(3, 'a mail sender is connected (Auth > SMTP)', Boolean(c.smtp_host), 'none: until one is, new accounts are Google only and resets, links and invites share the built-in mailer');
  check(3, 'email cap above 2 an hour', Number(c.rate_limit_email_sent) > 2, `now ${c.rate_limit_email_sent}/hour for the whole project; every email sign-up sends one`);
  check(3, 'email sign-ups confirmed by link (mailer_autoconfirm off)', !autoconfirm, 'on: run --open-email-signup once a sender is connected');
  // Supabase confirms an unverified provider address while autoconfirm is on,
  // and counts a Microsoft address as verified when the xms_edov claim is not
  // configured: either way someone could sign in as an address they do not own.
  check(3, 'Microsoft sign-in stays off while sign-ups are auto-confirmed', !(c.external_azure_enabled === true && autoconfirm),
    'on: turn it off; enable only after autoconfirm is off and with the xms_edov claim configured');
  check(3, 'leaked-password check on', c.password_hibp_enabled === true, 'needs a paid plan', false);
  check(3, 'CAPTCHA on sign-up', c.security_captcha_enabled === true, 'off', false);
  return c;
}

async function applyAuthConfig(tok, m) {
  if (!m.m107_hook || !m.m107_hook_grants) {
    console.error('Not applying: migration 107 is not applied, and a hook pointing at a missing function would refuse every sign-up.');
    process.exit(1);
  }
  const current = await api(tok, 'GET', '/config/auth');
  // Once addresses are confirmed by link (--open-email-signup) the hook stays off.
  const hookOn = current.mailer_autoconfirm !== false;
  await api(tok, 'PATCH', '/config/auth', {
    ...(hookOn ? { hook_before_user_created_enabled: true, hook_before_user_created_uri: HOOK_URI } : {}),
    security_update_password_require_reauthentication: true,
    password_min_length: 8,
  });
  console.log(`Applied: ${hookOn ? 'sign-up hook on, ' : ''}re-authentication for password changes, 8-character minimum.`);
  try {
    await api(tok, 'PATCH', '/config/auth', { password_hibp_enabled: true });
    console.log('Applied: leaked-password check.');
  } catch (err) {
    console.log(`Leaked-password check not applied (${err.message}); it needs a paid plan.`);
  }
}

/**
 * Opens email sign-up to anyone: addresses confirmed by an emailed link and
 * the 107 hook off, in one change. Only with a mail sender connected (the
 * built-in mailer sends 2 emails an hour for the whole project) and an email
 * cap above 2, set here with --email-cap=N or beforehand in Auth > Rate Limits.
 */
async function openEmailSignup(tok) {
  const c = await api(tok, 'GET', '/config/auth');
  if (!c.smtp_host) {
    console.error('Not opening email sign-up: no mail sender is connected (Auth > SMTP). Confirmation emails would hit the built-in 2-an-hour cap.');
    process.exit(1);
  }
  const capArg = process.argv.find((a) => a.startsWith('--email-cap='));
  const cap = capArg ? Number(capArg.slice('--email-cap='.length)) : null;
  if (capArg && !(Number.isInteger(cap) && cap > 2)) {
    console.error('Not opening email sign-up: --email-cap must be a whole number above 2.');
    process.exit(1);
  }
  if (cap === null && !(Number(c.rate_limit_email_sent) > 2)) {
    console.error(`Not opening email sign-up: the email cap is ${c.rate_limit_email_sent} an hour. Pass --email-cap=N (N above 2).`);
    process.exit(1);
  }
  await api(tok, 'PATCH', '/config/auth', {
    mailer_autoconfirm: false,
    hook_before_user_created_enabled: false,
    ...(cap !== null ? { rate_limit_email_sent: cap } : {}),
  });
  console.log(`Applied: email sign-ups confirmed by link, sign-up hook off${cap !== null ? `, email cap ${cap} an hour` : ''}. The login page and landing offer email sign-up from their next load.`);
}

async function main() {
  if (!REF) throw new Error('No project ref: set SUPABASE_PROJECT_REF or link the project.');
  const tok = token();
  const m = await migrations(tok);
  if (process.argv.includes('--open-email-signup')) await openEmailSignup(tok);
  if (process.argv.includes('--apply-auth-config')) await applyAuthConfig(tok, m);
  await functions(tok);
  await auth(tok);

  const steps = {
    1: 'Apply migrations 103, 104, 105, 106, 107, 108 (in order)',
    2: 'Deploy greenhouse-validate-key and greenhouse-discover (verify_jwt on) and greenhouse-backfill (--no-verify-jwt) from self-serve',
    3: 'Auth settings (--apply-auth-config once 107 is applied; connect a mail sender, then --open-email-signup)',
  };
  for (const step of [1, 2, 3]) {
    console.log(`\n${step}. ${steps[step]}`);
    for (const r of results.filter((x) => x.step === step)) {
      console.log(`   ${r.ok ? 'PASS' : r.blocking ? 'FAIL' : 'WARN'}  ${r.label}${r.detail && !r.ok ? ` (${r.detail})` : ''}`);
    }
  }
  const blocked = results.filter((r) => r.blocking && !r.ok);
  console.log(`\n4. Ship the app (self-serve), then the landing (landing-v2): ${blocked.length ? `NOT YET, ${blocked.length} blocking check(s) open` : 'ready'}`);
  process.exitCode = blocked.length ? 1 : 0;
}

main().catch((err) => {
  console.error(`Release check could not run: ${err.message}`);
  process.exitCode = 2;
});
