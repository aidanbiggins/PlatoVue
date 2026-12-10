/**
 * Interview length (docs/unbooked-interviews-2026-10-11.md, R4, the owner's
 * option 2): the sitting's own slot, else the person's median booked length
 * at the stage, else the org's, else unknown (never 0).
 */
import { EventType, UserRole, type Candidate, type Event, type User } from '../../types';
import { classifyInterviewSittings, type ClassifiedSitting } from '../interviewCalendarService';
import {
  bookedLengthMedians,
  interviewMinutes,
  interviewPersonKeyOf,
  lengthBasisText,
  type InterviewLengthEstimate,
} from '../interviewLength';
import { interviewContextOf } from '../interviewContext';

const NOW = new Date(2026, 9, 10, 12);
const at = (month: number, day: number, hour: number) => new Date(2026, month - 1, day, hour);

let seq = 0;
function booking(opts: {
  stage?: string; minutes?: number | null; interviewers?: string[]; organizer?: string; candidate?: string;
  completed?: boolean; cancelled?: boolean; start?: Date; kit?: string;
}): Event {
  const start = opts.start ?? at(9, 1 + (seq % 25), 10);
  const minutes = opts.minutes === undefined ? 30 : opts.minutes;
  const screen = (opts.stage ?? 'SCREEN') === 'SCREEN';
  const completed = opts.completed ?? true;
  return {
    event_id: `b-${++seq}`,
    candidate_id: opts.candidate ?? `cand-${seq}`,
    req_id: 'req-1',
    event_type: !completed ? EventType.INTERVIEW_SCHEDULED : screen ? EventType.SCREEN_COMPLETED : EventType.INTERVIEW_COMPLETED,
    from_stage: null,
    to_stage: opts.stage ?? 'SCREEN',
    actor_user_id: opts.organizer ?? 'gh-recruiter-50',
    event_at: start,
    metadata_json: JSON.stringify({
      interview_name: opts.kit ?? (screen ? 'Recruiter Screen' : 'Hiring Manager Screen'),
      gh_interview_id: 900 + seq,
      interviewer_ids: opts.interviewers ?? ['gh-hm-50'],
      started_at: start.toISOString(),
      ...(minutes === null ? {} : { ended_at: new Date(start.getTime() + minutes * 60000).toISOString(), duration_min: minutes }),
      ...(opts.cancelled ? { cancelled_at: new Date(start.getTime() - 3600000).toISOString() } : {}),
    }),
  } as Event;
}

function card(opts: { interviewer: string; stage?: string; candidate?: string; kit?: string; step?: number | null }): Event {
  return {
    event_id: `card-${++seq}`,
    candidate_id: opts.candidate ?? `cand-card-${seq}`,
    req_id: 'req-1',
    event_type: EventType.FEEDBACK_SUBMITTED,
    from_stage: null,
    to_stage: opts.stage ?? 'SCREEN',
    actor_user_id: opts.interviewer,
    event_at: at(10, 6, 15),
    metadata_json: JSON.stringify({
      interviewer_id: opts.interviewer,
      ...(opts.step === null ? {} : { gh_interview_id: opts.step ?? 77 }),
      interview_name: opts.kit ?? ((opts.stage ?? 'SCREEN') === 'SCREEN' ? 'Recruiter Screen' : 'Hiring Manager Screen'),
      overall_recommendation: 'yes',
      interviewed_at: at(10, 6, 12).toISOString(),
    }),
  } as Event;
}

const classify = (events: Event[]): ClassifiedSitting[] => classifyInterviewSittings(events, () => undefined as Candidate | undefined, NOW).sittings;
/** A fresh copy, as a Worker message gives (jsdom has no structuredClone). */
const copyOf = (users: User[]): User[] => JSON.parse(JSON.stringify(users));
const user = (user_id: string, email: string | null, role = UserRole.HiringManager): User =>
  ({ user_id, name: user_id, role, team: null, manager_user_id: null, email }) as User;

