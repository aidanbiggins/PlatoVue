/**
 * Never-booked kits (docs/unbooked-interviews-2026-10-11.md, R3; owner
 * decision of 2026-10-11, docs/interview-steps-2026-10-11.md): a scorecard
 * whose kit no interview record in the loaded data names counts at the stage
 * Greenhouse placed it, until an admin maps the step. The booked-kit set is
 * still computed and plumbed for that mapping, but changes no count.
 */
import { EventType, type Candidate, type Event } from '../../types';
import {
  bookedKitsOf,
  classifyInterviewSittings,
  interviewStagesRecorded,
  normalizeKitName,
  sameKitSet,
} from '../interviewCalendarService';
import { productivityClassificationOf } from '../recruiterProductivityService';
import * as calendar from '../interviewCalendarService';

const NOW = new Date(2026, 9, 10, 12);
const at = (month: number, day: number, hour: number) => new Date(2026, month - 1, day, hour);

let seq = 0;
function booking(opts: { kit: string | null; candidate?: string; type?: EventType; stage?: string | null; start?: Date; cancelled?: boolean }): Event {
  const start = opts.start ?? at(9, 1, 10);
  return {
    event_id: `b-${++seq}`,
    candidate_id: opts.candidate ?? 'cand-other',
    req_id: 'req-1',
    event_type: opts.type ?? EventType.INTERVIEW_SCHEDULED,
    from_stage: null,
    to_stage: opts.stage === undefined ? 'HM_SCREEN' : opts.stage,
    actor_user_id: 'gh-recruiter-9',
    event_at: start,
    metadata_json: JSON.stringify({
      ...(opts.kit === null ? {} : { interview_name: opts.kit }),
      gh_interview_id: 500 + seq,
      interviewer_ids: ['gh-hm-7'],
      started_at: start.toISOString(),
      ended_at: new Date(start.getTime() + 30 * 60000).toISOString(),
      duration_min: 30,
      ...(opts.cancelled ? { cancelled_at: new Date(start.getTime() - 3600000).toISOString() } : {}),
    }),
  } as Event;
}

function card(opts: { kit?: string | null; candidate?: string; stage?: string; interviewed?: Date }): Event {
  return {
    event_id: `card-${++seq}`,
    candidate_id: opts.candidate ?? 'cand-1',
    req_id: 'req-1',
    event_type: EventType.FEEDBACK_SUBMITTED,
    from_stage: null,
    to_stage: opts.stage ?? 'HM_SCREEN',
    actor_user_id: 'gh-hm-1',
    event_at: at(10, 8, 15),
    metadata_json: JSON.stringify({
      interviewer_id: 'gh-hm-1',
      gh_interview_id: 77,
      ...(opts.kit === null ? {} : { interview_name: opts.kit ?? 'Application Review' }),
      overall_recommendation: 'yes',
      interviewed_at: (opts.interviewed ?? at(10, 8, 12)).toISOString(),
    }),
  } as Event;
}

const candidates = [{ candidate_id: 'cand-1', req_id: 'req-1', disposition: 'Active' }] as unknown as Candidate[];
const candidateOf = (id: string) => candidates.find(c => c.candidate_id === id);
const recordedOf = (events: Event[], options = {}) =>
  classifyInterviewSittings(events, candidateOf, NOW, undefined, options).sittings.filter(s => s.status === 'recorded');

describe('bookedKitsOf', () => {
  it('collects kit names from every interview record, any status, cancelled included, normalized', () => {
    const events = [
      booking({ kit: '  Hiring Manager Screen ' }),
      booking({ kit: 'Onsite Loop', type: EventType.INTERVIEW_COMPLETED }),
      booking({ kit: 'RECRUITER SCREEN', type: EventType.SCREEN_COMPLETED, stage: 'SCREEN' }),
      booking({ kit: 'Executive Debrief', cancelled: true }),
      booking({ kit: 'Unplaced Kit', stage: null }),
      booking({ kit: null }),
      // A scorecard's kit name is not a booking.
      card({ kit: 'Application Review' }),
    ];
    expect([...bookedKitsOf(events)].sort()).toEqual(['executive debrief', 'hiring manager screen', 'onsite loop', 'recruiter screen', 'unplaced kit']);
  });

  it('reads a kit name with escaped characters as JSON does', () => {
    const e = booking({ kit: 'Panel "A" \\ Systems' });
    expect([...bookedKitsOf([e])]).toEqual(['panel "a" \\ systems']);
    expect(normalizeKitName('  Panel "A" \\ Systems ')).toBe('panel "a" \\ systems');
  });

  it('returns the same set for the same events array, and compares sets by content', () => {
    const events = [booking({ kit: 'Onsite Loop' })];
    expect(bookedKitsOf(events)).toBe(bookedKitsOf(events));
    expect(sameKitSet(new Set(['a', 'b']), new Set(['b', 'a']))).toBe(true);
    expect(sameKitSet(new Set(['a']), new Set(['a', 'b']))).toBe(false);
    expect(sameKitSet(undefined, undefined)).toBe(true);
    expect(sameKitSet(undefined, new Set())).toBe(false);
  });
});

