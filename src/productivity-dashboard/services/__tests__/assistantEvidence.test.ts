/**
 * The assistant's number → rows mapping.
 *
 * The property that matters: for every key path in a real pack that the
 * mapping says has rows, opening it yields rows that add up to the number the
 * pack printed. A path with no rows carries a reason. A pack whose data moved
 * since it was written refuses to open.
 */

import { subDays } from 'date-fns';
import { buildAskEvidenceLedger, buildSimpleFactPack, type SimpleFactPackContext } from '../askFactPackService';
import {
  NO_EVIDENCE,
  STALE_EVIDENCE,
  STALE_REASON,
  createWorkspaceEvidence,
  pathSegments,
  readPath,
  type AssistantEvidence,
  type EvidenceResolution,
} from '../assistantEvidence';
import { createCommandCenterEvidence } from '../assistantEvidenceCommandCenter';
import { evidenceLookup } from '../evidenceRows';
import type { OutcomeEvidenceContext } from '../outcomeEvidence';
import type { AskFactPack } from '../../types/askTypes';
import { attentionRolesSection, withAttentionRolesSection } from '../askAttentionRoles';
import type { PhoneRole } from '../phoneBriefService';
import type { OpenReqRow, OperationalSignal } from '../openReqStatusService';
import type { OutcomeIds } from '../../types/metrics';
import {
  CandidateDisposition,
  CanonicalStage,
  Function as JobFunction,
  HeadcountType,
  LocationRegion,
  LocationType,
  RequisitionStatus,
  UserRole,
  type Candidate,
  type Requisition,
  type User,
} from '../../types/entities';

const NOW = new Date();
const daysAgo = (n: number) => subDays(NOW, n);

function req(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-1',
    req_title: 'Software Engineer',
    function: JobFunction.Engineering,
    job_family: 'Engineering',
    level: 'L4',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: 100000,
    comp_band_max: 150000,
    opened_at: daysAgo(200),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'HM-1',
    recruiter_id: 'REC-1',
    business_unit: 'Product',
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

function cand(id: string, overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: id,
    req_id: 'REQ-1',
    name: `Name ${id}`,
    email: `${id}@example.com`,
    phone: null,
    source: 'LinkedIn',
    applied_at: daysAgo(60),
    hired_at: null,
    current_stage: CanonicalStage.SCREEN,
    current_stage_entered_at: daysAgo(55),
    disposition: CandidateDisposition.Active,
    recruiter_id: 'REC-1',
    first_contacted_at: null,
    offer_extended_at: null,
    offer_accepted_at: null,
    offer_declined_at: null,
    rejected_at: null,
    withdrawn_at: null,
    ...overrides,
  };
}

const USERS: User[] = [
  { user_id: 'REC-1', name: 'Jane Recruiter', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: 'jane@company.com' },
  { user_id: 'HM-1', name: 'Hal Manager', role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: 'hal@company.com' },
];

function hire(id: string, hiredDaysAgo: number, source = 'LinkedIn'): Candidate {
  return cand(id, {
    source,
    applied_at: daysAgo(hiredDaysAgo + 40),
    offer_extended_at: daysAgo(hiredDaysAgo + 5),
    offer_accepted_at: daysAgo(hiredDaysAgo + 2),
    hired_at: daysAgo(hiredDaysAgo),
    current_stage: CanonicalStage.HIRED,
    disposition: CandidateDisposition.Hired,
  });
}

function context(extra: Candidate[] = []): SimpleFactPackContext {
  const candidates: Candidate[] = [
    hire('H1', 10),
    hire('H2', 40, 'Referral'),
    hire('H3', 70),
    // Declined and pending offers inside the window.
    cand('D1', { offer_extended_at: daysAgo(20), offer_declined_at: daysAgo(15), current_stage: CanonicalStage.OFFER }),
    cand('P1', { offer_extended_at: daysAgo(8), current_stage: CanonicalStage.OFFER }),
    // Candidates in play.
    cand('A1'),
    cand('A2', { source: 'Referral' }),
    cand('A3', { current_stage: CanonicalStage.ONSITE }),
    ...extra,
  ];
  return {
    requisitions: [req(), req({ req_id: 'REQ-2', req_title: 'Designer', opened_at: daysAgo(40) })],
    candidates,
    events: [],
    users: USERS,
    aiEnabled: false,
    dataHealthScore: 80,
    filters: { dateRange: { startDate: daysAgo(120), endDate: NOW } },
    now: NOW,
  };
}

