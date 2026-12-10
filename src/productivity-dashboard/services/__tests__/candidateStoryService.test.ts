/**
 * One application's story from the rows the app holds: its own events only,
 * a timeline of the stages it entered (one step per run, dated by the run's
 * first record, days to the next move), stages with no recorded move dated by
 * the application's own column, broken date pairs left off and named, the
 * current stage's entry by the Open Req rule, how it ended, its offer, where
 * the brief lists it, and the same person's other applications.
 */
import { CandidateDisposition, CanonicalStage, EventType, RequisitionStatus, type Candidate, type Event, type Requisition, type User } from '../../types/entities';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  applicationEvents, applicationOutcome, briefPlaceOf, buildCandidateTimeline, currentStageEntry, isClosedOutcome, journeyOf, offerFacts, otherApplications, phoneItemOf,
} from '../candidateStoryService';
import type { PhoneBrief, PhoneCandidate } from '../phoneBriefService';
import type { OpenReqRow } from '../openReqStatusService';
import type { ApplicationJourney, ReqPipelineEvidence } from '../openReqPipelineEvidence';

const mapping = DEFAULT_CONFIG.stageMapping;
const d = (iso: string) => new Date(`${iso}T12:00:00Z`);
const cutoff = d('2026-11-01');

const req = { req_id: 'gh-job-1', req_title: 'Build Engineer', status: RequisitionStatus.Open, recruiter_id: 'rec-1', hiring_manager_id: 'gh-hm-8', opened_at: d('2026-08-01') } as Requisition;
const app = (extra: Partial<Candidate> = {}): Candidate => ({
  candidate_id: 'gh-app-1', req_id: 'gh-job-1', source: 'Referral', applied_at: d('2026-09-01'), first_contacted_at: null,
  current_stage: 'ONSITE', current_stage_entered_at: null, disposition: CandidateDisposition.Active, hired_at: null,
  offer_extended_at: null, offer_accepted_at: null, ...extra,
} as Candidate);
let seq = 0;
const ev = (type: EventType, toStage: string | null, at: string, extra: Partial<Event> = {}): Event => ({
  event_id: `e-${++seq}`, candidate_id: 'gh-app-1', req_id: 'gh-job-1', event_type: type, from_stage: null, to_stage: toStage,
  actor_user_id: 'rec-1', event_at: d(at), metadata_json: null, ...extra,
});

describe('applicationEvents', () => {
  it('keeps only this application\'s events on its own role', () => {
    const mine = ev(EventType.STAGE_CHANGE, 'SCREEN', '2026-09-03');
    const otherRole = ev(EventType.STAGE_CHANGE, 'SCREEN', '2026-09-03', { req_id: 'gh-job-2' });
    const other = ev(EventType.STAGE_CHANGE, 'SCREEN', '2026-09-03', { candidate_id: 'gh-app-2' });
    expect(applicationEvents([mine, otherRole, other], app())).toEqual([mine]);
  });
});

