// Leaderboard rows: unknown is not zero.
//
// The residual "Unattributed" row carries outcomes only — it is nobody's
// workload, so its load, volume and aging cells must read "—" rather than 0.
// Outreach is the same story for everyone: Greenhouse never syncs
// OUTREACH_SENT, so the column is null org-wide and must not render a hard 0.

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

import { OverviewTabV2 } from '../OverviewTabV2';
import { UNATTRIBUTED_RECRUITER_ID, UNATTRIBUTED_RECRUITER_NAME } from '../../../services/metricsEngine';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters, PriorPeriodMetrics, RecruiterSummary } from '../../../types/metrics';
import { CanonicalStage } from '../../../types';
import { makeReport } from '../activity/__fixtures__/productivityFixture';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date('2026-06-01T00:00:00Z');

const FILTERS: MetricFilters = {
  dateRange: { startDate: new Date(NOW.getTime() - 90 * DAY), endDate: NOW },
  useWeighted: false,
  normalizeByLoad: false,
};

// Person names on this screen go through the masking provider; these tests
// assert on the real names, so masking is a pass-through here.
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));

// The page's AI fact pack, read back by the tests that check its wording.
const mockSoWhatRegister = jest.fn();
jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: (pack: unknown) => mockSoWhatRegister(pack) }));

// jsdom gives the scroll container no height, so the real virtualizer renders
// zero rows. Render them all instead.
jest.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count, estimateSize }: any) => ({
    getTotalSize: () => count * estimateSize(),
    getVirtualItems: () => Array.from({ length: count }, (_unused, index) => ({
      index,
      key: index,
      start: index * estimateSize(),
      end: (index + 1) * estimateSize(),
      size: estimateSize(),
    })),
    measureElement: () => {},
  }),
}));

// On the desktop MobileSection renders only its children, so its id and title
// never reach the DOM. Pass the children through and record the props.
const mockMobileSection = jest.fn();
jest.mock('../MobileSection', () => ({
  MobileSection: (props: { id: string; title: string; summary?: unknown; children: React.ReactNode }) => {
    mockMobileSection(props);
    return <>{props.children}</>;
  },
}));

jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

jest.mock('../../../services', () => ({
  exportRecruiterSummaryCSV: jest.fn(),
  calculatePipelineHealth: jest.fn(() => null),
  generateHistoricalBenchmarks: jest.fn(() => null),
}));

jest.mock('../../../hooks/useMetricConfidence', () => ({
  useMetricConfidence: () => new Map(),
  useMetricConfidenceCaveats: () => new Map(),
}));

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const { useDashboard } = require('../../../hooks/useDashboardContext');
const { exportRecruiterSummaryCSV } = require('../../../services');

const emptyConversion = (fromStage: CanonicalStage, toStage: CanonicalStage) => ({
  fromStage, toStage, entered: 0, converted: 0, rate: null,
});

function summary(overrides: Partial<RecruiterSummary>): RecruiterSummary {
  return {
    recruiterId: 'rec-1',
    recruiterName: 'Ada Lovelace',
    team: null,
    outcomes: {
      hires: 3, offersExtended: 4, offersAccepted: 3,
      offerAcceptanceRate: 0.75, timeToFillMedian: 40,
    },
    executionVolume: {
      outreachSent: null,
      screensCompleted: 12,
      submittalsToHM: 7,
      interviewLoopsScheduled: 5,
      followUpVelocityMedian: null,
    },
    funnelConversion: {
      screenToHmScreen: emptyConversion(CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN),
      hmScreenToOnsite: emptyConversion(CanonicalStage.HM_SCREEN, CanonicalStage.ONSITE),
      onsiteToOffer: emptyConversion(CanonicalStage.ONSITE, CanonicalStage.OFFER),
      offerToHired: emptyConversion(CanonicalStage.OFFER, CanonicalStage.HIRED),
    },
    aging: {
      openReqCount: 6,
      agingBuckets: [],
      stalledReqs: { count: 1, threshold: 14, reqIds: [] },
    },
    weighted: { weightedHires: 3, weightedOffers: 4, offerMultiplier: 0.5, complexityScores: [] },
    timeAttribution: {
      recruiterControlledTime: { leadToFirstAction: null, screenToSubmittal: null },
      hmControlledTime: { feedbackLatency: null, decisionLatency: null },
      opsControlledTime: { offerApprovalLatency: null, available: false },
    },
    productivityIndex: 0.42,
    activeReqLoad: 6,
    ...overrides,
  } as RecruiterSummary;
}

