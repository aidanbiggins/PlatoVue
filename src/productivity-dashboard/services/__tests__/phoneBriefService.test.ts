import { buildPhoneBrief, phonePersonName } from '../phoneBriefService';
import type { OpenReqRow } from '../openReqStatusService';
import type { ApplicationJourney, ReqPipelineEvidence, StageEvidence } from '../openReqPipelineEvidence';
import { PIPELINE_STAGES, type PipelineStage } from '../openReqStageVisibility';
import { DEFAULT_CONFIG } from '../../types/config';
import { CandidateDisposition, CanonicalStage, RequisitionStatus } from '../../types/entities';
import type { Candidate, Requisition, User } from '../../types/entities';
import type { ScorecardChaseRow } from '../../types/recruiterProductivityTypes';

const req = (id: string, overrides: Partial<Requisition> = {}): Requisition => ({ req_id: id, req_title: `Role ${id}`, status: RequisitionStatus.Open, recruiter_id: 'gh-recruiter-1', hiring_manager_id: 'gh-hm-2', ...overrides } as Requisition);
const row = (requisition: Requisition, condition: OpenReqRow['condition'] = 'Needs attention'): OpenReqRow => ({ req: requisition, openings: [], remaining: 1, capacityKnown: true, applications: [], stages: [], lastMovement: null, lastActivity: null, movementBusinessDays: null, signals: [], condition, managerIds: [requisition.hiring_manager_id || ''], ownershipVerified: true });
/** A journey; its votes follow its feedback unless given (a yes is every filed scorecard yes). */
const VOTES = { positive: { yes: 1, no: 0 }, negative: { yes: 0, no: 1 }, mixed: { yes: 1, no: 1 }, none: { yes: 0, no: 0 } } as const;
const journey = (id: string, reqId: string, stage: PipelineStage, overrides: Partial<ApplicationJourney> = {}): ApplicationJourney => ({
  votes: VOTES[overrides.feedback ?? 'none'],
  candidate: { candidate_id: id, req_id: reqId, disposition: CandidateDisposition.Active, current_stage: stage } as Candidate,
  current: stage, active: true, reached: new Map(), ageDays: 4, stageEnteredAt: null, observedAgeDays: 4, offerAgeDays: null, nextInterview: null,
  acceptedAt: null, plannedStart: null, outcomes: new Map(), feedback: 'none', stageBaseline: { medianDays: 6, sampleSize: 40, cohort: 'company' },
  offerChance: null, ...overrides,
});
/** One role's evidence: `stale` lists the journeys the stale rule flagged. */
function evidence(current: ApplicationJourney[], stale: ApplicationJourney[] = []): ReqPipelineEvidence {
  const stages: StageEvidence[] = [...PIPELINE_STAGES, { key: 'Other' as const, label: 'Unmapped' }].map(stage => {
    const here = current.filter(item => item.current === stage.key);
    return { key: stage.key, label: stage.label, current: here, ever: here, recent: [], stale: stale.filter(item => item.current === stage.key), assessed: here.filter(item => item.ageDays !== null && item.stageBaseline).length, scheduled: 0, resolved: [], passed: 0, expected: null };
  });
  return { stages, accepted: [], upcomingStarts: [], staleRatio: 1.5 };
}
const users = [
  { user_id: 'gh-recruiter-1', name: 'Riley Recruiter', email: 'riley@example.com' },
  { user_id: 'gh-hm-2', name: 'Harper Manager', email: 'harper@example.com' },
  { user_id: 'gh-hm-9', name: 'Ivan Interviewer', email: 'ivan@example.com' },
] as User[];
const card = (candidateId: string, reqId: string, interviewerId: string, daysWaiting: number): ScorecardChaseRow => ({ candidateId, reqId, eventId: `e-${candidateId}-${interviewerId}`, stage: 'ONSITE', interviewAt: 0, daysWaiting, interviewerId, interviewName: 'Onsite', chaserId: 'gh-recruiter-1' });

