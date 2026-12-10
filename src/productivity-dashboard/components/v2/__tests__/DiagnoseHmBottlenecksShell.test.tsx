// Screen-shell contract for Diagnose → HM Friction / Hiring Managers / Bottlenecks.
//
// Each screen must render its page title, show a real empty state instead of
// bare text when it has nothing to draw, and carry no banned `transition-all`
// and no raw heading with an ad-hoc class string.

import React from 'react';
import { render, screen } from '@testing-library/react';

import { HMFrictionTabV2 } from '../HMFrictionTabV2';
import { HiringManagersTabV2 } from '../HiringManagersTabV2';
import { BottlenecksTabV2 } from '../bottlenecks/BottlenecksTabV2';
import { HMActionQueueV2 } from '../HMActionQueueV2';
import { HMScorecardV2 } from '../HMScorecardV2';
import { HMOverviewV2 } from '../HMOverviewV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters } from '../../../types/metrics';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));

jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('../../../services', () => ({ exportHMFrictionCSV: jest.fn() }));

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

// The action queue masks candidate names; the shell contract does not exercise
// masking, so the identity mask stands in for the provider.
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value }),
}));

// react-router-dom's useSearchParams needs a router; the shell only reads a
// deep-link param (and sends an old ?hm= link on), so an empty set is enough.
jest.mock('react-router-dom', () => ({ useSearchParams: () => [new URLSearchParams(), jest.fn()], useNavigate: () => jest.fn(), useInRouterContext: () => false }));

const { useDashboard } = require('../../../hooks/useDashboardContext');

const EMPTY_STATE = {
  state: {
    dataStore: {
      requisitions: [],
      candidates: [],
      events: [],
      users: [],
      snapshots: [],
      snapshotEvents: [],
      config: DEFAULT_CONFIG,
      lastImportAt: NOW,
      importSource: 'csv',
    },
    filters: FILTERS,
    hmFriction: [],
  },
  regenerateDemoSnapshots: jest.fn(),
};

beforeEach(() => {
  useDashboard.mockReturnValue(EMPTY_STATE);
});

/**
 * Elements carrying the banned `transition-all`, excluding the shared
 * `KPICardV2` tile, which is a common primitive these screens do not own.
 */
const KPI_CARD_SIGNATURE = 'text-left transition-all hover:bg-accent/50';

function bannedTransitions(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[class*="transition-all"]'))
    .map(el => el.getAttribute('class') ?? '')
    .filter(cls => !cls.includes(KPI_CARD_SIGNATURE));
}

/**
 * The heading components in HeadingsV2 all emit a known class string. Anything
 * else on an h1–h6 is a raw heading with ad-hoc classes.
 */
const HEADING_CLASSES = [
  'text-xl md:text-2xl font-semibold',           // PageTitle
  'text-base font-semibold',                     // SectionTitle
  'text-sm font-semibold',                       // PanelTitle / LabelTitle
  'text-xs font-medium text-muted-foreground',   // TinyLabel
  'text-lg font-semibold',                       // EmptyStateTitle
  'text-xl font-semibold',                       // NoDataTitle
];

function rawHeadings(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'))
    .map(el => el.getAttribute('class') ?? '')
    .filter(cls => !HEADING_CLASSES.some(known => cls.includes(known)));
}

describe('Diagnose HM + Bottlenecks screen shells', () => {
  it('HM Friction renders its title, an empty state and no banned utilities', () => {
    const { container } = render(<HMFrictionTabV2 />);

    expect(screen.getByText('HM friction')).toBeTruthy();
    expect(screen.getByText('No hiring managers match the filters')).toBeTruthy();
    expect(bannedTransitions(container)).toEqual([]);
    expect(rawHeadings(container)).toEqual([]);
  });

  it('Hiring Managers renders its title and no banned utilities', () => {
    const { container } = render(<HiringManagersTabV2 />);

    expect(screen.getAllByText('Hiring managers').length).toBeGreaterThan(0);
    expect(screen.getByText('No hiring managers found')).toBeTruthy();
    expect(bannedTransitions(container)).toEqual([]);
    expect(rawHeadings(container)).toEqual([]);
  });

  it('Bottlenecks renders its title, an empty state and no banned utilities', () => {
    const { container } = render(<BottlenecksTabV2 />);

    expect(screen.getByRole('heading', { level: 1, name: 'Bottlenecks' })).toBeTruthy();
    expect(screen.getByText('No data available')).toBeTruthy();
    expect(bannedTransitions(container)).toEqual([]);
    expect(rawHeadings(container)).toEqual([]);
  });

  it('HM sub-tabs render headed empty states, not bare text', () => {
    const overview = render(
      <HMOverviewV2
        hmRollups={[]}
        onToggleHM={jest.fn()}
        selectedHmUserIds={new Set()}
        onClearSelection={jest.fn()}
      />
    );
    expect(screen.getByText('No hiring managers found')).toBeTruthy();
    expect(rawHeadings(overview.container)).toEqual([]);
    overview.unmount();

    const scorecard = render(
      <HMScorecardV2 reqRollups={[]} selectedHmUserIds={new Set()} />
    );
    expect(screen.getByText('No open requisitions')).toBeTruthy();
    expect(bannedTransitions(scorecard.container)).toEqual([]);
    scorecard.unmount();

    const queue = render(<HMActionQueueV2 actions={[]} selectedHmUserIds={new Set()} />);
    expect(screen.getByText('All caught up')).toBeTruthy();
    expect(bannedTransitions(queue.container)).toEqual([]);
  });
});
