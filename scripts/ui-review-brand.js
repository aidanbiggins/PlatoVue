const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

(async () => {
  const reports = [];
  for (const browserType of ['chromium', 'webkit']) {
    for (const theme of ['dark', 'light']) {
      // The rail carries the logo; the phone's More sheet does not (its title names it).
      for (const width of [1440]) {
        const audit = await createAuditPage({ browser: browserType, theme, width, route: '/diagnose/hiring-managers' });
        const report = { browserType, theme, width, failures: [] };
        try {
          const page = audit.page;
          await page.getByRole('heading', { level: 1, name: 'Hiring Managers', exact: true }).waitFor();
          await page.waitForTimeout(500);
          const scorecard = page.getByRole('tab', { name: /Req Scorecard/ });
          await scorecard.click();
          await page.getByText('Open Requisitions Scorecard', { exact: true }).waitFor();
          await page.waitForFunction(() => document.querySelector('[role="tab"][aria-selected="true"]')?.textContent.includes('Req Scorecard'));
          assert.equal(await page.getByText('Data refresh', { exact: true }).count(), 0);
          const home = page.getByRole('button', { name: 'PlatoVue Command Center', exact: true });
          await home.waitFor();
          await page.waitForTimeout(350);
          assert.equal((await home.innerText()).trim(), 'PLATOVUE');
          const mark = home.locator('canvas');
          const firstFrame = await mark.evaluate(canvas => canvas.toDataURL());
          await page.waitForTimeout(250);
          assert.equal(await mark.evaluate(canvas => canvas.toDataURL()), firstFrame, 'Sidebar logo continually redraws');
          const geometry = await capture(page, `brand-${browserType}-${theme}-${width}`);
          assert(geometry.scrollWidth <= geometry.width, 'Brand header causes horizontal page overflow');
          await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
          report.violations = await page.evaluate(async () => (await window.axe.run(document, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
          })).violations.map(violation => ({ id: violation.id, targets: violation.nodes.map(node => node.target) })));
          assert.equal(report.violations.length, 0);
          await home.click();
          await page.getByRole('heading', { level: 1, name: 'Command Center', exact: true }).waitFor();
          assert.equal(audit.errors.length, 0);
        } catch (error) {
          report.failures.push(error.message);
          await capture(audit.page, `brand-${browserType}-${theme}-${width}-failure`);
        } finally { await audit.browser.close(); }
        reports.push(report);
        fs.mkdirSync(OUTPUT_DIR, { recursive: true });
        fs.writeFileSync(path.join(OUTPUT_DIR, 'brand-workflows.json'), JSON.stringify(reports, null, 2));
        console.log(JSON.stringify(report));
      }
    }
  }
  assert.equal(reports.some(report => report.failures.length), false);
})().catch(error => { console.error(error); process.exitCode = 1; });
