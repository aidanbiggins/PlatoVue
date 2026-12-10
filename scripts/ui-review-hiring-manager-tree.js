const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');
const source = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/large-fixture.json'), 'utf8'));
const users = ['alpha', 'beta', 'beta-old', 'gamma'].map(id => ({ ...source.users[0], user_id: id, name: id === 'alpha' ? 'Leader Alpha' : id === 'gamma' ? 'Hiring Manager Gamma' : 'Hiring Manager Beta', role: 'HiringManager' }));
const nodes = ['alpha', 'beta', 'gamma'].map(id => ({ id, parentId: id === 'alpha' ? null : 'alpha', name: users.find(user => user.user_id === id).name, title: 'Example leader', location: null, employeeId: null, email: null, kind: 'person' }));
const version = { revision: 1, published_at: '2026-09-12T12:00:00Z', published_by: 'synthetic-admin', payload: { schemaVersion: 2, asOf: '2026-09-12', sourceName: 'Synthetic', nodes, matches: { alpha: ['alpha'], beta: ['beta', 'beta-old'], gamma: ['gamma'] } } };
const fixture = { users, requisitions: users.map(user => ({ ...source.requisitions[0], req_id: user.user_id, req_title: `Role ${user.user_id}`, hiring_manager_id: user.user_id, status: 'Open', raw_status: 'open', raw_data: undefined })), candidates: [], events: [] };
const reports = [];

(async () => {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  for (const browser of (process.env.UI_REVIEW_BROWSERS || 'chromium,webkit').split(',')) for (const theme of ['dark', 'light']) for (const width of (process.env.UI_REVIEW_WIDTHS || '320,390,768,1440').split(',').map(Number)) {
    const audit = await createAuditPage({ browser, theme, width, fixture, preserveDates: true, route: '/open-req-status?orgRoot=alpha', setupContext: async context => {
      await context.route('**/rest/v1/rpc/read_org_structure', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(version) }));
    } });
    try {
      const page = audit.page;
      await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
      await page.getByRole('heading', { name: 'Open Req Status', exact: true, level: 1 }).waitFor();
      assert.equal(await page.getByRole('combobox', { name: 'Reporting leader' }).count(), 0);
      if (!await page.getByRole('button', { name: 'Choose hiring managers' }).isVisible()) await page.getByRole('button', { name: /^Filters/ }).last().click();
      await page.getByRole('button', { name: 'Choose hiring managers' }).click();
      await page.getByRole('button', { name: 'Expand Leader Alpha', exact: true }).click();
      await page.getByRole('checkbox', { name: 'Hiring Manager Beta', exact: true }).uncheck();
      await page.waitForFunction(() => !new URLSearchParams(location.search).has('orgRoot') && new URLSearchParams(location.search).getAll('hms').length === 2);
      assert.deepEqual(new Set(new URL(page.url()).searchParams.getAll('hms')), new Set(['alpha', 'gamma']));
      assert.equal(await page.getByRole('checkbox', { name: 'Leader Alpha and reporting team' }).evaluate(element => element.indeterminate), true);
      await capture(page, `manager-tree-${browser}-${theme}-${width}`);
      const violations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(item => ({ id: item.id, targets: item.nodes.map(node => node.target) })));
      assert.deepEqual(violations, []);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1), false);
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      await page.getByRole('button', { name: /^Role alpha/ }).waitFor();
      assert.equal(await page.getByRole('button', { name: /^Role beta/ }).count(), 0);
      await page.getByRole('button', { name: /^Role gamma/ }).waitFor();
      await capture(page, `manager-filtered-portfolio-${browser}-${theme}-${width}`);
      await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async text => { window.__TREE_SHARED_VIEW__ = text; } } }));
      await page.getByRole('button', { name: 'Copy link', exact: true }).click();
      const shared = new URL(await page.evaluate(() => window.__TREE_SHARED_VIEW__));
      assert.deepEqual(new Set(shared.searchParams.getAll('hms')), new Set(['alpha', 'gamma']));
      assert.equal(shared.searchParams.has('orgRoot'), false);
      await page.getByRole('button', { name: 'Choose hiring managers' }).click();
      await page.getByRole('checkbox', { name: 'Hiring Manager Gamma', exact: true }).uncheck();
      await page.getByRole('checkbox', { name: "Only Leader Alpha's own requisitions", exact: true }).uncheck();
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      await page.getByRole('heading', { name: 'No requisitions match this view' }).waitFor();
      await page.getByRole('button', { name: 'Choose hiring managers' }).click();
      await page.getByRole('button', { name: 'Clear selection', exact: true }).click();
      await page.getByRole('checkbox', { name: 'Leader Alpha and reporting team' }).check();
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      await page.getByRole('button', { name: /^Role beta-old/ }).waitFor();
      assert.deepEqual(audit.errors, []);
      reports.push({ browser, theme, width, passed: true });
      console.log(JSON.stringify(reports[reports.length - 1]));
    } finally { await audit.browser.close(); }
  }
  fs.writeFileSync(path.join(OUTPUT_DIR, 'manager-tree-results.json'), JSON.stringify(reports, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
