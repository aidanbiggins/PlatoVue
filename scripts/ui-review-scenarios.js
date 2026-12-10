const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

(async () => {
  const reports = [];
  for (const browserType of ['chromium', 'webkit']) {
    for (const theme of ['dark', 'light']) {
      for (const width of [1440, 390]) {
        const audit = await createAuditPage({ browser: browserType, theme, width, height: 844, route: '/plan/scenarios' });
        try {
          await audit.page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
          for (const scenario of ['Hiring Freeze', 'Spin Up Team', 'Recruiter Departs']) {
            await audit.page.getByRole('button', { name: new RegExp(scenario) }).click();
            if (scenario === 'Recruiter Departs') {
              await audit.page.getByRole('combobox', { name: 'Departing Recruiter' }).click();
              await audit.page.getByRole('option').first().click();
            }
            await audit.page.getByRole('button', { name: 'Run Scenario', exact: true }).click();
            const citations = audit.page.getByRole('button', { name: /^View Citations/ });
            await citations.waitFor({ timeout: 15000 });
            const label = `scenario-${browserType}-${theme}-${width}-${scenario.toLowerCase().replaceAll(' ', '-')}`;
            const geometry = await capture(audit.page, label);
            await citations.focus();
            await citations.press('Enter');
            const dialog = audit.page.getByRole('dialog', { name: 'Citations', exact: true });
            await dialog.waitFor();
            await audit.page.waitForTimeout(300);
            const bounds = await dialog.boundingBox();
            assert(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width + 1 && bounds.y + bounds.height <= 845);
            assert((await dialog.innerText()).length > 100);
            const violations = await audit.page.evaluate(async () => (await window.axe.run(document, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
            })).violations.map(violation => ({ id: violation.id, targets: violation.nodes.map(node => node.target) })));
            await capture(audit.page, `${label}-citations`);
            await audit.page.keyboard.press('Escape');
            await dialog.waitFor({ state: 'detached' });
            assert(await citations.evaluate(element => document.activeElement === element));
            const report = { browserType, theme, width, scenario, overflow: geometry.scrollWidth > width, violations, errors: [...audit.errors] };
            reports.push(report);
            console.log(JSON.stringify(report));
            fs.writeFileSync(path.join(OUTPUT_DIR, 'scenario-workflows.json'), JSON.stringify(reports, null, 2));
            await audit.page.getByRole('button', { name: 'Back to scenarios', exact: true }).click();
          }
        } finally {
          await audit.browser.close();
        }
      }
    }
  }
  assert.equal(reports.length, 24);
  assert.equal(reports.some(report => report.overflow || report.violations.length || report.errors.length), false);
})().catch(error => { console.error(error); process.exitCode = 1; });
