/**
 * Offers: missing data reads as missing, not as a finding.
 *
 * With no offer amounts, bands, equity or sign-on on any offer in range, the
 * screen used to draw a one-bar "Not comparable" chart with a scale toggle,
 * two half-page "not recorded" panels, and seven dash-only table columns.
 * Now the band panel lists why nothing could be scored (each line opens its
 * offers), the two term panels fold into one notice, the dash-only columns
 * are hidden with one line saying so, and the accept-rate tile names its
 * decided-only denominator.
 */

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';

import { OffersTabV2, declinesWithoutReasonSub } from '../OffersTabV2';
import { OFFERS_PAGE_HELP, OFFERS_PANEL_HELP } from '../../../help/pageHelp';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters } from '../../../types/metrics';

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

const { useDashboard } = require('../../../hooks/useDashboardContext');
const { useEvidence } = require('../evidence');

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

function renderOffers(openEvidence = jest.fn()) {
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
    },
  });
  useEvidence.mockReturnValue({ openEvidence, closeEvidence: () => {} });
  render(<OffersTabV2 />);
  return openEvidence;
}

describe('OffersTabV2 with no comp, equity or sign-on data', () => {
  it('says the missing comp data once: one notice, no Within band tile, no band panel, no scale toggle', () => {
    const openEvidence = renderOffers();
    expect(screen.queryByRole('group', { name: 'Axis scale' })).toBeNull();
    expect(screen.queryByText('Within band')).toBeNull();
    expect(screen.queryByText('Offers by band position')).toBeNull();
    expect(screen.queryByText('Declines without a reason')).toBeNull();
    expect(screen.getAllByText('Offer amount, band, equity and sign-on are not on any offer in range')).toHaveLength(1);
    expect(screen.queryByText('Equity and sign-on bonus are not recorded')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'View the offers' }));
    const request = openEvidence.mock.calls[0][0];
    expect(request.title).toBe('Equity and sign-on bonus not recorded');
    expect(request.sections[0].rows).toHaveLength(3);
  });

  it('hides the dash-only detail columns and says which, with a row count', () => {
    renderOffers();
    // Every comp column is gone, so the caption says so once instead of listing five names the page has already explained.
    expect(screen.getByText('Comp columns hidden: not recorded on any offer in range.')).toBeTruthy();
    const table = screen.getByRole('table', { name: /comp band position/i });
    const headers = within(table).getAllByRole('columnheader').map((th) => th.textContent?.trim());
    for (const gone of ['Band min', 'Mid', 'Max', 'Offer', 'Position', 'Equity', 'Sign-on']) {
      expect(headers).not.toContain(gone);
    }
    expect(headers.join(' ')).toMatch(/Outcome/);
  });

  it('hides the reason column when nothing in range was declined, and says why', () => {
    renderOffers();
    expect(screen.getByText('Reason hidden: no offer in range was declined.')).toBeTruthy();
    const headers = within(screen.getByRole('table', { name: /comp band position/i })).getAllByRole('columnheader').map((th) => th.textContent?.trim());
    expect(headers).not.toContain('Reason');
  });

  it('names the accept rate denominator: decided offers, pending out', () => {
    renderOffers();
    expect(screen.getByText('Offer accept rate')).toBeTruthy();
    expect(screen.getByText('2 of 2 decided · 1 still pending')).toBeTruthy();
  });
});

describe('Declines without a reason tile line', () => {
  it('says there were no declines rather than "0 · no reason recorded"', () => {
    expect(declinesWithoutReasonSub(0)).toBe('No declines in range');
  });
  it('names what the count is out of', () => {
    expect(declinesWithoutReasonSub(1)).toBe('of 1 decline');
    expect(declinesWithoutReasonSub(12)).toBe('of 12 declines');
  });
});

// Offer acceptance lives on Offers. The accept rate cut by function, by month
// and by recruiter moved here from the Quality tab, so the page shows
// everything Quality used to.
describe('OffersTabV2 carries the accept-rate cuts that moved from Quality', () => {
  it('shows the by-function panel and both recruiter lists, with the recruiter placed by accept rate', () => {
    renderOffers();
    expect(screen.getByText('Offer accept rate by function')).toBeTruthy();
    expect(screen.getByText('Top performers')).toBeTruthy();
    expect(screen.getByText('Needs attention')).toBeTruthy();
    // Rae is credited with both decided offers, both accepted: 100%, above the healthy line.
    const top = screen.getByText('Top performers').closest('.glass-panel') as HTMLElement;
    expect(within(top).getByText('Rae Recruiter')).toBeTruthy();
    // The rate and who each list holds are behind each panel's "?": the page help's own sentences.
    expect(OFFERS_PAGE_HELP.howItWorks).toContain(OFFERS_PANEL_HELP.acceptRateCuts);
    expect(OFFERS_PAGE_HELP.howItWorks).toContain(OFFERS_PANEL_HELP.recruiterLists);
    for (const title of ['Offer accept rate by function', 'Top performers', 'Needs attention']) {
      expect(screen.getByRole('button', { name: `About ${title}` })).toBeTruthy();
    }
  });

  it('opens a recruiter row\'s offers in the shared drawer', () => {
    const openEvidence = renderOffers();
    const top = screen.getByText('Top performers').closest('.glass-panel') as HTMLElement;
    fireEvent.click(within(top).getByRole('button', { name: /Rae Recruiter: 100% offer acceptance over 2 decided offers/ }));
    const request = openEvidence.mock.calls[0][0];
    expect(request.title).toBe('Rae Recruiter');
    expect(request.sections.map((s: { key: string }) => s.key)).toEqual(expect.arrayContaining(['accepted', 'declined', 'pending']));
  });
});
