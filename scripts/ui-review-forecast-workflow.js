const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

(async () => {
  const reports = [];
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  for (const browserType of ['chromium', 'webkit']) {
    for (const theme of ['dark', 'light']) {
      const audit = await createAuditPage({ browser: browserType, theme, width: 1440, height: 1000, route: '/plan/forecast' });
      const report = { browserType, theme, failures: [] };
      try {
        const page = audit.page;
        const rows = page.locator('tbody tr[tabindex="0"]:visible');
        assert(await rows.count() > 1, 'Fixture did not produce selectable role-health rows');
        const workers = [];
        page.on('worker', worker => workers.push(worker.url()));
        await rows.first().focus();
        await rows.first().press('Enter');
        const dialog = page.getByRole('dialog');
        await dialog.waitFor();
        await dialog.getByRole('button', { name: 'What-If Analysis', exact: true }).waitFor({ timeout: 65000 });
        assert(workers.length > 0, 'Forecast did not start a production calculation worker');
        await dialog.getByRole('button', { name: 'What-If Analysis', exact: true }).click();
        const slider = dialog.getByRole('slider', { name: 'Screen conversion rate adjustment', exact: true });
        await slider.focus();
        await slider.press('ArrowRight');
        assert.notEqual(await slider.inputValue(), '0');
        await capture(page, `forecast-${browserType}-${theme}-what-if`);
        await dialog.getByRole('button', { name: 'Explain this forecast', exact: true }).click();
        await page.waitForTimeout(650);
        await capture(page, `forecast-${browserType}-${theme}-explain`);
        await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
        report.violations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(violation => ({ id: violation.id, targets: violation.nodes.map(node => node.target) })));
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
        assert(await rows.first().evaluate(element => document.activeElement === element), 'Role focus was not restored');
        await rows.nth(1).focus();
        await rows.nth(1).press('Enter');
        await dialog.getByRole('button', { name: 'What-If Analysis', exact: true }).waitFor({ timeout: 65000 });
        await dialog.getByRole('button', { name: 'What-If Analysis', exact: true }).click();
        assert.equal(await dialog.getByRole('slider', { name: 'Screen conversion rate adjustment', exact: true }).inputValue(), '0', 'A previous role’s what-if adjustment leaked');
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
        assert.equal(await page.evaluate(() => document.body.style.overflow), '');
        assert.equal(report.violations.length, 0, 'Forecast explanation accessibility violations');
        assert.equal(audit.errors.length, 0, 'Forecast workflow runtime errors');
        report.workers = workers;
      } catch (error) { report.failures.push(error.message); await capture(audit.page, `forecast-${browserType}-${theme}-failure`); }
      finally { await audit.browser.close(); }
      reports.push(report);
      console.log(JSON.stringify(report));
      fs.writeFileSync(path.join(OUTPUT_DIR, 'forecast-workflows.json'), JSON.stringify(reports, null, 2));
    }
  }
  assert.equal(reports.some(report => report.failures.length), false);
})().catch(error => { console.error(error); process.exitCode = 1; });
