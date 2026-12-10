const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

(async () => {
  assert(process.env.UI_REVIEW_FIXTURE, 'Provide a local synthetic fixture');
  const fixture = JSON.parse(fs.readFileSync(process.env.UI_REVIEW_FIXTURE, 'utf8'));
  const paginated = process.env.UI_REVIEW_EXPECT_PAGING !== 'false';
  const audit = await createAuditPage({ fixture, width: 1440, route: '/diagnose/hiring-managers', now: '2026-09-12T03:00:00.000Z' });
  const reports = [];
  try {
    const page = audit.page;
    page.setDefaultTimeout(30000);
    await page.getByRole('heading', { level: 1, name: 'Hiring Managers', exact: true }).waitFor();
    await page.waitForTimeout(1000);
    const session = await audit.context.newCDPSession(page);
    await session.send('Performance.enable');
    for (const [tab, ready] of [['Req Scorecard', 'Role health'], ['Pending Actions', 'Search pending actions']]) {
      const started = Date.now();
      const tabButton = page.getByRole('tab', { name: new RegExp(tab) });
      await tabButton.click();
      await page.getByRole(tab === 'Req Scorecard' ? 'button' : 'searchbox', { name: ready, exact: true }).waitFor();
      await page.waitForTimeout(400);
      const settledMs = Date.now() - started;
      const rows = await page.locator('main table tbody tr').count();
      const total = Number((await tabButton.innerText()).match(/[\d,]+$/)[0].replaceAll(',', ''));
      if (paginated) assert.equal(rows, Math.min(total, 25));
      await session.send('HeapProfiler.collectGarbage');
      const metrics = (await session.send('Performance.getMetrics')).metrics.filter(metric => ['JSHeapUsedSize', 'Nodes', 'JSEventListeners'].includes(metric.name));
      reports.push({ tab, settledMs, rows, total, unexpectedExtraRows: paginated ? 0 : Math.max(0, rows - total), metrics, errors: [...audit.errors] });
      console.log(JSON.stringify(reports.at(-1)));
      if (paginated) {
        await page.getByText(`1–25 of ${total.toLocaleString()}`, { exact: true }).waitFor();
        await page.getByRole('button', { name: 'Next page', exact: true }).click();
        await page.getByText(`26–50 of ${total.toLocaleString()}`, { exact: true }).waitFor();
        assert.equal(await page.locator('main table tbody tr').count(), 25);
      }
      await capture(page, tab.replaceAll(' ', '-'));
    }
    assert.equal(audit.errors.length, 0);
    fs.writeFileSync(path.join(OUTPUT_DIR, 'load-results.json'), JSON.stringify(reports, null, 2));
  } finally { await audit.browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
