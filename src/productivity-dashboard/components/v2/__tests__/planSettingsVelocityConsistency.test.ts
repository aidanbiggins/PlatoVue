/**
 * Screen-consistency guardrail for the Plan (Scenarios, On-Track Plan),
 * Settings and Velocity Insights screens.
 *
 * Wave 3 brought these files onto the shared control/overlay/typography kits.
 * This test locks the result in: it is a hard failure, not a report, so a
 * regression shows up in CI rather than in the next audit.
 *
 * Scope is an explicit file list — the rest of `components/v2` is covered by
 * the report-only `uiPrimitiveConsistency` scan until it is migrated too.
 */

import * as fs from 'fs';
import * as path from 'path';

const V2_DIR = path.join(__dirname, '..');

/** Directories whose every .tsx file is in scope. */
const SCOPED_DIRS = ['scenarios', 'on-track-plan', 'velocity-insights'];

/** Individual files in scope (Settings screens). */
const SCOPED_FILES = [
  'AiSettingsTabV2.tsx',
  'OrgSettingsTabV2.tsx',
  'SlaSettingsTabV2.tsx',
  'ColumnMappingSettingsV2.tsx',
  'StageMappingSettingsV2.tsx',
  'StatusMappingSettingsV2.tsx',
  'DataMaskingSettingsV2.tsx',
  'PrivacyPolicyTab.tsx',
  'GreenhouseIntegrationSettings.tsx',
  'GreenhouseOnboardingScreen.tsx',
  'PilotAnalyticsV2.tsx',
  'ImportSummaryCard.tsx',
];

interface Violation {
  file: string;
  line: number;
  match: string;
  content: string;
}

function collectTsx(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__' && entry.name !== 'node_modules') {
        out.push(...collectTsx(full));
      }
    } else if (entry.isFile() && path.extname(entry.name) === '.tsx') {
      out.push(full);
    }
  }
  return out;
}

function scopedFiles(): string[] {
  const files = SCOPED_DIRS.flatMap((d) => collectTsx(path.join(V2_DIR, d)));
  for (const f of SCOPED_FILES) {
    const full = path.join(V2_DIR, f);
    if (fs.existsSync(full)) files.push(full);
  }
  return files;
}

/** Strips `//` line comments and whole-line block-comment bodies. */
function codeLines(content: string): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  let inBlock = false;
  content.split('\n').forEach((raw, i) => {
    let text = raw;
    if (inBlock) {
      const end = text.indexOf('*/');
      if (end === -1) return;
      text = text.slice(end + 2);
      inBlock = false;
    }
    const blockStart = text.indexOf('/*');
    if (blockStart !== -1) {
      const end = text.indexOf('*/', blockStart + 2);
      if (end === -1) {
        inBlock = true;
        text = text.slice(0, blockStart);
      } else {
        text = text.slice(0, blockStart) + text.slice(end + 2);
      }
    }
    const lineComment = text.indexOf('//');
    if (lineComment !== -1) text = text.slice(0, lineComment);
    if (text.trim()) out.push({ line: i + 1, text });
  });
  return out;
}

function scan(regex: RegExp): Violation[] {
  const violations: Violation[] = [];
  for (const file of scopedFiles()) {
    const rel = path.relative(V2_DIR, file);
    for (const { line, text } of codeLines(fs.readFileSync(file, 'utf8'))) {
      regex.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(text)) !== null) {
        violations.push({ file: rel, line, match: m[0], content: text.trim().slice(0, 140) });
        if (!regex.global) break;
      }
    }
  }
  return violations;
}

function format(violations: Violation[]): string {
  return violations.map((v) => `  ${v.file}:${v.line} — "${v.match}"\n    > ${v.content}`).join('\n');
}

describe('Plan / Settings / Velocity screen consistency', () => {
  it('scans a meaningful number of files', () => {
    expect(scopedFiles().length).toBeGreaterThanOrEqual(35);
  });

  it('uses no transition-all (transition only what moves)', () => {
    const v = scan(/\btransition-all\b/g);
    expect(v.length === 0 ? '' : `\n${format(v)}\n`).toBe('');
  });

  it('uses no arbitrary font sizes — the text-* scale only', () => {
    const v = scan(/\btext-\[\d+(?:px|rem)\]/g);
    expect(v.length === 0 ? '' : `\n${format(v)}\n`).toBe('');
  });

  it('uses no ad-hoc heading tags — HeadingsV2 only', () => {
    // A raw <h1>–<h6> in JSX. HeadingsV2 owns every heading on these screens.
    const v = scan(/<h[1-6](?=[\s/>])/g);
    expect(v.length === 0 ? '' : `\n${format(v)}\n`).toBe('');
  });

  it('uses no browser alert() or confirm() — ConfirmDialog or an inline message', () => {
    const v = scan(/(?:^|[^.\w])(?:window\.)?(?:alert|confirm)\s*\(/g);
    expect(v.length === 0 ? '' : `\n${format(v)}\n`).toBe('');
  });

  it("renders unknown values as NA, never the literal 'N/A'", () => {
    const v = scan(/['"`]N\/A['"`]/g);
    expect(v.length === 0 ? '' : `\n${format(v)}\n`).toBe('');
  });

  it('uses no overlay-range z-index literals — OVERLAY_Z owns the stack', () => {
    // z-[5] on a chart marker inside a relative container is fine; anything
    // in the overlay range (>= 50) must come from OVERLAY_Z.
    const v = scan(/\bz-\[(\d{2,})\]/g).filter((x) => {
      const n = Number(x.match.replace(/\D/g, ''));
      return n >= 50;
    });
    expect(v.length === 0 ? '' : `\n${format(v)}\n`).toBe('');
  });

  it('uses no forbidden Tailwind tokens', () => {
    const v = scan(/\b(?:bg-bg-surface|border-glass-border|text-bg-base|bg-accent-hover|shadow-glass-elevated)\b/g);
    expect(v.length === 0 ? '' : `\n${format(v)}\n`).toBe('');
  });

  it('uses no raw palette colours — semantic tokens only', () => {
    const v = scan(/\b(?:bg|text|border)-(?:slate|gray|zinc|neutral|stone)-\d{2,3}\b/g);
    expect(v.length === 0 ? '' : `\n${format(v)}\n`).toBe('');
  });
});