function setup(packCtx: SimpleFactPackContext = context(), ledgerCtx: SimpleFactPackContext = packCtx) {
  const pack = buildSimpleFactPack(packCtx);
  const evidence = createWorkspaceEvidence({
    pack,
    getLedger: () => buildAskEvidenceLedger(ledgerCtx),
    candidates: ledgerCtx.candidates,
    requisitions: ledgerCtx.requisitions,
    users: ledgerCtx.users,
  });
  return { pack, evidence };
}

/** Every numeric leaf of the pack, as a dotted key path with indexes. */
function numericPaths(node: unknown, prefix = '', out: string[] = []): string[] {
  if (typeof node === 'number') out.push(prefix);
  else if (Array.isArray(node)) node.forEach((item, i) => numericPaths(item, `${prefix}[${i}]`, out));
  else if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) numericPaths(value, prefix ? `${prefix}.${key}` : key, out);
  }
  return out;
}

/** The pack number a path's rows must add up to. A median or a rate counts the rows it was taken over. */
function expectedRows(pack: AskFactPack, path: string): unknown {
  if (path === 'control_tower.kpis.median_ttf.value') return pack.control_tower.kpis.median_ttf.n;
  if (path === 'control_tower.kpis.accept_rate.value') return pack.control_tower.kpis.accept_rate.n;
  if (path === 'control_tower.median_time_to_hire.value') return pack.control_tower.median_time_to_hire?.n;
  return readPath(pack, path);
}

function opened(resolution: EvidenceResolution) {
  if (resolution.kind !== 'rows') throw new Error(`expected rows, got none: ${resolution.reason}`);
  const result = resolution.open();
  if (result.kind !== 'opened') throw new Error(`expected opened, got none: ${result.reason}`);
  return result;
}

