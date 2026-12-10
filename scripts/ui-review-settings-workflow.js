const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

const profile = [null, 730, 548, 400, 180].map((days, index) => ({
  window_days: days, events: 500000 - index * 80000, candidates: 200000 - index * 30000,
  oldest_event: '2021-01-01', oldest_application: '2021-01-01', computed_at: null,
}));
const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

(async () => {
  const reports = [];
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  for (const browserType of ['chromium', 'webkit']) {
    for (const width of [390, 1440]) {
      const audit = await createAuditPage({ browser: browserType, width, height: 1000, route: '/settings/org' });
      const report = { browserType, width, failures: [] };
      try {
        const page = audit.page;
        let profileReads = 0;
        let saveAttempts = 0;
        await audit.context.route('**/rest/v1/rpc/data_window_profile', route => {
          if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          profileReads += 1;
          return route.fulfill({ status: 200, headers, json: profile });
        });
        await audit.context.route('**/rest/v1/organization_settings*', route => {
          if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
          assert.equal(route.request().method(), 'POST', 'Unexpected settings request in the save exercise');
          saveAttempts += 1;
          const payload = route.request().postDataJSON();
          return route.fulfill({ status: 200, headers, json: saveAttempts === 1 ? [] : [{ organization_id: payload.organization_id }] });
        });
        const fold = page.getByRole('button', { name: /Device data window/ });
        assert.equal(await fold.getAttribute('aria-expanded'), 'false');
        assert.equal(profileReads, 0);
        await fold.click();
        const choice = page.getByRole('radio', { name: '13 months', exact: true });
        await choice.waitFor();
        assert.equal(profileReads, 1);
        await choice.check();
        const save = page.getByRole('button', { name: 'Apply data window', exact: true });
        await save.click();
        await page.getByTestId('data-window-settings').getByRole('alert').waitFor();
        assert.equal(await choice.isChecked(), true);
        assert.equal(saveAttempts, 1);
        assert.equal(await page.getByText('Saved.', { exact: true }).count(), 0);
        await save.click();
        await page.getByText('This is the current setting.', { exact: true }).waitFor();
        assert.equal(saveAttempts, 2);
        assert.equal(await save.isDisabled(), true);
        assert.equal(await page.getByTestId('data-window-settings').getByRole('alert').count(), 0);
        report.savedStatus = await page.getByText('Saved.', { exact: true }).count();
        assert.equal(report.savedStatus, 1, 'Save confirmation disappeared when the accepted setting refreshed');
        await capture(page, `settings-${browserType}-${width}-saved`);
        await page.getByRole('button', { name: 'Browse settings', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: 'Browse settings', exact: true });
        await dialog.waitFor();
        const search = dialog.getByRole('textbox');
        await search.fill('response');
        await dialog.getByRole('button', { name: /Response targets/ }).click();
        await dialog.waitFor({ state: 'detached' });
        await page.getByRole('heading', { level: 1, name: 'Response targets', exact: true }).waitFor();
        assert.equal(await page.evaluate(() => document.body.style.overflow), '');
        assert.equal(audit.errors.length, 0);
        report.profileReads = profileReads;
        report.saveAttempts = saveAttempts;
      } catch (error) { report.failures.push(error.message); await capture(audit.page, `settings-${browserType}-${width}-failure`); }
      finally { await audit.browser.close(); }
      reports.push(report);
      console.log(JSON.stringify(report));
      fs.writeFileSync(path.join(OUTPUT_DIR, 'settings-workflows.json'), JSON.stringify(reports, null, 2));
    }
  }
  assert.equal(reports.some(report => report.failures.length), false);
})().catch(error => { console.error(error); process.exitCode = 1; });
