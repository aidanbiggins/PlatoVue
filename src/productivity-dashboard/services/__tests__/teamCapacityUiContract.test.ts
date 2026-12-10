// Team Capacity UI Contract
//
// The nine TC-UI assertions used to run against `capacity/TeamCapacitySummaryV2`.
// That component was deleted; `capacity/TeamWorkloadSummaryV2` is the surviving
// team-level capacity panel, and it is what the Capacity screen leads with. The
// assertions are ported onto it here so the contract does not lapse.
//
// Two of them changed meaning with the component:
//   - the unit is hours per week (`hrs`/`h`), not the old abstract "WU";
//   - the status vocabulary is the five values `capacityService` can return
//     (critical / overloaded / balanced / available / underutilized), not the
//     old understaffed / balanced / overstaffed triple.
// Both are asserted against the surviving vocabulary, not the dead one.

import * as fs from 'fs';
import * as path from 'path';
import {
  WORKLOAD_STATUS_LABEL,
  WORKLOAD_STATUS_ORDER,
  WORKLOAD_STATUS_TONE,
} from '../../components/v2/workloadStatusTone';

const V2_DIR = path.resolve(__dirname, '../../components/v2');

function readV2File(relativePath: string): string {
  return fs.readFileSync(path.join(V2_DIR, relativePath), 'utf-8');
}

describe('Team Capacity UI Contract', () => {
  const source = readV2File('capacity/TeamWorkloadSummaryV2.tsx');

  // TC-UI-001: the capacity gap is rendered, and carries its unit
  test('TC-UI-001: capacity gap displays with its hours unit', () => {
    expect(source).toMatch(/\bgap\b/);
    expect(source).toMatch(/over capacity/i);
    expect(source).toMatch(/spare capacity/i);
    expect(source).toMatch(/hrs/);
  });

  // TC-UI-002: team demand (workload) is rendered
  test('TC-UI-002: team workload hours are displayed', () => {
    expect(source).toMatch(/totalWorkloadHours/);
  });

  // TC-UI-003: team capacity is rendered
  test('TC-UI-003: team capacity hours are displayed', () => {
    expect(source).toMatch(/totalCapacityHours/);
  });

  // TC-UI-004: utilization is shown as a percentage
  test('TC-UI-004: utilization displayed as percentage', () => {
    expect(source).toMatch(/utilization|Utilization/);
    expect(source).toMatch(/%/);
  });

  // TC-UI-005: every status the model can return has a label. The labels and
  // tones now live in the one status map Capacity and the Rebalancer share,
  // so the panel reads them from there.
  test('TC-UI-005: status labels exist for all states', () => {
    expect(source).toMatch(/WORKLOAD_STATUS_LABEL/);
    expect(source).toMatch(/WORKLOAD_STATUS_TONE/);
    expect([...WORKLOAD_STATUS_ORDER]).toEqual([
      'critical',
      'overloaded',
      'balanced',
      'available',
      'underutilized',
    ]);
    expect(WORKLOAD_STATUS_LABEL).toEqual({
      critical: 'Critical',
      overloaded: 'Overloaded',
      balanced: 'Balanced',
      available: 'Available',
      underutilized: 'Has room',
    });
    // Over capacity is a warning or worse; room to take work is the one good state.
    expect(WORKLOAD_STATUS_TONE.critical).toBe('destructive');
    expect(WORKLOAD_STATUS_TONE.overloaded).toBe('warning');
    expect(WORKLOAD_STATUS_TONE.available).toBe('success');
  });

  // TC-UI-005b: an unknown status renders NA, never a fabricated label
  test('TC-UI-005b: unknown status falls back to NA', () => {
    expect(source).toMatch(/WORKLOAD_STATUS_LABEL\[status\]\s*\?\?\s*NA/);
  });

  // TC-UI-006: semantic status colours, not hard-coded ones
  test('TC-UI-006: uses semantic status colors', () => {
    const hasSemanticColors =
      /text-destructive|text-warning|text-success|bg-destructive|bg-warning|bg-success/.test(
        source,
      );
    expect(hasSemanticColors).toBe(true);
    // No raw hex or Tailwind palette colours.
    expect(source).not.toMatch(/#[0-9a-fA-F]{6}\b/);
    expect(source).not.toMatch(/\b(?:text|bg)-(?:slate|gray|zinc|red|green|blue)-\d{3}\b/);
  });

  // TC-UI-007: metric values line up column-wise
  test('TC-UI-007: metric values use tabular figures', () => {
    expect(source).toMatch(/tabular-nums|font-mono/);
  });

  // TC-UI-008: no Bootstrap icons
  test('TC-UI-008: no Bootstrap icons', () => {
    expect(source).not.toMatch(/bi bi-/);
  });

  // TC-UI-009: no legacy colour tokens
  test('TC-UI-009: no legacy color tokens', () => {
    expect(source).not.toMatch(/\btext-good\b/);
    expect(source).not.toMatch(/\btext-bad\b/);
    expect(source).not.toMatch(/\btext-warn\b(?!ing)/);
    expect(source).not.toMatch(/\bbg-good\b/);
    expect(source).not.toMatch(/\bbg-bad\b/);
    expect(source).not.toMatch(/\bbg-warn\b(?!ing)/);
  });
});
