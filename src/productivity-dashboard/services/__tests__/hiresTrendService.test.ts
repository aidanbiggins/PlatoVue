import { buildHiresTrend, hiresPace, openReqsAtPeriodEnd, openingsOpenedPerPeriod, medianOfferDecisionDays, formatPeriodLabel, formatSpan, periodCount, periodThatFits, defaultPeriodFor, MIN_LAG_SAMPLE, MAX_BUCKETS } from '../hiresTrendService';
import type { Candidate, Requisition } from '../../types/entities';
import { CandidateDisposition, CanonicalStage, RequisitionStatus } from '../../types/entities';
import type { PerOfferPrediction } from '../expectedHiresService';
import { isOpenReq } from '../enrichment/selectors';

const d = (iso: string) => new Date(iso);

function cand(overrides: Partial<Candidate> & { candidate_id: string }): Candidate {
  return {
    req_id: 'R1',
    name: null,
    source: 'Other',
    applied_at: d('2026-01-01T00:00:00Z'),
    first_contacted_at: null,
    current_stage: CanonicalStage.APPLIED,
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    hired_at: null,
    rejected_at: null,
    withdrawn_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  } as Candidate;
}

const today = d('2026-09-06T12:00:00Z');
const range = { startDate: d('2026-06-07T00:00:00Z'), endDate: d('2026-09-06T23:59:59Z') };

describe('medianOfferDecisionDays', () => {
  it('returns null below the sample floor', () => {
    const cands = Array.from({ length: MIN_LAG_SAMPLE - 1 }, (_, i) =>
      cand({ candidate_id: `c${i}`, offer_extended_at: d('2026-01-01T00:00:00Z'), offer_accepted_at: d('2026-01-05T00:00:00Z') }),
    );
    expect(medianOfferDecisionDays(cands)).toBeNull();
  });

  it('takes the median of resolved offers and ignores negative lags', () => {
    const lags = [2, 4, 6, 8, 100];
    const cands = lags.map((lag, i) =>
      cand({ candidate_id: `c${i}`, offer_extended_at: d('2026-01-01T00:00:00Z'), offer_accepted_at: new Date(Date.UTC(2026, 0, 1 + lag)) }),
    );
    cands.push(cand({ candidate_id: 'neg', offer_extended_at: d('2026-01-10T00:00:00Z'), offer_accepted_at: d('2026-01-01T00:00:00Z') }));
    expect(medianOfferDecisionDays(cands)).toBe(6);
  });
});

