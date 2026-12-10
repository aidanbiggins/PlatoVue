const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

const source = fs.readFileSync(path.join(__dirname, '../src/productivity-dashboard/routes/routes.tsx'), 'utf8');
const allRoutes = [...source.matchAll(/\{ path: '([^']+)', tab:/g)].map(match => match[1]);
const routes = process.env.UI_REVIEW_ROUTES ? process.env.UI_REVIEW_ROUTES.split(',') : allRoutes;
assert(routes.length > 0 && routes.every(route => allRoutes.includes(route)), 'Use known dashboard routes.');

(async () => {
  const reports = [];
  for (const browserType of ['chromium', 'webkit']) {
    for (const theme of ['dark', 'light']) {
      for (const route of routes) {
        const audit = await createAuditPage({ browser: browserType, theme, width: 390, height: 844, route });
        try {
          const folded = audit.page.locator('button[id$="-header"][aria-expanded="false"]:visible');
          let expanded = 0;
          while (await folded.count()) {
            assert(expanded < 30, 'Unexpected repeated disclosure expansion');
            await folded.first().click();
            await audit.page.waitForTimeout(100);
            expanded += 1;
          }
          await audit.page.waitForTimeout(700);
          await audit.page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
          const violations = await audit.page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(violation => ({ id: violation.id, targets: violation.nodes.map(node => node.target) })));
          const geometry = await capture(audit.page, `expanded-${browserType}-${theme}-${route.replaceAll('/', '-')}`);
          const report = { browserType, theme, route, expanded, overflow: geometry.scrollWidth > 390, scrollWidth: geometry.scrollWidth, unnamedControls: geometry.unnamedControls, violations, errors: audit.errors };
          reports.push(report);
          console.log(JSON.stringify(report));
          fs.writeFileSync(path.join(OUTPUT_DIR, 'expanded-reports.json'), JSON.stringify(reports, null, 2));
        } catch (error) {
          const report = { browserType, theme, route, error: error.message };
          reports.push(report);
          console.error(JSON.stringify(report));
          fs.writeFileSync(path.join(OUTPUT_DIR, 'expanded-reports.json'), JSON.stringify(reports, null, 2));
        } finally {
          await audit.browser.close();
        }
      }
    }
  }
  assert.equal(reports.length, routes.length * 4);
  assert.equal(reports.some(report => report.error || report.overflow || report.unnamedControls?.length || report.violations?.length || report.errors?.length), false);
})().catch(error => { console.error(error); process.exitCode = 1; });
