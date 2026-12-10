import { buildOfferAnalysis, currencyBlockOrder, offerOutcomeOf } from '../offerAnalysisService';
import type { Candidate, Requisition, User } from '../../types/entities';
import { CandidateDisposition, CanonicalStage, RequisitionStatus, LocationType, LocationRegion } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';

const d = (iso: string) => new Date(iso);

function req(overrides: Partial<Requisition> & { req_id: string }): Requisition {
  return {
    req_title: 'Engineer',
    function: 'Engineering',
    job_family: 'Exempt',
    level: 'P3',
    location_type: LocationType.Onsite,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_currency: 'USD',
    comp_band_min: 100,
    comp_band_mid: 120,
    comp_band_max: 140,
    opened_at: d('2026-01-01T00:00:00Z'),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'hm1',
    recruiter_id: 'rec1',
    business_unit: null,
    headcount_type: null,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    ...overrides,
  } as Requisition;
}

function cand(overrides: Partial<Candidate> & { candidate_id: string }): Candidate {
  return {
    req_id: 'R1',
    name: null,
    source: 'Other',
    applied_at: d('2026-05-01T00:00:00Z'),
    first_contacted_at: null,
    current_stage: CanonicalStage.OFFER,
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    hired_at: null,
    rejected_at: null,
    withdrawn_at: null,
    offer_extended_at: d('2026-07-01T00:00:00Z'),
    offer_accepted_at: null,
    offer_currency: 'USD',
    offer_sign_on_bonus_currency: 'USD',
    ...overrides,
  } as Candidate;
}

const users: User[] = [
  { user_id: 'rec1', name: 'Rae Recruiter', role: 'Recruiter' } as User,
  { user_id: 'hm1', name: 'Hal Manager', role: 'HiringManager' } as User,
];

const filters: MetricFilters = {
  dateRange: { startDate: d('2026-06-01T00:00:00Z'), endDate: d('2026-09-01T00:00:00Z') },
} as MetricFilters;