describe('buildCandidateTimeline', () => {
  it('lists each stage once per run, dated by the run\'s first record, with calendar days to the next move', () => {
    const events = [
      ev(EventType.STAGE_CHANGE, 'SCREEN', '2026-09-03'),
      ev(EventType.INTERVIEW_COMPLETED, 'SCREEN', '2026-09-05'),
      ev(EventType.STAGE_CHANGE, 'HM_SCREEN', '2026-09-10'),
      ev(EventType.STAGE_CHANGE, 'ONSITE', '2026-09-20'),
    ];
    const { steps, flags } = buildCandidateTimeline({ candidate: app(), req, events, mapping, cutoff });
    expect(flags).toEqual([]);
    expect(steps.map(step => [step.stage, step.at?.toISOString().slice(0, 10) ?? null, step.days])).toEqual([
      [CanonicalStage.APPLIED, '2026-09-01', null],
      [CanonicalStage.SCREEN, '2026-09-03', 7],
      [CanonicalStage.HM_SCREEN, '2026-09-10', 10],
      [CanonicalStage.ONSITE, '2026-09-20', null],
    ]);
    expect(steps[0].dateFrom).toBe('application');
    expect(steps[1].dateFrom).toBe('event');
  });

  it('leaves out a move dated after the clock', () => {
    const events = [ev(EventType.STAGE_CHANGE, 'SCREEN', '2026-09-03'), ev(EventType.INTERVIEW_SCHEDULED, 'ONSITE', '2026-11-20')];
    const { steps } = buildCandidateTimeline({ candidate: app({ current_stage: 'SCREEN' }), req, events, mapping, cutoff });
    expect(steps.map(step => step.stage)).toEqual([CanonicalStage.APPLIED, CanonicalStage.SCREEN]);
    expect(steps[1].days).toBeNull();
  });

  it('dates a closed application\'s terminal stage by its own column, and an undated reached stage stays undated', () => {
    const events = [ev(EventType.STAGE_CHANGE, 'SCREEN', '2026-09-03')];
    const rejected = app({ current_stage: 'SCREEN', disposition: CandidateDisposition.Rejected, rejected_at: d('2026-09-12') });
    const { steps } = buildCandidateTimeline({ candidate: rejected, req, events, mapping, cutoff });
    expect(steps.map(step => [step.stage, step.at?.toISOString().slice(0, 10) ?? null])).toEqual([
      [CanonicalStage.APPLIED, '2026-09-01'], [CanonicalStage.SCREEN, '2026-09-03'], [CanonicalStage.REJECTED, '2026-09-12'],
    ]);
    const undated = buildCandidateTimeline({ candidate: app({ current_stage: 'SCREEN', disposition: CandidateDisposition.Withdrawn, applied_at: null }), req, events, mapping, cutoff });
    expect(undated.steps.find(step => step.stage === CanonicalStage.WITHDREW)).toEqual(expect.objectContaining({ at: null, dateFrom: null, leftOut: [] }));
    // No application date and no recorded move into Applied: no Applied step is invented.
    expect(undated.steps.some(step => step.stage === CanonicalStage.APPLIED)).toBe(false);
  });

  it('leaves the dates of a broken pair off and names the rule, never reorders or fixes them', () => {
    const broken = app({ current_stage: 'OFFER', offer_extended_at: d('2026-08-20') });
    const { steps, flags } = buildCandidateTimeline({ candidate: broken, req, events: [], mapping, cutoff });
    expect(flags.map(flag => flag.ruleId)).toEqual(['OFFER_BEFORE_APPLIED']);
    const applied = steps.find(step => step.stage === CanonicalStage.APPLIED);
    const offer = steps.find(step => step.stage === CanonicalStage.OFFER);
    expect(applied).toEqual(expect.objectContaining({ at: null, leftOut: ['Offer extended before application'] }));
    expect(offer).toEqual(expect.objectContaining({ at: null, leftOut: ['Offer extended before application'] }));
  });

  it('leaves a broken pair off when records carry those dates too, as Greenhouse writes them, with no day count to or from them', () => {
    // Greenhouse writes a record at each column date: Applied at the application date, Offer at the offer date.
    const broken = app({ current_stage: 'OFFER', applied_at: d('2026-08-25'), offer_extended_at: d('2026-08-20') });
    const events = [
      ev(EventType.STAGE_CHANGE, 'SCREEN', '2026-08-03'),
      ev(EventType.STAGE_CHANGE, 'ONSITE', '2026-08-10'),
      ev(EventType.OFFER_EXTENDED, 'OFFER', '2026-08-20'),
      ev(EventType.STAGE_CHANGE, 'APPLIED', '2026-08-25'),
    ];
    const { steps, flags } = buildCandidateTimeline({ candidate: broken, req, events, mapping, cutoff });
    expect(flags.map(flag => flag.ruleId)).toEqual(['OFFER_BEFORE_APPLIED']);
    expect(steps.map(step => [step.stage, step.at?.toISOString().slice(0, 10) ?? null, step.days, step.leftOut])).toEqual([
      [CanonicalStage.SCREEN, '2026-08-03', 7, []],
      // Onsite's stay would end on the left-off offer date: no day count.
      [CanonicalStage.ONSITE, '2026-08-10', null, []],
      [CanonicalStage.APPLIED, null, null, ['Offer extended before application']],
      [CanonicalStage.OFFER, null, null, ['Offer extended before application']],
    ]);
  });

  it('leaves the hire off when the offer was accepted before it was sent, as the acceptance is the hire', () => {
    const hired = app({ current_stage: 'HIRED', disposition: CandidateDisposition.Hired, offer_extended_at: d('2026-10-10'), offer_accepted_at: d('2026-10-05'), hired_at: d('2026-10-05') });
    const events = [ev(EventType.OFFER_ACCEPTED, 'HIRED', '2026-10-05'), ev(EventType.OFFER_EXTENDED, 'OFFER', '2026-10-10')];
    const { steps, flags } = buildCandidateTimeline({ candidate: hired, req, events, mapping, cutoff });
    expect(flags.map(flag => flag.ruleId)).toEqual(['OFFER_ACCEPTED_BEFORE_EXTENDED']);
    expect(steps.find(step => step.stage === CanonicalStage.HIRED)).toEqual(expect.objectContaining({ at: null, days: null, leftOut: [flags[0].label] }));
    expect(steps.find(step => step.stage === CanonicalStage.OFFER)).toEqual(expect.objectContaining({ at: null, days: null, leftOut: [flags[0].label] }));
  });

  it('never moves back to a stage on a late scorecard, and the real stage keeps its whole stay', () => {
    const events = [
      ev(EventType.STAGE_CHANGE, 'HM_SCREEN', '2026-10-01'),
      ev(EventType.STAGE_CHANGE, 'ONSITE', '2026-10-08'),
      // An HM screen scorecard filed after the move to onsite.
      ev(EventType.FEEDBACK_SUBMITTED, 'HM_SCREEN', '2026-10-09'),
      ev(EventType.OFFER_EXTENDED, 'OFFER', '2026-10-12'),
    ];
    const { steps } = buildCandidateTimeline({ candidate: app({ current_stage: 'OFFER', offer_extended_at: d('2026-10-12') }), req, events, mapping, cutoff });
    expect(steps.map(step => [step.stage, step.at?.toISOString().slice(0, 10) ?? null, step.days])).toEqual([
      [CanonicalStage.APPLIED, '2026-09-01', null],
      [CanonicalStage.HM_SCREEN, '2026-10-01', 7],
      [CanonicalStage.ONSITE, '2026-10-08', 4],
      [CanonicalStage.OFFER, '2026-10-12', null],
    ]);
  });

  it('keeps a recorded stage change back to an earlier stage', () => {
    const events = [
      ev(EventType.STAGE_CHANGE, 'HM_SCREEN', '2026-10-01'),
      ev(EventType.STAGE_CHANGE, 'ONSITE', '2026-10-08'),
      ev(EventType.STAGE_CHANGE, 'HM_SCREEN', '2026-10-10', { from_stage: 'ONSITE' }),
    ];
    const { steps } = buildCandidateTimeline({ candidate: app({ current_stage: 'HM_SCREEN' }), req, events, mapping, cutoff });
    expect(steps.map(step => [step.stage, step.at?.toISOString().slice(0, 10) ?? null, step.days])).toEqual([
      [CanonicalStage.APPLIED, '2026-09-01', null],
      [CanonicalStage.HM_SCREEN, '2026-10-01', 7],
      [CanonicalStage.ONSITE, '2026-10-08', 2],
      [CanonicalStage.HM_SCREEN, '2026-10-10', null],
    ]);
  });
});

