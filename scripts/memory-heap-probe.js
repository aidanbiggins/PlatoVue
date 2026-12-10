// Per-target JS heap in Chromium via raw CDP: main page vs each worker.
const fs = require('node:fs');
const { chromium } = require('playwright');
const ORIGIN = process.env.UI_REVIEW_ORIGIN;
const FIXTURE = process.env.MEMORY_FIXTURE;
const PORT = 9333;
const mb = n => Math.round(n / 1048576);
async function cdp(wsUrl, method, params = {}) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  const result = await new Promise((resolve, reject) => {
    ws.onmessage = m => { const msg = JSON.parse(m.data); if (msg.id === 1) msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result); };
    ws.send(JSON.stringify({ id: 1, method, params }));
  });
  ws.close();
  return result;
}
async function heaps(label) {
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  const rows = [];
  for (const t of targets) {
    if (!['page', 'worker', 'shared_worker'].includes(t.type)) continue;
    if (t.type === 'page' && !t.url.startsWith(ORIGIN)) continue;
    try {
      // Force a GC first so retained size, not garbage, is reported.
      await cdp(t.webSocketDebuggerUrl, 'HeapProfiler.collectGarbage');
      const h = await cdp(t.webSocketDebuggerUrl, 'Runtime.getHeapUsage');
      rows.push({ type: t.type, name: t.url.split('/').pop().slice(0, 28), usedMb: mb(h.usedSize), totalMb: mb(h.totalSize) });
    } catch (e) { rows.push({ type: t.type, name: t.url.split('/').pop().slice(0, 28), error: e.message }); }
  }
  console.log(JSON.stringify({ step: label, heaps: rows, sumUsedMb: rows.reduce((s, r) => s + (r.usedMb || 0), 0) }));
}
(async () => {
  const fixture = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const browser = await chromium.launch({ headless: true, args: [`--remote-debugging-port=${PORT}`] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, colorScheme: 'dark', reducedMotion: 'reduce' });
  await context.route('**/*', route => { const url = new URL(route.request().url()); if (url.pathname.startsWith('/_vercel/')) return route.abort(); return url.origin === ORIGIN || url.protocol === 'data:' || url.protocol === 'blob:' ? route.continue() : route.abort(); });
  await context.addInitScript(() => { localStorage.setItem('platovue_theme', 'dark'); localStorage.setItem('skip-db-persist', 'true'); localStorage.setItem('dev-auth-bypass', JSON.stringify({ access_token: 'dev-bypass-token', token_type: 'bearer', expires_in: 86400, user: { id: 'dev-admin-001', email: 'dev@localhost', role: 'admin' } })); });
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/diagnose/overview`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.__PERF_DISPATCH__ === 'function');
  await page.waitForTimeout(1200);
  await heaps('before import');
  await page.evaluate(() => { window.__IN__ = {}; });
  for (const [entity, rows] of Object.entries(fixture)) {
    await page.evaluate(entity => { window.__IN__[entity] = []; }, entity);
    for (let offset = 0; offset < rows.length; offset += 10000) await page.evaluate(({ entity, rows }) => { window.__IN__[entity].push(...rows); }, { entity, rows: rows.slice(offset, offset + 10000) });
  }
  await page.evaluate(() => {
    const data = window.__IN__; delete window.__IN__;
    const fields = ['opened_at', 'closed_at', 'target_start_date', 'applied_at', 'first_contacted_at', 'current_stage_entered_at', 'hired_at', 'offer_extended_at', 'offer_accepted_at', 'rejected_at', 'withdrawn_at', 'offer_declined_at', 'event_at'];
    for (const rows of Object.values(data)) for (const row of rows) for (const f of fields) if (row[f]) { const v = Date.parse(row[f]); if (Number.isFinite(v)) row[f] = new Date(v); }
    window.__PERF_DISPATCH__({ type: 'SET_ERROR', payload: null });
    window.__PERF_DISPATCH__({ type: 'IMPORT_DATA', payload: { ...data, isDemo: true } });
  });
  await page.waitForTimeout(3000);
  await heaps('3s after import (worker computing)');
  await page.waitForTimeout(17000);
  await heaps('20s after import (settled)');
  await page.evaluate(() => { window.__PERF_DISPATCH__({ type: 'SET_FILTERS', payload: { dateRange: { startDate: new Date(Date.now() - 200 * 86400000), endDate: new Date() } } }); });
  await page.waitForTimeout(15000);
  await heaps('15s after filter change');
  await browser.close();
})().catch(e => { console.error(e); process.exitCode = 1; });