describe('buildHiresTrend', () => {
  it('buckets hires by week inside the range and ignores hires outside it', () => {
    const cands = [
      cand({ candidate_id: 'h1', disposition: CandidateDisposition.Hired, hired_at: d('2026-08-31T10:00:00Z') }),
      cand({ candidate_id: 'h2', disposition: CandidateDisposition.Hired, hired_at: d('2026-09-02T10:00:00Z') }),
      cand({ candidate_id: 'old', disposition: CandidateDisposition.Hired, hired_at: d('2026-01-02T10:00:00Z') }),
    ];
    const t = buildHiresTrend({ candidates: cands, historicalCandidates: cands, perOffer: [], dateRange: range, period: 'week', today });
    expect(t.totalHires).toBe(2);
    const withHires = t.buckets.filter((b) => b.hires > 0);
    expect(withHires).toHaveLength(1);
    expect(withHires[0].hires).toBe(2);
    expect(t.buckets.every((b) => !b.isFuture)).toBe(true);
    expect(t.pendingOffers).toBe(0);
  });

  it('places expected hires at offer date + median lag, never before today, extending the axis', () => {
    const resolved = Array.from({ length: MIN_LAG_SAMPLE }, (_, i) =>
      cand({ candidate_id: `r${i}`, offer_extended_at: d('2026-03-01T00:00:00Z'), offer_accepted_at: d('2026-03-11T00:00:00Z') }),
    );
    const pending = [
      cand({ candidate_id: 'p1', offer_extended_at: d('2026-09-04T00:00:00Z') }), // + 10d → Sep 14 → next week
      cand({ candidate_id: 'p2', offer_extended_at: d('2026-08-01T00:00:00Z') }), // + 10d in the past → today
    ];
    const perOffer: PerOfferPrediction[] = [
      { candidateId: 'p1', reqId: 'R1', rate: 0.8, dimension: 'overall', sampleSize: 10 },
      { candidateId: 'p2', reqId: 'R1', rate: 0.5, dimension: 'overall', sampleSize: 10 },
      { candidateId: 'not-in-scope', reqId: 'R9', rate: 0.9, dimension: 'overall', sampleSize: 10 },
    ];
    const t = buildHiresTrend({
      candidates: pending,
      historicalCandidates: [...resolved, ...pending],
      perOffer,
      dateRange: range,
      period: 'week',
      today,
    });
    expect(t.medianDecisionDays).toBe(10);
    expect(t.pendingOffers).toBe(2);
    expect(t.totalExpected).toBe(1.3);
    const future = t.buckets.filter((b) => b.isFuture);
    expect(future).toHaveLength(1);
    expect(future[0].expected).toBe(0.8);
    expect(future[0].pendingOffers).toBe(1);
    const current = t.buckets[t.buckets.length - 2];
    expect(current.expected).toBe(0.5);
    // p2's usual decision time had passed, so it sits in the period under way; the footnote says so.
    expect(t.placedNow).toBe(1);
  });

  it('falls back to today when the lag cannot be measured', () => {
    const pending = [cand({ candidate_id: 'p1', offer_extended_at: d('2026-09-04T00:00:00Z') })];
    const perOffer: PerOfferPrediction[] = [{ candidateId: 'p1', reqId: 'R1', rate: 0.7, dimension: 'overall', sampleSize: 10 }];
    const t = buildHiresTrend({ candidates: pending, historicalCandidates: pending, perOffer, dateRange: range, period: 'month', today });
    expect(t.medianDecisionDays).toBeNull();
    expect(t.buckets.some((b) => b.isFuture)).toBe(false);
    expect(t.buckets[t.buckets.length - 1].expected).toBe(0.7);
  });

  it('supports quarter and year periods', () => {
    const cands = [cand({ candidate_id: 'h1', disposition: CandidateDisposition.Hired, hired_at: d('2026-07-15T10:00:00Z') })];
    const q = buildHiresTrend({ candidates: cands, historicalCandidates: cands, perOffer: [], dateRange: range, period: 'quarter', today });
    // The range starts in June, so Q2 is cut short and named by the days it holds.
    expect(q.buckets[0].label).toMatch(/^Jun \d{1,2} – 30$/);
    expect(q.buckets[1].label).toBe('Q3 2026');
    expect(q.buckets[1].hires).toBe(1);
    const y = buildHiresTrend({ candidates: cands, historicalCandidates: cands, perOffer: [], dateRange: range, period: 'year', today });
    // One year, cut at the range's start and running to its end (the year is under way).
    expect(y.buckets.map((b) => b.label)).toEqual([expect.stringMatching(/^Jun \d{1,2} – Sep \d{1,2}$/)]);
  });

  it('formats period labels', () => {
    expect(formatPeriodLabel(d('2026-10-05T12:00:00Z'), 'quarter')).toBe('Q4 2026');
    expect(formatPeriodLabel(d('2026-10-05T12:00:00Z'), 'year')).toBe('2026');
  });
});