describe('currentStageEntry', () => {
  it('reads the latest recorded move into the current stage, in calendar days to the clock', () => {
    const events = [ev(EventType.STAGE_CHANGE, 'ONSITE', '2026-10-20', { from_stage: 'HM_SCREEN' })];
    expect(currentStageEntry(app(), events, cutoff)).toEqual({ at: d('2026-10-20'), days: 12 });
  });

  it('is blank with no recorded move for a synced application, and for a closed one', () => {
    expect(currentStageEntry(app({ current_stage_entered_at: d('2026-10-01') }), [], cutoff)).toEqual({ at: null, days: null });
    const events = [ev(EventType.STAGE_CHANGE, 'ONSITE', '2026-10-20', { from_stage: 'HM_SCREEN' })];
    expect(currentStageEntry(app({ disposition: CandidateDisposition.Rejected }), events, cutoff)).toEqual({ at: null, days: null });
  });
});

describe('applicationOutcome', () => {
  it('names how a closed application ended, dated by its own column', () => {
    expect(applicationOutcome(app({ disposition: CandidateDisposition.Rejected, rejected_at: d('2026-09-12') }))).toEqual({ kind: 'rejected', at: d('2026-09-12') });
    expect(applicationOutcome(app({ disposition: CandidateDisposition.Withdrawn, withdrawn_at: null }))).toEqual({ kind: 'withdrew', at: null });
    expect(applicationOutcome(app({ offer_extended_at: d('2026-10-01'), offer_declined_at: d('2026-10-05'), disposition: CandidateDisposition.Rejected }))).toEqual({ kind: 'declined', at: d('2026-10-05') });
    expect(isClosedOutcome(applicationOutcome(app()).kind)).toBe(false);
    expect(isClosedOutcome(applicationOutcome(app({ disposition: CandidateDisposition.Transferred, transferred_at: d('2026-10-02') })).kind)).toBe(true);
  });
});