describe('buildPhoneBrief', () => {
  const role = req('r1');
  const onTime = journey('on-time', 'r1', CanonicalStage.ONSITE, { feedback: 'positive', votes: { yes: 3, no: 0 }, ageDays: 5, offerChance: { rate: 0.4, total: 60, passed: 23, cohort: 'company', feedback: true, key: 'k' } });
  const likelier = journey('likelier', 'r1', CanonicalStage.FINAL, { feedback: 'positive', votes: { yes: 4, no: 0 }, ageDays: 2, offerChance: { rate: 0.7, total: 60, passed: 41, cohort: 'company', feedback: true, key: 'k' } });
  const stuck = journey('stuck', 'r1', CanonicalStage.ONSITE, { feedback: 'positive', votes: { yes: 2, no: 0 }, ageDays: 19 });
  const stuckNo = journey('stuck-no', 'r1', CanonicalStage.ONSITE, { feedback: 'mixed', votes: { yes: 1, no: 1 }, ageDays: 12 });
  const untimed = journey('untimed', 'r1', CanonicalStage.ONSITE, { feedback: 'positive', ageDays: null });
  const booked = journey('booked', 'r1', CanonicalStage.FINAL, { feedback: 'positive', ageDays: null, nextInterview: { at: new Date('2026-11-02'), stage: CanonicalStage.FINAL } });
  const atScreen = journey('screen', 'r1', CanonicalStage.SCREEN, { feedback: 'positive', ageDays: 12 });
  const parkedYes = journey('parked', 'r1', CanonicalStage.ONSITE, { feedback: 'positive', ageDays: 45 });
  const offerParked = journey('offer-parked', 'r1', CanonicalStage.OFFER, { feedback: 'positive', ageDays: 60 });
  const offerStage = journey('offer', 'r1', CanonicalStage.OFFER, { feedback: 'positive' });
  const offerSent = journey('offer-sent', 'r1', CanonicalStage.OFFER, { candidate: { candidate_id: 'offer-sent', req_id: 'r1', disposition: CandidateDisposition.Active, current_stage: CanonicalStage.OFFER, offer_extended_at: new Date('2026-10-20') } as Candidate });
  const negative = journey('negative', 'r1', CanonicalStage.ONSITE, { feedback: 'negative', ageDays: 2 });
  const all = [onTime, likelier, stuck, stuckNo, untimed, booked, atScreen, offerStage, offerSent, negative, parkedYes, offerParked];
  const base = { config: DEFAULT_CONFIG, requisitions: [role], users };

  it('splits the late-stage yeses by time: on their way, waiting too long, parked, and not timed', () => {
    const brief = buildPhoneBrief({ ...base, rows: [row(role)], evidenceFor: () => evidence(all, [stuck, stuckNo, atScreen, parkedYes]), owedScorecards: [] });
    // Offer stage with nothing sent first, then the likeliest offer.
    expect(brief.closeToOffer.map(item => item.candidate.candidate_id)).toEqual(['offer', 'likelier', 'on-time', 'booked']);
    expect(brief.closeToOfferUntimed.map(item => item.candidate.candidate_id)).toEqual(['untimed']);
    // The latest stage first: onsite before the recruiter screen.
    expect(brief.stuckAfterYes.map(item => item.candidate.candidate_id)).toEqual(['stuck', 'screen']);
    expect(brief.waiting.map(item => item.candidate.candidate_id)).toEqual(['stuck', 'stuck-no', 'screen']);
    // 30 days or more with nothing booked is parked, not a nudge: an Offer-stage one first (the later stage).
    expect(brief.parked.map(item => item.candidate.candidate_id)).toEqual(['offer-parked', 'parked']);
    const stuckItem = brief.stuckAfterYes.find(item => item.candidate.candidate_id === 'stuck')!;
    expect(stuckItem).toMatchObject({ ageDays: 19, usualDays: 6, lineDays: 9, owner: { id: 'gh-hm-2', kind: 'HM' }, votes: { yes: 2, no: 0 } });
    expect(brief.stuckAfterYes.find(item => item.candidate.candidate_id === 'screen')!.owner).toEqual({ id: 'gh-recruiter-1', kind: 'RECRUITER' });
    expect(brief.timing).toEqual({ current: 9, assessed: 7 });
  });

  it('decides parked first: 30+ days with nothing booked is parked whatever the stage\'s usual time, or whether it has one', () => {
    const noUsual = journey('no-usual', 'r1', CanonicalStage.FINAL, { feedback: 'positive', ageDays: 200, stageBaseline: null });
    const underLine = journey('under-line', 'r1', CanonicalStage.ONSITE, { feedback: 'positive', ageDays: 40, stageBaseline: { medianDays: 30, sampleSize: 40, cohort: 'company' } });
    const bookedOld = journey('booked-old', 'r1', CanonicalStage.ONSITE, { feedback: 'positive', ageDays: 50, nextInterview: { at: new Date('2026-11-03'), stage: CanonicalStage.ONSITE } });
    const brief = buildPhoneBrief({ ...base, rows: [row(role)], evidenceFor: () => evidence([noUsual, underLine, bookedOld], []), owedScorecards: [] });
    expect(brief.parked.map(item => item.candidate.candidate_id).sort()).toEqual(['no-usual', 'under-line']);
    // Booked is in flight, however long the wait.
    expect(brief.closeToOffer.map(item => item.candidate.candidate_id)).toEqual(['booked-old']);
    expect(brief.closeToOfferUntimed).toEqual([]);
  });

  it('calls a yes only when every filed scorecard says yes, at any stage', () => {
    const laterNo = journey('later-no', 'r1', CanonicalStage.HM_SCREEN, { feedback: 'positive', votes: { yes: 2, no: 1 }, ageDays: 9 });
    const brief = buildPhoneBrief({ ...base, rows: [row(role)], evidenceFor: () => evidence([laterNo], [laterNo]), owedScorecards: [] });
    expect(brief.waiting).toHaveLength(1);
    expect(brief.stuckAfterYes).toEqual([]);
  });

  it('leaves paused roles and review queues out of every list', () => {
    const paused = req('paused');
    const queue = req('queue');
    const config = { ...DEFAULT_CONFIG, requisitionPurposes: { queue: 'review_queue' as const } };
    const brief = buildPhoneBrief({ ...base, config, requisitions: [paused, queue], rows: [row(paused, 'Paused'), row(queue)], evidenceFor: target => evidence([journey(`x-${target.req.req_id}`, target.req.req_id, CanonicalStage.ONSITE, { feedback: 'positive', ageDays: 20 })], []), owedScorecards: [card('x', 'queue', 'gh-hm-9', 4)] });
    expect(brief.closeToOffer).toEqual([]);
    expect(brief.stuckAfterYes).toEqual([]);
    expect(brief.people).toEqual([]);
    // A paused role is not an open role here, as on Open Req Status.
    expect(brief.roles).toEqual([]);
  });

  it('names each wait under whose move it is and each owed card under who owes it, one person per Greenhouse pair', () => {
    const brief = buildPhoneBrief({ ...base, rows: [row(role)], evidenceFor: () => evidence(all, [stuck, stuckNo, atScreen, parkedYes]),
      owedScorecards: [card('negative', 'r1', 'gh-hm-2', 3), card('on-time', 'r1', 'gh-hm-9', 5), card('elsewhere', 'other-role', 'gh-hm-9', 9)] });
    const summary = brief.people.map(person => ({ name: phonePersonName(person, new Map(users.map(user => [user.user_id, user]))), roles: person.roles, waiting: person.waiting.length, afterYes: person.waitingAfterYes, cards: person.scorecards.length, oldest: person.oldestDays }));
    expect(summary).toEqual([
      // The hiring manager owns the onsite waits and owes a card of their own.
      { name: 'Harper Manager', roles: ['HM', 'INTERVIEWER'], waiting: 2, afterYes: 1, cards: 1, oldest: 19 },
      { name: 'Riley Recruiter', roles: ['RECRUITER'], waiting: 1, afterYes: 1, cards: 0, oldest: 12 },
      // A card on a role outside the filters is not counted.
      { name: 'Ivan Interviewer', roles: ['INTERVIEWER'], waiting: 0, afterYes: 0, cards: 1, oldest: 5 },
    ]);
  });

  it('skips owners who left or are placeholders', () => {
    const departed = [...users.filter(user => user.user_id !== 'gh-hm-2'), { user_id: 'gh-hm-2', name: 'Harper Manager', recruiter_status: 'disabled' } as User];
    const brief = buildPhoneBrief({ ...base, users: departed, rows: [row(role)], evidenceFor: () => evidence(all, [stuck]), owedScorecards: [] });
    expect(brief.stuckAfterYes).toHaveLength(1);
    expect(brief.people).toEqual([]);
  });

  it('puts roles needing attention first, then the ones with the most waiting', () => {
    const calm = req('calm', { req_title: 'Calm role' });
    const busy = req('busy', { req_title: 'Busy role' });
    const brief = buildPhoneBrief({ ...base, requisitions: [calm, busy, role], rows: [row(calm, 'Unable to assess'), row(role), row(busy)],
      evidenceFor: target => {
        if (target.req.req_id !== 'busy') return evidence([], []);
        const waits = [stuck, stuckNo].map(item => ({ ...item, candidate: { ...item.candidate, req_id: 'busy' } }));
        return evidence(waits, waits);
      }, owedScorecards: null });
    expect(brief.roles.map(item => [item.row.req.req_id, item.waiting.length])).toEqual([['busy', 2], ['r1', 0], ['calm', 0]]);
  });
});
