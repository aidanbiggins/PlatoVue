import '../../weekStart';
import { calculateSourceEffectiveness } from '../../productivity-dashboard/services/metricsEngine';
import { normalizeEventStages } from '../../productivity-dashboard/services/stageNormalization';
import { conversion, dispositions, offersTable, sourcePerformance, NO_REASON } from '../mcpQueriesPhase2';
import type { ScopeLike } from '../mcpQueries';
import { FIXTURE_NOW, HM_BASTIAN, HM_ODILE, REC_ONE, REC_TWO, REQ_ENG_CLOSED, REQ_ENG_OPEN, REQ_SALES_OPEN } from './mcpQueriesFixture';
import { mcpPhase2Fixture } from './mcpQueriesPhase2Fixture';

const DAY = 86400000;

function scope(over: Partial<Omit<ScopeLike, 'filters'>> & { filters?: Partial<ScopeLike['filters']> } = {}): ScopeLike {
  const { filters, ...rest } = over;
  return {
    filters: { dateRange: { startDate: new Date(FIXTURE_NOW.getTime() - 90 * DAY), endDate: FIXTURE_NOW }, useWeighted: false, normalizeByLoad: false, ...(filters || {}) },
    reqIds: null,
    hiringManagerIds: [],
    recruiterIds: [],
    showPeopleNames: false,
    timezone: 'UTC',
    ...rest,
  };
}

const FORBIDDEN = /^(candidate_id|candidate_ids|ats_candidate_id|email|emails|name|candidate_name|first_name|last_name)$/;
function forbiddenKeys(value: unknown, path = ''): string[] {
  if (Array.isArray(value)) return value.flatMap((v, i) => forbiddenKeys(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => (FORBIDDEN.test(k) ? [`${path}.${k}`] : forbiddenKeys(v, `${path}.${k}`)));
  }
  return [];
}

describe('offersTable (hand-counted)', () => {
  it('lists every offer extended in the range with its outcome, decision, start and reason, newest first', () => {
    const rows = offersTable(mcpPhase2Fixture(), scope(), { now: FIXTURE_NOW });
    expect(rows.map(r => [r.req_id, r.offer_date, r.status])).toEqual([
      [REQ_ENG_OPEN, '2026-10-09', 'pending'],      // c5
      [REQ_ENG_OPEN, '2026-10-07', 'accepted'],     // c4
      [REQ_SALES_OPEN, '2026-10-06', 'declined'],   // c8
      [REQ_SALES_OPEN, '2026-09-28', 'closed'],     // c14
      [REQ_SALES_OPEN, '2026-09-25', 'declined'],   // c16, withdrew after the offer
      [REQ_ENG_CLOSED, '2026-09-10', 'accepted'],   // c10
    ]);
    const accepted = rows[1];
    expect(accepted).toMatchObject({ gh_job_id: '101', req_number: 'JR-101', title: 'Staff Engineer', hiring_manager_ids: [HM_ODILE], recruiter_id: REC_ONE, department: 'Engineering', decision_date: '2026-10-13', start_date: '2026-10-14', decline_reason: null, days_to_decision: 6 });
    const declined = rows[2];
    expect(declined).toMatchObject({ hiring_manager_ids: [HM_BASTIAN, HM_ODILE], recruiter_id: REC_TWO, department: 'Sales', decision_date: '2026-10-08', decline_reason: 'Accepted another offer', days_to_decision: 2, start_date: null });
    expect(rows[3]).toMatchObject({ status: 'closed', decision_date: '2026-10-01', days_to_decision: 3, decline_reason: null });
    expect(rows[4]).toMatchObject({ status: 'declined', decision_date: '2026-09-30', days_to_decision: 5, decline_reason: null });
    expect(rows[5]).toMatchObject({ decision_date: '2026-09-15', days_to_decision: 5, hiring_manager_ids: [HM_BASTIAN] });
    expect(rows[0]).toMatchObject({ decision_date: null, days_to_decision: null });
  });

  it('filters by status and by the scope (one hiring manager)', () => {
    const declined = offersTable(mcpPhase2Fixture(), scope(), { status: 'declined', now: FIXTURE_NOW });
    expect(declined.map(r => r.offer_date)).toEqual(['2026-10-06', '2026-09-25']);
    expect(offersTable(mcpPhase2Fixture(), scope(), { status: 'closed', now: FIXTURE_NOW })).toHaveLength(1);
    const bastian = offersTable(mcpPhase2Fixture(), scope({ hiringManagerIds: [HM_BASTIAN], filters: { hiringManagerIds: [HM_BASTIAN] } }), { now: FIXTURE_NOW });
    expect(bastian.map(r => r.req_id).sort()).toEqual([REQ_SALES_OPEN, REQ_SALES_OPEN, REQ_SALES_OPEN, REQ_ENG_CLOSED]);
  });
});

