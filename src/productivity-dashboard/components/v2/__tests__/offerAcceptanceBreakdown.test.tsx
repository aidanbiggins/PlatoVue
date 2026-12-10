// Offers page — the recruiter leaderboard is a split, not two views of one list.
// (These panels were on the Quality tab; offer acceptance lives on Offers.)
//
// A tenant with a single recruiter used to see that recruiter in BOTH panels:
// "Top performers" showed the top 5 of everyone, and a 50% acceptance rate
// carried a red badge under a green heading. Top Performers now means at or
// above the healthy threshold, Needs Attention means below it, and nobody can
// be in both.

import React from 'react';
import { render, screen, within } from '@testing-library/react';

import { OfferAcceptanceBreakdownV2 } from '../OfferAcceptanceBreakdownV2';
import { EvidenceProvider } from '../evidence';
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

jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: jest.fn() }));
const { useSoWhatRegister } = require('../../../hooks/useSoWhat');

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
  return render(<EvidenceProvider><OfferAcceptanceBreakdownV2 /></EvidenceProvider>);
}

function panel(heading: string): HTMLElement {
  const title = screen.getByText(heading);
  const el = title.closest('.glass-panel');
  if (!el) throw new Error(`no panel around "${heading}"`);
  return el as HTMLElement;
}

beforeEach(() => {
  candidateSeq = 0;
});

describe('Offers page — recruiter leaderboard split', () => {
  it('puts the only recruiter, at 50%, under Needs Attention and nowhere else', () => {
    const requisitions = [makeReq('r1', 'recA')];
    const candidates = [makeOffer('r1', 'accepted'), makeOffer('r1', 'declined')];

    renderTab(requisitions, candidates);

    expect(within(panel('Needs attention')).getByText('Ada Recruiter')).toBeTruthy();
    expect(within(panel('Top performers')).queryByText('Ada Recruiter')).toBeNull();
    expect(
      within(panel('Top performers')).getByText('No recruiter is at or above 80% with 2 or more decided offers.')
    ).toBeTruthy();
  });

  it('puts a recruiter above the threshold under Top Performers only', () => {
    const requisitions = [makeReq('r1', 'recB')];
    const candidates = [
      makeOffer('r1', 'accepted'),
      makeOffer('r1', 'accepted'),
      makeOffer('r1', 'accepted'),
      makeOffer('r1', 'accepted'),
      makeOffer('r1', 'accepted'),
      makeOffer('r1', 'accepted'),
      makeOffer('r1', 'accepted'),
      makeOffer('r1', 'accepted'),
      makeOffer('r1', 'accepted'),
      makeOffer('r1', 'declined'),
    ];

    renderTab(requisitions, candidates);

    expect(within(panel('Top performers')).getByText('Ben Recruiter')).toBeTruthy();
    expect(within(panel('Needs attention')).queryByText('Ben Recruiter')).toBeNull();
    expect(
      within(panel('Needs attention')).getByText('Every recruiter with 2 or more decided offers is at or above 80%.')
    ).toBeTruthy();
  });

  it('ranks Needs Attention from its own 1, worst first', () => {
    const requisitions = [makeReq('r1', 'recA'), makeReq('r2', 'recB'), makeReq('r3', 'recC')];
    const candidates = [
      // Ada: 0 of 2 accepted.
      makeOffer('r1', 'declined'), makeOffer('r1', 'declined'),
      // Ben: 1 of 2 accepted.
      makeOffer('r2', 'accepted'), makeOffer('r2', 'declined'),
      // Cyd: 2 of 2 accepted — belongs in the other panel.
      makeOffer('r3', 'accepted'), makeOffer('r3', 'accepted'),
    ];

    renderTab(requisitions, candidates);

    const needsAttention = panel('Needs attention');
    expect(within(needsAttention).getByText('Ada Recruiter')).toBeTruthy();
    expect(within(needsAttention).getByText('Ben Recruiter')).toBeTruthy();
    expect(within(needsAttention).queryByText('Cyd Recruiter')).toBeNull();
    // Own numbering, worst first: Ada is 1, Ben is 2.
    expect(within(needsAttention).getByText('1')).toBeTruthy();
    expect(within(needsAttention).getByText('2')).toBeTruthy();
    expect(within(needsAttention).queryByText('3')).toBeNull();

    expect(within(panel('Top performers')).getByText('Cyd Recruiter')).toBeTruthy();
  });

  it('excludes a recruiter whose offers are still pending, and says so', () => {
    const requisitions = [makeReq('r1', 'recA')];
    // Two offers out, neither answered: a rate would be a guess.
    const candidates = [makeOffer('r1', 'pending'), makeOffer('r1', 'pending')];

    renderTab(requisitions, candidates);

    expect(screen.queryByText('Ada Recruiter')).toBeNull();
    expect(within(panel('Needs attention')).getByText('No recruiter has 2 or more decided offers in this range.')).toBeTruthy();
  });

  it('counts decided offers, not offers out, on a leaderboard row', () => {
    const requisitions = [makeReq('r1', 'recA')];
    const candidates = [makeOffer('r1', 'accepted'), makeOffer('r1', 'declined'), makeOffer('r1', 'pending')];

    renderTab(requisitions, candidates);

    expect(within(panel('Needs attention')).getByText(/2 decided offers · 1 pending/)).toBeTruthy();
  });

  // "N pending" was offers minus decided, so an offer the company closed
  // (rejected with the offer out) read as pending while the drawer listed
  // only the true pending ones.
  it('names an offer closed without a decision as closed, not pending', () => {
    const requisitions = [makeReq('r1', 'recA')];
    const closed = { ...makeOffer('r1', 'pending'), disposition: 'Rejected' } as unknown as Candidate;
    const candidates = [makeOffer('r1', 'accepted'), makeOffer('r1', 'declined'), makeOffer('r1', 'pending'), closed];

    renderTab(requisitions, candidates);

    const row = within(panel('Needs attention')).getByText(/2 decided offers/);
    expect(row.textContent).toBe('2 decided offers · 1 pending · 1 closed, no decision');
  });

  it('reads the recruiter filter as the recruiter an offer is credited to, not the req owner', () => {
    // Ada owns r1; Ben is credited with both of its offers and owns r2.
    const requisitions = [makeReq('r1', 'recA'), makeReq('r2', 'recB')];
    const credited = (outcome: 'accepted' | 'declined') => ({ ...makeOffer('r1', outcome), credited_to_id: 'recB' }) as unknown as Candidate;
    const candidates = [credited('accepted'), credited('declined')];

    renderTab(requisitions, candidates, { recruiterIds: ['recB'] });

    expect(within(panel('Needs attention')).getByText('Ben Recruiter')).toBeTruthy();
    expect(screen.queryByText('Ada Recruiter')).toBeNull();
  });
});

