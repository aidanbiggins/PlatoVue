/**
 * Mobile smoke — every V2 route on a 390x844 phone.
 *
 * For each route in `src/productivity-dashboard/routes/routes.tsx` it checks
 * the four things that make a screen unusable on an iPhone:
 *
 *   1. the page does not scroll sideways (`scrollWidth <= 390`)
 *   2. the sticky app bar is there (the only way back to the menu)
 *   3. the bottom tab bar is there (the only way between buckets)
 *   4. every visible control is at least 40x40 (44px is the target; 40 is the
 *      floor that catches a genuinely untappable control). Inline links inside
 *      prose are exempt — they are text, not targets.
 *
 * Every finding is collected and reported together at the end, so one bad
 * screen does not hide the other twenty-nine. A screenshot of each route
 * lands in `docs/perf/mobile/`.
 *
 * Run:
 *   npm run perf:fixture   # once — writes fixtures/large-fixture.json
 *   npm run perf:build     # REACT_APP_DEV_BYPASS_AUTH=true REACT_APP_PERF_HARNESS=true build
 *   npm run mobile:e2e     # playwright serves ./build on :3099 (same as perf:run)
 *
 * The production build needs REACT_APP_PERF_HARNESS=true as well as the bypass
 * flag: `src/lib/devBypass.ts` throws on a production bundle that carries the
 * bypass flag alone, and refuses the harness flag on any non-local hostname.
 */

import { test, expect, Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { ROUTE_CONFIG } from '../src/productivity-dashboard/routes/routes';

// ── Viewport ────────────────────────────────────────────────
const VIEWPORT = { width: 390, height: 844 };

/** Smallest side a tappable control may have. 44 is the target; this is the floor. */
const MIN_TOUCH_PX = 40;

const FIXTURE_PATH = path.join(__dirname, '..', 'fixtures', 'large-fixture.json');
const SHOT_DIR = path.join(__dirname, '..', 'docs', 'perf', 'mobile');

// Enough rows for every screen to render real content, few enough that
// injecting once per route stays fast.
const MAX_REQS = 120;
const MAX_CANDIDATES = 3000;
const MAX_EVENTS = 9000;

interface Finding {
  route: string;
  what: string;
}

const findings: Finding[] = [];

// ── Fixture (sliced once, reused for every route) ────────────
interface Slice {
  users: unknown[];
  requisitions: Record<string, unknown>[];
  candidates: Record<string, unknown>[];
  events: Record<string, unknown>[];
}

function loadSlice(): Slice {
  const raw = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf-8'));
  const requisitions = raw.requisitions.slice(0, MAX_REQS);
  const reqIds = new Set(requisitions.map((r: any) => r.req_id));
  const candidates = raw.candidates
    .filter((c: any) => reqIds.has(c.req_id))
    .slice(0, MAX_CANDIDATES);
  const candIds = new Set(candidates.map((c: any) => c.candidate_id));
  const events = raw.events
    .filter((e: any) => candIds.has(e.candidate_id))
    .slice(0, MAX_EVENTS);
  return { users: raw.users, requisitions, candidates, events };
}

/** Push the slice through the same `__PERF_DISPATCH__` hatch the perf runner uses. */
async function injectSlice(page: Page, slice: Slice) {
  await page.evaluate((data) => {
    const dispatch = (window as any).__PERF_DISPATCH__;
    if (!dispatch) throw new Error('__PERF_DISPATCH__ not available');

    function parseDates(arr: any[], fields: string[]) {
      for (const item of arr) {
        for (const f of fields) {
          if (item[f] && typeof item[f] === 'string') item[f] = new Date(item[f]);
        }
      }
    }
    parseDates(data.requisitions, ['opened_at', 'closed_at']);
    parseDates(data.candidates, [
      'applied_at', 'first_contacted_at', 'current_stage_entered_at',
      'hired_at', 'offer_extended_at', 'offer_accepted_at',
    ]);
    parseDates(data.events, ['event_at']);

    dispatch({
      type: 'IMPORT_DATA',
      payload: {
        requisitions: data.requisitions,
        candidates: data.candidates,
        events: data.events,
        users: data.users,
        isDemo: true,
      },
    });
  }, slice as any);
}

// ── In-page probes ──────────────────────────────────────────

async function documentScrollWidth(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth);
}

