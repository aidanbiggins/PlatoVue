#!/usr/bin/env node
/**
 * Circular Dependency Audit Script
 *
 * Uses madge to detect circular imports in the TypeScript source tree.
 * Follows the same pattern as legacy-audit.js and ui-style-audit.js.
 *
 * Usage: node scripts/circular-dependency-audit.js
 * Exit codes:
 *   0 - No circular dependencies (or only allowed cycles)
 *   1 - Unallowed circular dependencies found
 */

const madge = require('madge');
const path = require('path');

const SRC_DIR = path.join(__dirname, '../src/productivity-dashboard');
const TSCONFIG = path.join(__dirname, '../tsconfig.json');

// Add known-intentional cycles here as sorted, '→'-joined strings.
// Example: 'services/foo.ts→services/bar.ts'
const ALLOWED_CYCLES = new Set([
  // Extracted hooks ↔ parent context (Phase 1 refactoring: hooks import DashboardState type)
  'hooks/useDashboardContext.tsx→hooks/useDataLifecycle.ts',
  'hooks/useDashboardContext.tsx→hooks/useEventGeneration.ts',
  'hooks/useDashboardContext.tsx→hooks/useLoadingOperations.ts',
  'hooks/useDashboardContext.tsx→hooks/useMetricsCalculation.ts',
  // Scenario engine ↔ individual scenario implementations
  'services/scenarioEngine.ts→services/scenarios/hiringFreezeScenario.ts',
  'services/scenarioEngine.ts→services/scenarios/recruiterLeavesScenario.ts',
  'services/scenarioEngine.ts→services/scenarios/spinUpTeamScenario.ts',
  // Capacity penalty model ↔ probabilistic engine
  'services/capacityPenaltyModel.ts→services/probabilisticEngine.ts',
]);

function formatCycle(cycle) {
  return cycle.join(' → ') + ' → ' + cycle[0];
}

function cycleKey(cycle) {
  return [...cycle].sort().join('→');
}

async function main() {
  console.log('Circular Dependency Audit');
  console.log('========================');
  console.log(`Scanning: ${SRC_DIR}\n`);

  const result = await madge(SRC_DIR, {
    fileExtensions: ['ts', 'tsx'],
    tsConfig: TSCONFIG,
    detectiveOptions: { ts: { skipTypeImports: true }, tsx: { skipTypeImports: true } },
  });

  const cycles = result.circular();

  if (cycles.length === 0) {
    console.log('No circular dependencies found.');
    process.exit(0);
  }

  const violations = [];
  const allowed = [];

  for (const cycle of cycles) {
    const key = cycleKey(cycle);
    if (ALLOWED_CYCLES.has(key)) {
      allowed.push(cycle);
    } else {
      violations.push(cycle);
    }
  }

  if (allowed.length > 0) {
    console.log(`Allowed cycles (${allowed.length}):`);
    for (const cycle of allowed) {
      console.log(`  [OK] ${formatCycle(cycle)}`);
    }
    console.log();
  }

  if (violations.length > 0) {
    console.log(`VIOLATIONS (${violations.length}):`);
    for (const cycle of violations) {
      console.log(`  [FAIL] ${formatCycle(cycle)}`);
    }
    console.log(`\nTo allow an intentional cycle, add its key to ALLOWED_CYCLES in this script.`);
    process.exit(1);
  }

  console.log('All cycles are in the allowed list.');
  process.exit(0);
}

main().catch((err) => {
  console.error('Audit failed:', err.message);
  process.exit(1);
});
