/**
 * Mobile density contract for the Plan and Settings screens.
 *
 * On a 390px phone these screens used to open on a sideways-scrolling table
 * (700–880px wide), a 20x20 stage toggle, and four to seven panels stacked at
 * full height before anything actionable. The wave-4 pass gave each screen one
 * primary panel, put the rest behind `MobileSection`, and turned every
 * wide table into cards.
 *
 * Two kinds of assertion here:
 *  - render at a 390px viewport, and check what the reader actually gets;
 *  - read the source, for the screens whose full context is too heavy to
 *    mount, and check the class contract (nothing wider than the phone on a
 *    wrapper that does not scroll).
 */

import * as fs from 'fs';
import * as path from 'path';
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { RecruiterWorkloadTableV2 } from '../capacity/RecruiterWorkloadTableV2';
import { StagePlanTable } from '../on-track-plan/StagePlanTable';
import { DataMaskingSettingsV2 } from '../DataMaskingSettingsV2';
import { SlaSettingsTabV2 } from '../SlaSettingsTabV2';
import { DEFAULT_SLA_POLICIES } from '../../../types/slaTypes';
import type { RecruiterWorkloadSummary } from '../../../types/workloadTypes';
import type { BackwardPlanMilestone } from '../../../types/onTrackPlanTypes';

// The tables now open evidence rows from the store; the store is not what
// this test measures, and the real hook drags the forecasting worker in.
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], candidates: [], events: [], users: [] } } }),
}));
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useDataMasking: jest.fn(),
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
}));
jest.mock('../evidence', () => ({
  useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }),
}));
jest.mock('../../../../contexts/AuthContext', () => ({
  useAuth: () => ({ currentOrg: { id: 'mobile-org' } }),
}));

const PHONE_WIDTH = 390;
const DESKTOP_WIDTH = 1280;

function setViewport(width: number) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
  window.dispatchEvent(new Event('resize'));
}

beforeEach(() => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { useDataMasking } = require('../../../contexts/DataMaskingContext');
  useDataMasking.mockReturnValue({ isMasked: false, toggleMasking: jest.fn() });
  setViewport(PHONE_WIDTH);
});

afterEach(() => {
  setViewport(DESKTOP_WIDTH);
});

// ── Fixtures ────────────────────────────────────────────────────────────────

function workloadRow(overrides: Partial<RecruiterWorkloadSummary> = {}): RecruiterWorkloadSummary {
  return {
    recruiterId: 'rec-1',
    recruiterName: 'Rae Nolan',
    reqCount: 4,
    totalCandidates: 30,
    buildHours: 12,
    runHours: 8,
    totalHours: 20,
    capacityHours: 40,
    utilization: 0.5,
    status: 'balanced',
    confidence: 'MED',
    activityBreakdown: { sourcing: 4, screens: 4, scheduling: 4, coordination: 4, offers: 4 },
    ...overrides,
  } as RecruiterWorkloadSummary;
}

const milestones: BackwardPlanMilestone[] = [
  {
    stage: 'Screen', requiredP50: 10, requiredP75: 12,
    milestoneDateP50: null, milestoneDateP75: new Date(Date.UTC(2026, 2, 10)), current: 4, gap: -6,
  },
  {
    stage: 'Offer', requiredP50: 2, requiredP75: 3,
    milestoneDateP50: null, milestoneDateP75: null, current: 3, gap: 1,
  },
];

// ── Rendered contracts at 390px ─────────────────────────────────────────────

describe('Plan tables on a 390px phone', () => {
  it('Capacity recruiter workload renders cards, not the 700px table', () => {
    const { container } = render(
      <RecruiterWorkloadTableV2 rows={[workloadRow()]} />
    );

    expect(container.querySelector('table')).toBeNull();
    expect(screen.getByText('Rae Nolan')).toBeTruthy();
    // Sorting stays reachable without the table headers.
    expect(screen.getByText('Sort by')).toBeTruthy();
  });

  it('Capacity recruiter workload still renders the table from md up', () => {
    setViewport(DESKTOP_WIDTH);
    const { container } = render(
      <RecruiterWorkloadTableV2 rows={[workloadRow()]} />
    );

    expect(container.querySelector('table')).not.toBeNull();
  });

  it('On-Track stage plan renders one card per stage instead of a wide table', () => {
    const { container } = render(
      <StagePlanTable milestones={milestones} totalCandidates={7} activeCandidates={7} recruiterId={null} hmId={null} />
    );

    expect(container.querySelector('table')).toBeNull();
    expect(screen.getByText('Screen')).toBeTruthy();
  });
});

describe('Settings controls are thumb-sized on a phone', () => {
  it('the PII masking switch is a 44px target', () => {
    render(<DataMaskingSettingsV2 />);

    const toggle = screen.getByRole('switch', { name: 'Mask personal data' });
    // The visible track stays 56x28; the button around it carries the target.
    expect(toggle.className).toContain('min-h-[44px]');
    expect(toggle.className).toContain('min-w-[44px]');
    expect(toggle.className).toContain('md:min-h-0');
  });
});