describe('offerFacts', () => {
  it('reads an offer out: days out and days to its expiry, in calendar days', () => {
    const facts = offerFacts(app({ offer_extended_at: d('2026-10-25'), offer_expires_at: d('2026-11-04'), planned_start_at: d('2026-12-01') }), mapping, cutoff);
    expect(facts).toEqual({ status: 'out', sentAt: d('2026-10-25'), daysOut: 7, expiresAt: d('2026-11-04'), daysToExpiry: 3, resolvedAt: null, plannedStart: d('2026-12-01') });
  });

  it('reads an accepted or declined offer with its date, and at Offer with nothing sent', () => {
    expect(offerFacts(app({ offer_extended_at: d('2026-10-01'), offer_accepted_at: d('2026-10-03') }), mapping, cutoff)).toEqual(expect.objectContaining({ status: 'accepted', resolvedAt: d('2026-10-03'), daysOut: null }));
    expect(offerFacts(app({ offer_extended_at: d('2026-10-01'), offer_declined_at: d('2026-10-04') }), mapping, cutoff)).toEqual(expect.objectContaining({ status: 'declined', resolvedAt: d('2026-10-04') }));
    expect(offerFacts(app({ current_stage: 'OFFER' }), mapping, cutoff)).toEqual(expect.objectContaining({ status: 'notSent', sentAt: null }));
    expect(offerFacts(app(), mapping, cutoff)).toBeNull();
  });
});

