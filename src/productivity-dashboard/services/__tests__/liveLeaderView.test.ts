import { buildLiveLeaderPack, liveConfig, type LiveLeaderData } from '../liveLeaderView';
import { buildLeaderViewSharePayload, liveShareAllowed } from '../reportShareService';
import { buildLeaderView } from '../leaderViewService';
import { DEFAULT_CONFIG } from '../../types/config';
import type { Requisition, Candidate, User } from '../../types/entities';
import { CandidateDisposition, CanonicalStage, RequisitionStatus, LocationType, LocationRegion } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';
import type { OrgStructurePayload } from '../../types/orgStructure';
import { sanitizeLiveLeaderData, publicShareConfig } from '../../../shared/reportSharePolicy';
import { normalizeSourceRows } from '../../../shared/sourceCategory';

const asOf = '2026-09-17T12:00:00.000Z';

it('preserves explicit source overrides through cache sanitization and browser rebuilds', () => {
  const mapped = { ...live, config: { ...live.config, enrichment: { ...DEFAULT_CONFIG.enrichment, sourceCategoryMappings: [{ rawSource: 'LinkedIn', category: 'Unknown' as const }, { rawSource: 'unused-private-channel', category: 'Agency' as const }] } }, scope: { ...live.scope, filters: { sources: ['Unknown'] } } };
  const first = sanitizeLiveLeaderData(mapped, mapped.scope, false, normalizeSourceRows);
  const second = sanitizeLiveLeaderData(first, first.scope, false, normalizeSourceRows);
  expect(JSON.stringify(second)).not.toContain('unused-private-channel');
  expect(buildLiveLeaderPack(second as unknown as LiveLeaderData).summary.active).toBe(1);
  expect(buildLiveLeaderPack(mapped).summary.active).toBe(1);
});

const structure: OrgStructurePayload = {
  schemaVersion: 2, asOf: '2026-09-15', sourceName: 'chart.xlsx',
  nodes: [
    // Retained nodes carry the PII the policy must drop. Leaving these null
    // made the projection look covered while proving nothing: the fields that
    // matter are the ones on people who stay in the response.
    { id: 'lead', parentId: null, name: 'Lee Leader', title: 'VP', location: 'Eugene, OR', employeeId: 'emp-lead-private', email: 'lead@example.test', kind: 'person' },
    { id: 'ada', parentId: 'lead', name: 'Ada Manager', title: 'Director', location: 'Springfield, OR', employeeId: 'emp-ada-private', email: 'ada@example.test', kind: 'person' },
  ],
  matches: { ada: ['hm-a'] },
};

// Raw rows as the share function returns them: ISO strings, DB column names.
const live: LiveLeaderData = {
  asOf, windowMonths: 13, structure, config: { openReqThresholds: { movementBusinessDays: 10, stageAgeRatio: 1.5 } },
  scope: { rootId: 'lead', depth: 'all', hiringManagerIds: null, filters: null },
  requisitions: [
    { req_id: 'R1', req_number: 'JR1', req_title: 'Product Engineer', recruiter_id: 'rec-1', hiring_manager_id: 'hm-a', status: 'Open', business_unit: 'BETA', opened_at: '2026-07-01T00:00:00Z', closed_at: null, first_opening_opened_at: '2026-07-01T00:00:00Z', location_region: 'AMER', location_type: 'Onsite', posting_checked_at: '2026-09-15T00:00:00Z', posted_external_at: '2026-07-02T00:00:00Z', raw_data: null },
    { req_id: 'R2', req_number: 'JR2', req_title: 'Filled Role', recruiter_id: 'rec-1', hiring_manager_id: 'hm-a', status: 'Closed', business_unit: 'BETA', opened_at: '2026-05-01T00:00:00Z', closed_at: '2026-08-20T00:00:00Z', first_opening_opened_at: '2026-05-01T00:00:00Z', location_region: 'AMER', location_type: 'Onsite', raw_data: null },
  ],
  candidates: [
    { candidate_id: 's1', req_id: 'R1', current_stage: 'SCREEN', disposition: 'Active', applied_at: '2026-09-01T00:00:00Z', raw_source: 'LinkedIn', hired_at: null, offer_extended_at: null, offer_accepted_at: null, offer_rejected_at: null, rejected_at: null, withdrawn_at: null },
    { candidate_id: 's2', req_id: 'R2', current_stage: 'HIRED', disposition: 'Hired', applied_at: '2026-06-01T00:00:00Z', hired_at: '2026-08-20T00:00:00Z', offer_extended_at: '2026-08-10T00:00:00Z', offer_accepted_at: '2026-08-12T00:00:00Z', offer_rejected_at: null, planned_start_at: '2026-09-28T00:00:00Z', rejected_at: null, withdrawn_at: null },
  ],
  events: [],
  users: [
    { user_id: 'hm-a', name: 'Ada Manager', role: 'HiringManager', email: 'ada@example.test' },
    { user_id: 'rec-1', name: 'Rae Recruiter', role: 'Recruiter', email: 'rae@example.test' },
  ],
};

