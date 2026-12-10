import { buildLeaderView, postingBoardApplicants, stripLeaderViewIds, clusterFeederReqs, LEADER_AT_OFFER_NOT_SENT, LEADER_OFFER_DECLINED, LEADER_HIRES_WINDOW_DAYS, groupLeaderRoles, leaderStageGroup, parseLeaderRoleGroupBy, type LeaderRoleRow } from '../leaderViewService';
import type { Candidate, Requisition, User } from '../../types/entities';
import { CandidateDisposition, CanonicalStage, RequisitionStatus, LocationType, LocationRegion } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';
import type { OrgStructurePayload } from '../../types/orgStructure';
import { DEFAULT_CONFIG } from '../../types/config';
import { buildLeaderViewSharePayload } from '../../../shared/leaderSharePayload';
import { reviveLeaderViewPack } from '../reportShareService';
import { startDayFromShared } from '../startDay';

const d = (iso: string) => new Date(iso);
const asOf = d('2026-09-16T12:00:00Z');

function req(overrides: Partial<Requisition> & { req_id: string }): Requisition {
  return {
    req_title: 'Engineer',
    function: 'Engineering',
    job_family: 'Exempt',
    level: 'P3',
    location_type: LocationType.Onsite,
    location_region: LocationRegion.AMER,
    location_city: null,
    opened_at: d('2026-07-01T00:00:00Z'),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'hm-a',
    recruiter_id: 'rec-1',
    business_unit: 'BETA',
    headcount_type: null,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    ...overrides,
  } as Requisition;
}

