const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

function planningFixture() {
  const source = require('../fixtures/large-fixture.json');
  const requisitions = Array.from({ length: 30 }, (_, index) => ({ ...source.requisitions[0], req_id: `PLAN-${index}`, req_title: 'Platform Engineer', function: 'Product', level: 'IC4', job_family: 'Software', location_type: 'Hybrid', status: 'Closed', opened_at: '2026-04-01T12:00:00Z', closed_at: '2026-07-01T12:00:00Z' }));
  const candidates = requisitions.flatMap((requisition, index) => Array.from({ length: 5 }, (_, applicant) => ({ ...source.candidates[0], candidate_id: `PLAN-C-${index}-${applicant}`, req_id: requisition.req_id, name: null,
    source: index % 2 ? 'Sourced' : 'Referral', applied_at: '2026-04-02T12:00:00Z', first_contacted_at: null,
    current_stage: applicant === 0 ? 'HIRED' : 'REJECTED', disposition: applicant === 0 ? 'Hired' : 'Rejected',
    current_stage_entered_at: applicant === 0 ? '2026-07-01T12:00:00Z' : '2026-04-07T12:00:00Z',
    hired_at: applicant === 0 ? '2026-07-01T12:00:00Z' : null, offer_extended_at: applicant === 0 ? '2026-04-11T12:00:00Z' : null,
    offer_accepted_at: applicant === 0 ? '2026-07-01T12:00:00Z' : null, rejected_at: applicant === 0 ? null : '2026-04-07T12:00:00Z',
  })));
  const events = candidates.flatMap(candidate => (candidate.hired_at
    ? [['SCREEN', '2026-04-05'], ['HM_SCREEN', '2026-04-07'], ['ONSITE', '2026-04-09'], ['OFFER', '2026-04-11'], ['HIRED', '2026-07-01']]
    : [['SCREEN', '2026-04-05'], ['REJECTED', '2026-04-07']]).map(([stage, date], index) => ({ ...source.events[0], event_id: `${candidate.candidate_id}-${index}`, candidate_id: candidate.candidate_id, req_id: candidate.req_id, event_type: 'STAGE_CHANGE', from_stage: null, to_stage: stage, event_at: `${date}T12:00:00Z` })));
  return { requisitions, candidates, events, users: source.users };
}

(async () => {
  const reports = [];
  for (const browserType of (process.env.UI_REVIEW_BROWSERS || 'chromium,webkit').split(',')) {
    for (const theme of (process.env.UI_REVIEW_THEMES || 'dark,light').split(',')) {
      for (const width of (process.env.UI_REVIEW_WIDTHS || '390,768,1440').split(',').map(Number)) {
        const audit = await createAuditPage({ browser: browserType, theme, width, route: '/plan/hiring-blueprint', fixture: planningFixture(), preserveDates: true, now: '2026-09-12T05:00:00Z' });
        const report = { browserType, theme, width, failures: [] };
        try {
          const page = audit.page;
          await page.getByRole('heading', { name: 'Hiring Blueprint', exact: true, level: 1 }).waitFor();
          assert.equal(await page.getByRole('button', { name: 'New Role Planner', exact: true }).count(), 0);
          await page.getByRole('heading', { name: 'Turn hiring history into a plan.' }).waitFor();
          await capture(page, `blueprint-profile-${browserType}-${theme}-${width}`);
          for (const [label, value] of [['Function', 'Product'], ['Level', 'IC4'], ['Location Type', 'Hybrid'], ['Job Family', 'Software']]) {
            await page.getByRole('combobox', { name: new RegExp(`^${label}`) }).click();
            await page.getByRole('option', { name: value, exact: true }).click();
          }
          await page.getByRole('button', { name: /Next: Select Hiring Manager/ }).click();
          await page.getByRole('heading', { name: 'Add the hiring-manager context', exact: true }).waitFor();
          const started = Date.now();
          await page.getByRole('button', { name: 'Generate Forecast', exact: true }).click();
          const blueprint = page.getByRole('region', { name: 'Your hiring blueprint', exact: true });
          await blueprint.waitFor();
          report.generationMs = Date.now() - started;
          assert.equal(await page.getByText('No candidates in the pipeline; nothing to forecast', { exact: true }).count(), 0);
          assert.equal(await page.getByRole('button', { name: 'Verify Model', exact: true }).count(), 0);
          assert.equal((await page.locator('[aria-current="step"]').innerText()).trim(), '3\nHiring blueprint');
          assert(await blueprint.getByText('Historical hires', { exact: true }).isVisible());
          assert.equal(await page.getByRole('region', { name: 'Hiring milestones' }).getByRole('listitem').count(), 6);
          assert((await page.getByRole('region', { name: 'Model and assumptions' }).innerText()).includes('not a Monte Carlo simulation'));
          const geometry = await capture(page, `blueprint-results-${browserType}-${theme}-${width}`);
          assert(geometry.scrollWidth <= geometry.width);
          await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
          report.violations = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(violation => ({ id: violation.id, nodes: violation.nodes.map(node => ({ target: node.target, summary: node.failureSummary })) })));
          assert.equal(report.violations.length, 0);
          await page.getByRole('button', { name: 'Adjust role', exact: true }).click();
          assert((await page.getByRole('combobox', { name: /^Function/ }).innerText()).includes('Product'));
          await page.getByRole('button', { name: /Next: Select Hiring Manager/ }).click();
          await page.getByRole('button', { name: 'Generate Forecast', exact: true }).click();
          await blueprint.waitFor();
          await page.getByRole('button', { name: 'Start Over', exact: true }).click();
          assert((await page.getByRole('combobox', { name: /^Function/ }).innerText()).includes('Select function'));
          await page.getByRole('button', { name: 'Forecasting', exact: true }).click();
          await page.waitForURL('**/plan/forecast');
          await page.getByRole('button', { name: 'Hiring Blueprint', exact: true }).click();
          await page.waitForURL('**/plan/hiring-blueprint');
          await page.getByRole('heading', { name: 'Hiring Blueprint', exact: true, level: 1 }).waitFor();
          assert.equal(audit.errors.length, 0);
        } catch (error) {
          report.failures.push(error.message);
          await capture(audit.page, `blueprint-${browserType}-${theme}-${width}-failure`);
        } finally { await audit.browser.close(); }
        reports.push(report);
        fs.mkdirSync(OUTPUT_DIR, { recursive: true });
        fs.writeFileSync(path.join(OUTPUT_DIR, 'hiring-blueprint-workflows.json'), JSON.stringify(reports, null, 2));
        console.log(JSON.stringify(report));
      }
    }
  }
  assert.equal(reports.some(report => report.failures.length), false);
})().catch(error => { console.error(error); process.exitCode = 1; });