describe('public share disclosure policy', () => {
  it('preserves counts, fills and pipeline calculations while minimizing live config and identity', () => {
    const input = { ...live, config: { ...DEFAULT_CONFIG, ...live.config, lastUpdatedBy: 'private-admin', greenhouseAppHost: 'private.greenhouse.io' } };
    const before = buildLiveLeaderPack(input);
    const sanitized = sanitizeLiveLeaderData(input, input.scope, false, normalizeSourceRows) as unknown as LiveLeaderData;
    const after = buildLiveLeaderPack(sanitized);
    expect(after.summary).toEqual(before.summary);
    expect(after.roles).toEqual(before.roles);
    expect(after.fills).toEqual(before.fills);
    // The start date travels (a date, no person), so a live link counts pending starts as the app does.
    expect(before.summary.pendingStarts).toBe(1);
    expect(after.pendingStarts).toEqual(before.pendingStarts);
    expect(after.pipelineView).toEqual(before.pipelineView);
    expect(after.pipelineStages).toEqual(before.pipelineStages);
    expect(after.scope).toEqual(before.scope);
    expect(JSON.stringify(sanitized)).not.toMatch(/private-admin|private\.greenhouse\.io|chart\.xlsx/);
    // The people who stay in the response are the ones whose addresses, staff
    // numbers and desk locations must not travel with them.
    expect(JSON.stringify(sanitized)).not.toMatch(/cal@example\.test|ada@example\.test|rae@example\.test|emp-lead-private|emp-ada-private|Eugene, OR|Springfield, OR/);
  });

  it('preserves Greenhouse opening assignments, verified stage dates and next-stage yields after two sanitization passes', () => {
    const input: LiveLeaderData = {
      ...live,
      scope: { ...live.scope, filters: { sources: ['Sourced'] } },
      requisitions: [{ ...live.requisitions[0], req_id: 'gh-job-1', raw_data: { hiring_manager_ids: ['gh-hm-1'], openings_observed: true, openings: [
        { id: 1, status: 'open', application_id: 101, opened_at: '2026-07-01' },
        { id: 2, status: 'open', application_id: null, opened_at: '2026-07-01' },
      ] }, hiring_manager_id: 'gh-hm-1' }],
      candidates: [{ ...live.candidates[0], candidate_id: 'gh-app-101', req_id: 'gh-job-1', raw_source: 'Other', source_type: null, sourced_by_id: 'rec-1' }],
      events: [{ event_id: 'gh-history-101', req_id: 'gh-job-1', candidate_id: 'gh-app-101', event_type: 'STAGE_CHANGE', to_stage: 'SCREEN', event_at: '2026-09-01T00:00:00Z', metadata: { source: 'greenhouse_application_stages', entered_at: '2026-09-01T00:00:00Z', exited_at: null, current: true } }],
      structure: { ...structure, matches: { ada: ['gh-hm-1'] } },
    };
    // The app's own baseline: enrichment assigns each row its channel before
    // the source master filter reads it. The share function does that same
    // classification once, where the ATS labels are; the pack builder never
    // sees a label, so a row handed to it unclassified is not a baseline.
    const enriched: LiveLeaderData = {
      ...input,
      candidates: normalizeSourceRows(input.candidates as unknown as Parameters<typeof normalizeSourceRows>[0]).candidates as unknown as LiveLeaderData['candidates'],
    };
    const before = buildLiveLeaderPack(enriched);
    const cached = sanitizeLiveLeaderData(input, input.scope, false, normalizeSourceRows, false);
    const sanitized = sanitizeLiveLeaderData(cached, input.scope, false, normalizeSourceRows) as unknown as LiveLeaderData;
    const after = buildLiveLeaderPack(sanitized);
    // The sourced application survives the channel filter on both sides.
    expect(before.summary.active).toBe(1);
    expect(after.summary).toEqual(before.summary);
    expect(after.pipelineView).toEqual(before.pipelineView);
    expect(after.openReqRows[0].stages).toEqual(before.openReqRows[0].stages);
    expect(after.openReqRows[0].remaining).toBe(1);
    expect(after.openReqRows[0].openings.map(opening => opening.state)).toEqual(['assigned', 'open']);
    // The channel travels as the computed category and a yes/no for the
    // sourcer, never as the ATS label or the sourcer's id.
    expect(sanitized.candidates).toHaveLength(1);
    expect(sanitized.candidates[0]).toMatchObject({ normalized_source_category: 'Sourced', sourced_by_id: 'recorded' });
    expect(JSON.stringify(sanitized.candidates)).not.toMatch(/raw_source|source_type|"source"|rec-1/);
  });

  it('retains only referenced snapshot people before storage', () => {
    const pack = buildLiveLeaderPack(live);
    const payload = buildLeaderViewSharePayload({ pack, people: { 'hm-a': 'Ada Manager', 'rec-1': 'Rae Recruiter', unused: 'Outside Employee' } });
    expect(payload.people).toEqual({ 'hm-a': 'Ada Manager', 'rec-1': 'Rae Recruiter' });
    expect(JSON.stringify(payload)).not.toContain('Outside Employee');
  });

  it('allows only fields used by the public calculation, including nested configuration', () => {
    const config = publicShareConfig({
      ...DEFAULT_CONFIG,
      stageMapping: { mappings: [{ atsStage: 'Panel', canonicalStage: 'FINAL', editedBy: 'private' }], editedBy: 'private' },
      openReqStageVisibility: { ONSITE: 'hide', Other: 'auto', private: 'show' },
      requisitionPurposes: { kept: 'review_queue', excluded: 'review_queue' },
    }, new Set(['kept']));
    expect(config).toMatchObject({ stageMapping: { mappings: [{ atsStage: 'Panel', canonicalStage: 'FINAL' }] }, openReqStageVisibility: { ONSITE: 'hide', Other: 'auto' }, requisitionPurposes: { kept: 'review_queue' } });
    expect(JSON.stringify(config)).not.toMatch(/private|excluded|levelWeights|marketWeights|recruiterGoals|columnMapping|lastUpdated/);
  });
});

