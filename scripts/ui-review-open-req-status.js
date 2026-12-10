const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const Papa = require('papaparse');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

const source = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/large-fixture.json'), 'utf8'));
const leader = source.users.find(user => source.requisitions.some(req => req.hiring_manager_id === user.user_id));
const chartLeaderName = `${leader.name} [C] (On Leave)`;
const duplicateAccount = { ...leader, name: `${leader.name} (C)`, user_id: 'synthetic-hm-duplicate' };
const req = { ...source.requisitions.find(row => row.hiring_manager_id === leader.user_id), req_title: 'Synthetic Portfolio Engineer', status: 'Open', raw_status: 'open', raw_data: { openings: [{ id: 'opening-1', status: 'open', opened_at: '2026-07-01', application_id: null }] } };
const fixture = { requisitions: [req, { ...req, req_id: 'synthetic-secondary-req', req_title: 'Synthetic Secondary Account Role', hiring_manager_id: duplicateAccount.user_id, raw_data: undefined }], candidates: source.candidates.filter(row => row.req_id === req.req_id).slice(0, 50), events: [], users: [...source.users, duplicateAccount] };
const initial = { revision: 1, published_at: '2026-09-12T12:00:00Z', published_by: 'synthetic-admin', payload: { schemaVersion: 1, asOf: '2026-09-12', sourceName: 'Synthetic fixture', nodes: [{ id: 'root', name: leader.name, parentId: null, title: 'Example leader', location: null, employeeId: null, email: null, kind: 'person' }], matches: { root: leader.user_id } } };
const reports = [];

async function settleInterface(page) {
  await page.waitForFunction(() => Array.from(document.querySelectorAll('[role="dialog"]')).every(element => Number(getComputedStyle(element).opacity) === 1));
  await page.evaluate(async () => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.all(document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})));
  });
}

async function checkAccessibility(page, phase) {
  const violations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => node.target) })));
  assert.equal(violations.length, 0, `${phase}: ${JSON.stringify(violations)}`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  assert.equal(overflow, false, `${phase}: page overflows horizontally`);
  const overflowingText = await page.evaluate(() => Array.from(document.querySelectorAll('[role="dialog"] p')).filter(element => element.clientWidth > 0 && element.scrollWidth > element.clientWidth + 1).map(element => element.textContent));
  assert.deepEqual(overflowingText, [], `${phase}: drawer text overflows its column`);
}