describe('every bar carries the people behind it', () => {
  it('lists the hires and the pending offers per period, matching the counts exactly', () => {
    const today = d('2026-09-21T12:00:00Z');
    const range = { startDate: d('2026-09-01T00:00:00Z'), endDate: d('2026-09-30T23:59:59Z') };
    const cands = [
      cand({ candidate_id: 'h1', hired_at: d('2026-09-02T00:00:00Z'), is_hire: true }),
      cand({ candidate_id: 'h2', hired_at: d('2026-09-03T00:00:00Z'), is_hire: true }),
      cand({ candidate_id: 'h3', hired_at: d('2026-09-15T00:00:00Z'), is_hire: true }),
      cand({ candidate_id: 'p1', offer_extended_at: d('2026-09-20T00:00:00Z') }),
    ];
    const t = buildHiresTrend({ candidates: cands, historicalCandidates: cands, perOffer: [{ candidateId: 'p1', rate: 0.5 } as any], dateRange: range, period: 'week', today });
    for (const b of t.buckets) {
      expect(b.hiredIds).toHaveLength(b.hires);
      expect(b.pendingOfferIds).toHaveLength(b.pendingOffers);
    }
    const firstWeek = t.buckets.find(b => b.hiredIds.includes('h1'))!;
    expect(firstWeek.hiredIds.sort()).toEqual(['h1', 'h2']);
    expect(t.buckets.some(b => b.hiredIds.includes('h3'))).toBe(true);
    expect(t.buckets.flatMap(b => b.pendingOfferIds)).toEqual(['p1']);
    expect(t.buckets.flatMap(b => b.hiredIds)).toHaveLength(t.totalHires);
  });
});

describe('a long range on a fine period shows the most recent periods, and says so', () => {
  const today = d('2026-09-21T12:00:00Z');
  // Five years of weeks is ~258 buckets, well past the 130 the axis can hold.
  const range = { startDate: d('2021-10-11T00:00:00Z'), endDate: d('2026-09-21T23:59:59Z') };
  const cands = [
    cand({ candidate_id: 'old', hired_at: d('2022-04-05T00:00:00Z'), is_hire: true }),
    cand({ candidate_id: 'mid', hired_at: d('2024-04-02T00:00:00Z'), is_hire: true }),
    cand({ candidate_id: 'new', hired_at: d('2026-09-15T00:00:00Z'), is_hire: true }),
  ];

  it('keeps the newest weeks on the axis rather than the oldest, and reports the cut', () => {
    const t = buildHiresTrend({ candidates: cands, historicalCandidates: cands, perOffer: [], dateRange: range, period: 'week', today });
    expect(t.buckets.length).toBeLessThanOrEqual(130);
    // The last bucket is the current week, not a week in 2024.
    expect(t.buckets[t.buckets.length - 1].periodStart.getFullYear()).toBe(2026);
    expect(t.buckets.some(b => b.hiredIds.includes('new'))).toBe(true);
    expect(t.buckets.some(b => b.hiredIds.includes('old'))).toBe(false);
    // The range total still counts every hire; the axis says how many it shows.
    expect(t.totalHires).toBe(3);
    expect(t.truncated).not.toBeNull();
    expect(t.truncated!.totalPeriods).toBeGreaterThan(130);
    expect(t.truncated!.shownPeriods).toBe(t.buckets.length);
    expect(t.truncated!.shownHires).toBe(t.buckets.reduce((n, b) => n + b.hires, 0));
    expect(t.truncated!.shownFrom).toEqual(t.buckets[0].periodStart);
  });

  it('carries the year on week labels and tooltips when the axis spans more than one year', () => {
    const t = buildHiresTrend({ candidates: cands, historicalCandidates: cands, perOffer: [], dateRange: range, period: 'week', today });
    const first = t.buckets[0];
    expect(first.label).toMatch(/\d{2}$/);
    expect(first.rangeLabel).toMatch(/\d{4}$/);
  });

  it('leaves a short range alone: no cut, plain week labels, but the tooltip still dates the week', () => {
    const short = { startDate: d('2026-09-01T00:00:00Z'), endDate: d('2026-09-21T23:59:59Z') };
    const t = buildHiresTrend({ candidates: cands, historicalCandidates: cands, perOffer: [], dateRange: short, period: 'week', today });
    expect(t.truncated).toBeNull();
    expect(t.buckets[0].label).toMatch(/^[A-Z][a-z]{2} \d{1,2}$/);
    expect(t.buckets[0].rangeLabel).toMatch(/\d{4}$/);
  });

  it('never cuts the monthly view of the same range', () => {
    const t = buildHiresTrend({ candidates: cands, historicalCandidates: cands, perOffer: [], dateRange: range, period: 'month', today });
    expect(t.truncated).toBeNull();
    expect(t.buckets.some(b => b.hiredIds.includes('old'))).toBe(true);
  });
});