describe('the person key', () => {
  it('reads gh-hm-N, gh-recruiter-N and an email alias as one person, and drops placeholders', () => {
    const users = [
      user('gh-recruiter-5', 'sam@x.com', UserRole.Recruiter),
      user('gh-hm-5', 'sam@x.com'),
      // An old Greenhouse record of the same person (the alias rule: one email, one person).
      user('gh-hm-9', 'sam@x.com'),
      user('gh-recruiter-9', 'sam@x.com', UserRole.Recruiter),
    ];
    const keyOf = interviewPersonKeyOf(users);
    const keys = ['gh-hm-5', 'gh-recruiter-5', 'gh-hm-9', 'gh-recruiter-9'].map(keyOf);
    expect(new Set(keys).size).toBe(1);
    expect(keys[0]).toMatch(/^gh-recruiter-/);
    expect(keyOf(null)).toBeNull();
    expect(keyOf('')).toBeNull();
    expect(interviewPersonKeyOf(users)).toBe(keyOf);
  });

  it('lands on the recruiter form when the alias primary is an HM-form record', () => {
    // Only HM-form records are loaded; the primary is one of them.
    const users = [user('gh-hm-21', 'kim@x.com'), user('gh-hm-3', 'kim@x.com')];
    const keyOf = interviewPersonKeyOf(users);
    expect(keyOf('gh-hm-21')).toBe(keyOf('gh-recruiter-3'));
    expect(keyOf('gh-hm-21')).toMatch(/^gh-recruiter-/);
  });

  it('is a fixed point when a Greenhouse twin pair sits in two email groups', () => {
    // gh-hm-7 shares an email with x-1 (that group's primary); its twin
    // gh-recruiter-7 shares one with y-2 (and is that group's primary).
    const users = [
      user('gh-hm-7', 'b@x.com'), user('x-1', 'b@x.com', UserRole.Recruiter),
      user('gh-recruiter-7', 'c@x.com', UserRole.Recruiter), user('y-2', 'c@x.com'),
    ];
    const keyOf = interviewPersonKeyOf(users);
    const ids = ['gh-hm-7', 'gh-recruiter-7', 'x-1', 'y-2'];
    for (const id of ids) expect(keyOf(keyOf(id))).toBe(keyOf(id));
    // One Greenhouse user: the two groups are one person, one key.
    expect(new Set(ids.map(keyOf)).size).toBe(1);
  });

  it('gives the same key function for a copy of the same users (the Worker gets a fresh copy every run)', () => {
    const users = [user('gh-hm-5', 'sam@x.com'), user('gh-recruiter-9', 'sam@x.com', UserRole.Recruiter)];
    expect(interviewPersonKeyOf(copyOf(users))).toBe(interviewPersonKeyOf(users));
    expect(interviewPersonKeyOf([...users, user('z-1', 'z@x.com')])).not.toBe(interviewPersonKeyOf(users));
  });

  it('without users, reads ids in the recruiter form only', () => {
    const keyOf = interviewPersonKeyOf();
    expect(keyOf('gh-hm-7')).toBe('gh-recruiter-7');
    expect(keyOf('u-1')).toBe('u-1');
  });
});

describe('bookedLengthMedians', () => {
  it('builds per (person, stage) and per stage, from completed and held bookings with a real length only', () => {
    const sittings = classify([
      booking({ stage: 'HM_SCREEN', minutes: 20, interviewers: ['gh-hm-1'] }),
      booking({ stage: 'HM_SCREEN', minutes: 40, interviewers: ['gh-hm-1', 'gh-hm-2'] }),
      booking({ stage: 'HM_SCREEN', minutes: 60, interviewers: ['gh-hm-2'] }),
      // Not samples: cancelled, no length, a 0-minute slot, a lapsed (never held) booking.
      booking({ stage: 'HM_SCREEN', minutes: 300, interviewers: ['gh-hm-1'], completed: false, cancelled: true }),
      booking({ stage: 'HM_SCREEN', minutes: null, interviewers: ['gh-hm-1'] }),
      booking({ stage: 'HM_SCREEN', minutes: 0, interviewers: ['gh-hm-1'] }),
      booking({ stage: 'HM_SCREEN', minutes: 500, interviewers: ['gh-hm-1'], completed: false }),
      // A recorded sitting is never a sample (it has no slot).
      card({ interviewer: 'gh-hm-1', stage: 'HM_SCREEN' }),
      booking({ stage: 'ONSITE', minutes: 90, interviewers: ['gh-hm-1'] }),
    ]);
    expect(sittings.some(s => s.status === 'recorded')).toBe(true);
    const medians = bookedLengthMedians(sittings, interviewPersonKeyOf());
    expect(medians.byStage.get('HM_SCREEN')).toEqual({ minutes: 40, n: 3 });
    expect(medians.byStage.get('ONSITE')).toEqual({ minutes: 90, n: 1 });
    expect(medians.byPerson.get('gh-recruiter-1')?.get('HM_SCREEN')).toEqual({ minutes: 30, n: 2 });
    expect(medians.byPerson.get('gh-recruiter-2')?.get('HM_SCREEN')).toEqual({ minutes: 50, n: 2 });
    expect(medians.byPerson.get('gh-recruiter-1')?.get('ONSITE')).toEqual({ minutes: 90, n: 1 });
  });

  it('a held booking (a card filed against it) is a sample', () => {
    const slot = at(9, 3, 10);
    const sittings = classify([
      booking({ stage: 'HM_SCREEN', minutes: 25, interviewers: ['gh-hm-1'], completed: false, candidate: 'cand-h', start: slot }),
      // The card names the slot's own day: a card naming another day answers another interview.
      (() => {
        const c = card({ interviewer: 'gh-hm-1', stage: 'HM_SCREEN', candidate: 'cand-h', step: null });
        const meta = { ...JSON.parse(c.metadata_json as string), interviewed_at: new Date(slot.getFullYear(), slot.getMonth(), slot.getDate(), 12).toISOString() };
        return { ...c, event_at: new Date(slot.getTime() + 3600000), metadata_json: JSON.stringify(meta) };
      })(),
    ]);
    expect(sittings.map(s => s.status)).toEqual(['held']);
    expect(bookedLengthMedians(sittings, interviewPersonKeyOf()).byStage.get('HM_SCREEN')).toEqual({ minutes: 25, n: 1 });
  });
});

