// hiringOutcomes: the one result every Hires surface reads. These pin the
// headline against the buckets, the like-for-like comparison, the start
// date strip, the basis label, and the period stepping up rather than the
// range being cut.

import { buildHiringOutcomes, basisForSource, basisForCandidates, basisLabelFor } from '../hiringOutcomesService';
import type { Candidate } from '../../types/entities';
import { CandidateDisposition, CanonicalStage } from '../../types/entities';
import type { PerOfferPrediction } from '../expectedHiresService';

// Local-time dates: the service reasons in calendar days on the reader's clock.
const at = (y: number, m: number, day: number, h = 0, mi = 0, sec = 0) => new Date(y, m - 1, day, h, mi, sec);
function cand(o: Partial<Candidate> & { candidate_id: string }): Candidate {
  return { req_id: 'R1', name: null, source: 'Other', applied_at: at(2026, 1, 1), first_contacted_at: null, current_stage: CanonicalStage.APPLIED, current_stage_entered_at: null,
    disposition: CandidateDisposition.Active, hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null, ...o } as Candidate;
}
const hire = (id: string, when: Date, extra: Partial<Candidate> = {}) => cand({ candidate_id: id, hired_at: when, offer_accepted_at: when, is_hire: true, disposition: CandidateDisposition.Hired, ...extra });
const today = at(2026, 9, 21, 12);
const build = (candidates: Candidate[], range: { startDate: Date; endDate: Date }, extra: Partial<Parameters<typeof buildHiringOutcomes>[0]> = {}) =>
  buildHiringOutcomes({ candidates, historicalCandidates: candidates, perOffer: [], dateRange: range, requestedPeriod: 'week', basis: 'accepted', ledgerStatus: 'ready', today, ...extra });

describe('buildHiringOutcomes', () => {
  const sept = { startDate: at(2026, 9, 1), endDate: at(2026, 9, 21, 23, 59, 59) };
  const rows = [
    hire('a', at(2026, 9, 3)), hire('b', at(2026, 9, 15)),
    hire('aug1', at(2026, 8, 5)), hire('aug2', at(2026, 8, 12)), hire('aug3', at(2026, 8, 25)),
    hire('old', at(2024, 1, 10)),
  ];

  it('gives one total, and it is the sum of the buckets', () => {
    const o = build(rows, sept);
    expect(o.total).toBe(2);
    expect(o.hiredIds.sort()).toEqual(['a', 'b']);
    expect(o.trend.buckets.reduce((n, b) => n + b.hires, 0)).toBe(o.total);
    expect(o.trend.totalHires).toBe(o.total);
  });

  it('compares a running range with the same days elapsed before it', () => {
    // Sep 1–21 is 21 elapsed days; the prior side is Aug 11–31, which holds
    // aug2 and aug3, not aug1. Comparing against all of August would have
    // read as a collapse against a completed month.
    const o = build(rows, sept);
    expect(o.comparison).not.toBeNull();
    expect(o.comparison!.elapsedToDate).toBe(true);
    expect(o.comparison!.days).toBe(21);
    expect(o.comparison!.priorIds.sort()).toEqual(['aug2', 'aug3']);
    expect(o.comparison!.label).toBe('2 in Aug 11 – Aug 31');
    // The range alone, for the drawer heading that sits over its own count.
    expect(o.comparison!.rangeLabel).toBe('Aug 11 – Aug 31');
  });

  it('offers no comparison reaching before the data window until the hire history is in', () => {
    // The prior side (Aug 11–31) lies before a window starting Sep 1: while
    // the ledger is loading only hires on open roles were loaded there.
    const windowStart = at(2026, 9, 1);
    expect(build(rows, sept, { ledgerStatus: 'loading', dataWindowStart: windowStart }).comparison).toBeNull();
    expect(build(rows, sept, { ledgerStatus: 'error', dataWindowStart: windowStart }).comparison).toBeNull();
    // With every hire on record in, the comparison stands.
    expect(build(rows, sept, { ledgerStatus: 'ready', dataWindowStart: windowStart }).comparison).not.toBeNull();
    // A window that starts before the prior side changes nothing.
    expect(build(rows, sept, { ledgerStatus: 'loading', dataWindowStart: at(2026, 6, 1) }).comparison).not.toBeNull();
  });

  it('compares a finished range with the full range before it', () => {
    const aug = { startDate: at(2026, 8, 1), endDate: at(2026, 8, 31, 23, 59, 59) };
    const o = build(rows, aug);
    expect(o.total).toBe(3);
    expect(o.comparison!.elapsedToDate).toBe(false);
    expect(o.comparison!.days).toBe(31);
    expect(o.comparison!.priorRange.startDate).toEqual(at(2026, 7, 1));
  });

  it('offers no comparison when the prior range starts before the first recorded hire', () => {
    const all = { startDate: at(2024, 1, 10), endDate: at(2026, 9, 21, 23, 59, 59) };
    expect(build(rows, all).comparison).toBeNull();
  });

  it('reports accepted-awaiting-start only when the data records start dates', () => {
    expect(build(rows, sept).awaitingStart).toBeNull();
    const withStarts = [...rows, hire('c', at(2026, 9, 18), { planned_start_at: at(2026, 10, 5) }), hire('e', at(2026, 9, 2), { planned_start_at: at(2026, 9, 10) })];
    const o = build(withStarts, sept);
    expect(o.total).toBe(4);
    expect(o.awaitingStart).toEqual({ count: 1, ids: ['c'] });
  });

  it('steps the period up instead of cutting the range, and says so', () => {
    const years = { startDate: at(2021, 10, 11), endDate: at(2026, 9, 21, 23, 59, 59) };
    const o = build(rows, years);
    expect(o.requestedPeriod).toBe('week');
    expect(o.period).toBe('month');
    expect(o.periodNote).toMatch(/^Weekly would need \d+ bars; showing monthly$/);
    expect(o.trend.truncated).toBeNull();
    expect(o.total).toBe(6);
  });

  it('separates pending, expected and unestimated offers', () => {
    const live = [...rows, cand({ candidate_id: 'p1', offer_extended_at: at(2026, 9, 10) }), cand({ candidate_id: 'p2', offer_extended_at: at(2026, 9, 12) })];
    const perOffer: PerOfferPrediction[] = [
      { candidateId: 'p1', reqId: 'R1', rate: 0.75, dimension: 'hm', sampleSize: 8 },
      { candidateId: 'p2', reqId: 'R1', rate: 0, dimension: 'none', sampleSize: 0 },
    ];
    const o = build(live, sept, { perOffer });
    expect(o.pending).toEqual({ count: 2, ids: expect.arrayContaining(['p1', 'p2']) });
    expect(o.expected.total).toBeCloseTo(0.8, 1);
    expect(o.expected.ids).toEqual(['p1']);
    expect(o.unestimated).toEqual({ count: 1, ids: ['p2'] });
  });

  it('names the basis from the data source', () => {
    expect(basisForSource('api')).toBe('accepted');
    expect(basisForSource('csv')).toBe('recorded');
    expect(basisLabelFor('accepted')).toBe('dated by when they were marked hired');
    expect(build(rows, sept, { basis: 'recorded' }).basisLabel).toBe('dated by the hire date in the import, else its offer acceptance or start date');
  });

  it('reads the basis from the rows: Greenhouse-synced hires are dated by acceptance', () => {
    const hired = (candidate_id: string) => ({ candidate_id, hired_at: new Date(2026, 8, 30) });
    expect(basisForCandidates([hired('gh-app-900000124004'), { candidate_id: 'gh-app-1', hired_at: null }])).toBe('accepted');
    expect(basisForCandidates([hired('gh-app-900000124004'), hired('C-1001')])).toBe('recorded');
    expect(basisForCandidates([hired('demo-cand-1')])).toBe('recorded');
    expect(basisForCandidates([])).toBe('recorded');
  });
});

