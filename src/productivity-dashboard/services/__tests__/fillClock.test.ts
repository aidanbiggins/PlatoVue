/**
 * The fill clock starts at the opening a hire filled, because the job-level
 * open date moves forward in the ATS: in Greenhouse data many requisitions
 * carry a job open date later than their own first opening, sometimes by
 * years, and none carry an earlier one.
 */
import {
  fillClockStart,
  planningClockStart,
  openingForCandidate,
  summariseFillClock,
  timeToFillDays,
  timeToHireDays,
} from '../fillClock';
import type { Candidate, Requisition } from '../../types/entities';

const d = (s: string) => new Date(`${s}T12:00:00Z`);

const req = (over: Partial<Requisition> & { req_id: string }): Requisition => ({
  req_title: 'Engineer', function: null, job_family: null, level: null,
  location_type: 'Onsite' as any, location_region: 'NA', location_city: null,
  comp_band_min: null, comp_band_max: null, opened_at: null, closed_at: null,
  status: 'Open' as any, hiring_manager_id: 'hm', recruiter_id: 'rec',
  business_unit: null, headcount_type: null, priority: null, target_start_date: null,
  candidate_slate_required: false, search_firm_used: false,
  ...over,
} as Requisition);

const hire = (over: Partial<Candidate> & { candidate_id: string }): Candidate => ({
  req_id: 'r1', name: null, current_stage: 'HIRED' as any, current_stage_entered_at: null,
  applied_at: d('2026-01-10'), hired_at: d('2026-04-10'), disposition: 'Hired' as any,
  ...over,
} as Candidate);

const withOpenings = (openings: Array<{ opened_at: string | null; application_id: number | null }>, over: Partial<Requisition> = {}) =>
  req({
    req_id: 'r1',
    opened_at: d('2026-09-01'),
    first_opening_opened_at: openings.length ? d(openings[0].opened_at!.slice(0, 10)) : null,
    raw_data: { openings: openings.map(o => ({ ...o, opened_at: o.opened_at ? `${o.opened_at}T12:00:00Z` : null })) },
    openings_count: openings.length,
    ...over,
  });

describe('openingForCandidate', () => {
  it('matches the opening by the application id inside the candidate key', () => {
    const r = withOpenings([
      { opened_at: '2025-11-01', application_id: 111 },
      { opened_at: '2026-02-01', application_id: 222 },
    ]);
    expect(openingForCandidate(hire({ candidate_id: 'gh-app-222' }), r)).toEqual(d('2026-02-01'));
    expect(openingForCandidate(hire({ candidate_id: 'gh-app-111' }), r)).toEqual(d('2025-11-01'));
  });

  it('never guesses: an unfilled or unmatched opening yields null', () => {
    const r = withOpenings([{ opened_at: '2025-11-01', application_id: null }]);
    expect(openingForCandidate(hire({ candidate_id: 'gh-app-999' }), r)).toBeNull();
    expect(openingForCandidate(hire({ candidate_id: 'gh-app-999' }), req({ req_id: 'r1' }))).toBeNull();
  });
});

describe('fillClockStart ladder', () => {
  it('rung 1: the opening this hire filled beats the job open date', () => {
    const r = withOpenings([
      { opened_at: '2025-11-01', application_id: 111 },
      { opened_at: '2026-03-01', application_id: 222 },
    ]);
    const start = fillClockStart(hire({ candidate_id: 'gh-app-222' }), r);
    expect(start.source).toBe('opening');
    expect(start.at).toEqual(d('2026-03-01'));
    // Job says 2026-09-01 — after the hire. The opening is the truth.
    expect(start.at! < r.opened_at!).toBe(true);
  });

  it('rung 2: a job with a single opening uses it even without an application match', () => {
    const r = withOpenings([{ opened_at: '2025-12-01', application_id: null }]);
    const start = fillClockStart(hire({ candidate_id: 'gh-app-777' }), r);
    expect(start.source).toBe('sole-opening');
    expect(start.at).toEqual(d('2025-12-01'));
  });

  it('rung 3: falls back to the job open date only when it precedes the application', () => {
    const ok = fillClockStart(hire({ candidate_id: 'gh-app-1' }), req({ req_id: 'r1', opened_at: d('2025-06-01') }));
    expect(ok.source).toBe('requisition');
    const late = fillClockStart(hire({ candidate_id: 'gh-app-1' }), req({ req_id: 'r1', opened_at: d('2026-09-01') }));
    expect(late.source).toBeNull();
    expect(late.at).toBeNull();
    expect(late.reason).toMatch(/no open date/i);
  });

  it('flags a start that follows the application instead of hiding it', () => {
    const r = withOpenings([{ opened_at: '2026-03-01', application_id: 222 }]);
    const start = fillClockStart(hire({ candidate_id: 'gh-app-222', applied_at: d('2026-01-10') }), r);
    expect(start.source).toBe('opening');
    expect(start.startedAfterApplied).toBe(true);
  });
});

