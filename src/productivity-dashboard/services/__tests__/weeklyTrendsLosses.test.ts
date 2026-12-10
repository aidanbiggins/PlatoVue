/**
 * Weekly funnel losses: withdrawals and offer declines.
 *
 * The Weekly Funnel Activity chart plots two exit series next to the forward
 * stages. They share the app-wide definitions so the counts reconcile with the
 * Command Center and the Offers tab:
 *
 * - An offer decline is `offerOutcomeOf(c).outcome === 'declined'`, bucketed on
 *   its `resolvedAt`. That already folds in a withdrawal that lands after the
 *   offer went out — the candidate turned the offer down.
 * - A withdrawal is `withdrawn_at`, and only `withdrawn_at`. A Withdrawn
 *   disposition with no timestamp is a withdrawal on an unknown date, so it
 *   belongs to no week.
 *
 * The two series are disjoint: no candidate can be counted in both.
 */
import { calculateWeeklyTrends } from '../metricsEngine';
import {
  Candidate,
  CandidateDisposition,
  CandidateSource,
  HeadcountType,
  LocationRegion,
  LocationType,
  MetricFilters,
  Requisition,
  RequisitionStatus,
} from '../../types';

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-1',
    req_title: 'Test',
    function: 'Engineering',
    job_family: 'Software',
    level: 'IC3',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date('2024-01-01T00:00:00Z'),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'HM-1',
    recruiter_id: 'REC-1',
    business_unit: null,
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

function makeCandidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: 'C-1',
    name: 'Test',
    req_id: 'REQ-1',
    source: CandidateSource.Sourced,
    applied_at: new Date('2024-02-01T00:00:00Z'),
    first_contacted_at: null,
    current_stage: 'APPLIED',
    current_stage_entered_at: new Date('2024-02-01T00:00:00Z'),
    disposition: CandidateDisposition.Active,
    hired_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    ...overrides,
  };
}

const FILTER: MetricFilters = {
  dateRange: {
    startDate: new Date('2024-02-01T00:00:00Z'),
    endDate: new Date('2024-03-31T23:59:59Z'),
  },
  useWeighted: false,
  normalizeByLoad: false,
};

/** Totals across every week, plus the weeks that carry each series. */
function run(candidates: Candidate[], reqs: Requisition[] = [makeReq()], filter = FILTER) {
  const weeks = calculateWeeklyTrends(candidates, [], reqs, filter);
  return {
    withdrawals: weeks.reduce((n, w) => n + w.withdrawals, 0),
    offerDeclines: weeks.reduce((n, w) => n + w.offerDeclines, 0),
    withdrawalWeeks: weeks.filter(w => w.withdrawals > 0),
    declineWeeks: weeks.filter(w => w.offerDeclines > 0),
    transfers: weeks.reduce((n, w) => n + w.transfers, 0),
  };
}

describe('calculateWeeklyTrends — transfers', () => {
  test('a candidate moved to another req is a transfer, not a withdrawal or a decline', () => {
    const totals = run([
      makeCandidate({
        candidate_id: 'C-t',
        disposition: CandidateDisposition.Transferred,
        transferred_at: new Date('2024-02-14T00:00:00Z'),
        rejection_reason: 'On another job',
      }),
    ]);
    expect(totals.transfers).toBe(1);
    expect(totals.withdrawals).toBe(0);
    expect(totals.offerDeclines).toBe(0);
  });

  test('a transfer with no transferred_at counts nowhere', () => {
    const totals = run([makeCandidate({ candidate_id: 'C-t', disposition: CandidateDisposition.Transferred, transferred_at: null })]);
    expect(totals.transfers).toBe(0);
  });
});

describe('calculateWeeklyTrends — withdrawals', () => {
  test('a withdrawal counts once, in the week of withdrawn_at', () => {
    const totals = run([
      makeCandidate({
        candidate_id: 'C-w',
        disposition: CandidateDisposition.Withdrawn,
        withdrawn_at: new Date('2024-02-14T00:00:00Z'),
      }),
    ]);

    expect(totals.withdrawals).toBe(1);
    expect(totals.offerDeclines).toBe(0);
    expect(totals.withdrawalWeeks).toHaveLength(1);
    expect(totals.withdrawalWeeks[0].weekStart.getTime())
      .toBeLessThanOrEqual(new Date('2024-02-14T00:00:00Z').getTime());
    expect(totals.withdrawalWeeks[0].weekEnd.getTime())
      .toBeGreaterThanOrEqual(new Date('2024-02-14T00:00:00Z').getTime());
  });

  test('a Withdrawn disposition with no withdrawn_at counts nowhere', () => {
    // Data truth: the date is unknown, not week one. Falling back to any date
    // would invent a withdrawal the ATS never recorded.
    const totals = run([
      makeCandidate({
        candidate_id: 'C-no-date',
        disposition: CandidateDisposition.Withdrawn,
        withdrawn_at: null,
      }),
    ]);

    expect(totals.withdrawals).toBe(0);
    expect(totals.offerDeclines).toBe(0);
  });

  test('withdrawals in different weeks land in their own weeks', () => {
    const totals = run([
      makeCandidate({ candidate_id: 'C-a', withdrawn_at: new Date('2024-02-06T00:00:00Z') }),
      makeCandidate({ candidate_id: 'C-b', withdrawn_at: new Date('2024-02-20T00:00:00Z') }),
    ]);

    expect(totals.withdrawals).toBe(2);
    expect(totals.withdrawalWeeks).toHaveLength(2);
    expect(totals.withdrawalWeeks.every(w => w.withdrawals === 1)).toBe(true);
  });
});

