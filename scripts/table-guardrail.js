#!/usr/bin/env node
/**
 * Table Guardrail Script
 *
 * Enforces table conventions in V2 components:
 *
 * 1. No caret glyph usage (▾, ▼, ▲) — must use SortableHeaderV2 icons
 * 2. No direct sort icon imports in files with sortable tables
 *    (ArrowUpDown, ArrowUp, ArrowDown for sorting — ChevronUp/ChevronDown
 *     are only allowed via SortableHeaderV2)
 * 3. No local SortIcon/SortHeader helper components — use SortableHeaderV2
 *
 * Exceptions are explicitly documented below.
 *
 * Exit codes:
 *   0 - No violations found
 *   1 - Violations found
 */

const fs = require('fs');
const path = require('path');

const V2_DIR = path.join(__dirname, '..', 'src', 'productivity-dashboard', 'components', 'v2');
const COMMON_DIR = path.join(__dirname, '..', 'src', 'productivity-dashboard', 'components', 'common');

// Files that are allowed to use sort-related patterns
const SORT_COMPONENT_FILES = [
  'SortableHeaderV2.tsx',   // The canonical sort header
  'DataTableV2.tsx',        // Uses SortableHeaderV2 internally
];

// Files to scan (V2 + common BespokeTable)
function collectFiles(dir, extensions = ['.tsx', '.ts']) {
  const results = [];
  if (!fs.existsSync(dir)) return results;

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      // Skip test directories
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      results.push(...collectFiles(fullPath, extensions));
    } else if (extensions.some(ext => entry.name.endsWith(ext))) {
      results.push(fullPath);
    }
  }
  return results;
}

const violations = [];

function checkFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf-8');
  const relativePath = path.relative(path.join(__dirname, '..'), filePath);
  const fileName = path.basename(filePath);
  const lines = content.split('\n');

  // Skip the canonical sort components
  if (SORT_COMPONENT_FILES.includes(fileName)) return;

  lines.forEach((line, idx) => {
    const lineNum = idx + 1;

    // Rule 1: No caret glyphs
    if (/[▾▼▲]/.test(line)) {
      violations.push({
        file: relativePath,
        line: lineNum,
        rule: 'CARET_GLYPH',
        detail: 'Unicode caret glyph found — use SortableHeaderV2 instead',
        text: line.trim(),
      });
    }

    // Rule 2: No ArrowUpDown/ArrowUp/ArrowDown imports for sorting
    // (these were used for sort indicators before SortableHeaderV2)
    if (/import\s+.*\bArrowUpDown\b/.test(line)) {
      violations.push({
        file: relativePath,
        line: lineNum,
        rule: 'DIRECT_SORT_ICON',
        detail: 'ArrowUpDown import — use SortableHeaderV2 for sort headers',
        text: line.trim(),
      });
    }

    // Rule 3: No local SortIcon or SortHeader component definitions
    if (/^\s*(const|function)\s+Sort(Icon|Header)\s*[=(]/.test(line)) {
      violations.push({
        file: relativePath,
        line: lineNum,
        rule: 'LOCAL_SORT_COMPONENT',
        detail: 'Local SortIcon/SortHeader component — use SortableHeaderV2 instead',
        text: line.trim(),
      });
    }
  });
}

// Scan V2 directory
const v2Files = collectFiles(V2_DIR);
v2Files.forEach(checkFile);

// Scan BespokeTable in common
const bespokeTablePath = path.join(COMMON_DIR, 'BespokeTable.tsx');
if (fs.existsSync(bespokeTablePath)) {
  checkFile(bespokeTablePath);
}

// Report
if (violations.length === 0) {
  console.log('Table guardrail: All checks passed');
  process.exit(0);
} else {
  console.error(`Table guardrail: ${violations.length} violation(s) found\n`);

  const byRule = {};
  violations.forEach(v => {
    if (!byRule[v.rule]) byRule[v.rule] = [];
    byRule[v.rule].push(v);
  });

  for (const [rule, items] of Object.entries(byRule)) {
    console.error(`--- ${rule} ---`);
    items.forEach(v => {
      console.error(`  ${v.file}:${v.line} — ${v.detail}`);
      console.error(`    ${v.text}`);
    });
    console.error('');
  }

  console.error('Fix these violations or update the exception list in scripts/table-guardrail.js');
  process.exit(1);
}
