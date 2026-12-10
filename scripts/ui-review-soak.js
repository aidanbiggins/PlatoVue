const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { createAuditPage, OUTPUT_DIR } = require('./ui-review-browser');

const minutes = Number(process.argv[2] || 30);
if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 240) throw new Error('Duration must be between 0 and 240 minutes.');

(async () => {
  const browserType = process.env.UI_REVIEW_BROWSER || 'chromium';
  const reportFile = process.env.UI_REVIEW_SOAK_FILE || 'overlay-soak.json';
  const { browser, context, page, errors } = await createAuditPage({ browser: browserType });
  const session = browserType === 'chromium' ? await context.newCDPSession(page) : null;
  if (session) await session.send('Performance.enable');
  const started = Date.now();
  const deadline = started + minutes * 60000;
  const samples = [];
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  try {
    assert.equal(errors.length, 0, `Startup errors: ${errors.join('; ')}`);
    while (Date.now() < deadline) {
      const startErrors = errors.length;
      const failures = [];
      try {
        await page.setViewportSize({ width: samples.length % 2 ? 390 : 1440, height: 844 });
        for (let iteration = 0; iteration < 10; iteration += 1) {
          await page.getByRole('button', { name: 'Show help', exact: true }).click();
          const dialog = page.getByRole('dialog');
          await dialog.waitFor({ state: 'visible' });
          await page.waitForFunction(() => {
            const dialog = document.querySelector('[role="dialog"]');
            if (!dialog) return false;
            const transform = getComputedStyle(dialog).transform;
            return transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)';
          });
          const bounds = await dialog.boundingBox();
          const viewport = page.viewportSize();
          assert(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= viewport.width + 1 && bounds.y + bounds.height <= viewport.height + 1, 'Dialog escaped viewport');
          for (let tab = 0; tab < 6; tab += 1) {
            await page.keyboard.press(tab % 2 ? 'Shift+Tab' : 'Tab');
            assert(await dialog.evaluate(element => element.contains(document.activeElement)), 'Keyboard focus escaped');
          }
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'detached' });
          await page.waitForFunction(() => document.body.style.overflow === '', null, { timeout: 1000 });
          await page.waitForFunction(() => getComputedStyle(document.querySelector('#root')).filter === 'none', null, { timeout: 1000 });
        }
      } catch (error) {
        failures.push(error.message);
        await page.screenshot({ path: path.join(OUTPUT_DIR, `soak-failure-${samples.length}.png`) });
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
      }
      let metrics;
      if (session) {
        await session.send('HeapProfiler.collectGarbage');
        const performanceMetrics = await session.send('Performance.getMetrics');
        metrics = Object.fromEntries(performanceMetrics.metrics.filter(metric => ['JSHeapUsedSize', 'Nodes', 'Documents', 'JSEventListeners'].includes(metric.name)).map(metric => [metric.name, metric.value]));
      } else {
        metrics = await page.evaluate(() => ({ Nodes: document.querySelectorAll('*').length, Documents: 1 }));
      }
      const sample = {
        elapsedMinutes: (Date.now() - started) / 60000,
        viewport: page.viewportSize(), failures, errors: errors.slice(startErrors),
        metrics,
      };
      samples.push(sample);
      fs.writeFileSync(path.join(OUTPUT_DIR, reportFile), JSON.stringify({ browser: browserType, started: new Date(started).toISOString(), requestedMinutes: minutes, samples }, null, 2));
      console.log(JSON.stringify(sample));
      await page.waitForTimeout(Math.min(60000, Math.max(0, deadline - Date.now())));
    }
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(OUTPUT_DIR, reportFile), JSON.stringify({ browser: browserType, started: new Date(started).toISOString(), completedAt: new Date().toISOString(), requestedMinutes: minutes, actualElapsedMinutes: (Date.now() - started) / 60000, samples }, null, 2));
  if (samples.some(sample => sample.failures.length || sample.errors.length)) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
