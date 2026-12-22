#!/usr/bin/env node
/**
 * Lists, and on request soft-deletes, the organizations e2e/first-run.spec.ts
 * creates (names starting `first-run-check-`).
 *
 *   node scripts/first-run-check-cleanup.js                      # list (default, read only)
 *   node scripts/first-run-check-cleanup.js --soft-delete        # retire every live test org
 *   node scripts/first-run-check-cleanup.js --soft-delete --org <uuid>
 *
 * It never hard-deletes. Soft-deleting sets organizations.deleted_at, the step
 * the app's own workspace delete ends with (organizationService
 * deleteOrganization): the org drops out of memberships, onboarding and the
 * syncs (migration 108). The app's delete also wipes the org's rows first
 * (dbService deleteAllOrgData); that is a hard delete and is left out, so the
 * example rows stay under the retired org.
 *
 * Operator only: the Supabase CLI login comes from the macOS keychain, the same
 * way the tools/harness org-dump wrapper reads it (or SUPABASE_ACCESS_TOKEN), and goes to
 * the Management API's query endpoint. It is never printed. The project ref is
 * SUPABASE_PROJECT_REF, else supabase/.temp/project-ref, else the host of
 * supabaseUrl in e2e/.first-run.local.json. Every statement carries the name
 * prefix itself, so no other organization can match.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PREFIX = 'first-run-check-';
const API = 'https://api.supabase.com/v1/projects';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF = /^[a-z0-9]{20}$/;

const USAGE = 'usage: first-run-check-cleanup.js [--soft-delete] [--org <uuid>]';

/** { softDelete, org } from argv; anything else is an error. */
function parseArgs(argv) {
  const out = { softDelete: false, org: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--soft-delete') out.softDelete = true;
    else if (arg === '--org') {
      const value = argv[++i];
      if (!value || !UUID.test(value)) throw new Error('--org needs an organization uuid');
      out.org = value.toLowerCase();
    } else throw new Error(`unknown argument ${arg}\n${USAGE}`);
  }
  if (out.org && !out.softDelete) throw new Error(`--org goes with --soft-delete\n${USAGE}`);
  return out;
}

function isTestOrgName(name) {
  return typeof name === 'string' && name.startsWith(PREFIX);
}

// The prefix is a fixed literal with no LIKE wildcards; left() avoids LIKE altogether.
const PREFIX_SQL = `left(o.name, ${PREFIX.length}) = '${PREFIX}'`;

function listSql() {
  return `select o.id, o.name, o.created_at, o.deleted_at,
  (select count(*) from public.requisitions r where r.organization_id = o.id)::int as reqs
from public.organizations o
where ${PREFIX_SQL}
order by o.created_at`;
}

function softDeleteSql(org) {
  if (org !== null && !UUID.test(org)) throw new Error('not an organization uuid');
  return `update public.organizations o
set deleted_at = now()
where ${PREFIX_SQL} and o.deleted_at is null${org ? ` and o.id = '${org}'` : ''}
returning o.id, o.name, o.created_at, o.deleted_at`;
}

/** One line per org; names and ids only, which are test fixtures, not people. */
function formatRows(rows) {
  if (!rows.length) return `No organizations named ${PREFIX}*.`;
  return rows.map(row => [
    row.id,
    row.name,
    `created ${String(row.created_at).slice(0, 16)}`,
    row.deleted_at ? `soft-deleted ${String(row.deleted_at).slice(0, 16)}` : 'LIVE',
    row.reqs === undefined ? null : `${row.reqs} reqs`,
  ].filter(Boolean).join('  ')).join('\n');
}

/** Refuses any row a statement returned that is not a test org (a guard on the guard). */
function assertOnlyTestOrgs(rows) {
  const stray = rows.filter(row => !isTestOrgName(row.name));
  if (stray.length) throw new Error(`refusing: ${stray.length} returned row(s) are not ${PREFIX}* orgs`);
  return rows;
}

function projectRef(env = process.env, root = path.join(__dirname, '..')) {
  const candidates = [
    () => env.SUPABASE_PROJECT_REF,
    () => fs.readFileSync(path.join(root, 'supabase/.temp/project-ref'), 'utf8').trim(),
    () => new URL(JSON.parse(fs.readFileSync(path.join(root, 'e2e/.first-run.local.json'), 'utf8')).supabaseUrl).hostname.split('.')[0],
  ];
  for (const read of candidates) {
    try {
      const ref = read();
      if (ref && REF.test(ref)) return ref;
    } catch { /* next source */ }
  }
  throw new Error('no project ref: set SUPABASE_PROJECT_REF, run supabase link, or add e2e/.first-run.local.json');
}

/** The Supabase CLI login from the keychain, as the tools/harness org-dump wrapper reads it. Never printed. */
function keychainToken(env = process.env) {
  if (env.SUPABASE_ACCESS_TOKEN) return env.SUPABASE_ACCESS_TOKEN;
  const raw = execFileSync('security', ['find-generic-password', '-s', 'Supabase CLI', '-w'], { encoding: 'utf8' }).trim();
  return raw.startsWith('go-keyring-base64:') ? Buffer.from(raw.slice('go-keyring-base64:'.length), 'base64').toString('utf8') : raw;
}

async function query(fetchImpl, ref, token, sql, readOnly) {
  const res = await fetchImpl(`${API}/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql, read_only: readOnly }),
  });
  // The status only: a response body could echo the statement or the token's scope.
  if (!res.ok) throw new Error(`Management API query failed: HTTP ${res.status}`);
  const rows = await res.json();
  if (!Array.isArray(rows)) throw new Error('Management API query returned no rows array');
  return rows;
}

/** Lists, then soft-deletes when asked and lists again. Returns the text it prints. */
async function run({ args, ref, token, fetchImpl }) {
  const lines = [];
  lines.push(formatRows(assertOnlyTestOrgs(await query(fetchImpl, ref, token, listSql(), true))));
  if (args.softDelete) {
    const done = assertOnlyTestOrgs(await query(fetchImpl, ref, token, softDeleteSql(args.org), false));
    lines.push('', `Soft-deleted ${done.length} organization(s).`);
    lines.push('', formatRows(assertOnlyTestOrgs(await query(fetchImpl, ref, token, listSql(), true))));
  }
  return lines.join('\n');
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const ref = projectRef();
  const text = await run({ args, ref, token: keychainToken(), fetchImpl: fetch });
  console.log(text);
}

if (require.main === module) {
  main().catch(err => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { PREFIX, parseArgs, isTestOrgName, listSql, softDeleteSql, formatRows, assertOnlyTestOrgs, projectRef, run };
