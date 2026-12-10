const fs = require('fs');
const path = require('path');
const { createAuditPage, OUTPUT_DIR } = require('./ui-review-browser');

const source = fs.readFileSync(path.join(__dirname, '../src/productivity-dashboard/routes/routes.tsx'), 'utf8');
const routes = [...source.matchAll(/\{ path: '([^']+)', tab:/g)].map(match => match[1]);
const axePath = require.resolve('axe-core/axe.min.js');
const reports = [];

(async () => {
  for (const theme of ['dark', 'light']) {
    for (const width of [1440, 390]) {
      for (const route of routes) {
        let browser;
        try {
          const audit = await createAuditPage({ route, width, theme });
          browser = audit.browser;
          await audit.page.addScriptTag({ path: axePath });
          const result = await audit.page.evaluate(async () => {
            const result = await window.axe.run(document, {
              runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa'] },
            });
            return {
              violations: result.violations.map(item => ({
                id: item.id, impact: item.impact, description: item.description,
                nodes: item.nodes.map(node => ({ target: node.target, html: node.html, summary: node.failureSummary })),
              })),
              incomplete: result.incomplete.map(item => ({ id: item.id, count: item.nodes.length })),
              passes: result.passes.length,
            };
          });
          reports.push({ route, width, theme, ...result, errors: audit.errors });
          console.log(`${theme} ${width} ${route}: ${result.violations.map(item => `${item.id} (${item.nodes.length})`).join(', ') || 'no violations'}`);
        } catch (error) {
          reports.push({ route, width, theme, error: error.message });
          console.error(error.message);
        } finally {
          if (browser) await browser.close();
        }
        fs.mkdirSync(OUTPUT_DIR, { recursive: true });
        fs.writeFileSync(path.join(OUTPUT_DIR, 'accessibility-matrix.json'), JSON.stringify(reports, null, 2));
      }
    }
  }
  if (reports.some(report => report.error || report.errors?.length || report.violations?.length)) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
