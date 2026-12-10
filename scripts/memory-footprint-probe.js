// Memory probe: load the production review build with a large dataset
// in Chromium and WebKit, then sample the renderer / WebContent process RSS
// while the app settles and while moving between the heaviest screens.
const fs = require('node:fs');
const { execSync } = require('node:child_process');
const { createAuditPage } = require('./ui-review-browser');
const FIXTURE = process.env.MEMORY_FIXTURE;
const browserName = process.env.MEMORY_BROWSER || 'chromium';
const ROUTES = (process.env.MEMORY_ROUTES || '/diagnose/overview,/diagnose/interviewers,/diagnose/sourcers,/open-req-status,/plan/forecasting,/diagnose/overview').split(',');

function processes() {
  const rows = execSync('ps -ax -o pid,rss,command').toString().split('\n').slice(1);
  const pattern = browserName === 'webkit' ? /WebContent|WebKitWebContent|MiniBrowser/ : /--type=renderer/;
  return rows.filter(row => pattern.test(row) && /playwright|ms-playwright/i.test(row)).map(row => { const [pid, rss] = row.trim().split(/\s+/); return { pid: Number(pid), rssMb: Math.round(Number(rss) / 1024), cmd: row.trim().split(/\s+/).slice(2).join(' ').slice(0, 90) }; }).filter(p => !preexisting.has(p.pid));
}
const preexisting = new Set();
for (const row of execSync('ps -ax -o pid').toString().split('\n').slice(1)) { const pid = Number(row.trim()); if (pid) preexisting.add(pid); }
const mb = n => Math.round(n / 1048576);
async function sample(page, label, seconds, trace = false) {
  let peak = 0; let last = null; const series = [];
  for (let i = 0; i < seconds * 4; i++) {
    const procs = processes();
    const total = procs.reduce((sum, p) => sum + p.rssMb, 0);
    peak = Math.max(peak, total); last = { total, procs: procs.length };
    if (trace) series.push(`${(i / 4).toFixed(2)}s:${total}MB/w${page.workers().length}`);
    await page.waitForTimeout(250);
  }
  if (trace) console.log(JSON.stringify({ step: label, series }));
  let heap = null;
  try { heap = await page.evaluate(() => (performance.memory ? { used: performance.memory.usedJSHeapSize, total: performance.memory.totalJSHeapSize } : null)); } catch {}
  const workers = page.workers().length;
  console.log(JSON.stringify({ browser: browserName, step: label, rssPeakMb: peak, rssEndMb: last.total, processCount: last.procs, mainHeapUsedMb: heap ? mb(heap.used) : null, mainHeapTotalMb: heap ? mb(heap.total) : null, workers }));
}
(async () => {
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  console.log(JSON.stringify({ fixture: { requisitions: fixture.requisitions.length, candidates: fixture.candidates.length, events: fixture.events.length, users: fixture.users.length, fileMb: mb(fs.statSync(FIXTURE).size) } }));
  const t0 = Date.now();
  const audit = await createAuditPage({ browser: browserName, width: 1440, theme: 'dark', fixture, route: ROUTES[0], reducedMotion: 'reduce' });
  try {
    const page = audit.page;
    console.log(JSON.stringify({ workersNow: page.workers().map(w => w.url().split('/').pop()) }));
    page.on('console', message => { const text = message.text(); if (/rows unchanged|rows-required|rows required|Reusing retained|sending \d+ reqs/.test(text)) console.log(JSON.stringify({ console: text.slice(0, 120) })); });
    page.on('worker', worker => console.log(JSON.stringify({ workerStarted: worker.url().split('/').pop(), atMs: Date.now() - t0 })));
    console.log(JSON.stringify({ injectedAfterMs: Date.now() - t0, matchedProcesses: processes().map(p => p.cmd) }));
    await sample(page, 'after import (settling 20s)', 20, true);
    // A master-filter change resends the whole dataset to the metrics worker.
    await page.evaluate(() => { window.__PERF_DISPATCH__({ type: 'SET_FILTERS', payload: { dateRange: { startDate: new Date(Date.now() - 200 * 86400000), endDate: new Date() } } }); });
    await sample(page, 'after a date-range filter change', 12, true);
    for (const route of ROUTES.slice(1)) {
      await page.evaluate(route => { window.history.pushState({}, '', route); window.dispatchEvent(new PopStateEvent('popstate')); }, route);
      await page.waitForTimeout(1500);
      await sample(page, route, 8);
    }
    // Open and close a detail drawer a few times on Open Req Status to look for retained drawers.
    await page.evaluate(() => { window.history.pushState({}, '', '/open-req-status'); window.dispatchEvent(new PopStateEvent('popstate')); });
    await page.waitForTimeout(2000);
    const table = page.getByRole('table', { name: 'Compare open requisitions' });
    const rows = table.getByRole('button', { name: /.+/ });
    for (let i = 0; i < 6; i++) {
      const buttons = await table.locator('td button').all();
      if (!buttons.length) break;
      await buttons[(i * 3) % buttons.length].click();
      await page.waitForTimeout(800);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
    }
    await sample(page, 'after 6 drawer open/close', 6);
    console.log(JSON.stringify({ pageErrors: audit.errors }));
  } finally { await audit.browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
