import { measurePace, paceActions, paceLines, PACE_ALERT_STEPS } from '../paceService';
import { DEFAULT_CONFIG } from '../../types/config';
import { CandidateDisposition, CanonicalStage, EventType, RequisitionStatus } from '../../types/entities';

const NOW = new Date('2026-06-01T12:00:00Z');
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
const config = { ...DEFAULT_CONFIG, dataWindowDays: null } as any;

let seq = 0;
const ev = (candidate: string, req: string, to: string, at: Date) => ({
  event_id: `E${++seq}`, candidate_id: candidate, req_id: req, event_type: EventType.STAGE_CHANGE, from_stage: null, to_stage: to, event_at: at, actor_user_id: null, metadata: {},
});
const cand = (id: string, req: string, stage: string, extra: Record<string, unknown> = {}) => ({
  candidate_id: id, req_id: req, current_stage: stage, disposition: CandidateDisposition.Active, applied_at: day(60), hired_at: null, offer_accepted_at: null, ...extra,
});
const req = (id: string, extra: Record<string, unknown> = {}) => ({ req_id: id, req_title: `Role ${id}`, status: RequisitionStatus.Open, recruiter_id: 'rec-1', hiring_manager_id: 'hm-1', opened_at: day(90), ...extra });
const users = [{ user_id: 'rec-1', name: 'Rae Recruiter' }, { user_id: 'hm-1', name: 'Hal Manager' }] as any[];

/** Ten past hires who each spent 1..10 days at Screen: 9 in 10 moved on within 9 days. */
function pastHires() {
  const candidates: any[] = []; const events: any[] = [];
  for (let i = 1; i <= 10; i++) {
    const id = `H${i}`;
    candidates.push(cand(id, 'R0', 'HIRED', { disposition: CandidateDisposition.Hired, hired_at: day(100 - i), offer_accepted_at: day(100 - i) }));
    events.push(ev(id, 'R0', 'SCREEN', day(150)), ev(id, 'R0', 'HM_SCREEN', new Date(day(150).getTime() + i * 86_400_000)));
  }
  return { candidates, events };
}

describe('paceLines', () => {
  test('each step is how long 9 in 10 of the hires waited there, and only with enough hires measured', () => {
    const { candidates, events } = pastHires();
    const lines = paceLines(events as any, candidates as any, config, NOW);
    expect(lines.find(l => l.stage === CanonicalStage.SCREEN)).toEqual({ stage: CanonicalStage.SCREEN, days: 10, source: 'hires', hires: 10 });
    // Nobody's HM stay ended, so there is no line there and nobody is late against one.
    expect(lines.find(l => l.stage === CanonicalStage.HM_SCREEN)).toBeUndefined();
  });

  test("an admin's SLA wins over the hires' pace", () => {
    const { candidates, events } = pastHires();
    const withPolicy = { ...config, slaPolicies: [{ stage_key: 'SCREEN', sla_hours: 72, owner_type: 'RECRUITER', enabled: true, display_name: 'Recruiter Screen' }] };
    expect(paceLines(events as any, candidates as any, withPolicy, NOW).find(l => l.stage === CanonicalStage.SCREEN)).toMatchObject({ days: 3, source: 'policy' });
  });

  test('hires before the data window do not set the pace', () => {
    const { candidates, events } = pastHires();
    expect(paceLines(events as any, candidates as any, { ...config, dataWindowDays: 30 }, NOW)).toEqual([]);
  });
});

describe('measurePace and paceActions', () => {
  function world() {
    const { candidates, events } = pastHires();
    candidates.push(
      cand('A', 'R1', 'SCREEN'), cand('B', 'R1', 'SCREEN'), cand('C', 'R1', 'SCREEN'),
      cand('D', 'R2', 'APPLIED', { applied_at: day(40) }),
      cand('E', 'R1', 'SCREEN', { disposition: CandidateDisposition.Rejected }),
      cand('F', 'R1', 'HM_SCREEN'),
    );
    events.push(
      ev('A', 'R1', 'SCREEN', day(30)),
      // B went back to Screen recently: the latest entry counts.
      ev('B', 'R1', 'SCREEN', day(40)), ev('B', 'R1', 'HM_SCREEN', day(20)), ev('B', 'R1', 'SCREEN', day(2)),
      ev('C', 'R1', 'SCREEN', day(12)),
      ev('E', 'R1', 'SCREEN', day(50)),
    );
    return { requisitions: [req('R0', { status: RequisitionStatus.Closed }), req('R1'), req('R2')] as any[], candidates, events };
  }

  test('waits run from the latest entry into the current step, or the application for someone still at Applied; no start is unknown, never fresh', () => {
    const { requisitions, candidates, events } = world();
    const report = measurePace({ requisitions, candidates, events, config, now: NOW } as any);
    expect(report.behind.map(w => w.candidateId)).toEqual(['A', 'C']);
    expect(report.behind[0]).toMatchObject({ reqId: 'R1', stage: CanonicalStage.SCREEN, days: 30 });
    // F is at HM with no recorded entry; D is at Applied with no line to be late against.
    expect(report.unknownStart).toBe(1);
    expect(report.measured[CanonicalStage.APPLIED]).toBe(1);
  });

  test('one action per req and step, owned by whoever owns the step, opening its people; marking done holds until the people change', () => {
    const { requisitions, candidates, events } = world();
    const report = measurePace({ requisitions, candidates, events, config, now: NOW } as any);
    const [action, ...rest] = paceActions(report, requisitions, users);
    expect(rest).toHaveLength(0);
    expect(action).toMatchObject({ action_type: 'PACE_BEHIND', title: 'Waiting past pace at Recruiter Screen', req_id: 'R1', owner_type: 'RECRUITER', owner_id: 'rec-1', priority: 'P1', candidate_ids: ['A', 'C'] });
    expect(action.evidence.short_reason).toBe('2 people have waited longer than 9 in 10 of your hires did (10 days); longest 30 days');
    expect(paceActions(report, requisitions, users)[0].action_id).toBe(action.action_id);
    const fewer = { ...report, behind: report.behind.slice(0, 1) };
    expect(paceActions(fewer, requisitions, users)[0].action_id).not.toBe(action.action_id);
  });

  test('someone a named action already covers is left to it', () => {
    const { requisitions, candidates, events } = world();
    const report = measurePace({ requisitions, candidates, events, config, now: NOW } as any);
    const [action] = paceActions(report, requisitions, users, new Set(['A']));
    expect(action.candidate_ids).toEqual(['C']);
    expect(paceActions(report, requisitions, users, new Set(['A', 'C']))).toEqual([]);
  });

  test('Applied and Offer are measured but raise no alert', () => {
    expect(PACE_ALERT_STEPS).not.toContain(CanonicalStage.APPLIED);
    expect(PACE_ALERT_STEPS).not.toContain(CanonicalStage.OFFER);
    const report = { asOf: NOW, lines: [{ stage: CanonicalStage.APPLIED, days: 8, source: 'hires' as const, hires: 9 }], behind: [{ candidateId: 'D', reqId: 'R2', stage: CanonicalStage.APPLIED, since: day(40), days: 40 }], measured: {}, unknownStart: 0 };
    expect(paceActions(report, world().requisitions, users)).toEqual([]);
    expect(paceActions(undefined, [], users)).toEqual([]);
  });
});

