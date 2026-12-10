// Recruiter detail, "Weighted hires per open req" chart: every credited hire
// weighs what the Weighted hires tile weighs it.
//
// Regression. The chart took its weights from the recruiter's summary, which
// carries complexity scores only for the reqs they OWN. A hire credited to
// them on another recruiter's req (Greenhouse credited_to) fell back to 1 in
// the chart and the Weighted hires drill-down while the tile weighed it by that
// req's complexity: 1.0 against 1.5 here.

import { calculateRecruiterSummaries } from '../../../services/metricsEngine';
import { DEFAULT_CONFIG } from '../../../types/config';
import {
  Candidate,
  CandidateDisposition,
  CanonicalStage,
  MetricFilters,
  Requisition,
  RequisitionStatus,
  User,
} from '../../../types';
import { calculateWeeklyActivity, chartComplexityWeights } from '../RecruiterDetailTabV2';

// The services barrel and the dashboard context can't be loaded in Jest
// (import.meta.url in the worker loaders); these helpers use neither.
jest.mock('../../../services', () => ({ exportReqListCSV: jest.fn() }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

const START = new Date('2026-01-05T00:00:00Z');
const END = new Date('2026-03-29T23:59:59.999Z');
const FILTERS: MetricFilters = {
  dateRange: { startDate: START, endDate: END },
  useWeighted: false,
  normalizeByLoad: false,
};

function req(overrides: Partial<Requisition> & { req_id: string; recruiter_id: string }): Requisition {
  return {
    req_title: 'Engineer',
    hiring_manager_id: 'hm-1',
    status: RequisitionStatus.Open,
    function: 'Engineering',
    job_family: 'Software',
    level: 'IC3',
    location_region: 'NA',
    location_type: 'Remote',
    opened_at: new Date('2025-10-01T00:00:00Z'),
    closed_at: null,
    ...overrides,
  } as Requisition;
}

// rec-a owns a plain req (IC3, weight 1.0); rec-b owns a senior one (IC5, 1.5).
const REQUISITIONS = [
  req({ req_id: 'REQ-A', recruiter_id: 'rec-a' }),
  req({ req_id: 'REQ-B', recruiter_id: 'rec-b', level: 'IC5' }),
];

// The ATS credits rec-a with a hire on rec-b's req.
const HIRE = {
  candidate_id: 'c-credited',
  name: null,
  req_id: 'REQ-B',
  source: 'Referral',
  applied_at: new Date('2025-12-01T00:00:00Z'),
  first_contacted_at: null,
  current_stage: CanonicalStage.HIRED,
  current_stage_entered_at: null,
  attributed_recruiter_id: 'rec-a',
  disposition: CandidateDisposition.Hired,
  is_hire: true,
  hired_at: new Date('2026-02-11T15:00:00Z'),
  offer_extended_at: null,
  offer_accepted_at: null,
} as unknown as Candidate;

const USERS = [
  { user_id: 'rec-a', name: 'rec-a', role: 'recruiter', team: null, recruiter_status: 'active' },
  { user_id: 'rec-b', name: 'rec-b', role: 'recruiter', team: null, recruiter_status: 'active' },
] as User[];

describe('Recruiter detail chart weights', () => {
  it('weighs a hire credited on another recruiter\'s req as the Weighted hires tile does', () => {
    const complexity = chartComplexityWeights(REQUISITIONS, [], DEFAULT_CONFIG);
    const engineScores = new Map(Array.from(complexity.entries()).map(([id, s]) => [id, s.totalScore]));
    const summary = calculateRecruiterSummaries(
      REQUISITIONS, [HIRE], [], [], USERS, FILTERS, DEFAULT_CONFIG, engineScores, new Map(),
    ).find(s => s.recruiterId === 'rec-a')!;

    // The tile: the credited hire at REQ-B's complexity.
    expect(summary.weighted.weightedHires).toBeCloseTo(1.5, 10);
    // Precondition for the regression: the summary carries no score for a req
    // rec-a does not own, which is what made the chart fall back to 1.
    expect(summary.weighted.complexityScores.map(cs => cs.reqId)).toEqual(['REQ-A']);

    const weeks = calculateWeeklyActivity(
      DEFAULT_CONFIG.stageMapping,
      REQUISITIONS.filter(r => r.recruiter_id === 'rec-a'),
      [HIRE],
      [],
      complexity,
      FILTERS.dateRange,
    );
    const charted = weeks.reduce((sum, w) => sum + w.weightedHires, 0);
    expect(charted).toBeCloseTo(summary.weighted.weightedHires, 10);

    // Each week keeps the rows behind its counts: the hire and the weight it
    // added, and the reqs open that week, so a chart point opens what it counted.
    const hireWeek = weeks.find(w => w.hires > 0)!;
    expect(hireWeek.hireIds).toEqual(['c-credited']);
    expect(hireWeek.hireWeights[0]).toBeCloseTo(1.5, 10);
    for (const w of weeks) {
      expect(w.openReqIds).toHaveLength(w.openReqCount);
      expect(w.screenRefs).toHaveLength(w.screens);
      expect(w.submittalRefs).toHaveLength(w.submittals);
    }
    expect(hireWeek.openReqIds).toEqual(['REQ-A']);
  });

  it('draws Screens held from the Screen yield tile\'s screens, so the bars add up to the tile', () => {
    // A screen held is the engine's (booked and held, or recorded by
    // scorecard alone); a SCREEN_COMPLETED among the cohort's events is not
    // counted again here, and a screen with no date is in no week.
    const refs = [
      { candidateId: 'c-1', at: new Date('2026-01-14T15:00:00Z'), reason: 'Recorded interviewer · 30 min booked slot', eventId: 'c-1|SCREEN' },
      { candidateId: 'c-2', at: new Date('2026-01-15T12:00:00Z'), reason: 'Recorded interviewer · est. 15 min, own median of 4 booked screens', eventId: 'c-2|SCREEN' },
      { candidateId: 'c-3', at: new Date('2026-02-17T12:00:00Z'), reason: 'Recorded interviewer · length unknown', eventId: 'c-3|SCREEN' },
    ];
    const completed = { event_id: 'e-1', candidate_id: 'c-9', req_id: 'REQ-A', event_type: 'SCREEN_COMPLETED', from_stage: null, to_stage: 'SCREEN', actor_user_id: 'rec-a', event_at: new Date('2026-01-14T15:00:00Z'), metadata_json: null } as any;
    const weeks = calculateWeeklyActivity(DEFAULT_CONFIG.stageMapping, REQUISITIONS, [], [completed], undefined, FILTERS.dateRange, refs);
    expect(weeks.reduce((n, w) => n + w.screens, 0)).toBe(3);
    const busy = weeks.find(w => w.screens === 2)!;
    expect(busy.screenRefs.map(r => r.candidateId)).toEqual(['c-1', 'c-2']);
    expect(busy.screenRefs[1].reason).toContain('est. 15 min');
    // No refs, no screens: the cohort's events are never re-read as screens.
    expect(calculateWeeklyActivity(DEFAULT_CONFIG.stageMapping, REQUISITIONS, [], [completed], undefined, FILTERS.dateRange)
      .reduce((n, w) => n + w.screens, 0)).toBe(0);
  });

  it('computes each req\'s weight the way the metrics run does', () => {
    const weights = chartComplexityWeights(REQUISITIONS, [], DEFAULT_CONFIG);
    expect(weights.get('REQ-A')?.totalScore).toBeCloseTo(1.0, 10);
    expect(weights.get('REQ-B')?.totalScore).toBeCloseTo(1.5, 10);
  });

  it('counts each candidate once, at their first entry to HM screen, however many events carry that stage', () => {
    // An ATS pull records the interview, the offer and the hire as their own
    // events, several of them carrying HM_SCREEN as the stage entered.
    const ev = (id: string, cand: string, type: string, at: string) => ({ event_id: id, candidate_id: cand, req_id: 'REQ-A', event_type: type, from_stage: null, to_stage: 'HM_SCREEN', actor_user_id: null, event_at: new Date(at), metadata_json: null }) as any;
    const events = [
      ev('e1', 'c-1', 'STAGE_CHANGE', '2026-01-14T10:00:00Z'),
      ev('e2', 'c-1', 'INTERVIEW_COMPLETED', '2026-01-14T15:00:00Z'),
      ev('e3', 'c-1', 'INTERVIEW_COMPLETED', '2026-01-21T15:00:00Z'),
      ev('e4', 'c-2', 'STAGE_CHANGE', '2026-01-22T10:00:00Z'),
    ];
    const weeks = calculateWeeklyActivity(DEFAULT_CONFIG.stageMapping, REQUISITIONS, [], events, undefined, FILTERS.dateRange);
    expect(weeks.reduce((n, w) => n + w.submittals, 0)).toBe(2);
    expect(weeks.flatMap(w => w.submittalRefs.map(r => r.candidateId)).sort()).toEqual(['c-1', 'c-2']);
  });
});