describe('the brief', () => {
  const row = { req, condition: 'Needs attention', remaining: 1, managerIds: ['gh-hm-8'] } as unknown as OpenReqRow;
  const journey = (candidate: Candidate, extra: Partial<ApplicationJourney> = {}): ApplicationJourney => ({
    candidate, current: CanonicalStage.ONSITE, active: true, reached: new Map(), ageDays: 12, stageEnteredAt: d('2026-10-20'),
    observedAgeDays: 12, offerAgeDays: null, nextInterview: null, acceptedAt: null, plannedStart: null, outcomes: new Map(),
    votes: { yes: 2, no: 0 }, offerChance: null, stageBaseline: { medianDays: 5, sampleSize: 40, cohort: 'company' }, ...extra,
  });
  const item = (candidate: Candidate): PhoneCandidate => ({
    journey: journey(candidate), candidate, row, stage: CanonicalStage.ONSITE, stageLabel: 'Onsite', ageDays: 12, usualDays: 5, lineDays: 7.5,
    votes: { yes: 2, no: 0 }, offerChance: null, nextInterviewAt: null, offerNotSent: false, parked: false, owner: { id: 'gh-hm-8', kind: 'HM' },
  });
  const brief = (over: Partial<PhoneBrief>): PhoneBrief => ({ closeToOffer: [], closeToOfferUntimed: [], stuckAfterYes: [], waiting: [], parked: [], people: [], roles: [], timing: { current: 0, assessed: 0 }, ...over });

  it('finds every list the brief puts the application on', () => {
    const waiting = item(app());
    expect(briefPlaceOf(brief({ stuckAfterYes: [waiting], waiting: [waiting] }), app())).toEqual({ item: waiting, lists: ['stuckAfterYes', 'waiting'] });
    expect(briefPlaceOf(brief({ waiting: [item(app({ candidate_id: 'gh-app-2' }))] }), app())).toBeNull();
  });

  it('describes an application on no list in the brief\'s own shape, by the brief\'s rules', () => {
    const candidate = app();
    const evidence = { stages: [{ key: CanonicalStage.ONSITE, label: 'Onsite', current: [journey(candidate)], ever: [] }], accepted: [], upcomingStarts: [], staleRatio: 1.5 } as unknown as ReqPipelineEvidence;
    const current = journeyOf(evidence, candidate.candidate_id);
    expect(current?.stage).toBe(CanonicalStage.ONSITE);
    const users: User[] = [{ user_id: 'gh-hm-8', name: 'Hiring Manager', role: 'HiringManager', team: null, manager_user_id: null, email: null } as unknown as User];
    const made = phoneItemOf({ ...current!, row, staleRatio: 1.5, config: DEFAULT_CONFIG, reqById: new Map([[req.req_id, req]]), userById: new Map(users.map(user => [user.user_id, user])) });
    expect(made).toEqual(expect.objectContaining({ ageDays: 12, usualDays: 5, lineDays: 7.5, votes: { yes: 2, no: 0 }, offerNotSent: false, parked: false, nextInterviewAt: null }));
    expect(made.owner).toEqual({ id: 'gh-hm-8', kind: 'HM' });
    expect(journeyOf(evidence, 'gh-app-404')).toBeNull();
  });
});

describe('otherApplications', () => {
  it('matches the same ATS person, never a missing id, and leaves out deleted applications', () => {
    const me = app({ ats_candidate_id: '77' });
    const later = app({ candidate_id: 'gh-app-2', req_id: 'gh-job-2', ats_candidate_id: '77', applied_at: d('2026-10-01') });
    const earlier = app({ candidate_id: 'gh-app-3', req_id: 'gh-job-3', ats_candidate_id: ' 77 ', applied_at: d('2026-01-01') });
    const deleted = app({ candidate_id: 'gh-app-4', ats_candidate_id: '77', removed_in_ats_at: d('2026-10-02') });
    const stranger = app({ candidate_id: 'gh-app-5', ats_candidate_id: '78' });
    const noPerson = app({ candidate_id: 'gh-app-6', ats_candidate_id: null });
    expect(otherApplications([me, earlier, later, deleted, stranger, noPerson], me).map(c => c.candidate_id)).toEqual(['gh-app-2', 'gh-app-3']);
    expect(otherApplications([me, noPerson], app({ ats_candidate_id: null }))).toEqual([]);
  });
});