const UNATTRIBUTED = summary({
  recruiterId: UNATTRIBUTED_RECRUITER_ID,
  recruiterName: UNATTRIBUTED_RECRUITER_NAME,
  outcomes: {
    hires: 2, offersExtended: 2, offersAccepted: 2,
    offerAcceptanceRate: 1, timeToFillMedian: null,
  },
  executionVolume: {
    outreachSent: null, screensCompleted: 0, submittalsToHM: 0,
    interviewLoopsScheduled: 0, followUpVelocityMedian: null,
  },
  aging: { openReqCount: 0, agingBuckets: [], stalledReqs: { count: 0, threshold: 14, reqIds: [] } },
  productivityIndex: 0,
  activeReqLoad: 0,
});

// Where the leaderboard sent the reader, and what it told the page it opened.
let here = '';
let hereState: unknown = null;
function Probe() { const location = useLocation(); here = location.pathname; hereState = location.state; return null; }

function renderOverview(
  recruiterSummaries: RecruiterSummary[],
  recruiterProductivity?: ReturnType<typeof makeReport>,
  priorPeriod?: PriorPeriodMetrics,
  overviewOverrides: Record<string, unknown> = {},
) {
  useDashboard.mockReturnValue({
    state: {
      dataStore: {
        requisitions: [],
        candidates: [],
        events: [],
        users: [],
        config: DEFAULT_CONFIG,
        lastImportAt: NOW,
      },
      filters: FILTERS,
      hmFriction: [],
      weeklyTrends: [],
      ccWorkerData: recruiterProductivity ? { recruiterProductivity } : null,
      overview: {
        totalHires: 5,
        totalWeightedHires: 5,
        totalOffers: 6,
        totalOfferAcceptanceRate: 0.8,
        medianTTF: 40,
        medianHMDecisionLatency: null,
        stalledReqCount: 1,
        recruiterSummaries,
        priorPeriod,
        dataDateRange: {
          earliestHire: null, latestHire: null, earliestOffer: null,
          latestOffer: null, allTimeHires: 5, allTimeOffers: 6,
        },
        ...overviewOverrides,
      },
    },
    updateConfig: jest.fn(),
  });
  return render(
    <MemoryRouter initialEntries={['/diagnose/overview?range=90d']}>
      <OverviewTabV2 />
      <Probe />
    </MemoryRouter>
  );
}

/** Cell text for a leaderboard row, in column order. */
function rowCells(name: string): string[] {
  const row = screen.getByText(name).closest('tr');
  expect(row).toBeTruthy();
  return Array.from(row!.querySelectorAll('td')).map(td => (td.textContent ?? '').trim());
}

/** The leaderboard's column headers, in the order they render. */
function headerOrder(): string[] {
  const row = screen.getByText('Recruiter', { selector: 'th, th *' }).closest('tr');
  return Array.from(row!.querySelectorAll('th')).map(th => (th.textContent ?? '').trim());
}

/** One row's cell under a header, read by the header's position (the order can move). */
function cellUnder(name: string, header: string): string {
  const index = headerOrder().indexOf(header);
  expect(index).toBeGreaterThanOrEqual(0);
  return rowCells(name)[index];
}

/**
 * The value a KPI card is showing, by its label. Matched on KPICardV2's label
 * row so a table column with the same header can't be picked up instead.
 */
