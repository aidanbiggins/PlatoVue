// Before/after check of every page: build a base ref and the working tree (or --head <ref>),
// feed both the same rows, walk every route on both in lockstep, and diff each page's text
// and control boxes. Writes a receipt to .harness/receipts/.
//
//   npm run harness:compare -- --base origin/main [--head <ref>] [--widths 1440,390] [--routes /a,/b] [--perf]
//
// Rows: the synthetic perf fixture (dates moved to today), or a workspace dump when run under
// a HARNESS_DUMP file. Builds use the dev-bypass and perf-harness flags (no prerender).
// Start with --base HEAD on a clean tree: every page must come out identical, or the
// harness itself is noisy and its diffs mean nothing.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { diffSnapshots } from './diff.mjs';
import {
  HARNESS, ROOT, ROUTES, cleanup, datasetCounts, detailRoutes, goTo, loadDataset, onCleanup, openWithData,
  run, serveBuild, slugOf, snapshotPage, waitSettled,
} from './lib.mjs';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback; };
const flag = name => args.includes(`--${name}`);
const baseRef = opt('base', 'origin/main');
const headRef = opt('head', null);
const widths = opt('widths', '1440').split(',').map(Number);
const routeFilter = opt('routes', '');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();
const gitOk = (...a) => { try { execFileSync('git', a, { cwd: ROOT, stdio: 'ignore' }); return true; } catch { return false; } };
const outRoot = process.env.HARNESS_DIR || HARNESS;
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const BUILD_ENV = { REACT_APP_DEV_BYPASS_AUTH: 'true', REACT_APP_PERF_HARNESS: 'true', GENERATE_SOURCEMAP: 'false', DISABLE_ESLINT_PLUGIN: 'true' };
const reactScripts = path.join(ROOT, 'node_modules/react-scripts/bin/react-scripts.js');

function buildEnv(buildPath) {
  const env = { ...process.env, ...BUILD_ENV, BUILD_PATH: buildPath };
  delete env.CI; // a lint warning must not fail a harness build
  return env;
}

/** A committed ref, built once per sha in a throwaway worktree that shares node_modules. */
async function buildRef(sha) {
  const out = path.join(HARNESS, 'builds', sha);
  if (existsSync(path.join(out, 'index.html'))) { console.log(`build ${sha.slice(0, 8)}: cached`); return out; }
  const wt = path.join(HARNESS, `wt-${sha.slice(0, 12)}`);
  const removeWorktree = () => { gitOk('worktree', 'remove', '--force', wt); rmSync(wt, { recursive: true, force: true }); gitOk('worktree', 'prune'); };
  removeWorktree();
  onCleanup(removeWorktree);
  git('worktree', 'add', '--detach', wt, sha);
  symlinkSync(path.join(ROOT, 'node_modules'), path.join(wt, 'node_modules'));
  if (existsSync(path.join(ROOT, '.env.local'))) symlinkSync(path.join(ROOT, '.env.local'), path.join(wt, '.env.local'));
  console.log(`build ${sha.slice(0, 8)}: building in a worktree`);
  rmSync(out, { recursive: true, force: true });
  await run('node', [reactScripts, 'build'], { cwd: wt, env: buildEnv(out), log: path.join(HARNESS, 'logs', `build-${sha.slice(0, 12)}.log`) });
  removeWorktree();
  return out;
}

async function buildWorkingTree() {
  const out = path.join(HARNESS, 'builds', 'working-tree');
  rmSync(out, { recursive: true, force: true });
  console.log('build working tree: building');
  await run('node', [reactScripts, 'build'], { env: buildEnv(out), log: path.join(HARNESS, 'logs', 'build-working-tree.log') });
  return out;
}

async function coldProbe(browser, { port, width, first, second, data }) {
  const { ctx, page, importedAt } = await openWithData(browser, { port, width, route: first, data, longTasks: true });
  await sleep(35000);
  const sum = (a, b) => page.evaluate(([from, to]) => {
    const xs = window.__lt.filter(([s]) => s >= from && s < to);
    return { ms: Math.round(xs.reduce((t, [, d]) => t + d, 0)), n: xs.length, max: Math.round(Math.max(0, ...xs.map(([, d]) => d))) };
  }, [a, b]);
  const t1 = await page.evaluate(() => performance.now());
  const cold = await sum(importedAt, t1);
  await goTo(page, second);
  await sleep(12000);
  const nav = await sum(t1, await page.evaluate(() => performance.now()));
  await ctx.close();
  return { cold, nav };
}

