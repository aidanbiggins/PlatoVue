// The brief obeys the dashboard filters.
//
// Generating the Weekly TA Brief with a hiring-manager filter active used to
// print that manager's KPIs above the whole company's hires, at-risk reqs and
// pending actions, under a header that read "1500 reqs · 2400 hires". Every
// section now reads from one cohort, and the brief says what that cohort is.

import { buildCommandCenterFactPack, generateWeeklyBrief, CommandCenterContext } from '../commandCenterService';
import {
  buildExecReportFactPack,
  generateExecBriefMarkdown,
  generateExecBriefClipboard,
} from '../execReportService';
import { evaluateSectionGates } from '../commandCenterService';
import { computeCoverageMetrics } from '../coverageMetricsService';
import { CoverageMetrics } from '../../types/resilientImportTypes';
import {
  Requisition,
  Candidate,
  Event,
  User,
  UserRole,
  EventType,
  CandidateDisposition,
  RequisitionStatus,
} from '../../types/entities';
import { isOpenReq } from '../enrichment/selectors';

const DAY = 24 * 60 * 60 * 1000;
const now = () => Date.now();

// ── Fixtures ────────────────────────────────────────────────────────────

function coverage(): CoverageMetrics {
  return {
    counts: { requisitions: 2, candidates: 2, events: 4, users: 3, snapshots: 1 },
    sampleSizes: { hires: 2, offers: 2, rejections: 0, activeReqs: 2 },
    flags: {
      hasTimestamps: true,
      hasTerminalTimestamps: true,
      hasStageEvents: true,
      hasRecruiterAssignment: true,
      hasHMAssignment: true,
      hasSourceData: true,
      hasMultipleSnapshots: false,
      hasCapacityHistory: false,
    },
    fieldCoverage: {},
  } as unknown as CoverageMetrics;
}

function req(id: string, hmId: string): Requisition {
  return {
    req_id: id,
    req_number: id,
    req_title: `Role ${id}`,
    recruiter_id: 'rec_1',
    hiring_manager_id: hmId,
    status: 'Open',
    opened_at: new Date(now() - 200 * DAY),
    closed_at: null,
    business_unit: 'ALPHA',
    target_start_date: null,
  } as unknown as Requisition;
}

function hire(id: string, reqId: string): Candidate {
  return {
    candidate_id: id,
    req_id: reqId,
    name: id,
    current_stage: 'Hired',
    disposition: CandidateDisposition.Hired,
    is_hire: true,
    applied_at: new Date(now() - 60 * DAY),
    offer_extended_at: new Date(now() - 5 * DAY),
    hired_at: new Date(now() - 2 * DAY),
    rejected_at: null,
    withdrawn_at: null,
  } as unknown as Candidate;
}

function stageEvent(reqId: string, candidateId: string, daysAgo: number): Event {
  return {
    event_id: `${candidateId}-${daysAgo}`,
    req_id: reqId,
    candidate_id: candidateId,
    // An interview, not a STAGE_CHANGE: an ATS records it with a to_stage and
    // no from_stage, and it is still a stage entry.
    event_type: EventType.INTERVIEW_SCHEDULED,
    from_stage: null,
    to_stage: 'Onsite',
    event_at: new Date(now() - daysAgo * DAY),
    actor_user_id: 'rec_1',
  } as unknown as Event;
}

