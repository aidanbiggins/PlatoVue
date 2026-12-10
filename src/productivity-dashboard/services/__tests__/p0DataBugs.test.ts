// P0 Data Bug Reproducing Tests
// Tests for 3 P0 bugs from UI/UX audit: stalled req denominator,
// confidence explanation clamping, and quality display rounding.

import fs from 'fs';
import path from 'path';

// ── Bug 1: Stalled Reqs KPI uses unfiltered denominator ──

describe('Bug 1: Stalled Reqs KPI denominator must use filtered reqs', () => {
  // Data computations extracted to useCommandCenterData hook
  const hookPath = path.resolve(
    __dirname,
    '../../hooks/useCommandCenterData.ts',
  );
  // KPI definitions (including stalled helpText) live in commandCenterHelpers.ts
  const helpersPath = path.resolve(
    __dirname,
    '../../components/v2/commandCenterHelpers.ts',
  );
  let hookSource: string;
  let helpersSource: string;

  beforeAll(() => {
    hookSource = fs.readFileSync(hookPath, 'utf-8');
    helpersSource = fs.readFileSync(helpersPath, 'utf-8');
  });

  test('openReqCount uses filteredRequisitions, not dataStore.requisitions', () => {
    // Extract the openReqCount useMemo block
    // The count is the length of the ids it opens (openOrHoldReqIds).
    expect(hookSource).toMatch(/const openReqCount = openOrHoldReqIds\.length;/);
    const openReqCountMatch = hookSource.match(
      /const openOrHoldReqIds = useMemo\(\s*\(\) =>\s*([\s\S]*?),\s*\[([^\]]*)\]\s*\)/
    );
    expect(openReqCountMatch).not.toBeNull();

    const [, body, deps] = openReqCountMatch!;

    // The body must reference filteredRequisitions, not dataStore.requisitions
    expect(body).toContain('filteredRequisitions');
    expect(body).not.toContain('dataStore.requisitions');

    // The dependency array must reference filteredRequisitions
    expect(deps).toContain('filteredRequisitions');
    expect(deps).not.toContain('dataStore.requisitions');
  });

  test('Stalled Reqs helpText states the bounded band, not "14+ days"', () => {
    // The stalled KPI helpText must describe the bounded band (zombies are
    // 30+ and are a separate category). It reads the shared rule Overview
    // uses too: "14–29 days; 30+ is a zombie".
    const stalledBlock = helpersSource.match(/id:\s*'stalled'[\s\S]*?helpText:\s*`([^`]*)`/);
    expect(stalledBlock).not.toBeNull();

    const helpText = stalledBlock![1];
    expect(helpText).toContain('stalledRule()');
    expect(helpText).not.toContain('14+');
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { stalledRule } = require('../../components/v2/commandCenterHelpers');
    expect(stalledRule()).toBe('14–29 days; 30+ is a zombie');
  });
});

// ── Bug 3: "Needs attention" display rounds 79.5% → "80%" (panel moved from Quality to Offers) ──

describe('Bug 3: RecruiterRow must floor acceptance rate, not round', () => {
  const qualityPath = path.resolve(
    __dirname,
    '../../components/v2/OfferAcceptanceBreakdownV2.tsx',
  );
  let source: string;

  beforeAll(() => {
    source = fs.readFileSync(qualityPath, 'utf-8');
  });

  test('RecruiterRow uses Math.floor for rate display, not toFixed(0)', () => {
    // Find the rate display in RecruiterRow
    // It should use Math.floor(rate) not rate.toFixed(0)
    const rateDisplayMatch = source.match(
      /acceptRate\s*!==\s*null\s*\?\s*`\$\{([^}]+)\}%`/
    );
    expect(rateDisplayMatch).not.toBeNull();

    const displayExpr = rateDisplayMatch![1];
    expect(displayExpr).toContain('Math.floor');
    expect(displayExpr).not.toContain('toFixed');
  });

  test('Floor rounding: 79.5% must display as "79%", not "80%"', () => {
    // Simulate the display logic: acceptRate is 0-1 ratio, rate = acceptRate * 100
    const acceptRate = 0.795;
    const rate = acceptRate * 100;

    // Bug: toFixed(0) rounds 79.5 → "80"
    const buggyDisplay = `${rate.toFixed(0)}%`;
    expect(buggyDisplay).toBe('80%'); // This is the bug behavior

    // Fix: Math.floor keeps 79.5 → 79
    const fixedDisplay = `${Math.floor(rate)}%`;
    expect(fixedDisplay).toBe('79%'); // This is correct
  });

  test('Floor rounding: rates at exact thresholds display correctly', () => {
    const cases = [
      { acceptRate: 0.80, expectedDisplay: '80%', shouldBeNeedsAttention: false },
      { acceptRate: 0.795, expectedDisplay: '79%', shouldBeNeedsAttention: true },
      { acceptRate: 0.805, expectedDisplay: '80%', shouldBeNeedsAttention: false },
      { acceptRate: 0.60, expectedDisplay: '60%', shouldBeNeedsAttention: true },
      { acceptRate: 0.995, expectedDisplay: '99%', shouldBeNeedsAttention: false },
    ];

    const HEALTHY_THRESHOLD = 0.80;

    for (const { acceptRate, expectedDisplay, shouldBeNeedsAttention } of cases) {
      const rate = acceptRate * 100;
      const display = `${Math.floor(rate)}%`;
      const isNeedsAttention = acceptRate < HEALTHY_THRESHOLD;

      expect(display).toBe(expectedDisplay);
      expect(isNeedsAttention).toBe(shouldBeNeedsAttention);

      // Critical invariant: if a recruiter is in "Needs attention",
      // their displayed % must be visually below 80%
      if (isNeedsAttention) {
        expect(Math.floor(rate)).toBeLessThan(80);
      }
    }
  });
});