describe('a range that ended before today', () => {
  const today = d('2026-09-21T12:00:00Z');
  const range = { startDate: d('2022-01-01T00:00:00Z'), endDate: d('2022-12-31T23:59:59Z') };
  const cands = [cand({ candidate_id: 'h', hired_at: d('2022-06-15T00:00:00Z'), is_hire: true, disposition: CandidateDisposition.Hired })];
  const pendingNow: PerOfferPrediction[] = [{ candidateId: 'h', reqId: 'R1', rate: 0.5, dimension: 'overall', sampleSize: 9 }];

  it('keeps its axis inside the range and shows every hire in it, whatever period is asked for', () => {
    // A calendar-2022 selection used to draw an axis to 2026, keep the newest
    // 130 weeks of it, and show none of the hires it was counting.
    for (const period of ['week', 'month', 'quarter', 'year'] as const) {
      const t = buildHiresTrend({ candidates: cands, historicalCandidates: cands, perOffer: pendingNow, dateRange: range, period, today });
      expect(t.buckets[t.buckets.length - 1].periodStart.getFullYear()).toBe(2022);
      expect(t.buckets.reduce((n, b) => n + b.hires, 0)).toBe(1);
      expect(t.pendingOffers).toBe(0);
      expect(t.totalExpected).toBe(0);
    }
  });

  it('still forecasts when the range ends earlier in the current period (a range set at page load, two days ago)', () => {
    // The month bar is "in progress" and the pending offers belong to it, even
    // though the tab's range end (Sep 21) is behind today (Sep 23).
    const laterToday = d('2026-09-23T15:00:00Z');
    const stale = { startDate: d('2026-03-25T00:00:00Z'), endDate: d('2026-09-21T23:59:59Z') };
    const c = [cand({ candidate_id: 'p', offer_extended_at: d('2026-09-15T00:00:00Z') })];
    const offers: PerOfferPrediction[] = [{ candidateId: 'p', reqId: 'R1', rate: 0.8, dimension: 'overall', sampleSize: 9 }];
    for (const period of ['week', 'month'] as const) {
      const t = buildHiresTrend({ candidates: c, historicalCandidates: c, perOffer: offers, dateRange: stale, period, today: laterToday });
      expect(t.pendingOffers).toBe(1);
      expect(t.totalExpected).toBeCloseTo(0.8);
      const current = t.buckets.find((b) => b.isCurrent);
      expect(current?.pendingOfferIds).toContain('p');
    }
    // A range that ended in an earlier period is still over.
    const over = { startDate: d('2026-03-25T00:00:00Z'), endDate: d('2026-08-31T23:59:59Z') };
    const t = buildHiresTrend({ candidates: c, historicalCandidates: c, perOffer: offers, dateRange: over, period: 'month', today: laterToday });
    expect(t.pendingOffers).toBe(0);
  });

  it('still forecasts, and extends the axis, when the range reaches today', () => {
    const live = { startDate: d('2026-09-01T00:00:00Z'), endDate: d('2026-09-21T23:59:59Z') };
    const c = [cand({ candidate_id: 'p', offer_extended_at: d('2026-09-10T00:00:00Z') })];
    const t = buildHiresTrend({ candidates: c, historicalCandidates: c, perOffer: [{ candidateId: 'p', reqId: 'R1', rate: 0.5, dimension: 'overall', sampleSize: 9 }], dateRange: live, period: 'week', today });
    expect(t.pendingOffers).toBe(1);
    expect(t.buckets.some(b => b.pendingOfferIds.includes('p'))).toBe(true);
  });
});