function kpiCard(label: string): Element {
  const labelEl = screen.getAllByText(label).find(
    el => el.parentElement?.className.includes('justify-between gap-2 mb-2'),
  );
  expect(labelEl).toBeTruthy();
  const card = labelEl!.closest('.glass-panel');
  expect(card).toBeTruthy();
  return card!;
}

function kpiValue(label: string): string {
  return (kpiCard(label).querySelector('.text-3xl')?.textContent ?? '').trim();
}

const PRIOR: PriorPeriodMetrics = {
  hires: 4, weightedHires: 4, offers: 5, acceptRate: 0.8, medianTTF: 42,
  avgProductivity: 0.31, label: 'prior qtr',
};

// The tile is labelled "Weighted output per req" so it is not read as the
// Productivity page (activity counts) or the weekly weighted-hires chart.
describe('OverviewTabV2 aggregate KPIs', () => {
  it('leaves the Unattributed residual out of the Weighted output per req average', () => {
    // The residual row is not a person and carries a hard-coded 0. Averaging it
    // in halved the KPI: one recruiter at 0.42 read as 0.21.
    renderOverview([summary({}), UNATTRIBUTED]);
    expect(kpiValue('Weighted output per req')).toBe('0.42');
  });

  it('averages only the attributed rows when several recruiters have rows', () => {
    renderOverview([
      summary({ productivityIndex: 0.4 }),
      summary({ recruiterId: 'rec-2', recruiterName: 'Grace Hopper', productivityIndex: 0.6 }),
      UNATTRIBUTED,
    ]);
    expect(kpiValue('Weighted output per req')).toBe('0.50');
  });

  it('shows "—" when the residual row is the only row', () => {
    // Unknown, not zero: there is no recruiter whose productivity we could show.
    renderOverview([UNATTRIBUTED]);
    expect(kpiValue('Weighted output per req')).toBe('—');
  });

  it('shows Weighted output per req against its prior-period figure', () => {
    renderOverview([summary({})], undefined, PRIOR);
    expect(kpiCard('Weighted output per req').textContent).toContain('vs 0.31');
  });

  // The board also needs a req active in the window (isOnRecruiterBoard): an
  // owner whose open reqs all opened after a past window is not on it. The
  // definition said "owners of a requisition open today", which they are.
  it('gives the AI the board rule the average is taken over', () => {
    renderOverview([summary({})]);
    const packs = mockSoWhatRegister.mock.calls.map(([pack]) => pack).filter(Boolean);
    const definition: string = packs[packs.length - 1].data.definitions.productivity;
    expect(definition).toContain('recruiters credited with a hire or offer in the window');
    expect(definition).toContain('own a requisition open today and had a requisition active in the window');
    expect(definition).not.toContain('(owners of a requisition open today,');
  });
});

describe('OverviewTabV2 Stalled reqs tile', () => {
  it('names the band it counts: 14–29 days, zombies (30+) excluded', () => {
    renderOverview([summary({})]);
    expect(kpiCard('Stalled reqs').textContent).toContain('No candidate activity 14–29 days');
  });

  it('shows no prior-period figure or trend, even when the other tiles have one', () => {
    // A req's past activity state is not kept: the "prior" was today's count
    // again, so the comparison always read flat. A prior that still carries
    // one (an older cached snapshot) must not bring it back.
    const withStalled = { ...PRIOR, stalledReqCount: 1 } as PriorPeriodMetrics;
    renderOverview([summary({})], undefined, withStalled);
    expect(kpiCard('Offers').textContent).toContain('prior qtr');
    const stalled = kpiCard('Stalled reqs');
    expect(stalled.textContent).not.toContain('prior qtr');
    expect(stalled.textContent).not.toContain('vs ');
  });
});

