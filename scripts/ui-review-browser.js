const fs = require('fs');
const path = require('path');
const { chromium, webkit } = require('playwright');

const AUDIT_ORIGIN = process.env.UI_REVIEW_ORIGIN || 'http://127.0.0.1:3107';
const OUTPUT_DIR = process.env.UI_REVIEW_OUTPUT_DIR || '/tmp/proddash-ui-review';

function fixtureSlice() {
  const source = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/large-fixture.json'), 'utf8'));
  const requisitions = source.requisitions.slice(0, 120);
  const reqIds = new Set(requisitions.map(row => row.req_id));
  const candidates = source.candidates.filter(row => reqIds.has(row.req_id)).slice(0, 3000);
  const candidateIds = new Set(candidates.map(row => row.candidate_id));
  const events = source.events.filter(row => candidateIds.has(row.candidate_id)).slice(0, 9000);
  return { requisitions, candidates, events, users: source.users };
}

async function createAuditPage(options = {}) {
  const browser = await (options.browser === 'webkit' ? webkit : chromium).launch({ headless: true });
  try {
  const context = await browser.newContext({
    viewport: { width: options.width || 1440, height: options.height || 1000 },
    colorScheme: options.theme || 'dark',
    reducedMotion: options.reducedMotion || 'no-preference',
  });
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/_vercel/')) return route.abort();
    return url.origin === AUDIT_ORIGIN || url.protocol === 'data:' || url.protocol === 'blob:'
      ? route.continue()
      : route.abort();
  });
  await context.addInitScript(({ theme, publicPage }) => {
    localStorage.setItem('platovue_theme', theme);
    localStorage.setItem('skip-db-persist', 'true');
    if (publicPage) return;
    localStorage.setItem('dev-auth-bypass', JSON.stringify({
      access_token: 'dev-bypass-token',
      token_type: 'bearer',
      expires_in: 86400,
      user: { id: 'dev-admin-001', email: 'dev@localhost', role: 'admin' },
    }));
  }, { theme: options.theme || 'dark', publicPage: !!options.public });
  if (options.setupContext) await options.setupContext(context);
  const page = await context.newPage();
  if (options.now) await page.clock.setFixedTime(new Date(options.now));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${AUDIT_ORIGIN}${options.route || '/diagnose/overview'}`, { waitUntil: 'domcontentloaded' });
  if (options.public) {
    await page.waitForTimeout(3500);
    return { browser, context, page, errors };
  }
  await page.waitForFunction(() => typeof window.__PERF_DISPATCH__ === 'function');
  await page.waitForTimeout(1200);
  await page.evaluate(() => { window.__UI_REVIEW_INPUT__ = {}; });
  for (const [entity, rows] of Object.entries(options.fixture || fixtureSlice())) {
    await page.evaluate(entity => { window.__UI_REVIEW_INPUT__[entity] = []; }, entity);
    for (let offset = 0; offset < rows.length; offset += 10000) {
      await page.evaluate(({ entity, rows }) => {
        window.__UI_REVIEW_INPUT__[entity].push(...rows);
      }, { entity, rows: rows.slice(offset, offset + 10000) });
    }
  }
  await page.evaluate(({ preserveDates, retainFixture }) => {
    const data = window.__UI_REVIEW_INPUT__;
    delete window.__UI_REVIEW_INPUT__;
    const dateFields = new Set([
      'opened_at', 'closed_at', 'target_start_date', 'first_opening_opened_at',
      'applied_at', 'first_contacted_at', 'current_stage_entered_at', 'hired_at',
      'offer_extended_at', 'offer_accepted_at', 'rejected_at', 'withdrawn_at',
      'offer_declined_at', 'event_at',
    ]);
    const latest = data.events.reduce((maximum, row) => {
      const timestamp = Date.parse(row.event_at);
      return Number.isFinite(timestamp) ? Math.max(maximum, timestamp) : maximum;
    }, -Infinity);
    const shift = preserveDates ? 0 : Date.now() - 86400000 - (Number.isFinite(latest) ? latest : Date.now());
    for (const rows of Object.values(data)) {
      for (const row of rows) {
        for (const field of dateFields) {
          if (row[field]) {
            const value = Date.parse(row[field]);
            if (Number.isFinite(value)) row[field] = new Date(value + shift);
          }
        }
      }
    }
    window.__PERF_DISPATCH__({ type: 'SET_ERROR', payload: null });
    if (retainFixture) window.__UI_REVIEW_FIXTURE__ = data;
    window.__PERF_DISPATCH__({ type: 'IMPORT_DATA', payload: { ...data, isDemo: true } });
  }, { preserveDates: !!options.preserveDates, retainFixture: !!options.retainFixture });
  await page.waitForTimeout(2500);
  return { browser, context, page, errors };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

async function inspectPage(page) {
  return page.evaluate(() => {
    const visible = element => {
      const bounds = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return bounds.width > 0 && bounds.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const controls = Array.from(document.querySelectorAll('button, input, select, textarea, [role="combobox"]')).filter(visible);
    const name = element => element.getAttribute('aria-label') || element.textContent.trim().slice(0, 90) || element.getAttribute('placeholder');
    return {
      title: document.title,
      width: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      headings: Array.from(document.querySelectorAll('h1, h2, h3')).filter(visible).map(element => element.textContent),
      buttons: controls.filter(element => element.tagName === 'BUTTON').map(name),
      unnamedControls: controls.filter(element => !name(element) && !element.labels?.length && !element.getAttribute('aria-labelledby')).map(element => element.outerHTML.slice(0, 200)),
      smallTargets: controls.filter(element => {
        const bounds = element.getBoundingClientRect();
        return bounds.width < 40 || bounds.height < 40;
      }).map(element => ({ name: name(element), width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height })),
    };
  });
}

async function capture(page, label) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(OUTPUT_DIR, `${label}.png`), fullPage: false });
  const report = await inspectPage(page);
  fs.writeFileSync(path.join(OUTPUT_DIR, `${label}.json`), JSON.stringify(report, null, 2));
  return report;
}

module.exports = { createAuditPage, capture, inspectPage, OUTPUT_DIR };

if (require.main === module) {
  const [route = '/diagnose/overview', label = 'baseline-overview', width = '1440', theme = 'dark'] = process.argv.slice(2);
  (async () => {
    const { browser, page, errors } = await createAuditPage({ route, width: Number(width), theme });
    try {
      const report = await capture(page, label);
      console.log(JSON.stringify({ ...report, errors }, null, 2));
      const week = page.getByRole('combobox', { name: 'Explain a week' });
      if (await week.count()) {
        await week.click();
        const option = page.getByRole('option').first();
        if (await option.count()) await option.click();
        await page.getByRole('button', { name: 'Show week', exact: true }).click();
        await page.waitForTimeout(400);
        await capture(page, `${label}-week`);
      }
    } finally {
      await browser.close();
    }
  })().catch(error => { console.error(error); process.exitCode = 1; });
}