function cand(overrides: Partial<Candidate> & { candidate_id: string; req_id: string }): Candidate {
  return {
    name: null,
    source: 'Other',
    applied_at: d('2026-08-01T00:00:00Z'),
    first_contacted_at: null,
    current_stage: CanonicalStage.SCREEN,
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

const users: User[] = [
  { user_id: 'hm-a', name: 'Ada Manager', role: 'HiringManager' } as User,
  { user_id: 'hm-b', name: 'Bo Manager', role: 'HiringManager' } as User,
  { user_id: 'hm-z', name: 'Zed Outside', role: 'HiringManager' } as User,
  { user_id: 'rec-1', name: 'Rae Recruiter', role: 'Recruiter' } as User,
  { user_id: 'rec-2', name: 'Ren Recruiter', role: 'Recruiter' } as User,
];

// Lee leads Ada (who leads Bo); Zed reports elsewhere.
const structure: OrgStructurePayload = {
  schemaVersion: 2,
  asOf: '2026-09-15',
  sourceName: 'chart.xlsx',
  nodes: [
    { id: 'ceo', parentId: null, name: 'CEO', title: 'Chief Executive Officer', location: null, employeeId: null, email: null, kind: 'person' },
    { id: 'lead', parentId: 'ceo', name: 'Lee Leader', title: 'Vice President', location: null, employeeId: null, email: null, kind: 'person' },
    { id: 'ada', parentId: 'lead', name: 'Ada Manager', title: 'Director', location: null, employeeId: null, email: null, kind: 'person' },
    { id: 'bo', parentId: 'ada', name: 'Bo Manager', title: 'Manager', location: null, employeeId: null, email: null, kind: 'person' },
    { id: 'zed', parentId: 'ceo', name: 'Zed Outside', title: 'VP', location: null, employeeId: null, email: null, kind: 'person' },
  ],
  matches: { ada: ['hm-a'], bo: 'hm-b', zed: ['hm-z'] },
};

const filters: MetricFilters = {
  dateRange: { startDate: d('2026-01-01T00:00:00Z'), endDate: asOf },
  useWeighted: false,
  normalizeByLoad: false,
} as MetricFilters;

const reqs = [
  req({ req_id: 'R-ada', req_title: 'Product Engineer', hiring_manager_id: 'hm-a', recruiter_id: 'rec-1', business_unit: 'BETA', opened_at: d('2026-06-17T12:00:00Z') }),
  req({ req_id: 'R-bo', req_title: 'Line Lead', hiring_manager_id: 'hm-b', recruiter_id: 'rec-2', business_unit: 'SITE1', opened_at: d('2026-09-01T00:00:00Z'), raw_data: { custom_fields: { additional_headcount_or_replacement: 'Unapproved Position' } } }),
  req({ req_id: 'R-bo-hold', req_title: 'Paused Role', hiring_manager_id: 'hm-b', recruiter_id: 'rec-2', business_unit: 'SITE1', status: RequisitionStatus.OnHold }),
  req({ req_id: 'R-zed', req_title: 'Outside Role', hiring_manager_id: 'hm-z', recruiter_id: 'rec-1', business_unit: 'Corporate' }),
  // Filled under Ada in the last 90 days: counts as a hire and a fill.
  req({ req_id: 'R-filled', req_title: 'Filled Role', hiring_manager_id: 'hm-a', recruiter_id: 'rec-1', business_unit: 'BETA', status: RequisitionStatus.Closed, opened_at: d('2026-05-01T00:00:00Z'), closed_at: d('2026-08-20T00:00:00Z') }),
];

const candidates = [
  cand({ candidate_id: 'c1', req_id: 'R-ada', current_stage: CanonicalStage.SCREEN }),
  cand({ candidate_id: 'c2', req_id: 'R-ada', current_stage: CanonicalStage.ONSITE }),
  cand({ candidate_id: 'c3', req_id: 'R-bo', current_stage: CanonicalStage.OFFER, offer_extended_at: d('2026-09-10T12:00:00Z') }),
  cand({ candidate_id: 'c4', req_id: 'R-zed', current_stage: CanonicalStage.SCREEN }),
  cand({ candidate_id: 'h1', req_id: 'R-filled', current_stage: CanonicalStage.HIRED, disposition: CandidateDisposition.Hired, hired_at: d('2026-08-20T00:00:00Z'), offer_extended_at: d('2026-08-10T00:00:00Z'), offer_accepted_at: d('2026-08-12T00:00:00Z') }),
];

describe('buildLeaderView', () => {
  it('includes secondary-manager closed roles and assigns each hire once in the org tree', () => {
    const multiReq = req({ req_id: 'gh-job-99', hiring_manager_id: 'gh-hm-3', raw_data: { hiring_manager_ids: ['gh-hm-3', 'gh-hm-1', 'gh-hm-2'] }, status: RequisitionStatus.Closed, opened_at: d('2026-07-01'), closed_at: d('2026-08-20') });
    const multiStructure = { ...structure, matches: { ada: ['gh-hm-1'], bo: ['gh-hm-2'], zed: ['gh-hm-3'] } };
    const hire = cand({ candidate_id: 'secondary-hire', req_id: multiReq.req_id, current_stage: CanonicalStage.HIRED, disposition: CandidateDisposition.Hired, hired_at: d('2026-08-20'), offer_accepted_at: d('2026-08-20') });
    const result = buildLeaderView({ requisitions: [multiReq], candidates: [hire], events: [], users, config: DEFAULT_CONFIG, filters: { ...filters, hiringManagerIds: ['gh-hm-1'] }, structure: multiStructure, rootId: 'lead', depth: 'all', asOf });
    expect(result.summary.hires).toBe(1);
    expect(result.fills).toHaveLength(1);
    expect(result.orgTree.nodes.find(node => node.id === 'lead')!.hires).toBe(1);
    expect(result.orgTree.nodes.find(node => node.id === 'ada')!.hires).toBe(1);
    expect(result.orgTree.nodes.find(node => node.id === 'bo')!.hires).toBe(0);
  });
  const pack = buildLeaderView({ requisitions: reqs, candidates, events: [], users, config: DEFAULT_CONFIG, filters, structure, rootId: 'lead', depth: 'all', asOf });

  it('scopes roles to the leader\'s reporting chain in the published structure', () => {
    expect(pack.scope).toMatchObject({ leaderName: 'Lee Leader', leaderTitle: 'Vice President', people: 3, matchedManagers: 2, label: 'Lee Leader · full reporting chain' });
    expect(pack.roles.map(role => role.reqId).sort()).toEqual(['R-ada', 'R-bo', 'R-bo-hold']);
    expect(pack.roles.find(role => role.reqId === 'R-zed')).toBeUndefined();
  });

  it('gives every open role a status, its team, its people, and its pipeline', () => {
    const ada = pack.roles.find(role => role.reqId === 'R-ada')!;
    expect(ada).toMatchObject({ team: 'BETA', hiringManagerName: 'Ada Manager', recruiterName: 'Rae Recruiter', daysOpen: 91, active: 2 });
    // Review, Screen, Interview, Offer, Other
    expect(ada.pipeline).toEqual([0, 1, 1, 0, 0]);
    expect(ada.furthest).toBe('Interviewing');
    expect(pack.roles.find(role => role.reqId === 'R-bo')!.furthest).toBe('Offer out');
    expect(ada.candidateIds.sort()).toEqual(['c1', 'c2']);
    expect(pack.roles.find(role => role.reqId === 'R-bo-hold')!.status).toBe('Paused');
    // Attention first, then oldest open.
    expect(pack.roles[pack.roles.length - 1].status).toBe('Paused');
  });

  it('says whether each open role is a new position, a backfill or unbudgeted, from the ATS field', () => {
    const bo = pack.roles.find(role => role.reqId === 'R-bo')!;
    expect(bo).toMatchObject({ headcount: 'Unbudgeted', headcountRecorded: 'Unapproved Position' });
    // Nothing recorded stays unspecified, never a guess.
    expect(pack.roles.find(role => role.reqId === 'R-ada')).toMatchObject({ headcount: 'Unspecified', headcountRecorded: null });
  });

  it('rolls the roles up by department with the recruiters covering each', () => {
    const beta = pack.teams.find(team => team.team === 'BETA')!;
    expect(beta).toMatchObject({ openRoles: 1, active: 2, late: 1, hires: 1, hiringManagers: 1 });
    expect(beta.recruiters).toEqual([{ id: 'rec-1', name: 'Rae Recruiter', openRoles: 1 }]);
    expect(beta.hireIds).toEqual(['h1']);
    const site1 = pack.teams.find(team => team.team === 'SITE1')!;
    // The on-hold role (R-bo-hold) is listed in the table as Paused, not counted as an open role.
    expect(site1.recruiters).toEqual([{ id: 'rec-2', name: 'Ren Recruiter', openRoles: 1 }]);
    expect(site1.reqIds).toEqual(['R-bo']);
    expect(pack.recruiters.map(recruiter => [recruiter.name, recruiter.openRoles, recruiter.teams])).toEqual([
      ['Rae Recruiter', 1, ['BETA']],
      ['Ren Recruiter', 1, ['SITE1']],
    ]);
  });

  it('counts the pipeline, hires, pending offers and time to fill over the scoped roles only', () => {
    expect(pack.pipeline.map(stage => [stage.label, stage.count])).toEqual([['Review', 0], ['Screen', 1], ['Interview', 1], ['Offer', 1], ['Other', 0]]);
    expect(pack.pipeline[3].candidateIds).toEqual(['c3']);
    // On-hold roles are not open roles: R-bo-hold is named in `paused` and counted nowhere else.
    expect(pack.summary).toMatchObject({ openRoles: 2, paused: 1, active: 3, hires: 1, offersPending: 1, timeToFillSample: 1, daysOpenMeasured: 2 });
    expect(pack.roles).toHaveLength(3);
    expect(pack.ids.openReqIds.sort()).toEqual(['R-ada', 'R-bo']);
    expect(pack.ids.pausedReqIds).toEqual(['R-bo-hold']);
    expect(pack.summary.timeToFillMedian).toBe(111);
    expect(pack.ids.hireIds).toEqual(['h1']);
    expect(pack.ids.offerPendingIds).toEqual(['c3']);
    expect(pack.windows.hiresDays).toBe(LEADER_HIRES_WINDOW_DAYS);
  });

  it('rolls open roles and hires up the leader\'s reporting chain', () => {
    const byId = new Map(pack.orgTree.nodes.map(node => [node.id, node]));
    expect(pack.orgTree.rootId).toBe('lead');
    expect(byId.get('lead')).toMatchObject({ parentId: null, children: 1, openRoles: 2, active: 3, hires: 1, needsAttention: 0 });
    expect(byId.get('ada')).toMatchObject({ parentId: 'lead', children: 1, openRoles: 2, hires: 1 });
    expect(byId.get('bo')).toMatchObject({ parentId: 'ada', children: 0, openRoles: 1, active: 1, hires: 0 });
    expect(byId.get('bo')!.reqIds).toEqual(['R-bo']);
    expect(byId.get('lead')!.hireIds).toEqual(['h1']);
    expect(byId.has('zed')).toBe(false);
    expect(pack.teams.find(team => team.team === 'BETA')!.pipeline).toEqual([0, 1, 1, 0, 0]);
  });

  it('counts hires and offers out per Monday–Sunday week, oldest first', () => {
    expect(pack.momentum).toHaveLength(26);
    expect(pack.momentum[0].weekStart.getUTCDay()).toBe(1);
    const hireWeek = pack.momentum.find(week => week.hires > 0)!;
    expect(hireWeek.weekStart.toISOString().slice(0, 10)).toBe('2026-08-17');
    expect(hireWeek.hireIds).toEqual(['h1']);
    const offerWeek = pack.momentum.find(week => week.offerIds.includes('c3'))!;
    expect(offerWeek.weekStart.toISOString().slice(0, 10)).toBe('2026-09-07');
    expect(pack.momentum[pack.momentum.length - 1].weekStart <= asOf).toBe(true);
  });

  it('lists fills and offers out at the role level, with no candidate on the row', () => {
    expect(pack.fills).toHaveLength(1);
    expect(pack.fills[0]).toMatchObject({ reqId: 'R-filled', title: 'Filled Role', team: 'BETA', recruiterName: 'Rae Recruiter', hiringManagerName: 'Ada Manager', timeToFillDays: 111 });
    expect(Object.keys(pack.fills[0])).not.toEqual(expect.arrayContaining(['candidateId', 'name']));
    expect(pack.offersOut).toHaveLength(1);
    expect(pack.offersOut[0]).toMatchObject({ reqId: 'R-bo', title: 'Line Lead', team: 'SITE1', daysWaiting: 6 });
  });

  it('falls back to the master filters when no leader is chosen', () => {
    const whole = buildLeaderView({ requisitions: reqs, candidates, events: [], users, config: DEFAULT_CONFIG, filters, structure, rootId: null, depth: 'all', asOf });
    expect(whole.scope.label).toBe('Whole workspace');
    expect(whole.roles.map(role => role.reqId).sort()).toEqual(['R-ada', 'R-bo', 'R-bo-hold', 'R-zed']);
    const picked = buildLeaderView({ requisitions: reqs, candidates, events: [], users, config: DEFAULT_CONFIG, filters: { ...filters, hiringManagerIds: ['hm-z'] }, structure, rootId: null, depth: 'all', asOf });
    expect(picked.scope.label).toBe('Selected hiring managers');
    expect(picked.roles.map(role => role.reqId)).toEqual(['R-zed']);
  });

  it('masks person names when asked and strips every id for a login-free link', () => {
    const masked = buildLeaderView({ requisitions: reqs, candidates, events: [], users, config: DEFAULT_CONFIG, filters, structure, rootId: 'lead', depth: 'all', asOf, maskName: name => `M(${name})` });
    expect(masked.scope.leaderName).toBe('M(Lee Leader)');
    expect(masked.roles[0].recruiterName).toMatch(/^M\(/);
    const stripped = stripLeaderViewIds(masked);
    expect(stripped.ids.hireIds).toEqual([]);
    expect(stripped.roles.every(role => role.candidateIds.length === 0)).toBe(true);
    expect(stripped.teams.every(team => team.hireIds.length === 0 && team.candidateIds.length === 0)).toBe(true);
    // Requisition ids stay: the snapshot's own drill-downs list roles.
    expect(stripped.teams.find(team => team.team === 'BETA')!.reqIds).toEqual(['R-ada']);
    expect(stripped.ids.openReqIds.length).toBe(2);
    expect(stripped.fills).toEqual(masked.fills);
    expect(stripped.pipeline.every(stage => stage.candidateIds.length === 0)).toBe(true);
    expect(stripped.orgTree.nodes.every(node => node.hireIds.length === 0)).toBe(true);
    expect(stripped.orgTree.nodes.find(node => node.id === 'bo')!.reqIds).toEqual(['R-bo']);
    expect(stripped.momentum.every(week => week.hireIds.length === 0 && week.offerIds.length === 0)).toBe(true);
    expect(stripped.orgTree.nodes.find(node => node.id === 'lead')!.openRoles).toBe(2);
    // Numbers survive the strip.
    expect(stripped.summary).toEqual(masked.summary);
  });
});

describe('buildLeaderView posting and feeder reqs', () => {
  const checked = d('2026-09-15T00:00:00Z');
  const feederReqs = [
    // Posted parent with its own funnel.
    req({ req_id: 'P', req_number: 'JR1', req_title: 'Packing Operator', business_unit: 'SITE1', opened_at: d('2026-08-10T00:00:00Z'), posting_checked_at: checked, posted_external_at: d('2026-08-11T00:00:00Z') }),
    // Unposted, nobody in its own funnel, a finalist moved in at offer: feeder.
    req({ req_id: 'F1', req_number: 'JR2', req_title: 'Packing Operator', business_unit: 'SITE1', opened_at: d('2026-06-01T00:00:00Z'), posting_checked_at: checked, posted_external_at: null }),
    // Unposted and empty: feeder.
    req({ req_id: 'F2', req_number: 'JR3', req_title: 'packing  operator', business_unit: 'SITE1', opened_at: d('2026-09-01T00:00:00Z'), posting_checked_at: checked, posted_external_at: null }),
    // Same title, posted and worked on its own: not a feeder.
    req({ req_id: 'S', req_number: 'JR4', req_title: 'Packing Operator', business_unit: 'SITE1', posting_checked_at: checked, posted_external_at: d('2026-09-02T00:00:00Z') }),
    // Same title, other department: its own cluster of one.
    req({ req_id: 'O', req_number: 'JR5', req_title: 'Packing Operator', business_unit: 'ALPHA Labs', posting_checked_at: checked, posted_external_at: null }),
  ];
  const feederCands = [
    cand({ candidate_id: 'p1', req_id: 'P', current_stage: CanonicalStage.APPLIED, raw_source: 'LinkedIn Limited Listing', applied_at: d('2026-09-10T00:00:00Z') }),
    cand({ candidate_id: 'p2', req_id: 'P', current_stage: CanonicalStage.SCREEN, raw_source: 'Indeed', applied_at: d('2026-09-12T00:00:00Z') }),
    cand({ candidate_id: 'p3', req_id: 'P', current_stage: CanonicalStage.SCREEN, raw_source: 'LinkedIn (Prospecting)', source_type: 'Prospecting', applied_at: d('2026-09-12T00:00:00Z') }),
    cand({ candidate_id: 'f1', req_id: 'F1', current_stage: CanonicalStage.OFFER, offer_extended_at: d('2026-09-14T00:00:00Z') }),
    cand({ candidate_id: 's1', req_id: 'S', current_stage: CanonicalStage.SCREEN, raw_source: 'LinkedIn', applied_at: d('2026-07-01T00:00:00Z') }),
    cand({ candidate_id: 'o1', req_id: 'O', current_stage: CanonicalStage.APPLIED }),
  ];
  const pack = buildLeaderView({ requisitions: feederReqs, candidates: feederCands, events: [], users, config: DEFAULT_CONFIG, filters, structure: null, rootId: null, depth: 'all', asOf });
  const byId = new Map(pack.roles.map(role => [role.reqId, role]));

  it('marks where each role is posted: the careers page from the ATS, the boards from recent applicant traffic', () => {
    expect(byId.get('P')!.posted).toEqual({ careers: true, careersSince: d('2026-08-11T00:00:00Z'), linkedin: 1, indeed: 1 });
    // A LinkedIn applicant from July is outside the 30-day window.
    expect(byId.get('S')!.posted).toMatchObject({ careers: true, linkedin: 0, indeed: 0 });
    expect(byId.get('F2')!.posted).toMatchObject({ careers: false, linkedin: 0, indeed: 0 });
    expect(pack.summary.postedCareers).toBe(2);
  });

  it('hands the role detail the applicants behind each board mark, by the same rule', () => {
    const boards = postingBoardApplicants(feederCands, asOf);
    expect(boards.get('P')!.linkedin.map(c => c.candidate_id)).toEqual(['p1']);
    expect(boards.get('P')!.indeed.map(c => c.candidate_id)).toEqual(['p2']);
    // Outside the window, or not from a board: no entry at all.
    expect(boards.has('S')).toBe(false);
    expect(boards.has('O')).toBe(false);
    for (const role of pack.roles) {
      expect([role.posted.linkedin, role.posted.indeed]).toEqual([boards.get(role.reqId)?.linkedin.length ?? 0, boards.get(role.reqId)?.indeed.length ?? 0]);
    }
  });

  it('reports posting as unknown, not as unposted, when the sync has not assessed a role', () => {
    const unknown = buildLeaderView({ requisitions: [req({ req_id: 'U', req_title: 'Welder' })], candidates: [], events: [], users, config: DEFAULT_CONFIG, filters, structure: null, rootId: null, depth: 'all', asOf });
    expect(unknown.roles[0].posted.careers).toBeNull();
    expect(unknown.summary.postedCareers).toBeNull();
  });

  it('clusters unposted, unworked reqs with the same title and department under the posted parent', () => {
    expect(byId.get('F1')!.feederOf).toEqual({ reqId: 'P', reqNumber: 'JR1' });
    expect(byId.get('F2')!.feederOf).toEqual({ reqId: 'P', reqNumber: 'JR1' });
    expect(byId.get('P')!.feederReqIds.sort()).toEqual(['F1', 'F2']);
    expect(byId.get('S')!.feederOf).toBeNull();
    expect(byId.get('O')!.feederOf).toBeNull();
    expect(pack.summary).toMatchObject({ openRoles: 5, feeders: 2, feederParents: 1 });
  });

  it('keeps possible feeder reqs in attention counts and the days-open median', () => {
    expect(pack.summary.daysOpenMeasured).toBe(5);
    expect(pack.summary.needsAttention).toBe(pack.roles.filter(role => role.status === 'Needs attention').length);
    expect(pack.teams.find(team => team.team === 'SITE1')).toMatchObject({ openRoles: 4, feeders: 2 });
  });

  it('does not cluster when no sibling is posted or worked, and never clusters on-hold reqs', () => {
    const roles = pack.roles.map(role => ({ ...role, posted: { ...role.posted, careers: null }, active: 0, pipeline: [0, 0, 0, 0, 0] }));
    clusterFeederReqs(roles);
    expect(roles.every(role => role.feederOf === null)).toBe(true);
    const held = pack.roles.map(role => ({ ...role, status: 'Paused' as const }));
    clusterFeederReqs(held);
    expect(held.every(role => role.feederOf === null && role.feederReqIds.length === 0)).toBe(true);
  });

  it.each([
    { location_city: 'Other city' }, { level: 'P9' }, { hiring_manager_id: 'hm-z' },
    { posting_checked_at: null, posted_external_at: null },
  ])('does not infer a feeder from title alone: %j', changes => {
    const result = buildLeaderView({ requisitions: [feederReqs[0], { ...feederReqs[1], ...changes } as Requisition], candidates: feederCands, events: [], users, config: DEFAULT_CONFIG, filters, structure: null, rootId: null, depth: 'all', asOf });
    expect(result.roles.find(role => role.reqId === 'F1')!.feederOf).toBeNull();
  });
});

describe('buildLeaderView roles that filled or are waiting to start', () => {
  const twoOpenings = [
    // One opening filled two weeks ago, a second still open with nobody in it.
    req({ req_id: 'R-two', req_number: 'JR9', req_title: 'Platform Software Engineer', hiring_manager_id: 'hm-a', business_unit: 'BETA', opened_at: d('2026-08-12T00:00:00Z') }),
    // Offer accepted and marked hired, start date still ahead, nobody else in play.
    req({ req_id: 'R-wait', req_number: 'JR10', req_title: 'Forklift Operator', hiring_manager_id: 'hm-a', business_unit: 'BETA', opened_at: d('2026-08-01T00:00:00Z') }),
  ];
  const cands = [
    cand({ candidate_id: 'h-two', req_id: 'R-two', current_stage: CanonicalStage.HIRED, disposition: CandidateDisposition.Hired, hired_at: d('2026-09-01T00:00:00Z'), offer_extended_at: d('2026-08-12T00:00:00Z'), offer_accepted_at: d('2026-09-01T00:00:00Z') }),
    cand({ candidate_id: 'a-wait', req_id: 'R-wait', current_stage: CanonicalStage.HIRED, disposition: CandidateDisposition.Hired, hired_at: d('2026-09-10T00:00:00Z'), planned_start_at: d('2026-10-05T00:00:00Z'), offer_extended_at: d('2026-09-01T00:00:00Z'), offer_accepted_at: d('2026-09-10T00:00:00Z') }),
  ];
  const pack = buildLeaderView({ requisitions: twoOpenings, candidates: cands, events: [], users, config: DEFAULT_CONFIG, filters, structure, rootId: 'lead', depth: 'all', asOf });
  const byId = new Map(pack.roles.map(role => [role.reqId, role]));

  it('says a role with no active candidates filled an opening recently rather than "No candidates"', () => {
    const role = byId.get('R-two')!;
    expect(role.active).toBe(0);
    expect(role).toMatchObject({ recentHires: 1, lastHiredAt: d('2026-09-01T00:00:00Z'), acceptedAwaitingStart: 0, furthest: 'Filled one on Sep 1' });
    expect(role.statusDetail).toMatch(/no candidates for it yet/);
  });

  it('says an accepted offer is awaiting its start when the start date is still ahead', () => {
    const role = byId.get('R-wait')!;
    // Marked hired (the hire date is the day it was marked), so a hire too; the start is what is ahead.
    expect(role).toMatchObject({ acceptedAwaitingStart: 1, recentHires: 1, furthest: 'Offer accepted, awaiting start' });
    expect(pack.summary.hires).toBe(2);
    expect(pack.summary.pendingStarts).toBe(1);
    expect(pack.ids.pendingStartIds).toEqual(['a-wait']);
  });
});

describe('buildLeaderView pending starts', () => {
  const reqs = [
    req({ req_id: 'R-open', req_number: 'JR30', req_title: 'Forklift Operator', hiring_manager_id: 'hm-a', business_unit: 'BETA' }),
    // Closed once its last opening filled: where most pending starts sit.
    req({ req_id: 'R-closed', req_number: 'JR31', req_title: 'Process Engineer', hiring_manager_id: 'hm-a', business_unit: 'BETA', status: RequisitionStatus.Closed }),
  ];
  const hired = { current_stage: CanonicalStage.HIRED, disposition: CandidateDisposition.Hired, hired_at: d('2026-09-01T00:00:00Z') };
  const cands = [
    cand({ candidate_id: 's-later', req_id: 'R-closed', ...hired, planned_start_at: d('2026-10-12T00:00:00Z') }),
    cand({ candidate_id: 's-soon', req_id: 'R-open', ...hired, planned_start_at: d('2026-09-21T00:00:00Z') }),
    // A bare start date for today (UTC midnight) has started: today counts as started.
    cand({ candidate_id: 's-today', req_id: 'R-open', ...hired, planned_start_at: d('2026-09-16T00:00:00Z') }),
    cand({ candidate_id: 's-past', req_id: 'R-open', ...hired, planned_start_at: d('2026-09-08T00:00:00Z') }),
    // Not a hire: a declined offer with a start date on it.
    cand({ candidate_id: 's-declined', req_id: 'R-open', current_stage: CanonicalStage.OFFER, disposition: CandidateDisposition.Rejected, offer_declined_at: d('2026-09-05T00:00:00Z'), planned_start_at: d('2026-10-01T00:00:00Z') }),
  ];
  const pack = buildLeaderView({ requisitions: reqs, candidates: cands, events: [], users, config: DEFAULT_CONFIG, filters, structure, rootId: 'lead', depth: 'all', asOf });

  it('counts hires whose start is still ahead on every role in scope, open or closed, soonest first', () => {
    expect(pack.summary.pendingStarts).toBe(2);
    expect(pack.ids.pendingStartIds).toEqual(['s-soon', 's-later']);
    expect(pack.pendingStarts!.map(start => [start.reqNumber, start.startsOn.getDate()])).toEqual([['JR30', 21], ['JR31', 12]]);
  });

  it('keeps the role-level rows on a shared link and drops the people', () => {
    const stripped = stripLeaderViewIds(pack);
    expect(stripped.ids.pendingStartIds).toEqual([]);
    expect(stripped.pendingStarts).toHaveLength(2);
    expect(JSON.stringify(stripped.pendingStarts)).not.toMatch(/s-soon|s-later/);
  });

  it('travels on a shared link: the stored payload keeps the count and the roles, never the people', () => {
    const stored = JSON.parse(JSON.stringify(buildLeaderViewSharePayload({ pack, mode: 'snapshot' })));
    expect(JSON.stringify(stored)).not.toMatch(/s-soon|s-later/);
    const revived = reviveLeaderViewPack(stored.pack);
    expect(revived.summary.pendingStarts).toBe(2);
    expect(revived.pendingStarts!.map(start => [start.reqNumber, start.startsOn.getDate()])).toEqual([['JR30', 21], ['JR31', 12]]);
    // The day travels as a calendar date, so a viewer in any timezone reads the same day.
    expect(stored.pack.pendingStarts.map((start: { startsOn: string }) => start.startsOn)).toEqual([expect.stringMatching(/-21$/), expect.stringMatching(/-12$/)]);
  });

  it('reads an older snapshot\'s start day (the sender\'s local noon as an instant) as the same day from Tokyo or Los Angeles', () => {
    // Dec 21 at noon in Tokyo (UTC+9) and in Los Angeles (UTC-8), as stored before start days travelled as dates.
    for (const instant of ['2026-12-21T03:00:00.000Z', '2026-12-21T20:00:00.000Z']) {
      const day = startDayFromShared(instant);
      expect([day.getFullYear(), day.getMonth() + 1, day.getDate(), day.getHours()]).toEqual([2026, 12, 21, 12]);
    }
    const bare = startDayFromShared('2026-12-21');
    expect([bare.getFullYear(), bare.getMonth() + 1, bare.getDate(), bare.getHours()]).toEqual([2026, 12, 21, 12]);
  });

  it('is unknown, not zero, when nothing in scope records a start date', () => {
    const none = buildLeaderView({ requisitions: reqs, candidates: [cand({ candidate_id: 'h', req_id: 'R-open', ...hired })], events: [], users, config: DEFAULT_CONFIG, filters, structure, rootId: 'lead', depth: 'all', asOf });
    expect(none.summary.pendingStarts).toBeNull();
  });
});

describe('buildLeaderView offer lines', () => {
  const offerReqs = [
    req({ req_id: 'R-out', req_number: 'JR20', req_title: 'Packing Operator', hiring_manager_id: 'hm-a', business_unit: 'BETA' }),
    req({ req_id: 'R-unsent', req_number: 'JR21', req_title: 'Forklift Operator', hiring_manager_id: 'hm-a', business_unit: 'BETA' }),
  ];
  const offerCands = [
    // Two offers out: the one lapsing sooner leads, the one with no expiry recorded follows.
    cand({ candidate_id: 'o-late', req_id: 'R-out', current_stage: CanonicalStage.OFFER, offer_extended_at: d('2026-09-01T12:00:00Z'), current_stage_entered_at: d('2026-08-30T12:00:00Z') }),
    cand({ candidate_id: 'o-soon', req_id: 'R-out', current_stage: CanonicalStage.OFFER, offer_extended_at: d('2026-09-11T12:00:00Z'), offer_expires_at: d('2026-09-18T12:00:00Z') }),
    // At Offer with nothing sent, on the same role and on a role of its own.
    cand({ candidate_id: 'n-out', req_id: 'R-out', current_stage: CanonicalStage.OFFER, current_stage_entered_at: d('2026-09-12T12:00:00Z') }),
    cand({ candidate_id: 'n-new', req_id: 'R-unsent', current_stage: CanonicalStage.OFFER, current_stage_entered_at: d('2026-09-14T12:00:00Z') }),
    cand({ candidate_id: 'n-old', req_id: 'R-unsent', current_stage: CanonicalStage.OFFER, current_stage_entered_at: d('2026-09-02T12:00:00Z') }),
    // Declined: not an offer out, and not at Offer with nothing sent.
    cand({ candidate_id: 'o-dec', req_id: 'R-unsent', current_stage: CanonicalStage.OFFER, offer_extended_at: d('2026-09-05T12:00:00Z'), offer_declined_at: d('2026-09-08T12:00:00Z') }),
  ];
  const pack = buildLeaderView({ requisitions: offerReqs, candidates: offerCands, events: [], users, config: DEFAULT_CONFIG, filters, structure, rootId: 'lead', depth: 'all', asOf });
  const byId = new Map(pack.roles.map(role => [role.reqId, role]));

  it('lists the offers out, soonest to lapse first, then anyone at Offer with nothing sent', () => {
    const role = byId.get('R-out')!;
    expect(role.furthest).toBe('Offer out');
    expect(role.offers).toEqual([
      { candidateId: 'o-soon', kind: 'out', extendedAt: d('2026-09-11T12:00:00Z'), expiresAt: d('2026-09-18T12:00:00Z'), enteredAt: null },
      { candidateId: 'o-late', kind: 'out', extendedAt: d('2026-09-01T12:00:00Z'), expiresAt: null, enteredAt: d('2026-08-30T12:00:00Z') },
      { candidateId: 'n-out', kind: 'notSent', extendedAt: null, expiresAt: null, enteredAt: d('2026-09-12T12:00:00Z') },
    ]);
  });

  it('does not call a role "Offer out" when nobody at Offer has been sent one', () => {
    const role = byId.get('R-unsent')!;
    expect(role.furthest).toBe(LEADER_AT_OFFER_NOT_SENT);
    expect(role.offers!.map(offer => [offer.candidateId, offer.kind])).toEqual([['n-old', 'notSent'], ['n-new', 'notSent']]);
    expect(groupLeaderRoles(pack.roles, 'stage').map(group => group.label)).toEqual(['Offer out', LEADER_AT_OFFER_NOT_SENT]);
  });

  it('names the offer step from the offers, not the stage bucket', () => {
    const more = buildLeaderView({
      requisitions: [
        req({ req_id: 'R-dec', req_title: 'Declined Role', hiring_manager_id: 'hm-a' }),
        req({ req_id: 'R-final', req_title: 'Final Role', hiring_manager_id: 'hm-a' }),
      ],
      candidates: [
        // Declined, application still open at Offer: no offer out, nothing unsent.
        cand({ candidate_id: 'd1', req_id: 'R-dec', current_stage: CanonicalStage.OFFER, offer_extended_at: d('2026-09-05T12:00:00Z'), offer_declined_at: d('2026-09-08T12:00:00Z') }),
        // An offer out on an application whose stage still reads Final.
        cand({ candidate_id: 'f1', req_id: 'R-final', current_stage: CanonicalStage.FINAL, offer_extended_at: d('2026-09-12T12:00:00Z') }),
      ],
      events: [], users, config: DEFAULT_CONFIG, filters, structure, rootId: 'lead', depth: 'all', asOf,
    });
    const role = (id: string) => more.roles.find(r => r.reqId === id)!;
    expect(role('R-dec')).toMatchObject({ furthest: LEADER_OFFER_DECLINED, offers: [] });
    expect(role('R-final').furthest).toBe('Offer out');
    expect(role('R-final').offers!.map(offer => [offer.candidateId, offer.kind])).toEqual([['f1', 'out']]);
  });

  it('keeps the offer lines out of a shared pack', () => {
    const stripped = stripLeaderViewIds(pack);
    expect(stripped.roles.every(role => !('offers' in role))).toBe(true);
    expect(stripped.roles.find(role => role.reqId === 'R-unsent')!.furthest).toBe(LEADER_AT_OFFER_NOT_SENT);
  });
});

describe('groupLeaderRoles', () => {
  const role = (o: Partial<LeaderRoleRow> & { reqId: string }): LeaderRoleRow => ({
    reqNumber: o.reqId, title: 'Engineer', team: 'BETA', hiringManagerId: 'hm-a', hiringManagerName: 'Ada Manager', recruiterId: 'rec-1', recruiterName: 'Rae Recruiter',
    status: 'No detected issues', statusDetail: '', furthest: 'Screening', recentHires: 0, lastHiredAt: null, acceptedAwaitingStart: 0,
    posted: { careers: null, linkedin: 0, indeed: 0 } as LeaderRoleRow['posted'], feederOf: null, feederReqIds: [], daysOpen: 10, remaining: 1, pipeline: [1, 1, 0, 0, 0], active: 2, lastActivity: null, nextAction: '', candidateIds: [],
    ...o,
  } as LeaderRoleRow);
  const roles = [
    role({ reqId: 'R1', hiringManagerId: 'hm-a', hiringManagerName: 'Ada Manager', furthest: 'Offer out', status: 'Needs attention', remaining: 2, active: 5 }),
    role({ reqId: 'R2', hiringManagerId: 'hm-b', hiringManagerName: 'Bo Manager', furthest: 'Filled one on Sep 1', remaining: null, active: 0 }),
    role({ reqId: 'R3', hiringManagerId: 'hm-a', hiringManagerName: 'Ada Manager', furthest: 'Screening', status: 'Paused', active: 3 }),
    role({ reqId: 'R4', hiringManagerId: null, hiringManagerName: '', furthest: 'Offer accepted, awaiting start', active: 0 }),
  ];

  it('is a no-op group when not grouping', () => {
    const [all] = groupLeaderRoles(roles, 'none');
    expect(all.roles.map(r => r.reqId)).toEqual(['R1', 'R2', 'R3', 'R4']);
    // R1 has 2 openings left and R4 one; R2 does not settle it. R3 is on hold: listed, not counted.
    expect(all).toMatchObject({ attention: 1, active: 5, toFill: 3, toFillUnknown: 1 });
  });

  it('groups people largest first and puts the unassigned last, keeping the caller\'s row order inside a group', () => {
    const groups = groupLeaderRoles(roles, 'hiringManager');
    expect(groups.map(g => g.label)).toEqual(['Ada Manager', 'Bo Manager', 'No hiring manager']);
    expect(groups[0].roles.map(r => r.reqId)).toEqual(['R1', 'R3']);
    expect(groups[0]).toMatchObject({ attention: 1, active: 5, toFill: 2, toFillUnknown: 0 });
    expect(groups[1]).toMatchObject({ toFill: 0, toFillUnknown: 1 });
  });

  it('groups by stage in pipeline order and folds dated fills and awaiting-start phrases together', () => {
    const groups = groupLeaderRoles(roles, 'stage');
    expect(groups.map(g => g.label)).toEqual(['Offer out', 'Accepted, awaiting start', 'Screening', 'Recently filled']);
    expect(leaderStageGroup('Filled 2 on Sep 3')).toBe('Recently filled');
    expect(leaderStageGroup('2 offers accepted, awaiting start')).toBe('Accepted, awaiting start');
  });

  it('groups by status in the report\'s order with its labels', () => {
    const groups = groupLeaderRoles(roles, 'status');
    expect(groups.map(g => g.label)).toEqual(['Needs attention', 'On hold', 'No detected issues']);
  });

  it('parses the link parameter, defaulting to none', () => {
    expect(parseLeaderRoleGroupBy('hiringManager')).toBe('hiringManager');
    expect(parseLeaderRoleGroupBy('bogus')).toBe('none');
    expect(parseLeaderRoleGroupBy(null)).toBe('none');
  });
});

describe('buildLeaderView time in stage', () => {
  // One open role; applications that entered their stage 3, 15 and 40 days
  // ago, and one whose entry was never recorded.
  const role = req({ req_id: 'W', req_title: 'Welder' });
  const daysAgo = (n: number) => new Date(asOf.getTime() - n * 86400000);
  const apps = [
    cand({ candidate_id: 'w-fresh', req_id: 'W', current_stage: CanonicalStage.SCREEN, current_stage_entered_at: daysAgo(3) }),
    cand({ candidate_id: 'w-slow', req_id: 'W', current_stage: CanonicalStage.SCREEN, current_stage_entered_at: daysAgo(15) }),
    cand({ candidate_id: 'w-stuck', req_id: 'W', current_stage: CanonicalStage.SCREEN, current_stage_entered_at: daysAgo(40) }),
    cand({ candidate_id: 'w-unknown', req_id: 'W', current_stage: CanonicalStage.SCREEN, current_stage_entered_at: null }),
    cand({ candidate_id: 'w-offer', req_id: 'W', current_stage: CanonicalStage.OFFER, current_stage_entered_at: daysAgo(31) }),
  ];
  const pack = buildLeaderView({ requisitions: [role], candidates: apps, events: [], users, config: DEFAULT_CONFIG, filters, structure: null, rootId: null, depth: 'all', asOf });
  const stage = (label: string) => pack.pipeline.find(s => s.label === label)!;

  it('splits each stage by how long its applications have waited there, unknown kept apart', () => {
    expect(stage('Screen').wait).toEqual([1, 1, 1, 1]);
    expect(stage('Screen').waitIds).toEqual([['w-fresh'], ['w-slow'], ['w-stuck'], ['w-unknown']]);
    expect(stage('Offer').wait).toEqual([0, 0, 1, 0]);
    expect(stage('Review').wait).toEqual([0, 0, 0, 0]);
  });

  it('carries the same split per role, for a shared link to list roles by band', () => {
    const row = pack.roles.find(r => r.reqId === 'W')!;
    expect(row.pipelineWait?.[1]).toEqual([1, 1, 1, 1]);
    expect(row.pipelineWait?.[3]).toEqual([0, 0, 1, 0]);
  });

  it('keeps the counts and drops the applications behind them on a login-free link', () => {
    const stripped = stripLeaderViewIds(pack);
    const screen = stripped.pipeline.find(s => s.label === 'Screen')!;
    expect(screen.wait).toEqual([1, 1, 1, 1]);
    expect(screen.waitIds).toEqual([[], [], [], []]);
  });
});
