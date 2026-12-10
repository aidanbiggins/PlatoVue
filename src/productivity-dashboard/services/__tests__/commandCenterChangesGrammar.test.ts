// Command Center: "What changed" grammar and hire cohorts.
//
// Regression cover for four defects a leader saw on screen:
//  1. The zombie-req row printed "▼ 7 zombie reqs … 7 total". That is a stock
//     (how many are open right now), not a movement, and nothing was compared
//     against it — the down arrow was hardcoded.
//  2. ctx.snapshots was never read, so no row could ever carry a real
//     period-over-period comparison.
//  3. Recent hires were counted off hired_at alone, so a rescinded or
//     erroneous hire date counted as a hire.
//  4. The what-if pipeline gap subtracted every hire the org has ever made
//     from the reqs open today — two different windows in one subtraction,
//     which can drive the gap negative.

import { buildCommandCenterFactPack, generateWeeklyBrief, CommandCenterContext } from '../commandCenterService';
import {
  Requisition,
  Candidate,
  Event,
  User,
  UserRole,
  EventType,
  CandidateDisposition,
} from '../../types/entities';
import { CoverageMetrics } from '../../types/resilientImportTypes';

const DAY = 24 * 60 * 60 * 1000;
const now = () => Date.now();

function makeCoverage(): CoverageMetrics {
  return {
    counts: { requisitions: 10, candidates: 50, events: 100, users: 5, snapshots: 3 },
    flags: {
      hasTimestamps: true,
      hasStageEvents: true,
      hasRecruiterAssignment: true,
      hasHMAssignment: true,
      hasMultipleSnapshots: true,
      hasCapacityHistory: true,
    },
    sampleSizes: { hires: 10, offers: 12, reqs: 10 },
  } as any;
}

function req(id: string, recruiterId: string, closed = false): Requisition {
  return {
    req_id: id,
    req_number: id,
    req_title: `Role ${id}`,
    recruiter_id: recruiterId,
    hiring_manager_id: 'hm_1',
    status: closed ? 'Closed' : 'Open',
    opened_at: new Date(now() - 90 * DAY),
    closed_at: closed ? new Date(now() - 5 * DAY) : null,
    target_start_date: null,
  } as any;
}

function cand(id: string, reqId: string, over: Partial<Candidate> = {}): Candidate {
  return {
    candidate_id: id,
    req_id: reqId,
    name: id,
    current_stage: 'Onsite',
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Active,
    applied_at: new Date(now() - 60 * DAY),
    offer_extended_at: null,
    hired_at: null,
    rejected_at: null,
    withdrawn_at: null,
    ...over,
  } as any;
}

function user(id: string, role: UserRole): User {
  return { user_id: id, name: id, role, team: 'TA', manager_user_id: null, email: null, recruiter_status: 'active' } as any;
}

function evt(reqId: string, daysAgo: number): Event {
  return {
    event_id: `${reqId}-${daysAgo}`,
    req_id: reqId,
    candidate_id: 'c_x',
    event_type: EventType.STAGE_CHANGE,
    from_stage: null,
    to_stage: 'Onsite',
    event_at: new Date(now() - daysAgo * DAY),
    actor_user_id: null,
  } as any;
}

function context(over: Partial<CommandCenterContext>): CommandCenterContext {
  return {
    requisitions: [],
    candidates: [],
    events: [],
    users: [],
    overview: null,
    hmFriction: [],
    actions: [],
    preMortems: [],
    filters: { dateRange: { start: null, end: null } } as any,
    config: { stageMapping: { mappings: [], unmappedStages: [], isComplete: true }, thresholds: {} } as any,
    coverage: makeCoverage(),
    ...over,
  };
}

describe('changes: a stock count carries no direction without a prior value', () => {
  // Two open reqs whose only activity was 45 days ago — both are zombies.
  const reqs = [req('R1', 'rec_1'), req('R2', 'rec_1')];
  const events = [evt('R1', 45), evt('R2', 45)];
  const users = [user('rec_1', UserRole.Recruiter)];

  it('renders the zombie count with no arrow and no direction', () => {
    const pack = buildCommandCenterFactPack(context({ requisitions: reqs, events, users }));
    const zombie = pack.changes.deltas.find(d => d.action_type === 'REVIEW_ZOMBIE_REQS');
    expect(zombie).toBeDefined();
    expect(zombie!.direction).toBe('flat');
  });

  it('states it as a stock, not as a period total', () => {
    const pack = buildCommandCenterFactPack(context({ requisitions: reqs, events, users }));
    const zombie = pack.changes.deltas.find(d => d.action_type === 'REVIEW_ZOMBIE_REQS')!;
    expect(zombie.magnitude).toBe('2 open now');
    expect(zombie.magnitude).not.toContain('total');
  });

  it('renders no arrow in the weekly brief for it', () => {
    const pack = buildCommandCenterFactPack(context({ requisitions: reqs, events, users }));
    const brief = generateWeeklyBrief(pack, 'Test Org');
    const line = brief.split('\n').find(l => l.includes('zombie req'));
    expect(line).toBeDefined();
    expect(line).not.toContain('▼');
    expect(line).not.toContain('▲');
  });
});