// useHireTotals hands buildHiringOutcomes only the rows with a hire, offer or
// start date (the rest of the store is ~90% of it on a large tenant). Nothing the
// count, its comparison, the trend, the decision lag or the basis reads sits
// on any other row, so both inputs give the same answer.
describe('rows with no hire, offer or start date change nothing', () => {
  it('gives the same outcomes over the whole store and over its outcome rows', () => {
    const sept = { startDate: at(2026, 9, 1), endDate: at(2026, 9, 21, 23, 59, 59) };
    const outcome = [
      hire('a', at(2026, 9, 3), { offer_extended_at: at(2026, 8, 28), planned_start_at: at(2026, 10, 5) }),
      hire('b', at(2026, 9, 15), { offer_extended_at: at(2026, 9, 10) }),
      hire('aug', at(2026, 8, 20), { offer_extended_at: at(2026, 8, 14) }),
      cand({ candidate_id: 'pending', offer_extended_at: at(2026, 9, 18), current_stage: CanonicalStage.OFFER }),
      cand({ candidate_id: 'start-only', planned_start_at: at(2026, 9, 30) }),
    ];
    const plain = Array.from({ length: 40 }, (_, i) => cand({ candidate_id: `p${i}`, current_stage: CanonicalStage.SCREEN }));
    const hasOutcome = (c: Candidate) => !!(c.hired_at || c.offer_extended_at || c.planned_start_at);
    const whole = [...plain.slice(0, 20), ...outcome, ...plain.slice(20)];
    const full = build(whole, sept, { basis: basisForCandidates(whole) });
    const cut = build(whole.filter(hasOutcome), sept, { basis: basisForCandidates(whole.filter(hasOutcome)) });
    expect(cut).toEqual(full);
  });
});