describe('OverviewTabV2 leaderboard', () => {
  it('renders the Unattributed row with "—" for load, volume and aging', () => {
    renderOverview([summary({}), UNATTRIBUTED]);

    const cells = rowCells(UNATTRIBUTED_RECRUITER_NAME);
    // Recruiter, productivity, hires, weighted, offers, accept, openReqs,
    // stalled, screen yield (the activity columns unknown for everyone are left out)
    expect(cells[0]).toBe(UNATTRIBUTED_RECRUITER_NAME);
    expect(cells[1]).toBe('—');            // nobody's productivity
    expect(cells[2]).toBe('2');            // outcomes are real
    expect(cells[4]).toBe('2');
    expect(cells.slice(6, 9)).toEqual(['—', '—', '—']);
    // The residual row opens nothing, so it carries no chevron.
    expect(screen.getByText(UNATTRIBUTED_RECRUITER_NAME).closest('tr')!.querySelector('svg')).toBeNull();
  });

  it('gives every dash a reason, on the cell and once under the table', () => {
    // No Productivity report, no Juicebox: every activity column is unknown.
    renderOverview([summary({ outcomes: { hires: 0, offersExtended: 3, offersAccepted: 0, offerAcceptanceRate: null, timeToFillMedian: null } })]);

    const row = screen.getByText('Ada Lovelace').closest('tr')!;
    const dashes = Array.from(row.querySelectorAll('td')).filter(td => td.textContent?.trim() === '—');
    expect(dashes.length).toBeGreaterThan(0);
    for (const td of dashes) {
      expect(td.querySelector('[title]')?.getAttribute('title')).toBeTruthy();
    }
    expect(row.querySelector('[title="No decided offers in this window"]')).toBeTruthy();
    // The columns unknown for everyone are not drawn as columns of dashes;
    // the line under the table names each with its reason, once.
    expect(headerOrder()).not.toContain('Outreach');
    expect(headerOrder()).not.toContain('Screens');
    expect(headerOrder()).not.toContain('HM screens');

    const line = screen.getByTestId('leaderboard-unknown-columns');
    expect(line.textContent).toContain('Unknown for every recruiter here:');
    expect(line.textContent).toContain('Outreach (');
    expect(line.textContent).toContain('Screens (');
    expect(line.textContent).toContain('HM screens (');
    expect(line.textContent).toContain('The Productivity report has not been worked out yet');
  });

  it('says which columns are known once the report is in, and drops them from the unknown line', () => {
    renderOverview([summary({})], makeReport());
    const line = screen.getByTestId('leaderboard-unknown-columns');
    expect(line.textContent).toContain('Outreach (');
    expect(line.textContent).not.toContain('Screens (');
    expect(line.textContent).not.toContain('HM screens (');
  });

  it('signposts that a row opens the Recruiter page: a named link on the name and a chevron', () => {
    renderOverview([summary({})]);
    const link = screen.getByRole('button', { name: 'Open Ada Lovelace on the Recruiter page' });
    expect(link).toBeTruthy();
    const row = link.closest('tr')!;
    expect(row.querySelector('svg')).toBeTruthy();
    // The recruiter's own address, so the Recruiter page's Back returns here
    // ("Back to Overview") and the team address is never rewritten to a person.
    fireEvent.click(link);
    expect(here).toBe('/diagnose/recruiter/rec-1');
    expect(hereState).toEqual({ from: '/diagnose/overview?range=90d', fromLabel: 'Overview' });
  });

  it('a click anywhere on the row opens the same address', () => {
    renderOverview([summary({})]);
    fireEvent.click(screen.getByText('Ada Lovelace').closest('tr')!);
    expect(here).toBe('/diagnose/recruiter/rec-1');
    expect(hereState).toEqual({ from: '/diagnose/overview?range=90d', fromLabel: 'Overview' });
  });

  it('keeps a long name readable: a hover title on the link, and the text can shrink to truncate', () => {
    const longName = 'Bartholomew Montgomery-Fitzwilliam Abernathy-Smythe';
    renderOverview([summary({ recruiterName: longName })]);
    const link = screen.getByRole('button', { name: `Open ${longName} on the Recruiter page` });
    expect(link.getAttribute('title')).toBe(longName);
    const text = screen.getByText(longName);
    expect(text.className).toContain('min-w-0');
    expect(text.className).toContain('truncate');
  });

  it('shows the Productivity page numbers: outreach "—" without Juicebox, held screens and HM screens', () => {
    // rec-1 on the Productivity report: 2 held screens, 0 held HM screens.
    renderOverview([summary({})], makeReport());

    // Juicebox not connected: outreach is unknown for everyone, so it is no column (the line under the table says so).
    expect(headerOrder()).not.toContain('Outreach');
    expect(cellUnder('Ada Lovelace', 'Screens')).toBe('2');     // held screens, as on Productivity
    expect(cellUnder('Ada Lovelace', 'HM screens')).toBe('0');  // held HM screens: a real zero
    expect(cellUnder('Ada Lovelace', 'Open reqs')).toBe('6');   // a real recruiter keeps their load
  });

  it('leaves out the columns unknown for everyone and keeps the ones that carry numbers', () => {
    // Report in, Juicebox off: Screens and HM screens are known, Outreach is not.
    renderOverview([summary({})], makeReport());
    const known = headerOrder();
    expect(known).not.toContain('Outreach');
    expect(known).toEqual(expect.arrayContaining(['Screens', 'HM screens', 'Screen yield']));
    // The chevron column stays last.
    expect(known[known.length - 1]).toBe('');
  });

  it('is as wide as the columns it shows: about 1150px, not a fixed 1320px', () => {
    const { container } = renderOverview([summary({})]);
    const table = container.querySelector('table')!;
    const width = parseInt(((table.closest('[style*="min-width"]') ?? table) as HTMLElement).style.minWidth || table.style.minWidth, 10);
    expect(width).toBeGreaterThan(1000);
    expect(width).toBeLessThan(1200);
  });

  it('keeps every activity column when each is known for someone on the board', () => {
    renderOverview([summary({})], makeReport());
    expect(screen.queryByTestId('leaderboard-unknown-columns')?.textContent).not.toContain('Screens (');
    expect(headerOrder()).toContain('Screens');
  });

  /** The hover title on a leaderboard cell's dash, by row name and column header. */
  const dashTitleUnder = (name: string, header: string): string | null => {
    const index = headerOrder().indexOf(header);
    const td = screen.getByText(name).closest('tr')!.querySelectorAll('td')[index];
    return td.querySelector('[title]')?.getAttribute('title') ?? null;
  };

  it('says a recruiter with no Productivity row has no screen interviews recorded, when screens are recorded (people-18)', () => {
    // rec-9 is on the board but not on the Productivity report, whose screens are recorded.
    renderOverview([summary({}), summary({ recruiterId: 'rec-9', recruiterName: 'Grace Hopper' })], makeReport());
    expect(cellUnder('Grace Hopper', 'Screens')).toBe('—');
    expect(dashTitleUnder('Grace Hopper', 'Screens')).toBe('No screen interviews recorded in this window');
    expect(cellUnder('Ada Lovelace', 'Screens')).toBe('2');
  });

  it('keeps the column reason when screens are unknown for the whole board (people-18)', () => {
    renderOverview([summary({}), summary({ recruiterId: 'rec-9', recruiterName: 'Grace Hopper' })], makeReport({ recorded: { screens: false, hm_screens: true, full_loops: true }, unknownNote: null }));
    // Unknown for the whole board: no column of dashes, and the reason sits once under the table.
    expect(headerOrder()).not.toContain('Screens');
    expect(screen.getByTestId('leaderboard-unknown-columns').textContent).toContain('Screens (This data has no screen interview records, so the count is unknown, not 0)');
  });

  it('renders "—" for screens and HM screens until the productivity report is in', () => {
    renderOverview([summary({})]);

    expect(headerOrder()).not.toContain('Screens');
    expect(headerOrder()).not.toContain('HM screens');
    expect(screen.getByTestId('leaderboard-unknown-columns').textContent).toContain('HM screens (');
  });
});

