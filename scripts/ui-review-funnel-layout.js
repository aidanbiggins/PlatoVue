const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

(async () => {
  const reports = [];
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  for (const browserType of ['chromium', 'webkit']) {
    for (const theme of ['dark', 'light']) {
      for (const width of [320, 390, 768, 1024, 1280, 1440]) {
        const audit = await createAuditPage({ browser: browserType, theme, width, height: 1000 });
        const report = { browserType, theme, width, failures: [] };
        try {
          const page = audit.page;
          const mobileLayout = await page.evaluate(() => !matchMedia('(min-width: 768px)').matches);
          if (mobileLayout) await page.getByRole('button', { name: /^Weekly funnel activity/i }).click();
          const heading = page.getByText('Weekly Funnel Activity', { exact: true });
          await heading.scrollIntoViewIfNeeded();
          const series = page.getByRole('group', { name: 'Visible funnel series' });
          const titleBox = await heading.boundingBox();
          const seriesBox = await series.boundingBox();
          const lineHeight = await heading.evaluate(element => parseFloat(getComputedStyle(element).lineHeight));
          assert(titleBox.height <= lineHeight * 1.5, 'Chart title wraps into a narrow column');
          assert(seriesBox.y >= titleBox.y + titleBox.height, 'Series controls share or overlap the title row');
          if (!mobileLayout) {
            for (const chip of await series.getByRole('button').all()) {
              const bounds = await chip.boundingBox();
              assert(bounds.x >= seriesBox.x - 1 && bounds.x + bounds.width <= seriesBox.x + seriesBox.width + 1, 'Desktop series fails to wrap within its row');
            }
          } else {
            await series.focus();
            assert(await series.evaluate(element => element.scrollWidth > element.clientWidth), 'Mobile series rail is not scrollable');
            await series.evaluate(element => { element.scrollLeft = element.scrollWidth; });
            await series.getByRole('button', { name: 'Transfers', exact: true }).click();
          }
          const trend = page.getByRole('button', { name: 'Trend', exact: true });
          const previous = await trend.getAttribute('aria-pressed');
          await trend.click();
          assert.notEqual(await trend.getAttribute('aria-pressed'), previous);
          await series.evaluate(element => { element.scrollLeft = 0; });
          await heading.scrollIntoViewIfNeeded();
          const geometry = await capture(page, `funnel-${browserType}-${theme}-${width}`);
          assert(geometry.scrollWidth <= width, 'Page overflows horizontally');
          const panel = heading.locator('xpath=ancestor::div[contains(@class,"glass-panel")][1]');
          await panel.screenshot({ path: path.join(OUTPUT_DIR, `funnel-panel-${browserType}-${theme}-${width}.png`) });
          await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
          report.violations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(violation => ({ id: violation.id, targets: violation.nodes.map(node => node.target) })));
          assert.equal(report.violations.length, 0, 'Accessibility violations');
          assert.equal(audit.errors.length, 0, 'Browser runtime errors');
        } catch (error) { report.failures.push(error.message); }
        finally { await audit.browser.close(); }
        reports.push(report);
        console.log(JSON.stringify(report));
        fs.writeFileSync(path.join(OUTPUT_DIR, 'funnel-layout.json'), JSON.stringify(reports, null, 2));
      }
    }
  }
  assert.equal(reports.length, 24);
  assert.equal(reports.some(report => report.failures.length), false);
})().catch(error => { console.error(error); process.exitCode = 1; });
