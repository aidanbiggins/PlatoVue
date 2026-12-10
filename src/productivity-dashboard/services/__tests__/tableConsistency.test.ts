// Cross-File Table Consistency Tests
// Verifies every V2 table component uses the same Export CSV button,
// section header, th styling, and wrapper patterns.

import * as fs from 'fs';
import * as path from 'path';

// ── Files with Export CSV buttons ──
const EXPORT_BUTTON_FILES = [
  'RecruiterDetailTabV2.tsx',
  'OverviewTabV2.tsx',
  'HMFrictionTabV2.tsx',
  'bottlenecks/BreachTableV2.tsx',
  'SourceEffectivenessTabV2.tsx',
  'table/DataTableV2.tsx',
];

/**
 * Files whose export button is still the hand-rolled class string rather than
 * the controls-kit `Button`. This list only ever shrinks — do not add to it.
 * Empty is the goal state, and it is currently reached.
 */
const LEGACY_EXPORT_BUTTON_FILES: string[] = [];

// ── Files with table section headers ──
const TABLE_HEADER_FILES = [
  'RecruiterDetailTabV2.tsx',
  'OverviewTabV2.tsx',
  'HMFrictionTabV2.tsx',
  'bottlenecks/BreachTableV2.tsx',
  'HiringManagersTabV2.tsx',
  'SourceEffectivenessTabV2.tsx',
];

// ── Files with <table> elements ──
const TABLE_FILES = [
  'RecruiterDetailTabV2.tsx',
  'OverviewTabV2.tsx',
  'HMFrictionTabV2.tsx',
  'HiringManagersTabV2.tsx',
  'capacity/RecruiterWorkloadTableV2.tsx',
  'SourceEffectivenessTabV2.tsx',
];

const V2_DIR = path.resolve(__dirname, '../../components/v2');

function readV2File(relativePath: string): string {
  return fs.readFileSync(path.join(V2_DIR, relativePath), 'utf-8');
}

