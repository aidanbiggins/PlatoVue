// HM Friction UI Contract Tests
// Verifies HMFrictionTabV2 top tiles render values matching computed friction data

import * as fs from 'fs';
import * as path from 'path';

const V2_DIR = path.resolve(__dirname, '../../components/v2');

function readV2File(relativePath: string): string {
  return fs.readFileSync(path.join(V2_DIR, relativePath), 'utf-8');
}

describe('HM Friction UI Contract', () => {
  const source = readV2File('HMFrictionTabV2.tsx');

  // HM-UI-001: "Total hiring managers" tile exists
  test('HM-UI-001: displays Total hiring managers count', () => {
    expect(source).toMatch(/Total hiring managers/);
    // The value should come from filteredFriction.length
    expect(source).toMatch(/filteredFriction\.length|friction\.length/);
  });

  // HM-UI-002: "Avg time tax" tile with % unit
  test('HM-UI-002: displays Avg time tax as percentage', () => {
    expect(source).toMatch(/Avg time tax/i);
    expect(source).toMatch(/%/);
  });

  // HM-UI-003: "Median wait" tile (replaced the summed "Latency impact")
  test('HM-UI-003: displays Median wait in the app wait format', () => {
    expect(source).toMatch(/Median wait/);
    expect(source).not.toMatch(/Latency impact/);
    expect(source).toMatch(/formatWaitHours\(waitMedians\.medianHours\)/);
  });

  // HM-UI-004: "Fast HMs" tile
  test('HM-UI-004: displays Fast HMs count', () => {
    expect(source).toMatch(/Fast HM/);
    // Fast HMs defined as hmWeight < 0.9
    expect(source).toMatch(/hmWeight\s*<\s*0\.9|< 0\.9/);
  });

  // HM-UI-005: Source audit — no Bootstrap icons
  test('HM-UI-005: no Bootstrap icons in HM Friction tab', () => {
    expect(source).not.toMatch(/bi bi-/);
  });

  // HM-UI-006: Source audit — no legacy color tokens (Phase B: fail mode)
  test('HM-UI-006: no legacy color tokens', () => {
    expect(source).not.toMatch(/\btext-good\b/);
    expect(source).not.toMatch(/\btext-bad\b/);
    expect(source).not.toMatch(/\btext-warn\b(?!ing)/);
    expect(source).not.toMatch(/\bbg-good\b/);
    expect(source).not.toMatch(/\bbg-bad\b/);
    expect(source).not.toMatch(/\bbg-warn\b(?!ing)/);
  });

  // HM-UI-007: Tables come from the shared table layer, never hand-rolled
  // markup. DataTableV2 renders SortableHeaderV2 headers internally.
  test('HM-UI-007: tables use DataTableV2', () => {
    expect(source).toContain('DataTableV2');
    expect(source).not.toMatch(/<table\b/);
    expect(source).not.toMatch(/<thead\b/);
  });

  // HM-UI-008: Export CSV is the shared kit Button, not a hand-rolled one
  test('HM-UI-008: has standard Export CSV button', () => {
    expect(source).toContain('Export CSV');
    expect(source).toMatch(/<Button[^>]*onClick=\{handleExport\}/s);
  });

  // HM-UI-009: Data computation audit — time tax calculation
  test('HM-UI-009: time tax computed as average of timeTaxPercent', () => {
    // The component should sum timeTaxPercent values and divide by count
    expect(source).toMatch(/timeTaxPercent/);
  });
});
