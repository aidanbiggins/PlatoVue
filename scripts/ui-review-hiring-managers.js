const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

(async () => {
  const reports = [];
  for (const browserType of ['chromium', 'webkit']) {
    for (const theme of ['dark', 'light']) {
      for (const width of [320, 390, 768, 1280, 1440]) {
        const audit = await createAuditPage({ browser: browserType, theme, width, height: 1000, route: '/diagnose/hiring-managers' });
        const report = { browserType, theme, width, failures: [], checks: [] };
        try {
          const page = audit.page;
          await page.getByRole('heading', { level: 1, name: 'Hiring Managers', exact: true }).waitFor();
          await page.waitForTimeout(500);
          await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
          const verify = async label => {
            await page.waitForTimeout(400);
            const geometry = await capture(page, `hm-${browserType}-${theme}-${width}-${label}`);
            assert(geometry.scrollWidth <= geometry.width, `${label}: page overflow`);
            const violations = await page.evaluate(async () => (await window.axe.run(document, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
            })).violations.map(violation => ({ id: violation.id, targets: violation.nodes.map(node => node.target) })));
            assert.equal(violations.length, 0, JSON.stringify(violations));
            report.checks.push(label);
          };
          const verifyPinnedColumn = async caption => {
            if (await page.evaluate(() => matchMedia('(max-width: 767.98px)').matches)) return;
            const table = page.getByRole('table', { name: caption, exact: true });
            const firstCell = table.locator('tbody tr').first().locator('td').first();
            const before = await firstCell.boundingBox();
            const scroll = table.locator('..');
            await scroll.evaluate(element => { element.scrollLeft = element.scrollWidth; });
            await page.waitForTimeout(80);
            const after = await firstCell.boundingBox();
            assert(Math.abs(after.x - before.x) < 2, 'Identity column disappeared while scrolling');
            await scroll.evaluate(element => { element.scrollLeft = 0; });
          };
          await page.getByRole('tab', { name: /Req Scorecard/ }).click();
          await page.getByRole('button', { name: 'Role health', exact: true }).waitFor();
          await verify('health');
          await verifyPinnedColumn('Open requisition health and planning estimates');
          await page.getByRole('button', { name: 'Decision stages', exact: true }).click();
          await verify('decisions');
          await verifyPinnedColumn('Active candidates by hiring-manager decision stage');
          const bucket = page.getByRole('button', { name: /^Resume review on / }).first();
          await bucket.click();
          const dialog = page.getByRole('dialog');
          await dialog.waitFor();
          await verify('decision-evidence');
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'detached' });
          await page.getByRole('tab', { name: /Pending Actions/ }).click();
          const search = page.getByRole('searchbox', { name: 'Search pending actions' });
          await search.waitFor();
          await verify('actions');
          await verifyPinnedColumn('Pending hiring manager actions: candidate, owner, next step, waiting time and overdue days');
          await search.fill('no-such-application-in-fixture');
          await page.getByText('No actions match this filter', { exact: true }).waitFor();
          await search.fill('');
          await page.getByText('No actions match this filter', { exact: true }).waitFor({ state: 'hidden' });
          assert.equal(audit.errors.length, 0);
        } catch (error) {
          report.failures.push(error.message);
          await capture(audit.page, `hm-${browserType}-${theme}-${width}-failure`);
        } finally { await audit.browser.close(); }
        reports.push(report);
        fs.mkdirSync(OUTPUT_DIR, { recursive: true });
        fs.writeFileSync(path.join(OUTPUT_DIR, 'hiring-manager-workflows.json'), JSON.stringify(reports, null, 2));
        console.log(JSON.stringify(report));
      }
    }
  }
  assert.equal(reports.some(report => report.failures.length), false);
})().catch(error => { console.error(error); process.exitCode = 1; });
