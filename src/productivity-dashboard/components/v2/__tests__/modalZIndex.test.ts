// Modal Z-Index Test — one overlay stack, always above the nav bar.
//
// Overlays now take their z-index from `OVERLAY_Z` in the overlay design
// system (see components/common/overlay/README.md), so a migrated modal has no
// z-index of its own at all. What still has to hold is that nothing paints an
// overlay *below* the nav bar (z-50): `OVERLAY_Z` clears it, and any overlay
// that still hand-rolls `fixed inset-0 z-[…]` must clear it too.

import * as fs from 'fs';
import * as path from 'path';
import { OVERLAY_Z } from '../../common/overlay/overlayConstants';

const COMMAND_CENTER_PATH = path.join(__dirname, '..', 'CommandCenterV2.tsx');
const DATA_DRILL_DOWN_MODAL_PATH = path.join(__dirname, '..', '..', 'common', 'DataDrillDownModal.tsx');

// Extracted modal files (split from CommandCenterV2)
const EXTRACTED_MODAL_PATHS = [
  path.join(__dirname, '..', 'AllActionsModal.tsx'),
  path.join(__dirname, '..', 'ActionDetailModal.tsx'),
];

// Minimum z-index for modals (must be higher than nav bar's z-50)
const MIN_MODAL_Z_INDEX = 1000;
const NAV_BAR_Z_INDEX = 50;

// Regex patterns to find modal overlays (fixed inset-0 with z-index)
const MODAL_OVERLAY_PATTERN = /className="[^"]*fixed\s+inset-0[^"]*z-(\[?\d+\]?|50)[^"]*"/g;
const Z_INDEX_PATTERN = /z-(\[(\d+)\]|50)/;

interface ModalZIndexResult {
  file: string;
  line: number;
  zIndex: number;
  snippet: string;
  isValid: boolean;
}

function extractZIndex(match: string): number {
  const zMatch = match.match(Z_INDEX_PATTERN);
  if (!zMatch) return -1;

  // Handle z-[1000] format
  if (zMatch[2]) {
    return parseInt(zMatch[2], 10);
  }
  // Handle z-50 format
  if (zMatch[1] === '50') {
    return 50;
  }
  return -1;
}

function findModalZIndexInFile(filePath: string): ModalZIndexResult[] {
  const content = fs.readFileSync(filePath, 'utf-8');
  const lines = content.split('\n');
  const results: ModalZIndexResult[] = [];
  const fileName = path.basename(filePath);

  // Search line by line to get line numbers
  lines.forEach((line, index) => {
    const matches = line.matchAll(MODAL_OVERLAY_PATTERN);
    for (const match of matches) {
      const zIndex = extractZIndex(match[0]);
      if (zIndex > 0) {
        results.push({
          file: fileName,
          line: index + 1,
          zIndex,
          snippet: match[0].substring(0, 80) + (match[0].length > 80 ? '...' : ''),
          isValid: zIndex >= MIN_MODAL_Z_INDEX
        });
      }
    }
  });

  return results;
}