describe('fitting the period to the range', () => {
  const years = { startDate: d('2021-10-11T00:00:00Z'), endDate: d('2026-09-21T23:59:59Z') };
  it('counts the periods the axis would draw', () => {
    expect(periodCount(years, 'year')).toBe(6);
    expect(periodCount(years, 'week')).toBeGreaterThan(MAX_BUCKETS);
  });
  it('steps a period up, never cuts the range', () => {
    expect(periodThatFits(years, 'week')).toBe('month');
    expect(periodThatFits(years, 'month')).toBe('month');
    expect(periodThatFits({ startDate: d('2026-09-01T00:00:00Z'), endDate: d('2026-09-21T23:59:59Z') }, 'week')).toBe('week');
  });
  it('reads up to half a year in weeks, a year in months, and history in quarters', () => {
    expect(defaultPeriodFor({ startDate: d('2026-07-15T00:00:00Z'), endDate: d('2026-09-21T23:59:59Z') })).toBe('week');
    // A 90-day range spans 14 Monday–Sunday weeks; six months about 27.
    expect(defaultPeriodFor({ startDate: new Date(2026, 5, 30), endDate: new Date(2026, 8, 28, 23, 59) })).toBe('week');
    expect(defaultPeriodFor({ startDate: new Date(2026, 2, 28), endDate: new Date(2026, 8, 28, 23, 59) })).toBe('week');
    expect(defaultPeriodFor({ startDate: d('2025-09-21T00:00:00Z'), endDate: d('2026-09-21T23:59:59Z') })).toBe('month');
    expect(defaultPeriodFor(years)).toBe('quarter');
  });
});

describe('periods the date range cuts short', () => {
  // 90 days ending Sep 28 start on Jun 30: one day of June.
  const range = { startDate: new Date(2026, 5, 30), endDate: new Date(2026, 8, 28, 23, 59, 59) };
  const today = new Date(2026, 8, 28, 12);
  const hires = [
    cand({ candidate_id: 'jun30', disposition: CandidateDisposition.Hired, hired_at: new Date(2026, 5, 30, 10) }),
    cand({ candidate_id: 'jul', disposition: CandidateDisposition.Hired, hired_at: new Date(2026, 6, 10, 10) }),
    cand({ candidate_id: 'jun1', disposition: CandidateDisposition.Hired, hired_at: new Date(2026, 5, 1, 10) }),
  ];

  it('labels a cut month by the days it holds, draws it as such, and keeps the totals whole', () => {
    const t = buildHiresTrend({ candidates: hires, historicalCandidates: hires, perOffer: [], dateRange: range, period: 'month', today });
    const [june, july] = t.buckets;
    expect(june.label).toBe('Jun 30');
    expect(june.inRange).toEqual({ from: range.startDate, to: june.periodEnd });
    expect(june.rangeLabel).toBe('Jun 30 (part of Jun 2026)');
    expect(june.hires).toBe(1);
    expect(july.inRange).toBeNull();
    expect(july.label).toBe('Jul 2026');
    // The month under way is in progress, not cut.
    expect(t.buckets[t.buckets.length - 1].isCurrent).toBe(true);
    expect(t.buckets[t.buckets.length - 1].inRange).toBeNull();
    expect(t.buckets.reduce((n, b) => n + b.hires, 0)).toBe(t.totalHires);
  });

  it('cuts the first week too, and the last one when a past range ends mid-week', () => {
    const past = { startDate: new Date(2026, 5, 30), endDate: new Date(2026, 6, 15, 23, 59, 59) };
    const t = buildHiresTrend({ candidates: hires, historicalCandidates: hires, perOffer: [], dateRange: past, period: 'week', today });
    expect(t.buckets[0].label).toBe('Jun 30 – Jul 5');
    expect(t.buckets[t.buckets.length - 1].label).toBe('Jul 13 – 15');
    expect(formatSpan(new Date(2026, 5, 30), new Date(2026, 5, 30))).toBe('Jun 30');
  });
});

