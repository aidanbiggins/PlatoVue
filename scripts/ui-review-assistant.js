/**
 * The PlatoVue Assistant, reviewed in a real browser with AI off.
 *
 * AI off is the state every new workspace starts in, and it is the one that
 * has to read honestly: the deterministic fact-pack answer, labelled as such,
 * rendered in blocks rather than a paragraph of numbers. So this script never
 * configures a key. It walks the two surfaces the assistant has —
 *
 *   1. `/ask`, the canvas: the empty state, one example question, the turn it
 *      produces, and the fallback notice that says where the answer came from;
 *   2. the drawer on `/diagnose/overview`: the floating button, the
 *      "What to do next" mode, a typed follow-up in the same thread, and
 *      Escape to close;
 *   3. the way back: "Open full canvas" from that drawer, where the page
 *      conversation has to still be there under "Continuing from <page>".
 *
 * — captures each, and runs axe over them. Chromium and WebKit, phone and
 * desktop, dark and light, like the other review scripts.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');
// Resolve once a shell's entrance has finished (the transition starts a frame after mount).
const settled = target => target.evaluate(element => new Promise(resolve => { const start = performance.now(); const tick = async () => { await Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => undefined))); const transform = getComputedStyle(element).transform; const opacity = Number(getComputedStyle(element).opacity); if ((transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)') && opacity >= 0.99) return resolve(); if (performance.now() - start > 2500) return resolve(); requestAnimationFrame(() => { tick(); }); }; tick(); }));

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21aa'];
const axe = (target) => target.evaluate(async (element, tags) => (await window.axe.run(element, { runOnly: { type: 'tag', values: tags } })).violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => node.html) })), AXE_TAGS);

/** The deterministic answer is prose plus blocks; it is never one short line. */
const ANSWERED = /Answered from the built-in fact pack/;

