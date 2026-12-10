import { calculateQualityMetrics, computeOfferAcceptance, computeOfferAcceptanceTrend } from '../qualityMetrics';
import { DEFAULT_CONFIG } from '../../types/config';
import { Candidate, CandidateDisposition, Event, EventType, MetricFilters, Requisition, User } from '../../types';

const d = (s: string) => new Date(s);

const filter = {
  dateRange: { startDate: d('2026-06-01'), endDate: d('2026-09-01') },
} as unknown as MetricFilters;

function req(req_id: string, recruiter_id: string): Requisition {
  return { req_id, recruiter_id, function: 'Engineering', hiring_manager_id: 'hm1' } as unknown as Requisition;
}

function cand(candidate_id: string, req_id: string, extra: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id,
    req_id,
    current_stage: 'OFFER',
    disposition: null,
    applied_at: d('2026-05-01'),
    first_contacted_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    offer_declined_at: null,
    withdrawn_at: null,
    hired_at: null,
    ...extra,
  } as unknown as Candidate;
}

function ev(candidate_id: string, event_type: EventType, to_stage: string | null, at: string): Event {
  return {
    event_id: `${candidate_id}-${event_type}-${at}`,
    candidate_id,
    req_id: 'r1',
    event_type,
    from_stage: null,
    to_stage,
    event_at: d(at),
  } as unknown as Event;
}

const users: User[] = [
  { user_id: 'recA', name: 'Recruiter A' } as unknown as User,
  { user_id: 'recB', name: 'Recruiter B' } as unknown as User,
];

const inWindow = (date: Date | null) =>
  !!date && date >= d('2026-06-01') && date <= d('2026-09-01');

describe('calculateQualityMetrics — offer attribution', () => {
  it('credits offers to the candidate recruiter, not the req owner, when the req was reassigned', () => {
    // recA handed r1 over to recB and kept r2 — both are recruiters, so both
    // get a row, and the offer stays with the person who worked it.
    const requisitions = [req('r1', 'recB'), req('r2', 'recA')];
    const candidates = [
      cand('c1', 'r1', {
        credited_to_id: 'recA',
        offer_extended_at: d('2026-06-10'),
        offer_accepted_at: d('2026-06-20'),
      }),
    ];

    const result = calculateQualityMetrics(requisitions, candidates, [], users, filter, DEFAULT_CONFIG);
    const byId = new Map(result.offerAcceptanceByRecruiter.map(r => [r.recruiterId, r]));

    expect(byId.get('recA')).toMatchObject({ offerCount: 1, decidedCount: 1, acceptanceRate: 1 });
    // The current req owner did not work the offer: no offers, unknown rate.
    expect(byId.get('recB')).toMatchObject({ offerCount: 0, decidedCount: 0, acceptanceRate: null });
  });

  it('gives no row to a credited person who owns no requisition at all', () => {
    // An ATS credits a referral to the referring employee. Credit alone is not
    // evidence of recruiting, so recA is not listed as a recruiter.
    const requisitions = [req('r1', 'recB')];
    const candidates = [
      cand('c1', 'r1', { credited_to_id: 'recA', offer_extended_at: d('2026-06-10') }),
    ];

    const result = calculateQualityMetrics(requisitions, candidates, [], users, filter, DEFAULT_CONFIG);
    expect(result.offerAcceptanceByRecruiter.map(r => r.recruiterId)).toEqual(['recB']);
  });
});

