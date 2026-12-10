const fs = require('fs');
const path = require('path');
const { createAuditPage, capture, OUTPUT_DIR } = require('./ui-review-browser');

const routesSource = fs.readFileSync(path.join(__dirname, '../src/productivity-dashboard/routes/routes.tsx'), 'utf8');
const routes = [...routesSource.matchAll(/\{ path: '([^']+)', tab:/g)].map(match => match[1]);
const batch = process.argv[2] || 'baseline';
const reports = [];
const variants = [
  { width: 1440, height: 1000, theme: 'dark', name: 'desktop-dark' },
  { width: 390, height: 844, theme: 'dark', name: 'mobile-dark' },
  { width: 1440, height: 1000, theme: 'light', name: 'desktop-light' },
  { width: 390, height: 844, theme: 'light', name: 'mobile-light' },
];

async function runVariant(variant) {
  for (const route of routes) {
    let browser;
    const label = `${batch}-${variant.name}-${route.replace(/\//g, '-') || 'root'}`;
    try {
      const audit = await createAuditPage({ ...variant, route });
      browser = audit.browser;
      const report = await capture(audit.page, label);
      reports.push({ route, variant: variant.name, ...report, errors: audit.errors });
      console.log(`${variant.name} ${route}: overflow=${report.scrollWidth > report.width}, unnamed=${report.unnamedControls.length}, errors=${audit.errors.length}`);
    } catch (error) {
      reports.push({ route, variant: variant.name, error: error.message });
      console.error(`${variant.name} ${route}: ${error.message}`);
    } finally {
      if (browser) await browser.close();
    }
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUTPUT_DIR, `${batch}-matrix.json`), JSON.stringify(reports, null, 2));
  }
}

(async () => {
  await Promise.all(variants.slice(0, 2).map(runVariant));
  await Promise.all(variants.slice(2).map(runVariant));
  if (reports.some(report => report.error || report.errors?.length || report.scrollWidth > report.width || report.unnamedControls?.length)) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
