const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

(async () => {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const reports = [];
  for (const browserType of ['chromium', 'webkit']) {
    for (const width of [320, 390, 768, 1024, 1440]) {
      for (const reducedMotion of ['no-preference', 'reduce']) {
        const audit = await createAuditPage({ browser: browserType, public: true, route: '/', width, height: 900, reducedMotion });
        const report = { browserType, width, reducedMotion, failures: [] };
        try {
          const page = audit.page;
          assert.equal(await page.getByRole('main').count(), 1);
          assert.equal(await page.getByRole('heading', { level: 1 }).count(), 1);
          const primary = page.getByRole('button', { name: 'Create free account', exact: true }).first();
          const bounds = await primary.boundingBox();
          assert.ok(bounds && bounds.y >= 0 && bounds.y + bounds.height <= 900, 'Primary action is below the first viewport');
          assert.equal(await page.getByRole('dialog').count(), 0);
          await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
          report.initial = await capture(page, `landing-${browserType}-${width}-${reducedMotion}`);
          assert.ok(report.initial.scrollWidth <= width, 'Landing page overflows horizontally');
          if (width < 1024) {
            const trigger = page.getByRole('button', { name: 'Open menu', exact: true });
            await trigger.click();
            const dialog = page.getByRole('dialog', { name: 'Explore PlatoVue' });
            await dialog.waitFor();
            await page.waitForTimeout(300);
            assert.ok(await dialog.evaluate(element => element.contains(document.activeElement)), 'Menu does not own focus');
            await page.keyboard.press('Shift+Tab');
            assert.ok(await dialog.evaluate(element => element.contains(document.activeElement)), 'Focus escaped the menu');
            report.menuViolations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(violation => ({ id: violation.id, targets: violation.nodes.map(node => node.target) })));
            assert.equal(report.menuViolations.length, 0, JSON.stringify(report.menuViolations));
            await page.screenshot({ path: path.join(OUTPUT_DIR, `menu-${browserType}-${width}-${reducedMotion}.png`) });
            await page.keyboard.press('Escape');
            await dialog.waitFor({ state: 'detached' });
            assert.ok(await trigger.evaluate(element => document.activeElement === element), 'Focus was not restored');
            await trigger.click();
            await dialog.getByRole('link', { name: 'Product tour', exact: true }).click();
            await dialog.waitFor({ state: 'detached' });
            await page.waitForTimeout(800);
            assert.equal(await page.evaluate(() => document.activeElement.id), 'product-example');
            assert.equal(await page.evaluate(() => document.body.style.overflow), '');
          } else {
            await page.getByRole('button', { name: 'Explore an example', exact: true }).click();
          }
          const onTrack = page.getByRole('button', { name: /^On Track/ });
          await onTrack.click();
          await page.waitForTimeout(5500);
          assert.equal(await onTrack.getAttribute('aria-pressed'), 'true', 'Product example changed without input');
          for (const section of await page.locator('main > section').all()) {
            await section.scrollIntoViewIfNeeded();
            await page.waitForTimeout(reducedMotion === 'reduce' ? 50 : 500);
          }
          await page.evaluate(() => window.scrollTo(0, 0));
          await page.waitForTimeout(300);
          report.violations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(violation => ({ id: violation.id, targets: violation.nodes.map(node => node.target) })));
          assert.equal(report.violations.length, 0, JSON.stringify(report.violations));
          assert.equal(audit.errors.length, 0, audit.errors.join('; '));
          await primary.click();
          await page.waitForURL('**/login');
          report.signInReached = true;
        } catch (error) {
          report.failures.push(error.message);
        } finally {
          report.errors = audit.errors;
          reports.push(report);
          fs.writeFileSync(path.join(OUTPUT_DIR, 'landing-review.json'), JSON.stringify(reports, null, 2));
          console.log(JSON.stringify({ browserType, width, reducedMotion, failures: report.failures }));
          await audit.browser.close();
        }
      }
    }
  }
  assert.equal(reports.length, 20);
  assert.equal(reports.some(report => report.failures.length || report.errors.length), false);
})().catch(error => { console.error(error); process.exitCode = 1; });
