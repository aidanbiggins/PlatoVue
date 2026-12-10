#!/usr/bin/env node
/**
 * Service Boundary Audit
 *
 * Enforces the architectural rule: components → hooks → services.
 * Components should NOT import directly from services/ — they should
 * go through custom hooks in hooks/.
 *
 * Exceptions (allowlisted):
 *   - Type-only imports (import type { ... })
 *   - Pure utility imports (normalizeStage, chart theme constants)
 *   - Existing violations (tracked below, should shrink over time)
 *
 * Mode: warn (exit 0) — prints report but does not block CI.
 * Set STRICT=1 env var to fail on new violations.
 *
 * Usage:
 *   node scripts/service-boundary-audit.js
 */

const fs = require('fs');
const path = require('path');

const V2_DIR = path.join(__dirname, '..', 'src', 'productivity-dashboard', 'components', 'v2');

// Files with known service imports (baseline — should only shrink).
// Key: filename relative to v2/, Value: count of allowed service imports.
// Calibrated 2026-02-08 from actual scan. Only shrink these numbers.
const BASELINE = {
  'CommandCenterV2.tsx': 5,
  'AppLayoutV2.tsx': 1,
  'AskPlatoVueV2.tsx': 3,
  'DiagnoseTabV2.tsx': 2,
  'PlanTabV2.tsx': 2,
  'HiringManagersTabV2.tsx': 2,
  'PipelineBenchmarksTab.tsx': 1,
  'OverviewTabV2.tsx': 1,
  'RecruiterDetailTabV2.tsx': 1,
  'DataHealthTabV2.tsx': 1,
  'HMFrictionTabV2.tsx': 1,
  'bottlenecks/BottlenecksTabV2.tsx': 1,
  'scenarios/ScenarioLibraryTabV2.tsx': 2,
  'forecasting/ForecastingTabV2.tsx': 1,
  'forecasting/RoleHealthDashboard.tsx': 3,
  'forecasting/ForecastingWizard.tsx': 1,
  'forecasting/CalibrationCardV2.tsx': 1,
  'forecasting/ReqHealthDrawerV2.tsx': 1,
  'forecasting/OracleConfidenceWidgetV2.tsx': 1,
  'forecasting/oracleTypes.ts': 1,
  'velocity-insights/VelocityInsightsTabV2.tsx': 2,
  'velocity-insights/VelocityCopilotPanelV2.tsx': 1,
  'capacity/CapacityTabV2.tsx': 3,
  'capacity-rebalancer/CapacityRebalancerTabV2.tsx': 4,
  'scenarios/actions/GenerateActionPlanButtonV2.tsx': 1,
  'commandCenterHelpers.ts': 1,
};

// Patterns that are NOT violations
const TYPE_ONLY_RE = /^\s*import\s+type\s+\{/;
const PURE_UTILITIES = [
  'normalizeStage',
  'CHART_TOOLTIP_STYLE',
  'CHART_AXIS_PROPS',
  'CHART_GRID_PROPS',
  'chartTheme',
  'shrinkRate',
  'calculateConfidence',
  'detectStageTimingCapability',
  'responseHasActionableContent',
  'collectKeyPaths',
];

// Matches imports from services paths
const SERVICE_IMPORT_RE = /^\s*import\s+.*\s+from\s+['"](?:\.\.\/)+services(?:\/[^'"]*)?['"]/;

function scanFile(filePath) {
  const source = fs.readFileSync(filePath, 'utf-8');
  const lines = source.split('\n');
  const violations = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!SERVICE_IMPORT_RE.test(line)) continue;
    if (TYPE_ONLY_RE.test(line)) continue;

    // Check if it's a pure utility import
    const isPureUtility = PURE_UTILITIES.some(util => line.includes(util));
    if (isPureUtility) continue;

    violations.push({ line: i + 1, text: line.trim() });
  }

  return violations;
}

function walkDir(dir, base) {
  const results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkDir(fullPath, base));
    } else if (entry.isFile() && (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts'))) {
      // Skip test files and type definition files
      if (entry.name.includes('.test.') || entry.name.includes('.d.ts')) continue;
      results.push({ fullPath, relativePath: path.relative(base, fullPath) });
    }
  }

  return results;
}

// Main
const files = walkDir(V2_DIR, V2_DIR);
let totalViolations = 0;
let newViolations = 0;
const report = [];

for (const { fullPath, relativePath } of files) {
  const violations = scanFile(fullPath);
  if (violations.length === 0) continue;

  totalViolations += violations.length;
  const baselineCount = BASELINE[relativePath] ?? 0;

  if (violations.length > baselineCount) {
    const delta = violations.length - baselineCount;
    newViolations += delta;
    report.push({ file: relativePath, count: violations.length, baseline: baselineCount, delta, violations });
  } else if (violations.length < baselineCount) {
    // Improvement! Could shrink baseline.
    report.push({ file: relativePath, count: violations.length, baseline: baselineCount, delta: 0, violations, improved: true });
  }
}

// Print report
console.log('Service Boundary Audit');
console.log('======================');
console.log(`Total service imports in V2 components: ${totalViolations}`);
console.log(`Baseline (allowed): ${Object.values(BASELINE).reduce((a, b) => a + b, 0)}`);
console.log(`New violations: ${newViolations}`);
console.log('');

if (report.length > 0) {
  for (const entry of report) {
    if (entry.improved) {
      console.log(`  \u2193 ${entry.file}: ${entry.count} imports (baseline: ${entry.baseline}) — improved! Consider updating baseline.`);
    } else if (entry.delta > 0) {
      console.log(`  \u2717 ${entry.file}: ${entry.count} imports (baseline: ${entry.baseline}, +${entry.delta} NEW)`);
      for (const v of entry.violations) {
        console.log(`      L${v.line}: ${v.text}`);
      }
    }
  }
  console.log('');
}

if (newViolations > 0) {
  console.log(`\u26A0  ${newViolations} new service import(s) detected in V2 components.`);
  console.log('   Components should import services through hooks, not directly.');
  console.log('   To allowlist existing violations, update BASELINE in scripts/service-boundary-audit.js');
  console.log('');

  if (process.env.STRICT === '1') {
    process.exit(1);
  }
} else {
  console.log('\u2713 No new service boundary violations.');
}