describe('interviewMinutes', () => {
  // The 15-minute screener: gh-recruiter-15 books 15-minute screens, the panel
  // written in HM form; everyone else books 30. Their unbooked cards name
  // gh-hm-15. Their estimate is 15, not the org's 30.
  const screener = [1, 2, 3].map(() => booking({ minutes: 15, organizer: 'gh-recruiter-15', interviewers: ['gh-hm-15'] }));
  const others = [1, 2, 3, 4, 5].map(i => booking({ minutes: 30, interviewers: [`gh-hm-${60 + i}`] }));
  const unbookedCard = card({ interviewer: 'gh-hm-15' });
  const otherCard = card({ interviewer: 'gh-hm-99' });
  const sittings = classify([...screener, ...others, unbookedCard, otherCard]);
  const medians = bookedLengthMedians(sittings, interviewPersonKeyOf());
  const recorded = (id: string) => sittings.find(s => s.status === 'recorded' && s.interviewerIds[0] === id)!;

  it("estimates the 15-minute screener's unbooked screen at their own median", () => {
    const s = recorded('gh-hm-15');
    // Credit and lookup share one key: the card's HM-form id or the recruiter form.
    for (const person of ['gh-hm-15', 'gh-recruiter-15']) {
      expect(interviewMinutes(s, person, medians)).toEqual({ minutes: 15, basis: 'own-median', n: 3, stage: 'SCREEN' });
    }
    expect(lengthBasisText(interviewMinutes(s, 'gh-hm-15', medians))).toBe('est. 15 min, own median of 3 booked screens');
  });

  it("falls back to the org's median when the person has no booked interview at the stage", () => {
    const est = interviewMinutes(recorded('gh-hm-99'), 'gh-hm-99', medians);
    expect(est).toEqual({ minutes: 30, basis: 'org-median', n: 8, stage: 'SCREEN' });
    expect(lengthBasisText(est)).toBe('est. 30 min, org median of 8 booked screens');
  });

  it('is unknown, never 0, when the stage has no booked interview', () => {
    const est = interviewMinutes({ stage: 'FINAL', durationMin: null }, 'gh-hm-15', medians);
    expect(est).toEqual({ minutes: null, basis: 'none', n: 0, stage: 'FINAL' });
    expect(lengthBasisText(est)).toBe('length unknown');
  });

  it("uses the sitting's own slot first", () => {
    const est = interviewMinutes({ stage: 'SCREEN', durationMin: 45 }, 'gh-hm-15', medians);
    expect(est).toEqual({ minutes: 45, basis: 'slot', n: 1, stage: 'SCREEN' });
    expect(lengthBasisText(est)).toBe('45 min booked slot');
  });

  it('credits an organizer-only screen (no interviewer recorded) to the organizer', () => {
    const solo = classify([booking({ minutes: 20, organizer: 'gh-recruiter-33', interviewers: [] })]);
    const m = bookedLengthMedians(solo, interviewPersonKeyOf());
    expect(interviewMinutes({ stage: 'SCREEN', durationMin: null }, 'gh-hm-33', m)).toMatchObject({ minutes: 20, basis: 'own-median', n: 1 });
  });

  it('says one booked interview in the singular', () => {
    const est: InterviewLengthEstimate = { minutes: 22.5, basis: 'own-median', n: 1, stage: 'HM_SCREEN' };
    expect(lengthBasisText(est)).toBe('est. 22.5 min, own median of 1 booked HM screen');
  });
});

