/**
 * Ask PlatoVue's (and the connector's) bottleneck numbers are the Bottlenecks
 * page's: the same rule (measureBottleneckDwell) over the same inputs - the
 * owner-filtered reqs open during the window, every candidate on them, the
 * whole event store (no window clip), req-scoped snapshots, and one rule for
 * the org's response targets (resolveSlaPolicies).
 */
import { buildSimpleBottlenecks, buildSimpleFactPack, withBottleneckSection } from '../askFactPackService';
import { measureBottleneckDwell } from '../bottleneckDwell';
import { reqOpenDuringWindow } from '../slaAttributionService';
import { SlaAttributionProvider } from '../explain/providers/slaAttributionProvider';
import {
  Candidate,
  CandidateDisposition,
  Event,
  EventType,
  HeadcountType,
  LocationRegion,
  LocationType,
  Requisition,
  RequisitionStatus,
  User,
  UserRole,
} from '../../types/entities';
import { DEFAULT_CONFIG } from '../../types/config';
import { DEFAULT_SLA_POLICIES, resolveSlaPolicies, type SlaPolicy } from '../../types/slaTypes';
import type { DataSnapshot, SnapshotEvent } from '../../types/snapshotTypes';
import type { AskFactPack } from '../../types/askTypes';
import type { BottleneckDwell } from '../bottleneckDwell';

// A fixed clock well away from a daylight-saving change; dates by ms offset.
const NOW = new Date('2026-06-15T12:00:00Z');
const d = (offsetDays: number) => new Date(NOW.getTime() + offsetDays * 86_400_000);
const WINDOW = { start: d(-90), end: NOW };
const stageMapping = DEFAULT_CONFIG.stageMapping;

const USERS: User[] = [
  { user_id: 'rec1', name: 'Rec One', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'rec1@company.test' },
  { user_id: 'rec2', name: 'Rec Two', role: UserRole.Recruiter, team: null, manager_user_id: null, email: 'rec2@company.test' },
  { user_id: 'hm1', name: 'Hiring Manager', role: UserRole.HiringManager, team: null, manager_user_id: null, email: 'hm1@company.test' },
];

function req(id: string, overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: id, req_title: 'Engineer', function: 'Engineering', job_family: 'Engineering', level: 'L4',
    location_type: LocationType.Remote, location_region: LocationRegion.AMER, location_city: null,
    comp_band_min: null, comp_band_max: null, opened_at: d(-200), closed_at: null, status: RequisitionStatus.Open,
    hiring_manager_id: 'hm1', recruiter_id: 'rec1', business_unit: 'Product', headcount_type: HeadcountType.New,
    priority: null, target_start_date: null, candidate_slate_required: false, search_firm_used: false,
    ...overrides,
  };
}

function cand(id: string, reqId: string, stage: string, overrides: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: id, req_id: reqId, name: `Candidate ${id}`, email: null, phone: null, source: 'Inbound',
    applied_at: d(-130), hired_at: null, current_stage: stage, current_stage_entered_at: null,
    disposition: CandidateDisposition.Active, first_contacted_at: null, offer_extended_at: null,
    offer_accepted_at: null, offer_declined_at: null, rejected_at: null, withdrawn_at: null,
    ...overrides,
  } as Candidate;
}

let eventSeq = 0;
function stageEvent(candidateId: string, reqId: string, stage: string, at: Date, type: EventType = EventType.STAGE_CHANGE): Event {
  eventSeq += 1;
  return { event_id: `e${eventSeq}`, candidate_id: candidateId, req_id: reqId, event_type: type, from_stage: null, to_stage: stage, actor_user_id: 'rec1', event_at: at, metadata_json: null };
}

/** The Bottlenecks page's inputs (BottlenecksTabV2), measured by the shared rule. */
function pageMeasure(input: {
  reqs: Requisition[]; candidates: Candidate[]; events: Event[]; recruiterIds?: string[];
  snapshots?: DataSnapshot[]; snapshotEvents?: SnapshotEvent[]; slaPolicies?: SlaPolicy[];
}): BottleneckDwell {
  const pageReqs = input.reqs.filter(r =>
    reqOpenDuringWindow(r, WINDOW) && (!input.recruiterIds?.length || input.recruiterIds.includes(r.recruiter_id)));
  const reqIds = new Set(pageReqs.map(r => r.req_id));
  return measureBottleneckDwell({
    snapshots: input.snapshots ?? [],
    snapshotEvents: (input.snapshotEvents ?? []).filter(e => e.req_id && reqIds.has(e.req_id)),
    events: input.events,
    candidates: input.candidates.filter(c => reqIds.has(c.req_id)),
    reqIds,
    stageMapping,
    requisitionMap: new Map(pageReqs.map(r => [r.req_id, r])),
    userMap: new Map(USERS.map(u => [u.user_id, u])),
    slaPolicies: input.slaPolicies ?? DEFAULT_SLA_POLICIES,
    asOfDate: NOW,
    dateRange: WINDOW,
  });
}