function users(): User[] {
  return [
    { user_id: 'hm_1', name: 'Hiring Manager Beta', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
    { user_id: 'hm_2', name: 'Hiring Manager Delta', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
    { user_id: 'rec_1', name: 'Recruiter Alpha', role: UserRole.Recruiter, team: 'TA', manager_user_id: null, email: null, recruiter_status: 'active' },
  ] as unknown as User[];
}

function action(id: string, reqId: string) {
  return {
    action_id: id,
    owner_type: 'HIRING_MANAGER',
    owner_id: reqId === 'R1' ? 'hm_1' : 'hm_2',
    owner_name: reqId === 'R1' ? 'Hiring Manager Beta' : 'Hiring Manager Delta',
    req_id: reqId,
    req_title: `Role ${reqId}`,
    application_id: `app_${id}`,
    action_type: 'FEEDBACK_DUE',
    title: 'Interview feedback needed',
    priority: 'P0',
    due_in_days: -4,
    due_date: new Date(now() - 4 * DAY),
    evidence: {},
    recommended_steps: ['Chase the scorecard'],
    created_at: new Date(now() - 10 * DAY),
    status: 'OPEN',
  } as any;
}

function preMortem(reqId: string) {
  return {
    req_id: reqId,
    req_title: `Role ${reqId}`,
    days_open: 200,
    risk_band: 'HIGH',
    risk_score: 85,
    failure_mode: 'STALLED_PIPELINE',
    active_candidate_count: 3,
    top_drivers: [{ description: 'No stage movement in 30 days' }],
    recommended_interventions: [{ steps: ['Review the slate with the HM'] }],
  } as any;
}

const NINETY_DAYS = {
  startDate: new Date(now() - 90 * DAY),
  endDate: new Date(now()),
};

function context(hiringManagerIds?: string[]): CommandCenterContext {
  return {
    requisitions: [req('R1', 'hm_1'), req('R2', 'hm_2')],
    candidates: [hire('c1', 'R1'), hire('c2', 'R2')],
    events: [stageEvent('R1', 'c1', 3), stageEvent('R2', 'c2', 3)],
    users: users(),
    overview: {
      medianTTF: 40,
      totalOffers: 10,
      totalOfferAcceptanceRate: 0.9,
      totalHires: 1,
      totalRequisitions: 1,
      totalCandidates: 1,
      activePipeline: 0,
    } as any,
    hmFriction: [],
    actions: [action('a1', 'R1'), action('a2', 'R2')],
    preMortems: [preMortem('R1'), preMortem('R2')],
    filters: {
      dateRange: NINETY_DAYS,
      hiringManagerIds,
      useWeighted: false,
      normalizeByLoad: false,
    } as any,
    config: { stageMapping: { mappings: [], unmappedStages: [], isComplete: true }, thresholds: {} } as any,
    coverage: coverage(),
  };
}

// ── Cohort ──────────────────────────────────────────────────────────────

describe('buildCommandCenterFactPack — every section reads one filtered cohort', () => {
  it('counts only hires on the filtered reqs', () => {
    const all = buildCommandCenterFactPack(context());
    const filtered = buildCommandCenterFactPack(context(['hm_1']));

    expect(all.changes.deltas.find(d => d.label.includes('hire'))!.label).toBe('2 new hires closed');
    expect(filtered.changes.deltas.find(d => d.label.includes('hire'))!.label).toBe('1 new hire closed');
  });

  it('counts only actions on the filtered reqs', () => {
    expect(buildCommandCenterFactPack(context()).attention.p0_count).toBe(2);
    expect(buildCommandCenterFactPack(context(['hm_1'])).attention.p0_count).toBe(1);
  });

  it('aggregates a concentrated 200k-action backlog without argument-stack overflow', () => {
    const scoped = context();
    const template = action('large-backlog', 'R1');
    scoped.actions = Array.from({ length: 200000 }, (_, index) => ({ ...template, action_id: `action-${index}`, application_id: `candidate-${index}` }));
    expect(buildCommandCenterFactPack(scoped).attention.p0_count).toBe(200000);
  });

  it('lists only at-risk reqs inside the filter', () => {
    const filtered = buildCommandCenterFactPack(context(['hm_1']));
    expect(filtered.risk.total_at_risk).toBe(1);
    expect(filtered.risk.items.map(i => i.req_id)).toEqual(['R1']);
  });

  it('loads the binding-constraint section from the in-scope reqs only', () => {
    // One recruiter owns both reqs. Filtered to one hiring manager, they carry
    // one of them, not two.
    const all = buildCommandCenterFactPack(context()).bottleneck.evidence.join(' ');
    const filtered = buildCommandCenterFactPack(context(['hm_1'])).bottleneck.evidence.join(' ');

    expect(all).toContain('avg 2.0 reqs/recruiter');
    expect(filtered).toContain('avg 1.0 reqs/recruiter');
  });

  it('reports the cohort size and the filters in meta.scope', () => {
    const filtered = buildCommandCenterFactPack(context(['hm_1'])).meta.scope!;
    expect(filtered.filtered).toBe(true);
    expect(filtered.label).toBe('HM Hiring Manager Beta · 90d');
    expect(filtered.person_names).toEqual(['Hiring Manager Beta']);
    expect(filtered.req_count).toBe(1);
    expect(filtered.candidate_count).toBe(1);
    expect(filtered.hire_count).toBe(1);
    expect(filtered.offer_count).toBe(1);

    const all = buildCommandCenterFactPack(context()).meta.scope!;
    expect(all.filtered).toBe(false);
    expect(all.label).toBe('90d');
    expect(all.req_count).toBe(2);
  });

  it('names the scope in the weekly brief', () => {
    const brief = generateWeeklyBrief(buildCommandCenterFactPack(context(['hm_1'])), 'Contoso');
    expect(brief).toContain('**Scope:** HM Hiring Manager Beta · 90d');
  });
});

// ── Export metadata ─────────────────────────────────────────────────────

describe('exec brief header — cohort, not org totals', () => {
  const execPack = (hmIds?: string[]) => {
    const ccCtx = context(hmIds);
    return buildExecReportFactPack({
      commandCenterPack: buildCommandCenterFactPack(ccCtx),
      sectionGates: evaluateSectionGates(ccCtx.coverage),
      coverage: {
        ...coverage(),
        // Coverage is org-wide and all-time: it must not drive the header.
        counts: { requisitions: 1500, candidates: 200000, events: 500000, users: 90, snapshots: 1 },
        sampleSizes: { hires: 2400, offers: 3000, rejections: 0, activeReqs: 900 },
      } as CoverageMetrics,
      orgName: 'Contoso',
      orgId: 'org_1',
      dateRange: NINETY_DAYS,
      hiresInWindow: 1,
    });
  };

  it('reports reqs in scope, not every req the org ever imported', () => {
    expect(execPack(['hm_1']).export_meta.sample_sizes.total_reqs).toBe(1);
    expect(execPack().export_meta.sample_sizes.total_reqs).toBe(2);
  });

  it('reports hires in the window, not all-time hires', () => {
    expect(execPack(['hm_1']).export_meta.sample_sizes.total_hires).toBe(1);
  });

  it('carries the scope line into the markdown and clipboard exports', () => {
    const pack = execPack(['hm_1']);
    const markdown = generateExecBriefMarkdown(pack);
    const clipboard = generateExecBriefClipboard(pack);

    // PDF is rendered from the same markdown string.
    expect(markdown).toContain('Scope: HM Hiring Manager Beta · 90d');
    expect(markdown).toContain('1 reqs in scope | 1 hires in window');
    expect(clipboard).toContain('Scope: HM Hiring Manager Beta · 90d');
    expect(clipboard).toContain('1 reqs in scope · 1 hires in window');
  });
});

// ── Coverage flags ──────────────────────────────────────────────────────

describe('computeCoverageMetrics — a stage entry is any event with a to_stage', () => {
  const reqs = [req('R1', 'hm_1')];
  const cands = [hire('c1', 'R1')];

  it('sets hasStageEvents for interview and offer events that carry no from_stage', () => {
    const events = [
      stageEvent('R1', 'c1', 10),
      stageEvent('R1', 'c1', 8),
      { ...stageEvent('R1', 'c1', 6), event_type: EventType.OFFER_EXTENDED, to_stage: 'Offer' } as Event,
    ];
    const c = computeCoverageMetrics(reqs, cands, events, users());

    expect(c.fieldCoverage['event.from_stage']).toBe(0);
    expect(c.fieldCoverage['event.to_stage']).toBe(1);
    expect(c.flags.hasStageEvents).toBe(true);
  });

  it('still sets it for CSV imports that carry from_stage instead', () => {
    const events = [
      { ...stageEvent('R1', 'c1', 10), from_stage: 'Screen', to_stage: null } as Event,
      { ...stageEvent('R1', 'c1', 8), from_stage: 'Onsite', to_stage: null } as Event,
    ];
    expect(computeCoverageMetrics(reqs, cands, events, users()).flags.hasStageEvents).toBe(true);
  });

  it('stays false when there are no events at all', () => {
    expect(computeCoverageMetrics(reqs, cands, [], users()).flags.hasStageEvents).toBe(false);
  });
});

describe('what changed — an ATS-synced org is never told to import a second file', () => {
  it('computes week-over-week from timestamps with a single snapshot', () => {
    const pack = buildCommandCenterFactPack(context());
    expect(pack.meta.blocked_sections).not.toContain('cc_changes');
    const hires = pack.changes.deltas.find(d => d.label.includes('hire'))!;
    expect(hires.magnitude).toBe('2 this week vs 0 last week');
  });
});

// ── Cost-center-only filter ─────────────────────────────────────────────
//
// hasActiveDimensionalFilters ignores cost centers, so the brief used to skip
// scoping under a cost-center-only filter and count every req while the
// page's tiles counted the cost center's. The pack is fed the unfiltered reqs,
// as dataStore.requisitions arrives, and has to land on the page's set.

describe('buildCommandCenterFactPack — cost-center-only filter', () => {
  function costCenterContext(): CommandCenterContext {
    const ctx = context();
    const inX = (r: Requisition, status: RequisitionStatus): Requisition =>
      ({ ...r, cost_center: 'X', status, inferred_status: status === RequisitionStatus.Open ? 'open' : 'on_hold' } as unknown as Requisition);
    const requisitions = [
      inX(req('R1', 'hm_1'), RequisitionStatus.Open),
      inX(req('R2', 'hm_2'), RequisitionStatus.OnHold),
      { ...req('R3', 'hm_2'), cost_center: 'Y', inferred_status: 'open' } as unknown as Requisition,
    ];
    return {
      ...ctx,
      requisitions,
      filters: { ...ctx.filters, hiringManagerIds: undefined, costCenters: ['X'] } as any,
    };
  }

  it("counts open reqs the way the page does: isOpenReq over the cost center's reqs", () => {
    const ctx = costCenterContext();
    const pageReqs = ctx.requisitions.filter(r => r.cost_center === 'X');
    const pack = buildCommandCenterFactPack(ctx);
    const openReqs = pack.on_track.kpis.find(k => k.id === 'pipeline_gap')!;
    expect(openReqs.value).toBe(pageReqs.filter(isOpenReq).length);
    expect(openReqs.value).toBe(1);
    expect(pack.meta.scope.req_count).toBe(pageReqs.length);
  });
});