describe('OverviewTabV2 KPI tiles', () => {
  it('prints the median time to fill in whole days, as the Command Center does', () => {
    renderOverview([summary({})], undefined, { ...PRIOR, medianTTF: 41.5 }, { medianTTF: 43.5 });
    expect(kpiValue('Median time to fill (TTF)')).toBe('44d');
    expect(kpiCard('Median time to fill (TTF)').textContent).toContain('vs 42d');
  });

  it('gives the AI the median time to fill in the whole days the tile prints', () => {
    renderOverview([summary({})], undefined, undefined, { medianTTF: 43.5 });
    const packs = mockSoWhatRegister.mock.calls.map(([pack]) => pack).filter(Boolean);
    expect(packs[packs.length - 1].data.kpis.median_ttf).toBe(44);
  });

  it('passes a null median time to fill to the AI as null, not 0', () => {
    renderOverview([summary({})], undefined, undefined, { medianTTF: null });
    const packs = mockSoWhatRegister.mock.calls.map(([pack]) => pack).filter(Boolean);
    expect(packs[packs.length - 1].data.kpis.median_ttf).toBeNull();
  });

  it('draws no up or down arrow when the tile and its pill print the same whole days', () => {
    renderOverview([summary({})], undefined, { ...PRIOR, medianTTF: 44.4 }, { medianTTF: 43.6 });
    const card = kpiCard('Median time to fill (TTF)');
    expect(kpiValue('Median time to fill (TTF)')).toBe('44d');
    expect(card.textContent).toContain('vs 44d');
    expect(card.querySelector('.lucide-trending-up, .lucide-trending-down')).toBeNull();
  });

  it('gives every tile a help control with its definition', () => {
    renderOverview([summary({})]);
    for (const label of ['Hires', 'Offers', 'Offer accept rate', 'Median time to fill (TTF)', 'Weighted hires', 'Stalled reqs', 'Weighted output per req']) {
      expect(screen.getByRole('button', { name: `More info about ${label}` })).toBeTruthy();
    }
  });

  it('says why there is no prior-period pill when the prior period falls before the data', () => {
    // 90 days ending Jun 1: the prior quarter starts in early December, before
    // the data's first hire on Apr 1.
    renderOverview([summary({})], undefined, undefined, {
      dataDateRange: {
        earliestHire: new Date(2026, 3, 1), latestHire: null, earliestOffer: null,
        latestOffer: null, allTimeHires: 5, allTimeOffers: 6,
      },
    });
    expect(screen.getByTestId('prior-period-note').textContent).toMatch(/No prior period to compare: the first offer or hire on record is Apr 1, 2026\./);
  });

  it('shows no such line when the tiles carry their prior-period pills', () => {
    renderOverview([summary({})], undefined, PRIOR);
    expect(screen.queryByTestId('prior-period-note')).toBeNull();
  });
});