function askPack(input: {
  reqs: Requisition[]; candidates: Candidate[]; events: Event[]; recruiterIds?: string[];
  snapshots?: DataSnapshot[]; snapshotEvents?: SnapshotEvent[]; slaPolicies?: SlaPolicy[];
}): AskFactPack {
  return buildSimpleFactPack({
    requisitions: input.reqs, candidates: input.candidates, events: input.events, users: USERS,
    aiEnabled: false, dataHealthScore: 80, stageMapping, slaPolicies: input.slaPolicies,
    snapshots: input.snapshots, snapshotEvents: input.snapshotEvents,
    filters: { dateRange: { startDate: WINDOW.start, endDate: WINDOW.end }, recruiterIds: input.recruiterIds },
    now: NOW,
  });
}

function expectPackMatchesPage(pack: AskFactPack, page: BottleneckDwell) {
  expect(page.summary).not.toBeNull();
  const b = pack.bottlenecks;
  expect(b.available).toBe(true);
  expect(b.coverage.coverage_percent).toBe(page.coverage.coverage_percent);
  expect(b.coverage.snapshot_count).toBe(page.coverage.snapshot_count);
  expect(b.coverage.day_span).toBe(page.coverage.day_span);
  expect(b.top_stages.map(s => [s.stage, s.median_hours, s.breach_rate])).toEqual(
    page.summary!.top_stages.slice(0, 5).map(s => [s.stage_key, s.median_dwell_hours, s.breach_rate]));
  expect(b.summary.total_breaches).toBe(Object.values(page.summary!.breach_counts).reduce((a, n) => a + n, 0));
  expect(b.summary.worst_stage).toBe(page.summary!.top_stages[0]?.stage_key ?? null);
}

/**
 * Ten active Recruiter Screen candidates on one req. Six entered the stage
 * 120 days ago, before the 90-day window; four entered 30 days ago. With
 * `interviews`, three of the early six have an in-window interview that
 * carries the stage.
 */
function longWaits(interviews: boolean) {
  const reqs = [req('req1')];
  const candidates: Candidate[] = [];
  const events: Event[] = [];
  for (let i = 1; i <= 10; i++) {
    const early = i <= 6;
    const id = `c${i}`;
    candidates.push(cand(id, 'req1', 'SCREEN', { applied_at: early ? d(-130) : d(-40) }));
    events.push(stageEvent(id, 'req1', 'APPLIED', early ? d(-130) : d(-40)));
    events.push(stageEvent(id, 'req1', 'SCREEN', early ? d(-120) : d(-30)));
    if (interviews && i <= 3) events.push(stageEvent(id, 'req1', 'SCREEN', d(-20), EventType.INTERVIEW_SCHEDULED));
  }
  return { reqs, candidates, events };
}

describe('Ask bottlenecks read the events the page reads (no window clip)', () => {
  it('times a stay that began before the window from its real start, as the page does', () => {
    const data = longWaits(true);
    const pack = askPack(data);
    expectPackMatchesPage(pack, pageMeasure(data));
    // All ten timed; the six long waits run the whole 90-day window (2,160 h).
    const screen = pack.bottlenecks.top_stages.find(s => s.stage === 'SCREEN');
    expect(screen?.median_hours).toBe(2160);
    expect(pack.bottlenecks.coverage.coverage_percent).toBe(100);
  });

  it('is available whenever the page shows the stays (it used to say "not enough stage history")', () => {
    const data = longWaits(false);
    const pack = askPack(data);
    expect(pack.bottlenecks.unavailable_reason).toBeUndefined();
    expectPackMatchesPage(pack, pageMeasure(data));
  });
});