describe('calculateQualityMetrics — time between steps', () => {
  it('measures gaps from any event carrying a to_stage, not only STAGE_CHANGE', () => {
    const requisitions = [req('r1', 'recA')];
    const candidates = [cand('c1', 'r1')];
    // Greenhouse-style: the move into onsite and the offer arrive as their own
    // event types. Only the first is a STAGE_CHANGE.
    const events = [
      ev('c1', EventType.STAGE_CHANGE, 'SCREEN', '2026-06-01T00:00:00Z'),
      ev('c1', EventType.INTERVIEW_SCHEDULED, 'ONSITE', '2026-06-03T00:00:00Z'),
      ev('c1', EventType.OFFER_EXTENDED, 'OFFER', '2026-06-07T00:00:00Z'),
    ];

    const result = calculateQualityMetrics(requisitions, candidates, events, users, filter, DEFAULT_CONFIG);
    // Gaps: SCREEN→ONSITE 48h, ONSITE→OFFER 96h. Median = 72h.
    expect(result.candidateExperience.timeBetweenStepsMedian).toBe(72);
  });

  it('does not count repeat events inside the same stage as a step', () => {
    const requisitions = [req('r1', 'recA')];
    const candidates = [cand('c1', 'r1')];
    const events = [
      ev('c1', EventType.STAGE_CHANGE, 'ONSITE', '2026-06-01T00:00:00Z'),
      // Same stage: interview feedback, not a new step.
      ev('c1', EventType.FEEDBACK_SUBMITTED, 'ONSITE', '2026-06-02T00:00:00Z'),
      ev('c1', EventType.OFFER_EXTENDED, 'OFFER', '2026-06-05T00:00:00Z'),
    ];

    const result = calculateQualityMetrics(requisitions, candidates, events, users, filter, DEFAULT_CONFIG);
    // One step only: the whole onsite stay, 96h — anchored on the first entry.
    expect(result.candidateExperience.timeBetweenStepsMedian).toBe(96);
  });

  it('returns null when there is no second stage entry in the window', () => {
    const requisitions = [req('r1', 'recA')];
    const candidates = [cand('c1', 'r1')];
    const events = [ev('c1', EventType.STAGE_CHANGE, 'SCREEN', '2026-06-01T00:00:00Z')];

    const result = calculateQualityMetrics(requisitions, candidates, events, users, filter, DEFAULT_CONFIG);
    expect(result.candidateExperience.timeBetweenStepsMedian).toBeNull();
  });
});


