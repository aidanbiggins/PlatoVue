const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const XLSX = require('xlsx');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

const source = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/large-fixture.json'), 'utf8'));
const base = { ...source.requisitions[0], status: 'Open', raw_status: 'open', closed_at: null };
const fixture = {
  requisitions: [
    { ...base, req_id: 'gh-job-901', req_title: 'Synthetic resolved demand', openings_count: 3, raw_data: { openings_observed: true, openings: [{ id: 1, status: 'open' }, { id: 2, status: 'open' }, { id: 3, status: 'closed', application_id: 987 }] } },
    { ...base, req_id: 'gh-job-902', req_title: 'Synthetic unknown demand', openings_count: 4, raw_data: { openings_observed: false, openings: null } },
  ],
  candidates: [], events: [], users: source.users,
};

(async () => {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const results = [];
  for (const browser of ['chromium', 'webkit']) for (const width of [390, 1440]) {
    const audit = await createAuditPage({ browser, width, theme: width === 390 ? 'light' : 'dark', route: '/command-center', fixture, preserveDates: true });
    try {
      const { page } = audit;
      await page.getByRole('button', { name: 'Generate Brief', exact: true }).click();
      await page.getByRole('button', { name: 'Hiring update', exact: true }).click();
      const downloading = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download report pack (.xlsx)', exact: true }).click();
      const download = await downloading;
      assert.match(download.suggestedFilename(), /^platovue-weekly-report-pack-\d{4}-\d{2}-\d{2}\.xlsx$/);
      const workbook = XLSX.readFile(await download.path(), { cellStyles: true });
      assert.deepEqual(workbook.SheetNames, ['All Offers', 'Number of Hires', 'Open Reqs', 'Open Req Status', 'Notes']);
      const rows = XLSX.utils.sheet_to_json(workbook.Sheets['Open Req Status'], { defval: null });
      assert.equal(rows.length, 2);
      assert.equal(rows.find(row => row['Requisition key'] === 'gh-job-901')['Remaining openings to fill'], 2);
      assert.equal(rows.find(row => row['Requisition key'] === 'gh-job-902')['Remaining openings to fill'], null);
      assert(rows.every(row => row['Counting rule'] === 'open-req-inventory-v2'));
      assert(rows.every(row => /T.*Z$/.test(row['Assessed at'])));
      assert(workbook.Sheets['Open Req Status']['!cols'][2].wch >= 47);
      assert(rows.every(row => row['Active unaccepted applications'] === 0));
      assert(!Object.keys(rows[0]).some(key => /candidate name|application id/i.test(key)));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), false);
      assert.deepEqual(audit.errors, []);
      await capture(page, `open-req-report-${browser}-${width}`);
      results.push({ browser, width, rows: rows.length, sheets: workbook.SheetNames, errors: audit.errors });
    } finally {
      await audit.browser.close();
    }
  }
  fs.writeFileSync(path.join(OUTPUT_DIR, 'open-req-report-results.json'), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
