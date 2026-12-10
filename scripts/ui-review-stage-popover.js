/**
 * A stage cell on Open Req Status opens the shared evidence drawer over the
 * applications it counted, one section per recorded source, and its footer
 * hands the reader the full stage view. No screen-local popup.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

const original = JSON.parse(fs.readFileSync('fixtures/large-fixture.json', 'utf8'));
const req = { ...original.requisitions[0], req_id: 'popover-role', req_title: 'Senior Software Engineer, Platform', status: 'Open', raw_status: 'open', opened_at: '2026-08-01', raw_data: { openings: [{ id: 'one', status: 'open', opened_at: '2026-08-01', application_id: null }] } };
const sources = ['Applied (Career Site)', 'Applied (Job Board)', 'Referral', 'Sourced', 'Agency', 'Unknown'];
const candidates = Array.from({ length: 32 }, (unused, index) => ({ ...original.candidates[0], candidate_id: `gh-app-${1000 + index}`, ats_candidate_id: `${2000 + index}`, name: null, req_id: req.req_id, disposition: index < 12 ? 'Active' : 'Rejected', current_stage: 'APPLIED', source: sources[index % sources.length], normalized_source_category: sources[index % sources.length], applied_at: '2026-08-01', offer_extended_at: null, offer_accepted_at: null, hired_at: null, rejected_at: index < 12 ? null : '2026-08-10' }));
const fixture = { requisitions: [req], candidates, events: [], users: original.users };

// Wait until the shell's entrance has actually finished: the transition starts a frame after mount, so an
// animations-only check can pass before it begins. Resolve once nothing runs and the panel sits at rest.
const settled = dialog => dialog.evaluate(element => new Promise(resolve => { const start = performance.now(); const tick = async () => { await Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => undefined))); const transform = getComputedStyle(element).transform; const opacity = Number(getComputedStyle(element).opacity); if ((transform === 'none' || transform === 'matrix(1, 0, 0, 1, 0, 0)') && opacity >= 0.99) return resolve(); if (performance.now() - start > 2500) return resolve(); requestAnimationFrame(() => { tick(); }); }; tick(); }));

(async () => {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const results = [];
  for (const browser of ['chromium', 'webkit']) for (const width of [390, 1440]) for (const theme of ['dark', 'light']) {
    const audit = await createAuditPage({ browser, width, theme, fixture, preserveDates: true, route: '/open-req-status', reducedMotion: width === 390 ? 'reduce' : 'no-preference' });
    try {
      const page = audit.page;
      const trigger = page.getByRole('button', { name: 'Review: 12 current / 32 ever reached. View applications' });
      await trigger.click();
      // The one drawer every number opens, titled as the cell reads.
      const dialog = page.getByRole('dialog', { name: 'Review · 12 current' });
      await dialog.waitFor();
      await settled(dialog);
      const bounds = await dialog.boundingBox();
      assert(bounds.x >= 0 && bounds.x + bounds.width <= width + 1, `Drawer must fit the ${width}px viewport: ${JSON.stringify(bounds)}`);
      // Six recorded sources, two applications each; the sections add up to 12.
      const ghLinks = /^Open Application \d+ in Greenhouse$/;
      assert.equal(await dialog.getByRole('region').count(), 6);
      const referral = dialog.getByRole('region', { name: 'Referral (2)' });
      assert.equal(await referral.count(), 1);
      await referral.scrollIntoViewIfNeeded();
      assert.equal(await referral.getByRole('link', { name: ghLinks }).count(), 2);
      assert.equal(await dialog.getByRole('link', { name: ghLinks }).count(), 12);
      assert((await dialog.getByRole('link', { name: ghLinks }).first().getAttribute('href')).includes('application_id='));
      await capture(page, `stage-evidence-${browser}-${theme}-${width}`);
      await page.addScriptTag({ path: require.resolve('axe-core/axe.min.js') });
      const violations = await dialog.evaluate(async element => (await window.axe.run(element, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(item => item.id));
      assert.deepEqual(violations, []);
      // The footer hands the reader on to the full stage view.
      await dialog.getByRole('button', { name: 'View full stage details' }).click();
      const drawer = page.getByRole('dialog', { name: req.req_title });
      await page.waitForFunction(element => {
        const box = element.getBoundingClientRect();
        return box.x >= -1 && box.right <= window.innerWidth + 1 && getComputedStyle(element).opacity === '1';
      }, await drawer.elementHandle());
      await page.waitForTimeout(500);
      const sourceHeading = drawer.getByRole('heading', { name: 'Where the active pipeline comes from' });
      await sourceHeading.scrollIntoViewIfNeeded();
      const sourceSection = sourceHeading.locator('..');
      assert.equal(await sourceSection.locator('[data-source-bar]').count(), 6);
      assert.equal(await sourceSection.getByText('16.7%', { exact: true }).count(), 6);
      await capture(page, `stage-source-drawer-${browser}-${theme}-${width}`);
      const sourceViolations = await sourceSection.evaluate(async element => (await window.axe.run(element, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] } })).violations.map(item => item.id));
      assert.deepEqual(sourceViolations, []);
      assert.deepEqual(audit.errors, []);
      results.push({ browser, width, theme, passed: true });
    } finally { await audit.browser.close(); }
  }
  console.log(JSON.stringify(results, null, 2));
})().catch(error => { console.error(error); process.exitCode = 1; });
