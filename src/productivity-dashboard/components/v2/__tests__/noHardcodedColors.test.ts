/**
 * No Hardcoded Colors Test
 *
 * Verifies V2 components don't use hardcoded color classes like `text-white`,
 * `text-black`, or `text-gray-900` when they should use semantic tokens.
 *
 * Semantic tokens to use instead:
 * - text-foreground (for primary text)
 * - text-muted-foreground (for secondary text)
 * - text-accent-foreground (for accent text)
 *
 * This ensures proper theming support and accessibility.
 */

import * as fs from 'fs';
import * as path from 'path';

const V2_DIR = path.join(__dirname, '..');

// Hardcoded color classes that should be replaced with semantic tokens
const HARDCODED_COLOR_PATTERNS = [
  'text-white',
  'text-black',
  'text-gray-900',
];

// Build regex to match hardcoded colors in className attributes
// This pattern matches the color classes when used in className strings
const HARDCODED_COLOR_REGEX = new RegExp(
  `\\b(${HARDCODED_COLOR_PATTERNS.join('|')})\\b`,
  'g'
);

interface Violation {
  file: string;
  line: number;
  content: string;
  match: string;
}

/**
 * Check if a line is a comment
 */
function isCommentLine(line: string): boolean {
  const trimmed = line.trim();
  return trimmed.startsWith('//') || trimmed.startsWith('/*') || trimmed.startsWith('*');
}

/**
 * Check if the match is inside a comment on the line
 */
function isInsideComment(line: string, matchIndex: number): boolean {
  // Check for single-line comment before the match
  const commentStart = line.indexOf('//');
  if (commentStart !== -1 && commentStart < matchIndex) {
    return true;
  }

  // Check for block comment start before the match (without end)
  const blockStart = line.indexOf('/*');
  const blockEnd = line.indexOf('*/');
  if (blockStart !== -1 && blockStart < matchIndex) {
    // If block comment doesn't end on this line, or ends after the match
    if (blockEnd === -1 || blockEnd > matchIndex) {
      return true;
    }
  }

  return false;
}

/**
 * Scan a single file for hardcoded color violations
 */
function scanFile(filePath: string): Violation[] {
  const violations: Violation[] = [];
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split('\n');
  const relativePath = path.relative(V2_DIR, filePath);

  lines.forEach((line, index) => {
    const lineNum = index + 1;

    // Skip comment lines entirely
    if (isCommentLine(line)) {
      return;
    }

    // Find all matches of hardcoded colors
    let match;
    HARDCODED_COLOR_REGEX.lastIndex = 0; // Reset regex state

    while ((match = HARDCODED_COLOR_REGEX.exec(line)) !== null) {
      // Skip if match is inside a comment
      if (isInsideComment(line, match.index)) {
        continue;
      }

      violations.push({
        file: relativePath,
        line: lineNum,
        content: line.trim().substring(0, 120),
        match: match[0],
      });
    }
  });

  return violations;
}

/**
 * Recursively get all TypeScript/TSX files in a directory
 */
function getFiles(dir: string): string[] {
  const files: string[] = [];

  if (!fs.existsSync(dir)) {
    return files;
  }

  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);

    if (entry.isDirectory()) {
      // Skip node_modules and __tests__ directories
      if (entry.name !== 'node_modules' && entry.name !== '__tests__') {
        files.push(...getFiles(fullPath));
      }
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name);
      // Include .ts and .tsx files, exclude README.md
      if ((ext === '.ts' || ext === '.tsx') && !entry.name.endsWith('.md')) {
        files.push(fullPath);
      }
    }
  }

  return files;
}

describe('V2 No Hardcoded Colors', () => {
  it('should not use hardcoded color classes like text-white, text-black, or text-gray-900', () => {
    const files = getFiles(V2_DIR);
    const allViolations: Violation[] = [];

    files.forEach((file) => {
      const violations = scanFile(file);
      allViolations.push(...violations);
    });

    if (allViolations.length > 0) {
      const report = allViolations
        .map(
          (v) =>
            `  ${v.file}:${v.line} - Found "${v.match}"\n    > ${v.content}`
        )
        .join('\n\n');

      throw new Error(
        `Found ${allViolations.length} hardcoded color violation(s) in V2 components.\n\n` +
          `Use semantic tokens instead:\n` +
          `  - text-white -> text-foreground or text-accent-foreground\n` +
          `  - text-black -> text-foreground\n` +
          `  - text-gray-900 -> text-foreground or text-muted-foreground\n\n` +
          `Violations:\n${report}`
      );
    }

    // Test passes if no violations found
    expect(allViolations).toHaveLength(0);
  });

  it('should have scanned at least one V2 component file', () => {
    const files = getFiles(V2_DIR);
    expect(files.length).toBeGreaterThan(0);
  });
});