describe('Ask names the stage with the most waits past SLA over every stage', () => {
  it('counts a stage too small to be ranked, as the page\'s breach counts do', () => {
    // Four candidates waiting 30 days in HM Screen (72h SLA): four breaches,
    // but under five stays, so the page does not rank the stage. Five more
    // in Recruiter Screen, one of them 30 days (48h SLA): one breach.
    const reqs = [req('req1')];
    const candidates: Candidate[] = [];
    const events: Event[] = [];
    const hour = 3_600_000;
    for (let i = 1; i <= 4; i++) {
      const id = `hm${i}`;
      candidates.push(cand(id, 'req1', 'HM_SCREEN', { applied_at: d(-31) }));
      events.push(stageEvent(id, 'req1', 'APPLIED', d(-31)));
      events.push(stageEvent(id, 'req1', 'SCREEN', new Date(d(-31).getTime() + hour)));
      events.push(stageEvent(id, 'req1', 'HM_SCREEN', d(-30)));
    }
    for (let i = 1; i <= 5; i++) {
      const id = `sc${i}`;
      const entered = i === 1 ? d(-30) : new Date(NOW.getTime() - 2 * hour);
      candidates.push(cand(id, 'req1', 'SCREEN', { applied_at: new Date(entered.getTime() - hour) }));
      events.push(stageEvent(id, 'req1', 'APPLIED', new Date(entered.getTime() - hour)));
      events.push(stageEvent(id, 'req1', 'SCREEN', entered));
    }
    const data = { reqs, candidates, events };
    const page = pageMeasure(data);
    expect(page.summary!.breach_counts).toEqual({ HM_SCREEN: 4, SCREEN: 1 });
    expect(page.summary!.top_stages.map(s => s.stage_key)).not.toContain('HM_SCREEN');

    const pack = askPack(data);
    expectPackMatchesPage(pack, page);
    expect(pack.bottlenecks.summary.most_breached_stage).toEqual({ stage: 'HM_SCREEN', display_name: 'HM Screen', breach_count: 4, sla_hours: 72 });
  });
});

describe('Ask bottlenecks under a recruiter filter time the reqs the recruiter owns', () => {
  it('counts every candidate on the owned reqs, whoever is credited, as the page does', () => {
    const reqs = [req('req1', { opened_at: d(-60) })];
    const candidates: Candidate[] = [];
    const events: Event[] = [];
    for (let i = 1; i <= 10; i++) {
      const id = `c${i}`;
      // Six are credited to another recruiter (a CSV credit column).
      candidates.push(cand(id, 'req1', 'SCREEN', { applied_at: d(-40), attributed_recruiter_id: i <= 6 ? 'rec2' : 'rec1' }));
      events.push(stageEvent(id, 'req1', 'APPLIED', d(-40)));
      events.push(stageEvent(id, 'req1', 'SCREEN', d(-30)));
    }
    const data = { reqs, candidates, events, recruiterIds: ['rec1'] };
    const pack = askPack(data);
    expectPackMatchesPage(pack, pageMeasure(data));
    expect(pack.bottlenecks.top_stages.map(s => s.stage)).toEqual(expect.arrayContaining(['SCREEN', 'APPLIED']));
  });

  it('leaves out a req that was not open during the window, as the page does', () => {
    const data = longWaits(true);
    // Closed before the window, with five candidates never moved on.
    data.reqs.push(req('req-closed', { opened_at: d(-300), closed_at: d(-150), status: RequisitionStatus.Closed }));
    for (let i = 1; i <= 5; i++) {
      data.candidates.push(cand(`old${i}`, 'req-closed', 'HM_SCREEN'));
      data.events.push(stageEvent(`old${i}`, 'req-closed', 'HM_SCREEN', d(-200)));
    }
    const pack = askPack(data);
    expectPackMatchesPage(pack, pageMeasure(data));
    expect(pack.bottlenecks.top_stages.map(s => s.stage)).not.toContain('HM_SCREEN');
  });
});

describe('Ask bottlenecks take the snapshot path where the page does', () => {
  it('reads the snapshots it is given, scoped to the visible reqs', () => {
    const reqs = [req('req1'), req('req2', { recruiter_id: 'rec2' })];
    const snapshots: DataSnapshot[] = [];
    for (let i = 0; i < 15; i++) {
      snapshots.push({
        id: `snap${i}`, organization_id: 'org1', snapshot_date: d(-28 + i * 2), snapshot_seq: i + 1,
        source_filename: 'demo.csv', source_hash: `h${i}`, imported_at: d(-28 + i * 2), imported_by: 'demo',
        req_count: 2, candidate_count: 12, user_count: 3, status: 'completed', diff_completed_at: d(-28 + i * 2),
        events_generated: 0, error_message: null,
      });
    }
    let seq = 0;
    const snap = (candidateId: string, reqId: string, type: SnapshotEvent['event_type'], from: string | null, to: string, at: Date): SnapshotEvent => ({
      id: `s${seq++}`, organization_id: 'org1', event_type: type, candidate_id: candidateId, req_id: reqId,
      from_value: from, to_value: to, from_canonical: from, to_canonical: to, event_at: at,
      from_snapshot_id: null, to_snapshot_id: 'snap0', from_snapshot_date: null, to_snapshot_date: at,
      confidence: 'high', confidence_reasons: null, metadata: null, created_at: at,
    });
    const snapshotEvents: SnapshotEvent[] = [];
    const candidates: Candidate[] = [];
    for (let i = 1; i <= 6; i++) {
      candidates.push(cand(`a${i}`, 'req1', 'HM_SCREEN'));
      snapshotEvents.push(snap(`a${i}`, 'req1', 'CANDIDATE_APPEARED', null, 'SCREEN', d(-28)));
      snapshotEvents.push(snap(`a${i}`, 'req1', 'STAGE_CHANGE', 'SCREEN', 'HM_SCREEN', d(-14)));
      // Another recruiter's req: out of scope under the filter below.
      candidates.push(cand(`b${i}`, 'req2', 'ONSITE'));
      snapshotEvents.push(snap(`b${i}`, 'req2', 'CANDIDATE_APPEARED', null, 'ONSITE', d(-28)));
    }
    const data = { reqs, candidates, events: [] as Event[], snapshots, snapshotEvents, recruiterIds: ['rec1'] };
    const pack = askPack(data);
    expect(pack.bottlenecks.coverage.snapshot_count).toBe(15);
    expectPackMatchesPage(pack, pageMeasure(data));
    expect(pack.bottlenecks.top_stages.map(s => s.stage)).not.toContain('ONSITE');
  });
});

