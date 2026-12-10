// Quality tab — late-stage fallout cards. (The recruiter leaderboard and the
// other accept-rate cuts moved to the Offers page: offerAcceptanceBreakdown.test.tsx.)

import React from 'react';
import { render, screen, within, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import { QualityTabV2 } from '../QualityTabV2';
import { EvidenceProvider } from '../evidence';
import { QUALITY_PAGE_HELP } from '../../../help/pageHelp';
import { DEFAULT_CONFIG } from '../../../types/config';
import type { MetricFilters } from '../../../types/metrics';
import type { Candidate, Requisition, User } from '../../../types/entities';

const WINDOW_START = new Date('2026-06-01T00:00:00Z');
const WINDOW_END = new Date('2026-09-01T00:00:00Z');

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

function makeReq(req_id: string, recruiter_id: string): Requisition {
  return {
    req_id,
    recruiter_id,
    req_title: 'Process Engineer',
    function: 'Engineering',
    job_family: null,
    level: null,
    location_type: null,
    location_region: null,
    location_city: null,
    business_unit: null,
    hiring_manager_id: 'hm1',
    opened_at: WINDOW_START,
    closed_at: null,
    status: 'Open',
  } as unknown as Requisition;
}

let candidateSeq = 0;
function makeOffer(req_id: string, outcome: 'accepted' | 'declined' | 'pending'): Candidate {
  candidateSeq += 1;
  return {
    candidate_id: `c${candidateSeq}`,
    req_id,
    current_stage: 'OFFER',
    disposition: null,
    applied_at: new Date('2026-06-02T00:00:00Z'),
    first_contacted_at: null,
    offer_extended_at: new Date('2026-06-10T00:00:00Z'),
    offer_accepted_at: outcome === 'accepted' ? new Date('2026-06-20T00:00:00Z') : null,
    offer_declined_at: outcome === 'declined' ? new Date('2026-06-20T00:00:00Z') : null,
    withdrawn_at: null,
    hired_at: null,
  } as unknown as Candidate;
}

const users: User[] = [
  { user_id: 'recA', name: 'Ada Recruiter' } as unknown as User,
  { user_id: 'recB', name: 'Ben Recruiter' } as unknown as User,
  { user_id: 'recC', name: 'Cyd Recruiter' } as unknown as User,
];

function renderTab(requisitions: Requisition[], candidates: Candidate[], filters: Partial<MetricFilters> = {}) {
  useDashboard.mockReturnValue({
    state: {
      dataStore: { requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, lastImportAt: WINDOW_END },
      filters: {
        dateRange: { startDate: WINDOW_START, endDate: WINDOW_END },
        useWeighted: false,
        normalizeByLoad: false,
        ...filters,
      } as MetricFilters,
    },
  });
  return render(<QualityTabV2 />);
}


beforeEach(() => {
  candidateSeq = 0;
});

// "Withdrew after offer, not a decline" counts only a withdrawal dated on or
// after the offer. A withdrawal with no date cannot be placed, so the card's
// count is a floor: it once read "0 of N · target 10% or lower", a pass, while
// the cohort held undated withdrawals the Offers page lists as closed.
describe('Quality tab — the withdrew-after-offer card names what it cannot place', () => {
  it('names the undated withdrawals in the subtitle and lists them apart in the drawer', async () => {
    const requisitions = [makeReq('r1', 'recA')];
    const undated = { ...makeOffer('r1', 'pending'), disposition: 'Withdrawn' } as unknown as Candidate;
    const candidates = [makeOffer('r1', 'accepted'), makeOffer('r1', 'declined'), undated];

    useDashboard.mockReturnValue({
      state: {
        dataStore: { requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, lastImportAt: WINDOW_END },
        filters: { dateRange: { startDate: WINDOW_START, endDate: WINDOW_END }, useWeighted: false, normalizeByLoad: false } as MetricFilters,
      },
    });
    render(<EvidenceProvider><QualityTabV2 /></EvidenceProvider>);

    expect(screen.getByText('0 of 3 candidates · 1 withdrawal with no date, not placed · target ≤10%')).toBeTruthy();
    const tile = screen.getByRole('button', { name: 'Withdrew after offer, not a decline: 0%' });
    // Unknown is not a pass: no status stripe on the card.
    expect(tile.closest('[data-kpi-card]')?.querySelector('[data-kpi-status]')).toBeNull();
    fireEvent.click(tile);
    const dialog = await screen.findByRole('dialog', { name: /Withdrew after offer, not a decline/ });
    expect(within(dialog).getAllByText(/Withdrew, no date \(not placed, not counted\)/).length).toBeGreaterThan(0);
    expect(within(dialog).getByText(/1 withdrew with no date/)).toBeTruthy();
  });

  it('adds nothing when every withdrawal in the cohort is dated', () => {
    renderTab([makeReq('r1', 'recA')], [makeOffer('r1', 'accepted'), makeOffer('r1', 'declined')]);
    expect(screen.getByText('0 of 2 candidates · target ≤10%')).toBeTruthy();
    expect(screen.queryByText(/with no date, not placed/)).toBeNull();
  });
});

// Offer acceptance lives on the Offers page. Quality no longer draws the
// accept rate by function, by month or by recruiter; one line links to Offers.
describe('Quality tab — offer acceptance moved to the Offers page', () => {
  it('has no accept-rate panels, and links to Offers in their place', () => {
    const requisitions = [makeReq('r1', 'recA')];
    const candidates = [makeOffer('r1', 'accepted'), makeOffer('r1', 'accepted'), makeOffer('r1', 'declined')];
    useDashboard.mockReturnValue({
      state: {
        dataStore: { requisitions, candidates, events: [], users, config: DEFAULT_CONFIG, lastImportAt: WINDOW_END },
        filters: { dateRange: { startDate: WINDOW_START, endDate: WINDOW_END }, useWeighted: false, normalizeByLoad: false } as MetricFilters,
      },
    });
    render(<MemoryRouter><EvidenceProvider><QualityTabV2 /></EvidenceProvider></MemoryRouter>);

    expect(screen.queryByText('Offer accept rate by function')).toBeNull();
    expect(screen.queryByText('Offer accept rate by month')).toBeNull();
    expect(screen.queryByText('Top performers')).toBeNull();
    expect(screen.queryByText('Needs attention')).toBeNull();
    expect(screen.queryByText('Ada Recruiter')).toBeNull();
    // The fallout tiles stay, under a title whose "?" says how fallout is counted.
    expect(screen.getByText('Late-stage fallout')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'About Late-stage fallout' })).toBeTruthy();
    expect(screen.getByText('Offers declined')).toBeTruthy();
    const line = document.querySelector('[data-moved-to="diagnose:offers"]') as HTMLElement;
    expect(line.textContent).toBe('Offer acceptance lives on Offers.');
    expect(within(line).getByRole('button', { name: 'Offers' })).toBeTruthy();
    // Which cuts moved is said in the page's help, not on the line.
    expect(QUALITY_PAGE_HELP.whatYouSee).toContain('Offer acceptance, by function, month and recruiter, lives on the Offers page.');
    // Neither the fallout section nor the wait tiles carry a caption: the waits show their target only.
    expect(screen.queryByText('Candidates lost after significant investment')).toBeNull();
    expect(screen.getByText('Target ≤2d')).toBeTruthy();
    expect(screen.queryByText(/Median wait/)).toBeNull();
  });
});
