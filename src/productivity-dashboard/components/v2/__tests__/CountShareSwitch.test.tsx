/**
 * The # / % switch: one control for panels whose groups add up to a total.
 * '#' first; '%' shows each group's share of the stated total in whole
 * percents ("<1%" for a share that would round to none), the bars keep their
 * shape, and a bar opens the same rows either way.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { CountShareSwitch, countAndShare, countOrShare, formatShare, pctTick, sharePct, useCountShare } from '../CountShareSwitch';
import { NA } from '../format';
import { OffersTabV2 } from '../OffersTabV2';
import { SourceEffectivenessTabV2 } from '../SourceEffectivenessTabV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters } from '../../../types/metrics';
import type { SourceEffectivenessMetrics, SourceMetrics } from '../../../types';

// The chart is drawn as its data, so a test can read what each bar plots.
jest.mock('recharts', () => {
  const R = require('react');
  const stubs: Record<string, unknown> = {
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) => R.createElement('div', null, children),
    BarChart: ({ data }: { data: unknown[] }) => R.createElement('pre', { 'data-testid': 'bar-chart' }, JSON.stringify(data)),
  };
  // Every other chart part draws nothing.
  return new Proxy(stubs, { get: (target, key) => (key === '__esModule' ? undefined : target[key as string] ?? (() => null)) });
});
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn(), default: jest.fn() }));
jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../evidence', () => ({ useEvidence: jest.fn() }));

const { useIsMobile } = require('../../../hooks/useIsMobile');
const { useDashboard } = require('../../../hooks/useDashboardContext');
const { useEvidence } = require('../evidence');

describe('formatShare', () => {
  it('reads whole percents of the total, "<1%" for a share that would round to none, and NA with no total', () => {
    expect(formatShare(0, 186)).toBe('0%');
    expect(formatShare(12, 186)).toBe('6%');
    expect(formatShare(3, 1000)).toBe('<1%');
    expect(formatShare(6, 1000)).toBe('1%');
    expect(formatShare(186, 186)).toBe('100%');
    expect(formatShare(0, 0)).toBe(NA);
    expect(countAndShare(12, 186)).toBe('12 of 186, 6%');
    expect(countOrShare('count', 1234, 5000)).toBe('1,234');
    expect(countOrShare('share', 1234, 5000)).toBe('25%');
    expect(sharePct(1, 4)).toBe(25);
    expect(pctTick(0.3)).toBe('<1%');
    expect(pctTick(12.6)).toBe('13%');
  });
});

function Harness() {
  const [mode, setMode] = useCountShare();
  return (
    <>
      <CountShareSwitch value={mode} onChange={setMode} ariaLabel="Show hires as" />
      <span data-testid="shown">{countOrShare(mode, 12, 186)}</span>
    </>
  );
}

it('renders # and %, starts on #, and switches', () => {
  render(<Harness />);
  const group = screen.getByRole('group', { name: 'Show hires as' });
  expect(within(group).getAllByRole('button').map(b => b.textContent)).toEqual(['#', '%']);
  expect(within(group).getByRole('button', { name: '#' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByTestId('shown').textContent).toBe('12');
  fireEvent.click(within(group).getByRole('button', { name: '%' }));
  expect(screen.getByTestId('shown').textContent).toBe('6%');
});

const plotted = (chart: HTMLElement) => (JSON.parse(chart.textContent ?? '[]') as { plotted: number }[]).map(d => Math.round(d.plotted * 10) / 10);

describe('Source mix', () => {
  const source = (name: string, candidates: number, hires: number): SourceMetrics => ({
    source: name, totalCandidates: candidates, hires, hireRate: candidates > 0 ? hires / candidates : null,
    offers: hires, offerAcceptRate: 1, medianTimeToHire: 30, screenPassRate: 1, onsitePassRate: 1,
    funnel: [], candidateIds: [], offerIds: [], hireIds: [],
  });
  const data: SourceEffectivenessMetrics = {
    bySource: [source('Agency', 300, 30), source('Referral', 100, 10), source('Inbound', 100, 0)],
    bestSource: null, worstSource: null, totalCandidates: 500, totalHires: 40, sourceDistribution: [],
  } as unknown as SourceEffectivenessMetrics;

  beforeEach(() => {
    (useIsMobile as jest.Mock).mockReturnValue(false);
    useDashboard.mockReturnValue({
      state: {
        isLoading: false, workerCCDone: true,
        dataStore: { requisitions: [], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: null },
        filters: { dateRange: { startDate: new Date('2026-06-01T00:00:00Z'), endDate: new Date('2026-09-01T00:00:00Z') }, useWeighted: false, normalizeByLoad: false } as MetricFilters,
      },
    });
    useEvidence.mockReturnValue({ openEvidence: jest.fn(), closeEvidence: () => {} });
  });

  it('gives Hires and Candidates by source the switch, each over its own total, and leaves Hire rate alone', () => {
    render(<SourceEffectivenessTabV2 data={data} />);
    expect(screen.queryByRole('group', { name: 'Show hire rate by source as' })).toBeNull();
    const [hires, candidates] = screen.getAllByTestId('bar-chart');
    expect(plotted(hires)).toEqual([30, 10]);
    fireEvent.click(within(screen.getByRole('group', { name: 'Show hires by source as' })).getByRole('button', { name: '%' }));
    // Of 40 hires: 75% and 25%, the same shape as 30 : 10.
    expect(plotted(screen.getAllByTestId('bar-chart')[0])).toEqual([75, 25]);
    expect(plotted(candidates)).toEqual([300, 100, 100]);
    fireEvent.click(within(screen.getByRole('group', { name: 'Show candidates by source as' })).getByRole('button', { name: '%' }));
    expect(plotted(screen.getAllByTestId('bar-chart')[1])).toEqual([60, 20, 20]);
  });
});

describe('Offers: decline reasons and equity', () => {
  const range = { startDate: new Date('2026-06-01T00:00:00Z'), endDate: new Date('2026-09-01T00:00:00Z') };
  const declined = (id: string, reason: string) => ({
    candidate_id: id, req_id: 'R1', disposition: 'Rejected',
    applied_at: new Date('2026-05-01T00:00:00Z'),
    offer_extended_at: new Date(Date.UTC(2026, 6, 1)),
    offer_accepted_at: null,
    offer_declined_at: new Date(Date.UTC(2026, 6, 5)),
    rejection_reason: reason,
  });
  // Eleven declines with a reason: Compensation 4, seven reasons with one each.
  const candidates = [
    ...[1, 2, 3, 4].map(i => declined(`C${i}`, 'Compensation')),
    ...['Location', 'Counter offer', 'Title', 'Timing', 'Team', 'Remote', 'Benefits'].map((r, i) => declined(`D${i}`, r)),
  ];

  beforeEach(() => {
    useDashboard.mockReturnValue({
      state: {
        isLoading: false, workerCCDone: true, loadingState: { hasOverviewMetrics: true },
        dataStore: {
          requisitions: [{ req_id: 'R1', req_title: 'Platform Engineer', recruiter_id: 'u1', hiring_manager_id: 'u2', status: 'Open', opened_at: new Date('2026-01-01T00:00:00Z') }],
          candidates, events: [], users: [{ user_id: 'u1', name: 'Rae Recruiter' }, { user_id: 'u2', name: 'Hal Manager' }],
          config: DEFAULT_CONFIG, lastImportAt: null,
        },
        filters: { dateRange: range, useWeighted: false, normalizeByLoad: false } as MetricFilters,
      },
    });
    useEvidence.mockReturnValue({ openEvidence: jest.fn(), closeEvidence: () => {} });
  });

  it('shows Equity groups as a share of the offers that included equity', () => {
    (useIsMobile as jest.Mock).mockReturnValue(false);
    const types = ['RSU', 'RSU', 'RSU', 'Options', 'None'];
    const state = useDashboard().state;
    useDashboard.mockReturnValue({ state: { ...state, dataStore: { ...state.dataStore, candidates: candidates.slice(0, 5).map((c, i) => ({ ...c, offer_equity_type: types[i], offer_equity_amount: types[i] === 'None' ? null : 1000 })) } } });
    render(<OffersTabV2 />);
    const chart = () => within(screen.getByRole('img', { name: 'Offers by equity type, with accept rate' })).getByTestId('bar-chart');
    expect(plotted(chart())).toEqual([3, 1]);
    fireEvent.click(within(screen.getAllByRole('group', { name: 'Show equity as' })[0]).getByRole('button', { name: '%' }));
    // Of the 4 offers with equity (the "None" offer recorded no equity): 75% and 25%.
    expect(plotted(chart())).toEqual([75, 25]);
  });

  it('on a phone draws the top six reasons, each as a share of all eleven declines with a reason', () => {
    (useIsMobile as jest.Mock).mockReturnValue(true);
    render(<OffersTabV2 />);
    fireEvent.click(screen.getByRole('button', { name: /^Why candidates declined/ }));
    const counts = within(screen.getByRole('img', { name: 'Reasons candidates declined offers, by count' })).getByTestId('bar-chart');
    expect(plotted(counts)).toEqual([4, 1, 1, 1, 1, 1]);
    const group = screen.getAllByRole('group', { name: 'Show decline reasons as' })[0];
    fireEvent.click(within(group).getByRole('button', { name: '%' }));
    const shares = within(screen.getByRole('img', { name: 'Reasons candidates declined offers, by share of declines with a reason' })).getByTestId('bar-chart');
    // 4 of 11 and 1 of 11, not of the six shown (which would make 44%).
    expect(plotted(shares)).toEqual([36.4, 9.1, 9.1, 9.1, 9.1, 9.1]);
  });
});