describe('hiresPace', () => {
  const bucket = (hires: number, extra: Partial<{ inRange: { from: Date; to: Date } | null; isCurrent: boolean; isFuture: boolean }> = {}) => ({
    periodStart: new Date(2026, 0, 1), periodEnd: new Date(2026, 0, 7), label: '', rangeLabel: '', hires, expected: 0, pendingOffers: 0,
    hiredIds: [], pendingOfferIds: [], inRange: null, isCurrent: false, isFuture: false, ...extra,
  });

  it('averages and fits the complete periods only: never the cut, current or future ones', () => {
    const pace = hiresPace([
      bucket(1, { inRange: { from: new Date(2026, 0, 3), to: new Date(2026, 0, 7) } }),
      bucket(2), bucket(4), bucket(6),
      bucket(1, { isCurrent: true }),
      bucket(0, { isFuture: true }),
    ])!;
    expect(pace.average).toBe(4);
    expect(pace.periods).toBe(3);
    expect(pace.trend!.start).toBeCloseTo(2);
    expect(pace.trend!.end).toBeCloseTo(6);
    expect([...pace.trend!.byIndex.keys()]).toEqual([1, 2, 3]);
  });

  it('draws no trend under three complete periods, and nothing with none', () => {
    expect(hiresPace([bucket(3), bucket(5)])).toMatchObject({ average: 4, periods: 2, trend: null });
    expect(hiresPace([bucket(3, { isCurrent: true })])).toBeNull();
  });

  it('draws no trend, and says why, when the fitted line would start or end below zero (no clamp kink)', () => {
    const pace = hiresPace([bucket(6), bucket(3), bucket(0), bucket(0)])!;
    expect(pace.trend).toBeNull();
    expect(pace.trendBelowZero).toBe(true);
    // The average is still drawn over the same four periods.
    expect(pace.average).toBe(2.25);
    expect(pace.periods).toBe(4);
  });

  it('starts at the first hire or offer on record: earlier weeks are outside the data, not zeros', () => {
    const wk = (n: number, hires: number) => bucket(hires, { periodStart: new Date(2026, 0, 1 + 7 * n), periodEnd: new Date(2026, 0, 7 + 7 * n) } as never);
    const buckets = [wk(0, 0), wk(1, 0), wk(2, 2), wk(3, 4), wk(4, 6)];
    // Without a first record every complete week counts, zeros included.
    expect(hiresPace(buckets)).toMatchObject({ average: 2.4, periods: 5, periodsBeforeFirstRecord: 0 });
    // First offer in week 2: weeks 0 and 1 are excluded from the average and the trend.
    const pace = hiresPace(buckets, new Date(2026, 0, 16))!;
    expect(pace.average).toBe(4);
    expect(pace.periods).toBe(3);
    expect(pace.periodsBeforeFirstRecord).toBe(2);
    expect([...pace.trend!.byIndex.keys()]).toEqual([2, 3, 4]);
    expect(pace.trend!.start).toBeCloseTo(2);
    expect(pace.trend!.end).toBeCloseTo(6);
    // No hire or offer on record at all: no pace.
    expect(hiresPace(buckets, null)).toBeNull();
  });
});