(async () => {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.json_to_sheet([
    { 'Unique Identifier': 'root', Name: chartLeaderName, 'Reports To': '', 'Line Detail 1': 'Example leader' },
    { 'Unique Identifier': 'position', Name: 'Engineer (Unfilled)', 'Reports To': 'root', 'Line Detail 1': '' },
    { 'Unique Identifier': 'unmatched', Name: 'Synthetic Unmatched Employee', 'Reports To': 'root', 'Line Detail 1': 'Example employee' },
  ]), 'Org Chart');
  const uploadPath = path.join(OUTPUT_DIR, 'synthetic-org.xlsx');
  XLSX.writeFile(workbook, uploadPath);
  for (const browser of (process.env.UI_REVIEW_BROWSERS || 'chromium,webkit').split(',')) for (const theme of ['dark', 'light']) for (const width of (process.env.UI_REVIEW_WIDTHS || '320,390,768,1440').split(',').map(Number)) {
    let saved = structuredClone(initial);
    const report = { browser, theme, width, failures: [] };
    const audit = await createAuditPage({ browser, theme, width, reducedMotion: width === 320 ? 'reduce' : 'no-preference', fixture, preserveDates: true, route: '/open-req-status', setupContext: async context => {
      const record = { reqId: req.req_id, title: req.req_title, status: 'Open', remaining: 1, activeApplications: 4 };
      const captures = [
        { id: 'latest', captured_at: '2026-09-12T12:00:00Z', structure_revision: 1, rule_version: 'open-req-inventory-v1', record_count: 2 },
        { id: 'previous', captured_at: '2026-09-05T12:00:00Z', structure_revision: 1, rule_version: 'open-req-inventory-v1', record_count: 2 },
        { id: 'older', captured_at: '2026-09-01T12:00:00Z', structure_revision: 1, rule_version: 'open-req-inventory-v1', record_count: 1 },
      ];
      let schedule = { enabled: false, timezone: 'UTC', weekday: 1, hour: 9, revision: 0, workerAvailable: true, nextRunAt: null, lastAttemptAt: null, lastSuccessAt: null, lastError: null };
      await context.route('**/rest/v1/rpc/read_open_req_schedule', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(schedule) }));
      await context.route('**/rest/v1/rpc/save_open_req_schedule', route => {
        const body = route.request().postDataJSON();
        assert.equal(body.p_expected_revision, schedule.revision);
        schedule = { ...schedule, enabled: body.p_enabled, timezone: body.p_timezone, weekday: body.p_weekday, hour: body.p_hour, revision: schedule.revision + 1, nextRunAt: body.p_enabled ? '2026-09-14T09:00:00Z' : null };
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(schedule) });
      });
      await context.route('**/rest/v1/rpc/list_open_req_snapshots', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(captures) }));
      await context.route('**/rest/v1/open_req_snapshots?**', route => {
        const snapshotId = new URL(route.request().url()).searchParams.get('id');
        const earlier = snapshotId === 'eq.previous';
        const records = snapshotId === 'eq.older' ? [{ ...record, remaining: 9 }] : earlier ? [{ ...record, remaining: 2 }, { ...record, reqId: 'left-role', title: 'Synthetic Role Left Inventory' }] : [record, { ...record, reqId: 'new-role', title: 'Synthetic New Role' }];
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ records }) });
      });
      await context.route('**/rest/v1/rpc/read_org_structure', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(saved) }));
      await context.route('**/rest/v1/rpc/publish_org_structure', async route => {
        const input = route.request().postDataJSON();
        assert.equal(input.p_expected_revision, saved.revision);
        saved = { ...saved, revision: saved.revision + 1, payload: input.p_payload };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(saved) });
      });
    } });
    try {
      const page = audit.page;
      await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
      await page.getByRole('heading', { name: 'Open Req Status', exact: true, level: 1 }).waitFor();
      assert.equal(await page.getByText(/No hires or offers in selected period/).count(), 0);
      await page.getByRole('button', { name: /Synthetic Portfolio Engineer/ }).click();
      const drawer = page.getByRole('dialog');
      await drawer.getByRole('heading', { name: 'The next useful conversation' }).waitFor();
      await drawer.getByRole('button', { name: 'Pipeline', exact: true }).click();
      await drawer.getByRole('heading', { name: 'Where the active pipeline comes from', exact: true }).waitFor();
      await settleInterface(page);
      await capture(page, `open-req-sources-${browser}-${theme}-${width}`);
      await checkAccessibility(page, 'Active source composition');
      await drawer.getByRole('button', { name: 'Openings', exact: true }).click();
      await drawer.getByRole('heading', { name: 'Opening reconciliation' }).waitFor();
      await drawer.getByRole('button', { name: 'Data & postings', exact: true }).click();
      assert((await drawer.innerText()).includes('Publication unknown'));
      assert((await drawer.innerText()).includes('Delivery confidence · Not assessed'));
      await settleInterface(page);
      await capture(page, `open-req-drawer-${browser}-${theme}-${width}`);
      await checkAccessibility(page, 'Requisition details');
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Portfolio tools', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Next useful steps', exact: true }).click();
      await drawer.getByRole('heading', { name: 'Next useful steps', exact: true }).waitFor();
      await drawer.getByRole('button', { name: /Data checks ·/ }).click();
      await settleInterface(page);
      await capture(page, `open-req-next-steps-${browser}-${theme}-${width}`);
      await checkAccessibility(page, 'Next useful steps');
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Portfolio tools', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Reconcile counts', exact: true }).click();
      await drawer.getByRole('heading', { name: 'Reconcile your counts', exact: true }).waitFor();
      assert.equal(await drawer.getByRole('article').count(), 2);
      assert((await drawer.innerText()).includes('Excluded from the known total, never treated as zero demand'));
      for (const kind of ['Requisition totals CSV', 'Opening evidence CSV']) {
        const downloadPromise = page.waitForEvent('download');
        await drawer.getByRole('button', { name: kind, exact: true }).click();
        const download = await downloadPromise;
        const csv = fs.readFileSync(await download.path(), 'utf8');
        const evidence = Papa.parse(csv, { header: true }).data;
        assert.equal(evidence.length, 2);
        assert(evidence.some(record => record['Requisition ID'] === 'synthetic-secondary-req'));
        if (kind === 'Requisition totals CSV') {
          assert.equal(evidence.find(record => record['Requisition ID'] === req.req_id)['Openings to fill'], '1');
          assert.equal(evidence.find(record => record['Requisition ID'] === 'synthetic-secondary-req')['Openings to fill'], 'Unknown');
        }
        for (const candidate of fixture.candidates) assert(!csv.includes(candidate.candidate_id));
      }
      await drawer.getByRole('heading', { name: 'Same view. Every page. No hidden totals.', exact: true }).scrollIntoViewIfNeeded();
      await settleInterface(page);
      await capture(page, `open-req-reconciliation-${browser}-${theme}-${width}`);
      await checkAccessibility(page, 'Count reconciliation');
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: /Synthetic Secondary Account Role/ }).click();
      await drawer.getByText('Unknown', { exact: true }).waitFor();
      await settleInterface(page);
      await capture(page, `open-req-unknown-${browser}-${theme}-${width}`);
      await checkAccessibility(page, 'Unknown capacity details');
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Portfolio tools', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Inventory history', exact: true }).click();
      await drawer.getByRole('heading', { name: 'Between selected captures' }).waitFor();
      await drawer.getByRole('heading', { name: req.req_title, exact: true }).waitFor();
      await drawer.getByRole('button', { name: 'Entered · 1', exact: true }).click();
      await drawer.getByRole('heading', { name: 'Synthetic New Role' }).waitFor();
      await drawer.getByRole('button', { name: 'Left · 1', exact: true }).click();
      await drawer.getByRole('heading', { name: 'Synthetic Role Left Inventory' }).waitFor();
      await settleInterface(page);
      await capture(page, `open-req-history-${browser}-${theme}-${width}`);
      await checkAccessibility(page, 'Inventory history');
      await drawer.getByRole('button', { name: 'Weekly capture schedule', exact: true }).click();
      await drawer.getByLabel('Capture automatically every week').check();
      await drawer.getByRole('button', { name: 'Save weekly schedule', exact: true }).click();
      await drawer.getByText('Weekly captures enabled for this workspace.', { exact: true }).waitFor();
      await drawer.getByRole('heading', { name: 'A weekly record, without leaving a laptop open' }).scrollIntoViewIfNeeded();
      await settleInterface(page);
      await capture(page, `open-req-weekly-${browser}-${theme}-${width}`);
      await checkAccessibility(page, 'Weekly capture schedule');
      // The schedule now lives in a Disclosure; the same summary button collapses it.
      await drawer.getByRole('button', { name: 'Weekly capture schedule', exact: true }).click();
      await drawer.getByRole('combobox', { name: 'Earlier capture' }).click();
      await page.getByRole('option').filter({ hasText: '9/1/2026' }).click();
      await drawer.getByRole('button', { name: 'Changed · 1', exact: true }).click();
      await drawer.getByText('9 → 1', { exact: true }).waitFor();
      await settleInterface(page);
      await capture(page, `open-req-selected-history-${browser}-${theme}-${width}`);
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      if (!await page.getByRole('button', { name: 'Choose hiring managers' }).isVisible()) await page.getByRole('button', { name: /^Filters/ }).last().click();
      await page.getByRole('button', { name: 'Choose hiring managers' }).click();
      await page.getByRole('textbox', { name: 'Find a hiring manager or leader' }).fill(leader.name);
      await page.getByRole('checkbox', { name: leader.name, exact: true }).check();
      assert(new URL(page.url()).searchParams.getAll('hms').includes(leader.user_id));
      await page.getByRole('button', { name: 'Clear selection', exact: true }).click();
      await page.getByRole('button', { name: /Org Structure/ }).click();
      await page.getByRole('heading', { name: 'Org Structure', exact: true, level: 1 }).waitFor();
      await page.getByLabel('Upload organization structure').setInputFiles(uploadPath);
      await page.getByRole('heading', { name: '1. Check the import' }).waitFor();
      await page.getByText(/1 automatically matched/).waitFor();
      assert((await page.getByRole('button', { name: `Greenhouse accounts for ${chartLeaderName}`, exact: true }).innerText()).includes('2 selected'));
      await page.getByRole('button', { name: `Greenhouse accounts for ${chartLeaderName}`, exact: true }).click();
      const selectedAccounts = page.getByRole('option', { selected: true });
      await selectedAccounts.first().waitFor();
      assert.equal(await selectedAccounts.count(), 2);
      if (width < 768) await page.getByRole('button', { name: 'Done', exact: true }).click();
      else await page.keyboard.press('Escape');
      await page.getByRole('checkbox', { name: 'Show unmatched people only' }).check();
      await page.getByRole('heading', { name: 'Synthetic Unmatched Employee', exact: true }).waitFor();
      await page.getByRole('checkbox', { name: 'Show unmatched people only' }).uncheck();
      await settleInterface(page);
      await page.getByRole('heading', { name: '2. Review account matches' }).scrollIntoViewIfNeeded();
      await capture(page, `org-review-${browser}-${theme}-${width}`);
      await page.getByRole('button', { name: 'Review & publish', exact: true }).click();
      await page.getByText('Choose the export as-of date. Unmatched people do not prevent publishing.', { exact: true }).waitFor();
      await page.getByLabel('Confirm export as-of date').fill('2026-09-12');
      await page.getByRole('checkbox', { name: /I reviewed/ }).check();
      await settleInterface(page);
      await capture(page, `org-import-${browser}-${theme}-${width}`);
      await checkAccessibility(page, 'Org publication review');
      await page.getByRole('button', { name: 'Publish structure', exact: true }).click();
      await page.getByText(/Version 2 published/).waitFor();
      assert.equal(saved.payload.nodes.length, 3);
      assert.equal(saved.payload.nodes.find(node => node.id === 'root').name, chartLeaderName);
      assert.equal(saved.payload.matches.unmatched, undefined);
      assert.deepEqual(saved.payload.matches.root, [leader.user_id, duplicateAccount.user_id]);
      assert.equal(saved.payload.schemaVersion, 2);
      await page.evaluate(() => {
        window.history.pushState(null, '', '/open-req-status?orgRoot=root');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      await page.getByRole('heading', { name: 'Open Req Status', exact: true, level: 1 }).waitFor();
      await page.getByRole('button', { name: /Synthetic Secondary Account Role/ }).waitFor();
      assert.equal(await page.getByRole('button', { name: /Synthetic Portfolio Engineer/ }).count(), 1);
      assert.equal(await page.getByRole('button', { name: /Synthetic Secondary Account Role/ }).count(), 1);
      await page.getByRole('button', { name: 'Portfolio tools', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Data gaps', exact: true }).click();
      await page.getByRole('button', { name: /Synthetic Secondary Account Role/ }).waitFor();
      assert.equal(await page.getByRole('button', { name: /Synthetic Portfolio Engineer/ }).count(), 0);
      await page.getByRole('group', { name: 'Portfolio view' }).getByRole('button', { name: 'All roles', exact: true }).click();
      await page.getByRole('textbox', { name: 'Search open requisitions' }).fill('No such role');
      await page.getByRole('heading', { name: 'No requisitions match this view' }).waitFor();
      await page.getByRole('textbox', { name: 'Search open requisitions' }).fill('Secondary');
      assert.equal(await page.getByRole('button', { name: /Synthetic Portfolio Engineer/ }).count(), 0);
      await page.getByRole('button', { name: 'Portfolio tools', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Reconcile counts', exact: true }).click();
      await drawer.getByRole('heading', { name: 'Reconcile your counts', exact: true }).waitFor();
      assert.equal(await drawer.getByRole('article').count(), 1);
      const scopedDownloadPromise = page.waitForEvent('download');
      await drawer.getByRole('button', { name: 'Requisition totals CSV', exact: true }).click();
      const scopedDownload = await scopedDownloadPromise;
      const scopedEvidence = Papa.parse(fs.readFileSync(await scopedDownload.path(), 'utf8'), { header: true }).data;
      assert.equal(scopedEvidence.length, 1);
      assert.equal(scopedEvidence[0]['Requisition ID'], 'synthetic-secondary-req');
      assert.equal(new URLSearchParams(scopedEvidence[0]['View definition (first data row only; reporting dates do not limit inventory)']).get('reqSearch'), 'Secondary');
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      await page.getByRole('textbox', { name: 'Search open requisitions' }).fill('');
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => { window.__COPIED_OPEN_REQ_VIEW__ = value; } } });
      });
      await page.getByRole('button', { name: 'Copy link', exact: true }).click();
      const sharedUrl = await page.evaluate(() => window.__COPIED_OPEN_REQ_VIEW__);
      assert.equal(new URL(sharedUrl).searchParams.get('reqView'), '1');
      await page.evaluate(() => window.__PERF_DISPATCH__({ type: 'SET_FILTERS', payload: { businessUnits: ['Nonexistent old filter'] } }));
      await page.getByRole('heading', { name: 'No requisitions match this view' }).waitFor();
      await page.evaluate(url => { window.history.pushState(null, '', url); window.dispatchEvent(new PopStateEvent('popstate')); }, sharedUrl);
      await page.getByRole('button', { name: /Synthetic Portfolio Engineer/ }).waitFor();
      await page.getByRole('button', { name: /Synthetic Secondary Account Role/ }).waitFor();
      assert.equal(new URL(page.url()).searchParams.has('businessUnits'), false);
      const filteredSharedUrl = new URL(sharedUrl);
      filteredSharedUrl.searchParams.set('businessUnits', 'Nonexistent shared filter');
      await page.evaluate(url => { window.history.pushState(null, '', url); window.dispatchEvent(new PopStateEvent('popstate')); }, filteredSharedUrl.toString());
      await page.getByRole('heading', { name: 'No requisitions match this view' }).waitFor();
      await page.goBack();
      await page.getByRole('button', { name: /Synthetic Portfolio Engineer/ }).waitFor();
      await page.goForward();
      await page.getByRole('heading', { name: 'No requisitions match this view' }).waitFor();
      await page.goBack();
      await page.getByRole('button', { name: /Synthetic Secondary Account Role/ }).waitFor();
      await page.evaluate(() => window.__PERF_DISPATCH__({ type: 'SET_FILTERS', payload: { businessUnits: ['Changed after opening shared view'] } }));
      await page.getByRole('heading', { name: 'No requisitions match this view' }).waitFor();
      await page.evaluate(() => window.__PERF_DISPATCH__({ type: 'SET_FILTERS', payload: { businessUnits: [] } }));
      await page.getByRole('button', { name: /Synthetic Portfolio Engineer/ }).waitFor();
      await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Clipboard unavailable'); }; });
      await page.getByRole('button', { name: 'Copy link', exact: true }).click();
      const fallback = await page.getByRole('textbox', { name: 'Shared view link' }).inputValue();
      assert.equal(new URL(fallback).searchParams.get('reqView'), '1');
      assert.equal(new URL(fallback).searchParams.has('businessUnits'), false);
      await settleInterface(page);
      await capture(page, `open-req-portfolio-${browser}-${theme}-${width}`);
      await checkAccessibility(page, 'Portfolio');
      report.violations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => node.target) })));
      assert.equal(report.violations.length, 0);
      assert.equal(audit.errors.length, 0);
    } catch (error) { report.failures.push(error.message); await capture(audit.page, `open-req-failure-${browser}-${theme}-${width}`); }
    finally { await audit.browser.close(); }
    reports.push(report);
    fs.writeFileSync(path.join(OUTPUT_DIR, 'open-req-workflows.json'), JSON.stringify(reports, null, 2));
    console.log(JSON.stringify(report));
  }
  assert(!reports.some(report => report.failures.length));
})().catch(error => { console.error(error); process.exitCode = 1; });