describe('buildOfferAnalysis', () => {
  it('classifies band position, outcome, and reason per offer', () => {
    const reqs = [req({ req_id: 'R1', req_number: 'JR1' })];
    const cands = [
      cand({ candidate_id: 'a', offer_base_salary: 125, offer_accepted_at: d('2026-07-05T00:00:00Z') }),
      cand({ candidate_id: 'b', offer_base_salary: 150, offer_declined_at: d('2026-07-06T00:00:00Z'), rejection_reason: 'Compensation' }),
      cand({ candidate_id: 'c', offer_base_salary: 90, withdrawn_at: d('2026-07-08T00:00:00Z') }),
      cand({ candidate_id: 'd', offer_base_salary: null }),
    ];
    const a = buildOfferAnalysis({ candidates: cands, requisitions: reqs, users, filters });
    expect(a.total).toBe(4);
    const byId = Object.fromEntries(a.offers.map((o) => [o.candidateId, o]));
    expect(byId.a.position).toBe('within');
    expect(byId.a.outcome).toBe('accepted');
    expect(byId.a.ratioToMid).toBeCloseTo(1.042, 3);
    expect(byId.b.position).toBe('above');
    expect(byId.b.outcome).toBe('declined');
    expect(byId.b.reason).toBe('Compensation');
    expect(byId.c.position).toBe('below');
    expect(byId.c.outcome).toBe('declined'); // withdrew after the offer
    expect(byId.c.reason).toBeNull();
    expect(byId.d.position).toBe('unknown');
    expect(byId.d.outcome).toBe('pending');
    expect(byId.a.reqNumber).toBe('JR1');
    expect(byId.a.recruiterName).toBe('Rae Recruiter');
  });

  it('names why an offer is not scored, and never files a currency problem under a missing band', () => {
    const reqs = [
      req({ req_id: 'R-USD', req_number: 'JR1' }),
      req({ req_id: 'R-NOCUR', req_number: 'JR2', comp_currency: null }),
      req({ req_id: 'R-EUR', req_number: 'JR3', comp_currency: 'EUR' }),
      req({ req_id: 'R-NOBAND', req_number: 'JR4', comp_band_min: null, comp_band_max: null }),
    ];
    const cands = [
      cand({ candidate_id: 'scored', req_id: 'R-USD', offer_base_salary: 125 }),
      cand({ candidate_id: 'band-currency-unknown', req_id: 'R-NOCUR', offer_base_salary: 125 }),
      cand({ candidate_id: 'differs', req_id: 'R-EUR', offer_base_salary: 125 }),
      cand({ candidate_id: 'no-band', req_id: 'R-NOBAND', offer_base_salary: 125 }),
      cand({ candidate_id: 'no-amount', req_id: 'R-USD', offer_base_salary: null }),
    ];
    const a = buildOfferAnalysis({ candidates: cands, requisitions: reqs, users, filters });
    const byId = Object.fromEntries(a.offers.map((o) => [o.candidateId, o]));
    expect(byId.scored.position).toBe('within');
    expect(byId.scored.notComparable).toBeNull();
    expect(byId['band-currency-unknown'].position).toBe('unknown');
    expect(byId['band-currency-unknown'].notComparable).toBe('currency-unknown');
    expect(byId.differs.notComparable).toBe('currency-differs');
    expect(byId['no-band'].notComparable).toBe('no-band');
    expect(byId['no-amount'].notComparable).toBe('no-amount');
    // The KPI counts only the scored offer, and the evidence behind the rest carries the reason.
    expect(a.comparable).toBe(1);
    expect(a.notComparableByReason.map((r) => [r.reason, r.candidateIds])).toEqual([
      ['no-amount', ['no-amount']],
      ['no-band', ['no-band']],
      ['currency-unknown', ['band-currency-unknown']],
      ['currency-differs', ['differs']],
    ]);
  });

  it('aggregates accept rate, within-band rate, and decline reasons', () => {
    const reqs = [req({ req_id: 'R1' })];
    const cands = [
      cand({ candidate_id: 'a', offer_base_salary: 110, offer_accepted_at: d('2026-07-05T00:00:00Z') }),
      cand({ candidate_id: 'b', offer_base_salary: 130, offer_accepted_at: d('2026-07-05T00:00:00Z') }),
      cand({ candidate_id: 'c', offer_base_salary: 160, offer_declined_at: d('2026-07-06T00:00:00Z'), rejection_reason: 'Compensation' }),
      cand({ candidate_id: 'd', offer_base_salary: 95, offer_declined_at: d('2026-07-06T00:00:00Z'), rejection_reason: 'Compensation' }),
      cand({ candidate_id: 'e', offer_base_salary: 120, offer_declined_at: d('2026-07-06T00:00:00Z') }),
      cand({ candidate_id: 'f', offer_base_salary: 120 }),
    ];
    const a = buildOfferAnalysis({ candidates: cands, requisitions: reqs, users, filters });
    expect(a.accepted).toBe(2);
    expect(a.declined).toBe(3);
    expect(a.pending).toBe(1);
    expect(a.acceptRate).toBeCloseTo(0.4, 5);
    expect(a.comparable).toBe(6);
    expect(a.withinBandRate).toBeCloseTo(4 / 6, 5);
    const within = a.byPosition.find((p) => p.position === 'within')!;
    expect(within.offers).toBe(4);
    expect(within.acceptRate).toBeCloseTo(2 / 3, 5);
    expect(a.declineReasons).toEqual([{ reason: 'Compensation', count: 2, share: 100, candidateIds: ['c', 'd'] }]);
    expect(a.declinedWithoutReason).toBe(1);
  });

  it('carries the candidate ids behind every count, so a screen can open them without recomputing', () => {
    const reqs = [req({ req_id: 'R1' })];
    const cands = [
      cand({ candidate_id: 'a', offer_base_salary: 110, offer_accepted_at: d('2026-07-05T00:00:00Z') }),
      cand({ candidate_id: 'b', offer_base_salary: 130, offer_accepted_at: d('2026-07-05T00:00:00Z') }),
      cand({ candidate_id: 'c', offer_base_salary: 160, offer_declined_at: d('2026-07-06T00:00:00Z'), rejection_reason: 'Compensation' }),
      cand({ candidate_id: 'd', offer_base_salary: 95, offer_declined_at: d('2026-07-06T00:00:00Z'), rejection_reason: 'Compensation' }),
      cand({ candidate_id: 'e', offer_base_salary: 120, offer_declined_at: d('2026-07-06T00:00:00Z') }),
      cand({ candidate_id: 'f', offer_base_salary: 120 }),
      cand({ candidate_id: 'g', offer_base_salary: null }),
    ];
    const a = buildOfferAnalysis({ candidates: cands, requisitions: reqs, users, filters });
    const sorted = (ids: string[]) => [...ids].sort();
    expect(sorted(a.acceptedIds)).toEqual(['a', 'b']);
    expect(sorted(a.declinedIds)).toEqual(['c', 'd', 'e']);
    expect(sorted(a.pendingIds)).toEqual(['f', 'g']);
    expect(a.acceptedIds.length + a.declinedIds.length + a.pendingIds.length).toBe(a.total);
    expect(sorted(a.comparableIds)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    expect(a.comparableIds).toHaveLength(a.comparable);
    expect(sorted(a.withinBandIds)).toEqual(['a', 'b', 'e', 'f']);
    expect(a.declinedWithoutReasonIds).toEqual(['e']);
    for (const p of a.byPosition) expect(p.candidateIds).toHaveLength(p.offers);
    expect(sorted(a.byPosition.find((p) => p.position === 'unknown')!.candidateIds)).toEqual(['g']);
    for (const r of a.declineReasons) expect(r.candidateIds).toHaveLength(r.count);
  });

  it('honors the date range and req filters', () => {
    const reqs = [req({ req_id: 'R1', recruiter_id: 'rec1' }), req({ req_id: 'R2', recruiter_id: 'rec2' })];
    const cands = [
      cand({ candidate_id: 'old', offer_extended_at: d('2026-01-15T00:00:00Z') }),
      cand({ candidate_id: 'in', offer_extended_at: d('2026-07-15T00:00:00Z') }),
      cand({ candidate_id: 'other', req_id: 'R2', offer_extended_at: d('2026-07-15T00:00:00Z') }),
    ];
    const a = buildOfferAnalysis({ candidates: cands, requisitions: reqs, users, filters: { ...filters, recruiterIds: ['rec1'] } as MetricFilters });
    expect(a.offers.map((o) => o.candidateId)).toEqual(['in']);
  });

  it('returns nulls instead of zeros when nothing has resolved', () => {
    const a = buildOfferAnalysis({ candidates: [cand({ candidate_id: 'p' })], requisitions: [req({ req_id: 'R1', comp_band_min: null, comp_band_max: null })], users, filters });
    expect(a.acceptRate).toBeNull();
    expect(a.withinBandRate).toBeNull();
    expect(a.comparable).toBe(0);
  });
});

describe('currency boundaries', () => {
  it('does not compare unknown or foreign salaries against a USD band', () => {
    const analysis = buildOfferAnalysis({ requisitions: [req({ req_id: 'R1' })], candidates: [
      cand({ candidate_id: 'unknown', offer_base_salary: 125, offer_currency: null }),
      cand({ candidate_id: 'eur', offer_base_salary: 125, offer_currency: 'EUR' }),
      cand({ candidate_id: 'usd', offer_base_salary: 125 }),
    ], users, filters });
    expect(analysis.comparableIds).toEqual(['usd']);
    expect(analysis.offers.filter(offer => offer.candidateId !== 'usd').every(offer => offer.position === 'unknown' && offer.ratioToMid === null)).toBe(true);
    expect(analysis.offers.find(offer => offer.candidateId === 'unknown')!.currency).toBeNull();
  });

  it('keeps bonus medians and groups separate by their own currencies', () => {
    const analysis = buildOfferAnalysis({ requisitions: [req({ req_id: 'R1' })], candidates: [
      cand({ candidate_id: 'usd', offer_sign_on_bonus_amount: 1000 }),
      cand({ candidate_id: 'eur', offer_sign_on_bonus_amount: 1000, offer_sign_on_bonus_currency: 'EUR' }),
      cand({ candidate_id: 'unknown', offer_sign_on_bonus_amount: 900000, offer_sign_on_bonus_currency: null }),
    ], users, filters });
    expect(analysis.signOn.medianAmount).toBeNull();
    expect(analysis.signOn.groups).toHaveLength(3);
    expect(analysis.signOn.amountsByCurrency).toEqual([
      { currency: 'EUR', medianAmount: 1000, candidateIds: ['eur'] },
      { currency: 'USD', medianAmount: 1000, candidateIds: ['usd'] },
    ]);
    expect(analysis.signOn.groups.find(group => group.amountCurrency === null)!.medianAmount).toBeNull();
  });

  it('does not print dollars for non-USD or unknown amounts', () => {
    const { formatAmount } = jest.requireActual('../offerAnalysisService');
    expect(formatAmount(1000, 'EUR')).toContain('EUR');
    expect(formatAmount(1000, null)).toContain('currency unknown');
    expect(formatAmount(1000, null)).not.toContain('$');
  });
});

describe('buildOfferAnalysis equity and sign-on terms', () => {
  const reqs = [req({ req_id: 'R1', job_family: 'Exempt' }), req({ req_id: 'R2', job_family: 'Non-Exempt' })];
  const candidates = [
    // Exempt: stock, no cash; accepted.
    cand({ candidate_id: 'c1', req_id: 'R1', offer_accepted_at: d('2026-07-05T00:00:00Z'), offer_equity_type: 'New Hire (Non-Executive)', offer_equity_amount: 500, offer_sign_on_bonus: false, offer_sign_on_bonus_amount: null }),
    // Exempt: cash, no stock; declined.
    cand({ candidate_id: 'c2', req_id: 'R1', offer_declined_at: d('2026-07-06T00:00:00Z'), offer_equity_type: 'No Equity', offer_equity_amount: null, offer_sign_on_bonus: true, offer_sign_on_bonus_amount: 1000 }),
    // Non-exempt: both; accepted. Sign-on yes/no missing but an amount is recorded.
    cand({ candidate_id: 'c3', req_id: 'R2', offer_accepted_at: d('2026-07-07T00:00:00Z'), offer_equity_type: 'New Hire (Non-Executive)', offer_equity_amount: 200, offer_sign_on_bonus: null, offer_sign_on_bonus_amount: 1000 }),
    // Non-exempt: neither; pending.
    cand({ candidate_id: 'c4', req_id: 'R2', offer_equity_type: 'No Equity', offer_equity_amount: 0, offer_sign_on_bonus: false, offer_sign_on_bonus_amount: 0 }),
    // Non-exempt: nothing recorded on the offer form; accepted.
    cand({ candidate_id: 'c5', req_id: 'R2', offer_accepted_at: d('2026-07-08T00:00:00Z') }),
  ];
  const analysis = buildOfferAnalysis({ candidates, requisitions: reqs, users, filters });

  it('reads whether each offer included equity or a sign-on bonus, and leaves unrecorded terms null', () => {
    const byId = new Map(analysis.offers.map((o) => [o.candidateId, o]));
    expect(byId.get('c1')).toMatchObject({ hasEquity: true, hasSignOn: false, equityAmount: 500 });
    expect(byId.get('c2')).toMatchObject({ hasEquity: false, hasSignOn: true, signOnAmount: 1000 });
    expect(byId.get('c3')).toMatchObject({ hasEquity: true, hasSignOn: true });
    expect(byId.get('c4')).toMatchObject({ hasEquity: false, hasSignOn: false });
    expect(byId.get('c5')).toMatchObject({ hasEquity: null, hasSignOn: null, equityType: null, signOnAmount: null });
  });

  it('counts each term with and without, the accept rate of each, the median amount, and the ids behind them', () => {
    expect(analysis.equity).toMatchObject({ recorded: 4, with: 2, without: 2, notRecorded: 1, medianAmount: 350 });
    expect(analysis.equity.withIds.sort()).toEqual(['c1', 'c3']);
    expect(analysis.equity.withoutIds.sort()).toEqual(['c2', 'c4']);
    expect(analysis.equity.notRecordedIds).toEqual(['c5']);
    expect(analysis.equity.acceptRateWith).toBe(1);
    expect(analysis.equity.acceptRateWithout).toBe(0);
    expect(analysis.signOn).toMatchObject({ recorded: 4, with: 2, without: 2, notRecorded: 1, medianAmount: 1000 });
    expect(analysis.signOn.amountIds.sort()).toEqual(['c2', 'c3']);
  });

  it('groups the offers that included the term: equity by type, sign-on by amount', () => {
    expect(analysis.equity.groups.map((g) => [g.label, g.offers])).toEqual([['New Hire (Non-Executive)', 2]]);
    expect(analysis.equity.groups[0]).toMatchObject({ accepted: 2, declined: 0, pending: 0, acceptRate: 1, medianAmount: 350 });
    expect(analysis.signOn.groups.map((g) => [g.label, g.offers])).toEqual([['$1,000', 2]]);
    expect(analysis.signOn.groups[0].candidateIds.sort()).toEqual(['c2', 'c3']);
  });

  it('cuts stock versus cash by job family over offers with both terms recorded', () => {
    const exempt = analysis.termsByJobFamily.find((f) => f.jobFamily === 'Exempt');
    const nonExempt = analysis.termsByJobFamily.find((f) => f.jobFamily === 'Non-Exempt');
    expect(exempt).toMatchObject({ offers: 2, recordedBoth: 2, equity: 1, signOn: 1, both: 0, neither: 0 });
    expect(exempt?.equityIds).toEqual(['c1']);
    expect(exempt?.signOnIds).toEqual(['c2']);
    // c5 has no record, so it is in the offers count but not in both/neither.
    expect(nonExempt).toMatchObject({ offers: 3, recordedBoth: 2, equity: 1, signOn: 1, both: 1, neither: 1 });
    expect(nonExempt?.bothIds).toEqual(['c3']);
    expect(nonExempt?.neitherIds).toEqual(['c4']);
  });

  it('reports nothing recorded, not zero, when no offer form carried the term', () => {
    const bare = buildOfferAnalysis({ candidates: [cand({ candidate_id: 'x1' })], requisitions: reqs, users, filters });
    expect(bare.equity).toMatchObject({ recorded: 0, with: 0, without: 0, notRecorded: 1, acceptRateWith: null, medianAmount: null, groups: [] });
    expect(bare.signOn.recorded).toBe(0);
  });
});

describe('currencyBlockOrder — monetary columns sort in currency blocks', () => {
  it('puts an unknown currency last whichever way the column is sorted', () => {
    expect(currencyBlockOrder(null, 'USD', 'asc')).toBe(1);
    expect(currencyBlockOrder(null, 'USD', 'desc')).toBe(1);
    expect(currencyBlockOrder('USD', null, 'asc')).toBe(-1);
    expect(currencyBlockOrder('USD', null, 'desc')).toBe(-1);
  });

  it('reverses the known blocks with the direction', () => {
    expect(currencyBlockOrder('EUR', 'USD', 'asc')).toBeLessThan(0);
    expect(currencyBlockOrder('EUR', 'USD', 'desc')).toBeGreaterThan(0);
  });

  it('is neutral inside one block and for non-monetary columns', () => {
    expect(currencyBlockOrder('USD', 'USD', 'asc')).toBe(0);
    expect(currencyBlockOrder(null, null, 'desc')).toBe(0);
    expect(currencyBlockOrder('', '', 'asc')).toBe(0);
  });
});

describe('offerOutcomeOf', () => {
  const base = { offer_extended_at: new Date('2026-08-01'), offer_accepted_at: null, offer_declined_at: null, withdrawn_at: null, rejected_at: null, transferred_at: null, hired_at: null, disposition: CandidateDisposition.Active };
  it('is accepted, declined, closed or pending, in that order of evidence', () => {
    expect(offerOutcomeOf({ ...base, offer_accepted_at: new Date('2026-08-05') }).outcome).toBe('accepted');
    // An import that carries a hire date and no acceptance date: a hire is a decided offer.
    expect(offerOutcomeOf({ ...base, hired_at: new Date('2026-08-20'), disposition: CandidateDisposition.Hired })).toEqual({ outcome: 'accepted', resolvedAt: new Date('2026-08-20') });
    expect(offerOutcomeOf({ ...base, offer_declined_at: new Date('2026-08-05') }).outcome).toBe('declined');
    expect(offerOutcomeOf({ ...base, withdrawn_at: new Date('2026-08-05'), disposition: CandidateDisposition.Withdrawn }).outcome).toBe('declined');
    // The company rejected the application, or moved the person, with the
    // offer still out: nobody is awaiting a decision, and it is not a decline.
    expect(offerOutcomeOf({ ...base, rejected_at: new Date('2026-08-10'), disposition: CandidateDisposition.Rejected })).toEqual({ outcome: 'closed', resolvedAt: new Date('2026-08-10') });
    expect(offerOutcomeOf({ ...base, transferred_at: new Date('2026-08-10'), disposition: CandidateDisposition.Transferred })).toEqual({ outcome: 'closed', resolvedAt: new Date('2026-08-10') });
    // A withdrawal dated before the offer, or undated, is not a decline on it either.
    expect(offerOutcomeOf({ ...base, withdrawn_at: new Date('2026-07-20'), disposition: CandidateDisposition.Withdrawn }).outcome).toBe('closed');
    expect(offerOutcomeOf({ ...base, disposition: CandidateDisposition.Withdrawn })).toEqual({ outcome: 'closed', resolvedAt: null });
    expect(offerOutcomeOf(base)).toEqual({ outcome: 'pending', resolvedAt: null });
  });
  it('is not an offer outcome at all without an offer: a withdrawal or rejection with no offer stays pending', () => {
    const noOffer = { ...base, offer_extended_at: null };
    expect(offerOutcomeOf({ ...noOffer, withdrawn_at: new Date('2026-08-05'), disposition: CandidateDisposition.Withdrawn }).outcome).toBe('pending');
    expect(offerOutcomeOf({ ...noOffer, rejected_at: new Date('2026-08-05'), disposition: CandidateDisposition.Rejected }).outcome).toBe('pending');
  });

  it('lets explicit evidence win over the disposition', () => {
    expect(offerOutcomeOf({ ...base, offer_accepted_at: new Date('2026-08-05'), disposition: CandidateDisposition.Rejected }).outcome).toBe('accepted');
    expect(offerOutcomeOf({ ...base, offer_declined_at: new Date('2026-08-05'), disposition: CandidateDisposition.Rejected }).outcome).toBe('declined');
  });
});