describe('createWorkspaceEvidence', () => {
  it('opens rows for the pack numbers the mapping claims, and each count equals the pack number', () => {
    const { pack, evidence } = setup();
    const paths = numericPaths(pack);
    const withRows: string[] = [];
    for (const path of paths) {
      const resolution = evidence.forValue(path);
      if (resolution.kind === 'none') {
        expect(resolution.reason.length).toBeGreaterThan(10);
        continue;
      }
      withRows.push(path);
      const result = opened(resolution);
      expect(result.count).toBe(expectedRows(pack, path));
      // A people section lists exactly the counted rows.
      const people = result.request.sections.find(section => section.key === 'people');
      if (people) expect(people.rows).toHaveLength(result.count);
    }
    // Not vacuous: the headline counts open rows.
    expect(withRows).toEqual(expect.arrayContaining([
      'control_tower.kpis.median_ttf.value',
      'control_tower.kpis.offer_count.value',
      'control_tower.kpis.accept_rate.value',
      'control_tower.kpis.accept_rate.pending',
      'control_tower.kpis.stalled_reqs.value',
      'meta.sample_sizes.total_hires',
      'meta.sample_sizes.total_offers',
      'forecast.open_reqs',
      'forecast.active_candidates',
      'velocity.funnel[0].candidate_count',
    ]));
    expect(withRows.some(path => path.startsWith('sources.top_by_volume'))).toBe(true);
    expect(withRows.some(path => path.startsWith('velocity.hires_by_month'))).toBe(true);
    expect(withRows.some(path => path.startsWith('velocity.hires_windows'))).toBe(true);
  });

  it('opens the same rows the Health tiles open for hires, offers and the accept rate', () => {
    const { pack, evidence } = setup();
    const offers = opened(evidence.forValue('control_tower.kpis.offer_count.value'));
    expect(offers.request.title).toBe('Offers extended');
    expect(offers.request.sections[0].rows.map(row => row.candidateId).sort()).toEqual(['D1', 'H1', 'H2', 'H3', 'P1']);

    const accept = opened(evidence.forValue('control_tower.kpis.accept_rate.value'));
    const bySection = Object.fromEntries(accept.request.sections.map(section => [section.key, section.rows.map(row => row.candidateId).sort()]));
    expect(bySection.accepted).toEqual(['H1', 'H2', 'H3']);
    expect(bySection.declined).toEqual(['D1']);
    expect(bySection.undecided).toEqual(['P1']);
    expect(pack.control_tower.kpis.accept_rate.n).toBe(4);
  });

  it('opens a funnel row, a source row and a month row by the row\'s own identity', () => {
    const { pack, evidence } = setup();
    const funnelRow = pack.velocity.funnel.find(stage => stage.stage === CanonicalStage.APPLIED)!;
    const funnel = opened(evidence.forRow('velocity.funnel', funnelRow as unknown as Record<string, unknown>));
    expect(funnel.count).toBe(funnelRow.candidate_count);

    const sourceRow = pack.sources.top_by_volume.find(source => source.source_name === 'Referral')!;
    const referral = opened(evidence.forRow('sources.top_by_volume', sourceRow as unknown as Record<string, unknown>));
    expect(referral.request.sections[0].rows.map(row => row.candidateId).sort()).toEqual(['A2', 'H2']);
    const sourceHires = opened(evidence.forValue(`sources.top_by_volume[${pack.sources.top_by_volume.indexOf(sourceRow)}].hire_count`));
    expect(sourceHires.request.sections[0].rows.map(row => row.candidateId)).toEqual(['H2']);

    const monthRow = pack.velocity.hires_by_month!.find(month => month.hires > 0)!;
    const month = opened(evidence.forRow('velocity.hires_by_month', monthRow as unknown as Record<string, unknown>));
    expect(month.count).toBe(monthRow.hires);
  });

  it('reads a path written either way: velocity.funnel[1] and velocity.funnel.1', () => {
    expect(pathSegments('velocity.funnel[1].candidate_count')).toEqual(pathSegments('velocity.funnel.1.candidate_count'));
    const { evidence } = setup();
    expect(evidence.forValue('velocity.funnel.1.candidate_count').kind).toBe('rows');
  });

  it('says why a number has no rows', () => {
    const { evidence } = setup();
    expect(evidence.forValue('control_tower.kpis.hm_latency.value')).toEqual({ kind: 'none', reason: expect.stringContaining('median of each hiring manager') });
    expect(evidence.forValue('forecast.probability_weighted_pipeline')).toEqual({ kind: 'none', reason: expect.stringContaining('estimate') });
    expect(evidence.forValue('capacity.avg_req_load')).toEqual({ kind: 'none', reason: expect.stringContaining('workload') });
    expect(evidence.forValue('recruiter_performance.total_recruiters')).toEqual({ kind: 'none', reason: expect.stringContaining('Recruiter N') });
    expect(evidence.forValue('velocity.funnel[0].conversion_rate')).toEqual({ kind: 'none', reason: expect.stringContaining('rate') });
    expect(evidence.forRow('capacity', {})).toMatchObject({ kind: 'none' });
    expect(evidence.forValue('not.a.real.path')).toMatchObject({ kind: 'none' });
  });

  it('refuses to open when the data moved after the pack was written', () => {
    const packCtx = context();
    // The pack saw three hires; the data now holds a fourth.
    const moved = context([hire('H4', 5)]);
    const { evidence } = setup(packCtx, moved);
    const resolution = evidence.forValue('meta.sample_sizes.total_hires');
    expect(resolution.kind).toBe('rows');
    if (resolution.kind === 'rows') expect(resolution.open()).toEqual({ kind: 'none', reason: STALE_REASON });
  });

  it('does not touch the data until a number is opened', () => {
    const pack = buildSimpleFactPack(context());
    const getLedger = jest.fn();
    const evidence = createWorkspaceEvidence({ pack, getLedger, candidates: [], requisitions: [], users: [] });
    numericPaths(pack).forEach(path => evidence.forValue(path));
    expect(getLedger).not.toHaveBeenCalled();
  });

  it('keeps the ledger out of the pack the model sees', () => {
    const { pack } = setup();
    const json = JSON.stringify(pack);
    for (const id of ['H1', 'H2', 'D1', 'P1', 'A1']) expect(json).not.toContain(`"${id}"`);
  });
});

