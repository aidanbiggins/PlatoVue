const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');
// Below 640px each row's pipeline sits behind a "Pipeline · N active applications"
// disclosure; open them before reading the stage cells.
const openPipelines = async page => { for (const toggle of await page.getByRole('button', { name: /^Pipeline · / }).all()) if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click(); };

const source = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/large-fixture.json'), 'utf8'));
const titles = ['Senior Sourcer', 'Senior Technical Recruiter', 'Platform Engineer', 'Director, Manufacturing Engineering', 'Controls Engineer', 'Staff Electrical Engineer'];
const requisitions = titles.map((title, index) => ({ ...source.requisitions[index], req_id: `scan-req-${index}`, req_number: `JR1010${index}`, req_title: title, status: 'Open', raw_status: 'open', opened_at: '2026-08-10T12:00:00Z', closed_at: null, raw_data: index === 4 ? null : { openings: Array.from({ length: index === 3 ? 3 : 1 }, (_, opening) => ({ id: `${index}-${opening}`, status: 'open', application_id: null })) }, openings_count: index === 3 ? 3 : 1 }));
const candidates = requisitions.flatMap((req, index) => Array.from({ length: index === 0 ? 0 : 5 + index * 3 }, (_, position) => ({ ...source.candidates[0], candidate_id: `scan-application-${index}-${position}`, req_id: req.req_id, name: null, disposition: 'Active', current_stage: ['APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'OFFER'][position % 5], applied_at: '2026-08-20T12:00:00Z', current_stage_entered_at: '2026-08-29T12:00:00Z', hired_at: null, offer_accepted_at: null, offer_extended_at: position % 5 === 4 ? '2026-09-10T12:00:00Z' : null })));
const events = requisitions.map((req, index) => ({ event_id: `scan-event-${index}`, req_id: req.req_id, candidate_id: `scan-application-${index}-0`, event_type: 'STAGE_CHANGE', event_at: index === 3 ? '2026-08-01T12:00:00Z' : '2026-09-11T12:00:00Z', from_stage: 'SCREEN', to_stage: 'HM_SCREEN' }));
for (const position of [1, 6]) events.push({ event_id: `scheduled-screen-${position}`, req_id: 'scan-req-2', candidate_id: `scan-application-2-${position}`, event_type: 'INTERVIEW_SCHEDULED', event_at: new Date(Date.now() + 3 * 86400000).toISOString(), from_stage: null, to_stage: 'SCREEN' });
requisitions.forEach((req, index) => { req.function = `Synthetic function ${index}`; });
const historyReqs = requisitions.map(req => ({ ...req, req_id: `${req.req_id}-history`, status: 'Closed', raw_status: 'closed', closed_at: '2026-08-01T12:00:00Z' }));
const historyCandidates = historyReqs.flatMap((req, index) => Array.from({ length: 80 }, (_, position) => {
  const accepted = position < [0, 1, 8, 72, 40, 40][index];
  return { ...source.candidates[0], candidate_id: `history-${index}-${position}`, req_id: req.req_id, name: null, current_stage: 'OFFER', disposition: accepted ? 'Hired' : 'Rejected', applied_at: '2026-06-01T12:00:00Z', stage_timestamps: null, offer_extended_at: '2026-06-10T12:00:00Z', offer_accepted_at: accepted ? '2026-06-12T12:00:00Z' : null, rejected_at: accepted ? null : '2026-06-12T12:00:00Z', hired_at: null };
}));
const historyEvents = historyCandidates.flatMap(person => ['SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL'].map((stage, index) => ({ event_id: `${person.candidate_id}-${stage}`, candidate_id: person.candidate_id, req_id: person.req_id, event_type: 'STAGE_CHANGE', from_stage: ['APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE'][index], to_stage: stage, event_at: `2026-06-0${index + 2}T12:00:00Z` })));
const fixture = { requisitions: [...requisitions, ...historyReqs], candidates: [...candidates, ...historyCandidates], events: [...events, ...historyEvents], users: source.users };

(async () => {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const results = [];
  for (const browser of (process.env.UI_REVIEW_BROWSERS || 'chromium,webkit').split(',')) for (const width of (process.env.UI_REVIEW_WIDTHS || '320,390,768,1280,1440').split(',').map(Number)) {
    const sharedTargets = new Map();
    const audit = await createAuditPage({ browser, width, height: 900, theme: width === 390 ? 'light' : 'dark', route: '/open-req-status?sort=title', fixture, preserveDates: true, setupContext: async context => {
      await context.route('**/rest/v1/rpc/read_open_req_targets', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([...sharedTargets.values()]) }));
      await context.route('**/rest/v1/rpc/save_open_req_target', route => {
        const input = route.request().postDataJSON();
        const previous = sharedTargets.get(input.p_req_id);
        if ((previous?.revision || 0) !== input.p_expected_revision) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ code: '40001', message: 'Conflict' }) });
        const value = { req_id: input.p_req_id, revision: input.p_expected_revision + 1, target_date: input.p_target_date, updated_at: new Date().toISOString(), updated_by: 'synthetic-admin' };
        sharedTargets.set(input.p_req_id, value);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
      });
    } });
    try {
      const { page } = audit;
      await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
      const table = page.getByRole('table', { name: 'Compare open requisitions' });
      await table.waitFor();
      await openPipelines(page);
      assert.equal(await table.getByRole('button', { name: 'Senior Sourcer', exact: true }).count(), 1);
      const firstRole = await table.getByRole('button', { name: 'Controls Engineer', exact: true }).boundingBox();
      if (width >= 1280) assert(firstRole.y < 510, `First role buried at ${firstRole.y}px`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false);
      assert.equal(await page.getByRole('button', { name: 'Pass-through', exact: true }).count(), 0);
      assert(await page.locator('[data-pipeline-health="success"]').count() > 0);
      assert(await page.locator('[data-pipeline-health="danger"]').count() > 0);
      assert(await page.locator('[data-pipeline-health="neutral"]').count() > 0);
      assert.equal(await page.getByRole('button', { name: /^Enough if rates hold/ }).count(), 0);
      assert.equal(await page.getByRole('group', { name: 'Compare pipeline metrics' }).getByRole('button', { name: 'Ever reached', exact: true }).count(), 0);
      const violations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(item => ({ id: item.id, targets: item.nodes.map(node => node.target) })));
      assert.deepEqual(violations, []);
      await capture(page, `portfolio-scan-${browser}-${width}`);
      const targetButton = table.getByRole('button', { name: 'Edit shared target for JR10102', exact: true });
      await targetButton.click();
      const targetEditor = page.getByRole('dialog');
      await targetEditor.getByLabel('Target start date').fill('2026-11-04');
      await targetEditor.getByRole('button', { name: 'Save for everyone', exact: true }).click();
      await targetEditor.waitFor({ state: 'hidden' });
      assert((await targetButton.innerText()).includes('Shared override'));
      await targetButton.click();
      assert.equal(await page.getByRole('dialog').getByLabel('Target start date').inputValue(), '2026-11-04');
      await page.waitForFunction(() => {
        const dialog = document.querySelector('[data-testid="glass-drawer"]');
        const bounds = dialog?.getBoundingClientRect();
        return dialog && getComputedStyle(dialog).opacity === '1' && bounds.left >= 0 && bounds.right <= innerWidth;
      });
      await capture(page, `target-editor-${browser}-${width}`);
      sharedTargets.set('scan-req-2', { ...sharedTargets.get('scan-req-2'), revision: 2, target_date: '2026-11-05' });
      await targetEditor.getByLabel('Target start date').fill('2026-11-06');
      await targetEditor.getByRole('button', { name: 'Save for everyone', exact: true }).click();
      await targetEditor.getByRole('alert').filter({ hasText: 'newer shared target' }).waitFor();
      assert.equal(sharedTargets.get('scan-req-2').target_date, '2026-11-05');
      await targetEditor.getByRole('button', { name: 'Cancel', exact: true }).click();
      await targetEditor.waitFor({ state: 'hidden' });
      await targetButton.click();
      assert.equal(await targetEditor.getByLabel('Target start date').inputValue(), '2026-11-05');
      await page.getByRole('dialog').getByRole('button', { name: 'Use automatic target', exact: true }).click();
      await targetEditor.waitFor({ state: 'hidden' });
      assert.equal(sharedTargets.get('scan-req-2').target_date, null);
      assert(await targetButton.evaluate(element => document.activeElement === element));
      assert.equal(await page.getByRole('button', { name: 'So what? (not available for this page)', exact: true }).count(), 0);
      if (await page.evaluate(() => matchMedia('(min-width:1280px)').matches)) {
        await table.getByRole('button', { name: 'To fill', exact: true }).click();
      } else {
        await page.getByRole('button', { name: 'Portfolio tools', exact: true }).click();
        await page.getByRole('menuitemradio', { name: 'Most openings', exact: true }).click();
      }
      assert((await table.locator('tbody tr').first().innerText()).includes('Director, Manufacturing Engineering'));
      await openPipelines(page);
      const platform = table.locator('tbody tr').filter({ has: page.getByRole('button', { name: 'Platform Engineer', exact: true }) });
      const screenCount = platform.getByRole('button', { name: /^Recruiter screen:/ });
      // The count button owns only the number; the upcoming-interview line, the
      // PTR and the next-stage yield are its siblings inside the stage cell.
      const screenCell = screenCount.locator('xpath=..');
      assert((await screenCell.innerText()).includes('2 upcoming'));
      assert(!(await screenCell.innerText()).includes('booked'));
      assert(await screenCell.locator('[data-next-stage-yield]').count() === 1);
      assert(await screenCell.locator('[data-ptr-health]').count() === 1);
      assert(!(await table.innerText()).includes('model estimate, not validated'));
      const drawer = page.getByRole('dialog');
      // A cell opens the shared evidence drawer over the rows it counted; the
      // stage panel is one button further in.
      const openStageDetails = async () => {
        await screenCount.click();
        await drawer.getByRole('button', { name: 'View full stage details', exact: true }).click();
        // The evidence drawer animates out while the stage drawer animates in.
        await page.waitForFunction(() => {
          const dialogs = document.querySelectorAll('[data-testid="glass-drawer"]');
          return dialogs.length === 1 && /Pipeline movement/.test(dialogs[0].textContent || '');
        });
      };
      // Escaping the drawer a cell opened puts keyboard focus back on that cell.
      // Open it from the keyboard: WebKit does not focus a button on click, so a
      // mouse-opened drawer has no trigger to restore.
      await screenCount.focus();
      await page.keyboard.press('Enter');
      await drawer.getByRole('button', { name: 'View full stage details', exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      assert(await screenCount.evaluate(element => document.activeElement === element));
      await openStageDetails();
      await drawer.getByRole('heading', { name: 'Pipeline movement & waiting', exact: true }).waitFor();
      await drawer.getByRole('heading', { name: /^Recruiter screen ·/ }).waitFor();
      assert((await drawer.innerText()).includes('Current-stage age:'));
      await drawer.getByText('What upcoming interviews means', { exact: true }).click();
      assert((await drawer.innerText()).includes('Completion and readiness to progress cannot be inferred'));
      assert(!(await drawer.innerText()).includes('The other 0'));
      await drawer.getByText('What upcoming interviews means', { exact: true }).click();
      await drawer.getByText('Expected next-stage candidates & SLA comparison', { exact: true }).click();
      assert((await drawer.innerText()).includes('expected to reach'));
      assert((await drawer.innerText()).includes('use source-matched history'));
      assert((await drawer.innerText()).includes('SLA target'));
      await drawer.getByText('Expected next-stage candidates & SLA comparison', { exact: true }).click();
      await page.waitForFunction(() => {
        const dialog = document.querySelector('[data-testid="glass-drawer"]');
        const bounds = dialog?.getBoundingClientRect();
        return dialog && getComputedStyle(dialog).opacity === '1' && bounds.left >= 0 && bounds.right <= innerWidth;
      });
      await capture(page, `pipeline-evidence-${browser}-${width}`);
      await drawer.getByRole('combobox', { name: 'Pipeline stage', exact: true }).click();
      await page.getByRole('option', { name: 'Offer', exact: true }).click();
      await drawer.getByRole('heading', { name: /^Offer ·/ }).waitFor();
      await drawer.getByRole('combobox', { name: 'Pipeline stage', exact: true }).click();
      await page.getByRole('option', { name: 'Recruiter screen', exact: true }).click();
      for (const metric of ['Stale', 'Added in 7 days', 'Ever reached']) {
        await drawer.getByRole('group', { name: 'Stage evidence metric' }).getByRole('button', { name: metric, exact: true }).click();
      }
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      await openStageDetails();
      await drawer.getByRole('group', { name: 'Stage evidence metric' }).getByRole('button', { name: 'Ever reached', exact: true }).click();
      await drawer.getByRole('heading', { name: /^Recruiter screen · .*ever reached$/ }).waitFor();
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      await page.getByRole('group', { name: 'Compare pipeline metrics' }).getByRole('button', { name: 'Current', exact: true }).click();
      await table.getByRole('button', { name: 'Opening evidence for JR10104', exact: true }).click();
      await drawer.getByRole('heading', { name: 'Opening reconciliation', exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      await page.getByRole('button', { name: 'Portfolio tools', exact: true }).focus();
      await page.keyboard.press('Enter');
      await page.getByRole('menuitem', { name: 'How to read this view', exact: true }).click();
      await drawer.getByRole('heading', { name: 'Compare the same stages across every role', exact: true }).waitFor();
      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });
      assert(await page.getByRole('button', { name: 'Portfolio tools', exact: true }).evaluate(element => document.activeElement === element));
      await page.getByRole('textbox', { name: 'Search open requisitions' }).fill('Senior');
      assert.equal(await table.locator('tbody tr').count(), 2);
      await capture(page, `portfolio-two-roles-${browser}-${width}`);
      assert.deepEqual(audit.errors, []);
      results.push({ browser, width, firstRoleY: firstRole.y, violations, errors: audit.errors });
    } finally {
      await audit.browser.close();
    }
  }
  fs.writeFileSync(path.join(OUTPUT_DIR, 'portfolio-scan-results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
