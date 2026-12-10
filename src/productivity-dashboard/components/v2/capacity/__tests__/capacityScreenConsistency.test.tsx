/**
 * Screen-consistency contract for Plan → Capacity.
 *
 * The wave-3 UI pass fixed a set of drifts that are cheap to reintroduce:
 * width-only bars animated with `transition-all`, empty states rendered as a
 * bare paragraph, raw `<h5>`/`<h6>` headings instead of `HeadingsV2`, and three
 * different colour maps for the same confidence level. These assertions lock
 * each of those in.
 */

import * as fs from 'fs';
import * as path from 'path';
import React from 'react';
import { render, screen } from '@testing-library/react';

import { CapacityTabV2 } from '../CapacityTabV2';
import { RecruiterWorkloadTableV2 } from '../RecruiterWorkloadTableV2';
import { RebalanceRecommendationsV2 } from '../RebalanceRecommendationsV2';
import { CONFIDENCE_TONE, toConfidenceKey } from '../../confidenceTone';

jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: jest.fn(),
}));
jest.mock('../../../../contexts/DataMaskingContext', () => ({
  useDataMasking: jest.fn(),
}));
jest.mock('../../../../hooks/useSoWhat', () => ({
  useSoWhatRegister: jest.fn(),
}));

beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useDashboard } = require('../../../../hooks/useDashboardContext');
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useDataMasking } = require('../../../../contexts/DataMaskingContext');
  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions: [],
        candidates: [],
        events: [],
        users: [],
        lastImportAt: null,
        config: { stageMapping: {} },
      },
      filters: null,
      aiEnabled: false,
    },
  });
  useDataMasking.mockReturnValue({ isMasked: false });
});

const DIR = path.join(__dirname, '..');
const FILES = [
  'CapacityTabV2.tsx',
  'RebalanceRecommendationsV2.tsx',
  'RecruiterWorkloadTableV2.tsx',
  'TeamWorkloadSummaryV2.tsx',
];

function read(file: string): string {
  return fs.readFileSync(path.join(DIR, file), 'utf-8');
}

describe('Capacity screen — style contract', () => {
  it.each(FILES)('%s never uses transition-all', (file) => {
    expect(read(file)).not.toMatch(/transition-all/);
  });

  it.each(FILES)('%s has no raw h1–h6 markup', (file) => {
    expect(read(file)).not.toMatch(/<h[1-6][\s>]/);
  });

  it.each(FILES)('%s uses no off-scale font size', (file) => {
    expect(read(file)).not.toMatch(/text-\[/);
  });

  // Deleted in the wave-3 Capacity consolidation (Feb 2026); the panels that
  // replaced them are TeamWorkloadSummaryV2 and RecruiterWorkloadTableV2.
  it.each([
    'RecruiterLoadTableV2.tsx',
    'TeamCapacitySummaryV2.tsx',
    'FitMatrixV2.tsx',
    'FitExplainDrawerV2.tsx',
  ])('the dead parallel component %s is gone', (file) => {
    expect(fs.existsSync(path.join(DIR, file))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// One confidence colour scale for the whole app
// ---------------------------------------------------------------------------
//
// This block deliberately reaches outside Capacity. The previous version
// asserted the map over the four Capacity files only, so it passed while
// Forecast, Scenarios, Velocity and the Rebalancer each painted "MED" amber
// against Capacity's blue. The scan below covers every folder under
// `components/v2` instead.

const V2_DIR = path.join(__dirname, '..', '..');

/**
 * A local confidence colour map: a `MED` key or comparison whose value is a
 * Tailwind colour class. `MED` is the confidence enum's own spelling, so a
 * severity scale (`MEDIUM`) and a tone-only map (`MED: 'warning'`, e.g.
 * `RoleHealthDashboard`'s RISK_TONES, a risk band that is correctly red at
 * HIGH) are both left alone.
 */
const LOCAL_CONFIDENCE_MAP =
  /\bMED\s*:\s*'[^']*\b(?:bg|text|ring|border)-[^']*'|confidence[^\n]*===\s*'MED'\s*\?\s*'[^']*\b(?:bg|text)-/;

/**
 * Files that still declare their own map. Shrinking list, not a permanent
 * exemption: `ExecBriefModal.tsx:476,746` is owned by another workstream in the
 * same pass (AUDIT_ROUND2 group B). Delete the entry with the map.
 */
const PENDING_CONFIDENCE_MIGRATION = ['exec-brief/ExecBriefModal.tsx'];

function walk(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      walk(full, acc);
    } else if (entry.name.endsWith('.tsx') || entry.name.endsWith('.ts')) {
      acc.push(path.relative(V2_DIR, full));
    }
  }
  return acc;
}

const V2_FILES = walk(V2_DIR).filter((f) => f !== 'confidenceTone.ts');

describe('Confidence scale — one map for every screen', () => {
  it('the shared scale descends success → info → warning → neutral', () => {
    expect(CONFIDENCE_TONE[toConfidenceKey('HIGH')]).toBe('success');
    expect(CONFIDENCE_TONE[toConfidenceKey('MED')]).toBe('info');
    expect(CONFIDENCE_TONE[toConfidenceKey('MEDIUM')]).toBe('info');
    expect(CONFIDENCE_TONE[toConfidenceKey('LOW')]).toBe('warning');
    expect(CONFIDENCE_TONE[toConfidenceKey('INSUFFICIENT')]).toBe('neutral');
  });

  it('no v2 file declares its own confidence colour map', () => {
    const offenders = V2_FILES.filter((file) => {
      if (PENDING_CONFIDENCE_MIGRATION.includes(file.split(path.sep).join('/'))) return false;
      return LOCAL_CONFIDENCE_MAP.test(fs.readFileSync(path.join(V2_DIR, file), 'utf-8'));
    });
    expect(offenders).toEqual([]);
  });

  it.each([
    'capacity/TeamWorkloadSummaryV2.tsx',
    'capacity/RecruiterWorkloadTableV2.tsx',
    'capacity/WorkloadExplainDrawerV2.tsx',
    'forecasting/OracleBacksideV2.tsx',
    'forecasting/OracleConfidenceWidgetV2.tsx',
    'scenarios/output/ConfidenceCardV2.tsx',
    'velocity-insights/VelocityInsightsTabV2.tsx',
  ])('%s reads the shared scale', (file) => {
    expect(fs.readFileSync(path.join(V2_DIR, file), 'utf-8')).toMatch(/confidenceTone/);
  });

  it('no screen prints the raw MED enum at the user', () => {
    for (const file of V2_FILES) {
      const src = fs.readFileSync(path.join(V2_DIR, file), 'utf-8');
      expect(src).not.toMatch(/\{[^}]*confidence[^}]*\|\|\s*'MED'[^}]*\}\s*confidence/);
    }
  });
});