describe('the roles needing attention (the /ask canvas)', () => {
  // A brief as useEntityBrief answers it: REQ-1 has a stage running long at
  // Screen (A1, A2 there; A3 at Onsite), REQ-2 has no recorded movement, REQ-3 is fine.
  const ctx = context([cand('B1', { req_id: 'REQ-2' }), cand('B2', { req_id: 'REQ-2', current_stage: CanonicalStage.ONSITE })]);
  const active = (reqId: string) => ctx.candidates.filter(c => c.req_id === reqId && c.disposition === CandidateDisposition.Active && !c.offer_extended_at);
  const finding = (id: string, title: string, count: number, stage?: string): OperationalSignal => ({
    id, title, detail: 'detail', count, action: 'action',
    ...(stage ? { stageAging: { stage, medianAge: 50, oldestAge: 55, usualDays: 10, ratio: 1.5, cohort: 'c', sampleSize: 40, periodStart: '', periodEnd: '' } } : {}),
  });
  const role = (reqId: string, condition: OpenReqRow['condition'], signals: OperationalSignal[]): PhoneRole => ({
    row: { req: ctx.requisitions.find(r => r.req_id === reqId) ?? req({ req_id: reqId, req_title: 'Analyst' }), condition, signals, applications: active(reqId), movementBusinessDays: 3 } as unknown as OpenReqRow,
    health: { tone: 'neutral', label: '' }, waiting: [], closeToOffer: [], parked: [],
  } as unknown as PhoneRole);
  const brief = {
    roles: [
      role('REQ-1', 'Needs attention', [finding(`stage-aging:${CanonicalStage.SCREEN}`, 'Screen: longer than the historical comparison', 2, CanonicalStage.SCREEN)]),
      role('REQ-2', 'Needs attention', [finding('no-movement', 'No recorded stage movement', 2)]),
      role('REQ-3', 'No detected issues', []),
    ],
  };
  const pack = withAttentionRolesSection(buildSimpleFactPack(ctx), attentionRolesSection(brief));
  const evidence = (attentionBrief: typeof brief | null) => createWorkspaceEvidence({
    pack, getLedger: () => buildAskEvidenceLedger(ctx), candidates: ctx.candidates, requisitions: ctx.requisitions, users: ctx.users, attentionBrief,
  });

  it('opens the roles and each finding\'s applications, adding up to the numbers Ask printed', () => {
    const ev = evidence(brief);
    const roles = opened(ev.forValue('attention_roles.count'));
    expect(roles.count).toBe(2);
    expect(roles.request.sections[0].requisitions?.map(r => r.reqId)).toEqual(['REQ-1', 'REQ-2']);
    expect(opened(ev.forValue('attention_roles.open_roles')).count).toBe(3);

    const stage = opened(ev.forValue('attention_roles.top[0].signals[0].count'));
    expect(stage.request.sections[0].rows.map(row => row.candidateId).sort()).toEqual(['A1', 'A2']);
    const quiet = opened(ev.forValue('attention_roles.top[1].signals[0].count'));
    expect(quiet.request.sections[0].rows.map(row => row.candidateId).sort()).toEqual(['B1', 'B2']);
  });

  it('says where the rows are while there is no brief', () => {
    expect(evidence(null).forValue('attention_roles.count')).toEqual({ kind: 'none', reason: expect.stringContaining('Open Req Status') });
    expect(evidence(null).forValue('attention_roles.top[0].signals[0].count')).toMatchObject({ kind: 'none' });
  });
});

describe('stale and unregistered scopes', () => {
  it('say why, for every number', () => {
    expect(STALE_EVIDENCE.forValue('anything')).toEqual({ kind: 'none', reason: STALE_REASON });
    expect(STALE_EVIDENCE.forRow('anything', {})).toEqual({ kind: 'none', reason: STALE_REASON });
    expect(NO_EVIDENCE.forValue('anything').kind).toBe('none');
  });
});

describe('createCommandCenterEvidence', () => {
  const ids: OutcomeIds = {
    hireIds: ['H1'], offerIds: ['H1', 'D1', 'P1'], acceptedOfferIds: ['H1'], declinedOfferIds: ['D1'],
    timeToFillMeasuredIds: ['H1'], timeToFillExcludedIds: [],
  };
  const candidates = [hire('H1', 10), cand('D1', { offer_extended_at: daysAgo(5) }), cand('P1', { offer_extended_at: daysAgo(3) })];
  const ctx: OutcomeEvidenceContext = {
    candidateById: new Map(candidates.map(c => [c.candidate_id, c])),
    lookup: evidenceLookup([req()], USERS),
    rangeLabel: 'the last 120 days',
    scope: 'the current filters',
    subtitle: 'Command Center',
  };
  const data = { on_track: { kpis: [{ id: 'median_ttf', value: 40 }, { id: 'accept_rate', value: 50 }, { id: 'offers', value: 3 }, { id: 'pipeline_gap', value: 2 }] } };
  const evidence: AssistantEvidence = createCommandCenterEvidence({ data, outcomeIds: ids, ctx });

  it('opens the scoreboard rows the Health tiles open', () => {
    expect(opened(evidence.forValue('on_track.kpis[0].value')).request.title).toBe('Median time to fill (TTF)');
    expect(opened(evidence.forValue('on_track.kpis[1].value')).count).toBe(2);
    expect(opened(evidence.forValue('on_track.kpis[2].value')).count).toBe(3);
  });

  it('says why a gap, a target or an unknown path has no rows', () => {
    expect(evidence.forValue('on_track.kpis[3].value')).toMatchObject({ kind: 'none', reason: expect.stringContaining('gap') });
    expect(evidence.forValue('on_track.kpis[0].target')).toMatchObject({ kind: 'none' });
    expect(evidence.forValue('attention.p0_count')).toMatchObject({ kind: 'none' });
  });

  it('says the rows are not loaded when the overview left no ids', () => {
    const bare = createCommandCenterEvidence({ data, outcomeIds: undefined, ctx });
    expect(bare.forValue('on_track.kpis[0].value')).toMatchObject({ kind: 'none', reason: expect.stringContaining('not loaded') });
  });
});
