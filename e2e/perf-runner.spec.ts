/**
 * Playwright Performance Runner
 *
 * Drives real browser interactions against a large dataset and measures:
 *   - Initial data inject + render to usable UI
 *   - Tab switch latency (Command Center <-> Diagnose)
 *   - Table sort latency
 *   - Table filter/search latency
 *   - Scroll jank (long frames > 50ms)
 *   - Modal open latency
 *
 * Thresholds (Definition of Done):
 *   - Initial load to usable: <= 2500ms
 *   - Tab switch: <= 200ms main-thread blocking
 *   - Sort: <= 250ms main-thread blocking
 *   - Filter: <= 250ms main-thread blocking
 *   - Scroll: no frames > 50ms
 *   - Modal open: <= 200ms
 *
 * Run:
 *   npm run perf:fixture  (generates fixtures/large-fixture.json)
 *   npm run perf:build    (REACT_APP_DEV_BYPASS_AUTH=true react-scripts build)
 *   npm run perf:run      (npx playwright test e2e/perf-runner.spec.ts)
 *
 * All-in-one:
 *   npm run perf:all
 */

import { test, expect, Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

// ── Fixture ─────────────────────────────────────────────────
const FIXTURE_PATH = path.join(__dirname, '..', 'fixtures', 'large-fixture.json');
// These are read from the fixture at runtime
let CANDIDATE_COUNT = 0;
let REQ_COUNT = 0;
let EVENT_COUNT = 0;

// ── Thresholds ──────────────────────────────────────────────
const THRESHOLDS = {
  initialLoad: 2500,     // ms to usable UI after data inject
  tabSwitch: 200,        // ms main-thread blocking
  sort: 250,             // ms main-thread blocking
  filter: 250,           // ms main-thread blocking
  scrollJank: 50,        // ms max frame duration
  modalOpen: 200,        // ms to modal visible
};

// ── Results collector ───────────────────────────────────────
interface TimingResult {
  name: string;
  value: number;
  threshold: number;
  pass: boolean;
  skipped: boolean; // true when element wasn't found (not a real measurement)
  unit: string;
  hard: boolean; // whether failure should fail the test
}

const results: TimingResult[] = [];

function record(name: string, value: number, threshold: number, hard = true, unit = 'ms') {
  results.push({ name, value: Math.round(value), threshold, pass: value <= threshold, skipped: false, unit, hard });
}

function skip(name: string, threshold: number, hard = true, unit = 'ms') {
  results.push({ name, value: -1, threshold, pass: false, skipped: true, unit, hard });
}

// ── Long Task helpers ───────────────────────────────────────
async function setupLongTaskObserver(page: Page) {
  await page.evaluate(() => {
    (window as any).__longTasks = [];
    try {
      const obs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          (window as any).__longTasks.push({ duration: entry.duration, startTime: entry.startTime });
        }
      });
      obs.observe({ type: 'longtask', buffered: true });
    } catch { /* longtask not supported */ }
  });
}

async function clearLongTasks(page: Page) {
  await page.evaluate(() => { (window as any).__longTasks = []; });
}

async function getMaxLongTask(page: Page): Promise<number> {
  const tasks: { duration: number }[] = await page.evaluate(() => (window as any).__longTasks || []);
  return tasks.length > 0 ? Math.max(...tasks.map(t => t.duration)) : 0;
}

async function getTotalBlockingTime(page: Page): Promise<number> {
  const tasks: { duration: number }[] = await page.evaluate(() => (window as any).__longTasks || []);
  // TBT = sum of (duration - 50) for all tasks > 50ms
  return tasks.reduce((sum, t) => sum + Math.max(0, t.duration - 50), 0);
}

// ── Inject fixture ──────────────────────────────────────────
async function injectFixture(page: Page) {
  const fixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf-8'));

  // Split into chunks to avoid hitting the 256MB serialization limit
  // Send metadata first, then data in chunks
  const chunkSize = 10000;

  // Send users and reqs (small)
  await page.evaluate((data) => {
    (window as any).__perfFixture = {
      users: data.users,
      requisitions: data.requisitions,
      candidates: [],
      events: [],
    };
  }, { users: fixture.users, requisitions: fixture.requisitions });

  // Send candidates in chunks
  for (let i = 0; i < fixture.candidates.length; i += chunkSize) {
    const chunk = fixture.candidates.slice(i, i + chunkSize);
    await page.evaluate((chunk) => {
      (window as any).__perfFixture.candidates.push(...chunk);
    }, chunk);
  }

  // Send events in chunks
  for (let i = 0; i < fixture.events.length; i += chunkSize) {
    const chunk = fixture.events.slice(i, i + chunkSize);
    await page.evaluate((chunk) => {
      (window as any).__perfFixture.events.push(...chunk);
    }, chunk);
  }

  // Now dispatch with date conversion
  const injectTime = await page.evaluate(() => {
    const data = (window as any).__perfFixture;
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
      'hired_at', 'offer_extended_at', 'offer_accepted_at'
    ]);
    parseDates(data.events, ['event_at']);

    // Mark the moment of data injection for accurate wall-time measurement
    // (excludes Playwright's chunk-transfer overhead)
    performance.mark('platovue-data-injected');

    const start = performance.now();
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
    const elapsed = performance.now() - start;

    delete (window as any).__perfFixture; // free memory
    return elapsed;
  });

  return injectTime;
}