describe('OverviewTabV2 leaderboard pages', () => {
  it('shows ten recruiters a page, the page footer counting them all, never an inner scroller', () => {
    const board = Array.from({ length: 12 }, (_unused, i) => summary({
      recruiterId: `rec-${i + 1}`,
      recruiterName: `Recruiter ${String(i + 1).padStart(2, '0')}`,
      productivityIndex: 1 - i / 100,
    }));
    renderOverview(board);

    expect(screen.queryByRole('region', { name: 'Scrollable table rows' })).toBeNull();
    expect(screen.getByText('Recruiter 01')).toBeTruthy();
    expect(screen.getByText('Recruiter 10')).toBeTruthy();
    expect(screen.queryByText('Recruiter 11')).toBeNull();
    expect(screen.getByText('1–10 of 12')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(screen.getByText('Recruiter 12')).toBeTruthy();
    expect(screen.queryByText('Recruiter 01')).toBeNull();
  });
});

describe('OverviewTabV2 leaderboard export', () => {
  it('writes the Outreach, Screens and HM screens the leaderboard shows, blank where it shows "—"', () => {
    renderOverview([summary({}), UNATTRIBUTED], makeReport());
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }));
    expect(exportRecruiterSummaryCSV).toHaveBeenCalledTimes(1);
    const activity = exportRecruiterSummaryCSV.mock.calls[0][2];
    expect(typeof activity).toBe('function');
    // rec-1 on the Productivity report: 2 held screens, 0 held HM screens,
    // outreach unknown (Juicebox not connected). The engine's 12 and 7 are not written.
    expect(activity('rec-1', 'screens')).toBe(2);
    expect(activity('rec-1', 'hm_screens')).toBe(0);
    expect(activity('rec-1', 'outreach')).toBeNull();
    // The residual row reads "—" on screen, so blank in the file.
    expect(activity(UNATTRIBUTED_RECRUITER_ID, 'screens')).toBeNull();
  });
});

