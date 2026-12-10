const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

const source = require('../fixtures/large-fixture.json');
const fixture = {
  requisitions: [{ ...source.requisitions[0], req_number: 'JR900002',
    req_title: 'Staff Hardware Technical Program Manager, Platform',
    status: 'Open', opened_at: '2026-08-01T12:00:00Z', closed_at: null,
    comp_band_min: 100000, comp_band_mid: 125000, comp_band_max: 150000 }],
  candidates: ['accepted', 'declined', 'pending'].map((outcome, index) => ({
    ...source.candidates[0], candidate_id: `gh-app-10000000800${index}`, ats_candidate_id: `10000000${index}`, name: null,
    applied_at: '2026-08-02T12:00:00Z', first_contacted_at: null, current_stage: 'OFFER',
    current_stage_entered_at: '2026-09-01T12:00:00Z', disposition: 'Active', hired_at: null,
    offer_extended_at: '2026-09-01T12:00:00Z', offer_base_salary: 170000,
    offer_accepted_at: outcome === 'accepted' ? '2026-09-02T12:00:00Z' : null,
    offer_declined_at: outcome === 'declined' ? '2026-09-03T12:00:00Z' : null,
    withdrawn_at: null, rejected_at: null, rejection_reason: outcome === 'declined' ? 'Compensation' : null,
  })),
  events: [], users: source.users,
};

(async () => {
  const reports = [];
  for (const browserType of (process.env.UI_REVIEW_BROWSERS || 'chromium,webkit').split(',')) {
    for (const theme of (process.env.UI_REVIEW_THEMES || 'dark,light').split(',')) {
      for (const width of (process.env.UI_REVIEW_WIDTHS || '390,768,1440').split(',').map(Number)) {
        const audit = await createAuditPage({ browser: browserType, theme, width, route: '/diagnose/offers', fixture, preserveDates: true, now: '2026-09-12T05:00:00Z' });
        const report = { browserType, theme, width, failures: [] };
        try {
          const page = audit.page;
          const trigger = page.getByRole('button', { name: 'Offers: 3', exact: true });
          await trigger.click();
          const dialog = page.getByRole('dialog', { name: 'Offers', exact: true });
          await dialog.waitFor();
          await page.waitForTimeout(350);
          for (const [index, outcome] of ['Accepted', 'Declined', 'Pending'].entries()) {
            assert(await dialog.getByText(outcome, { exact: true }).isVisible());
            assert(await dialog.getByRole('link', { name: `Open Application 10000000800${index} in Greenhouse` }).isVisible());
          }
          assert(await dialog.getByText('Reason: Compensation', { exact: true }).isVisible());
          if (width >= 768) assert.equal(await dialog.getByRole('columnheader').count(), 4);
          const geometry = await capture(page, `offer-outcomes-${browserType}-${theme}-${width}`);
          assert(geometry.scrollWidth <= geometry.width);
          await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
          report.violations = await page.evaluate(async () => (await window.axe.run(document, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
          })).violations.map(violation => ({ id: violation.id, nodes: violation.nodes.map(node => ({ target: node.target, summary: node.failureSummary })) })));
          assert.equal(report.violations.length, 0);
          await page.keyboard.press('Escape');
          await dialog.waitFor({ state: 'detached' });
          await page.getByRole('button', { name: /^Within band:/ }).click();
          const bandDialog = page.getByRole('dialog', { name: 'Within band', exact: true });
          await bandDialog.waitFor();
          await page.waitForTimeout(350);
          const above = bandDialog.locator('section').filter({ has: page.getByText('Above band (3)', { exact: true }) });
          for (const outcome of ['Accepted', 'Declined', 'Pending']) assert(await above.getByText(outcome, { exact: true }).isVisible());
          await capture(page, `offer-band-${browserType}-${theme}-${width}`);
          await page.keyboard.press('Escape');
          await bandDialog.waitFor({ state: 'detached' });
          if (width >= 1024) {
            await page.getByRole('img', { name: 'Offers by position in the comp band, with accept rate' }).locator('.recharts-bar-rectangle').first().click();
            const aboveDialog = page.getByRole('dialog', { name: 'Above band', exact: true });
            await aboveDialog.waitFor();
            await page.waitForTimeout(350);
            for (const outcome of ['Accepted', 'Declined', 'Pending']) assert(await aboveDialog.getByText(outcome, { exact: true }).isVisible());
            await capture(page, `offer-above-band-${browserType}-${theme}-${width}`);
            await page.keyboard.press('Escape');
            await aboveDialog.waitFor({ state: 'detached' });
          }
          assert.equal(audit.errors.length, 0);
        } catch (error) {
          report.failures.push(error.message);
          await capture(audit.page, `offer-outcomes-${browserType}-${theme}-${width}-failure`);
        } finally { await audit.browser.close(); }
        reports.push(report);
        fs.mkdirSync(OUTPUT_DIR, { recursive: true });
        fs.writeFileSync(path.join(OUTPUT_DIR, 'offer-outcomes-workflows.json'), JSON.stringify(reports, null, 2));
        console.log(JSON.stringify(report));
      }
    }
  }
  assert.equal(reports.some(report => report.failures.length), false);
})().catch(error => { console.error(error); process.exitCode = 1; });
