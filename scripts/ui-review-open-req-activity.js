const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const { DEFAULT_CONFIG } = require('../src/productivity-dashboard/types/config.ts');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');
// Below 640px each row's pipeline sits behind a "Pipeline · N active applications"
// disclosure; open them before reading the stage cells.
const openPipelines = async page => { for (const toggle of await page.getByRole('button', { name: /^Pipeline · / }).all()) if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click(); };
// Resolve once a shell's entrance has finished (the transition starts a frame after mount).
const settled = target => target.evaluate(element => new Promise(resolve => { const start = performance.now(); const tick = async () => { await Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => undefined))); const transform = getComputedStyle(element).transform; const opacity = Number(getComputedStyle(element).opacity); if ((transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)') && opacity >= 0.99) return resolve(); if (performance.now() - start > 2500) return resolve(); requestAnimationFrame(() => { tick(); }); }; tick(); }));

const original = JSON.parse(fs.readFileSync('fixtures/large-fixture.json', 'utf8'));
const stages = ['APPLIED', 'SCREEN', 'HM_SCREEN', 'FINAL', 'OFFER'];
const req = { ...original.requisitions[0], req_id: 'activity-role', req_title: 'Senior Software Engineer, Platform', status: 'Open', raw_status: 'open', opened_at: '2026-07-01', raw_data: { openings: [{ id: 'one', status: 'open', opened_at: '2026-07-01', application_id: null }] } };
const events = [];
const candidates = Array.from({ length: 65 }, (unused, index) => {
  const active = index < 15;
  const entry = new Date('2026-07-08T12:00:00');
  entry.setDate(entry.getDate() + Math.floor(index / 10) * 7);
  const candidateId = `gh-app-${1000 + index}`;
  const reached = stages.slice(0, 1 + index % 5);
  reached.forEach((stage, position) => {
    const at = new Date(entry); at.setDate(at.getDate() + position * 2);
    events.push({ event_id: `${candidateId}-${stage}`, candidate_id: candidateId, req_id: req.req_id, event_type: 'STAGE_CHANGE', from_stage: reached[position - 1] || null, to_stage: stage, event_at: at.toISOString(), metadata_json: null });
  });
  return { ...original.candidates[0], candidate_id: candidateId, ats_candidate_id: `${2000 + index}`, name: null, req_id: req.req_id, disposition: active ? 'Active' : 'Rejected', current_stage: reached[reached.length - 1], stage_timestamps: undefined, source: 'Referral', applied_at: entry.toISOString(), offer_extended_at: reached.includes('OFFER') ? new Date(entry.getTime() + 8 * 86400000).toISOString() : null, offer_accepted_at: null, hired_at: null, rejected_at: active ? null : '2026-09-01' };
});
const fixture = { requisitions: [req], candidates, events, users: original.users };
const config = { ...DEFAULT_CONFIG, stageMapping: { mappings: stages.map(stage => ({ atsStage: stage, canonicalStage: stage })), unmappedStages: [], isComplete: false } };

(async () => {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const results = [];
  for (const browser of ['chromium', 'webkit']) for (const width of [390, 1440]) for (const theme of ['dark', 'light']) {
    const reducedMotion = theme === 'light' ? 'reduce' : 'no-preference';
    const audit = await createAuditPage({ browser, width, theme, fixture, preserveDates: true, retainFixture: true, route: '/open-req-status', reducedMotion });
    try {
      const page = audit.page;
      await page.evaluate(config => {
        config.lastUpdated = new Date();
        window.__PERF_DISPATCH__({ type: 'SET_CONFIG', payload: config });
      }, config);
      await page.waitForTimeout(500);
      const table = page.getByRole('table', { name: 'Compare open requisitions' });
      await table.waitFor();
      await openPipelines(page);
      assert.equal(await table.getByRole('button', { name: /^Interview:/ }).count(), 0);
      assert.equal(await table.getByRole('button', { name: /^Unmapped:/ }).count(), 0);
      assert.equal(await table.locator('[data-pipeline-health]').count(), 5);
      await capture(page, `pipeline-visible-${browser}-${theme}-${width}`);
      await table.getByRole('button', { name: req.req_title, exact: true }).click();
      const drawer = page.getByRole('dialog', { name: req.req_title });
      const chart = drawer.getByRole('heading', { name: 'Weekly pipeline activity' }).locator('../..').locator('..');
      await chart.waitFor();
      const reveal = chart.locator('clipPath[id^="animationClipPath-"] rect').first();
      if (reducedMotion === 'no-preference') {
        await reveal.waitFor({ state: 'attached' });
        // The entrance starts a few hundred ms after the drawer settles; wait
        // for the first movement, then confirm it keeps drawing.
        let before = 0;
        for (let attempt = 0; attempt < 30 && !(before > 0); attempt++) { await page.waitForTimeout(100); before = Number(await reveal.getAttribute('width')); }
        await page.waitForTimeout(300);
        const during = Number(await reveal.getAttribute('width'));
        assert(before > 0 && during > before, `Chart should draw progressively: ${before} → ${during}`);
        await page.waitForTimeout(1600);
        assert.equal(await reveal.count(), 0, 'Entrance clip should be released when animation completes');
        assert((await chart.locator('.recharts-area-curve').count()) > 0);
      } else {
        await page.waitForTimeout(250);
        assert.equal(await reveal.count(), 0);
      }
      await chart.scrollIntoViewIfNeeded();
      await page.waitForTimeout(600);
      assert((await chart.locator('.recharts-area').count()) > 0);
      assert.equal(await chart.getByRole('button', { name: 'Interview', exact: true }).count(), 0);
      const bounds = await chart.boundingBox();
      assert(bounds.x >= -1 && bounds.x + bounds.width <= width + 1);
      await capture(page, `req-activity-${browser}-${theme}-${width}`);
      await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
      const violations = await chart.evaluate(async element => (await window.axe.run(element, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => ({ html: node.html, summary: node.failureSummary })) })));
      assert.deepEqual(violations, []);
      await chart.getByRole('button', { name: 'Trend off' }).click();
      assert((await chart.locator('.recharts-line').count()) > 0);
      // A week opens the shared evidence drawer, never an inline panel.
      await chart.getByRole('combobox', { name: 'Explore a week' }).click();
      await page.getByRole('option', { name: 'Week of Aug 16' }).click();
      const week = page.getByRole('dialog', { name: 'Week of Aug 16' });
      await week.waitFor();
      assert(await week.isVisible());
      await week.getByRole('heading', { name: /^Review \(/ }).waitFor();
      const weekLink = week.getByRole('link', { name: /Greenhouse/ }).first();
      await weekLink.waitFor();
      assert((await weekLink.getAttribute('href')).includes('greenhouse.io'));
      await settled(week);
      await capture(page, `req-week-evidence-${browser}-${theme}-${width}`);
      const weekViolations = await week.evaluate(async element => (await window.axe.run(element, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => node.html) })));
      assert.deepEqual(weekViolations, []);
      await page.keyboard.press('Escape');
      await week.waitFor({ state: 'hidden' });
      await chart.getByRole('button', { name: '8 weeks', exact: true }).click();
      assert.equal(await chart.getByRole('link').count(), 0);
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      await page.evaluate(() => {
        window.history.pushState({}, '', '/settings/stage-mapping');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      // The columns preference is folded at the bottom of Stage mapping.
      await page.getByRole('button', { name: /Open Req Status columns/ }).click();
      const visibility = page.getByRole('region', { name: /Open Req Status columns/ });
      await visibility.waitFor();
      const preview = visibility.getByRole('group', { name: 'Pipeline column preview' });
      assert.equal(await preview.getByText('Interview', { exact: true }).count(), 0);
      // The per-stage pickers are the shared Select (a combobox), not native selects.
      const chooseVisibility = async (label, option) => { await visibility.getByRole('combobox', { name: label, exact: true }).click(); await page.getByRole('option', { name: option, exact: true }).click(); };
      await chooseVisibility('Interview', 'Show');
      assert.equal(await preview.getByText('Interview', { exact: true }).count(), 1);
      assert(await visibility.getByRole('button', { name: 'Save changes' }).isEnabled());
      await visibility.scrollIntoViewIfNeeded();
      await capture(page, `stage-visibility-settings-${browser}-${theme}-${width}`);
      const settingViolations = await visibility.evaluate(async element => (await window.axe.run(element, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(item => item.id));
      assert.deepEqual(settingViolations, []);
      await page.evaluate(() => {
        const data = window.__UI_REVIEW_FIXTURE__;
        window.__PERF_DISPATCH__({ type: 'IMPORT_DATA', payload: { ...data, candidates: [...data.candidates, { ...data.candidates[0], candidate_id: 'gh-app-9999', ats_candidate_id: '9999', current_stage: 'Unrecognized', disposition: 'Active' }], isDemo: true } });
      });
      await preview.getByText('Unmapped', { exact: true }).waitFor();
      await chooseVisibility('Unmapped', 'Hide column');
      assert.equal(await preview.getByText('Unmapped', { exact: true }).count(), 0);
      await page.evaluate(config => {
        window.__PERF_DISPATCH__({ type: 'SET_CONFIG', payload: { ...config, openReqStageVisibility: { Other: 'hide' }, lastUpdated: new Date() } });
        window.history.pushState({}, '', '/open-req-status');
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, config);
      await table.waitFor();
      await openPipelines(page);
      const unmappedLink = table.getByRole('button', { name: '1 unmapped application · review' });
      await unmappedLink.waitFor();
      assert.equal(await table.getByText('Unmapped', { exact: true }).count(), 0);
      assert.equal(await table.locator('[data-pipeline-health]').count(), 5);
      await unmappedLink.scrollIntoViewIfNeeded();
      await capture(page, `unmapped-hidden-${browser}-${theme}-${width}`);
      await unmappedLink.click();
      // The hidden unmapped stage opens the shared evidence drawer like every other number.
      const unmapped = page.getByRole('dialog', { name: /^Unmapped · 1 current/ });
      await unmapped.waitFor();
      assert((await unmapped.getByRole('link', { name: /Greenhouse/ }).first().getAttribute('href')).includes('application_id=9999'));
      await page.keyboard.press('Escape');
      await unmapped.waitFor({ state: 'hidden' });
      // The purpose picker is the shared Select (a combobox): open it, then pick the option.
      const choosePurpose = async option => { await drawer.getByRole('combobox', { name: 'Classification for this workspace' }).click(); await page.getByRole('option', { name: option, exact: true }).click(); };
      const savedPurposes = [];
      await audit.context.route('**/rest/v1/organization_settings*', async route => {
        const request = route.request();
        if (request.method() === 'POST') {
          const body = request.postDataJSON();
          savedPurposes.push(body.config.requisitionPurposes);
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ organization_id: body.organization_id }]) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
      });
      await table.getByRole('button', { name: req.req_title, exact: true }).click();
      await drawer.getByText('Requisition purpose · Hiring role', { exact: true }).click();
      await choosePurpose('Talent pool / review queue');
      // The drawer's entrance is still fading; axe reads contrast through it.
      await settled(drawer);
      const purposeViolations = await drawer.getByRole('region', { name: /^Requisition purpose/ }).evaluate(async element => (await window.axe.run(element, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(item => item.id));
      assert.deepEqual(purposeViolations, []);
      await capture(page, `req-purpose-editor-${browser}-${theme}-${width}`);
      await drawer.getByRole('button', { name: 'Save requisition purpose' }).click();
      await drawer.waitFor({ state: 'hidden' });
      assert.equal(await table.getByRole('button', { name: req.req_title, exact: true }).count(), 0);
      // Shortcut 1: Undo in the confirmation banner, no filter change.
      const undo = page.getByRole('button', { name: `Undo: restore ${req.req_title} to hiring` });
      await undo.waitFor();
      assert((await page.getByRole('status').filter({ hasText: 'talent pool / review queue' }).textContent()).includes(req.req_title));
      const queuesTrigger = page.getByRole('button', { name: 'Review queues (1)' });
      await queuesTrigger.waitFor();
      await capture(page, `req-purpose-undo-${browser}-${theme}-${width}`);
      await undo.click();
      await table.getByRole('button', { name: req.req_title, exact: true }).waitFor();
      assert.equal(await undo.count(), 0);
      await page.getByRole('status').filter({ hasText: `${req.req_title} restored to hiring` }).waitFor();
      // With no queue left the shortcut goes away rather than showing a zero.
      await page.getByRole('button', { name: /^Review queues/ }).waitFor({ state: 'detached' });
      assert.equal(new URL(page.url()).searchParams.get('reviewQueues'), null);
      // Shortcut 2: Review queues in the page actions lists the queue and restores it.
      await table.getByRole('button', { name: req.req_title, exact: true }).click();
      await drawer.getByText('Requisition purpose · Hiring role', { exact: true }).click();
      await choosePurpose('Talent pool / review queue');
      await drawer.getByRole('button', { name: 'Save requisition purpose' }).click();
      await drawer.waitFor({ state: 'hidden' });
      await queuesTrigger.waitFor();
      await queuesTrigger.focus();
      await page.keyboard.press('Enter');
      const queues = page.getByRole('dialog', { name: 'Review queues' });
      await queues.waitFor();
      const queueSearch = queues.getByLabel('Find a review queue');
      // The glass drawer hands focus straight to the search box, so the list is reachable without a Tab.
      assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label')), 'Find a review queue');
      await queueSearch.fill('no such queue');
      await queues.getByText('No queues match your search.').waitFor();
      await queueSearch.fill(req.req_id.slice(0, 5));
      const restore = queues.getByRole('button', { name: `Restore ${req.req_title} to hiring` });
      await restore.waitFor();
      // Let the drawer's 220ms entrance finish; axe reads contrast through a mid-fade opacity otherwise.
      await settled(queues);
      const queuesBounds = await queues.boundingBox();
      assert(queuesBounds.x >= -1 && queuesBounds.x + queuesBounds.width <= width + 1, `Review queues must fit the viewport: ${JSON.stringify(queuesBounds)}`);
      const queuesViolations = await queues.evaluate(async element => (await window.axe.run(element, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(item => item.id));
      assert.deepEqual(queuesViolations, []);
      await capture(page, `req-review-queues-${browser}-${theme}-${width}`);
      await restore.focus();
      await page.keyboard.press('Enter');
      await queues.getByRole('status').filter({ hasText: `${req.req_title} restored to hiring` }).waitFor();
      assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-label')), 'Find a review queue');
      assert.equal(await restore.count(), 0);
      await page.keyboard.press('Escape');
      await queues.waitFor({ state: 'hidden' });
      await table.getByRole('button', { name: req.req_title, exact: true }).waitFor();
      assert.equal(await table.getByText('Talent pool / review queue', { exact: true }).count(), 0);
      assert.equal(new URL(page.url()).searchParams.get('reviewQueues'), null);
      // The master-filter route still works for reading queues in place.
      await table.getByRole('button', { name: req.req_title, exact: true }).click();
      await drawer.getByText('Requisition purpose · Hiring role', { exact: true }).click();
      await choosePurpose('Talent pool / review queue');
      await drawer.getByRole('button', { name: 'Save requisition purpose' }).click();
      await drawer.waitFor({ state: 'hidden' });
      const includeQueues = page.getByRole('checkbox', { name: 'Include review queues' });
      if (!(await includeQueues.isVisible())) await page.getByRole('button', { name: /^Filters/ }).first().click();
      await includeQueues.check();
      await table.getByRole('button', { name: req.req_title, exact: true }).waitFor();
      assert.equal(await table.getByText('Talent pool / review queue', { exact: true }).count(), 1);
      assert.equal(await table.locator('[data-next-stage-yield]').count(), 0);
      assert.equal(await table.getByRole('button', { name: /^Edit shared target/ }).count(), 0);
      assert(new URL(page.url()).searchParams.get('reviewQueues') === '1');
      await table.scrollIntoViewIfNeeded();
      await settled(table);
      const queueViolations = await table.evaluate(async element => (await window.axe.run(element, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(item => item.id));
      assert.deepEqual(queueViolations, []);
      await capture(page, `req-purpose-included-${browser}-${theme}-${width}`);
      await table.getByRole('button', { name: req.req_title, exact: true }).click();
      await drawer.getByText('Requisition purpose · Talent pool / review queue', { exact: true }).click();
      await choosePurpose('Hiring role');
      await drawer.getByRole('button', { name: 'Save requisition purpose' }).click();
      await drawer.waitFor({ state: 'hidden' });
      await includeQueues.uncheck();
      await table.getByRole('button', { name: req.req_title, exact: true }).waitFor();
      assert.equal(await table.getByText('Talent pool / review queue', { exact: true }).count(), 0);
      assert.deepEqual(savedPurposes.map(purposes => purposes[req.req_id]), ['review_queue', 'hiring', 'review_queue', 'hiring', 'review_queue', 'hiring']);
      assert(savedPurposes.every(purposes => Object.keys(purposes).length === 1), 'restores must write only this requisition');
      assert.deepEqual(audit.errors, []);
      results.push({ browser, width, theme, reducedMotion, passed: true });
    } finally { await audit.browser.close(); }
  }
  console.log(JSON.stringify(results, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