describe('SLA stage keys on a phone', () => {
  // Users type their own keys (uppercased, spaces to underscores), so one can
  // be wider than the room beside the remove button at 390px.
  const LONG_KEY = 'TECHNICAL_ASSESSMENT_TAKE_HOME_REVIEW';
  const policies = [{ ...DEFAULT_SLA_POLICIES[0], stage_key: LONG_KEY, display_name: 'Take-home review' }];

  // jsdom has no layout, so this is the class contract: a flex item keeps
  // min-width:auto and `break-words` does not lower its min-content, so the
  // card chip needs both `min-w-0` and `overflow-wrap: anywhere` to fit.
  it('lets a long key shrink and break inside its card instead of overflowing it', () => {
    render(<SlaSettingsTabV2 configuredPolicies={policies} />);
    // Each stage is a closed summary line on a phone (settings-18): open them to reach the key chip.
    for (const line of screen.getAllByRole('button', { expanded: false })) fireEvent.click(line);

    const chip = screen.getByText(LONG_KEY);
    expect(chip.closest('li')).toBeTruthy();
    expect(chip.className).toContain('min-w-0');
    expect(chip.className).toContain('[overflow-wrap:anywhere]');
    expect(chip.className).not.toContain('break-words');
  });

  it('keeps the key whole in the desktop table, where the column grows to fit it', () => {
    setViewport(DESKTOP_WIDTH);
    render(<SlaSettingsTabV2 configuredPolicies={policies} />);

    const chip = screen.getByText(LONG_KEY);
    expect(chip.closest('td')).toBeTruthy();
    expect(chip.className).toContain('break-words');
    expect(chip.className).not.toContain('overflow-wrap:anywhere');
  });
});

// ── Source contracts ────────────────────────────────────────────────────────

const V2 = path.join(__dirname, '..');

function read(rel: string): string {
  return fs.readFileSync(path.join(V2, rel), 'utf-8');
}

/**
 * Screens whose KPI row must go through the shared 2-column mobile grid.
 * (Stage mapping has no tile row: its counts are one summary line.)
 */
const KPI_SCREENS = [
  'forecasting/RoleHealthDashboard.tsx',
  'ColumnMappingSettingsV2.tsx',
  'StatusMappingSettingsV2.tsx',
];

/** Screens that must fold their secondary panels away below md. */
const COLLAPSING_SCREENS = [
  'capacity/CapacityTabV2.tsx',
  'scenarios/ScenarioLibraryTabV2.tsx',
  'scenarios/output/ScenarioOutputPanelV2.tsx',
];

/**
 * Files that still carry a wide table. Each must gate it — either on
 * `isMobile`, on a `hidden md:` wrapper, or by handing DataTableV2 a
 * `mobileCards` spec — so the phone never gets the wide layout.
 */
const WIDE_TABLE_FILES = [
  'capacity/RecruiterWorkloadTableV2.tsx',
  'forecasting/RoleHealthDashboard.tsx',
  'on-track-plan/ReqTriageGrid.tsx',
  'on-track-plan/StagePlanTable.tsx',
  'SlaSettingsTabV2.tsx',
  'OrgSettingsTabV2.tsx',
  'ColumnMappingSettingsV2.tsx',
  'StageMappingSettingsV2.tsx',
  'StatusMappingSettingsV2.tsx',
  'GreenhouseIntegrationSettings.tsx',
];

const PLAN_AND_SETTINGS_FILES = [
  ...new Set([...KPI_SCREENS, ...COLLAPSING_SCREENS, ...WIDE_TABLE_FILES,
    'capacity/RecruiterWorkloadTableV2.tsx',
    'capacity/TeamWorkloadSummaryV2.tsx',
    'blueprint/HiringBlueprintPage.tsx',
    'blueprint/BlueprintTimeline.tsx',
    'blueprint/BlueprintFunnel.tsx',
    'blueprint/BlueprintSources.tsx',
    'on-track-plan/TargetDateSlider.tsx',
    'AiSettingsTabV2.tsx',
    'DataMaskingSettingsV2.tsx',
    'PilotAnalyticsV2.tsx',
    'PrivacyPolicyTab.tsx',
    'GreenhouseOnboardingScreen.tsx',
    'ImportSummaryCard.tsx',
  ]),
];

describe('Plan and Settings source contracts', () => {
  it.each(KPI_SCREENS)('%s lays its KPI tiles out with MobileKpiGrid', (file) => {
    expect(read(file)).toMatch(/MobileKpiGrid/);
  });

  // `MobileSection` is the wrapper (it folds on a phone and leaves the desktop
  // layout alone); `CollapsibleSection` is the primitive it wraps, for the rare
  // panel that wants a disclosure on the desktop too.
  it.each(COLLAPSING_SCREENS)('%s folds a secondary panel on a phone', (file) => {
    expect(read(file)).toMatch(/MobileSection|CollapsibleSection/);
  });

  it.each(WIDE_TABLE_FILES)('%s never gives a phone its wide table', (file) => {
    const src = read(file);
    const gated = /isMobile/.test(src) || /hidden md:/.test(src) || /mobileCards/.test(src);
    expect(gated).toBe(true);
  });

  it.each(PLAN_AND_SETTINGS_FILES)(
    '%s has no fixed width over 360px without a responsive escape',
    (file) => {
      const src = read(file);
      // `w-[420px]` and friends: anything at or over 361px must carry an `md:`
      // (or `sm:`) prefix, or it is wider than the phone at every size.
      const fixedWidths = src.match(/(?<![a-z:-])w-\[(\d+)px\]/g) ?? [];
      const tooWide = fixedWidths.filter((cls) => {
        const px = Number(/(\d+)/.exec(cls)?.[1] ?? 0);
        return px > 360;
      });
      expect(tooWide).toEqual([]);
    }
  );
});
