// Shared pieces of the comparison harness: paths, TypeScript entry bundling,
// datasets, static servers, opening the app with data, and cleanup.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const HARNESS = path.join(ROOT, '.harness');

// Every page the snapshot walks. Detail pages are added from the data (see detailRoutes).
export const ROUTES = [
  '/', '/command-center', '/open-req-status', '/leader', '/pipeline-review', '/ask', '/help',
  '/diagnose/overview', '/diagnose/recruiter', '/diagnose/activity', '/diagnose/hiring-managers', '/diagnose/hiring-managers?view=friction',
  '/diagnose/bottlenecks', '/diagnose/quality', '/diagnose/offers', '/diagnose/sources', '/diagnose/velocity', '/diagnose/interviewers',
  '/diagnose/interview-calendar', '/diagnose/sourcers', '/diagnose/character-sheets', '/diagnose/data-health',
  '/plan/hiring-blueprint', '/plan/capacity', '/plan/forecast', '/plan/scenarios', '/plan/on-track',
  '/settings/org', '/settings/sla', '/settings/pipeline-targets', '/settings/ai', '/settings/privacy', '/settings/stage-mapping',
  '/settings/status-mapping', '/settings/column-mapping', '/settings/data-masking', '/settings/pilot-analytics',
  '/settings/integrations/greenhouse', '/settings/integrations/juicebox', '/settings/integrations/interview-recordings', '/settings/connected-apps', '/settings/counting-rules',
  '/settings/interview-steps', '/settings/org-structure', '/benchmarks', '/organizations',
];

// Ids the app never links (src/productivity-dashboard/services/enrichment/selectors.ts
// PLACEHOLDER_RECRUITER_IDS, checked after the CSV import namespace is stripped).
const PLACEHOLDER_PERSON_IDS = new Set(['rec-unknown', 'rec-unassigned', 'rec-', 'gh-recruiter-unknown', 'r-unknown', 'hm-unknown', 'gh-hm-unknown']);
const IMPORT_NAMESPACE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:/i;
const linkablePerson = id => !!id && !PLACEHOLDER_PERSON_IDS.has(String(id).replace(IMPORT_NAMESPACE, ''));
// An id a candidate page's address may carry (services/importNamespaceId.ts usableIdCell, as
// routes/entityPaths candidatePath applies it): no space, not an email, nothing to trim.
const addressableCandidate = id => !!id && id.trim() === id && !/\s/.test(id) && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(id);

export function detailRoutes(data) {
  const reqs = [...data.requisitions].sort((a, b) => String(a.req_id).localeCompare(String(b.req_id)));
  const openReqs = reqs.filter(r => !r.closed_at);
  const openReq = openReqs[0];
  const recruiter = reqs.map(r => r.recruiter_id).filter(Boolean).sort()[0];
  // The hiring manager page: the first open req (by id) whose hiring manager is a real person.
  const hiringManager = openReqs.map(r => r.hiring_manager_id).find(linkablePerson);
  // The candidate page: the first current application (by id) on the first open req.
  const candidate = openReq
    ? data.candidates
      .filter(c => c.req_id === openReq.req_id && String(c.disposition ?? '').toLowerCase() === 'active' && addressableCandidate(String(c.candidate_id)))
      .map(c => String(c.candidate_id)).sort()[0]
    : undefined;
  // The department view: the first department (alphabetically) any open req has.
  const department = [...new Set(openReqs.map(r => String(r.business_unit ?? '').trim()).filter(Boolean))].sort()[0];
  return [
    ...(openReq ? [`/open-req-status/${openReq.req_id}`] : []),
    ...(recruiter ? [`/diagnose/recruiter/${recruiter}`] : []),
    ...(hiringManager ? [`/diagnose/hiring-managers/${encodeURIComponent(hiringManager)}`] : []),
    ...(candidate ? [`/candidates/${encodeURIComponent(candidate)}`] : []),
    ...(department ? [`/leader?dept=${encodeURIComponent(department)}`] : []),
  ];
}

