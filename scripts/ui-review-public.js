const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

(async () => {
  const reports = [];
  for (const browserType of ['chromium', 'webkit']) {
    for (const theme of ['dark', 'light']) {
      for (const width of [1440, 390]) {
        for (const route of ['/', '/login', '/about', '/privacy', '/invite/audit-invalid-token', '/share/audit-invalid-token', '/audit-missing-page']) {
          const audit = await createAuditPage({ browser: browserType, theme, width, height: 844, route, public: true });
          try {
            assert.equal(await audit.page.evaluate(() => typeof window.__PERF_DISPATCH__), 'undefined');
            if (route.startsWith('/invite/')) {
              await audit.page.getByRole('heading', { name: 'Organization Invite', exact: true }).waitFor({ timeout: 15000 });
              await audit.page.getByRole('link', { name: 'Log In to Accept', exact: true }).waitFor();
            }
            if (route.startsWith('/share/')) {
              const retry = audit.page.getByRole('button', { name: 'Try again', exact: true });
              await retry.waitFor();
              let reads = 0;
              await audit.page.route('**/functions/v1/report-share?*', request => {
                const headers = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,OPTIONS', 'access-control-allow-headers': 'apikey,authorization' };
                if (request.request().method() === 'OPTIONS') return request.fulfill({ status: 204, headers });
                reads += 1;
                return request.fulfill({ status: 404, headers, json: {} });
              });
              await retry.click();
              await audit.page.getByRole('heading', { name: 'This link is no longer available.', exact: true }).waitFor();
              assert.equal(reads, 1);
              assert.equal(await audit.page.getByRole('button', { name: 'Try again', exact: true }).count(), 0);
            }
            const geometry = await capture(audit.page, `public-${browserType}-${theme}-${width}-${route.replaceAll('/', '-') || 'home'}`);
            await audit.page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
            const violations = await audit.page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(violation => ({ id: violation.id, targets: violation.nodes.map(node => node.target) })));
            const report = { browserType, theme, width, route, overflow: geometry.scrollWidth > width, unnamedControls: geometry.unnamedControls, headings: geometry.headings, violations, errors: audit.errors };
            reports.push(report);
            console.log(JSON.stringify(report));
            fs.writeFileSync(path.join(OUTPUT_DIR, 'public-entrypoints.json'), JSON.stringify(reports, null, 2));
          } finally {
            await audit.browser.close();
          }
        }
      }
    }
  }
  assert.equal(reports.length, 56);
  assert.equal(reports.some(report => report.overflow || report.unnamedControls.length || report.violations.length || report.errors.length), false);
})().catch(error => { console.error(error); process.exitCode = 1; });