describe('dispositions (hand-counted)', () => {
  it('counts who said no, where, from which source and why', () => {
    const result = dispositions(mcpPhase2Fixture(), scope(), { now: FIXTURE_NOW });
    expect(result.total).toBe(6);
    expect(result.no_reason_share).toBeCloseTo(4 / 6, 10);
    expect(result.by_disposition).toEqual([
      { disposition: 'Rejected', count: 3 },
      { disposition: 'Withdrew', count: 1 },
      { disposition: 'Declined', count: 2 },
    ]);
    expect(result.by_stage).toEqual([
      { disposition: 'Rejected', stage: 'Offer', count: 1 },            // c14, offer still out
      { disposition: 'Rejected', stage: 'Onsite', count: 1 },           // c12, from the rejection event
      { disposition: 'Rejected', stage: 'Recruiter screen', count: 1 }, // c9, from current_stage
      { disposition: 'Withdrew', stage: 'Recruiter screen', count: 1 }, // c13
      { disposition: 'Declined', stage: 'Offer', count: 2 },            // c8, c16
    ]);
    expect(result.by_source).toEqual([
      { disposition: 'Rejected', source_category: 'Referral', count: 1 },
      { disposition: 'Rejected', source_category: 'Sourced', count: 1 },
      { disposition: 'Rejected', source_category: 'Unknown', count: 1 },
      { disposition: 'Withdrew', source_category: 'Applied (Job Board)', count: 1 },
      { disposition: 'Declined', source_category: 'Agency', count: 1 },
      { disposition: 'Declined', source_category: 'Sourced', count: 1 },
    ]);
    expect(result.by_reason).toEqual([
      { disposition: 'Rejected', reason: NO_REASON, count: 2 },
      { disposition: 'Rejected', reason: 'Lacking skill(s)/qualification(s)', count: 1 },
      { disposition: 'Withdrew', reason: NO_REASON, count: 1 },
      { disposition: 'Declined', reason: 'Accepted another offer', count: 1 },
      { disposition: 'Declined', reason: NO_REASON, count: 1 },
    ]);
  });

  it('is empty, with a null share, when the window holds no closures', () => {
    const result = dispositions(mcpPhase2Fixture(), scope({ filters: { dateRange: { startDate: new Date('2026-01-01T00:00:00Z'), endDate: new Date('2026-01-31T00:00:00Z') } } }), { now: FIXTURE_NOW });
    expect(result.total).toBe(0);
    expect(result.no_reason_share).toBeNull();
    expect(result.by_disposition).toEqual([]);
  });
});

