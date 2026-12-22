/**
 * First-run check: a real sign-in, a new organization, the example data, a
 * reload, a second browser and a phone, against a real deployment.
 *
 * Nothing here uses DEV_BYPASS_AUTH or a fixture. The test login is a plain
 * user (not a super admin), so row-level security and the admin-only import
 * are exercised the way a new customer meets them.
 *
 * Credentials come from e2e/.first-run.local.json (gitignored, never
 * committed). The values are read at run time and never printed: the login
 * form is filled by a page script rather than `locator.fill`, whose call log
 * would carry the value, and the project runs with trace, video and the
 * failure page snapshot off.
 * Without the file the spec skips. docs/first-run-check.md has the file's
 * shape, how to make the test login, and the cleanup.
 *
 *   npm run e2e:first-run
 *
 * One run creates one organization, `first-run-check-<YYYYMMDD-HHmm>` (UTC),
 * which uses one of the login's three lifetime organization creations
 * (migration 104). The phone first-run checks (no sideways scroll, the button
 * above the fold, a failed save shown under the button) need an empty
 * organization, so they run right after it is created and before the example
 * data loads; the forced failure then proves a retry after a failed save works.
 * Afterwards: `node scripts/first-run-check-cleanup.js` lists the test
 * organizations and `--soft-delete` retires them.
 */

import { test, expect, Browser, BrowserContext, Page } from '@playwright/test';
import { createClient, SupabaseClient } from '@supabase/supabase-js';
import * as fs from 'fs';
import * as path from 'path';

// ── Credentials (local file, never committed, never printed) ────────────────

const CREDS_FILE = path.join(__dirname, '.first-run.local.json');
const CREDS_KEYS = ['appUrl', 'supabaseUrl', 'supabaseAnonKey', 'email', 'password'] as const;
type Creds = Record<(typeof CREDS_KEYS)[number], string>;

/** The credentials, or why they cannot be used. Problems name keys only, never values. */
function readCreds(): { creds: Creds | null; problem: string | null } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(CREDS_FILE, 'utf8'));
  } catch {
    return { creds: null, problem: 'e2e/.first-run.local.json is not valid JSON' };
  }
  const record = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>;
  const missing = CREDS_KEYS.filter(key => typeof record[key] !== 'string' || !(record[key] as string).trim());
  if (missing.length) return { creds: null, problem: `e2e/.first-run.local.json is missing: ${missing.join(', ')}` };
  const creds = Object.fromEntries(CREDS_KEYS.map(key => [key, (record[key] as string).trim()])) as Creds;
  creds.appUrl = creds.appUrl.replace(/\/+$/, '');
  return { creds, problem: null };
}

/** Set by playwright.config.ts only when the first-run project is named. */
const ASKED_FOR = process.env.FIRST_RUN_CHECK === '1';
// A failed or timed-out run writes error-context.md, an accessibility snapshot
// of a page still open, and that snapshot lists each text box's value: the
// password on the sign-in form, the email elsewhere. This switch turns it off.
// Only when the check runs: the runner loads every spec, and the switch would
// reach every worker and every other spec's failures.
if (ASKED_FOR) process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';
const NOT_ASKED_LINE = 'First-run check skipped: it runs only with npm run e2e:first-run (it creates an org on a real deployment).';
const HAS_CREDS_FILE = fs.existsSync(CREDS_FILE);
const SKIP_LINE = 'First-run check skipped: it needs e2e/.first-run.local.json (appUrl, supabaseUrl, supabaseAnonKey, email, password); see docs/first-run-check.md.';
// Said once, by the runner (a worker's output goes to the reporter, which hides it for a skip).
if (ASKED_FOR && !HAS_CREDS_FILE && process.env.TEST_WORKER_INDEX === undefined) console.log(SKIP_LINE);

// ── Fixed facts the steps check ─────────────────────────────────────────────

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const ORG_PREFIX = 'first-run-check-';
/** The phone's Today list cut (BRIEF_LIST_TOP in services/phoneBriefService.ts). */
const TODAY_ROLES = 3;
/** The rows the example data saves; a POST to any of them is the save step. */
const PERSIST_TABLES = /\/rest\/v1\/(users|requisitions|candidates|events)(\?|$)/;

