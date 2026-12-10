#!/usr/bin/env node
/**
 * Evidence audit — every number opens its rows.
 *
 * The convention (docs/evidence-drill-down.md): a KPI tile opens the rows it
 * was counted from through `onClick` → `useEvidence().openEvidence(...)`, and
 * a table row opens its rows through `onRowClick`. When there genuinely are
 * no rows behind a number, the element says so with `noEvidence="…"`.
 *
 * This script fails when a `<KPICardV2` has neither `onClick` nor
 * `noEvidence`, or a `<DataTableV2` has neither `onRowClick` nor
 * `noEvidence`; the same holds for an assistant answer's `<AnswerMetricTile`
 * (components/v2/assistant). It also refuses a second evidence drawer: every drill-down
 * goes through the shared EvidenceDrawer via EvidenceProvider, and V2 never
 * imports the legacy DataDrillDownModal or MetricDrillDown.
 *
 * Exit codes: 0 clean, 1 violations.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const V2_DIR = path.join(ROOT, 'src', 'productivity-dashboard', 'components', 'v2');

// The drawer family itself, and the KPI grid's own example tile.
const SKIP_FILES = new Set([
  'KPICardV2.tsx',
  'DataTableV2.tsx',
  'MobileKpiGrid.tsx',
  'EvidenceDrawer.tsx',
  'EvidenceProvider.tsx',
]);

// Files whose tiles still lack helpText. Each is named here until its owner
// adds the text (the sentences are ready in components/v2/kpiTileHelp.ts), then removed;
// do not add a file to this list.
const HELP_TEXT_PENDING = new Set([]);

function collect(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === '_legacy') continue;
      out.push(...collect(full));
    } else if (entry.name.endsWith('.tsx') && !SKIP_FILES.has(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** Every JSX element `<Tag …>` or `<Tag …/>` with its attribute text. */
function elements(content, tag) {
  const found = [];
  const re = new RegExp(`<${tag}\\b`, 'g');
  let m;
  while ((m = re.exec(content))) {
    // Walk to the end of the opening tag, skipping braces and strings.
    let i = m.index + m[0].length;
    // A generic argument (`<DataTableV2<Row>`) closes with a '>' that is not the tag's.
    if (content[i] === '<') {
      let g = 1;
      for (i++; i < content.length && g > 0; i++) { if (content[i] === '<') g++; else if (content[i] === '>') g--; }
    }
    let depth = 0;
    let quote = null;
    for (; i < content.length; i++) {
      const ch = content[i];
      if (quote) { if (ch === quote && content[i - 1] !== '\\') quote = null; continue; }
      if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (ch === '>' && depth === 0) break;
    }
    const attrs = content.slice(m.index, i + 1);
    const line = content.slice(0, m.index).split('\n').length;
    found.push({ attrs, line });
  }
  return found;
}

const violations = [];
for (const file of collect(V2_DIR)) {
  const content = fs.readFileSync(file, 'utf8');
  const rel = path.relative(ROOT, file);
  for (const el of elements(content, 'KPICardV2')) {
    if (!/\bonClick\s*=/.test(el.attrs) && !/\bnoEvidence\s*=/.test(el.attrs)) {
      violations.push(`${rel}:${el.line}  <KPICardV2> has no onClick and no noEvidence`);
    }
    // A tile says how its number is counted: helpText, taken from the Help
    // center's counting text (help/guides/counting.ts, help/pageHelp via components/v2/kpiTileHelp.ts), never
    // written fresh on the tile.
    if (!/\bhelpText\s*=/.test(el.attrs) && !/\{\s*\.\.\./.test(el.attrs) && !HELP_TEXT_PENDING.has(path.basename(file))) {
      violations.push(`${rel}:${el.line}  <KPICardV2> has no helpText (how this number is counted)`);
    }
  }
  for (const el of elements(content, 'DataTableV2')) {
    if (!/\bonRowClick\s*=/.test(el.attrs) && !/\bnoEvidence\s*=/.test(el.attrs)) {
      violations.push(`${rel}:${el.line}  <DataTableV2> has no onRowClick and no noEvidence`);
    }
  }
  // An assistant answer's tile is a KPI tile too: its number opens its rows or says why it has none.
  for (const el of elements(content, 'AnswerMetricTile')) {
    if (!/\bonClick\s*=/.test(el.attrs) && !/\bnoEvidence\s*=/.test(el.attrs)) {
      violations.push(`${rel}:${el.line}  <AnswerMetricTile> has no onClick and no noEvidence`);
    }
  }
  // One drawer: screens open evidence through the provider, never by mounting EvidenceDrawer.
  if (/<EvidenceDrawer\b/.test(content) && !/WeekEvidenceDrawer\.tsx$/.test(rel)) {
    violations.push(`${rel}  mounts EvidenceDrawer directly; use useEvidence().openEvidence(...)`);
  }
  // The legacy record modal is V1's. Its fixed table squeezed six or seven
  // columns into a phone, and its rows were not the count's own rows.
  if (/from\s+['"][^'"]*\/(DataDrillDownModal|MetricDrillDown)['"]/.test(content)) {
    violations.push(`${rel}  imports the legacy DataDrillDownModal/MetricDrillDown; open the rows with useEvidence().openEvidence(...)`);
  }
}

if (violations.length > 0) {
  console.error(`Evidence audit: ${violations.length} violation${violations.length === 1 ? '' : 's'} — every number opens its rows (docs/evidence-drill-down.md)`);
  for (const v of violations) console.error('  ' + v);
  process.exit(1);
}
console.log('Evidence audit: every tile and table opens its rows (or says why not).');