describe('changes: period-over-period rows need a prior period value', () => {
  const reqs = [req('R1', 'rec_1'), req('R2', 'rec_1'), req('R3', 'rec_1')];
  const users = [user('rec_1', UserRole.Recruiter)];
  const events = [evt('R1', 1), evt('R2', 1), evt('R3', 1)];

  it('suppresses the comparison entirely when no snapshots are supplied', () => {
    const pack = buildCommandCenterFactPack(context({ requisitions: reqs, events, users }));
    expect(pack.changes.deltas.some(d => d.label.includes('vs prior period'))).toBe(false);
  });

  it('renders an up delta when the prior snapshot had fewer open reqs', () => {
    const pack = buildCommandCenterFactPack(context({
      requisitions: reqs,
      events,
      users,
      snapshots: [{ date: new Date(now() - 14 * DAY), reqCount: 1, candidateCount: 0, hireCount: 0, offerCount: 0 }],
    }));
    const row = pack.changes.deltas.find(d => d.label.includes('Open reqs'));
    expect(row).toBeDefined();
    expect(row!.direction).toBe('up');
    expect(row!.magnitude).toBe('1 → 3');
  });

  it('renders a down delta when the prior snapshot had more open reqs', () => {
    const pack = buildCommandCenterFactPack(context({
      requisitions: reqs,
      events,
      users,
      snapshots: [{ date: new Date(now() - 14 * DAY), reqCount: 9, candidateCount: 0, hireCount: 0, offerCount: 0 }],
    }));
    const row = pack.changes.deltas.find(d => d.label.includes('Open reqs'))!;
    expect(row.direction).toBe('down');
    expect(row.label).toContain('down 6');
  });

  it('ignores snapshots taken inside the window (they are not a prior period)', () => {
    const pack = buildCommandCenterFactPack(context({
      requisitions: reqs,
      events,
      users,
      snapshots: [{ date: new Date(now() - 1 * DAY), reqCount: 1, candidateCount: 0, hireCount: 0, offerCount: 0 }],
    }));
    expect(pack.changes.deltas.some(d => d.label.includes('vs prior period'))).toBe(false);
  });
});

describe('changes: hires come from the hire flag, not from a hire date alone', () => {
  const reqs = [req('R1', 'rec_1')];
  const users = [user('rec_1', UserRole.Recruiter)];
  const events = [evt('R1', 1)];

  it('excludes a candidate whose hire date is present but is not a hire', () => {
    const candidates = [
      cand('c_real', 'R1', { hired_at: new Date(now() - 2 * DAY), disposition: CandidateDisposition.Hired, is_hire: true } as any),
      // Offer rescinded: the ATS left the hire date behind.
      cand('c_rescinded', 'R1', { hired_at: new Date(now() - 2 * DAY), disposition: CandidateDisposition.Rejected, is_hire: false } as any),
    ];
    const pack = buildCommandCenterFactPack(context({ requisitions: reqs, candidates, events, users }));
    const hires = pack.changes.deltas.find(d => d.label.includes('new hire'));
    expect(hires).toBeDefined();
    expect(hires!.label).toBe('1 new hire closed');
  });
});

describe('what-if: the pipeline gap compares one cohort against itself', () => {
  const users = [user('rec_1', UserRole.Recruiter)];

  it('counts only hires made on the reqs that are open now', () => {
    const reqs = [req('R1', 'rec_1'), req('R2', 'rec_1'), req('CLOSED', 'rec_1', true)];
    // Five historic hires, all on a req that has since closed.
    const candidates = [
      ...Array.from({ length: 5 }, (_, i) =>
        cand(`c_old_${i}`, 'CLOSED', { hired_at: new Date(now() - 200 * DAY), disposition: CandidateDisposition.Hired, is_hire: true } as any)
      ),
      cand('c_live', 'R1'),
    ];
    const pack = buildCommandCenterFactPack(context({ requisitions: reqs, candidates, users }));
    const freeze = pack.whatif.scenario_previews.find(s => s.scenario_id === 'hiring_freeze');
    expect(freeze).toBeDefined();
    // 2 open reqs, 0 hires on them — not 2 - 5.
    expect(freeze!.deltas.some(d => d.label === '2 gap widens')).toBe(true);
    expect(freeze!.deltas.every(d => !d.label.includes('-'))).toBe(true);
  });
});

describe('weekly brief: a missing KPI value is a dash, and units are spaced', () => {
  const reqs = [req('R1', 'rec_1')];
  const users = [user('rec_1', UserRole.Recruiter)];

  function briefWithKpis(kpis: any[]): string {
    const pack = buildCommandCenterFactPack(context({ requisitions: reqs, users }));
    return generateWeeklyBrief({ ...pack, on_track: { ...pack.on_track, kpis } } as any, 'Test Org');
  }

  it('renders a null value as a dash with no unit glued to it', () => {
    const brief = briefWithKpis([
      { id: 'accept_rate', label: 'Accept Rate', value: null, target: 80, status: 'amber', unit: '%' },
    ]);
    expect(brief).toContain('| Accept Rate | — | 80% |');
    expect(brief).not.toContain('—%');
  });

  it('puts a space before a word unit', () => {
    const brief = briefWithKpis([
      { id: 'median_ttf', label: 'Median TTF', value: 63, target: 45, status: 'red', unit: 'days' },
    ]);
    expect(brief).toContain('| Median TTF | 63 days | 45 days |');
    expect(brief).not.toContain('63days');
    expect(brief).not.toContain('45days');
  });

  it('keeps a percent unit tight against the number', () => {
    const brief = briefWithKpis([
      { id: 'accept_rate', label: 'Accept Rate', value: 72, target: 80, status: 'amber', unit: '%' },
    ]);
    expect(brief).toContain('| Accept Rate | 72% | 80% |');
  });

  it('renders a unitless KPI with no trailing space', () => {
    const brief = briefWithKpis([
      { id: 'offers', label: 'Offers', value: 12, target: 0, status: 'green', unit: '' },
    ]);
    expect(brief).toContain('| Offers | 12 | — |');
  });
});
