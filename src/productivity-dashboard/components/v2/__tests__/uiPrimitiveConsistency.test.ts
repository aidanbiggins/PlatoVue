/**
 * V2 UI Primitive Consistency Test (Phase A: Report-Only)
 *
 * Scans all V2 component files for banned UI patterns including:
 * - Legacy color tokens (text-good/bad/warn, bg-good/bad/warn)
 * - Bootstrap icon classes (bi bi-)
 * - Banned HTML tags (<h6)
 * - Legacy CSS classes (stat-label, stat-value)
 *
 * Phase A is report-only: violations are logged but do not fail the test.
 * Phase B will enforce these as hard failures.
 */

import * as fs from 'fs';
import * as path from 'path';

const V2_DIR = path.join(__dirname, '..');

// ── Types ──

interface Violation {
  file: string;
  line: number;
  content: string;
  match: string;
  pattern: string;
}

// ── Comment detection ──

function isCommentLine(line: string): boolean {
  const trimmed = line.trim();
  return (
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*')
  );
}

function isInsideComment(line: string, matchIndex: number): boolean {
  const commentStart = line.indexOf('//');
  if (commentStart !== -1 && commentStart < matchIndex) {
    return true;
  }

  const blockStart = line.indexOf('/*');
  const blockEnd = line.indexOf('*/');
  if (blockStart !== -1 && blockStart < matchIndex) {
    if (blockEnd === -1 || blockEnd > matchIndex) {
      return true;
    }
  }

  return false;
}

// ── File scanning ──

function getFiles(dir: string): string[] {
  const files: string[] = [];

  if (!fs.existsSync(dir)) {
    return files;
  }

  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules' && entry.name !== '__tests__') {
        files.push(...getFiles(fullPath));
      }
    } else if (entry.isFile()) {
      if (path.extname(entry.name) === '.tsx') {
        files.push(fullPath);
      }
    }
  }

  return files;
}

// ── Pattern scanning ──

interface BannedPattern {
  regex: RegExp;
  label: string;
  replacement: string;
}

function scanForPatterns(
  files: string[],
  patterns: BannedPattern[]
): Violation[] {
  const violations: Violation[] = [];

  for (const filePath of files) {
    const content = fs.readFileSync(filePath, 'utf8');
    const lines = content.split('\n');
    const relativePath = path.relative(V2_DIR, filePath);

    lines.forEach((line, index) => {
      const lineNum = index + 1;

      if (isCommentLine(line)) {
        return;
      }

      for (const pattern of patterns) {
        pattern.regex.lastIndex = 0;
        let match;

        while ((match = pattern.regex.exec(line)) !== null) {
          if (isInsideComment(line, match.index)) {
            continue;
          }

          violations.push({
            file: relativePath,
            line: lineNum,
            content: line.trim().substring(0, 120),
            match: match[0],
            pattern: pattern.label,
          });
        }
      }
    });
  }

  return violations;
}

function reportViolations(category: string, violations: Violation[]): void {
  if (violations.length === 0) {
    console.log(`[${category}] No violations found.`);
    return;
  }

  console.warn(
    `\n[${category}] Found ${violations.length} violation(s):\n`
  );

  for (const v of violations) {
    console.warn(
      `  ${v.file}:${v.line} - "${v.match}" (${v.pattern})\n    > ${v.content}`
    );
  }

  console.warn('');
}

// ── Tests ──