describe('Modal Z-Index Tests', () => {
  describe('CommandCenterV2 modals (including extracted files)', () => {
    let modalResults: ModalZIndexResult[];

    beforeAll(() => {
      // Scan CommandCenterV2 + extracted modal files
      modalResults = [
        ...findModalZIndexInFile(COMMAND_CENTER_PATH),
        ...EXTRACTED_MODAL_PATHS.flatMap(p => findModalZIndexInFile(p)),
      ];
    });

    it('should have all modals with z-index >= 1000 (higher than nav bar z-50)', () => {
      const invalidModals = modalResults.filter(m => !m.isValid);

      if (invalidModals.length > 0) {
        const errorDetails = invalidModals.map(m =>
          `  - ${m.file}:${m.line} has z-index ${m.zIndex} (needs z-[${MIN_MODAL_Z_INDEX}] or higher)\n    Snippet: ${m.snippet}`
        ).join('\n');

        // Use expect().toBe() with a descriptive message instead of fail()
        expect(invalidModals.length).toBe(0);
        // If we get here, provide detailed error message
        throw new Error(
          `Found ${invalidModals.length} modal(s) with z-index <= ${NAV_BAR_Z_INDEX}:\n${errorDetails}\n\n` +
          `Nav bar uses z-50. Modals must use z-[1000] or higher to appear above it.`
        );
      }

      // All modals are valid
      expect(invalidModals.length).toBe(0);
    });

    it('should report z-index values for all found modals', () => {
      // This test provides visibility into what was found
      console.log('\nCommandCenterV2 Modal Z-Index Report:');
      console.log('======================================');
      modalResults.forEach(m => {
        const status = m.isValid ? 'PASS' : 'FAIL';
        console.log(`[${status}] ${m.file}:${m.line}: z-index=${m.zIndex}`);
      });
      console.log(`\nTotal: ${modalResults.length} modals found`);
      console.log(`Valid: ${modalResults.filter(m => m.isValid).length}`);
      console.log(`Invalid: ${modalResults.filter(m => !m.isValid).length}`);

      // Always pass - this is informational
      expect(true).toBe(true);
    });
  });

  describe('DataDrillDownModal (used by CommandCenterV2)', () => {
    let modalResults: ModalZIndexResult[];

    beforeAll(() => {
      modalResults = findModalZIndexInFile(DATA_DRILL_DOWN_MODAL_PATH);
    });

    it('should have modal with z-index >= 1000 (higher than nav bar z-50)', () => {
      const invalidModals = modalResults.filter(m => !m.isValid);

      if (invalidModals.length > 0) {
        const errorDetails = invalidModals.map(m =>
          `  - ${m.file}:${m.line} has z-index ${m.zIndex} (needs z-[${MIN_MODAL_Z_INDEX}] or higher)\n    Snippet: ${m.snippet}`
        ).join('\n');

        // Use expect().toBe() with a descriptive message instead of fail()
        expect(invalidModals.length).toBe(0);
        // If we get here, provide detailed error message
        throw new Error(
          `Found ${invalidModals.length} modal(s) with z-index <= ${NAV_BAR_Z_INDEX}:\n${errorDetails}\n\n` +
          `Nav bar uses z-50. Modals must use z-[1000] or higher to appear above it.`
        );
      }

      expect(invalidModals.length).toBe(0);
    });
  });

  describe('Z-Index hierarchy validation', () => {
    it('should document expected z-index hierarchy', () => {
      // This test documents the expected z-index layering
      const hierarchy = [
        { layer: 'Base content', zIndex: 'auto/0' },
        { layer: 'Sticky headers', zIndex: 'z-10' },
        { layer: 'Navigation bar', zIndex: 'z-50' },
        { layer: 'Overlay backdrop', zIndex: `${OVERLAY_Z.backdrop}` },
        { layer: 'Overlay panel', zIndex: `${OVERLAY_Z.panel}` },
        { layer: 'Tooltips', zIndex: 'z-[9999]' },
      ];

      console.log('\nExpected Z-Index Hierarchy:');
      console.log('===========================');
      hierarchy.forEach(h => {
        console.log(`${h.zIndex.padEnd(12)} - ${h.layer}`);
      });

      expect(MIN_MODAL_Z_INDEX).toBeGreaterThan(NAV_BAR_Z_INDEX);
    });

    it('OVERLAY_Z puts every overlay above the nav bar, panel above backdrop', () => {
      expect(OVERLAY_Z.backdrop).toBeGreaterThanOrEqual(MIN_MODAL_Z_INDEX);
      expect(OVERLAY_Z.panel).toBeGreaterThan(OVERLAY_Z.backdrop);
    });
  });

  describe('Migrated overlays carry no z-index of their own', () => {
    it.each(EXTRACTED_MODAL_PATHS)('%s uses the overlay system, not a local z-index', (modalPath) => {
      const content = fs.readFileSync(modalPath, 'utf-8');
      expect(content).toMatch(/Glass(?:Modal|Drawer)/);
      expect(content).not.toMatch(/z-\[\d+\]/);
    });
  });
});
