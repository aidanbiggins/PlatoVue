import '../../weekStart';
import { PARITY_CUTOFF, openReqParityFixture } from '../../productivity-dashboard/services/__tests__/fixtures/openReqParityFixture';
import { buildPipelineReviewWeeks } from '../../productivity-dashboard/services/pipelineReviewService';
import { filteredPack, funnelWeekly, funnelWindow, reqTable, scopeRows, withTimezone, NO_DEPARTMENT, type ScopeLike } from '../mcpQueries';
import { startOfWeek } from 'date-fns';
import { BOUNDARY_AT, FIXTURE_NOW, HM_BASTIAN, HM_ODILE, REC_ONE, REQ_ENG_CLOSED, REQ_ENG_OPEN, REQ_SALES_OPEN, mcpQueriesFixture } from './mcpQueriesFixture';
import { EventType } from '../../productivity-dashboard/types/entities';

const DAY = 86400000;

// Jest sandboxes process.env, so withTimezone cannot move V8's timezone here
// (it does in plain Node: scripts/test-assistant-bundle.js proves the LA/UTC
// boundary on the built bundle). These hand counts therefore read the boundary
// entry in the machine's own timezone: W1 west of UTC, W2 at or east of it.
const BOUNDARY_WEEK = startOfWeek(BOUNDARY_AT).getDate() === 5 ? '2026-10-05' : '2026-10-12';
const boundaryIn = (week: string) => (BOUNDARY_WEEK === week ? 1 : 0);

function scope(over: Partial<ScopeLike> = {}): ScopeLike {
  return {
    filters: { dateRange: { startDate: new Date(FIXTURE_NOW.getTime() - 90 * DAY), endDate: FIXTURE_NOW }, useWeighted: false, normalizeByLoad: false, ...(over.filters || {}) },
    reqIds: null,
    hiringManagerIds: [],
    recruiterIds: [],
    showPeopleNames: false,
    timezone: 'UTC',
    ...over,
  };
}

const byWeek = (rows: { week_start: string }[]) => Object.fromEntries(rows.map(r => [r.week_start, r]));

describe('scopeRows', () => {
  it('cuts reqs, candidates and events to the req ids, and leaves rows alone without a cut', () => {
    const rows = mcpQueriesFixture();
    expect(scopeRows(rows, { reqIds: null })).toBe(rows);
    const cut = scopeRows(rows, { reqIds: new Set([REQ_ENG_OPEN]) });
    expect(cut.requisitions.map(r => r.req_id)).toEqual([REQ_ENG_OPEN]);
    expect(cut.candidates.every(c => c.req_id === REQ_ENG_OPEN)).toBe(true);
    expect(cut.events.every(e => e.req_id === REQ_ENG_OPEN)).toBe(true);
    expect(cut.candidates).toHaveLength(5);
  });
});