describe('computeOfferAcceptance — the shared rule behind the tab and the engine', () => {
  it('drops placeholder recruiter ids so "rec-unknown" never renders as a person', () => {
    const requisitions = [req('r1', 'rec-unknown'), req('r2', 'recA')];
    const candidates = [
      cand('c1', 'r1', { offer_extended_at: d('2026-06-10') }),
      cand('c2', 'r2', { offer_extended_at: d('2026-06-10'), offer_accepted_at: d('2026-06-20') }),
    ];

    const { byRecruiter } = computeOfferAcceptance(requisitions, candidates, users, inWindow);
    expect(byRecruiter.map(r => r.recruiterId)).toEqual(['recA']);
    expect(byRecruiter[0]).toMatchObject({ offerCount: 1, decidedCount: 1, acceptanceRate: 1 });
  });

  it('drops departed recruiters but keeps quiet ones', () => {
    const requisitions = [req('r1', 'gone'), req('r2', 'quiet')];
    const staff = [
      { user_id: 'gone', name: 'Departed', recruiter_status: 'disabled' } as unknown as User,
      { user_id: 'quiet', name: 'Quiet', recruiter_status: 'inactive' } as unknown as User,
    ];

    const { byRecruiter } = computeOfferAcceptance(requisitions, [], staff, inWindow);
    expect(byRecruiter.map(r => r.recruiterId)).toEqual(['quiet']);
  });

  it('drops a hiring manager the ATS credited on a referral', () => {
    // Greenhouse mirrors one person into gh-recruiter-<n> and gh-hm-<n>.
    // Neither owns a requisition, so neither is a recruiter row.
    const requisitions = [
      { req_id: 'r1', recruiter_id: 'gh-recruiter-1', function: 'Engineering', hiring_manager_id: 'gh-hm-9' } as unknown as Requisition,
    ];
    const staff = [
      { user_id: 'gh-recruiter-1', name: 'Real Recruiter' } as unknown as User,
      { user_id: 'gh-hm-9', name: 'Hiring Manager Beta', role: 'HiringManager' } as unknown as User,
      { user_id: 'gh-recruiter-9', name: 'Hiring Manager Beta', role: 'Recruiter' } as unknown as User,
    ];
    const candidates = [
      cand('c1', 'r1', { credited_to_id: 'gh-recruiter-9', offer_extended_at: d('2026-06-10'), offer_accepted_at: d('2026-06-20') }),
    ];

    const { byRecruiter } = computeOfferAcceptance(requisitions, candidates, staff, inWindow);
    expect(byRecruiter.map(r => r.recruiterId)).toEqual(['gh-recruiter-1']);
  });

  it('buckets a null function as Unspecified rather than dropping the offers', () => {
    const requisitions = [{ req_id: 'r1', recruiter_id: 'recA', function: null } as unknown as Requisition];
    const candidates = [
      cand('c1', 'r1', { offer_extended_at: d('2026-06-10'), offer_declined_at: d('2026-06-12') }),
    ];

    const { byFunction } = computeOfferAcceptance(requisitions, candidates, users, inWindow);
    expect(byFunction).toEqual([{
      function: 'Unspecified',
      acceptanceRate: 0,
      offerCount: 1,
      accepted: 0,
      declined: 1,
      decidedCount: 1,
      pendingCount: 0,
      closedCount: 0,
      acceptedIds: [],
      declinedIds: ['c1'],
      pendingIds: [],
      closedIds: [],
    }]);
  });

  // "N pending" on a recruiter row used to be offers minus decided, which
  // counted offers closed without a decision as pending while the drawer
  // listed only the true pending ones.
  it('counts only offers awaiting the candidate as pending, and lists offers closed without a decision on their own', () => {
    const requisitions = [req('r1', 'recA')];
    const candidates = [
      cand('acc', 'r1', { offer_extended_at: d('2026-06-10'), offer_accepted_at: d('2026-06-12') }),
      cand('open', 'r1', { offer_extended_at: d('2026-06-10') }),
      // The company rejected the person with the offer still out: closed, not pending.
      cand('rej', 'r1', { offer_extended_at: d('2026-06-10'), disposition: CandidateDisposition.Rejected }),
      // Withdrew with no date: nothing places it after the offer, so closed.
      cand('wd', 'r1', { offer_extended_at: d('2026-06-10'), disposition: CandidateDisposition.Withdrawn }),
    ];

    const { byRecruiter, byFunction } = computeOfferAcceptance(requisitions, candidates, users, inWindow);
    for (const row of [byRecruiter[0], byFunction[0]]) {
      expect(row).toMatchObject({ offerCount: 4, accepted: 1, declined: 0, pendingCount: 1, closedCount: 2 });
      expect(row.pendingIds).toEqual(['open']);
      expect(row.closedIds).toEqual(['rej', 'wd']);
      // Every count is the length of the list it opens, and the four add up to the offers.
      expect(row.pendingCount).toBe(row.pendingIds.length);
      expect(row.closedCount).toBe(row.closedIds.length);
      expect(row.accepted + row.declined + row.pendingCount + row.closedCount).toBe(row.offerCount);
    }
  });

  it('carries the candidate ids behind accepted, declined and pending, per recruiter and per function', () => {
    const requisitions = [req('r1', 'recA')];
    const candidates = [
      cand('acc', 'r1', { offer_extended_at: d('2026-06-10'), offer_accepted_at: d('2026-06-12') }),
      cand('dec', 'r1', { offer_extended_at: d('2026-06-10'), offer_declined_at: d('2026-06-12') }),
      cand('wd', 'r1', { offer_extended_at: d('2026-06-10'), withdrawn_at: d('2026-06-13') }),
      cand('open', 'r1', { offer_extended_at: d('2026-06-10') }),
      cand('out', 'r1', { offer_extended_at: d('2026-01-10'), offer_accepted_at: d('2026-01-12') }),
    ];

    const { byRecruiter, byFunction } = computeOfferAcceptance(requisitions, candidates, users, inWindow);
    for (const row of [byRecruiter[0], byFunction[0]]) {
      expect(row.acceptedIds).toEqual(['acc']);
      expect(row.declinedIds).toEqual(['dec', 'wd']);
      expect(row.pendingIds).toEqual(['open']);
      expect(row.acceptedIds.length + row.declinedIds.length + row.pendingIds.length).toBe(row.offerCount);
    }
  });

  it('leaves an offer still out with the candidate out of the denominator', () => {
    const requisitions = [req('r1', 'recA')];
    const candidates = [
      cand('c1', 'r1', { offer_extended_at: d('2026-06-10'), offer_accepted_at: d('2026-06-20') }),
      // Extended, no answer yet: pending. It must not read as a decline.
      cand('c2', 'r1', { offer_extended_at: d('2026-06-25') }),
    ];

    const { byRecruiter } = computeOfferAcceptance(requisitions, candidates, users, inWindow);
    expect(byRecruiter[0]).toMatchObject({
      offerCount: 2,
      decidedCount: 1,
      pendingCount: 1,
      accepted: 1,
      declined: 0,
      acceptanceRate: 1,
    });
  });

  it('counts a withdrawal after the offer went out as a decline', () => {
    const requisitions = [req('r1', 'recA')];
    const candidates = [
      cand('c1', 'r1', { offer_extended_at: d('2026-06-10'), offer_accepted_at: d('2026-06-20') }),
      // The ATS never resolved the offer; the candidate simply withdrew.
      cand('c2', 'r1', { offer_extended_at: d('2026-06-11'), withdrawn_at: d('2026-06-18') }),
    ];

    const { byRecruiter } = computeOfferAcceptance(requisitions, candidates, users, inWindow);
    expect(byRecruiter[0]).toMatchObject({ decidedCount: 2, declined: 1, acceptanceRate: 0.5 });
  });

  it('reports an unknown rate, not 0%, when nothing has been decided', () => {
    const requisitions = [req('r1', 'recA')];
    const candidates = [cand('c1', 'r1', { offer_extended_at: d('2026-06-10') })];

    const { byRecruiter, byFunction } = computeOfferAcceptance(requisitions, candidates, users, inWindow);
    expect(byRecruiter[0]).toMatchObject({ offerCount: 1, decidedCount: 0, acceptanceRate: null });
    expect(byFunction[0]).toMatchObject({ offerCount: 1, decidedCount: 0, acceptanceRate: null });
  });

  it('never reports a rate above 100%: an accept outside the offer cohort is not counted', () => {
    const requisitions = [req('r1', 'recA')];
    // An accept whose offer date falls outside the window: the accept must not
    // be counted against an offer cohort that does not contain it.
    const candidates = [
      cand('c1', 'r1', { offer_extended_at: d('2026-01-01'), offer_accepted_at: d('2026-06-15') }),
      cand('c2', 'r1', { offer_extended_at: d('2026-06-10'), offer_declined_at: d('2026-06-14') }),
    ];

    const result = computeOfferAcceptance(requisitions, candidates, users, inWindow);
    expect(result.byRecruiter[0]).toMatchObject({ offerCount: 1, decidedCount: 1, acceptanceRate: 0 });
  });

  it('gives the tab and the metrics engine identical rows', () => {
    const requisitions = [req('r1', 'recB'), req('r2', 'rec-unknown')];
    const candidates = [
      cand('c1', 'r1', { credited_to_id: 'recA', offer_extended_at: d('2026-06-10'), offer_accepted_at: d('2026-06-20') }),
      cand('c2', 'r2', { offer_extended_at: d('2026-06-11') }),
    ];

    const engine = calculateQualityMetrics(requisitions, candidates, [], users, filter, DEFAULT_CONFIG);
    const tab = computeOfferAcceptance(requisitions, candidates, users, inWindow);

    expect(tab.byRecruiter).toEqual(engine.offerAcceptanceByRecruiter);
    expect(tab.byFunction).toEqual(engine.offerAcceptanceByFunction);
  });
});