async function main() {
  const baseSha = git('rev-parse', `${baseRef}^{commit}`);
  const headSha = headRef ? git('rev-parse', `${headRef}^{commit}`) : git('rev-parse', 'HEAD');
  const dirty = !headRef && git('status', '--porcelain', '--', 'src', 'public', 'package.json', 'package-lock.json') !== '';
  const lockArgs = headRef ? [baseSha, headSha] : [baseSha];
  const depsDiffer = !gitOk('diff', '--quiet', ...lockArgs, '--', 'package-lock.json');
  if (depsDiffer) console.warn('WARNING: package-lock.json differs between base and head; the base is built with the head\'s node_modules, so its "before" is approximate.');

  mkdirSync(HARNESS, { recursive: true });
  const [basePath, headPath] = await Promise.all([buildRef(baseSha), headRef ? buildRef(headSha) : buildWorkingTree()]);

  const data = await loadDataset();
  const routes = [...ROUTES, ...detailRoutes(data)].filter(r => !routeFilter || routeFilter.split(',').includes(r));
  // A dump's detail routes carry its record ids; logs and the receipt name them by page only.
  const fixedRoutes = new Set(ROUTES);
  const shownRoute = route => (data.kind !== 'dump' || fixedRoutes.has(route) ? route : route.replace(/^(\/[^/]+).*$/, '$1/:id'));
  const servers = await Promise.all([serveBuild(basePath), serveBuild(headPath)]);
  onCleanup(() => Promise.all(servers.map(s => new Promise(r => s.server.close(r)))));
  const [base, head] = servers.map(s => s.port);
  const browser = await chromium.launch({ headless: true });
  onCleanup(() => browser.close());

  const receipt = {
    when: new Date().toISOString(),
    base: { ref: baseRef, sha: baseSha },
    head: { ref: headRef ?? 'working tree', sha: headSha, dirty },
    depsDiffer,
    data: { kind: data.kind, counts: datasetCounts(data), ...(data.shiftDays !== undefined ? { shiftDays: data.shiftDays } : {}) },
    widths: {},
  };
  const keepText = data.kind !== 'dump'; // dump-derived page text never lands in a durable file

  for (const width of widths) {
    console.log(`\n== width ${width}: loading ${data.requisitions.length} reqs, ${data.candidates.length} candidates into both builds`);
    const [A, B] = await Promise.all([base, head].map(port => openWithData(browser, { port, width, data })));
    await sleep(25000);
    const dirs = ['base', 'head'].map(side => path.join(outRoot, 'runs', stamp, side, String(width)));
    if (keepText) dirs.forEach(d => mkdirSync(d, { recursive: true }));
    const differ = [];
    let identical = 0;
    for (const route of routes) {
      await Promise.all([goTo(A.page, route), goTo(B.page, route)]);
      await sleep(6000);
      await Promise.all([waitSettled(A.page), waitSettled(B.page)]);
      await sleep(1500);
      const [sa, sb] = await Promise.all([snapshotPage(A.page), snapshotPage(B.page)]);
      if (keepText) { // a dump's snapshots hold its page text, so they stay in memory
        writeFileSync(path.join(dirs[0], `${slugOf(route)}.json`), JSON.stringify(sa));
        writeFileSync(path.join(dirs[1], `${slugOf(route)}.json`), JSON.stringify(sb));
      }
      const d = diffSnapshots(sa, sb);
      if (!d) { identical++; continue; }
      console.log(`${shownRoute(route)}: ${d.textLines} text lines differ; controls ${d.controls.join(' -> ')} (${d.controlsMoved} moved)`);
      if (keepText) {
        for (const l of d.removed.slice(0, 6)) console.log(`   - ${l.slice(0, 150)}`);
        for (const l of d.added.slice(0, 6)) console.log(`   + ${l.slice(0, 150)}`);
      }
      differ.push(keepText
        ? { route, ...d, removed: d.removed.slice(0, 20), added: d.added.slice(0, 20) }
        : { route: shownRoute(route), textLines: d.textLines, controls: d.controls, controlsMoved: d.controlsMoved, docHeight: d.docHeight });
    }
    receipt.widths[width] = {
      identical, of: routes.length, differ,
      pageErrors: { base: A.errors.length, head: B.errors.length, ...(keepText ? { headSample: B.errors.slice(0, 5) } : {}) },
    };
    console.log(`width ${width}: identical ${identical} of ${routes.length}; page errors base ${A.errors.length}, head ${B.errors.length}`);
    await Promise.all([A.ctx.close(), B.ctx.close()]);
  }

  if (flag('perf')) {
    // Alternate the order each round so neither build always runs on a warmer machine.
    receipt.perf = {};
    for (const [label, width, first, second] of [['desktop', 1440, '/', '/ask'], ['phone', 390, '/command-center', '/ask']]) {
      const runs = { base: [], head: [] };
      for (let round = 0; round < 2; round++) {
        for (const side of round % 2 ? ['head', 'base'] : ['base', 'head']) {
          const r = await coldProbe(browser, { port: side === 'base' ? base : head, width, first, second, data });
          runs[side].push(r);
          console.log(`perf ${label} ${side}: cold ${r.cold.ms} ms (${r.cold.n} long tasks), ${second} ${r.nav.ms} ms`);
        }
      }
      receipt.perf[label] = { first, second, ...runs };
    }
  }

  const receiptDir = path.join(HARNESS, 'receipts');
  mkdirSync(receiptDir, { recursive: true });
  const file = path.join(receiptDir, `${stamp}.json`);
  writeFileSync(file, JSON.stringify(receipt, null, 2));
  console.log(`\nreceipt: ${path.relative(ROOT, file)}`);
  const total = Object.values(receipt.widths).reduce((n, w) => n + w.differ.length, 0);
  process.exitCode = total ? 1 : 0;
}

main()
  .catch(e => { console.error(e.message); process.exitCode = 2; })
  .finally(() => cleanup());