describe('openReqsAtPeriodEnd', () => {
  const req = (id: string, opened: string | null, closed: string | null, extra: Record<string, unknown> = {}) => ({
    req_id: id, opened_at: opened ? new Date(opened) : null, closed_at: closed ? new Date(closed) : null,
    status: closed ? RequisitionStatus.Closed : RequisitionStatus.Open, ...extra,
  }) as unknown as Requisition;
  const today = new Date(2026, 9, 12, 12);
  const trend = buildHiresTrend({ candidates: [], historicalCandidates: [], perOffer: [], dateRange: { startDate: new Date(2026, 6, 1), endDate: today }, period: 'month', today });

  it('counts reqs opened by the period end and not closed by then; the period under way as of now', () => {
    const reqs = [
      req('a', '2026-06-15T12:00:00', null),               // open throughout
      req('b', '2026-07-10T12:00:00', '2026-08-20T12:00:00'), // open at end of Jul only
      req('c', '2026-09-05T12:00:00', '2026-10-01T12:00:00'), // open at end of Sep only
      req('d', '2026-10-11T12:00:00', null),               // opened in the month under way
      req('e', '2026-10-13T12:00:00', null),               // opens after now
    ];
    const { byBucket, undatedReqIds } = openReqsAtPeriodEnd(reqs, trend.buckets, today);
    expect(trend.buckets.map(b => b.label)).toEqual(['Jul 2026', 'Aug 2026', 'Sep 2026', 'Oct 2026']);
    expect(byBucket).toEqual([['a', 'b'], ['a'], ['a', 'c'], ['a', 'd']]);
    expect(undatedReqIds).toEqual([]);
  });

  it('dates a req by its first opening when it has one', () => {
    const r = req('x', '2026-09-20T12:00:00', null, { first_opening_opened_at: new Date('2026-07-05T12:00:00') });
    expect(openReqsAtPeriodEnd([r], trend.buckets, today).byBucket).toEqual([['x'], ['x'], ['x'], ['x']]);
  });

  it('leaves out and counts a req it cannot place, and has no count for a period to come', () => {
    const reqs = [req('n', null, null), req('k', '2026-07-01T12:00:00', null, { status: RequisitionStatus.Canceled })];
    const out = openReqsAtPeriodEnd(reqs, trend.buckets, today);
    expect(out.undatedReqIds).toEqual(['n', 'k']);
    const future = [{ ...trend.buckets[3], isCurrent: false, isFuture: true }];
    expect(openReqsAtPeriodEnd([req('a', '2026-06-15T12:00:00', null)], future, today).byBucket).toEqual([null]);
  });
});