describe('calculateQualityMetrics — candidate experience evidence', () => {
  it('carries the candidates behind first touch and one sample per step gap', () => {
    const requisitions = [req('r1', 'recA')];
    const candidates = [
      cand('touched', 'r1', { applied_at: d('2026-06-02'), first_contacted_at: d('2026-06-04') }),
      cand('untouched', 'r1', { applied_at: d('2026-06-02'), first_contacted_at: null }),
      cand('early', 'r1', { applied_at: d('2026-01-02'), first_contacted_at: d('2026-01-04') }),
    ];
    const events = [
      ev('touched', EventType.STAGE_CHANGE, 'SCREEN', '2026-06-05'),
      ev('touched', EventType.INTERVIEW_SCHEDULED, 'ONSITE', '2026-06-08'),
      ev('touched', EventType.OFFER_EXTENDED, 'OFFER', '2026-06-12'),
    ];

    const { candidateExperience } = calculateQualityMetrics(requisitions, candidates, events, users, filter, DEFAULT_CONFIG);
    expect(candidateExperience.applicationToFirstTouchCandidateIds).toEqual(['touched']);
    expect(candidateExperience.applicationToFirstTouchMedian).toBe(48);
    expect(candidateExperience.timeBetweenStepsSamples).toEqual([
      { candidateId: 'touched', stage: 'ONSITE', at: d('2026-06-08') },
      { candidateId: 'touched', stage: 'OFFER', at: d('2026-06-12') },
    ]);
    expect(candidateExperience.timeBetweenStepsMedian).toBe(84);
  });
});

