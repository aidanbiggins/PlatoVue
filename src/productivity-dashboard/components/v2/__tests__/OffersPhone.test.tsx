/**
 * Offers on a phone (below 768px): the header is the question, the help and
 * one ⋯ menu, which holds the offer export.
 */

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';

import { OffersTabV2 } from '../OffersTabV2';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters } from '../../../types/metrics';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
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
jest.mock('../../../services/exportService', () => ({
  ...jest.requireActual('../../../services/exportService'),
  downloadCSV: jest.fn(),
}));

const { useDashboard } = require('../../../hooks/useDashboardContext');
const { useEvidence } = require('../evidence');
const { downloadCSV } = require('../../../services/exportService');

const range = { startDate: new Date('2026-06-01T00:00:00Z'), endDate: new Date('2026-09-01T00:00:00Z') };
const req = {
  req_id: 'R1', req_title: 'Platform Engineer', recruiter_id: 'u1', hiring_manager_id: 'u2',
  status: 'Open', opened_at: new Date('2026-01-01T00:00:00Z'),
};
const offer = (id: string, day: number, extra: Record<string, unknown> = {}) => ({
  candidate_id: id, req_id: 'R1', disposition: 'Active',
  applied_at: new Date('2026-05-01T00:00:00Z'),
  offer_extended_at: new Date(Date.UTC(2026, 6, day)),
  offer_accepted_at: null,
  ...extra,
});
const candidates = [
  offer('C1', 1, { offer_accepted_at: new Date(Date.UTC(2026, 6, 3)), disposition: 'Hired', hired_at: new Date(Date.UTC(2026, 7, 1)) }),
  offer('C2', 2, { offer_accepted_at: new Date(Date.UTC(2026, 6, 4)), disposition: 'Hired', hired_at: new Date(Date.UTC(2026, 7, 2)) }),
  offer('C3', 3),
];

function renderOffers(memberAccess: unknown = undefined) {
  useDashboard.mockReturnValue({
    state: {
      isLoading: false,
      workerCCDone: true,
      loadingState: { hasOverviewMetrics: true },
      dataStore: {
        requisitions: [req], candidates, events: [],
        users: [{ user_id: 'u1', name: 'Rae Recruiter' }, { user_id: 'u2', name: 'Hal Manager' }],
        config: DEFAULT_CONFIG, lastImportAt: null,
      },
      filters: { dateRange: range, useWeighted: false, normalizeByLoad: false } as MetricFilters,
      memberAccess,
    },
  });
  useEvidence.mockReturnValue({ openEvidence: jest.fn(), closeEvidence: () => {} });
  return render(<OffersTabV2 />);
}

const openMore = () => {
  fireEvent.keyDown(screen.getByRole('button', { name: 'More for this page' }), { key: 'ArrowDown' });
  return screen.getByRole('menu');
};

beforeEach(() => downloadCSV.mockReset());

describe('Offers body on a phone', () => {
  const follows = (later: Node, earlier: Node) => !!(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);

  it('says pay is hidden in one line above the tiles, and why under the content', () => {
    renderOffers({ pages: null, lockedFilters: null, hideOfferPay: true });
    const title = screen.getByText('Offer pay is hidden for your account');
    const why = screen.getByText(/^An admin in your organization hid base salary/);
    expect(follows(screen.getByRole('button', { name: /^Offers: / }), title)).toBe(true);
    // The why comes after the last section, Offer detail.
    expect(follows(why, screen.getByRole('heading', { name: 'Offer detail' }))).toBe(true);
  });

  it('folds each section as a bare row, as Overview does, with its body as the card', () => {
    renderOffers();
    const fold = screen.getByRole('button', { name: /^Why candidates declined/ });
    expect(fold.closest('.glass-panel')).toBeNull();
    fireEvent.click(fold);
    expect(screen.getByText('No declined offers in range').closest('.glass-panel')).not.toBeNull();
  });
});

describe('Offer term tiles on a phone', () => {
  it('stack the Equity tiles so each label and caption reads in full', () => {
    useDashboard.mockReturnValue({
      state: {
        isLoading: false,
        workerCCDone: true,
        loadingState: { hasOverviewMetrics: true },
        dataStore: {
          requisitions: [req],
          candidates: candidates.map((c, i) => ({ ...c, offer_equity_type: i < 2 ? 'RSU' : 'None', offer_equity_amount: i < 2 ? 1000 : null })),
          events: [],
          users: [{ user_id: 'u1', name: 'Rae Recruiter' }, { user_id: 'u2', name: 'Hal Manager' }],
          config: DEFAULT_CONFIG, lastImportAt: null,
        },
        filters: { dateRange: range, useWeighted: false, normalizeByLoad: false } as MetricFilters,
      },
    });
    useEvidence.mockReturnValue({ openEvidence: jest.fn(), closeEvidence: () => {} });
    render(<OffersTabV2 />);
    fireEvent.click(screen.getByRole('button', { name: /^Equity/ }));
    const tile = screen.getByText('Included equity').closest('button') as HTMLElement;
    // One tile per row below 768; three across from 768 up, as before.
    expect((tile.parentElement as HTMLElement).className).toMatch(/(^| )grid-cols-1( |$)/);
    expect((tile.parentElement as HTMLElement).className).toContain('md:grid-cols-3');
    // Wraps on a phone, cut with an ellipsis only from 768 up.
    for (const line of Array.from(tile.children)) expect(line.className).not.toMatch(/(^| )truncate( |$)/);
    expect(screen.getByText('Included equity').className).toContain('md:truncate');
  });
});

describe('Offers header on a phone', () => {
  it('moves the offer export into ⋯, run inside the tap', () => {
    renderOffers();
    expect(screen.queryByRole('button', { name: /Export CSV/ })).toBeNull();
    const menu = openMore();
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Export offers (CSV)' }));
    expect(downloadCSV).toHaveBeenCalledTimes(1);
    expect(downloadCSV.mock.calls[0][1]).toBe('offers.csv');
  });
});