describe('sourcePerformance (hand-counted)', () => {
  it('by category: candidates, reached stages, offers and hires per source', () => {
    const result = sourcePerformance(mcpPhase2Fixture(), scope(), { groupBy: 'category', now: FIXTURE_NOW });
    expect(result.totals).toEqual({ candidates: 16, hires: 2 });
    const by = Object.fromEntries(result.groups.map(g => [g.key, g]));
    expect(by['Sourced']).toMatchObject({ candidates: 5, screens: 5, hm_screens: 5, onsites: 3, offers: 1, hires: 0 });
    expect(by['Agency']).toMatchObject({ candidates: 4, screens: 4, hm_screens: 4, onsites: 4, offers: 2, hires: 0 });
    expect(by['Referral']).toMatchObject({ candidates: 2, screens: 2, hm_screens: 2, onsites: 2, offers: 2, hires: 1 });
    expect(by['Applied (Job Board)']).toMatchObject({ candidates: 2, screens: 1, hm_screens: 0, onsites: 0, offers: 0, hires: 0 });
    expect(by['Applied (Career Site)']).toMatchObject({ candidates: 1, screens: 1 });
    expect(by['Internal']).toMatchObject({ candidates: 1, offers: 1, hires: 1 });
    expect(by['Unknown']).toMatchObject({ candidates: 1, screens: 0 });
    // Below the page's sample threshold every rate is null, not a tiny-sample finding.
    expect(by['Sourced'].conversion).toEqual({ to_screen: null, screen_to_hm: null, hm_to_onsite: null, onsite_to_offer: null, offer_to_hire: null });
    expect(result.groups[0].key).toBe('Sourced');
  });

  it('by raw source names the agencies', () => {
    const result = sourcePerformance(mcpPhase2Fixture(), scope(), { groupBy: 'source', now: FIXTURE_NOW });
    const northwind = result.groups.find(g => g.key === 'Northwind Staffing');
    const acme = result.groups.find(g => g.key === 'Acme Search');
    expect(northwind).toMatchObject({ category: 'Agency', is_agency: true, candidates: 3, onsites: 3, offers: 1 });
    expect(acme).toMatchObject({ category: 'Agency', is_agency: true, candidates: 1, offers: 1 });
  });

  it('by requisition applies the same rules per role', () => {
    const result = sourcePerformance(mcpPhase2Fixture(), scope(), { groupBy: 'req', now: FIXTURE_NOW });
    const by = Object.fromEntries(result.groups.map(g => [g.req_id as string, g]));
    expect(by[REQ_ENG_OPEN]).toMatchObject({ label: 'Staff Engineer', req_number: 'JR-101', gh_job_id: '101', candidates: 7, onsites: 5, offers: 2, hires: 1 });
    expect(by[REQ_SALES_OPEN]).toMatchObject({ candidates: 7, offers: 3, hires: 0 });
    expect(by[REQ_ENG_CLOSED]).toMatchObject({ candidates: 2, offers: 1, hires: 1 });
    expect(result.totals).toEqual({ candidates: 16, hires: 2 });
  });

  it('category totals equal calculateSourceEffectiveness on the same inputs (parity)', () => {
    const rows = mcpPhase2Fixture();
    const s = scope();
    const result = sourcePerformance(rows, s, { groupBy: 'category', now: FIXTURE_NOW });
    const direct = calculateSourceEffectiveness(rows.candidates, rows.requisitions, normalizeEventStages(rows.events, rows.config.stageMapping), { ...s.filters, useWeighted: false, normalizeByLoad: false }, 'category');
    for (const source of direct.bySource) {
      const group = result.groups.find(g => g.key === source.source);
      expect(group).toBeDefined();
      expect(group!.candidates).toBe(source.totalCandidates);
      expect(group!.hires).toBe(source.hires);
      expect(group!.offers).toBe(source.offers);
      expect(group!.screens).toBe(source.funnel.find(f => f.stage === 'Screen')!.entered);
    }
    expect(result.totals.candidates).toBe(direct.totalCandidates);
  });
});

describe('conversion (hand-counted)', () => {
  it('passes through the four steps and onsite-to-hire, with unknown rates marked null', () => {
    const result = conversion(mcpPhase2Fixture(), scope(), { now: FIXTURE_NOW });
    expect(result.steps).toEqual([
      { from: 'Recruiter screen', to: 'HM screen', entered: 4, converted: 2, rate: 0.5, destination_recorded: true },
      { from: 'HM screen', to: 'Onsite', entered: 2, converted: 0, rate: 0, destination_recorded: true },
      { from: 'Onsite', to: 'Offer', entered: 4, converted: 0, rate: 0, destination_recorded: true },
      { from: 'Offer', to: 'Hired', entered: 0, converted: 0, rate: null, destination_recorded: true },
    ]);
    expect(result.onsite_to_hire).toEqual({ entered: 4, converted: 0, rate: 0 });
    expect(result.in_person).toBeNull();
    expect(result.definitions.in_person).toMatch(/does not record interview location/);
  });

  it('honours the requisition cut', () => {
    const result = conversion(mcpPhase2Fixture(), scope({ reqIds: new Set([REQ_ENG_OPEN]) }), { now: FIXTURE_NOW });
    expect(result.steps[0]).toMatchObject({ entered: 2, converted: 1 });
    expect(result.onsite_to_hire.entered).toBe(3); // c3, c12, c15
  });
});

describe('privacy', () => {
  it('no output carries a candidate identifier, email or name key', () => {
    const rows = mcpPhase2Fixture();
    const s = scope();
    const outputs = [
      offersTable(rows, s, { now: FIXTURE_NOW }),
      dispositions(rows, s, { now: FIXTURE_NOW }),
      sourcePerformance(rows, s, { groupBy: 'category', now: FIXTURE_NOW }),
      sourcePerformance(rows, s, { groupBy: 'source', now: FIXTURE_NOW }),
      sourcePerformance(rows, s, { groupBy: 'req', now: FIXTURE_NOW }),
      conversion(rows, s, { now: FIXTURE_NOW }),
    ];
    expect(forbiddenKeys(outputs)).toEqual([]);
    const json = JSON.stringify(outputs);
    for (const id of ['c1', 'c12', 'c16']) expect(json).not.toMatch(new RegExp(`"${id}"`));
  });
});
