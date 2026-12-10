/**
 * Diagnose screens — one visual language.
 *
 * Two kinds of check:
 *   1. A source contract over the seven Diagnose screens: no banned
 *      `transition-all`, no raw `<h1>`–`<h6>` (headings come from
 *      `HeadingsV2`), no off-scale `text-[Npx]`, no forbidden Tailwind
 *      tokens, no literal `N/A` / `'—'` (the placeholder is `NA`), and no
 *      hand-rolled `<table>` (tables are `DataTableV2` / `BespokeTable`).
 *   2. Render smoke: every screen opens with its own title and, with no data,
 *      an empty state that says what is missing.
 */

import fs from 'fs';
import path from 'path';
import React from 'react';
import { render, screen } from '@testing-library/react';

import { OffersTabV2 } from '../OffersTabV2';
import { SourceEffectivenessTabV2 } from '../SourceEffectivenessTabV2';
import type { SourceEffectivenessMetrics } from '../../../types';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters } from '../../../types/metrics';

// Person names on this screen go through the masking provider; these tests
// assert on the real names, so masking is a pass-through here.
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));

jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');

const V2_DIR = path.join(__dirname, '..');
const SCREENS = [
  'OverviewTabV2.tsx',
  'RecruiterDetailTabV2.tsx',
  'QualityTabV2.tsx',
  'OffersTabV2.tsx',
  'DataHealthTabV2.tsx',
  'SourceEffectivenessTabV2.tsx',
  'PipelineBenchmarksTab.tsx',
];

/** Tokens `tailwind.config.js` does not define — they render as nothing. */
const FORBIDDEN_TOKENS = [
  'bg-bg-surface',
  'border-glass-border',
  'text-bg-base',
  'bg-accent-hover',
  'shadow-glass-elevated',
];

/**
 * Class lists carrying the banned `transition-all`, excluding the shared
 * `KPICardV2` container. That one copy is the last `transition-all` these
 * screens render and it lives in a shared primitive, outside this pass.
 */
function transitionAllOutsideKpiCards(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('[class*="transition-all"]'))
    .map((el) => el.className)
    .filter((cls) => !(cls.includes('glass-panel') && cls.includes('group')));
}

/** File source with comments stripped — a rule about rendered copy should not
 *  fire on a comment that quotes the thing it forbids. */