describe('one rule for the org response targets', () => {
  it('keeps a saved empty list, and falls back to the defaults only when none is saved or it cannot be read', () => {
    expect(resolveSlaPolicies([])).toEqual([]);
    expect(resolveSlaPolicies(undefined)).toEqual(DEFAULT_SLA_POLICIES);
    expect(resolveSlaPolicies(null)).toEqual(DEFAULT_SLA_POLICIES);
    expect(resolveSlaPolicies([{ stage_key: 'SCREEN', sla_hours: 0 } as SlaPolicy])).toEqual(DEFAULT_SLA_POLICIES);
    const own: SlaPolicy[] = [{ stage_key: 'SCREEN', sla_hours: 24, owner_type: 'RECRUITER', enabled: true, display_name: 'Screen' }];
    expect(resolveSlaPolicies(own)).toBe(own);
  });

  it('Ask counts no breach against targets the admin removed, as the page does', () => {
    const data = { ...longWaits(true), slaPolicies: [] as SlaPolicy[] };
    const pack = askPack(data);
    const page = pageMeasure({ ...data, slaPolicies: resolveSlaPolicies([]) });
    expect(Object.values(page.summary!.breach_counts).reduce((a, n) => a + n, 0)).toBe(0);
    expect(pack.bottlenecks.summary.total_breaches).toBe(0);
    expect(pack.bottlenecks.summary.worst_stage).toBe(page.summary!.top_stages[0]?.stage_key ?? null);
    // No stage is quoted against a target it no longer has.
    expect(pack.bottlenecks.top_stages).toEqual([]);
  });

  it('Explain names no SLA when the admin removed every target', () => {
    const { reqs, candidates, events } = longWaits(true);
    const context = (slaPolicies: SlaPolicy[] | undefined) => ({
      requisitions: reqs, candidates, events, users: USERS,
      filters: { dateRange: { startDate: WINDOW.start, endDate: WINDOW.end }, useWeighted: false, normalizeByLoad: false },
      config: { ...DEFAULT_CONFIG, slaPolicies }, overview: null, hmFriction: [],
    });
    const provider = new SlaAttributionProvider();
    expect(provider.explain(context(undefined)).benchmark?.value).toBe(48);
    expect(provider.explain(context([])).benchmark).toBeUndefined();
  });
});

describe('/ask adds the bottleneck section after first paint', () => {
  it('builds the same section on its own as the whole pack does, and leaves it pending when deferred', () => {
    const { reqs, candidates, events } = longWaits(true);
    const context = {
      requisitions: reqs, candidates, events, users: USERS, aiEnabled: false, dataHealthScore: 80, stageMapping,
      filters: { dateRange: { startDate: WINDOW.start, endDate: WINDOW.end }, recruiterIds: ['u1'] }, now: NOW,
    };
    const whole = buildSimpleFactPack(context);
    const deferred = buildSimpleFactPack({ ...context, deferBottlenecks: true });
    expect(deferred.bottlenecks.available).toBe(false);
    expect(deferred.bottlenecks.unavailable_reason).toMatch(/still being measured/);
    expect(deferred.bottlenecks.pending).toBe(true);
    expect(whole.bottlenecks.pending).toBeUndefined();
    const section = buildSimpleBottlenecks(context);
    expect(section).toEqual(whole.bottlenecks);
    expect(withBottleneckSection(deferred, section)).toEqual(whole);
  });
});