describe('computeOfferAcceptanceTrend', () => {
  it('plots only offers extended inside the window', () => {
    // Two decided offers in January, two in July. The window is June onward,
    // so January must not appear — the chart has to answer for the range the
    // user picked, not for all time.
    const candidates = [
      cand('c1', 'r1', { offer_extended_at: d('2026-01-05'), offer_accepted_at: d('2026-01-20') }),
      cand('c2', 'r1', { offer_extended_at: d('2026-01-06'), offer_declined_at: d('2026-01-21') }),
      cand('c3', 'r1', { offer_extended_at: d('2026-07-05'), offer_accepted_at: d('2026-07-20') }),
      cand('c4', 'r1', { offer_extended_at: d('2026-07-06'), offer_declined_at: d('2026-07-21') }),
    ];

    const trend = computeOfferAcceptanceTrend(candidates, inWindow);
    expect(trend.map(p => p.month)).toEqual(['2026-07']);
    expect(trend[0]).toMatchObject({ rate: 50, offers: 2, accepted: 1, declined: 1 });
  });

  it('needs two decided offers in a month before it plots the month', () => {
    const candidates = [
      // June: one decision plus a pending offer — not enough to plot.
      cand('c1', 'r1', { offer_extended_at: d('2026-06-05'), offer_accepted_at: d('2026-06-20') }),
      cand('c2', 'r1', { offer_extended_at: d('2026-06-06') }),
      // July: two decisions.
      cand('c3', 'r1', { offer_extended_at: d('2026-07-05'), offer_accepted_at: d('2026-07-20') }),
      cand('c4', 'r1', { offer_extended_at: d('2026-07-06'), offer_accepted_at: d('2026-07-21') }),
    ];

    const trend = computeOfferAcceptanceTrend(candidates, inWindow);
    expect(trend.map(p => p.month)).toEqual(['2026-07']);
    expect(trend[0].rate).toBe(100);
  });

  it('excludes pending offers from the rate, so a fresh offer cannot drag a month down', () => {
    const candidates = [
      cand('c1', 'r1', { offer_extended_at: d('2026-07-05'), offer_accepted_at: d('2026-07-20') }),
      cand('c2', 'r1', { offer_extended_at: d('2026-07-06'), offer_accepted_at: d('2026-07-21') }),
      cand('c3', 'r1', { offer_extended_at: d('2026-07-28') }),
    ];

    const trend = computeOfferAcceptanceTrend(candidates, inWindow);
    expect(trend[0]).toMatchObject({ rate: 100, offers: 2, accepted: 2, declined: 0 });
  });

  it('labels a month unmistakably and sorts ascending', () => {
    const candidates = [
      cand('c1', 'r1', { offer_extended_at: d('2026-08-05'), offer_accepted_at: d('2026-08-20') }),
      cand('c2', 'r1', { offer_extended_at: d('2026-08-06'), offer_declined_at: d('2026-08-21') }),
      cand('c3', 'r1', { offer_extended_at: d('2026-06-05'), offer_accepted_at: d('2026-06-20') }),
      cand('c4', 'r1', { offer_extended_at: d('2026-06-06'), offer_accepted_at: d('2026-06-21') }),
    ];

    const trend = computeOfferAcceptanceTrend(candidates, inWindow);
    // "Jun 26" would read as a day; the apostrophe makes it a year.
    expect(trend.map(p => p.label)).toEqual(["Jun '26", "Aug '26"]);
  });
});
