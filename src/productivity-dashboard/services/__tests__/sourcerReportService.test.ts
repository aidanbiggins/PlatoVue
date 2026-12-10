/**
 * sourcerReport — adds per sourcer per week per req, the funnel of what
 * they added beside inbound on the same reqs, time to first screen, open
 * reqs nobody sourced for, and the sourced applications that name no
 * sourcer as their own group. Everything traceable to the fixture.
 */
import { computeSourcerReport, slimSourcerInput, NO_SOURCER_CREDITED } from '../sourcerReportService';
import { DEFAULT_CONFIG } from '../../types/config';
import { classifyInterviewSittings, isHeldStatus } from '../interviewCalendarService';
import {
  Candidate,
  CandidateDisposition,
  CandidateSource,
  Event,
  EventType,
  HeadcountType,
  LocationRegion,
  LocationType,
  Requisition,
  RequisitionStatus,
  User,
  UserRole,
} from '../../types';

// A Wednesday.
const NOW = new Date('2026-09-09T15:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000);

function req(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-1', req_title: 'Engineer', function: 'Engineering', job_family: 'Software', level: 'IC3',
    location_type: LocationType.Remote, location_region: LocationRegion.AMER, location_city: null,
    comp_band_min: null, comp_band_max: null, opened_at: daysAgo(200), closed_at: null,
    status: RequisitionStatus.Open, hiring_manager_id: 'HM-1', recruiter_id: 'REC-1', business_unit: null,
    headcount_type: HeadcountType.New, priority: null, target_start_date: null,
    candidate_slate_required: false, search_firm_used: false, ...overrides,
  } as Requisition;
}
function cand(id: string, overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: id, name: null, req_id: 'REQ-1', source: CandidateSource.Sourced, applied_at: daysAgo(30),
    first_contacted_at: null, current_stage: 'APPLIED', current_stage_entered_at: daysAgo(30),
    disposition: CandidateDisposition.Active, hired_at: null, offer_extended_at: null, offer_accepted_at: null, ...overrides,
  } as Candidate;
}
let seq = 0;
function stage(candId: string, to: string, at: Date, type: EventType = EventType.STAGE_CHANGE, meta?: Record<string, unknown>): Event {
  seq += 1;
  return { event_id: `e-${seq}`, candidate_id: candId, req_id: 'REQ-1', event_type: type, from_stage: null, to_stage: to, actor_user_id: 'REC-1', event_at: at, metadata_json: meta ? JSON.stringify(meta) : null };
}
const USERS: User[] = [
  { user_id: 'REC-1', name: 'Rae Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
  { user_id: 'SRC-1', name: 'Silas Sourcer', role: UserRole.Sourcer, team: null, manager_user_id: null, email: null },
  { user_id: 'SRC-2', name: 'Nic Sourcer', role: UserRole.Sourcer, team: null, manager_user_id: null, email: null },
];
const run = (candidates: Candidate[], events: Event[] = [], reqs: Requisition[] = [req()]) =>
  computeSourcerReport({ requisitions: reqs, candidates, events, users: USERS, stageMapping: DEFAULT_CONFIG.stageMapping, now: NOW });

describe('computeSourcerReport', () => {
  it('counts adds per sourcer, prospects, reqs, and the week-by-req grid', () => {
    const candidates = [
      cand('A', { sourced_by_id: 'SRC-1', applied_at: daysAgo(3), is_prospect: true }),
      cand('B', { sourced_by_id: 'SRC-1', applied_at: daysAgo(3), is_prospect: false }),
      cand('C', { sourced_by_id: 'SRC-1', applied_at: daysAgo(40), req_id: 'REQ-2', is_prospect: true }),
      cand('D', { sourced_by_id: 'SRC-2', applied_at: daysAgo(10) }),
      cand('old', { sourced_by_id: 'SRC-1', applied_at: daysAgo(200) }),
      cand('inbound', { sourced_by_id: null, applied_at: daysAgo(5), source: CandidateSource.Inbound }),
    ];
    const r = run(candidates, [], [req(), req({ req_id: 'REQ-2', req_title: 'Analyst', function: 'Finance' })]);
    expect(r.period.days).toBe(90);
    expect(r.org.added).toBe(4);
    expect(r.org.prospects).toBe(2);
    expect(r.org.sourcers).toBe(2);
    const silas = r.sourcers.find(s => s.sourcerId === 'SRC-1')!;
    expect(silas).toMatchObject({ name: 'Silas Sourcer', added: 3, prospects: 2, prospectUnknown: 0, reqs: 2, functions: 2 });
    expect(silas.share).toBeCloseTo(3 / 4, 5);
    expect(silas.byWeek.reduce((a, b) => a + b, 0)).toBe(3);
    expect(silas.byReq.map(x => [x.reqTitle, x.added])).toEqual([['Engineer', 2], ['Analyst', 1]]);
    // The grid rows sum to the week totals.
    for (let i = 0; i < r.weeks.length; i++) expect(silas.byReq.reduce((n, x) => n + x.weeks[i], 0)).toBe(silas.byWeek[i]);
    const nic = r.sourcers.find(s => s.sourcerId === 'SRC-2')!;
    expect(nic.prospectUnknown).toBe(1);
    expect(r.ledger.map(x => x.candidateId)).not.toContain('old');
    expect(r.ledger.map(x => x.candidateId)).not.toContain('inbound');
  });

  it('funnels what was added by furthest stage, beside inbound on the same reqs, and hires count at every stage', () => {
    const candidates = [
      cand('A', { sourced_by_id: 'SRC-1', applied_at: daysAgo(30) }),
      cand('B', { sourced_by_id: 'SRC-1', applied_at: daysAgo(30) }),
      cand('H', { sourced_by_id: 'SRC-1', applied_at: daysAgo(30), disposition: CandidateDisposition.Hired, hired_at: daysAgo(2), is_hire: true } as Partial<Candidate>),
      cand('I1', { sourced_by_id: null, applied_at: daysAgo(20), source: CandidateSource.Inbound }),
      cand('I2', { sourced_by_id: null, applied_at: daysAgo(20), source: CandidateSource.Referral }),
      cand('I-old', { sourced_by_id: null, applied_at: daysAgo(200), source: CandidateSource.Inbound }),
    ];
    const events = [
      stage('A', 'SCREEN', daysAgo(25)), stage('A', 'HM_SCREEN', daysAgo(20)),
      stage('B', 'SCREEN', daysAgo(25)),
      stage('I1', 'SCREEN', daysAgo(15)), stage('I1', 'ONSITE', daysAgo(10)),
    ];
    const r = run(candidates, events);
    const silas = r.sourcers[0];
    expect(silas.funnel).toEqual({ added: 3, screened: 3, submitted: 2, onsite: 1, offered: 1, hired: 1 });
    // I2 came in as a referral: its own group, not inbound.
    expect(silas.inbound).toEqual({ added: 1, screened: 1, submitted: 1, onsite: 1, offered: 0, hired: 0 });
    expect(silas.referrals).toEqual({ added: 1, screened: 0, submitted: 0, onsite: 0, offered: 0, hired: 0 });
    expect(r.org.sourcedFunnel).toEqual(silas.funnel);
    expect(r.org.inboundFunnel).toEqual(silas.inbound);
    expect(r.org.referrals?.sameReqsFunnel).toEqual(silas.referrals);
    expect(r.org.sourcedHiresInRange).toBe(1);
    expect(r.ledger.find(x => x.candidateId === 'H')!.furthestStage).toBe('HIRED');
    expect(r.ledger.find(x => x.candidateId === 'A')!.furthestStage).toBe('HM_SCREEN');
  });

  it('measures days to the first screen, flags adds still waiting, and counts screens the sourcer sat', () => {
    const candidates = [
      cand('A', { sourced_by_id: 'SRC-1', applied_at: daysAgo(30) }),
      cand('W', { sourced_by_id: 'SRC-1', applied_at: daysAgo(10) }),
      cand('R', { sourced_by_id: 'SRC-1', applied_at: daysAgo(10), disposition: CandidateDisposition.Rejected, rejected_at: daysAgo(1) }),
    ];
    const events = [
      stage('A', 'SCREEN', daysAgo(26)),
      stage('A', 'SCREEN', daysAgo(26), EventType.SCREEN_COMPLETED, { interviewer_ids: ['SRC-1'] }),
      stage('W', 'HM_SCREEN', daysAgo(2), EventType.INTERVIEW_COMPLETED, { interviewer_ids: ['REC-1', 'SRC-1'] }),
    ];
    const r = run(candidates, events);
    const silas = r.sourcers[0];
    expect(silas.medianDaysToScreen).toBe(4);
    expect(silas.unscreened).toBe(0); // W reached HM screen; R is not active
    expect(silas.screensSat).toBe(2);
    const a = r.ledger.find(x => x.candidateId === 'A')!;
    expect(a.daysToScreen).toBe(4);
    expect(r.ledger.find(x => x.candidateId === 'R')!.outcome).toBe('rejected');
  });

  it('lists open reqs with nothing sourced in the range, uncovered first, with the last time anyone sourced for them', () => {
    const reqs = [req(), req({ req_id: 'REQ-2', req_title: 'Analyst' }), req({ req_id: 'REQ-3', req_title: 'Closed', status: RequisitionStatus.Closed, closed_at: daysAgo(1) })];
    const candidates = [
      cand('A', { sourced_by_id: 'SRC-1', applied_at: daysAgo(3) }),
      cand('B', { sourced_by_id: 'SRC-2', applied_at: daysAgo(150), req_id: 'REQ-2' }),
      cand('I', { sourced_by_id: null, applied_at: daysAgo(3), req_id: 'REQ-2', source: CandidateSource.Inbound }),
    ];
    const r = run(candidates, [], reqs);
    expect(r.org.openReqs).toBe(2);
    expect(r.org.uncoveredOpenReqs).toBe(1);
    expect(r.coverage[0]).toMatchObject({ reqId: 'REQ-2', sourcedInRange: 0, inboundInRange: 1, lastSourcedBy: 'Nic Sourcer' });
    expect(r.coverage[0].lastSourcedAt?.getTime()).toBe(daysAgo(150).getTime());
    expect(r.coverage[1]).toMatchObject({ reqId: 'REQ-1', sourcedInRange: 1 });
  });

  it('scopes reqs by the dimension filters and measures over the master date range', () => {
    const reqs = [req(), req({ req_id: 'REQ-2', function: 'Finance' })];
    const candidates = [
      cand('A', { sourced_by_id: 'SRC-1', applied_at: daysAgo(3) }),
      cand('B', { sourced_by_id: 'SRC-1', applied_at: daysAgo(3), req_id: 'REQ-2' }),
      cand('C', { sourced_by_id: 'SRC-1', applied_at: daysAgo(20) }),
    ];
    const r = computeSourcerReport({
      requisitions: reqs, candidates, events: [], users: USERS, stageMapping: DEFAULT_CONFIG.stageMapping, now: NOW,
      filters: { dateRange: { startDate: daysAgo(10), endDate: NOW }, functions: ['Engineering'], useWeighted: false, normalizeByLoad: false } as any,
    });
    expect(r.org.added).toBe(1);
    expect(r.ledger[0].candidateId).toBe('A');
    expect(r.weeks.length).toBeGreaterThanOrEqual(2);
  });
});

describe('referrals are their own group, whoever is credited (owner\'s rule, 2026-10-10)', () => {
  // Greenhouse credits a referral to the referring employee, or to the recruiter who loaded it.
  const candidates = [
    cand('own', { sourced_by_id: 'EMP-9', source: CandidateSource.Referral, applied_at: daysAgo(3) }),
    cand('loaded', { sourced_by_id: 'REC-1', source: CandidateSource.Referral, applied_at: daysAgo(3) }),
    // The enriched shape production data carries: a raw channel name with its normalized category.
    cand('own-enriched', { sourced_by_id: 'EMP-9', source: 'Employee Referral' as CandidateSource, normalized_source_category: 'Referral', applied_at: daysAgo(5) }),
    cand('no-credit', { sourced_by_id: null, source: CandidateSource.Referral, applied_at: daysAgo(6) }),
    cand('sourced', { sourced_by_id: 'SRC-1', applied_at: daysAgo(3) }),
    cand('inbound', { sourced_by_id: null, applied_at: daysAgo(4), source: CandidateSource.Inbound }),
    cand('own-hired', { sourced_by_id: 'EMP-9', source: CandidateSource.Referral, applied_at: daysAgo(60), hired_at: daysAgo(2), disposition: CandidateDisposition.Hired }),
  ];

  it('counts every referral in the referrals row: neither sourced nor inbound, loaded by a recruiter or not', () => {
    const r = run(candidates);
    expect(r.org.added).toBe(1);
    expect(r.ledger.map(x => x.candidateId)).toEqual(['sourced']);
    expect(r.sourcers.map(s => s.sourcerId)).toEqual(['SRC-1']);
    expect(r.org.referrals?.count).toBe(5);
    expect(r.org.referrals?.rows.map(x => x.candidateId).sort()).toEqual(['loaded', 'no-credit', 'own', 'own-enriched', 'own-hired']);
    expect(r.org.referrals?.sameReqsFunnel).toMatchObject({ added: 5, hired: 1 });
    expect(r.org.inboundFunnel.added).toBe(1);
    // The four groups add up to every application added in the range.
    expect(r.org.added + (r.org.uncreditedSourced?.count ?? 0) + (r.org.referrals?.count ?? 0) + r.org.inboundFunnel.added).toBe(7);
  });

  it('keeps a referral hire out of the sourced hires and out of inbound', () => {
    const r = run(candidates);
    expect(r.hires.map(h => h.candidateId)).toEqual([]);
    expect(r.org.inboundFunnel.hired).toBe(0);
  });

  it('an open req whose only credit is a referral is uncovered, with no last sourcer', () => {
    const only = [cand('own-only', { sourced_by_id: 'EMP-9', source: CandidateSource.Referral, applied_at: daysAgo(3) })];
    const r = run(only);
    const row = r.coverage.find(c => c.reqId === 'REQ-1')!;
    expect(row).toMatchObject({ sourcedInRange: 0, inboundInRange: 0, lastSourcedAt: null, lastSourcedBy: null });
  });

  it('lists a sourcer\'s referrals beside their inbound, not in their adds', () => {
    const r = run(candidates);
    const src = r.sourcers.find(s => s.sourcerId === 'SRC-1')!;
    expect(src.added).toBe(1);
    expect(src.referrals?.added).toBe(5);
    expect(src.inbound.added).toBe(1);
  });
});

describe('Sourced, no sourcer credit', () => {
  // REQ-1 has credited adds (the reqs sourcers touched); REQ-2 has none.
  const reqs = [req(), req({ req_id: 'REQ-2', req_title: 'Analyst', recruiter_id: 'REC-2' })];
  const credited = [
    cand('A', { sourced_by_id: 'SRC-1', applied_at: daysAgo(30) }),
    cand('B', { sourced_by_id: 'SRC-1', applied_at: daysAgo(30) }),
    cand('H', { sourced_by_id: 'SRC-1', applied_at: daysAgo(30), disposition: CandidateDisposition.Hired, hired_at: daysAgo(2), is_hire: true } as Partial<Candidate>),
  ];
  const inbound = [
    cand('I1', { sourced_by_id: null, applied_at: daysAgo(20), source: CandidateSource.Inbound }),
    cand('I2', { sourced_by_id: null, applied_at: daysAgo(20), source: CandidateSource.Referral }),
    // The raw channel says Sourced, but enrichment normalized it elsewhere: the normalized category decides.
    cand('I3', { sourced_by_id: null, applied_at: daysAgo(20), source: CandidateSource.Sourced, normalized_source_category: 'Referral' } as Partial<Candidate>),
  ];
  const uncredited = [
    cand('U1', { sourced_by_id: null, applied_at: daysAgo(20) }),
    cand('U2', { sourced_by_id: null, applied_at: daysAgo(10), req_id: 'REQ-2' }),
    // The raw channel is something else, but it normalizes to Sourced.
    cand('U3', { sourced_by_id: null, applied_at: daysAgo(5), source: 'LinkedIn Recruiter' as CandidateSource, normalized_source_category: 'Sourced' } as Partial<Candidate>),
    // Added before the range: not counted.
    cand('U-old', { sourced_by_id: null, applied_at: daysAgo(200) }),
  ];
  const events = [
    stage('A', 'SCREEN', daysAgo(25)),
    stage('U1', 'SCREEN', daysAgo(15)), stage('U1', 'ONSITE', daysAgo(10)),
    stage('I1', 'SCREEN', daysAgo(15)),
  ];
  const withUncredited = () => run([...credited, ...inbound, ...uncredited], events, reqs);

  it('counts only channel-Sourced applications with no sourcer credit, added in the range, credited to no one', () => {
    const r = withUncredited();
    const u = r.org.uncreditedSourced!;
    expect(u.count).toBe(3);
    expect(u.rows.map(x => x.candidateId).sort()).toEqual(['U1', 'U2', 'U3']);
    expect(u.screened).toBe(1);
    for (const row of u.rows) expect(row).toMatchObject({ sourcerId: null, sourcerName: NO_SOURCER_CREDITED });
    expect(u.byReqOwner).toEqual([
      { recruiterId: 'REC-1', recruiterName: 'Rae Recruiter', count: 2 },
      { recruiterId: 'REC-2', recruiterName: 'REC-2', count: 1 },
    ]);
    // Nobody is credited: no sourcer row, no ledger row.
    expect(r.sourcers.map(s => s.sourcerId)).toEqual(['SRC-1']);
    expect(r.ledger.map(x => x.candidateId).sort()).toEqual(['A', 'B', 'H']);
    expect(r.coverage.find(c => c.reqId === 'REQ-2')).toMatchObject({ sourcedInRange: 0, inboundInRange: 0, uncreditedInRange: 1 });
  });

  it('keeps them out of inbound, and the four groups add up to every application added on the same reqs', () => {
    const r = withUncredited();
    const u = r.org.uncreditedSourced!;
    // I2 and I3 came in as referrals: their own group, not inbound.
    expect(r.org.inboundFunnel.added).toBe(1);
    expect(r.org.referrals?.sameReqsFunnel.added).toBe(2);
    expect(u.sameReqsFunnel).toEqual({ added: 2, screened: 1, submitted: 1, onsite: 1, offered: 0, hired: 0 });
    const addedOnTouchedReqs = [...credited, ...inbound, ...uncredited]
      .filter(c => c.req_id === 'REQ-1' && c.applied_at! >= r.period.start && c.applied_at! <= r.period.end).length;
    expect(r.org.sourcedFunnel.added + u.sameReqsFunnel.added + r.org.referrals!.sameReqsFunnel.added + r.org.inboundFunnel.added).toBe(addedOnTouchedReqs);
    const silas = r.sourcers[0];
    expect(silas.uncredited).toEqual(u.sameReqsFunnel);
    expect(silas.inbound).toEqual(r.org.inboundFunnel);
  });

  it('leaves every credited-sourced number, and inbound without them, exactly as before', () => {
    const r = withUncredited();
    const before = run([...credited, ...inbound], events, reqs);
    expect(r.ledger).toEqual(before.ledger);
    expect(r.org.inboundFunnel).toEqual(before.org.inboundFunnel);
    const { uncreditedSourced: _u, ...org } = r.org;
    const { uncreditedSourced: _b, ...orgBefore } = before.org;
    expect(org).toEqual(orgBefore);
    const strip = (s: typeof r.sourcers[number]) => { const { uncredited: _x, ...rest } = s; return rest; };
    expect(r.sourcers.map(strip)).toEqual(before.sourcers.map(strip));
    expect(before.org.uncreditedSourced).toMatchObject({ count: 0, rows: [] });
  });

  it('follows the master filters: a req the filters leave out takes its applications with it', () => {
    const r = computeSourcerReport({
      requisitions: [req(), req({ req_id: 'REQ-2', function: 'Finance', recruiter_id: 'REC-2' })],
      candidates: [...credited, ...inbound, ...uncredited], events, users: USERS, stageMapping: DEFAULT_CONFIG.stageMapping, now: NOW,
      filters: { dateRange: { startDate: daysAgo(90), endDate: NOW }, functions: ['Engineering'], useWeighted: false, normalizeByLoad: false } as any,
    });
    expect(r.org.uncreditedSourced!.rows.map(x => x.candidateId).sort()).toEqual(['U1', 'U3']);
  });
});

describe('sourced = credited on a sourcing channel (owner\'s rule, 2026-10-10)', () => {
  // Greenhouse credits whoever loads or moves an application too, so a credit
  // alone is not sourcing. normalized_source_category is set as enrichment
  // would set it (sourceCategory.ts: the ATS source type wins over the name;
  // a credited row with no named source falls back to Sourced).
  const reqs = [req(), req({ req_id: 'REQ-2', req_title: 'Analyst', recruiter_id: 'REC-2' })];
  const gh = (id: string, fields: Partial<Candidate>) => cand(id, { source: 'Other' as CandidateSource, ...fields } as Partial<Candidate>);
  const candidates = [
    // Sourced: credited, and the channel shows sourcing.
    gh('P', { sourced_by_id: 'SRC-1', applied_at: daysAgo(10), source: 'LinkedIn' as CandidateSource, raw_source: 'LinkedIn', source_type: 'Prospecting', normalized_source_category: 'Sourced' }),
    gh('JP', { sourced_by_id: 'SRC-1', applied_at: daysAgo(9), source: 'Indeed' as CandidateSource, raw_source: 'Indeed', source_type: 'Prospecting', normalized_source_category: 'Sourced' }),
    gh('PR', { sourced_by_id: 'SRC-2', applied_at: daysAgo(8), raw_source: undefined, source_type: null, is_prospect: true, normalized_source_category: 'Sourced' }),
    // Inbound though credited: a job-board applicant, an agency submission, a no-source row the fallback filed as Sourced.
    gh('J', { sourced_by_id: 'SRC-1', applied_at: daysAgo(7), source: 'Indeed' as CandidateSource, raw_source: 'Indeed', source_type: 'Third-party boards', normalized_source_category: 'Applied (Job Board)' }),
    gh('AG', { sourced_by_id: 'REC-1', applied_at: daysAgo(6), source: 'Northwind Staffing' as CandidateSource, raw_source: 'Northwind Staffing', source_type: 'Agencies', normalized_source_category: 'Agency' }),
    gh('O', { sourced_by_id: 'HM-1', applied_at: daysAgo(6), raw_source: undefined, source_type: null, normalized_source_category: 'Sourced' }),
    gh('JH', { sourced_by_id: 'SRC-1', applied_at: daysAgo(40), source: 'LinkedIn' as CandidateSource, raw_source: 'LinkedIn', source_type: 'Third-party boards', normalized_source_category: 'Applied (Job Board)', disposition: CandidateDisposition.Hired, hired_at: daysAgo(2), is_hire: true } as Partial<Candidate>),
    // On REQ-2: only a credited job-board applicant.
    gh('J2', { sourced_by_id: 'SRC-2', applied_at: daysAgo(5), req_id: 'REQ-2', source: 'Indeed' as CandidateSource, raw_source: 'Indeed', source_type: 'Third-party boards', normalized_source_category: 'Applied (Job Board)' }),
    // Inbound, nobody credited.
    gh('I', { sourced_by_id: null, applied_at: daysAgo(4), source: CandidateSource.Inbound, normalized_source_category: 'Applied (Career Site)' }),
    // Referral, credited to the referrer.
    gh('R', { sourced_by_id: 'EMP-9', applied_at: daysAgo(3), source: CandidateSource.Referral, normalized_source_category: 'Referral' }),
    // A sourcing channel, nobody credited.
    gh('U', { sourced_by_id: null, applied_at: daysAgo(2), source: 'LinkedIn (Prospecting)' as CandidateSource, raw_source: 'LinkedIn (Prospecting)', source_type: null, normalized_source_category: 'Sourced' }),
  ];
  const r = run(candidates, [], reqs);

  it('counts as sourced only the credited applications whose channel shows sourcing', () => {
    expect(r.ledger.map(x => x.candidateId).sort()).toEqual(['JP', 'P', 'PR']);
    expect(r.org.added).toBe(3);
    expect(r.org.prospects).toBe(1);
    expect(r.sourcers.map(s => [s.sourcerId, s.added])).toEqual([['SRC-1', 2], ['SRC-2', 1]]);
  });

  it('does not count a hire credited on a job-board applicant as a sourced hire', () => {
    expect(r.org.sourcedHiresInRange).toBe(0);
    expect(r.hires).toEqual([]);
    // It is an inbound hire on the same req.
    expect(r.org.inboundFunnel.hired).toBe(1);
  });

  it('puts credited job-board, agency and no-source applications in inbound, and the four groups add up to every add', () => {
    const touched = new Set(r.ledger.map(x => x.reqId));
    const addedOnTouched = candidates.filter(c => touched.has(c.req_id) && c.applied_at! >= r.period.start && c.applied_at! <= r.period.end);
    expect(r.org.inboundFunnel.added).toBe(5); // J, AG, O, JH, I on REQ-1; J2's req was never touched by a sourced add
    expect(r.org.referrals!.sameReqsFunnel.added).toBe(1);
    expect(r.org.uncreditedSourced!.count).toBe(1);
    expect(r.org.uncreditedSourced!.rows.map(x => x.candidateId)).toEqual(['U']);
    expect(r.org.sourcedFunnel.added + r.org.inboundFunnel.added + r.org.referrals!.sameReqsFunnel.added + r.org.uncreditedSourced!.sameReqsFunnel.added).toBe(addedOnTouched.length);
  });

  it('leaves a req whose only credited add is a job-board applicant uncovered', () => {
    const c2 = r.coverage.find(c => c.reqId === 'REQ-2')!;
    expect(c2).toMatchObject({ sourcedInRange: 0, inboundInRange: 1, uncreditedInRange: 0, lastSourcedAt: null, lastSourcedBy: null });
    expect(r.org.uncoveredOpenReqs).toBe(1);
    const c1 = r.coverage.find(c => c.reqId === 'REQ-1')!;
    expect(c1.sourcedInRange).toBe(3);
    expect(c1.lastSourcedBy).toBe('Nic Sourcer'); // PR, the latest sourced add, not the later job-board credits
  });
});

describe('slimSourcerInput', () => {
  it('keeps sourced candidates, period adds, their stage events, the applications interviewed in the period with their interview records, and nothing else', () => {
    const candidates = [
      cand('S', { sourced_by_id: 'SRC-1', applied_at: daysAgo(300) }),
      cand('I', { sourced_by_id: null, applied_at: daysAgo(3), source: CandidateSource.Inbound }),
      cand('U', { sourced_by_id: null, applied_at: daysAgo(4) }),
      cand('X', { sourced_by_id: null, applied_at: daysAgo(300) }),
    ];
    const events = [
      stage('S', 'SCREEN', daysAgo(290)),
      stage('X', 'SCREEN', daysAgo(290)),
      stage('X', 'SCREEN', daysAgo(2), EventType.SCREEN_COMPLETED, { interviewer_ids: ['SRC-1'] }),
      { ...stage('I', 'APPLIED', daysAgo(3)), to_stage: null },
      stage('U', 'SCREEN', daysAgo(1)),
    ];
    const slim = slimSourcerInput({ requisitions: [req()], candidates, events, users: USERS, stageMapping: DEFAULT_CONFIG.stageMapping, now: NOW });
    // X was interviewed in the period: its candidate rides along for the held
    // rule, its interview record stays, its old stage change does not.
    expect(slim.candidates.map(c => c.candidate_id)).toEqual(['S', 'I', 'U', 'X']);
    expect(slim.bookedKits).toEqual([]);
    expect(slim.events.map(e => `${e.candidate_id}:${e.event_type}`)).toEqual(['S:STAGE_CHANGE', 'X:SCREEN_COMPLETED', 'U:STAGE_CHANGE']);
    const full = computeSourcerReport({ requisitions: [req()], candidates, events, users: USERS, stageMapping: DEFAULT_CONFIG.stageMapping, now: NOW });
    expect(computeSourcerReport(slim)).toEqual(full);
  });
});

describe('two cohorts: added in range and hired in range, each with its own rows (CA4)', () => {
  const inRange = (days: number, endDaysAgo = 0) => ({
    dateRange: { startDate: daysAgo(days), endDate: daysAgo(endDaysAgo) }, useWeighted: false, normalizeByLoad: false,
  } as any);
  const report = (candidates: Candidate[], filters = inRange(28), events: Event[] = []) => computeSourcerReport({
    requisitions: [req()], candidates, events, users: USERS, stageMapping: DEFAULT_CONFIG.stageMapping, now: NOW, filters,
  });
  const hired = (id: string, o: Partial<Candidate>) =>
    cand(id, { disposition: CandidateDisposition.Hired, is_hire: true, current_stage: 'HIRED', ...o } as Partial<Candidate>);

  it('opens the hire tile on the hire: an application added before the range and hired in it (probe E)', () => {
    const r = report([hired('OLD', { sourced_by_id: 'SRC-1', applied_at: daysAgo(90), hired_at: daysAgo(1) })]);
    expect(r.org.sourcedHiresInRange).toBe(1);
    expect(r.hires.map(x => x.candidateId)).toEqual(['OLD']);
    expect(r.hires[0]).toMatchObject({ sourcerId: 'SRC-1', outcome: 'hired', furthestStage: 'HIRED' });
    expect(r.hires[0].addedAt?.getTime()).toBe(daysAgo(90).getTime());
    // Not an add in the range, so no add, funnel or screen number counts it.
    expect(r.ledger).toHaveLength(0);
    expect(r.org.added).toBe(0);
  });

  it('lists a sourcer with a hire and no add in the range, with 0 added', () => {
    const r = report([hired('OLD', { sourced_by_id: 'SRC-1', applied_at: daysAgo(90), hired_at: daysAgo(1) })]);
    expect(r.sourcers).toHaveLength(1);
    expect(r.sourcers[0]).toMatchObject({ sourcerId: 'SRC-1', added: 0, hiresInRange: 1, reqs: 0, share: null, byReq: [] });
    expect(r.sourcers[0].funnel.added).toBe(0);
    expect(r.org.sourcers).toBe(1);
  });

  it('keeps an application added in the range and hired after it out of the hire cohort, and in the add cohort', () => {
    // The range is the 28 days ending 10 days ago; the hire came 5 days ago.
    const r = report([hired('LATE', { sourced_by_id: 'SRC-1', applied_at: daysAgo(20), hired_at: daysAgo(5) })], inRange(38, 10));
    expect(r.hires).toHaveLength(0);
    expect(r.org.sourcedHiresInRange).toBe(0);
    expect(r.ledger.map(x => x.candidateId)).toEqual(['LATE']);
    expect(r.sourcers[0]).toMatchObject({ added: 1, hiresInRange: 0 });
    expect(r.sourcers[0].funnel.hired).toBe(1);
  });

  it('gives each sourcer the same hires, by id, on their own view as in the org hire rows', () => {
    const candidates = [
      hired('H1', { sourced_by_id: 'SRC-1', applied_at: daysAgo(90), hired_at: daysAgo(2) }),
      hired('H2', { sourced_by_id: 'SRC-1', applied_at: daysAgo(10), hired_at: daysAgo(1) }),
      hired('H3', { sourced_by_id: 'SRC-2', applied_at: daysAgo(200), hired_at: daysAgo(3) }),
      hired('OUT', { sourced_by_id: 'SRC-2', applied_at: daysAgo(200), hired_at: daysAgo(60) }),
      hired('INBOUND', { sourced_by_id: null, source: CandidateSource.Inbound, applied_at: daysAgo(40), hired_at: daysAgo(2) }),
      cand('ADD', { sourced_by_id: 'SRC-2', applied_at: daysAgo(4) }),
    ];
    const r = report(candidates);
    expect(r.hires.map(x => x.candidateId)).toEqual(['H2', 'H1', 'H3']);
    expect(r.org.sourcedHiresInRange).toBe(r.hires.length);
    for (const s of r.sourcers) {
      const own = r.hires.filter(x => x.sourcerId === s.sourcerId).map(x => x.candidateId);
      expect(own).toHaveLength(s.hiresInRange);
    }
    expect(r.sourcers.reduce((n, s) => n + s.hiresInRange, 0)).toBe(r.org.sourcedHiresInRange);
    expect(r.sourcers.find(s => s.sourcerId === 'SRC-1')).toMatchObject({ added: 1, hiresInRange: 2 });
    expect(r.sourcers.find(s => s.sourcerId === 'SRC-2')).toMatchObject({ added: 1, hiresInRange: 1 });
  });

  it('keeps a hire whose add date the ATS never recorded, with no add date', () => {
    const r = report([hired('NODATE', { sourced_by_id: 'SRC-1', applied_at: null, hired_at: daysAgo(1) } as Partial<Candidate>)]);
    expect(r.hires).toHaveLength(1);
    expect(r.hires[0].addedAt).toBeNull();
    expect(r.hires[0].daysToScreen).toBeNull();
  });

  it('dates a hire cohort row\'s first screen from its stage entries, like an add', () => {
    const r = report(
      [hired('OLD', { sourced_by_id: 'SRC-1', applied_at: daysAgo(90), hired_at: daysAgo(1) })],
      inRange(28),
      [stage('OLD', 'SCREEN', daysAgo(80))],
    );
    expect(r.hires[0].firstScreenAt?.getTime()).toBe(daysAgo(80).getTime());
    expect(r.hires[0].daysToScreen).toBe(10);
  });
});

describe('the report clock: a booking for later is not a screen (CA6)', () => {
  it('does not count an interview booked for next week as screened, a first screen or a day count (probe F)', () => {
    const candidates = [cand('A', { sourced_by_id: 'SRC-1', applied_at: daysAgo(2), current_stage: 'APPLIED' })];
    const events = [stage('A', 'SCREEN', new Date(NOW.getTime() + 7 * 86400000), EventType.INTERVIEW_SCHEDULED)];
    const r = run(candidates, events);
    expect(r.org.sourcedFunnel.screened).toBe(0);
    expect(r.ledger[0].furthestStage).toBe('APPLIED');
    expect(r.ledger[0].firstScreenAt).toBeNull();
    expect(r.ledger[0].daysToScreen).toBeNull();
    expect(r.org.medianDaysToScreen).toBeNull();
    // Still waiting for a screen: the booking is not one yet.
    expect(r.sourcers[0].unscreened).toBe(1);
  });

  it('dates the screen from a real stage entry when a booking for later sits beside it', () => {
    const candidates = [cand('A', { sourced_by_id: 'SRC-1', applied_at: daysAgo(5), current_stage: 'SCREEN' })];
    const events = [
      stage('A', 'SCREEN', daysAgo(1)),
      stage('A', 'HM_SCREEN', new Date(NOW.getTime() + 3 * 86400000), EventType.INTERVIEW_SCHEDULED),
    ];
    const r = run(candidates, events);
    expect(r.ledger[0].furthestStage).toBe('SCREEN');
    expect(r.ledger[0].firstScreenAt?.getTime()).toBe(daysAgo(1).getTime());
    expect(r.ledger[0].daysToScreen).toBe(4);
    expect(r.org.sourcedFunnel).toMatchObject({ screened: 1, submitted: 0 });
  });

});

describe('a booking counts only when the Interview Calendar calls it held', () => {
  const add = cand('A', { sourced_by_id: 'SRC-1', applied_at: daysAgo(6), current_stage: 'APPLIED', current_stage_entered_at: daysAgo(6) });
  const slotAt = daysAgo(4);
  const booking = (): Event => stage('A', 'SCREEN', slotAt, EventType.INTERVIEW_SCHEDULED, {
    gh_interview_id: 300, interview_name: 'Recruiter Screen', interviewer_ids: ['REC-1'],
    started_at: slotAt.toISOString(), ended_at: new Date(slotAt.getTime() + 3600000).toISOString(),
  });
  // A scorecard carries no stage here, so only the held rule can make the booking count.
  const card = (step: number): Event => ({
    ...stage('A', 'SCREEN', new Date(slotAt.getTime() + 2 * 3600000), EventType.FEEDBACK_SUBMITTED, { gh_interview_id: step, interviewer_id: 'REC-1' }),
    to_stage: null,
  });

  it('does not count a lapsed booking (slot passed, nothing marked complete, no scorecard) as screened, a first screen or a day count', () => {
    const r = run([add], [booking()]);
    expect(r.org.sourcedFunnel.screened).toBe(0);
    expect(r.ledger[0].furthestStage).toBe('APPLIED');
    expect(r.ledger[0].firstScreenAt).toBeNull();
    expect(r.ledger[0].daysToScreen).toBeNull();
    expect(r.sourcers[0].unscreened).toBe(1);
    // A card for another step holds nothing either.
    expect(run([add], [booking(), card(999)]).org.sourcedFunnel.screened).toBe(0);
  });

  it('counts a held booking (a scorecard filed for it) as the screen it records, in the worker\'s slim input too', () => {
    const events = [booking(), card(300)];
    const r = run([add], events);
    expect(r.org.sourcedFunnel.screened).toBe(1);
    expect(r.ledger[0].firstScreenAt?.getTime()).toBe(slotAt.getTime());
    expect(r.ledger[0].daysToScreen).toBe(2);
    expect(r.sourcers[0].unscreened).toBe(0);
    const input = { requisitions: [req()], candidates: [add], events, users: USERS, stageMapping: DEFAULT_CONFIG.stageMapping, now: NOW };
    expect(computeSourcerReport(slimSourcerInput(input))).toEqual(r);
  });
});

describe('a scorecard with no booking is not a held booking', () => {
  const add = cand('A', { sourced_by_id: 'SRC-1', applied_at: daysAgo(6), current_stage: 'APPLIED', current_stage_entered_at: daysAgo(6) });
  // Recorded by scorecard only: the card names its interview day, nothing was scheduled.
  const recordedCard = (): Event => ({
    ...stage('A', 'SCREEN', daysAgo(3), EventType.FEEDBACK_SUBMITTED, { gh_interview_id: 400, interviewer_id: 'REC-1', interviewed_at: daysAgo(4).toISOString() }),
    to_stage: null,
  });

  it('reads the same funnel with the switch on, off or unset: the held set holds bookings only', () => {
    const base = { requisitions: [req()], candidates: [add], events: [recordedCard()], users: USERS, stageMapping: DEFAULT_CONFIG.stageMapping, now: NOW };
    const on = computeSourcerReport({ ...base, countScorecardOnlyInterviews: true });
    expect(on.org.sourcedFunnel.screened).toBe(0);
    expect(on.ledger[0].firstScreenAt).toBeNull();
    // Only the screens-sat caveat names the switch.
    const off = computeSourcerReport({ ...base, countScorecardOnlyInterviews: false });
    expect({ ...off, caveats: [] }).toEqual({ ...on, caveats: [] });
    expect(off.caveats.some(c => c.includes('never scheduled in Greenhouse are left out'))).toBe(true);
    expect(computeSourcerReport(base)).toEqual(on);
  });

  it('keeps a held booking held whatever the switch says, and the slim input carries the switch', () => {
    const slotAt = daysAgo(4);
    const booking = stage('A', 'SCREEN', slotAt, EventType.INTERVIEW_SCHEDULED, {
      gh_interview_id: 300, interview_name: 'Recruiter Screen', interviewer_ids: ['REC-1'],
      started_at: slotAt.toISOString(), ended_at: new Date(slotAt.getTime() + 3600000).toISOString(),
    });
    const card = { ...stage('A', 'SCREEN', new Date(slotAt.getTime() + 7200000), EventType.FEEDBACK_SUBMITTED, { gh_interview_id: 300, interviewer_id: 'REC-1' }), to_stage: null };
    const input = { requisitions: [req()], candidates: [add], events: [booking, card], users: USERS, stageMapping: DEFAULT_CONFIG.stageMapping, now: NOW, countScorecardOnlyInterviews: false };
    expect(computeSourcerReport(input).org.sourcedFunnel.screened).toBe(1);
    expect(slimSourcerInput(input).countScorecardOnlyInterviews).toBe(false);
    expect(computeSourcerReport(slimSourcerInput(input))).toEqual(computeSourcerReport(input));
  });
});

describe('screens sat on Greenhouse', () => {
  // Greenhouse writes a user as gh-recruiter-<n> (the sourcer credit) and
  // records them as an interviewer as gh-hm-<n>. Same person.
  it('counts an interview a sourcer sat under their gh-hm id as theirs', () => {
    const candidates = [cand('A', { sourced_by_id: 'gh-recruiter-7', applied_at: daysAgo(10) })];
    const events = [
      stage('A', 'SCREEN', daysAgo(8), EventType.SCREEN_COMPLETED, { interviewer_ids: ['gh-hm-7'] }),
      stage('A', 'HM_SCREEN', daysAgo(5), EventType.INTERVIEW_COMPLETED, { interviewer_ids: ['gh-hm-7', 'gh-hm-7', 'gh-hm-unknown'] }),
    ];
    const r = run(candidates, events);
    expect(r.sourcers.map(x => [x.sourcerId, x.screensSat])).toEqual([['gh-recruiter-7', 2]]);
  });
});

describe('screens sat count interviews held, by the Interview Calendar rule', () => {
  // The sourcer is gh-recruiter-7; Greenhouse names them on a panel or a card as gh-hm-7.
  const add = cand('A', { sourced_by_id: 'gh-recruiter-7', applied_at: daysAgo(10) });
  // An application outside both cohorts (not sourced, added long ago) that the sourcer interviewed in the range.
  const other = cand('N', { sourced_by_id: null, source: CandidateSource.Inbound, applied_at: daysAgo(300) });
  const slotAt = daysAgo(5);
  const booking = (step: number, kit: string, to = 'SCREEN', at = slotAt): Event => stage('N', to, at, EventType.INTERVIEW_SCHEDULED, {
    gh_interview_id: step, interview_name: kit, interviewer_ids: ['gh-hm-7'],
    started_at: at.toISOString(), ended_at: new Date(at.getTime() + 1800000).toISOString(),
  });
  const card = (step: number, kit: string, to: string, filedAt: Date, interviewedAt?: Date): Event => stage('N', to, filedAt, EventType.FEEDBACK_SUBMITTED, {
    gh_interview_id: step, interview_name: kit, interviewer_id: 'gh-hm-7', ...(interviewedAt ? { interviewed_at: interviewedAt.toISOString() } : {}),
  });
  // Booked once, long before the range, for someone else: the kit is a real interview, not a review step.
  const hmKitBooked = stage('Z', 'HM_SCREEN', daysAgo(200), EventType.INTERVIEW_SCHEDULED, { gh_interview_id: 900, interview_name: 'Hiring Manager Screen', interviewer_ids: ['REC-1'] });
  type Input = Parameters<typeof computeSourcerReport>[0];
  const input = (events: Event[], extra: Partial<Input> = {}): Input =>
    ({ requisitions: [req()], candidates: [add, other], events, users: USERS, stageMapping: DEFAULT_CONFIG.stageMapping, now: NOW, ...extra });
  /** Their screens sat, checked against the worker's slim input. */
  const sat = (events: Event[], extra: Partial<Input> = {}) => {
    const full = computeSourcerReport(input(events, extra));
    expect(computeSourcerReport(slimSourcerInput(input(events, extra)))).toEqual(full);
    return full.sourcers.find(s => s.sourcerId === 'gh-recruiter-7')?.screensSat;
  };

  it('counts a booking held by a scorecard (never marked complete) once', () => {
    expect(sat([booking(300, 'Recruiter Screen'), card(300, 'Recruiter Screen', 'SCREEN', new Date(slotAt.getTime() + 7200000))])).toBe(1);
  });

  it('does not count a lapsed booking (no completion, no scorecard)', () => {
    expect(sat([booking(300, 'Recruiter Screen')])).toBe(0);
  });

  it('counts an interview never scheduled in Greenhouse, from its scorecard alone, for the card\'s interviewer in recruiter form', () => {
    expect(sat([hmKitBooked, card(500, 'Hiring Manager Screen', 'HM_SCREEN', daysAgo(3), daysAgo(4))])).toBe(1);
  });

  it('drops the scorecard-only interview with the switch off and keeps the held booking', () => {
    const events = [
      hmKitBooked,
      card(500, 'Hiring Manager Screen', 'HM_SCREEN', daysAgo(3), daysAgo(4)),
      booking(300, 'Recruiter Screen'), card(300, 'Recruiter Screen', 'SCREEN', new Date(slotAt.getTime() + 7200000)),
    ];
    expect(sat(events)).toBe(2);
    expect(sat(events, { countScorecardOnlyInterviews: false })).toBe(1);
  });

  it('counts a scorecard for a kit no one ever booked at Greenhouse\'s stage (until an admin maps the step), with or without the store\'s kits', () => {
    const review = card(600, 'Application Review', 'HM_SCREEN', daysAgo(3), daysAgo(4));
    expect(sat([hmKitBooked, review])).toBe(1);
    // The store's kit list is carried for the step mapping and changes no count.
    expect(sat([hmKitBooked, review], { bookedKits: ['application review', 'hiring manager screen'] })).toBe(1);
  });

  it('does not count a scorecard naming an interview day still ahead of the clock', () => {
    expect(sat([hmKitBooked, card(500, 'Hiring Manager Screen', 'HM_SCREEN', daysAgo(1), new Date(NOW.getTime() + 3 * 86400000))])).toBe(0);
  });

  it('keeps counting a completed record the calendar cannot place (a file import\'s own stage name, or none), and never an unplaced booking', () => {
    const completed = stage('N', 'Phone Screen', daysAgo(6), EventType.INTERVIEW_COMPLETED, { interviewer_ids: ['gh-hm-7'] });
    const noStage: Event = { ...stage('N', 'SCREEN', daysAgo(7), EventType.INTERVIEW_COMPLETED, { interviewer_ids: ['gh-hm-7'] }), to_stage: null };
    const bookedRaw = stage('N', 'Phone Screen', daysAgo(5), EventType.INTERVIEW_SCHEDULED, { interviewer_ids: ['gh-hm-7'] });
    expect(sat([completed, noStage, bookedRaw])).toBe(2);
  });

  it('counts a completed record once when its booking and a scorecard sit beside it', () => {
    const done = stage('N', 'SCREEN', slotAt, EventType.SCREEN_COMPLETED, {
      gh_interview_id: 300, interview_name: 'Recruiter Screen', interviewer_ids: ['gh-hm-7'],
      started_at: slotAt.toISOString(), ended_at: new Date(slotAt.getTime() + 1800000).toISOString(),
    });
    expect(sat([done, booking(300, 'Recruiter Screen'), card(300, 'Recruiter Screen', 'SCREEN', new Date(slotAt.getTime() + 7200000))])).toBe(1);
  });

  it('leaves out an interview held before the range', () => {
    const early = daysAgo(120);
    expect(sat([booking(300, 'Recruiter Screen', 'SCREEN', early), card(300, 'Recruiter Screen', 'SCREEN', new Date(early.getTime() + 7200000))])).toBe(0);
  });

  // The Interview Calendar's own count over the same raw records (no slicing,
  // no period): what screens sat must agree with when every record is in range.
  const calendarHeld = (events: Event[], now: Date = NOW) => {
    const byId = new Map([add, other].map(c => [c.candidate_id, c]));
    return classifyInterviewSittings(events, id => byId.get(id), now).sittings
      .filter(s => isHeldStatus(s.status) && s.interviewerIds.includes('gh-hm-7')).length;
  };

  it('does not count a scorecard as an interview of its own when a booking later today could be its interview', () => {
    const later = new Date(NOW.getTime() + 10 * 3600000);
    const events = [booking(300, 'Recruiter Screen', 'SCREEN', later), card(300, 'Recruiter Screen', 'SCREEN', new Date(NOW.getTime() - 2 * 3600000))];
    expect(calendarHeld(events)).toBe(0);
    expect(sat(events)).toBe(0);
  });

  it('counts a scorecard-only interview dated today from midnight, as the calendar does, not from the placeholder noon', () => {
    // Local 01:00, so the day's placeholder noon is still ahead of the clock in any zone.
    const now = new Date(2026, 8, 9, 1, 0);
    const events = [hmKitBooked, card(500, 'Hiring Manager Screen', 'HM_SCREEN', new Date(now.getTime() - 1800000), new Date(2026, 8, 9, 12))];
    expect(calendarHeld(events, now)).toBe(1);
    expect(sat(events, { now })).toBe(1);
  });

  it('counts a scorecard filed before the range for an interview day inside it', () => {
    const events = [hmKitBooked, card(500, 'Hiring Manager Screen', 'HM_SCREEN', daysAgo(92), daysAgo(89))];
    expect(calendarHeld(events)).toBe(1);
    expect(sat(events)).toBe(1);
  });
});
