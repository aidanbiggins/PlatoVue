const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

(async () => {
  const reports = [];
  for (const browserType of ['chromium', 'webkit']) {
    for (const theme of ['dark', 'light']) {
      for (const width of [390, 768, 1440]) {
        const audit = await createAuditPage({ browser: browserType, theme, width, route: '/diagnose/velocity' });
        const report = { browserType, theme, width, failures: [] };
        try {
          const page = audit.page;
          const trigger = page.getByRole('button', { name: 'Open the requisitions behind fill rate', exact: true });
          await trigger.waitFor();
          const displayedRate = (await trigger.innerText()).match(/(\d+)%/);
          await trigger.focus();
          await trigger.press('Enter');
          const dialog = page.getByRole('dialog', { name: 'Fill Rate', exact: true });
          await dialog.waitFor();
          await page.waitForTimeout(350);
          const sectionCounts = [];
          for (const label of ['Filled requisitions', 'Unfilled requisitions']) {
            const link = dialog.getByRole('link', { name: new RegExp(`^Jump to ${label}:`) });
            const count = Number((await link.getAttribute('aria-label')).match(/: (\d+) recorded$/)[1]);
            sectionCounts.push(count);
            assert(await dialog.getByText(`${label} (${count.toLocaleString()})`, { exact: true }).count());
          }
          report.filled = sectionCounts[0];
          report.eligible = sectionCounts.reduce((total, count) => total + count, 0);
          assert(report.eligible > 0);
          if (displayedRate) assert.equal(Math.round(100 * report.filled / report.eligible), Number(displayedRate[1]));
          assert((await dialog.innerText()).includes('Candidate records'));
          assert((await dialog.innerText()).includes('not hires'));
          assert.equal(await dialog.getByRole('columnheader', { name: /^Filled,/ }).count(), 0);
          const geometry = await capture(page, `fill-rate-${browserType}-${theme}-${width}`);
          assert(geometry.scrollWidth <= geometry.width);
          await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
          report.violations = await page.evaluate(async () => (await window.axe.run(document, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
          })).violations.map(violation => ({ id: violation.id, targets: violation.nodes.map(node => node.target) })));
          assert.equal(report.violations.length, 0);
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'detached' });
          assert(await trigger.evaluate(element => document.activeElement === element));
          assert.equal(audit.errors.length, 0);
        } catch (error) {
          report.failures.push(error.message);
          await capture(audit.page, `fill-rate-${browserType}-${theme}-${width}-failure`);
        } finally { await audit.browser.close(); }
        reports.push(report);
        fs.mkdirSync(OUTPUT_DIR, { recursive: true });
        fs.writeFileSync(path.join(OUTPUT_DIR, 'fill-rate-workflows.json'), JSON.stringify(reports, null, 2));
        console.log(JSON.stringify(report));
      }
    }
  }
  assert.equal(reports.some(report => report.failures.length), false);
})().catch(error => { console.error(error); process.exitCode = 1; });
