/**
 * Source mix on a phone (below 768px): the header is the question, the help
 * and one ⋯ menu, which holds the source performance export; Group by stays
 * the page's one visible switch; the funnel matrix folds as a bare row that
 * opens its card.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';

import { SourceEffectivenessTabV2 } from '../SourceEffectivenessTabV2';
import { SOURCE_MIX_PAGE_HELP } from '../../../help/pageHelp';
import type { SourceEffectivenessMetrics, SourceMetrics } from '../../../types';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters } from '../../../types/metrics';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  AnimatedCardRow: ({ children, className }: { children: React.ReactNode; className?: string }) => <div className={className}>{children}</div>,
}));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../evidence', () => ({ useEvidence: jest.fn() }));
jest.mock('../../../services/exportService', () => ({
  ...jest.requireActual('../../../services/exportService'),
  downloadCSV: jest.fn(),
}));

const { useDashboard } = require('../../../hooks/useDashboardContext');
const { useEvidence } = require('../evidence');
const { downloadCSV } = require('../../../services/exportService');

const stage = (name: string, entered: number, passed: number) => ({
  stage: name, entered, passed, passRate: entered > 0 ? passed / entered : null, enteredIds: [], passedIds: [],
});
const source = (name: string, candidates: number, hires: number): SourceMetrics => ({
  source: name,
  totalCandidates: candidates,
  hires,
  hireRate: candidates > 0 ? hires / candidates : null,
  offers: hires + 2,
  offerAcceptRate: 1,
  medianTimeToHire: 30,
  screenPassRate: 1,
  onsitePassRate: 0.8,
  funnel: [stage('Screen', candidates, candidates), stage('HM Screen', candidates, Math.round(candidates * 0.7)), stage('Onsite', 50, 40), stage('Offer', 60, 15), stage('Hired', hires, hires)],
  candidateIds: [], offerIds: [], hireIds: [],
});

const data: SourceEffectivenessMetrics = {
  bySource: [source('Agency', 126, 22), source('Inbound', 126, 20), source('Referral', 107, 18)],
  bestSource: { name: 'Agency', hireRate: 22 / 60, hires: 22, totalCandidates: 126 },
  worstSource: { name: 'Referral', hireRate: 18 / 107, hires: 18, totalCandidates: 107 },
  totalCandidates: 359,
  totalHires: 60,
  sourceDistribution: [],
};

function renderTab(bySource?: SourceEffectivenessMetrics) {
  useDashboard.mockReturnValue({
    state: {
      isLoading: false,
      workerCCDone: true,
      dataStore: { requisitions: [], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: null },
      filters: {
        dateRange: { startDate: new Date('2026-06-01T00:00:00Z'), endDate: new Date('2026-09-01T00:00:00Z') },
        useWeighted: false,
        normalizeByLoad: false,
      } as MetricFilters,
    },
  });
  useEvidence.mockReturnValue({ openEvidence: jest.fn(), closeEvidence: () => {} });
  return render(<SourceEffectivenessTabV2 data={data} dataBySource={bySource} />);
}

const openMore = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

beforeEach(() => downloadCSV.mockReset());

describe('Source mix body on a phone', () => {
  it('keeps the matrix legend, and says what the Offer column counts in the help', () => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: /^Funnel pass-through rates/ }));
    expect(screen.getByText(/Under 40%/)).toBeTruthy();
    expect(screen.queryByText(/The Offer column is accepted offers out of decided offers/)).toBeNull();
    expect(SOURCE_MIX_PAGE_HELP.howItWorks).toMatch(/each cell is the share of that source's candidates who reached the stage and then moved past it \(passed over entered\); the Offer column is the same rule/);
  });

  it('folds the funnel matrix as a bare row, as most pages do, with its body as the card', () => {
    renderTab();
    const fold = screen.getByRole('button', { name: /^Funnel pass-through rates/ });
    expect(fold.closest('.glass-panel')).toBeNull();
    fireEvent.click(fold);
    const body = document.getElementById(fold.getAttribute('aria-controls') as string) as HTMLElement;
    expect(body.firstElementChild?.classList.contains('glass-panel')).toBe(true);
  });

  it('keeps Group by as the page\'s one visible switch, filling its row', () => {
    renderTab(data);
    const groupBy = screen.getByRole('group', { name: 'Group sources by' });
    expect(groupBy.className).toContain('w-full');
    expect(within(groupBy).getByRole('button', { name: 'Channel' })).toBeTruthy();
    expect(within(groupBy).getByRole('button', { name: 'Source' })).toBeTruthy();
    // The label is read, not seen: the switch is the row.
    expect(screen.queryByText('Group by')).toBeNull();
  });
});

describe('Source mix header on a phone', () => {
  it('moves the source performance export into ⋯, run inside the tap', () => {
    renderTab();
    expect(screen.queryByRole('button', { name: /Export CSV/ })).toBeNull();
    const menu = openMore();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Export source performance (CSV)' }));
    expect(downloadCSV).toHaveBeenCalledTimes(1);
    expect(downloadCSV.mock.calls[0][1]).toBe('source-performance.csv');
  });
});
