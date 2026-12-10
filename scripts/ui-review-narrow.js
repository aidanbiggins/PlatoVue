const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

(async () => {
  const reports = [];
  for (const browserType of ['chromium', 'webkit']) {
    for (const theme of ['dark', 'light']) {
      const audit = await createAuditPage({ width: 320, height: 480, theme, browser: browserType, reducedMotion: 'reduce' });
      try {
        await audit.page.getByRole('button', { name: 'Show help', exact: true }).click();
        const dialog = audit.page.getByRole('dialog');
        await dialog.waitFor();
        const bounds = await dialog.boundingBox();
        assert(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 320 && bounds.y + bounds.height <= 480);
        const content = dialog.getByRole('group', { name: / content$/ });
        await content.focus();
        await audit.page.keyboard.press('PageDown');
        await audit.page.waitForFunction(() => {
          const content = document.activeElement;
          return content && content.scrollTop > 0;
        });
        await audit.page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
        const violations = await audit.page.evaluate(async () => (await window.axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
        })).violations.map(violation => violation.id));
        const geometry = await capture(audit.page, `narrow-final-${browserType}-${theme}`);
        await audit.page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached' });
        await audit.page.waitForFunction(() => document.body.style.overflow === '' && getComputedStyle(document.querySelector('#root')).filter === 'none', null, { timeout: 1000 });
        const report = { browserType, theme, bounds, violations, errors: audit.errors, overflow: geometry.scrollWidth > 320 };
        reports.push(report);
        console.log(JSON.stringify(report));
        fs.writeFileSync(path.join(OUTPUT_DIR, 'narrow-reduced-motion.json'), JSON.stringify(reports, null, 2));
        assert.equal(violations.length, 0);
        assert.equal(audit.errors.length, 0);
        assert.equal(report.overflow, false);
      } finally {
        await audit.browser.close();
      }
    }
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