describe('the current stay, measured as the pace lines are', () => {
  const held = (candidate: string, req: string, to: string, at: Date) => ({ ...ev(candidate, req, to, at), event_type: EventType.INTERVIEW_COMPLETED });
  const run = (candidates: any[], events: any[]) => {
    const past = pastHires();
    return measurePace({ requisitions: [req('R0', { status: RequisitionStatus.Closed }), req('R1')] as any, candidates: [...past.candidates, ...candidates], events: [...past.events, ...events] as any, config, now: NOW });
  };

  test('an interview held or a scorecard filed inside the stay does not restart it', () => {
    // At Screen since 20 days ago; an interview held there 2 days ago. The line is 10 days.
    const report = run([cand('W', 'R1', 'SCREEN')], [ev('W', 'R1', 'SCREEN', day(20)), held('W', 'R1', 'SCREEN', day(2))]);
    expect(report.behind.map(w => [w.candidateId, w.days])).toEqual([['W', 20]]);
  });

  test('a move back into the step starts a new stay', () => {
    // Screen 30 days ago, HM screen 25 days ago, back at Screen 3 days ago: 3 days in, not 30.
    const report = run([cand('M', 'R1', 'SCREEN')], [ev('M', 'R1', 'SCREEN', day(30)), ev('M', 'R1', 'HM_SCREEN', day(25)), ev('M', 'R1', 'SCREEN', day(3))]);
    expect(report.behind.map(w => w.candidateId)).not.toContain('M');
    expect(report.measured[CanonicalStage.SCREEN]).toBe(1);
  });

  test('two raw stages that map to one step are one stay', () => {
    // "Phone Screen" then "Recruiter Screen", both mapped to SCREEN: the stay starts at the first.
    const mapped = { ...config, stageMapping: { ...config.stageMapping, mappings: [
      { atsStage: 'Phone Screen', canonicalStage: CanonicalStage.SCREEN }, { atsStage: 'Recruiter Screen', canonicalStage: CanonicalStage.SCREEN },
    ] } };
    const past = pastHires();
    const report = measurePace({
      requisitions: [req('R0', { status: RequisitionStatus.Closed }), req('R1')] as any,
      candidates: [...past.candidates, cand('P', 'R1', 'Recruiter Screen')] as any,
      events: [...past.events, ev('P', 'R1', 'Phone Screen', day(18)), ev('P', 'R1', 'Recruiter Screen', day(4))] as any,
      config: mapped, now: NOW,
    });
    expect(report.behind.map(w => [w.candidateId, w.days])).toEqual([['P', 18]]);
  });

  test('a stay that a later entry closed has no recorded start: unknown, never stretched back', () => {
    // U: at Screen since 30 days ago, screened 6 days ago, rejected 5 days ago, then unrejected:
    // the row is active at Screen but nothing records when this stay began.
    // L: Screen 30 and 25 days ago, the HM interview 2 days ago, the row still at Screen.
    const rejected = (candidate: string, req: string, at: Date) => ({ ...ev(candidate, req, 'REJECTED', at), event_type: EventType.REJECTION_SENT });
    const report = run([cand('U', 'R1', 'SCREEN'), cand('L', 'R1', 'SCREEN')], [
      ev('U', 'R1', 'SCREEN', day(30)), held('U', 'R1', 'SCREEN', day(6)), rejected('U', 'R1', day(5)),
      ev('L', 'R1', 'SCREEN', day(30)), ev('L', 'R1', 'SCREEN', day(25)), held('L', 'R1', 'HM_SCREEN', day(2)),
    ]);
    expect(report.behind).toEqual([]);
    expect(report.unknownStart).toBe(2);
    expect(report.measured[CanonicalStage.SCREEN]).toBeUndefined();
  });

  test('someone back at Applied after a later step is unknown, not dated from the application', () => {
    const report = run([cand('Q', 'R1', 'APPLIED')], [ev('Q', 'R1', 'APPLIED', day(30)), ev('Q', 'R1', 'SCREEN', day(10))]);
    expect(report.unknownStart).toBe(1);
    expect(report.measured[CanonicalStage.APPLIED]).toBeUndefined();
  });
});