describe('OverviewTabV2 leaderboard: one person with two records', () => {
  // Ada has two records sharing an email; the Productivity page shows her
  // once (row rec-1, records rec-1 and rec-1b) with her whole count. The
  // leaderboard has a line per record: only one may carry that count.
  const merged = () => {
    const report = makeReport();
    return { ...report, rows: report.rows.map(r => (r.key === 'rec-1' ? { ...r, userIds: ['rec-1', 'rec-1b'] } : r)) };
  };
  const activityFor = (board: RecruiterSummary[]) => {
    renderOverview(board, merged());
    fireEvent.click(screen.getByRole('button', { name: /Export CSV/ }));
    return exportRecruiterSummaryCSV.mock.calls[exportRecruiterSummaryCSV.mock.calls.length - 1][2];
  };

  it('puts her screens on her primary record\'s line only, never on both', () => {
    const activity = activityFor([summary({}), summary({ recruiterId: 'rec-1b', recruiterName: 'Ada (old record)' })]);
    expect(activity('rec-1', 'screens')).toBe(2);
    expect(activity('rec-1b', 'screens')).toBeNull();
  });

  it('puts them on her other record\'s line when the primary has none', () => {
    const activity = activityFor([summary({ recruiterId: 'rec-1b', recruiterName: 'Ada (old record)' })]);
    expect(activity('rec-1b', 'screens')).toBe(2);
  });
});

describe('OverviewTabV2 help and phone layout', () => {
  it('help names the real score bands and keeps the accept-rate check', () => {
    renderOverview([summary({})]);
    fireEvent.click(screen.getByRole('button', { name: 'Show help' }));
    const text = document.body.textContent ?? '';
    expect(text).toContain('Health score under 80 reads On track, under 60 Behind, under 40 Critical');
    expect(text).toContain('Offer accept rate under 80%, the target the Command Center grades it on');
    expect(text).toContain('Pills under each number show the change vs the prior period');
    expect(text).toContain('Weighted hires:');
    expect(text).toContain('Weighted output per req:');
    expect(text).toContain('Health score:');
    expect(text).toContain('Offer accept rate:');
    expect(text).not.toContain('below 70');
  });

  it('folds Pipeline health on a phone with its readings as the summary', () => {
    renderOverview([summary({})]);
    const props = mockMobileSection.mock.calls.map(([p]) => p).find(p => p.id === 'ov-pipeline-health');
    expect(props).toBeTruthy();
    expect(props.title).toBe('Pipeline health');
    // No requisitions in this fixture, so there is no health summary to read.
    expect(props.summary).toBe('Insufficient data');
  });

  it('hides the chart panel title on a phone, where the section heading names it', () => {
    renderOverview([summary({})]);
    const heading = screen.getAllByText('Weekly funnel activity').find(el => el.closest('.max-md\\:\\[\\&_h3\\]\\:sr-only'));
    expect(heading).toBeTruthy();
  });
});