(async () => {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const results = [];
  for (const browser of ['chromium', 'webkit']) for (const width of [390, 1440]) for (const theme of ['dark', 'light']) {
    const audit = await createAuditPage({ browser, width, theme, route: '/ask' });
    try {
      const page = audit.page;

      // ── The canvas ────────────────────────────────────────────────
      await page.getByRole('heading', { name: 'Ask PlatoVue', level: 1 }).waitFor();
      // The header says what data is in play before a single question is asked.
      await page.getByText(/^Whole workspace · [\d,]+ reqs · [\d,]+ candidates · last \d+ days$/).waitFor();

      const empty = page.getByRole('heading', { name: 'Ask anything about your recruiting data' });
      await empty.waitFor();
      // Under lg the rail folds into a "Start here" disclosure so the thread is
      // first on a phone; from lg up it is an open rail with no toggle at all.
      const startHere = page.getByRole('button', { name: 'Start here', exact: true });
      assert.equal(await startHere.count(), width < 1024 ? 1 : 0, `the rail folds only under lg (width ${width})`);
      if (width < 1024) await startHere.click();
      // The left column's starters are reachable at every width — no lg-only rail —
      // and are the one menu: the empty thread does not repeat them.
      const starter = page.getByRole('button', { name: "What needs urgent attention this week?", exact: true });
      await starter.waitFor();
      assert.equal(await starter.count(), 1);
      assert.equal(await page.locator('article').count(), 0);

      await starter.click();
      const turn = page.locator('article').first();
      await turn.waitFor();
      // The question, its lane, and an answer that says where it came from.
      await turn.getByText("What needs urgent attention this week?", { exact: true }).waitFor();
      await turn.getByText('Quick', { exact: true }).waitFor();
      await turn.getByText(ANSWERED).waitFor();
      await turn.getByRole('heading').first().waitFor();
      assert((await turn.textContent()).length > 120, 'a turn must carry an answer, not just its headline');
      assert.equal(await empty.count(), 0, 'the empty state goes once the thread has a turn');
      // The question comes back as something you can ask again.
      await page.getByText('Recent questions', { exact: true }).waitFor();

      const canvasBounds = await turn.boundingBox();
      assert(canvasBounds.x >= -1 && canvasBounds.x + canvasBounds.width <= width + 1, `the answer must fit the viewport: ${JSON.stringify(canvasBounds)}`);
      await settled(turn);
      await capture(page, `assistant-canvas-${browser}-${theme}-${width}`);
      await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
      assert.deepEqual(await axe(turn), []);

      // The composer takes a follow-up in the same thread, Enter sends it.
      const composer = page.getByLabel('Ask a question');
      await composer.fill('Which reqs are stalled?');
      await composer.press('Enter');
      await page.locator('article').nth(1).waitFor();
      assert.equal(await page.locator('article').count(), 2);

      // ── The drawer ────────────────────────────────────────────────
      await page.evaluate(() => {
        window.history.pushState({}, '', '/diagnose/overview');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
      // The sidebar has an "Ask PlatoVue" nav item too; the floating pill is the exact-name button outside the sidebar.
      const floating = page.locator('button[aria-label="Ask PlatoVue"]');
      await floating.waitFor();
      await floating.click();
      const drawer = page.getByRole('dialog', { name: 'Ask PlatoVue' });
      await drawer.waitFor();

      await drawer.getByRole('button', { name: 'What to do next' }).click();
      const answered = drawer.locator('article').first();
      await answered.waitFor();
      await answered.getByText(ANSWERED).waitFor();
      await answered.getByRole('heading').first().waitFor();

      const follow = drawer.getByRole('textbox').first();
      await follow.fill('Which hiring managers are slowest to give feedback?');
      await follow.press('Enter');
      await drawer.locator('article').nth(1).waitFor();
      assert.equal(await drawer.locator('article').count(), 2, 'a follow-up joins the same thread');

      // Measure only once the entrance slide has finished: mid-slide the panel sits past the right edge.
      await settled(drawer);
      const drawerBounds = await drawer.boundingBox();
      assert(drawerBounds.x >= -1 && drawerBounds.x + drawerBounds.width <= width + 1, `the drawer must fit the viewport: ${JSON.stringify(drawerBounds)}`);
      await capture(page, `assistant-drawer-${browser}-${theme}-${width}`);
      assert.deepEqual(await axe(drawer), []);

      await page.keyboard.press('Escape');
      await drawer.waitFor({ state: 'hidden' });

      // ── The thread follows you to the canvas ──────────────────────
      await floating.click();
      await drawer.waitFor();
      await drawer.getByRole('button', { name: 'Open full canvas' }).click();
      await page.getByRole('heading', { name: 'Ask PlatoVue', level: 1 }).waitFor();
      // The drawer closes as the canvas opens; capture the canvas, not the exit slide.
      await drawer.waitFor({ state: 'hidden' });

      // The page's two answers are here, labelled with the page they came from
      // and read-only: no retry on a turn whose scope is no longer in play.
      const carried = page.getByRole('region', { name: /^Continuing from / });
      await carried.waitFor();
      await carried.getByText(/^Continuing from /).waitFor();
      const carriedTurn = carried.locator('article').first();
      await carriedTurn.waitFor();
      await carriedTurn.getByText(ANSWERED).waitFor();
      assert((await carriedTurn.textContent()).length > 120, 'a carried turn must carry its answer');
      assert.equal(await carried.locator('article').count(), 2, 'both page turns come along');
      assert.equal(await carried.getByRole('button', { name: 'Retry' }).count(), 0, 'a carried turn is read-only');
      await carried.getByRole('button', { name: 'Clear', exact: true }).waitFor();

      const carriedBounds = await carried.boundingBox();
      assert(carriedBounds.x >= -1 && carriedBounds.x + carriedBounds.width <= width + 1, `the carried thread must fit the viewport: ${JSON.stringify(carriedBounds)}`);
      await settled(carried);
      await capture(page, `assistant-canvas-carry-${browser}-${theme}-${width}`);
      // axe is still on the page: every hop here is a pushState, not a reload.
      assert.deepEqual(await axe(carried), []);

      assert.deepEqual(audit.errors, []);
      results.push({ browser, width, theme, passed: true });
    } finally { await audit.browser.close(); }
  }
  console.log(JSON.stringify(results, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