async function smallTargets(page: Page, min: number): Promise<string[]> {
  return page.evaluate((minPx) => {
    const bad: string[] = [];
    const seen = new Set<string>();
    const nodes = document.querySelectorAll('button, a[href], [role="button"]');

    for (const el of Array.from(nodes)) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (el.getAttribute('aria-hidden') === 'true') continue;

      // Inline links inside prose are text, not touch targets.
      if (el.tagName === 'A' && el.closest('p, li, span, label')) continue;

      const r = el.getBoundingClientRect();
      // Not laid out (collapsed, off-screen container, portal not open).
      if (r.width === 0 || r.height === 0) continue;
      if (r.width >= minPx && r.height >= minPx) continue;

      const name =
        el.getAttribute('aria-label') ||
        (el.textContent || '').trim().slice(0, 40) ||
        el.className.toString().slice(0, 40);
      const key = `${el.tagName.toLowerCase()} "${name}" ${Math.round(r.width)}x${Math.round(r.height)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      bad.push(key);
    }
    return bad;
  }, min);
}

// ══════════════════════════════════════════════════════════════
// TEST
// ══════════════════════════════════════════════════════════════

test.describe('Mobile smoke (390x844)', () => {
  test.setTimeout(600_000);

  test('every V2 route fits a phone', async ({ page, context }) => {
    expect(
      fs.existsSync(FIXTURE_PATH),
      'Run `npm run perf:fixture` first — this spec reuses the perf fixture'
    ).toBe(true);
    fs.mkdirSync(SHOT_DIR, { recursive: true });

    const slice = loadSlice();
    console.log(
      `Slice: ${slice.requisitions.length} reqs, ${slice.candidates.length} candidates, ${slice.events.length} events`
    );

    await page.setViewportSize(VIEWPORT);

    await context.addInitScript(() => {
      localStorage.setItem('dev-auth-bypass', JSON.stringify({
        access_token: 'dev-bypass-token',
        token_type: 'bearer',
        expires_in: 86400,
        expires_at: Math.floor(Date.now() / 1000) + 86400,
        user: {
          id: 'dev-admin-001',
          email: 'dev@localhost',
          role: 'admin',
          user_metadata: { name: 'Dev Admin' },
        },
      }));
    });

    // The bypass user has no Supabase session; let those requests fail fast.
    await page.route('**supabase**', (route) => route.abort());
    await page.route('**/rest/v1/**', (route) => route.abort());
    await page.route('**/auth/v1/**', (route) => route.abort());
    await page.route('**/realtime/**', (route) => route.abort());

    for (const { path: routePath } of ROUTE_CONFIG) {
      const label = routePath === '/' ? 'root' : routePath.replace(/^\//, '').replace(/\//g, '-');

      await page.goto(routePath, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(
        () => typeof (window as any).__PERF_DISPATCH__ === 'function',
        undefined,
        { timeout: 30_000 }
      );
      await injectSlice(page, slice);
      // Metrics run on a Worker; give the screen a beat to paint its content.
      await page.waitForTimeout(2500);

      // 1. No horizontal page scroll.
      const scrollWidth = await documentScrollWidth(page);
      if (scrollWidth > VIEWPORT.width) {
        findings.push({
          route: routePath,
          what: `page scrolls sideways: scrollWidth ${scrollWidth} > ${VIEWPORT.width}`,
        });
      }

      // 2 + 3. The two bars that make the app navigable.
      const appBar = page.locator('[data-mobile-chrome="top"] header');
      if (!(await appBar.isVisible().catch(() => false))) {
        findings.push({ route: routePath, what: 'mobile app bar not visible' });
      }
      const tabBar = page.locator('nav[aria-label="Primary"]');
      if (!(await tabBar.isVisible().catch(() => false))) {
        findings.push({ route: routePath, what: 'bottom tab bar not visible' });
      }

      // 4. Touch targets.
      const small = await smallTargets(page, MIN_TOUCH_PX);
      for (const target of small) {
        findings.push({ route: routePath, what: `target under ${MIN_TOUCH_PX}px: ${target}` });
      }

      await page.screenshot({
        path: path.join(SHOT_DIR, `${label}.png`),
        fullPage: false,
      });

      console.log(
        `${routePath.padEnd(38)} scrollWidth=${scrollWidth} smallTargets=${small.length}`
      );
    }

    // Always write the report — an empty run is a result worth recording.
    const report =
      findings.length > 0
        ? findings.map((f) => `  ${f.route}  —  ${f.what}`).join('\n')
        : 'No mobile findings.';
    fs.writeFileSync(path.join(SHOT_DIR, 'findings.txt'), `${report}\n`, 'utf-8');
    if (findings.length > 0) {
      console.log(`\n${findings.length} mobile findings:\n${report}`);
    }

    expect(
      findings,
      `Mobile layout findings (also written to docs/perf/mobile/findings.txt):\n` +
        findings.map((f) => `  ${f.route}  —  ${f.what}`).join('\n')
    ).toHaveLength(0);
  });
});

// ══════════════════════════════════════════════════════════════
// Header actions on the narrowest phones
// ══════════════════════════════════════════════════════════════

/**
 * A published org structure for the funnel report: three VPs, fifty hiring
 * managers matched to the fixture's `hm-N` users. The report has no header
 * actions until it has groups, and groups come from this.
 */
function orgStructure() {
  const nodes: Record<string, unknown>[] = [{ id: 'ceo', parentId: null, name: 'Avery Chief', title: 'CEO', location: null, employeeId: 'E0', email: 'ceo@example.com', kind: 'person' }];
  ['Sales', 'Engineering', 'Operations'].forEach((v, i) => nodes.push({ id: `vp${i}`, parentId: 'ceo', name: `VP ${v}`, title: `VP ${v}`, location: null, employeeId: `EV${i}`, email: `vp${i}@example.com`, kind: 'person' }));
  const matches: Record<string, string[]> = {};
  for (let h = 0; h < 50; h++) {
    nodes.push({ id: `n-hm-${h}`, parentId: `vp${h % 3}`, name: `Hiring Manager ${h}`, title: 'Manager', location: null, employeeId: `EH${h}`, email: `hm${h}@example.com`, kind: 'person' });
    matches[`n-hm-${h}`] = [`hm-${h}`];
  }
  return { revision: 1, published_at: '2026-09-01T00:00:00Z', published_by: 'dev', payload: { schemaVersion: 2, asOf: '2026-09-01', sourceName: 'Test HRIS', nodes, matches } };
}

test.describe('Header actions fit 320 and 360 px phones', () => {
  test.setTimeout(300_000);

  // SubViewHeader's action row used to be shrink-0: a row of buttons wider
  // than the phone widened the layout viewport, which pushed the fixed bottom
  // nav off-screen and anchored drawers past the right edge. Every page whose
  // header carries actions must stay within the screen.
  test('no page with header actions scrolls sideways', async ({ page, context }) => {
    expect(fs.existsSync(FIXTURE_PATH), 'Run `npm run perf:fixture` first').toBe(true);
    const slice = loadSlice();
    const openReq = slice.requisitions.find(r => r.status === 'Open');
    // `actions` names a header control that must be on screen before the
    // width is measured. Without it a page that never rendered its actions
    // (the funnel report needs read_org_structure, which a build without
    // REACT_APP_SUPABASE_URL never calls) would pass without being tested.
    const routes: { path: string; actions?: RegExp }[] = [
      { path: '/command-center' },
      { path: '/open-req-status' },
      { path: '/diagnose/activity' },
      { path: '/pipeline-review?group=Sales:vp0&group=Eng:vp1&cols=applicants,recruiter_screens,hm_screens,onsites,offers,hires&weeks=8', actions: /^(Send a link|More export options)$/ },
      ...(openReq ? [{ path: `/plan/on-track?req=${encodeURIComponent(String(openReq.req_id))}`, actions: /^Clear selection$/ }] : []),
    ];

    await context.addInitScript(() => {
      localStorage.setItem('dev-auth-bypass', JSON.stringify({
        access_token: 'dev-bypass-token', token_type: 'bearer', expires_in: 86400,
        expires_at: Math.floor(Date.now() / 1000) + 86400,
        user: { id: 'dev-admin-001', email: 'dev@localhost', role: 'admin', user_metadata: { name: 'Dev Admin' } },
      }));
    });
    await page.route('**supabase**', (route) => route.abort());
    await page.route('**/rest/v1/**', (route) => route.abort());
    await page.route('**/auth/v1/**', (route) => route.abort());
    await page.route('**/realtime/**', (route) => route.abort());
    // Registered last, so it answers before the aborts above.
    const org = orgStructure();
    await page.route(/\/rest\/v1\/rpc\/read_org_structure/, (route) => route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'content-type': 'application/json' },
      body: JSON.stringify(org),
    }));

    const overflow: string[] = [];
    for (const width of [320, 360]) {
      await page.setViewportSize({ width, height: 740 });
      for (const { path: routePath, actions } of routes) {
        await page.goto(routePath, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => typeof (window as any).__PERF_DISPATCH__ === 'function', undefined, { timeout: 30_000 });
        await injectSlice(page, slice);
        await page.waitForTimeout(2500);
        if (actions) {
          await expect(
            page.getByRole('button', { name: actions }).first(),
            `${routePath} rendered no header actions, so its width proves nothing. The funnel report needs a build with REACT_APP_SUPABASE_URL set (a placeholder is enough; the test answers read_org_structure).`,
          ).toBeVisible({ timeout: 15_000 });
        }
        const { scrollWidth, innerWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, innerWidth: window.innerWidth }));
        console.log(`${String(width).padEnd(4)} ${routePath.slice(0, 60).padEnd(62)} scrollWidth=${scrollWidth} innerWidth=${innerWidth}`);
        if (scrollWidth > innerWidth) overflow.push(`${width}px ${routePath}: scrollWidth ${scrollWidth} > innerWidth ${innerWidth}`);
      }
    }
    expect(overflow, overflow.join('\n')).toHaveLength(0);
  });
});