describe('buildLiveLeaderPack', () => {
  it('turns the share function\'s scrubbed rows into the same pack the app builds', () => {
    const pack = buildLiveLeaderPack(live);
    expect(pack.scope).toMatchObject({ leaderName: 'Lee Leader', label: 'Lee Leader · full reporting chain' });
    expect(pack.summary).toMatchObject({ openRoles: 1, hires: 1, timeToFillSample: 1, timeToFillMedian: 111, postedCareers: 1 });
    expect(pack.roles[0]).toMatchObject({ reqNumber: 'JR1', recruiterName: 'Rae Recruiter', hiringManagerName: 'Ada Manager', posted: { careers: true, linkedin: 1, indeed: 0 } });
    // Stripped for a login-free page: no candidate keys travel on.
    expect(pack.roles[0].candidateIds).toEqual([]);
    expect(pack.ids.hireIds).toEqual([]);
    expect(pack.fills[0]).toMatchObject({ reqNumber: 'JR2', timeToFillDays: 111 });
  });

  it('matches the app\'s own calculation on the same rows', () => {
    const d = (iso: string) => new Date(iso);
    const reqs: Requisition[] = live.requisitions.map(r => ({ ...r, opened_at: r.opened_at ? d(r.opened_at as string) : null, closed_at: r.closed_at ? d(r.closed_at as string) : null, first_opening_opened_at: d(r.first_opening_opened_at as string), posting_checked_at: r.posting_checked_at ? d(r.posting_checked_at as string) : null, posted_external_at: r.posted_external_at ? d(r.posted_external_at as string) : null, status: r.status as RequisitionStatus, location_type: LocationType.Onsite, location_region: LocationRegion.AMER } as unknown as Requisition));
    const cands: Candidate[] = live.candidates.map(c => ({ ...c, applied_at: d(c.applied_at as string), hired_at: c.hired_at ? d(c.hired_at as string) : null, offer_extended_at: c.offer_extended_at ? d(c.offer_extended_at as string) : null, offer_accepted_at: c.offer_accepted_at ? d(c.offer_accepted_at as string) : null, planned_start_at: c.planned_start_at ? d(c.planned_start_at as string) : null, disposition: c.disposition as CandidateDisposition, current_stage: c.current_stage as CanonicalStage } as unknown as Candidate));
    const filters = { dateRange: { startDate: d('2025-09-17T12:00:00Z'), endDate: d(asOf) }, useWeighted: false, normalizeByLoad: false } as MetricFilters;
    const app = buildLeaderView({ requisitions: reqs, candidates: cands, events: [], users: live.users as unknown as User[], config: liveConfig(live.config), filters, structure, rootId: 'lead', depth: 'all', asOf: d(asOf) });
    expect(buildLiveLeaderPack(live).summary).toEqual(app.summary);
  });

  it('leaves a review queue out of every number, as the app\'s data boundary does', () => {
    const config = { ...live.config, requisitionPurposes: { R3: 'review_queue' as const } };
    const queue = { ...live.requisitions[0], req_id: 'R3', req_number: 'JR3', req_title: "Director Review Pool" };
    const parked = ['q1', 'q2'].map(id => ({ ...live.candidates[0], candidate_id: id, req_id: 'R3', current_stage: 'OFFER' }));
    const moved = { event_id: 'e-q1', candidate_id: 'q1', req_id: 'R3', event_type: 'STAGE_CHANGE', from_stage: 'APPLIED', to_stage: 'OFFER', event_at: '2026-09-10T00:00:00Z' };
    const withQueue: LiveLeaderData = { ...live, config, requisitions: [...live.requisitions, queue], candidates: [...live.candidates, ...parked], events: [moved] };
    // The pack stamps generatedAt from the clock; two builds a millisecond
    // apart differed only in that and failed about one run in six.
    jest.useFakeTimers().setSystemTime(new Date(asOf));
    try {
      expect(buildLiveLeaderPack(withQueue)).toEqual(buildLiveLeaderPack({ ...live, config }));
    } finally {
      jest.useRealTimers();
    }
  });

  it('falls back to the default stage mapping when the saved config has none', () => {
    expect(liveConfig(null).stageMapping).toBe(DEFAULT_CONFIG.stageMapping);
    expect(liveConfig({ stageMapping: { mappings: 'nope' } as never }).stageMapping).toBe(DEFAULT_CONFIG.stageMapping);
  });

  it('keeps a stored false: an organization that turned scorecard-only interviews off stays off through the merge', () => {
    expect(liveConfig({ countScorecardOnlyInterviews: false }).countScorecardOnlyInterviews).toBe(false);
    // Unset stays unset (readers take that as on); null is treated as unset.
    expect(liveConfig(null).countScorecardOnlyInterviews).toBe(DEFAULT_CONFIG.countScorecardOnlyInterviews);
    expect(liveConfig({ countScorecardOnlyInterviews: null as never }).countScorecardOnlyInterviews).toBe(DEFAULT_CONFIG.countScorecardOnlyInterviews);
  });
});

