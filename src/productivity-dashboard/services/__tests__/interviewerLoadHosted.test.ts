/**
 * Hosted interview steps on People > Interviewers ("Not an interview (no
 * scorecard)": a lunch, a meet and greet, a walk-out). A hosted sitting is
 * in no interview figure (volume, hours, booked, owed, chase, latency, pass
 * rate) and is tallied per person as Hosted, with its rows. Ignore still
 * counts nowhere. With no hosted step, nothing changes.
 */
import { computeInterviewerLoad } from '../interviewerLoadService';
import { EventType, type Candidate, type Event, type Requisition, type User } from '../../types/entities';
import type { InterviewStepMap } from '../../types/config';

const NOW = new Date('2026-09-30T15:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000);
const decided = '2026-10-11T00:00:00.000Z';
const REQ = { req_id: 'REQ-1', req_title: 'Engineer', req_number: 'R-1', function: 'Engineering', status: 'Open', hiring_manager_id: 'hm-1', recruiter_id: 'rec-1', opened_at: daysAgo(200), closed_at: null } as unknown as Requisition;
const CANDIDATES = [{ candidate_id: 'C1', req_id: 'REQ-1', disposition: 'Active', ats_candidate_id: '555' }] as unknown as Candidate[];
const USERS = [
  { user_id: 'hm-1', name: 'Hana Manager' },
  { user_id: 'iv-a', name: 'Ada Interviewer' },
  { user_id: 'host-b', name: 'Ben Host' },
] as unknown as User[];

const sitting = (id: string, kit: string, step: number, interviewers: string[], startDaysAgo: number, type = EventType.INTERVIEW_COMPLETED): Event => {
  const start = daysAgo(startDaysAgo);
  const end = new Date(start.getTime() + 3600000);
  return {
    event_id: id, candidate_id: 'C1', req_id: 'REQ-1', event_type: type, from_stage: null, to_stage: 'ONSITE', actor_user_id: null,
    event_at: type === EventType.INTERVIEW_SCHEDULED ? start : end,
    metadata_json: JSON.stringify({ interview_name: kit, gh_interview_id: step, interviewer_ids: interviewers, started_at: start.toISOString(), ended_at: end.toISOString(), duration_min: 60 }),
  } as Event;
};
const card = (id: string, kit: string, step: number, by: string, filedDaysAgo: number, rec = 'yes'): Event => ({
  event_id: id, candidate_id: 'C1', req_id: 'REQ-1', event_type: EventType.FEEDBACK_SUBMITTED, from_stage: null, to_stage: 'ONSITE', actor_user_id: by,
  event_at: daysAgo(filedDaysAgo),
  metadata_json: JSON.stringify({ interviewer_id: by, gh_interview_id: step, interview_name: kit, overall_recommendation: rec, answer_words: 40 }),
} as Event);

const HOSTED: InterviewStepMap = { 'candidate lunch': { milestone: 'ONSITE', scorecard: false, label: 'Candidate Lunch', decidedAt: decided } };
const COUNTED: InterviewStepMap = { 'candidate lunch': { milestone: 'ONSITE', label: 'Candidate Lunch', decidedAt: decided } };
const IGNORED: InterviewStepMap = { 'candidate lunch': { milestone: 'ignore', label: 'Candidate Lunch', decidedAt: decided } };

// Ada sits the onsite and files a card; Ben covers the lunch (held 3 days
// back, so its card is long overdue if it were owed) and files a "no" on it;
// Ben is booked on another lunch next week.
const EVENTS: Event[] = [
  sitting('onsite', 'Onsite Panel', 1, ['iv-a'], 3),
  card('card-a', 'Onsite Panel', 1, 'iv-a', 2.9, 'yes'),
  sitting('lunch', 'Candidate Lunch', 2, ['host-b'], 3),
  card('card-b', 'Candidate Lunch', 2, 'host-b', 2.9, 'no'),
  sitting('lunch-next', 'Candidate Lunch', 3, ['host-b'], -5, EventType.INTERVIEW_SCHEDULED),
];
const run = (interviewSteps?: InterviewStepMap, events = EVENTS) =>
  computeInterviewerLoad({ requisitions: [REQ], candidates: CANDIDATES, events, users: USERS, now: NOW, config: interviewSteps ? { interviewSteps } : undefined });
const rowOf = (report: ReturnType<typeof run>, id: string) => report.interviewers.find(r => r.interviewerId === id);

describe('a hosted step', () => {
  const report = run(HOSTED);

  it('is in no interview figure', () => {
    expect(report.org.interviews.period).toBe(1);
    expect(report.org.hours.period).toBe(1);
    expect(report.ledger.map(r => r.eventId)).toEqual(['onsite']);
    expect(report.chase).toHaveLength(0);
    const ben = rowOf(report, 'host-b')!;
    expect(ben.volume.period.interviews).toBe(0);
    expect(ben.volume.period.hours).toBe(0);
    expect(ben.booked.next14.interviews).toBe(0);
    expect(ben.quality.owed).toBe(0);
    expect(ben.quality.submitted).toBe(0);
    expect(ben.quality.decided).toBe(0);
    expect(ben.quality.latencyMedianHours).toBeNull();
    expect(ben.capacity.kitsActive).toEqual([]);
  });

  it('leaves the lunch card out of the panel pass rate', () => {
    const ada = rowOf(report, 'iv-a')!;
    expect(ada.quality.decided).toBe(1);
    expect(ada.quality.panelPassRate).toBeNull();
    expect(ada.volume.period.hosted).toBe(0);
  });

  it('is tallied per person as Hosted, with its rows', () => {
    const ben = rowOf(report, 'host-b')!;
    expect(ben.volume.period.hosted).toBe(1);
    expect(ben.volume.last7.hosted).toBe(1);
    expect(report.hosted).toHaveLength(1);
    expect(report.hosted[0]).toMatchObject({
      eventId: 'lunch', candidateId: 'C1', atsCandidateId: '555', reqId: 'REQ-1', reqNumber: 'R-1', reqTitle: 'Engineer',
      kit: 'Candidate Lunch', stage: 'ONSITE', interviewerIds: ['host-b'], interviewerNames: ['Ben Host'],
      recruiterName: null, hiringManagerName: 'Hana Manager',
    });
  });

  it('keeps a person who only hosted on the page', () => {
    const onlyLunch = run(HOSTED, [sitting('onsite', 'Onsite Panel', 1, ['iv-a'], 3), sitting('lunch', 'Candidate Lunch', 2, ['host-b'], 3)]);
    expect(rowOf(onlyLunch, 'host-b')?.volume.period.hosted).toBe(1);
  });

  it('counts a booking with a card on it as held, and a lapsed one not at all', () => {
    const report = run(HOSTED, [
      sitting('onsite', 'Onsite Panel', 1, ['iv-a'], 3),
      sitting('lunch-held', 'Candidate Lunch', 2, ['host-b'], 4, EventType.INTERVIEW_SCHEDULED),
      card('card-b', 'Candidate Lunch', 2, 'host-b', 3.9),
      sitting('lunch-lapsed', 'Candidate Lunch', 5, ['host-b'], 6, EventType.INTERVIEW_SCHEDULED),
    ]);
    const ben = rowOf(report, 'host-b')!;
    expect(ben.volume.period.hosted).toBe(1);
    expect(ben.reliability.didNotHappen).toBe(0);
    expect(report.hosted.map(h => h.eventId)).toEqual(['lunch-held']);
    expect(report.ledger.some(r => r.eventId.startsWith('lunch'))).toBe(false);
  });

  it('counts only what was held, inside the date range', () => {
    const filtered = computeInterviewerLoad({
      requisitions: [REQ], candidates: CANDIDATES, users: USERS, now: NOW, config: { interviewSteps: HOSTED },
      events: [sitting('lunch', 'Candidate Lunch', 2, ['host-b'], 3), sitting('lunch-old', 'Candidate Lunch', 4, ['host-b'], 40)],
      filters: { dateRange: { startDate: daysAgo(30), endDate: NOW } } as never,
    });
    expect(rowOf(filtered, 'host-b')?.volume.period.hosted).toBe(1);
    expect(filtered.hosted.map(h => h.eventId)).toEqual(['lunch']);
  });
});

describe('without a hosted step', () => {
  it('a counted lunch is an interview, as before', () => {
    const report = run(COUNTED);
    expect(report.org.interviews.period).toBe(2);
    const ben = rowOf(report, 'host-b')!;
    expect(ben.volume.period.interviews).toBe(1);
    expect(ben.quality.decided).toBe(1);
    expect(ben.volume.period.hosted).toBe(0);
    expect(report.hosted).toEqual([]);
  });

  it('an ignored lunch counts nowhere, Hosted included', () => {
    const report = run(IGNORED);
    expect(report.org.interviews.period).toBe(1);
    expect(rowOf(report, 'host-b')).toBeUndefined();
    expect(report.hosted).toEqual([]);
  });

  it('no mapping and a mapping with no hosted step give the same report', () => {
    const plain = run(undefined);
    const counted = run(COUNTED);
    const strip = (r: ReturnType<typeof run>) => JSON.stringify({ ...r, config: undefined });
    expect(strip(plain)).toBe(strip(counted));
    expect(plain.hosted).toEqual([]);
    expect(plain.interviewers.every(r => r.volume.period.hosted === 0 && r.volume.last7.hosted === 0)).toBe(true);
  });
});

describe('a card goes where the calendar put it, not by the name on it', () => {
  it('a card for the onsite carrying the lunch name is the onsite card, as on the calendar', () => {
    // Same Greenhouse step as the onsite (the classifier pairs by step first), a different name.
    const report = run(HOSTED, [
      sitting('onsite', 'Onsite Panel', 1, ['iv-a'], 3),
      card('card-a', 'Candidate Lunch', 1, 'iv-a', 2.9, 'yes'),
      sitting('lunch', 'Candidate Lunch', 2, ['host-b'], 3),
    ]);
    const ada = rowOf(report, 'iv-a')!;
    expect(ada.quality.owed).toBe(1);
    expect(ada.quality.submitted).toBe(1);
    expect(ada.quality.decided).toBe(1);
    expect(report.chase).toHaveLength(0);
  });

  it('a card on the lunch carrying an interview name stays with the lunch', () => {
    const report = run(HOSTED, [
      sitting('onsite', 'Onsite Panel', 1, ['iv-a'], 3),
      card('card-a', 'Onsite Panel', 1, 'iv-a', 2.9, 'yes'),
      sitting('lunch', 'Candidate Lunch', 2, ['host-b'], 3),
      card('card-b', 'Onsite Panel', 2, 'host-b', 2.9, 'no'),
    ]);
    // Ben's "no" on the lunch is no panel verdict on the candidate.
    expect(rowOf(report, 'iv-a')!.quality.panelPassRate).toBeNull();
    const ben = rowOf(report, 'host-b')!;
    expect(ben.quality.owed).toBe(0);
    expect(ben.quality.submitted).toBe(0);
    expect(ben.volume.period.hosted).toBe(1);
  });

  it('a card on an ignored step under another name goes with that step', () => {
    const report = run(IGNORED, [
      sitting('onsite', 'Onsite Panel', 1, ['iv-a'], 3),
      card('card-a', 'Onsite Panel', 1, 'iv-a', 2.9, 'yes'),
      sitting('lunch', 'Candidate Lunch', 2, ['host-b'], 3),
      card('card-b', 'Lunch Notes', 2, 'host-b', 2.9, 'no'),
    ]);
    expect(rowOf(report, 'iv-a')!.quality.panelPassRate).toBeNull();
    expect(rowOf(report, 'host-b')).toBeUndefined();
  });

  it('under Ignore too: a card for the onsite carrying the ignored step name is the onsite card', () => {
    // Before, the card's own name dropped it and the onsite read as owed and chased; the calendar shows it filed.
    const report = run(IGNORED, [
      sitting('onsite', 'Onsite Panel', 1, ['iv-a'], 3),
      card('card-a', 'Candidate Lunch', 1, 'iv-a', 2.9, 'yes'),
    ]);
    expect(rowOf(report, 'iv-a')!.quality.submitted).toBe(1);
    expect(report.chase).toHaveLength(0);
  });

  it('with no mapping every card is read, whatever its name', () => {
    const events = [
      sitting('onsite', 'Onsite Panel', 1, ['iv-a'], 3),
      card('card-a', 'Candidate Lunch', 1, 'iv-a', 2.9, 'yes'),
      card('card-b', 'Candidate Lunch', 1, 'host-b', 2.9, 'no'),
    ];
    const ada = rowOf(run(undefined, events), 'iv-a')!;
    expect(ada.quality.submitted).toBe(1);
    expect(ada.quality.panelPassRate).toBe(0);
  });
});

describe('the Hosted tally', () => {
  it('counts each person their own sittings, per window', () => {
    const report = run(HOSTED, [
      sitting('onsite', 'Onsite Panel', 1, ['iv-a'], 3),
      sitting('lunch-1', 'Candidate Lunch', 2, ['host-b', 'iv-a'], 3),
      sitting('lunch-2', 'Candidate Lunch', 3, ['host-b'], 20),
    ]);
    expect(rowOf(report, 'host-b')!.volume.period.hosted).toBe(2);
    expect(rowOf(report, 'host-b')!.volume.last7.hosted).toBe(1);
    expect(rowOf(report, 'iv-a')!.volume.period.hosted).toBe(1);
    expect(rowOf(report, 'iv-a')!.volume.last7.hosted).toBe(1);
  });
});