export const slugOf = route => route.replace(/^\//, '').replace(/[/?=&#]+/g, '_') || 'home';

// The same dev-bypass session the perf runner uses: the build must carry REACT_APP_DEV_BYPASS_AUTH.
const session = () => ({
  access_token: 'dev-bypass-token', token_type: 'bearer', expires_in: 86400,
  expires_at: Math.floor(Date.now() / 1000) + 86400,
  user: { id: 'dev-admin-001', email: 'dev@localhost', role: 'admin', user_metadata: { name: 'Dev Admin' } },
});

/** Bundle a TypeScript entry (it may import from src/) into .harness/cache and import it. */
export async function importTs(entry) {
  const esbuild = require('esbuild');
  const outfile = path.join(HARNESS, 'cache', `${path.basename(entry, '.ts')}.mjs`);
  esbuild.buildSync({
    entryPoints: [entry], outfile, bundle: true, format: 'esm', platform: 'node', target: 'node20',
    mainFields: ['module', 'main'], logLevel: 'warning', legalComments: 'none',
    banner: { js: "import { createRequire } from 'module'; const require = createRequire(import.meta.url);" },
  });
  return import(`${pathToFileURL(outfile).href}?t=${Date.now()}`);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const DAY = 86400000;

/**
 * The rows both builds are fed. With HARNESS_DUMP set (a JSON dump of a real workspace) it is that
 * dump, prepared the way the app prepares it. Otherwise it is the synthetic perf fixture,
 * moved forward in whole days so its last event is yesterday: its dates are fixed in 2025,
 * and windowed pages would otherwise be empty.
 */
export async function loadDataset() {
  if (process.env.HARNESS_DUMP) {
    const { prepareFromDump } = await importTs(path.join(ROOT, 'tools/harness/prepare.ts'));
    return { kind: 'dump', ...prepareFromDump(process.env.HARNESS_DUMP) };
  }
  const file = path.join(ROOT, 'fixtures/large-fixture.json');
  if (!existsSync(file)) throw new Error('fixtures/large-fixture.json is missing: run npm run perf:fixture');
  const raw = JSON.parse(readFileSync(file, 'utf8'));
  const last = Math.max(...raw.events.map(e => Date.parse(e.event_at)).filter(Number.isFinite));
  const today = Math.floor(Date.now() / DAY) * DAY;
  const shift = Math.max(0, Math.round((today - DAY - last) / DAY)) * DAY;
  const revive = rows => rows.map(row => {
    const out = { ...row };
    for (const [k, v] of Object.entries(out)) if (typeof v === 'string' && ISO_DATE.test(v)) out[k] = new Date(Date.parse(v) + shift);
    return out;
  });
  return {
    kind: 'fixture', shiftDays: shift / DAY, config: null,
    requisitions: revive(raw.requisitions), candidates: revive(raw.candidates), events: revive(raw.events), users: revive(raw.users ?? []),
  };
}

export const datasetCounts = data => ({
  requisitions: data.requisitions.length, candidates: data.candidates.length, events: data.events.length, users: data.users.length,
});

/** A static server for a build folder on a free local port, in this process. */
export function serveBuild(root) {
  const handler = require('serve-handler');
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      // Vercel serves /_vercel/* (analytics); answering it with index.html throws a page error.
      if (req.url.startsWith('/_vercel/')) { res.statusCode = 404; res.end(); return; }
      handler(req, res, { public: root, rewrites: [{ source: '**', destination: '/index.html' }] });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

export const phoneOptions = width => (width < 768 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {});

/**
 * Open the app on a port, sign in with the dev bypass, and hand it the rows. Returns the page
 * as soon as IMPORT_DATA is dispatched; callers wait for it to settle. Page errors are counted.
 */
export async function openWithData(browser, { port, width, route = '/', data, longTasks = false, theme = 'dark' }) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 768 ? 844 : 1000 }, colorScheme: theme, ...phoneOptions(width) });
  await ctx.addInitScript(([s, t, lt]) => {
    try { localStorage.setItem('dev-auth-bypass', JSON.stringify(s)); localStorage.setItem('platovue_theme', t); } catch {}
    if (lt) {
      window.__lt = [];
      new PerformanceObserver(l => { for (const e of l.getEntries()) window.__lt.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true });
    }
  }, [session(), theme, longTasks]);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e.message).slice(0, 200)));
  await page.goto(`http://127.0.0.1:${port}${route}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => typeof window.__PERF_DISPATCH__ === 'function', null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.evaluate(() => { window.__rw = { requisitions: [], candidates: [], events: [], users: [] }; });
  for (const key of ['requisitions', 'candidates', 'events', 'users']) {
    for (let i = 0; i < data[key].length; i += 10000) {
      await page.evaluate(([k, rows]) => { window.__rw[k].push(...rows); }, [key, data[key].slice(i, i + 10000)]);
    }
  }
  const importedAt = await page.evaluate(config => {
    const t = performance.now();
    if (config) window.__PERF_DISPATCH__({ type: 'SET_CONFIG', payload: config });
    window.__PERF_DISPATCH__({ type: 'IMPORT_DATA', payload: window.__rw });
    return t;
  }, data.config ?? null);
  return { ctx, page, errors, importedAt };
}

export async function goTo(page, route) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(p => { window.history.pushState({}, '', p); window.dispatchEvent(new PopStateEvent('popstate')); }, route);
}

export async function waitSettled(page) {
  for (let i = 0; i < 20; i++) {
    const busy = await page.evaluate(() => /Measuring…|Loading…|Calculating/.test(document.querySelector('main')?.innerText || ''));
    if (!busy) return;
    await page.waitForTimeout(1000);
  }
}

/** The page's text and the box of every control in main, plus the chrome's labels. */
export function snapshotPage(page) {
  return page.evaluate(() => {
    const main = document.querySelector('main') || document.body;
    const label = el => (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ');
    const controls = [...main.querySelectorAll('button, a, input, select, [role="button"]')].map(el => {
      const r = el.getBoundingClientRect();
      return [el.tagName, label(el).slice(0, 40), Math.round(r.x), Math.round(r.y + window.scrollY), Math.round(r.width), Math.round(r.height)];
    });
    const chrome = [...document.querySelectorAll('header button, nav button, nav a, aside button, aside a')]
      .filter(el => el.getBoundingClientRect().width > 0).map(el => label(el).slice(0, 30));
    return { text: main.innerText, controls, chrome, docHeight: document.documentElement.scrollHeight };
  });
}

// Children this run started, killed by process group on exit. Never anything else.
const children = new Set();
const cleanups = [];
export const onCleanup = fn => cleanups.push(fn);

export function run(cmd, args, { cwd = ROOT, env = process.env, log } = {}) {
  return new Promise((resolve, reject) => {
    mkdirSync(path.dirname(log), { recursive: true });
    const out = require('node:fs').openSync(log, 'w');
    const child = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', out, out] });
    children.add(child);
    child.on('exit', code => {
      children.delete(child);
      code === 0 ? resolve() : reject(new Error(`${cmd} ${args.join(' ')} exited ${code}; log: ${path.relative(ROOT, log)}`));
    });
    child.on('error', reject);
  });
}

let cleaning = null;
export function cleanup() {
  cleaning ??= (async () => {
    for (const child of children) { try { process.kill(-child.pid, 'SIGTERM'); } catch {} }
    for (const fn of cleanups.reverse()) { try { await fn(); } catch (e) { console.error('cleanup:', e.message); } }
  })();
  return cleaning;
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup().finally(() => process.exit(130)); });