/** first-run-check-YYYYMMDD-HHmm, in UTC. */
function orgName(now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${ORG_PREFIX}${now.getUTCFullYear()}${two(now.getUTCMonth() + 1)}${two(now.getUTCDate())}-${two(now.getUTCHours())}${two(now.getUTCMinutes())}`;
}

// ── Page helpers ────────────────────────────────────────────────────────────

/**
 * Types a value into a React-controlled input from a page script. Unlike
 * `locator.fill`, nothing about the value reaches Playwright's call log.
 */
async function setInputQuietly(page: Page, selector: string, value: string): Promise<void> {
  await page.evaluate(([sel, text]) => {
    const input = document.querySelector<HTMLInputElement>(sel);
    if (!input) throw new Error(`No input ${sel}`);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (!setter) throw new Error('No value setter');
    setter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }, [selector, value] as const);
}

/** Signs in through the real form. A bypass build has no form, so it fails here. */
async function signIn(page: Page, creds: Creds): Promise<void> {
  await page.goto(`${creds.appUrl}/login`);
  await expect(page.locator('#login-email'), 'the sign-in form shows (no auth bypass)').toBeVisible({ timeout: 30_000 });
  await setInputQuietly(page, '#login-email', creds.email);
  await setInputQuietly(page, '#login-password', creds.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect
    .poll(() => new URL(page.url()).pathname, { message: 'sign-in leaves the login page', timeout: 30_000 })
    .not.toBe('/login');
}

async function documentScrollWidth(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth);
}

/** The req count the sidebar's data line shows ("40 reqs · 480 candidates"). */
async function sidebarReqCount(page: Page): Promise<number> {
  const text = (await page.getByTestId('data-stats').innerText()).replace(/\s+/g, ' ');
  const match = text.match(/([\d,]+) reqs/);
  if (!match) throw new Error('The sidebar data line shows no req count');
  return Number(match[1].replace(/,/g, ''));
}

// ── Analytics, read as the test login itself (RLS: an org admin reads its own) ──

async function analyticsReader(creds: Creds): Promise<SupabaseClient> {
  const client = createClient(creds.supabaseUrl, creds.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { error } = await client.auth.signInWithPassword({ email: creds.email, password: creds.password });
  if (error) throw new Error(`The test login could not sign in to read analytics (${error.status ?? 'no status'})`);
  return client;
}

/** How many product_analytics rows of one type this org holds. Counts only; no row leaves the database. */
async function eventCount(client: SupabaseClient, orgId: string, eventType: string, properties?: Record<string, string>): Promise<number> {
  let query = client
    .from('product_analytics')
    .select('*', { count: 'exact', head: true })
    .eq('organization_id', orgId)
    .eq('event_type', eventType);
  if (properties) query = query.contains('event_properties', properties);
  const { count, error } = await query;
  if (error) throw new Error(`Reading ${eventType} failed (${error.code ?? 'no code'})`);
  return count ?? 0;
}

// ── The run ─────────────────────────────────────────────────────────────────

test.describe('first run, end to end', () => {
  test.skip(!ASKED_FOR, NOT_ASKED_LINE);
  test.skip(!HAS_CREDS_FILE, SKIP_LINE);

  test('a new organization sees its example data on desktop, after a reload, in a second browser and on a phone', async ({ browser }, testInfo) => {
    test.setTimeout(10 * 60_000);
    const { creds, problem } = readCreds();
    if (!creds) throw new Error(problem ?? 'No credentials');

    const reader = await analyticsReader(creds);
    const contexts: BrowserContext[] = [];
    const open = async (options: Parameters<Browser['newContext']>[0]) => {
      const context = await browser.newContext(options);
      contexts.push(context);
      return context;
    };
    const shot = (page: Page, name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

    try {
      const desktop = await open({ viewport: DESKTOP });
      const page = await desktop.newPage();
      const name = orgName(new Date());
      let orgId = '';

      await test.step('sign in', async () => {
        await signIn(page, creds);
      });

      await test.step(`create the org ${name}`, async () => {
        // A login that still belongs to a live organization is sent straight into it.
        await expect
          .poll(async () => {
            if (await page.locator('#orgName').isVisible()) return 'form';
            const where = new URL(page.url()).pathname;
            return where === '/onboarding' || where === '/login' ? 'waiting' : 'redirected';
          }, { message: 'the create-organization form shows', timeout: 30_000 })
          .not.toBe('waiting');
        if (!(await page.locator('#orgName').isVisible())) {
          throw new Error('The test login already belongs to a live organization. Run node scripts/first-run-check-cleanup.js --soft-delete, then run again.');
        }
        await page.locator('#orgName').fill(name);
        await page.getByRole('button', { name: 'Create Organization' }).click();
        // The onboarding page shows a refusal (the lifetime cap) as an alert and stays put.
        const outcome = async () => {
          if (await page.getByTestId('first-run-heading').isVisible()) return 'created';
          const refused = new URL(page.url()).pathname === '/onboarding' && (await page.locator('[role="alert"]').count()) > 0;
          return refused ? 'refused' : 'waiting';
        };
        await expect.poll(outcome, { message: 'the new org opens on the first-run screen', timeout: 60_000 }).not.toBe('waiting');
        if ((await outcome()) !== 'created') {
          // The alert is the app's own message (the lifetime cap, a slow create, a server error), never a credential.
          const said = (await page.locator('[role="alert"]').first().innerText()).trim();
          throw new Error(`Creating the org was refused: "${said}". A login can create 3 orgs in its lifetime (migration 104); see docs/first-run-check.md.`);
        }
        orgId = (await page.evaluate(() => localStorage.getItem('current_org_id'))) ?? '';
        expect(orgId, 'the new org is the current org').toMatch(/^[0-9a-f-]{36}$/);
      });

      await test.step('first-run heading and first_run_shown', async () => {
        await expect(page.getByTestId('first-run-heading')).toContainText('Bring your recruiting data in');
        await expect
          .poll(() => eventCount(reader, orgId, 'first_run_shown'), { message: 'first_run_shown is recorded', timeout: 30_000 })
          .toBeGreaterThan(0);
      });

      await test.step('390x844 first run: no sideways scroll, the button above the fold, a failed save shows under the button', async () => {
        // Its own sign-in: two browsers never share one refresh token.
        const phone = await open({ viewport: PHONE });
        const phonePage = await phone.newPage();
        await signIn(phonePage, creds);
        const button = phonePage.getByTestId('load-example-data-btn');
        await expect(button).toBeVisible({ timeout: 60_000 });
        expect(await documentScrollWidth(phonePage), 'no sideways scroll').toBeLessThanOrEqual(PHONE.width);
        const buttonBox = await button.boundingBox();
        expect(buttonBox, 'the button has a box').not.toBeNull();
        expect(buttonBox!.y + buttonBox!.height, 'the button sits above the fold').toBeLessThanOrEqual(PHONE.height);
        await shot(phonePage, 'phone-first-run');

        // The save step answers 500; reads and the example-data flag RPC go through.
        await phonePage.route(PERSIST_TABLES, route =>
          route.request().method() === 'POST'
            ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'forced by the first-run check', details: null, hint: null }) })
            : route.continue());
        await button.click();
        const error = phonePage.getByTestId('example-data-card').getByTestId('example-data-error');
        await expect(error, 'the failure shows inside the example-data card').toBeVisible({ timeout: 120_000 });
        await expect(error).toContainText('Example data did not load');
        const errorBox = await error.boundingBox();
        const buttonAfter = await button.boundingBox();
        expect(errorBox!.y, 'the failure sits under the button').toBeGreaterThanOrEqual(buttonAfter!.y + buttonAfter!.height);
        await shot(phonePage, 'phone-first-run-error');
        await expect
          .poll(() => eventCount(reader, orgId, 'sample_data_failed', { error_class: 'persist' }), { message: 'sample_data_failed (persist) is recorded', timeout: 30_000 })
          .toBeGreaterThan(0);
        await phonePage.unrouteAll({ behavior: 'ignoreErrors' });
        await phone.close();
      });

      let reqCount = 0;
      await test.step("click 'See it with example data': the shell, numbers in the Command Center tiles, sample_data_loaded", async () => {
        // The phone's failed save set the server flag; a fresh load reads it.
        await page.reload();
        await page.getByTestId('load-example-data-btn').click();
        await expect(page.getByTestId('data-stats'), 'the shell renders with data').toBeVisible({ timeout: 180_000 });
        await expect(page.getByTestId('first-run-heading')).toHaveCount(0);
        // A clickable tile names itself "<label>: <value>"; the value, not the label, must be a number.
        await expect
          .poll(() => page.locator('[data-kpi-card] button[aria-label]').evaluateAll(buttons =>
            buttons.filter(button => /\d/.test((button.getAttribute('aria-label') ?? '').split(': ').slice(1).join(': '))).length),
          { message: 'Command Center tiles hold numbers', timeout: 120_000 })
          .toBeGreaterThan(0);
        await expect
          .poll(() => eventCount(reader, orgId, 'sample_data_loaded'), { message: 'sample_data_loaded is recorded', timeout: 30_000 })
          .toBeGreaterThan(0);
        reqCount = await sidebarReqCount(page);
        expect(reqCount, 'the example data holds roles').toBeGreaterThan(0);
        await expect(page.getByTestId('data-stats-example'), 'the example chip').toBeVisible();
        await shot(page, 'desktop-command-center');
      });

      await test.step('reload: same req count and the example chip', async () => {
        await page.reload();
        await expect(page.getByTestId('data-stats')).toBeVisible({ timeout: 180_000 });
        expect(await sidebarReqCount(page), 'the same req count after a reload').toBe(reqCount);
        await expect(page.getByTestId('data-stats-example')).toBeVisible();
      });

      await test.step('1440 first visit: Roles that need you lists roles with a reason, a line opens its rows, dismiss leaves the Command Center', async () => {
        const panel = page.getByTestId('first-visit-roles');
        await expect(panel, 'the first-visit roles panel on the Command Center').toBeVisible({ timeout: 120_000 });
        const rows = page.getByTestId('first-visit-role');
        await expect.poll(() => rows.count(), { message: 'the panel lists roles', timeout: 120_000 }).toBeGreaterThan(0);
        expect(await rows.count(), `at most ${TODAY_ROLES} roles, the phone's cut`).toBeLessThanOrEqual(TODAY_ROLES);
        await expect(rows.first().locator('.text-warning'), 'each line names why the role needs a move').toHaveCount(1);
        await rows.first().getByRole('button').first().click();
        await expect(page.locator('[data-evidence-section]').first(), 'a line opens the rows it counted').toBeVisible({ timeout: 30_000 });
        await page.keyboard.press('Escape');
        await page.getByRole('button', { name: 'Dismiss Where to start' }).first().click();
        await expect(panel, 'dismiss removes the panel').toHaveCount(0);
        await expect(page.locator('[data-kpi-card]').first(), 'the normal Command Center stays').toBeVisible();
        await shot(page, 'desktop-first-visit-dismissed');
      });

      await test.step('a fresh browser with no storage: the chip (server flag) and the Greenhouse label', async () => {
        const fresh = await open({ viewport: DESKTOP });
        const freshPage = await fresh.newPage();
        await signIn(freshPage, creds);
        await expect(freshPage.getByTestId('data-stats'), 'the org opens with its data').toBeVisible({ timeout: 180_000 });
        await expect(freshPage.getByTestId('data-stats-example'), 'the example chip, from the server flag').toBeVisible({ timeout: 30_000 });
        expect(await sidebarReqCount(freshPage), 'the same req count in a second browser').toBe(reqCount);
        await freshPage.goto(`${creds.appUrl}/settings/integrations/greenhouse`);
        // Read only: pressing it would delete the example data and try to connect.
        await expect(freshPage.getByRole('button', { name: 'Remove example data and connect' })).toBeVisible({ timeout: 60_000 });
      });

      await test.step(`390x844 after the load: no sideways scroll, Today shows 'Roles needing attention' with ${TODAY_ROLES} rows`, async () => {
        const phone = await open({ viewport: PHONE });
        const phonePage = await phone.newPage();
        await signIn(phonePage, creds);
        await expect(phonePage.getByTestId('phone-home')).toHaveAttribute('data-section', 'today', { timeout: 180_000 });
        const roles = phonePage.getByTestId('today-roles');
        await expect(roles).toContainText('Roles needing attention');
        // Loading rows are bare list items; a real role row is a button.
        await expect(roles.locator('ul > li > button'), `${TODAY_ROLES} roles needing attention`).toHaveCount(TODAY_ROLES, { timeout: 120_000 });
        expect(await documentScrollWidth(phonePage), 'no sideways scroll').toBeLessThanOrEqual(PHONE.width);
        await shot(phonePage, 'phone-today');
      });
    } finally {
      for (const context of contexts) await context.close().catch(() => undefined);
      // Local sign-out only: a global one would end the browser sessions too.
      await reader.auth.signOut({ scope: 'local' }).catch(() => undefined);
    }
  });
});