describe('funnelWeekly (hand-counted)', () => {
  it('counts entries, offers, acceptances and starts per Monday week', () => {
    const result = funnelWeekly(mcpQueriesFixture(), scope(), { weeks: 2, now: FIXTURE_NOW });
    expect(result.window).toEqual({ start: '2026-10-05', end: '2026-10-14', weeks: 2 });
    expect(result.weeks.map(w => w.week_start)).toEqual(['2026-10-05', '2026-10-12']);
    const w = byWeek(result.weeks);
    expect(w['2026-10-05']).toMatchObject({ week_end: '2026-10-11', partial: false, recruiter_screens: 3, hm_screens: 1, onsites: 1 + boundaryIn('2026-10-05'), offers_extended: 3, offers_accepted: 0, starts: 0 });
    expect(w['2026-10-12']).toMatchObject({ week_end: '2026-10-18', partial: true, recruiter_screens: 1, hm_screens: 1, onsites: boundaryIn('2026-10-12'), offers_extended: 0, offers_accepted: 1, starts: 1 });
  });

  it('with a date range, counts the Monday weeks that cover it, back from its end, never past now', () => {
    const twoWeeks = byWeek(funnelWeekly(mcpQueriesFixture(), scope(), { weeks: 2, now: FIXTURE_NOW }).weeks);
    // A Wednesday-to-Thursday range inside one week snaps to that whole week.
    const midWeek = { startDate: new Date(2026, 9, 7, 0, 0, 0), endDate: new Date(2026, 9, 8, 23, 59, 59, 999) };
    const one = funnelWeekly(mcpQueriesFixture(), scope(), { weeks: 6, range: midWeek, now: FIXTURE_NOW });
    expect(one.window).toEqual({ start: '2026-10-05', end: '2026-10-11', weeks: 1 });
    expect(one.weeks).toEqual([twoWeeks['2026-10-05']]);
    // An end after the data date stops at now; `weeks` is ignored.
    const open = funnelWeekly(mcpQueriesFixture(), scope(), { weeks: 6, range: { startDate: new Date(2026, 9, 6, 0, 0, 0), endDate: new Date(2026, 11, 31, 23, 59, 59) }, now: FIXTURE_NOW });
    expect(open.window).toEqual({ start: '2026-10-05', end: '2026-10-14', weeks: 2 });
    expect(open.weeks).toEqual(Object.values(twoWeeks));
    // A range that starts after now has no weeks.
    const future = funnelWindow({ range: { startDate: new Date(2026, 10, 2, 0, 0, 0), endDate: new Date(2026, 10, 9, 0, 0, 0) }, now: FIXTURE_NOW });
    expect(future.weeks).toBe(0);
    expect(funnelWeekly(mcpQueriesFixture(), scope(), { range: { startDate: new Date(2026, 10, 2, 0, 0, 0), endDate: new Date(2026, 10, 9, 0, 0, 0) }, now: FIXTURE_NOW }).weeks).toEqual([]);
  });

  it('withTimezone restores the process timezone after the call, even when the call throws', () => {
    const before = process.env.TZ;
    expect(withTimezone('America/Los_Angeles', () => 'ran')).toBe('ran');
    expect(process.env.TZ).toBe(before);
    expect(() => withTimezone('UTC', () => { throw new Error('boom'); })).toThrow('boom');
    expect(process.env.TZ).toBe(before);
    expect(withTimezone(null, () => 'untouched')).toBe('untouched');
  });

  it('a hiring manager filter follows openReqManagerIds, so a two-manager role counts for both', () => {
    const odile = funnelWeekly(mcpQueriesFixture(), scope({ hiringManagerIds: [HM_ODILE], filters: { hiringManagerIds: [HM_ODILE] } as never }), { weeks: 2, now: FIXTURE_NOW });
    const n = byWeek(odile.weeks);
    expect(n['2026-10-05']).toMatchObject({ recruiter_screens: 3, hm_screens: 1, onsites: boundaryIn('2026-10-05'), offers_extended: 3 });
    expect(n['2026-10-12']).toMatchObject({ recruiter_screens: 1, hm_screens: 1, onsites: boundaryIn('2026-10-12'), offers_accepted: 1, starts: 1 });
    const bastian = funnelWeekly(mcpQueriesFixture(), scope({ hiringManagerIds: [HM_BASTIAN], filters: { hiringManagerIds: [HM_BASTIAN] } as never }), { weeks: 2, now: FIXTURE_NOW });
    const k = byWeek(bastian.weeks);
    expect(k['2026-10-05']).toMatchObject({ recruiter_screens: 1, hm_screens: 0, onsites: 1, offers_extended: 1, offers_accepted: 0 });
    expect(k['2026-10-12']).toMatchObject({ recruiter_screens: 1, hm_screens: 1, onsites: 0, offers_accepted: 0, starts: 0 });
  });

  it('a recruiter filter follows the credited recruiter', () => {
    const rae = funnelWeekly(mcpQueriesFixture(), scope({ recruiterIds: [REC_ONE], filters: { recruiterIds: [REC_ONE] } as never }), { weeks: 2, now: FIXTURE_NOW });
    const r = byWeek(rae.weeks);
    // Rae owns the Staff Engineer and Platform Engineer roles; c7's screens are Rob's.
    expect(r['2026-10-05']).toMatchObject({ recruiter_screens: 2, hm_screens: 1, onsites: 1 + boundaryIn('2026-10-05'), offers_extended: 2 });
  });

  it('group_by hiring_manager puts the two-manager role under both; department groups by function', () => {
    const rows = mcpQueriesFixture();
    const byHm = funnelWeekly(rows, scope(), { weeks: 2, groupBy: 'hiring_manager', now: FIXTURE_NOW });
    expect(byHm.groups?.map(g => g.key)).toEqual([HM_ODILE, HM_BASTIAN]);
    const odile = byWeek(byHm.groups!.find(g => g.key === HM_ODILE)!.rows);
    const bastian = byWeek(byHm.groups!.find(g => g.key === HM_BASTIAN)!.rows);
    expect(odile['2026-10-05'].recruiter_screens).toBe(3);
    expect(bastian['2026-10-05']).toMatchObject({ recruiter_screens: 1, onsites: 1 });
    const byDept = funnelWeekly(rows, scope(), { weeks: 2, groupBy: 'department', now: FIXTURE_NOW });
    expect(byDept.groups?.map(g => g.key)).toEqual(['Engineering', 'Sales']);
    const eng = byWeek(byDept.groups!.find(g => g.key === 'Engineering')!.rows);
    expect(eng['2026-10-05']).toMatchObject({ recruiter_screens: 2, hm_screens: 1, onsites: 1 + boundaryIn('2026-10-05'), offers_extended: 2 });
    const sales = byWeek(byDept.groups!.find(g => g.key === 'Sales')!.rows);
    expect(sales['2026-10-05']).toMatchObject({ recruiter_screens: 1, hm_screens: 0, onsites: 0, offers_extended: 1 });
    expect(sales['2026-10-12']).toMatchObject({ recruiter_screens: 1, hm_screens: 1 });
  });

  it('a role with no department lands under the no-department group', () => {
    const rows = mcpQueriesFixture();
    rows.requisitions[1] = { ...rows.requisitions[1], function: null };
    const byDept = funnelWeekly(rows, scope(), { weeks: 2, groupBy: 'department', now: FIXTURE_NOW });
    expect(byDept.groups?.map(g => g.key)).toEqual(['Engineering', NO_DEPARTMENT]);
  });

  it('held columns count an interview recorded by scorecard alone, in the week of the day the card names, unless the organization turns that off', () => {
    const rows = mcpQueriesFixture();
    // c1's recruiter screen was never booked in Greenhouse; the interviewer
    // filed a scorecard on Wed Oct 7 naming Tue Oct 6 (W1) as the interview day.
    rows.events.push({
      event_id: 'card-1', candidate_id: 'c1', req_id: REQ_ENG_OPEN, event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: 'SCREEN', actor_user_id: REC_ONE,
      event_at: new Date('2026-10-07T17:00:00Z'),
      metadata_json: JSON.stringify({ interviewer_id: REC_ONE, gh_interview_id: 501, interview_name: 'Recruiter Screen', interviewed_at: '2026-10-06T19:00:00Z' }),
    });
    // The kit was booked on a role not loaded here (placed at no stage,
    // cancelled). A card for a kit never booked counts too, at its stage.
    rows.events.push({
      event_id: 'kit-booked', candidate_id: 'c-elsewhere', req_id: 'req-elsewhere', event_type: EventType.INTERVIEW_SCHEDULED, from_stage: null, to_stage: null,
      actor_user_id: 'u-coordinator', event_at: new Date('2026-01-05T17:00:00Z'),
      metadata_json: JSON.stringify({ interview_name: 'Recruiter Screen', cancelled_at: '2026-01-04T17:00:00Z' }),
    });
    const before = byWeek(funnelWeekly(mcpQueriesFixture(), scope(), { weeks: 2, now: FIXTURE_NOW }).weeks);
    const on = byWeek(funnelWeekly(rows, scope(), { weeks: 2, now: FIXTURE_NOW }).weeks);
    expect(on['2026-10-05']).toMatchObject({ recruiter_screens_held: 1, hm_screens_held: null, onsites_held: null });
    expect(on['2026-10-12']).toMatchObject({ recruiter_screens_held: 0 });
    // The entered columns are what they were.
    for (const week of ['2026-10-05', '2026-10-12']) {
      expect([on[week].recruiter_screens, on[week].hm_screens, on[week].onsites]).toEqual([before[week].recruiter_screens, before[week].hm_screens, before[week].onsites]);
    }
    // Off: the card records no interview, so the data has no screen record and the column is unknown.
    const off = byWeek(funnelWeekly({ ...rows, config: { ...rows.config, countScorecardOnlyInterviews: false } }, scope(), { weeks: 2, now: FIXTURE_NOW }).weeks);
    expect(off['2026-10-05']).toMatchObject({ recruiter_screens: on['2026-10-05'].recruiter_screens, recruiter_screens_held: null });
  });

  it('counts a card for a kit no loaded event books, and carries the prepared rows\' booked kits without changing the count', () => {
    const rows = mcpQueriesFixture();
    rows.events.push({
      event_id: 'card-1', candidate_id: 'c1', req_id: REQ_ENG_OPEN, event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: 'SCREEN', actor_user_id: REC_ONE,
      event_at: new Date('2026-10-07T17:00:00Z'),
      metadata_json: JSON.stringify({ interviewer_id: REC_ONE, gh_interview_id: 501, interview_name: 'Queue Screen', interviewed_at: '2026-10-06T19:00:00Z' }),
    });
    // No event here books 'Queue Screen': the card counts at Greenhouse's stage anyway (until an admin maps the step).
    expect(byWeek(funnelWeekly(rows, scope(), { weeks: 2, now: FIXTURE_NOW }).weeks)['2026-10-05']).toMatchObject({ recruiter_screens_held: 1 });
    // prepareOrgRows still carries the kits booked before the queue left; the count is the same.
    const withKits = { ...rows, bookedKits: new Set(['queue screen']) };
    expect(byWeek(funnelWeekly(withKits, scope(), { weeks: 2, now: FIXTURE_NOW }).weeks)['2026-10-05']).toMatchObject({ recruiter_screens_held: 1 });
  });

  it('follows the admin\'s interview-step mapping in the stored config, the same count the Pipeline review page reaches', () => {
    const rows = mcpQueriesFixture();
    rows.events.push({
      event_id: 'card-1', candidate_id: 'c1', req_id: REQ_ENG_OPEN, event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: 'SCREEN', actor_user_id: REC_ONE,
      event_at: new Date('2026-10-07T17:00:00Z'),
      metadata_json: JSON.stringify({ interviewer_id: REC_ONE, gh_interview_id: 501, interview_name: 'Queue Screen', interviewed_at: '2026-10-06T19:00:00Z' }),
    });
    const week = (data: typeof rows) => byWeek(funnelWeekly(data, scope(), { weeks: 2, now: FIXTURE_NOW }).weeks)['2026-10-05'];
    expect(week(rows)).toMatchObject({ recruiter_screens_held: 1, hm_screens_held: null });
    // The admin counts that step as an HM screen: the held interview moves, on the server as in the app.
    const interviewSteps = { 'queue screen': { milestone: 'HM_SCREEN' as const, decidedAt: '2026-10-11T00:00:00Z' } };
    const mapped = { ...rows, config: { ...rows.config, interviewSteps } };
    expect(week(mapped)).toMatchObject({ recruiter_screens_held: null, hm_screens_held: 1 });
    const reqIds = new Set(rows.requisitions.map(r => r.req_id));
    const page = buildPipelineReviewWeeks(reqIds, rows.candidates, rows.events, rows.requisitions, FIXTURE_NOW, 2, undefined, rows.config.countScorecardOnlyInterviews ?? true, undefined, undefined, interviewSteps);
    const tool = funnelWeekly(mapped, scope(), { weeks: 2, now: FIXTURE_NOW }).weeks;
    expect(tool.map(w => [w.recruiter_screens_held, w.hm_screens_held, w.onsites_held])).toEqual(page.map(w => [w.screens, w.hmScreens, w.panels]));
    // Ignored, the step counts nowhere.
    const ignored = { ...rows, config: { ...rows.config, interviewSteps: { 'queue screen': { milestone: 'ignore' as const, decidedAt: '2026-10-11T00:00:00Z' } } } };
    expect(week(ignored)).toMatchObject({ recruiter_screens_held: null, hm_screens_held: null });
  });

  it('entered counts equal the Pipeline review page for the same roles and weeks', () => {
    const fixture = openReqParityFixture();
    const reqIds = new Set(fixture.requisitions.filter((_, index) => index % 3 === 0).map(r => r.req_id));
    const page = buildPipelineReviewWeeks(reqIds, fixture.candidates, fixture.events, fixture.requisitions, PARITY_CUTOFF, 12);
    const tool = funnelWeekly({ ...fixture, config: fixture.config }, scope({ reqIds, filters: { dateRange: { startDate: PARITY_CUTOFF, endDate: PARITY_CUTOFF } } as never }), { weeks: 12, now: PARITY_CUTOFF });
    expect(tool.weeks).toHaveLength(page.length);
    page.forEach((week, index) => {
      expect(tool.weeks[index]).toMatchObject({
        recruiter_screens: week.screensEntered,
        hm_screens: week.hmScreensEntered,
        onsites: week.panelsEntered,
        offers_extended: week.offers,
      });
    });
    expect(page.some(w => w.screensEntered > 0 || w.panelsEntered > 0)).toBe(true);
  });
});