describe('leader view share payload modes', () => {
  const pack = buildLiveLeaderPack(live);
  it('stores the scope only on a live link, and refuses a live link with no scope', () => {
    const snapshot = buildLeaderViewSharePayload({ pack });
    expect(snapshot).toMatchObject({ mode: 'snapshot', scope: null });
    const liveShare = buildLeaderViewSharePayload({ pack, mode: 'live', scope: { rootId: 'lead', depth: 'all', filters: { businessUnits: ['BETA'] } } });
    expect(liveShare).toMatchObject({ mode: 'live', scope: { rootId: 'lead', depth: 'all', hiringManagerIds: null, filters: { businessUnits: ['BETA'] } } });
    expect(() => buildLeaderViewSharePayload({ pack, mode: 'live', scope: { rootId: null, depth: 'all', hiringManagerIds: [] } })).toThrow(/needs a leader/);
  });
  it('allows a live link for a leader or for chosen hiring managers only', () => {
    expect(liveShareAllowed({ rootId: 'lead', depth: 'all' })).toBe(true);
    expect(liveShareAllowed({ rootId: null, depth: 'all', hiringManagerIds: ['hm-a'] })).toBe(true);
    expect(liveShareAllowed({ rootId: null, depth: 'all', hiringManagerIds: [] })).toBe(false);
    expect(liveShareAllowed(null)).toBe(false);
  });
});