function sourceOf(file: string): string {
  return fs
    .readFileSync(path.join(V2_DIR, file), 'utf-8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

describe('Diagnose screens — source contract', () => {
  it('keeps guidance text opaque and heatmap values theme-readable', () => {
    expect(sourceOf('QualityTabV2.tsx')).not.toMatch(/glass-panel[^"\n]*opacity-80/);
    expect(sourceOf('SourceEffectivenessTabV2.tsx')).not.toMatch(/textColor:\s*STATUS_COLORS\./);
  });

  it.each(SCREENS)('%s uses transition-colors, never transition-all', (file) => {
    expect(sourceOf(file)).not.toMatch(/transition-all/);
  });

  it.each(SCREENS)('%s has no raw heading tags — headings come from HeadingsV2', (file) => {
    expect(sourceOf(file)).not.toMatch(/<h[1-6][\s>]/);
  });

  it.each(SCREENS)('%s keeps font sizes on the scale', (file) => {
    // `text-[10px]`, `text-[0.7rem]` and friends. Arbitrary widths/heights are
    // fine; only the type scale is closed.
    expect(sourceOf(file)).not.toMatch(/text-\[[\d.]+(px|rem|em)\]/);
  });

  it.each(SCREENS)('%s uses only real design tokens', (file) => {
    const src = sourceOf(file);
    for (const token of FORBIDDEN_TOKENS) {
      expect(src).not.toContain(token);
    }
  });

  it.each(SCREENS)('%s renders unknown values through NA, not a literal', (file) => {
    const src = sourceOf(file);
    expect(src).not.toMatch(/['"]N\/A['"]/);
    expect(src).not.toMatch(/['"]—['"]/);
    expect(src).not.toMatch(/['"]Unknown['"]/);
  });

  it.each(SCREENS)('%s has no hand-rolled table', (file) => {
    expect(sourceOf(file)).not.toMatch(/<t(able|body|head)[\s>]/);
  });

  // Pipeline targets lives in the Settings frame now, and spaces its cards
  // the way every settings page does; the other rules above still apply.
  it.each(SCREENS.filter(file => file !== 'PipelineBenchmarksTab.tsx'))('%s spaces its sections with the shared rhythm', (file) => {
    const src = sourceOf(file);
    expect(src).toMatch(/space-y-4/);
    // space-y-6 was the second rhythm; there is one now.
    expect(src).not.toMatch(/className="space-y-6"/);
  });

  it('every screen with a section header uses the shared component', () => {
    // A local copy is how the two Diagnose tabs drifted apart in the first place.
    for (const file of SCREENS) {
      expect(sourceOf(file)).not.toMatch(/function SectionHeaderV2\(/);
    }
  });
});

describe('Diagnose screens — render smoke', () => {
  it('Offers opens with its title and an honest empty state', () => {
    useDashboard.mockReturnValue({
      state: {
        isLoading: false,
        loadingState: { hasOverviewMetrics: true },
        dataStore: {
          requisitions: [],
          candidates: [],
          events: [],
          users: [],
          config: DEFAULT_CONFIG,
          lastImportAt: null,
        },
        filters: {
          dateRange: {
            startDate: new Date('2026-06-01T00:00:00Z'),
            endDate: new Date('2026-09-01T00:00:00Z'),
          },
          useWeighted: false,
          normalizeByLoad: false,
        } as MetricFilters,
      },
    });

    const { container } = render(<OffersTabV2 />);

    expect(screen.getByRole('heading', { level: 1, name: 'Offers' })).toBeTruthy();
    // Band position, Equity and Sign-on bonuses each say so in their own panel.
    expect(screen.getAllByText('No offers in range')).toHaveLength(3);
    expect(transitionAllOutsideKpiCards(container)).toEqual([]);
  });

  it('Offers shows a skeleton, not "no offers", while the metrics pass is in flight', () => {
    useDashboard.mockReturnValue({
      state: {
        isLoading: true,
        loadingState: { hasOverviewMetrics: false },
        dataStore: {
          requisitions: [],
          candidates: [],
          events: [],
          users: [],
          config: DEFAULT_CONFIG,
          lastImportAt: null,
        },
        filters: {
          dateRange: {
            startDate: new Date('2026-06-01T00:00:00Z'),
            endDate: new Date('2026-09-01T00:00:00Z'),
          },
          useWeighted: false,
          normalizeByLoad: false,
        } as MetricFilters,
      },
    });

    const { container } = render(<OffersTabV2 />);

    expect(screen.queryByText('No offers in range')).toBeNull();
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
  });

  it('Source Effectiveness opens with its title and an empty state', () => {
    useDashboard.mockReturnValue({
      state: {
        dataStore: { requisitions: [], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: null },
        filters: {
          dateRange: {
            startDate: new Date('2026-06-01T00:00:00Z'),
            endDate: new Date('2026-09-01T00:00:00Z'),
          },
          useWeighted: false,
          normalizeByLoad: false,
        } as MetricFilters,
      },
    });

    const empty: SourceEffectivenessMetrics = {
      bySource: [],
      bestSource: null,
      worstSource: null,
      totalCandidates: 0,
      totalHires: 0,
      sourceDistribution: [],
    };

    const { container } = render(<SourceEffectivenessTabV2 data={empty} />);

    expect(screen.getByRole('heading', { level: 1, name: 'Source mix' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'No source data' })).toBeTruthy();
    expect(transitionAllOutsideKpiCards(container)).toEqual([]);
  });
});