describe('timeToFillDays / timeToHireDays', () => {
  it('measures from the opening, not the job date', () => {
    const r = withOpenings([{ opened_at: '2026-01-01', application_id: 222 }], { opened_at: d('2026-04-09') });
    expect(timeToFillDays(hire({ candidate_id: 'gh-app-222', hired_at: d('2026-04-10') }), r)).toBe(99);
  });

  it('returns null, never zero, when there is no usable start', () => {
    expect(timeToFillDays(hire({ candidate_id: 'gh-app-1' }), req({ req_id: 'r1', opened_at: d('2026-09-01') }))).toBeNull();
    expect(timeToFillDays(hire({ candidate_id: 'gh-app-1' }), undefined)).toBeNull();
  });

  it('returns null when the ATS dates run backwards', () => {
    const r = withOpenings([{ opened_at: '2026-05-01', application_id: 5 }]);
    expect(timeToFillDays(hire({ candidate_id: 'gh-app-5', hired_at: d('2026-04-10') }), r)).toBeNull();
  });

  it('time to hire needs only the candidate', () => {
    expect(timeToHireDays(hire({ candidate_id: 'gh-app-1' }))).toBe(90);
    expect(timeToHireDays(hire({ candidate_id: 'gh-app-1', applied_at: null }))).toBeNull();
  });
});

describe('summariseFillClock', () => {
  it('counts measured, not measurable, and starts after the application', () => {
    const rOpening = withOpenings([{ opened_at: '2026-01-01', application_id: 1 }]);
    const rLate = withOpenings([{ opened_at: '2026-03-01', application_id: 2 }]);
    const rBroken = req({ req_id: 'r1', opened_at: d('2026-09-01') });
    const out = summariseFillClock([
      { candidate: hire({ candidate_id: 'gh-app-1' }), req: rOpening },
      { candidate: hire({ candidate_id: 'gh-app-2' }), req: rLate },
      { candidate: hire({ candidate_id: 'gh-app-3' }), req: rBroken },
    ]);
    expect(out.hires).toBe(3);
    expect(out.measured).toBe(2);
    expect(out.notMeasurable).toBe(1);
    expect(out.startedAfterApplied).toBe(1);
    expect(out.bySource.opening).toBe(2);
    expect(out.days).toHaveLength(2);
  });
});

describe('the planning clock (owner decision, 2026-10-22)', () => {
  // The opening was created Mar 1 for a candidate who applied Jan 10 and was hired Apr 10.
  const r = withOpenings([{ opened_at: '2026-03-01', application_id: 222 }]);
  const late = hire({ candidate_id: 'gh-app-222', applied_at: d('2026-01-10'), hired_at: d('2026-04-10') });

  it('counts a hire whose opening came after their application from that application', () => {
    expect(planningClockStart(late, r).at).toEqual(d('2026-01-10'));
    expect(planningClockStart(late, r).startedAfterApplied).toBe(true);
    expect(timeToFillDays(late, r, 'planning')).toBe(90);
    expect(summariseFillClock([{ candidate: late, req: r }], 'planning').days).toEqual([90]);
  });

  it('leaves reported time to fill at the opening, as Greenhouse counts it', () => {
    expect(timeToFillDays(late, r)).toBe(40);
    expect(summariseFillClock([{ candidate: late, req: r }]).days).toEqual([40]);
  });

  it('changes nothing for a hire who applied after the opening', () => {
    const r2 = withOpenings([{ opened_at: '2026-01-01', application_id: 333 }]);
    const normal = hire({ candidate_id: 'gh-app-333', applied_at: d('2026-01-10'), hired_at: d('2026-04-10') });
    expect(timeToFillDays(normal, r2, 'planning')).toBe(timeToFillDays(normal, r2));
    expect(planningClockStart(normal, r2)).toEqual(fillClockStart(normal, r2));
  });
});