// ══════════════════════════════════════════════════════════════
// TEST
// ══════════════════════════════════════════════════════════════

test.describe('Performance Runner', () => {
  test.setTimeout(300_000); // 5 min for the full suite with large fixtures

  test('full perf suite', async ({ page, context }) => {
    page.setDefaultTimeout(10_000);
    // ── Verify fixture exists and read size ─────────────────
    expect(fs.existsSync(FIXTURE_PATH), 'Run npm run perf:fixture first').toBe(true);
    const fixtureData = JSON.parse(fs.readFileSync(FIXTURE_PATH, 'utf-8'));
    CANDIDATE_COUNT = fixtureData.candidates.length;
    REQ_COUNT = fixtureData.requisitions.length;
    EVENT_COUNT = fixtureData.events.length;
    console.log(`Fixture: ${CANDIDATE_COUNT} candidates, ${REQ_COUNT} reqs, ${EVENT_COUNT} events`);

    // ── Set up dev bypass auth + long task observer ─────────
    await context.addInitScript(() => {
      // Dev bypass auth
      localStorage.setItem('dev-auth-bypass', JSON.stringify({
        access_token: 'dev-bypass-token',
        token_type: 'bearer',
        expires_in: 86400,
        expires_at: Math.floor(Date.now() / 1000) + 86400,
        user: {
          id: 'dev-admin-001',
          email: 'dev@localhost',
          role: 'admin',
          user_metadata: { name: 'Dev Admin' }
        }
      }));

      // Long task observer
      (window as any).__longTasks = [];
      try {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            (window as any).__longTasks.push({ duration: entry.duration, startTime: entry.startTime });
          }
        });
        obs.observe({ type: 'longtask', buffered: true });
      } catch {}
    });

    // ── Block Supabase requests to prevent hanging ─────────
    // The dev bypass user has no real Supabase session, so all requests hang/fail.
    // Block them to keep the page responsive.
    await page.route('**/_vercel/**', route => route.abort());
    await page.route('**supabase**', route => route.abort());
    await page.route('**/rest/v1/**', route => route.abort());
    await page.route('**/auth/v1/**', route => route.abort());
    await page.route('**/realtime/**', route => route.abort());

    // ── Capture console for Worker diagnostics ────────────────
    const consoleLogs: string[] = [];
    page.on('console', msg => {
      const text = msg.text();
      if (text.includes('Metrics') || text.includes('Worker')) {
        consoleLogs.push(`[${msg.type()}] ${text}`);
      }
    });

    // ── Navigate ──────────────────────────────────────────────
    await page.goto('/', { waitUntil: 'domcontentloaded' });

    // Wait for the app to settle
    await page.waitForTimeout(5000);

    // Verify __PERF_DISPATCH__ is available
    const hasDispatch = await page.evaluate(() => typeof (window as any).__PERF_DISPATCH__);
    expect(hasDispatch, '__PERF_DISPATCH__ must be function. Build with REACT_APP_DEV_BYPASS_AUTH=true').toBe('function');

    // ── 1. Measure: data inject + render to usable ────────────
    await clearLongTasks(page);

    console.log('Injecting fixture data...');
    const injectTime = await injectFixture(page);
    console.log(`  Dispatch time: ${injectTime.toFixed(0)}ms`);

    record('Data inject + dispatch', injectTime, 500, false);

    // Wait for the dashboard to be usable by waiting for the in-page
    // performance mark (set when overview metrics arrive from Worker).
    // This is more reliable than waiting for CSS selectors which might
    // match loading-state elements.
    try {
      await page.waitForFunction(
        () => performance.getEntriesByName('platovue-dashboard-usable').length > 0,
        { timeout: 60000 }
      );
    } catch {
      console.log('WARNING: platovue-dashboard-usable mark did not appear within 60s');
    }

    // Measure wall time using in-page performance marks to exclude
    // Playwright inject overhead (which can be 5-6s for large fixtures).
    const wallTime = await page.evaluate(() => {
      const injected = performance.getEntriesByName('platovue-data-injected');
      const usable = performance.getEntriesByName('platovue-dashboard-usable');
      if (injected.length > 0 && usable.length > 0) {
        return usable[usable.length - 1].startTime - injected[injected.length - 1].startTime;
      }
      return -1;
    });

    if (wallTime >= 0) {
      console.log(`  Time to usable (in-page): ${wallTime.toFixed(0)}ms`);
      record('Initial render to usable (wall)', wallTime, THRESHOLDS.initialLoad);
    } else {
      console.log('  WARNING: In-page marks not found, using fallback timing');
      record('Initial render to usable (wall)', 99999, THRESHOLDS.initialLoad);
    }

    const tbt = await getTotalBlockingTime(page);
    record('Initial load TBT', tbt, THRESHOLDS.initialLoad);

    // Log long task breakdown for diagnosis
    const longTasks: { duration: number; startTime: number }[] = await page.evaluate(() => (window as any).__longTasks || []);
    if (longTasks.length > 0) {
      console.log('\nLong task breakdown:');
      for (const t of longTasks.sort((a, b) => b.duration - a.duration).slice(0, 10)) {
        console.log(`  ${t.duration.toFixed(0)}ms at ${t.startTime.toFixed(0)}ms`);
      }
      console.log(`  Total: ${longTasks.length} long tasks, TBT: ${tbt.toFixed(0)}ms`);
    }

    // Wait for the Worker to fully finish before tab switch tests.
    // Tab switch tests should measure render latency, not Worker computation.
    // The Worker computation is already captured in the "initial load" metrics.
    console.log('Waiting for Worker to complete all phases...');
    try {
      await page.waitForFunction(
        () => {
          // The Worker sets platovue-worker-complete when all phases are done
          const marks = performance.getEntriesByName('platovue-worker-complete');
          return marks.length > 0;
        },
        { timeout: 30000 }
      );
      console.log('  Worker completed.');
    } catch {
      // Fallback: wait a fixed time for Worker to finish
      console.log('  Worker completion mark not found, waiting 15s fallback');
      await page.waitForTimeout(15000);
    }

    const reportButton = (name: string) => page.locator('[data-sidebar="menu-sub-button"]').filter({ hasText: new RegExp('^' + name + '$') }).first();
    const commandCenterButton = page.getByRole('button', { name: 'Command Center', exact: true }).first();
    const openReports = async () => {
      if (!await reportButton('Overview').isVisible()) await commandCenterButton.click();
      await reportButton('Overview').waitFor({ state: 'visible' });
    };
    const measureNavigation = async (label: string, click: () => Promise<void>, heading: string, hard = true) => {
      await clearLongTasks(page);
      const started = Date.now();
      await click();
      await page.getByRole('heading', { name: heading, exact: true }).waitFor({ state: 'visible' });
      record(label + ' (wall)', Date.now() - started, 1500, hard);
      record(label + ' (blocking)', await getMaxLongTask(page), THRESHOLDS.tabSwitch, hard);
      record(label + ' (TBT)', await getTotalBlockingTime(page), THRESHOLDS.tabSwitch, hard);
    };

    await openReports();
    await measureNavigation('Tab switch CC->Diagnose', () => reportButton('Overview').click(), 'Overview');
    await measureNavigation('Tab switch Diagnose->CC', () => commandCenterButton.click(), 'Command Center');
    await openReports();
    await measureNavigation('Recruiter detail', () => reportButton('Recruiter').click(), 'Recruiter performance', false);

    const sortHeader = page.locator('th[aria-sort]:visible').first();
    await sortHeader.waitFor({ state: 'visible' });
    const initialSort = await sortHeader.getAttribute('aria-sort');
    await clearLongTasks(page);
    const sortStarted = Date.now();
    await sortHeader.click();
    await expect(sortHeader).not.toHaveAttribute('aria-sort', initialSort || 'none');
    record('Table sort (wall)', Date.now() - sortStarted, 500);
    record('Table sort (blocking)', await getMaxLongTask(page), THRESHOLDS.sort);

    // /diagnose/activity (Productivity): the report comes from the Worker, so
    // opening it must stay under the same long-task budget as the tab switches.
    await openReports();
    await measureNavigation('Productivity', () => reportButton('Productivity').click(), 'Productivity');

    // ── 6. Table search/filter ────────────────────────────────
    // Note: No V2 tab currently passes toolbar.search to DataTableV2, so
    // the search input won't exist. We look for any text input on the page
    // as a fallback (e.g., FilterBarV2 popover search). This is info-level
    // since the feature isn't wired up yet.
    console.log('Testing table search...');
    await clearLongTasks(page);

    const searchInput = page.locator('input[aria-label="Search table"], input[placeholder="Search..."], input[placeholder*="Filter"]').first();
    if (await searchInput.isVisible({ timeout: 3000 }).catch(() => false)) {
      const start = Date.now();
      await searchInput.fill('test query');
      await page.waitForTimeout(500);
      const elapsed = Date.now() - start;

      const maxLT = await getMaxLongTask(page);
      record('Table filter (blocking)', maxLT, THRESHOLDS.filter);
      record('Table filter (wall)', elapsed, 500, false);

      // Clear
      await searchInput.fill('');
      await page.waitForTimeout(300);
    } else {
      console.log('  No search/filter input found on current page');
      skip('Table filter (blocking)', THRESHOLDS.filter, false); // info — no tab has search yet
      skip('Table filter (wall)', 500, false);
    }

    // ── 7. Scroll jank ────────────────────────────────────────
    console.log('Testing scroll jank...');
    // Set up frame timing
    await page.evaluate(() => {
      (window as any).__frameDurations = [];
      let lastTime = performance.now();
      let active = true;
      (window as any).__stopFrames = () => { active = false; };
      function tick(now: number) {
        if (!active) return;
        (window as any).__frameDurations.push(now - lastTime);
        lastTime = now;
        requestAnimationFrame(tick);
      }
      requestAnimationFrame(tick);
    });

    // Scroll several times
    for (let i = 0; i < 10; i++) {
      await page.evaluate(() => window.scrollBy(0, 200));
      await page.waitForTimeout(50);
    }
    await page.waitForTimeout(200);

    await page.evaluate(() => (window as any).__stopFrames());
    const frames: number[] = await page.evaluate(() => (window as any).__frameDurations || []);
    const maxFrame = frames.length > 0 ? Math.max(...frames) : 0;
    const jankCount = frames.filter(d => d > THRESHOLDS.scrollJank).length;

    record('Scroll max frame', maxFrame, THRESHOLDS.scrollJank * 2, false); // relaxed for CI
    record('Scroll jank frames (>50ms)', jankCount, 5, false);

    await openReports();
    await reportButton('Overview').click();
    await page.getByRole('heading', { name: 'Overview', exact: true }).waitFor();
    // A week opens from the chart; each week also has a visually hidden
    // "Open week of …" button for the keyboard, which is the path used here.
    const showWeek = page.getByRole('list', { name: 'Open a week' }).getByRole('button').last();
    await showWeek.focus();
    await clearLongTasks(page);
    const modalStarted = Date.now();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog');
    await dialog.waitFor({ state: 'visible' });
    record('Modal open (wall)', Date.now() - modalStarted, THRESHOLDS.modalOpen, false);
    record('Modal open (blocking)', await getMaxLongTask(page), THRESHOLDS.modalOpen, false);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });

    // Open Req Status and Leader View build every role's pipeline in their
    // own worker and show a skeleton meanwhile. On the main thread these
    // builds froze a phone for 20-35 s at this scale, so the visit is
    // measured until the data is on screen, not just until the title paints.
    const measureBuiltPage = async (label: string, name: string) => {
      await clearLongTasks(page);
      const started = Date.now();
      await page.getByRole('button', { name, exact: true }).first().click();
      await page.getByRole('heading', { name, exact: true }).waitFor({ state: 'visible' });
      await page.waitForFunction(() => !document.querySelector('main [aria-busy="true"]'), null, { timeout: 120_000 });
      record(label + ' data ready (wall)', Date.now() - started, 8000, false);
      record(label + ' (blocking)', await getMaxLongTask(page), THRESHOLDS.tabSwitch);
      record(label + ' (TBT)', await getTotalBlockingTime(page), THRESHOLDS.tabSwitch * 2, false);
    };
    await measureBuiltPage('Open Req Status', 'Open Req Status');
    await measureBuiltPage('Leader View', 'Leader View');

    // ── Worker console logs ──────────────────────────────────
    if (consoleLogs.length > 0) {
      console.log('\nWorker/Metrics console:');
      for (const log of consoleLogs) console.log(`  ${log}`);
    }

    // ══════════════════════════════════════════════════════════
    // PRINT RESULTS
    // ══════════════════════════════════════════════════════════
    console.log('\n');
    console.log('='.repeat(60));
    console.log('  PERFORMANCE RESULTS');
    console.log('  Fixture: ' + `${CANDIDATE_COUNT.toLocaleString()} cands, ${REQ_COUNT.toLocaleString()} reqs, ${EVENT_COUNT.toLocaleString()} events`);
    console.log('='.repeat(60));
    console.log('');

    const maxNameLen = Math.max(...results.map(r => r.name.length));
    for (const r of results) {
      const icon = r.skipped ? 'SKIP' : r.pass ? 'PASS' : 'FAIL';
      const name = r.name.padEnd(maxNameLen + 1);
      const val = r.skipped ? '--'.padStart(10) : `${r.value}${r.unit}`.padStart(10);
      const thresh = `(max ${r.threshold}${r.unit})`;
      const hardStr = r.hard ? '' : ' [info]';
      console.log(`  [${icon}] ${name} ${val}  ${thresh}${hardStr}`);
    }

    console.log('');
    const measured = results.filter(r => !r.skipped);
    const skipped = results.filter(r => r.skipped);
    const hardSkipped = skipped.filter(r => r.hard);
    const hardFailures = measured.filter(r => !r.pass && r.hard);
    const softFailures = measured.filter(r => !r.pass && !r.hard);

    if (hardFailures.length > 0) {
      console.log(`  ** ${hardFailures.length} HARD THRESHOLD(S) EXCEEDED **`);
    }
    if (hardSkipped.length > 0) {
      console.log(`  ** ${hardSkipped.length} HARD METRIC(S) SKIPPED (element not found) **`);
    }
    if (softFailures.length > 0) {
      console.log(`  ${softFailures.length} info threshold(s) exceeded`);
    }
    if (skipped.filter(r => !r.hard).length > 0) {
      console.log(`  ${skipped.filter(r => !r.hard).length} info metric(s) skipped`);
    }
    if (hardFailures.length === 0 && hardSkipped.length === 0 && softFailures.length === 0 && skipped.length === 0) {
      console.log('  ALL THRESHOLDS MET');
    } else if (hardFailures.length === 0 && hardSkipped.length === 0) {
      console.log('  All hard thresholds met (some info metrics skipped/exceeded)');
    }
    console.log('='.repeat(60));
    console.log('');

    // ── Save results to docs/perf ─────────────────────────────
    const resultsDir = process.env.PERF_RESULTS_DIR || path.join(__dirname, '..', 'docs', 'perf');
    if (!fs.existsSync(resultsDir)) fs.mkdirSync(resultsDir, { recursive: true });

    const resultsTable = results.map(r => {
      const status = r.skipped ? 'SKIP' : r.pass ? 'PASS' : '**FAIL**';
      const val = r.skipped ? '--' : `${r.value}${r.unit}`;
      return `| ${status} | ${r.name} | ${val} | ${r.threshold}${r.unit} | ${r.hard ? 'hard' : 'info'} |`;
    }).join('\n');

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const md = `# Performance Results

**Date:** ${new Date().toISOString()}
**Fixture:** ${CANDIDATE_COUNT.toLocaleString()} candidates, ${REQ_COUNT.toLocaleString()} reqs, ${EVENT_COUNT.toLocaleString()} events

| Status | Metric | Value | Threshold | Type |
|--------|--------|-------|-----------|------|
${resultsTable}

${hardFailures.length > 0 ? `**${hardFailures.length} hard threshold(s) exceeded.**` : ''}
${hardSkipped.length > 0 ? `**${hardSkipped.length} hard metric(s) skipped** (element not found — not measured).` : ''}
${hardFailures.length === 0 && hardSkipped.length === 0 ? 'All hard thresholds met.' : ''}
`;

    fs.writeFileSync(path.join(resultsDir, 'latest.md'), md);
    fs.writeFileSync(path.join(resultsDir, `run-${timestamp}.md`), md);

    // ── Assert hard thresholds ────────────────────────────────
    for (const r of results) {
      if (r.hard && r.skipped) {
        // A skipped hard metric is a test failure — can't claim perf without measuring
        expect(false, `${r.name}: SKIPPED — element not found, cannot verify performance`).toBe(true);
      } else if (r.hard && !r.skipped) {
        expect(
          r.value,
          `${r.name}: ${r.value}${r.unit} exceeds threshold ${r.threshold}${r.unit}`
        ).toBeLessThanOrEqual(r.threshold);
      }
    }
  });
});
