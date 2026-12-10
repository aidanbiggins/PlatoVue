#!/usr/bin/env node
/**
 * No invented numbers (CLAUDE.md, data truth): flags a numeric literal used as
 * a fallback, `x ?? 72` or `x || 0.5`, in services and hooks, where a missing
 * measurement silently becomes an assumed one (2026-11-01: a 72-hour SLA, a
 * 45-day time to fill and a 7-day stage were found this way). 0 and 1 are left
 * alone: as identities of a sum or a product they are mostly plumbing.
 *
 * Every occurrence that existed when this audit was added is in the baseline
 * (scripts/fallback-audit.baseline.json, keyed by file and trimmed line, so
 * edits elsewhere never trip it). A new one fails, unless its line says why:
 *   const window = configured ?? 14; // fallback-ok: the product default, shown in Settings
 * Usage: node scripts/fallback-audit.js [--update-baseline]
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const DIRS = ['src/productivity-dashboard/services', 'src/productivity-dashboard/hooks', 'src/shared'];
const BASELINE = path.join(__dirname, 'fallback-audit.baseline.json');
const PATTERN = /(\?\?|\|\|)\s*-?(\d+(?:\.\d+)?)(?![\w.])/g;

function* files(dir) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      yield* files(full);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      yield full;
    }
  }
}

const found = [];
for (const dir of DIRS) {
  for (const file of files(path.join(root, dir))) {
    const rel = path.relative(root, file);
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      const code = line.replace(/\/\/.*$/, '');
      if (/^\s*(\*|\/\*)/.test(line)) return;
      for (const m of code.matchAll(PATTERN)) {
        const n = Number(m[2]);
        if (n === 0 || n === 1) continue;
        if (/fallback-ok:/.test(line)) continue;
        found.push({ key: `${rel}::${line.trim()}`, where: `${rel}:${i + 1}`, line: line.trim() });
      }
    });
  }
}

if (process.argv.includes('--update-baseline')) {
  const keys = [...new Set(found.map(f => f.key))].sort();
  fs.writeFileSync(BASELINE, `${JSON.stringify(keys, null, 1)}\n`);
  console.log(`Fallback audit: baseline written (${keys.length} lines).`);
  process.exit(0);
}

const baseline = new Set(fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, 'utf8')) : []);
const fresh = found.filter(f => !baseline.has(f.key));
if (fresh.length === 0) {
  console.log(`Fallback audit: no new invented numbers (${found.length} known, in the baseline).`);
  process.exit(0);
}
console.log(`Fallback audit: ${fresh.length} new numeric fallback${fresh.length === 1 ? '' : 's'} (a missing value silently becoming an assumed one):`);
for (const f of fresh) console.log(`  ${f.where}  ${f.line.slice(0, 160)}`);
console.log('Propagate null and say "unknown" instead, or, if the number is a real product default, end the line with // fallback-ok: <why>.');
process.exit(1);
