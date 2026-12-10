/**
 * A scorecard is owed only while the application is open (owner, 2026-09-30:
 * "it's not something I'm going to be chasing down after the candidate was
 * already dispositioned"). The case it came from: a five-sitting final panel
 * on one Greenhouse step, two cards filed that evening, three never, and the
 * candidate rejected five days later. HM friction's "Waiting right now", HM
 * pending feedback (risk flags, stall reason, pending actions) and HM latency's
 * open items all stop counting the three missing cards once he is rejected,
 * and a missing card says which sitting and whose card it is.
 */
import { calculateHMFrictionMetrics } from '../complexityScoring';
import { buildHMFactTables } from '../hmFactTables';
import { buildHMReqRollups, calculateHMLatencyMetrics, findPendingFeedback, openApplicationTest } from '../hmMetricsEngine';
import { isOpenApplication } from '../enrichment/selectors';
import { DEFAULT_HM_RULES, RISK_FLAG_DEFINITIONS } from '../../config/hmRules';
import { req, cand, interview, card, CONFIG, MAPPING, USERS, ASOF } from '../__fixtures__/productivityFixtures';
import { CandidateDisposition, CanonicalStage, EventType, UserRole } from '../../types/entities';
import type { Candidate, Event, User } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';

const panelists = ['pan-1', 'pan-2', 'pan-3', 'pan-4', 'pan-5'];
const users: User[] = [
  ...USERS,
  ...panelists.map((id, i) => ({ user_id: id, name: `Panelist ${i + 1}`, role: UserRole.HiringManager, team: 'Eng', manager_user_id: null, email: null }) as User),
];
const role = req({ req_id: 'r1', recruiter_id: 'rec-1', hiring_manager_id: 'hm-1' });
const jul = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 6, day, hour, minute));

// Five sittings of one step, one panelist each, named as Greenhouse names them.
const sittings: Event[] = panelists.map((id, i) => {
  const e = interview(`final-${i}`, 'ashraf', 'r1', 'FINAL', jul(22, 20 + i, 30), { step: 202, interviewers: [id] });
  return { ...e, metadata_json: JSON.stringify({ ...JSON.parse(e.metadata_json ?? '{}'), interview_name: 'Final Panel Interview - Controls' }) };
});
// Panelists 1 and 2 filed that evening; 3, 4 and 5 never did.
const cards: Event[] = [card('card-1', 'ashraf', 'r1', jul(22, 21, 5), 'pan-1', 202), card('card-2', 'ashraf', 'r1', jul(22, 21, 42), 'pan-2', 202)];
const rejection: Event = { ...cards[0], event_id: 'rejected', event_type: EventType.REJECTION_SENT, to_stage: 'REJECTED', event_at: jul(27, 16, 56), metadata_json: null };
const events = [...sittings, ...cards, rejection];

const rejected = cand({ candidate_id: 'ashraf', req_id: 'r1', current_stage: CanonicalStage.FINAL, disposition: CandidateDisposition.Rejected, rejected_at: jul(27, 16, 56) });
const active = cand({ candidate_id: 'ashraf', req_id: 'r1', current_stage: CanonicalStage.FINAL });
const RANGE: MetricFilters = { dateRange: { startDate: new Date(2026, 6, 1), endDate: ASOF }, useWeighted: false, normalizeByLoad: false };

const friction = (candidates?: Candidate[]) =>
  calculateHMFrictionMetrics([role], events, users, RANGE, CONFIG, candidates).find(f => f.hmId === 'hm-1')!;
const tablesFor = (candidate: Candidate) => buildHMFactTables([role], [candidate], events, users, MAPPING, ASOF);

describe('isOpenApplication', () => {
  it('is open while the disposition is Active (or not recorded) and nobody was hired', () => {
    expect(isOpenApplication({ disposition: CandidateDisposition.Active, hired_at: null })).toBe(true);
    expect(isOpenApplication({ disposition: undefined as unknown as CandidateDisposition, hired_at: null })).toBe(true);
    for (const disposition of [CandidateDisposition.Rejected, CandidateDisposition.Withdrawn, CandidateDisposition.Hired]) {
      expect(isOpenApplication({ disposition, hired_at: null })).toBe(false);
    }
    expect(isOpenApplication({ disposition: CandidateDisposition.Active, hired_at: ASOF })).toBe(false);
  });
});

describe('HM friction: waiting right now', () => {
  it('lists the three missing cards while he is in process, each naming its sitting and panelist', () => {
    const waits = friction([active]).evidence!.missingFeedback;
    expect(waits).toHaveLength(3);
    expect(waits.map(w => w.interviewerIds)).toEqual([['pan-3'], ['pan-4'], ['pan-5']]);
    expect(waits.every(w => w.interviewName === 'Final Panel Interview - Controls')).toBe(true);
  });

  it('lists none once he is rejected', () => {
    const hm = friction([rejected]);
    expect(hm.evidence!.missingFeedback).toEqual([]);
    // Nor is he waiting on a decision: the rejection is it.
    expect(hm.evidence!.openDecisions).toEqual([]);
  });

  it('still counts every card that was filed, rejected or not', () => {
    expect(friction([rejected]).evidence!.feedbackWaits).toHaveLength(2);
    expect(friction([active]).evidence!.feedbackWaits).toHaveLength(2);
  });

  it('treats an application as open when no candidates are given (older callers)', () => {
    expect(friction().evidence!.missingFeedback).toHaveLength(3);
  });
});

describe('HM pending feedback and latency', () => {
  it('owes nothing on a rejected application: no backlog flag, no pending card, no open latency item', () => {
    const tables = tablesFor(rejected);
    expect(findPendingFeedback('r1', tables.eventFacts, ASOF, DEFAULT_HM_RULES, tables.scorecardAnswers, openApplicationTest(tables.candidateFacts))).toEqual([]);
    expect(calculateHMLatencyMetrics('hm-1', tables, users).feedbackLatency.openItems).toBe(0);
    const [rollup] = buildHMReqRollups(tables, users);
    expect(rollup.riskFlags.map(f => f.code)).not.toContain(RISK_FLAG_DEFINITIONS.FEEDBACK_BACKLOG.code);
  });

  it('owes the three cards while he is in process', () => {
    const tables = tablesFor(active);
    expect(findPendingFeedback('r1', tables.eventFacts, ASOF, DEFAULT_HM_RULES, tables.scorecardAnswers, openApplicationTest(tables.candidateFacts))).toHaveLength(3);
    expect(calculateHMLatencyMetrics('hm-1', tables, users).feedbackLatency.openItems).toBe(3);
    const [rollup] = buildHMReqRollups(tables, users);
    expect(rollup.riskFlags.map(f => f.code)).toContain(RISK_FLAG_DEFINITIONS.FEEDBACK_BACKLOG.code);
  });
});