describe('interviewContextOf', () => {
  it('builds one classification, kit set and set of medians, and returns them again for the same rows and clock', () => {
    const events = [...[1, 2].map(() => booking({ minutes: 15, organizer: 'gh-recruiter-15', interviewers: ['gh-hm-15'] })), card({ interviewer: 'gh-hm-15' })];
    const candidates: Candidate[] = [];
    const users = [user('gh-hm-15', 'r@x.com'), user('gh-recruiter-15', 'r@x.com', UserRole.Recruiter)];
    const first = interviewContextOf(events, candidates, NOW, { users });
    const again = interviewContextOf(events, candidates, NOW, { users });
    expect(again.classification).toBe(first.classification);
    expect(again.lengthMedians).toBe(first.lengthMedians);
    expect([...first.bookedKits]).toEqual(['recruiter screen']);
    const recorded = first.classification.sittings.find(s => s.status === 'recorded')!;
    expect(interviewMinutes(recorded, 'gh-hm-15', first.lengthMedians)).toMatchObject({ minutes: 15, basis: 'own-median', n: 2 });
    expect(first.personKeyOf('gh-hm-15')).toBe(first.personKeyOf('gh-recruiter-15'));
  });

  it('reuses the medians for a fresh copy of the same users, and reclassifies when the kits, rows or clock window change', () => {
    const events = [booking({ minutes: 15, organizer: 'gh-recruiter-15', interviewers: ['gh-hm-15'] }), card({ interviewer: 'gh-hm-15' })];
    const candidates: Candidate[] = [];
    const users = [user('gh-hm-15', 'r@x.com'), user('gh-recruiter-15', 'r@x.com', UserRole.Recruiter)];
    const first = interviewContextOf(events, candidates, NOW, { users });
    const copy = interviewContextOf(events, candidates, NOW, { users: copyOf(users) });
    expect(copy.classification).toBe(first.classification);
    expect(copy.lengthMedians).toBe(first.lengthMedians);
    // Same kits by content: reused. Different kits: classified again, with the same sittings.
    expect(interviewContextOf(events, candidates, NOW, { users, bookedKits: new Set(['recruiter screen']) }).classification).toBe(first.classification);
    const other = interviewContextOf(events, candidates, NOW, { users, bookedKits: new Set(['something else']) });
    expect(other.classification).not.toBe(first.classification);
    expect(other.classification.sittings.filter(s => s.status === 'recorded')).toHaveLength(first.classification.sittings.filter(s => s.status === 'recorded').length);
    expect(other.classification.sittings.some(s => s.status === 'recorded')).toBe(true);
    // A new candidates array, or a clock well past the first: classified again.
    expect(interviewContextOf(events, [], NOW, { users }).classification).not.toBe(first.classification);
    expect(interviewContextOf(events, candidates, new Date(2026, 11, 1), { users }).classification).not.toBe(first.classification);
  });

  describe('on a source-filtered slice', () => {
    // The 15-minute screener's booked screens are all on channel-A
    // candidates; everyone else's 30-minute screens and the screener's
    // unbooked card are on channel B. The master filter picks B.
    const own = [1, 2, 3].map(i => booking({ minutes: 15, organizer: 'gh-recruiter-15', interviewers: ['gh-hm-15'], candidate: `a-${i}` }));
    const others = [1, 2, 3].map(i => booking({ minutes: 30, interviewers: [`gh-hm-${70 + i}`], candidate: `b-${i}` }));
    const unbooked = card({ interviewer: 'gh-hm-15', candidate: 'b-card' });
    const store = [...own, ...others, unbooked];
    const slice = [...others, unbooked];
    const candidates: Candidate[] = [];
    const recordedOf = (ctx: ReturnType<typeof interviewContextOf>) => ctx.classification.sittings.find(s => s.status === 'recorded')!;

    it("keeps the person's estimate from the store's medians, never the slice's", () => {
      const onStore = interviewContextOf(store, candidates, NOW);
      expect(interviewMinutes(recordedOf(onStore), 'gh-hm-15', onStore.lengthMedians!)).toMatchObject({ minutes: 15, basis: 'own-median', n: 3 });
      const onSlice = interviewContextOf(slice, candidates, NOW, { rowsAreStore: false, storeLengthMedians: onStore.lengthMedians });
      expect(onSlice.lengthMedians).toBe(onStore.lengthMedians);
      expect(interviewMinutes(recordedOf(onSlice), 'gh-hm-15', onSlice.lengthMedians!)).toMatchObject({ minutes: 15, basis: 'own-median', n: 3 });
    });

    it("has no medians on a slice without the store's: never the slice's 30-minute org median", () => {
      const onSlice = interviewContextOf(slice, candidates, NOW, { rowsAreStore: false });
      expect(onSlice.lengthMedians).toBeNull();
      expect(recordedOf(onSlice)).toBeTruthy();
    });
  });
});