describe('V2 UI Primitive Consistency (Phase A: Report-Only)', () => {
  let v2Files: string[];

  beforeAll(() => {
    v2Files = getFiles(V2_DIR);
  });

  test('should scan all V2 component files', () => {
    // Verify we are scanning a meaningful number of files
    expect(v2Files.length).toBeGreaterThanOrEqual(10);
    console.log(`Scanning ${v2Files.length} V2 .tsx files.`);
  });

  test('REPORT: legacy color tokens', () => {
    // Banned: text-good, text-bad, text-warn (but NOT text-warning)
    // Banned: bg-good, bg-bad, bg-warn (but NOT bg-warning)
    const patterns: BannedPattern[] = [
      {
        regex: /\btext-good\b/g,
        label: 'text-good',
        replacement: 'text-success',
      },
      {
        regex: /\btext-bad\b/g,
        label: 'text-bad',
        replacement: 'text-destructive',
      },
      {
        // Match text-warn but NOT text-warning
        regex: /\btext-warn\b(?!ing)/g,
        label: 'text-warn',
        replacement: 'text-warning',
      },
      {
        regex: /\bbg-good\b/g,
        label: 'bg-good',
        replacement: 'bg-success',
      },
      {
        regex: /\bbg-bad\b/g,
        label: 'bg-bad',
        replacement: 'bg-destructive',
      },
      {
        // Match bg-warn but NOT bg-warning
        regex: /\bbg-warn\b(?!ing)/g,
        label: 'bg-warn',
        replacement: 'bg-warning',
      },
    ];

    const violations = scanForPatterns(v2Files, patterns);
    reportViolations('Legacy Color Tokens', violations);

    // Phase A: report only, do not fail
    console.log(
      `Legacy color token violations: ${violations.length} (report-only, not failing)`
    );
  });

  test('REPORT: Bootstrap icons', () => {
    const patterns: BannedPattern[] = [
      {
        regex: /\bbi bi-[\w-]+/g,
        label: 'Bootstrap icon (bi bi-*)',
        replacement: 'lucide-react icon component',
      },
    ];

    const violations = scanForPatterns(v2Files, patterns);
    reportViolations('Bootstrap Icons', violations);

    console.log(
      `Bootstrap icon violations: ${violations.length} (report-only, not failing)`
    );
  });

  test('REPORT: banned HTML tags', () => {
    const patterns: BannedPattern[] = [
      {
        regex: /<h6[\s>]/g,
        label: '<h6> tag',
        replacement: '<h3> or heading component',
      },
    ];

    const violations = scanForPatterns(v2Files, patterns);
    reportViolations('Banned HTML Tags', violations);

    console.log(
      `Banned HTML tag violations: ${violations.length} (report-only, not failing)`
    );
  });

  test('REPORT: legacy CSS classes', () => {
    const patterns: BannedPattern[] = [
      {
        regex: /\bstat-label\b/g,
        label: 'stat-label (legacy CSS class)',
        replacement: 'Tailwind utility classes',
      },
      {
        regex: /\bstat-value\b/g,
        label: 'stat-value (legacy CSS class)',
        replacement: 'Tailwind utility classes',
      },
    ];

    const violations = scanForPatterns(v2Files, patterns);
    reportViolations('Legacy CSS Classes', violations);

    console.log(
      `Legacy CSS class violations: ${violations.length} (report-only, not failing)`
    );
  });

  test('violation count summary for tracking', () => {
    const allPatterns: BannedPattern[] = [
      { regex: /\btext-good\b/g, label: 'text-good', replacement: '' },
      { regex: /\btext-bad\b/g, label: 'text-bad', replacement: '' },
      { regex: /\btext-warn\b(?!ing)/g, label: 'text-warn', replacement: '' },
      { regex: /\bbg-good\b/g, label: 'bg-good', replacement: '' },
      { regex: /\bbg-bad\b/g, label: 'bg-bad', replacement: '' },
      { regex: /\bbg-warn\b(?!ing)/g, label: 'bg-warn', replacement: '' },
      { regex: /\bbi bi-[\w-]+/g, label: 'Bootstrap icon', replacement: '' },
      { regex: /<h6[\s>]/g, label: '<h6> tag', replacement: '' },
      { regex: /\bstat-label\b/g, label: 'stat-label', replacement: '' },
      { regex: /\bstat-value\b/g, label: 'stat-value', replacement: '' },
    ];

    const violations = scanForPatterns(v2Files, allPatterns);

    // Group by pattern for summary
    const counts: Record<string, number> = {};
    for (const v of violations) {
      counts[v.pattern] = (counts[v.pattern] || 0) + 1;
    }

    console.log('\n=== UI Primitive Violation Summary ===');
    console.log(`Total violations: ${violations.length}`);
    console.log(`Files scanned: ${v2Files.length}`);
    for (const [pattern, count] of Object.entries(counts).sort(
      (a, b) => b[1] - a[1]
    )) {
      console.log(`  ${pattern}: ${count}`);
    }
    console.log('=====================================\n');

    // Phase A: always pass, just store the count
    expect(violations.length).toBeGreaterThanOrEqual(0);
  });
});