describe('openReqsAtPeriodEnd edge cases (review 2026-10-14)', () => {
  const req = (id: string, opened: string | null, closed: string | null, extra: Record<string, unknown> = {}) => ({
    req_id: id, opened_at: opened ? new Date(opened) : null, closed_at: closed ? new Date(closed) : null,
    status: closed ? RequisitionStatus.Closed : RequisitionStatus.Open, ...extra,
  }) as unknown as Requisition;

  it('counts a period the range cuts short at the last day it shows, as its label reads', () => {
    const today = new Date(2026, 9, 14, 12);
    // A past range ending Thu Sep 3, read monthly: the September stub shows Sep 1 – 3.
    const trend = buildHiresTrend({ candidates: [], historicalCandidates: [], perOffer: [], dateRange: { startDate: new Date(2026, 7, 1), endDate: new Date(2026, 8, 3, 23, 59) }, period: 'month', today });
    const stub = trend.buckets[trend.buckets.length - 1];
    expect(stub.inRange).not.toBeNull();
    const reqs = [req('opens-sep-10', '2026-09-10T12:00:00', null), req('closes-sep-20', '2026-08-01T12:00:00', '2026-09-20T12:00:00')];
    const { byBucket } = openReqsAtPeriodEnd(reqs, [stub], today);
    expect(byBucket[0]).toEqual(['closes-sep-20']);
  });

  it('leaves out and counts dates that contradict each other or the status', () => {
    const today = new Date(2026, 9, 14, 12);
    const trend = buildHiresTrend({ candidates: [], historicalCandidates: [], perOffer: [], dateRange: { startDate: new Date(2026, 8, 1), endDate: today }, period: 'month', today });
    const reqs = [
      req('closed-before-open', '2026-06-01T12:00:00', '2026-05-01T12:00:00', { status: RequisitionStatus.Canceled }),
      req('ended-no-date', '2026-06-01T12:00:00', null, { status: RequisitionStatus.Closed }),
      req('reopened', '2026-06-01T12:00:00', '2026-07-01T12:00:00', { status: RequisitionStatus.Open }),
      req('fine', '2026-06-01T12:00:00', null),
    ];
    const { byBucket, undatedReqIds } = openReqsAtPeriodEnd(reqs, trend.buckets, today);
    expect(undatedReqIds.sort()).toEqual(['closed-before-open', 'ended-no-date', 'reopened']);
    expect(byBucket.every(ids => ids === null || (ids.length === 1 && ids[0] === 'fine'))).toBe(true);
  });

  it('agrees with the open count for today: ATS Open stays on the line (even when it looks finished); on hold is not open now', () => {
    const today = new Date(2026, 9, 14, 12);
    const trend = buildHiresTrend({ candidates: [], historicalCandidates: [], perOffer: [], dateRange: { startDate: new Date(2026, 8, 1), endDate: today }, period: 'month', today });
    const reqs = [
      req('open', '2026-06-01T12:00:00', null),
      req('looks-finished', '2026-06-01T12:00:00', null, { inferred_status: 'closed_filled' }),
      req('looks-idle', '2026-06-01T12:00:00', null, { inferred_status: 'stale' }),
      req('hold', '2026-06-01T12:00:00', null, { status: RequisitionStatus.OnHold }),
      req('closed', '2026-06-01T12:00:00', '2026-09-20T12:00:00'),
    ];
    const { byBucket } = openReqsAtPeriodEnd(reqs, trend.buckets, today);
    const now = byBucket[byBucket.length - 1]!;
    expect(now.sort()).toEqual(['looks-finished', 'looks-idle', 'open']);
    expect(now.length).toBe(reqs.filter(isOpenReq).length);
    // An earlier period keeps the paused role: the ATS keeps no history of holds.
    expect(byBucket[0]).toContain('hold');
  });
});

describe('openingsOpenedPerPeriod', () => {
  const today = new Date(2026, 9, 14, 12);
  const trend = buildHiresTrend({ candidates: [], historicalCandidates: [], perOffer: [], dateRange: { startDate: new Date(2026, 8, 1), endDate: today }, period: 'month', today });
  const req = (id: string, openings: Array<{ id: number; opened_at: string }> | null, opened: string | null = null) =>
    ({ req_id: id, opened_at: opened ? new Date(opened) : null, raw_data: openings ? { openings } : {} }) as unknown as Requisition;

  it('counts each opening on its own date, so a reopen adds one opening and never a second req', () => {
    const reopened = req('r1', [{ id: 1, opened_at: '2026-09-03T12:00:00Z' }, { id: 2, opened_at: '2026-10-08T12:00:00Z' }], '2026-10-08T12:00:00Z');
    const { byBucket } = openingsOpenedPerPeriod([reopened], trend.buckets, today);
    expect(trend.buckets.map(b => b.label)).toEqual(['Sep 2026', 'Oct 2026']);
    expect(byBucket.map(list => list?.map(o => o.openingId))).toEqual([['1'], ['2']]);
  });

  it('counts a req with no opening records once at its open date, and names it', () => {
    const { byBucket, reqsWithoutOpeningRecords } = openingsOpenedPerPeriod([req('csv', null, '2026-09-10T12:00:00Z')], trend.buckets, today);
    expect(byBucket[0]).toHaveLength(1);
    expect(reqsWithoutOpeningRecords).toEqual(['csv']);
  });

  it('counts the period under way only up to now', () => {
    const later = req('r2', [{ id: 3, opened_at: '2026-10-20T12:00:00Z' }]);
    expect(openingsOpenedPerPeriod([later], trend.buckets, today).byBucket[1]).toEqual([]);
  });
});
