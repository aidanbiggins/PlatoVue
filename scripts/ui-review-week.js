const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

(async () => {
  const reports = [];
  for (const browserType of ['chromium', 'webkit']) {
    for (const theme of ['dark', 'light']) {
      for (const width of [1440, 390]) {
        const audit = await createAuditPage({ browser: browserType, theme, width, height: 844 });
        try {
          if (width === 390) await audit.page.getByRole('button', { name: /^Weekly funnel activity/i }).click();
          const showWeek = audit.page.getByRole('button', { name: 'Show week', exact: true });
          await showWeek.focus();
          await showWeek.press('Enter');
          const dialog = audit.page.getByRole('dialog', { name: /^Week of / });
          await dialog.waitFor();
          // Wait for the shell to come to rest: the entrance starts a frame after mount.
          await dialog.evaluate(element => new Promise(resolve => { const start = performance.now(); const tick = async () => { await Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => undefined))); const transform = getComputedStyle(element).transform; if ((transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)') && Number(getComputedStyle(element).opacity) >= 0.99) return resolve(); if (performance.now() - start > 2500) return resolve(); requestAnimationFrame(() => { tick(); }); }; tick(); }));
          const bounds = await dialog.boundingBox();
          assert(bounds && bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width + 1 && bounds.y + bounds.height <= 845);
          const totals = await dialog.getByRole('navigation', { name: 'Sections', exact: true }).getByRole('link').allTextContents();
          assert(totals.length > 0);
          await audit.page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
          const violations = await audit.page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(violation => ({ id: violation.id, targets: violation.nodes.map(node => node.target) })));
          const geometry = await capture(audit.page, `week-${browserType}-${theme}-${width}`);
          await audit.page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'detached' });
          assert(await showWeek.evaluate(element => document.activeElement === element));
          const report = { browserType, theme, width, bounds, totals, overflow: geometry.scrollWidth > width, violations, errors: audit.errors };
          reports.push(report);
          console.log(JSON.stringify(report));
          fs.writeFileSync(path.join(OUTPUT_DIR, 'week-explanations.json'), JSON.stringify(reports, null, 2));
        } finally {
          await audit.browser.close();
        }
      }
    }
  }
  assert.equal(reports.length, 8);
  assert.equal(reports.some(report => report.overflow || report.violations.length || report.errors.length), false);
})().catch(error => { console.error(error); process.exitCode = 1; });