// Ask / So what on the Offers page answers what it did on Quality: the same
// accept-rate cuts, under the same key names.
describe('Offers page — So what fact pack', () => {
  it('carries accept rate by function, the recruiter lists and the monthly trend', () => {
    const requisitions = [makeReq('r1', 'recA'), makeReq('r2', 'recB')];
    const candidates = [
      makeOffer('r1', 'accepted'), makeOffer('r1', 'declined'),
      makeOffer('r2', 'accepted'), makeOffer('r2', 'accepted'),
    ];
    renderTab(requisitions, candidates);
    const packs = (useSoWhatRegister as jest.Mock).mock.calls.map(c => c[0]).filter(Boolean);
    const pack = packs[packs.length - 1];
    expect(pack.page_id).toBe('diagnose-offers');
    expect(pack.page_label).toBe('Offers');
    expect(pack.data.offer_acceptance_by_function).toEqual([{ function: 'Engineering', accept_rate: 0.75, decided_offers: 4 }]);
    expect(pack.data.top_recruiters).toEqual([{ name: 'Ben Recruiter', accept_rate: 1, decided_offers: 2 }]);
    expect(pack.data.bottom_recruiters).toEqual([{ name: 'Ada Recruiter', accept_rate: 0.5, decided_offers: 2 }]);
    expect(pack.data.oa_trend).toEqual([expect.objectContaining({ month: '2026-06', offers: 4 })]);
    expect(pack.valid_key_paths).toEqual(expect.arrayContaining(['offer_acceptance_by_function', 'top_recruiters', 'bottom_recruiters', 'oa_trend']));
  });
});