describe('shared Open Req Status rows', () => {
  it('serializes rows without a person and revives them with the same counts and dates', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { serializeOpenReqRows, reviveOpenReqRows } = require('../sharedOpenReqs');
    const pack = buildLiveLeaderPack(live);
    expect(pack.openReqRows).toHaveLength(1);
    const stored = serializeOpenReqRows(pack.openReqRows);
    // No application key, no person, no email: only stage and date per application.
    expect(JSON.stringify(stored)).not.toMatch(/gh-app-|candidate_id|"email"|raw_source/);
    expect(stored[0].applications).toEqual([{ current_stage: 'SCREEN', applied_at: '2026-09-01T00:00:00.000Z' }]);
    const revived = reviveOpenReqRows(JSON.parse(JSON.stringify(stored)));
    expect(revived[0].applications).toHaveLength(1);
    expect(revived[0].req.opened_at).toEqual(new Date('2026-07-01T00:00:00Z'));
    expect(revived[0].condition).toBe(pack.openReqRows[0].condition);
    expect(revived[0].stages).toEqual(pack.openReqRows[0].stages);
  });

  it('stores scrubbed rows with a snapshot and none with a live link', () => {
    const pack = buildLiveLeaderPack(live);
    const snapshot = buildLeaderViewSharePayload({ pack, people: { 'rec-1': 'Rae Recruiter' } });
    expect(snapshot.openReqs).toHaveLength(1);
    expect(snapshot.people).toEqual({ 'rec-1': 'Rae Recruiter' });
    // A live link stores them too: they are what it falls back to when today's rows cannot be built.
    const liveShare = buildLeaderViewSharePayload({ pack, mode: 'live', scope: { rootId: 'lead', depth: 'all' } });
    expect(liveShare.openReqs).toHaveLength(1);
  });
});

describe('shared pipeline view', () => {
  it('carries the coloured cells and pass-through rates as numbers, with no candidate behind them', () => {
    const pack = buildLiveLeaderPack(live);
    const cells = pack.pipelineView['R1'];
    expect(cells).toBeDefined();
    expect(cells.health.tone).toMatch(/success|warning|danger|neutral/);
    expect(cells.health.label).toEqual(expect.any(String));
    const screen = cells.stages.find(stage => /screen/i.test(stage.label));
    expect(screen).toMatchObject({ current: 1, stale: 0 });
    // Every cell is numbers and labels only.
    expect(JSON.stringify(cells)).not.toMatch(/gh-app-|candidate|"name"/);
    expect(pack.pipelineStages.length).toBeGreaterThan(0);
  });

  it('keeps the picture on a snapshot, where the rows behind it cannot travel', () => {
    const pack = buildLiveLeaderPack(live);
    const payload = buildLeaderViewSharePayload({ pack });
    expect(Object.keys(payload.pack.pipelineView)).toEqual(Object.keys(pack.pipelineView));
    expect(payload.pack.pipelineStages).toEqual(pack.pipelineStages);
  });
});