describe('Capacity screen — empty states', () => {
  it('shows the page title and a named blocked state with no data', () => {
    const { container } = render(<CapacityTabV2 />);

    expect(screen.getByRole('heading', { name: 'Capacity' })).toBeTruthy();
    // The blocked state names what is missing in one sentence. It used to read
    // "Insufficient Data for Workload Analysis / Please load data to view
    // workload analysis" under a saturated warning tile, which told a loaded
    // org to load the data it had already loaded.
    expect(screen.getByRole('heading', { name: /no workload to analyze/i })).toBeTruthy();
    expect(
      screen.getByText('No open requisition has a recruiter assigned in this period.')
    ).toBeTruthy();
    expect(container.innerHTML).not.toMatch(/Please load data/);
    expect(container.innerHTML).not.toMatch(/transition-all/);
  });

  it('the recruiter workload table names its empty state', () => {
    const { container } = render(<RecruiterWorkloadTableV2 rows={[]} />);

    expect(screen.getByRole('heading', { name: /no recruiter workload yet/i })).toBeTruthy();
    expect(screen.getByText(/assign a recruiter to at least one open req/i)).toBeTruthy();
    expect(container.innerHTML).not.toMatch(/transition-all/);
  });

  it('the rebalance panel names its no-suggestion state in one line', () => {
    const { container } = render(
      <RebalanceRecommendationsV2
        recommendations={[]}
        decisions={{}}
        onDecide={() => undefined}
        onExportCSV={() => undefined}
        onCopyAgenda={async () => true}
        metrics={null}
        recToDecisionId={{}}
      />
    );

    // "No moves needed", not "Team is balanced": the panel reports what the
    // rebalancer found and leaves the team state to the status badge, which
    // can read Underutilized in the same screen.
    expect(screen.getByText('No moves needed')).toBeTruthy();
    expect(screen.getByText('No req is worth moving at the current workload spread.')).toBeTruthy();
    expect(container.innerHTML).not.toMatch(/team is balanced/i);
    expect(container.innerHTML).not.toMatch(/transition-all/);
  });
});