describe('calculateWeeklyTrends — offer declines', () => {
  test('offer_declined_at counts as a decline, never as a withdrawal', () => {
    const totals = run([
      makeCandidate({
        candidate_id: 'C-d',
        offer_extended_at: new Date('2024-02-05T00:00:00Z'),
        offer_declined_at: new Date('2024-02-13T00:00:00Z'),
      }),
    ]);

    expect(totals.offerDeclines).toBe(1);
    expect(totals.withdrawals).toBe(0);
    expect(totals.declineWeeks).toHaveLength(1);
    expect(totals.declineWeeks[0].weekEnd.getTime())
      .toBeGreaterThanOrEqual(new Date('2024-02-13T00:00:00Z').getTime());
  });

  test('a withdrawal after the offer went out is an offer decline only', () => {
    // offerOutcomeOf resolves this to 'declined' on the withdrawal date. It is
    // the offer being turned down, so it must not also count as a withdrawal.
    const totals = run([
      makeCandidate({
        candidate_id: 'C-post-offer',
        disposition: CandidateDisposition.Withdrawn,
        offer_extended_at: new Date('2024-02-05T00:00:00Z'),
        withdrawn_at: new Date('2024-02-12T00:00:00Z'),
      }),
    ]);

    expect(totals.offerDeclines).toBe(1);
    expect(totals.withdrawals).toBe(0);
  });

  test('a withdrawal before the offer went out stays a withdrawal', () => {
    const totals = run([
      makeCandidate({
        candidate_id: 'C-pre-offer',
        disposition: CandidateDisposition.Withdrawn,
        offer_extended_at: new Date('2024-02-20T00:00:00Z'),
        withdrawn_at: new Date('2024-02-06T00:00:00Z'),
      }),
    ]);

    expect(totals.withdrawals).toBe(1);
    expect(totals.offerDeclines).toBe(0);
  });

  test('a candidate with both a decline and a withdrawal counts once, as a decline', () => {
    const totals = run([
      makeCandidate({
        candidate_id: 'C-both',
        offer_extended_at: new Date('2024-02-05T00:00:00Z'),
        offer_declined_at: new Date('2024-02-12T00:00:00Z'),
        withdrawn_at: new Date('2024-02-26T00:00:00Z'),
      }),
    ]);

    expect(totals.offerDeclines).toBe(1);
    expect(totals.withdrawals).toBe(0);
  });

  test('an accepted offer is neither a decline nor a withdrawal', () => {
    const totals = run([
      makeCandidate({
        candidate_id: 'C-acc',
        disposition: CandidateDisposition.Hired,
        offer_extended_at: new Date('2024-02-05T00:00:00Z'),
        offer_accepted_at: new Date('2024-02-09T00:00:00Z'),
        hired_at: new Date('2024-02-19T00:00:00Z'),
      }),
    ]);

    expect(totals.offerDeclines).toBe(0);
    expect(totals.withdrawals).toBe(0);
  });
});

describe('calculateWeeklyTrends — losses respect the filters', () => {
  const reqs = [
    makeReq({ req_id: 'REQ-1', recruiter_id: 'REC-1', function: 'Engineering' }),
    makeReq({ req_id: 'REQ-2', recruiter_id: 'REC-2', function: 'Sales' }),
  ];
  const candidates = [
    makeCandidate({ candidate_id: 'C-1', req_id: 'REQ-1', withdrawn_at: new Date('2024-02-06T00:00:00Z') }),
    makeCandidate({
      candidate_id: 'C-2', req_id: 'REQ-2',
      offer_extended_at: new Date('2024-02-05T00:00:00Z'),
      offer_declined_at: new Date('2024-02-08T00:00:00Z'),
    }),
  ];

  test('unfiltered, both reqs contribute', () => {
    const totals = run(candidates, reqs);
    expect(totals.withdrawals).toBe(1);
    expect(totals.offerDeclines).toBe(1);
  });

  test('the recruiter filter drops the other recruiter\'s losses', () => {
    const totals = run(candidates, reqs, { ...FILTER, recruiterIds: ['REC-1'] });
    expect(totals.withdrawals).toBe(1);
    expect(totals.offerDeclines).toBe(0);
  });

  test('a dimension filter drops the other function\'s losses', () => {
    const totals = run(candidates, reqs, { ...FILTER, functions: ['Sales'] });
    expect(totals.withdrawals).toBe(0);
    expect(totals.offerDeclines).toBe(1);
  });
});