describe('reqTable (hand-counted)', () => {
  it('open roles: stage counts, offers out, hires, source mix with agency names, risk, identity fields', () => {
    const rows = reqTable(mcpQueriesFixture(), scope(), { status: 'open', sort: 'days_open', now: FIXTURE_NOW });
    expect(rows.map(r => r.req_id)).toEqual([REQ_SALES_OPEN, REQ_ENG_OPEN]); // opened May before July
    const eng = rows.find(r => r.req_id === REQ_ENG_OPEN)!;
    expect(eng).toMatchObject({
      gh_job_id: '101',
      req_number: 'JR-101',
      title: 'Staff Engineer',
      status: 'Open',
      hiring_manager_ids: [HM_ODILE],
      recruiter_id: REC_ONE,
      department: 'Engineering',
      cost_center: 'CC-ENG',
      location: { city: 'Eugene', region: 'AMER', type: 'Hybrid' },
      opened_at: '2026-07-01',
      closed_at: null,
      candidates_active: 4,
      offers_out: 1,
      hires: 1,
      source_mix: { 'Applied (Job Board)': 1, Sourced: 1, Agency: 2, Referral: 1 },
      agencies: { 'Northwind Staffing': 2 },
      openings_remaining: 1,
    });
    expect(eng.days_open).toBe(105);
    expect(eng.candidates_by_stage).toEqual({ 'Recruiter screen': 1, 'HM screen': 1, Onsite: 1, Offer: 1 });
    expect(eng.risk).not.toContain('stalled');
    expect(eng.risk).not.toContain('zombie');
    expect(eng.last_activity_at).toBe('2026-10-13T22:00:00.000Z');

    const sales = rows.find(r => r.req_id === REQ_SALES_OPEN)!;
    expect(sales).toMatchObject({
      gh_job_id: '102',
      hiring_manager_ids: [HM_BASTIAN, HM_ODILE],
      department: 'Sales',
      candidates_active: 3,
      offers_out: 0,
      hires: 0,
      source_mix: { 'Applied (Career Site)': 1, Sourced: 1, Agency: 1, Unknown: 1 },
      agencies: { 'Acme Search': 1 },
    });
    expect(sales.candidates_by_stage).toEqual({ 'Recruiter screen': 1, 'HM screen': 1, Offer: 1 });
    expect(sales.last_activity_at).toBe('2026-10-13T20:00:00.000Z');
  });

  it('sort by last activity puts the role touched most recently first', () => {
    const rows = reqTable(mcpQueriesFixture(), scope(), { status: 'open', sort: 'last_activity', now: FIXTURE_NOW });
    expect(rows.map(r => r.req_id)).toEqual([REQ_ENG_OPEN, REQ_SALES_OPEN]);
  });

  it('closed roles come back with status closed, their hires and stage counts from current stages, and no condition', () => {
    const rows = reqTable(mcpQueriesFixture(), scope(), { status: 'closed', now: FIXTURE_NOW });
    expect(rows.map(r => r.req_id)).toEqual([REQ_ENG_CLOSED]);
    expect(rows[0]).toMatchObject({ status: 'Closed', condition: null, hires: 1, candidates_active: 1, closed_at: '2026-10-01', candidates_by_stage: { Onsite: 1 }, source_mix: { Internal: 1, Sourced: 1 }, agencies: {} });
    expect(rows[0].days_open).toBe(264);
    const all = reqTable(mcpQueriesFixture(), scope(), { status: 'all', now: FIXTURE_NOW });
    expect(all).toHaveLength(3);
    expect(all[0].req_id).toBe(REQ_ENG_CLOSED); // longest open
  });

  it('filters follow the scope: a department cut, a req_ids cut, and an empty scope', () => {
    const eng = reqTable(mcpQueriesFixture(), scope({ filters: { functions: ['Engineering'] } as never }), { status: 'all', now: FIXTURE_NOW });
    expect(eng.map(r => r.req_id).sort()).toEqual([REQ_ENG_CLOSED, REQ_ENG_OPEN].sort());
    const one = reqTable(mcpQueriesFixture(), scope({ reqIds: new Set([REQ_SALES_OPEN]) }), { status: 'all', now: FIXTURE_NOW });
    expect(one.map(r => r.req_id)).toEqual([REQ_SALES_OPEN]);
    const none = reqTable(mcpQueriesFixture(), scope({ filters: { functions: ['Marketing'] } as never }), { status: 'all', now: FIXTURE_NOW });
    expect(none).toEqual([]);
  });

  it('a stale role is marked stalled or zombie by the health service, never by this module', () => {
    const rows = mcpQueriesFixture();
    const stale = reqTable(rows, scope(), { status: 'open', now: new Date(FIXTURE_NOW.getTime() + 20 * DAY) });
    expect(stale.find(r => r.req_id === REQ_ENG_OPEN)!.risk).toContain('stalled');
    const dead = reqTable(rows, scope(), { status: 'open', now: new Date(FIXTURE_NOW.getTime() + 45 * DAY) });
    expect(dead.find(r => r.req_id === REQ_ENG_OPEN)!.risk).toContain('zombie');
  });

  it('never copies a candidate identifier into a row', () => {
    const rows = reqTable(mcpQueriesFixture(), scope(), { status: 'all', now: FIXTURE_NOW });
    const json = JSON.stringify(rows);
    expect(json).not.toMatch(/"c\d+"/);
    expect(json).not.toMatch(/candidate_id/);
  });
});

describe('filteredPack', () => {
  it('builds the Ask pack over the scope and passes the PII gate', () => {
    const { pack, violations } = filteredPack(mcpQueriesFixture(), scope({ hiringManagerIds: [HM_ODILE], filters: { hiringManagerIds: [HM_ODILE] } as never }), { orgId: 'org', orgName: 'Acme', now: FIXTURE_NOW });
    expect(violations).toEqual([]);
    expect(pack.meta.org_name).toBe('Acme');
    expect(pack.meta.generated_at).toBe(FIXTURE_NOW.toISOString());
    // Odile's roles carry two offers extended in the window and one hire; Bastian-only roles add one more offer.
    expect(pack.meta.sample_sizes.total_reqs).toBe(2);
    expect(pack.meta.sample_sizes.total_hires).toBe(1);
    const all = filteredPack(mcpQueriesFixture(), scope(), { orgId: 'org', orgName: 'Acme', now: FIXTURE_NOW });
    expect(all.pack.meta.sample_sizes.total_reqs).toBe(3);
    expect(all.pack.meta.sample_sizes.total_hires).toBe(2);
  });
});