describe('the recorded pass counts cards for never-booked kits at Greenhouse\'s stage', () => {
  it('counts a scorecard for a kit nobody ever booked at Greenhouse\'s stage (until an admin maps the step)', () => {
    const events = [card({ kit: 'Application Review' }), booking({ kit: 'Hiring Manager Screen' })];
    const recorded = recordedOf(events);
    expect(recorded).toHaveLength(1);
    expect(recorded[0].kit).toBe('Application Review');
    expect(recorded[0].stage).toBe('HM_SCREEN');
  });

  it('a card for a kit booked elsewhere (another candidate) is still recorded', () => {
    const events = [card({ kit: 'Hiring Manager Screen' }), booking({ kit: 'hiring manager screen ' })];
    const recorded = recordedOf(events);
    expect(recorded).toHaveLength(1);
    expect(recorded[0].kit).toBe('Hiring Manager Screen');
  });

  it('a card with no kit name behaves as before: recorded', () => {
    expect(recordedOf([card({ kit: null })])).toHaveLength(1);
  });

  it('a kit booked only by a cancelled booking counts as booked', () => {
    const events = [card({ kit: 'Executive Debrief' }), booking({ kit: 'Executive Debrief', cancelled: true })];
    expect(recordedOf(events)).toHaveLength(1);
  });

  it('the bookedKits option changes no count, whatever set the caller passes', () => {
    const slice = [card({ kit: 'Hiring Manager Screen' })];
    const withBooking = [card({ kit: 'Hiring Manager Screen' }), booking({ kit: 'Hiring Manager Screen' })];
    for (const set of [undefined, new Set(['hiring manager screen']), new Set<string>()]) {
      expect(recordedOf(slice, set ? { bookedKits: set } : {})).toHaveLength(1);
      expect(recordedOf(withBooking, set ? { bookedKits: set } : {})).toHaveLength(1);
    }
  });

  it('a never-booked card naming a future day bounds heldUntil like any other card', () => {
    const future = card({ kit: 'Application Review', interviewed: at(10, 20, 12) });
    expect(classifyInterviewSittings([future], candidateOf, NOW).heldUntil).toBe(new Date(2026, 9, 20).getTime());
    const booked = card({ kit: 'Hiring Manager Screen', interviewed: at(10, 20, 12) });
    expect(classifyInterviewSittings([booked, booking({ kit: 'Hiring Manager Screen' })], candidateOf, NOW).heldUntil).toBe(new Date(2026, 9, 20).getTime());
  });

  it('the switch off records no scorecard-only sitting, whatever the kit', () => {
    const events = [card({ kit: 'Application Review' })];
    expect(recordedOf(events, { countScorecardOnly: false })).toHaveLength(0);
  });
});

describe('interviewStagesRecorded follows the rule', () => {
  it('a card records its stage whether its kit was booked, never booked or nameless', () => {
    expect(interviewStagesRecorded([card({ kit: 'Application Review' })])).toEqual({ SCREEN: false, HM_SCREEN: true, ONSITE: false });
    expect(interviewStagesRecorded([card({ kit: null })])).toEqual({ SCREEN: false, HM_SCREEN: true, ONSITE: false });
    // The kit is booked by a record at no stage: the card records its stage.
    expect(interviewStagesRecorded([card({ kit: 'Hiring Manager Screen' }), booking({ kit: 'Hiring Manager Screen', stage: null })]))
      .toEqual({ SCREEN: false, HM_SCREEN: true, ONSITE: false });
  });

  it('accepts the bookedKits option and records the same stages with or without it', () => {
    const want = { SCREEN: false, HM_SCREEN: true, ONSITE: false };
    expect(interviewStagesRecorded([card({ kit: 'Hiring Manager Screen' })], { bookedKits: new Set(['hiring manager screen']) })).toEqual(want);
    expect(interviewStagesRecorded([card({ kit: 'Hiring Manager Screen' })], { bookedKits: new Set() })).toEqual(want);
    expect(interviewStagesRecorded([card({ kit: 'Hiring Manager Screen' })])).toEqual(want);
  });
});

describe('caches keyed on the rule options', () => {
  it('productivityClassificationOf reuses a result for a set of kits with the same content, and counts the same for another set', () => {
    const events = [card({ kit: 'Hiring Manager Screen' })];
    const spy = jest.spyOn(calendar, 'classifyInterviewSittings');
    const first = productivityClassificationOf(events, candidates, NOW, { bookedKits: new Set(['hiring manager screen']) });
    expect(first.sittings.filter(s => s.status === 'recorded')).toHaveLength(1);
    // Same content, a new Set (the worker rebuilds it every run): reused.
    expect(productivityClassificationOf(events, candidates, NOW, { bookedKits: new Set(['hiring manager screen']) })).toBe(first);
    expect(spy).toHaveBeenCalledTimes(1);
    // Another set: classified again (the cache keys on the set), counting the same.
    const second = productivityClassificationOf(events, candidates, NOW, { bookedKits: new Set() });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(second.sittings.filter(s => s.status === 'recorded')).toHaveLength(1);
    spy.mockRestore();
  });
});