describe('V2 Table Consistency', () => {

  // ── Export CSV Buttons ──

  describe('EXPORT: Export CSV Button Consistency', () => {
    test.each(EXPORT_BUTTON_FILES)(
      'EXPORT-STD: %s uses standard Export CSV button pattern',
      (file) => {
        const source = readV2File(file);

        // The label is "Export CSV", never a bare "Export" — as JSX text, or
        // as the default of a caller-supplied label.
        const asJsxText = /<[\s\S]*?>\s*Export\s+CSV\s*</.test(source);
        const asDefaultLabel = /'Export CSV'|"Export CSV"/.test(source);
        expect(asJsxText || asDefaultLabel).toBe(true);

        // The shared `Button` from the controls kit owns the padding, radius
        // and 44px target. A file on the legacy list must still carry the exact
        // hand-rolled class string it replaces — a file that has neither is the
        // case this test exists to catch, and it fails.
        const usesControlsKitButton = /<Button\b[\s\S]{0,300}?Export CSV/.test(source);
        if (LEGACY_EXPORT_BUTTON_FILES.includes(file)) {
          expect(source).toContain('px-3 py-2');
          expect(source).toContain('text-xs font-medium rounded-md');
        } else {
          expect(usesControlsKitButton).toBe(true);
        }

        // Must NOT use old patterns
        const oldPatterns = [
          'py-1.5',   // old OverviewTabV2
          'py-1 ',    // old BreachTableV2
          'px-2 py-1', // old BreachTableV2
          'text-sm text-muted-foreground hover:text-foreground border border-border', // old HMFrictionTabV2
        ];

        // Check that export button context doesn't use old patterns
        const exportIdx = source.indexOf('Export CSV');
        if (exportIdx > -1) {
          const buttonContext = source.substring(
            Math.max(0, exportIdx - 300),
            exportIdx + 20,
          );
          for (const pattern of oldPatterns) {
            // Only flag if it appears in the button context, not elsewhere in the file
            if (buttonContext.includes(pattern) && buttonContext.includes('Download')) {
              fail(`${file} export button uses deprecated pattern: "${pattern}"`);
            }
          }
        }
      },
    );

    // The guardrail's own guardrail. Before this, the kit-Button assertion sat
    // inside `if (!usesControlsKitButton)`, so a file using neither the kit
    // Button nor the legacy class string passed silently — the one case the
    // test exists to catch. This proves the predicate rejects that file.
    test('EXPORT-GUARD: a file with neither the kit Button nor the legacy string fails', () => {
      const neither = `
        <button type="button" onClick={onExport} className="text-xs">
          <Download className="w-4 h-4" />
          Export CSV
        </button>`;
      const usesControlsKitButton = /<Button\b[\s\S]{0,300}?Export CSV/.test(neither);
      const usesLegacyString =
        neither.includes('px-3 py-2') &&
        neither.includes('text-xs font-medium rounded-md');
      expect(usesControlsKitButton).toBe(false);
      expect(usesLegacyString).toBe(false);
    });

    test('EXPORT-ICON: every export button uses the one 16px Download icon', () => {
      for (const file of EXPORT_BUTTON_FILES) {
        const source = readV2File(file);
        const exportIdx = source.indexOf('Export CSV');
        expect(exportIdx).toBeGreaterThan(-1);
        const context = source.substring(
          Math.max(0, exportIdx - 300),
          exportIdx + 20,
        );
        // One size: `w-4 h-4`, which is what the kit `Button` renders `icon`
        // at. `icon={Download}` is that same 16px glyph, written shorter.
        expect(context).toMatch(/icon=\{Download\}|Download[\s\S]*?w-4 h-4/);
        // No third size may creep back in beside the label.
        expect(context).not.toMatch(/Download[\s\S]{0,80}?w-3(?:\.5)? h-3(?:\.5)?/);
      }
    });
  });

  // ── Table Section Headers ──

  describe('HEADER: Table Section Header Consistency', () => {
    test.each(TABLE_HEADER_FILES)(
      'HEADER-STD: %s uses text-sm for table section header',
      (file) => {
        const source = readV2File(file);

        // Table section headers should use text-sm, not text-micro
        // Find h3 tags that are table titles
        const h3Matches = source.match(/<h3[^>]*className="[^"]*"[^>]*>/g) || [];
        for (const h3 of h3Matches) {
          // If this h3 is a table/section header (has uppercase), check sizing
          if (/uppercase/.test(h3)) {
            expect(h3).toMatch(/text-sm/);
            expect(h3).not.toMatch(/text-micro/);
          }
        }
      },
    );
  });

  // ── Table th Styling ──

  describe('TH: Table Header Cell Consistency', () => {
    test.each(TABLE_FILES)(
      'TH-STD: %s uses text-caption font-semibold uppercase for th or nested button',
      (file) => {
        const source = readV2File(file);
        const hasTable = /<table/.test(source);
        if (!hasTable) return;

        // Find th elements (exclude <thead matches)
        const thMatches = source.match(/<th\s[^>]*className="[^"]*"/g) || [];
        if (thMatches.length === 0) return;

        for (const th of thMatches) {
          // Skip checkbox-only th headers (they contain no text to style)
          if (/w-10/.test(th) || /checkbox/.test(th)) continue;

          // The standard text styling can be on the th itself OR on a nested button
          // (sortable headers often put styling on a button child)
          const hasStandardOnTh = /text-caption/.test(th) &&
            /font-semibold/.test(th) &&
            /uppercase/.test(th) &&
            /tracking-wider/.test(th);

          if (!hasStandardOnTh) {
            // Check if this th has a nested button with the standard styling
            const thIdx = source.indexOf(th);
            const thBlock = source.substring(thIdx, source.indexOf('</th>', thIdx) + 5);
            const nestedButton = /text-caption\s+font-semibold\s+uppercase\s+tracking-wider/.test(thBlock);
            expect(nestedButton).toBe(true);
          }
        }
      },
    );
  });

  // ── Table Wrapper ──

  describe('WRAP: Table Wrapper Consistency', () => {
    test.each(TABLE_FILES)(
      'WRAP-STD: %s wraps table in overflow-x-auto',
      (file) => {
        const source = readV2File(file);
        const hasTable = /<table/.test(source);
        if (!hasTable) return;

        expect(source).toMatch(/overflow-x-auto[\s\S]*?<table/);
      },
    );
  });
});
