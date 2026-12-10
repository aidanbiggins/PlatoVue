const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, inspectPage, OUTPUT_DIR } = require('./ui-review-browser');

const minutes = Number(process.argv[2] || 30);
if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 240) throw new Error('Duration must be between 0 and 240 minutes.');
const fixturePath = process.env.UI_REVIEW_FIXTURE;
if (!fixturePath) throw new Error('Provide a synthetic fixture with UI_REVIEW_FIXTURE.');
const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8'));
const routes = ['/diagnose/overview', '/diagnose/interviewers', '/plan/capacity', '/plan/forecast', '/diagnose/recruiter'];

(async () => {
  const browserType = process.env.UI_REVIEW_BROWSER || 'chromium';
  const audit = await createAuditPage({ fixture, browser: browserType, retainFixture: true });
  const { browser, context, page, errors } = audit;
  const session = browserType === 'chromium' ? await context.newCDPSession(page) : null;
  if (session) await session.send('Performance.enable');
  const started = Date.now();
  const deadline = started + minutes * 60000;
  const samples = [];
  const counts = Object.fromEntries(Object.entries(fixture).map(([name, rows]) => [name, rows.length]));
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const reportFile = path.join(OUTPUT_DIR, `data-soak-${browserType}.json`);
  try {
    assert.deepEqual(errors, []);
    while (Date.now() < deadline) {
      const failures = [];
      const startErrors = errors.length;
      const cycleStarted = Date.now();
      const screens = [];
      try {
        await page.setViewportSize({ width: samples.length % 2 ? 390 : 1440, height: 844 });
        await page.evaluate(cycle => {
          const fixture = window.__UI_REVIEW_FIXTURE__;
          performance.clearMarks('platovue-worker-complete');
          window.__PERF_DISPATCH__({
            type: 'IMPORT_DATA',
            payload: {
              ...fixture,
              candidates: fixture.candidates.map((candidate, index) => index === 0 ? { ...candidate, name: `Synthetic updated candidate ${cycle}` } : { ...candidate }),
              dataVersion: `soak-${cycle}`,
              isDemo: true,
            },
          });
        }, samples.length);
        await page.waitForFunction(() => performance.getEntriesByName('platovue-worker-complete').length > 0, null, { timeout: 120000 });
        for (const route of routes) {
          await page.evaluate(route => {
            window.history.pushState({}, '', route);
            window.dispatchEvent(new PopStateEvent('popstate'));
          }, route);
          if (route.endsWith('/interviewers')) {
            await page.getByRole('button', { name: 'Show your work', exact: true }).waitFor();
            await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(button => button.textContent.trim() === 'Show your work' && !button.disabled), null, { timeout: 120000 });
          } else {
            await page.waitForTimeout(1500);
          }
          const geometry = await inspectPage(page);
          assert(geometry.scrollWidth <= geometry.width, `Horizontal overflow on ${route}`);
          assert.equal(geometry.unnamedControls.length, 0, `Unnamed controls on ${route}`);
          screens.push({ route, width: geometry.width, headings: geometry.headings });
        }
        await page.getByRole('button', { name: 'Show help', exact: true }).click();
        const dialog = page.getByRole('dialog');
        await dialog.waitFor();
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
        await page.waitForFunction(() => document.body.style.overflow === '', null, { timeout: 1000 });
      } catch (error) {
        failures.push(error.message);
        await page.screenshot({ path: path.join(OUTPUT_DIR, `data-soak-failure-${samples.length}.png`) });
      }
      let metrics;
      if (session) {
        await session.send('HeapProfiler.collectGarbage');
        const result = await session.send('Performance.getMetrics');
        metrics = Object.fromEntries(result.metrics.filter(metric => ['JSHeapUsedSize', 'Nodes', 'Documents', 'JSEventListeners'].includes(metric.name)).map(metric => [metric.name, metric.value]));
      } else {
        metrics = await page.evaluate(() => ({ Nodes: document.querySelectorAll('*').length }));
      }
      samples.push({ elapsedMinutes: (Date.now() - started) / 60000, cycleMs: Date.now() - cycleStarted, failures, errors: errors.slice(startErrors), screens, metrics });
      fs.writeFileSync(reportFile, JSON.stringify({ started: new Date(started).toISOString(), requestedMinutes: minutes, counts, samples }, null, 2));
      console.log(JSON.stringify(samples[samples.length - 1]));
      if (failures.length || errors.length) break;
      await page.waitForTimeout(Math.min(90000, Math.max(0, deadline - Date.now())));
    }
  } finally {
    await browser.close();
  }
  const completedAt = Date.now();
  fs.writeFileSync(reportFile, JSON.stringify({ started: new Date(started).toISOString(), completedAt: new Date(completedAt).toISOString(), requestedMinutes: minutes, actualElapsedMinutes: (completedAt - started) / 60000, counts, samples }, null, 2));
  assert.equal(samples.some(sample => sample.failures.length || sample.errors.length), false);
  assert(completedAt >= deadline, 'The requested stability duration must finish.');
})().catch(error => { console.error(error); process.exitCode = 1; });
