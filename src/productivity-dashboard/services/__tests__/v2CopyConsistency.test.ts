// V2 copy consistency
//
// Two rules the screens kept drifting on, asserted over the source so a new
// screen cannot reintroduce the drift:
//
//   1. Empty-state and no-data titles are Sentence case. "No Data Loaded" and
//      "No data loaded" both shipped, in the same product, three times each.
//      Sentence case is the majority and matches CLAUDE.md's tone.
//   2. The copy-to-clipboard button says "Copy" / "Copied" — one string set,
//      no exclamation. (`_legacy` is out of scope and not scanned.)

import * as fs from 'fs';
import * as path from 'path';

const V2_DIR = path.resolve(__dirname, '../../components/v2');

function walk(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      walk(full, acc);
    } else if (entry.name.endsWith('.tsx')) {
      acc.push(full);
    }
  }
  return acc;
}

const V2_FILES = walk(V2_DIR);

/**
 * Words that keep their capital anywhere in a title: product and tab names,
 * and the vendors we integrate with. Everything else is lower case after the
 * first word.
 */
const PROPER_NOUNS = new Set([
  'PlatoVue',
  'Greenhouse',
  'On-Track',
  'CSV',
  'ATS',
  'AI',
  'HM',
  'SLA',
  'PII',
]);

/**
 * Whole titles that are the product's own names for things, not sentences.
 * Keep this list short — a screen name, never a description.
 */
const PROPER_TITLES = new Set(['On-Track Plan']);

/** `<EmptyStateTitle>…</EmptyStateTitle>` with a plain string inside. */
const LITERAL_TITLE =
  /<(EmptyStateTitle|NoDataTitle)(?:\s[^>]*)?>\s*([A-Za-z][^<>{}]*?)\s*<\/\1>/g;

describe('V2 copy consistency', () => {
  test('COPY-CASE: empty-state titles are Sentence case', () => {
    const offenders: string[] = [];

    for (const file of V2_FILES) {
      const source = fs.readFileSync(file, 'utf-8');
      for (const match of source.matchAll(LITERAL_TITLE)) {
        const title = match[2];
        if (PROPER_TITLES.has(title)) continue;
        const words = title.split(/\s+/).slice(1);
        const capitalised = words.filter(
          (word) =>
            /^[A-Z]/.test(word) &&
            !PROPER_NOUNS.has(word.replace(/[^A-Za-z-]/g, '')),
        );
        if (capitalised.length > 0) {
          offenders.push(`${path.relative(V2_DIR, file)}: "${title}"`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  test('COPY-CLIPBOARD: one copy-button string set, no exclamation', () => {
    const offenders: string[] = [];

    for (const file of V2_FILES) {
      const source = fs.readFileSync(file, 'utf-8');
      if (/Copy to Clipboard/.test(source)) {
        offenders.push(`${path.relative(V2_DIR, file)}: "Copy to Clipboard"`);
      }
      if (/'Copied!'|"Copied!"|>\s*Copied!\s*</.test(source)) {
        offenders.push(`${path.relative(V2_DIR, file)}: "Copied!"`);
      }
    }

    expect(offenders).toEqual([]);
  });
});
