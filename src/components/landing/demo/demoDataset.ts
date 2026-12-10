/**
 * Tallowbrook, the landing's example company: raw rows in the shape the app
 * loads (ISO dates, the events table's `metadata`), built from a seed and the
 * visitor's own clock. Every date is set relative to that moment, so the page
 * always reads as "now": nothing happens after it except interviews already
 * booked, and an interview earlier today has been held.
 *
 * The company's past (who was hired when, every closed role, every
 * application that ended before today) is drawn as of today's noon, and each
 * person from a stream of their own, so it is the same all day: only what
 * happens around now (interviews held or booked, scorecards owed) follows
 * the clock.
 *
 * Six open roles, opened three weeks to four months ago, and the closed roles
 * before them. The closed roles are the history the app's own models read
 * (stage medians, pass-through rates and the chance of a hire need at least
 * 30 past applications per stage), so their candidates are generated in
 * full, but only the people a page can show carry a name.
 *
 * Ids: candidates are `cand_demo_<n>`, requisitions `req_demo_<n>`. A hire
 * is `gh-app-<n>`, the shape a Greenhouse application has, because the
 * opening it fills names its application that way (roleOutcomeService) and
 * the role page opens the filled opening by it.
 *
 * Terms: the company rejects; a candidate withdraws, or declines an offer.
 */
import { addDays, addMinutes, addWeeks, isWeekend, nextMonday, startOfDay, startOfWeek } from 'date-fns';
import { createRng } from './rng';
import { DEMO_COMPANY, HIRING_MANAGERS, INTERVIEWERS, RECRUITERS, candidateNames } from './demoNames';

export const DEMO_SEED = 20261008;

type Row = Record<string, unknown>;

export interface DemoRows {
  company: string;
  today: Date;
  /** The moment the example data is as of: the visitor's clock, to the half hour. */
  now: Date;
  /**
   * Monday of the week the interview board shows: this week from Wednesday
   * on (and at the weekend), last week on Monday and Tuesday, when this
   * week has barely begun and its interviews are still ahead.
   */
  boardWeekStart: Date;
  requisitions: Row[];
  candidates: Row[];
  events: Row[];
  users: Row[];
  /** Candidate id → name. Staff names are on the user rows. */
  names: Map<string, string>;
  /** The six open roles by what they are. */
  roles: Record<OpenRoleKey, string>;
  /** The hero's roles, in the order it shows them (all three on a wide screen, the first on a phone): what to do next first. */
  heroReqIds: string[];
  /** The raw stage names and the canonical stages they map to. */
  stageMappings: Array<{ atsStage: string; canonicalStage: string }>;
}

export type OpenRoleKey = 'backend' | 'designer' | 'ae' | 'analyst' | 'csm' | 'em';
type StageKey = 'APPLIED' | 'SCREEN' | 'HM_SCREEN' | 'ONSITE' | 'FINAL' | 'OFFER';

const STAGES: StageKey[] = ['APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL', 'OFFER'];
/** The example ATS names its stages the way the app labels them, so every screen reads the same word. */
const RAW: Record<StageKey | 'HIRED', string> = {
  APPLIED: 'Review',
  SCREEN: 'Recruiter screen',
  HM_SCREEN: 'HM screen',
  ONSITE: 'Onsite',
  FINAL: 'Final',
  OFFER: 'Offer',
  HIRED: 'Hired',
};
export const DEMO_STAGE_MAPPINGS = (Object.keys(RAW) as Array<keyof typeof RAW>).map(key => ({ atsStage: RAW[key], canonicalStage: key }));

const DAY = 86400000;

// ── People ────────────────────────────────────────────────────────────────

interface Dept {
  bu: string;
  fn: string;
  hm: string;
  recruiter: string;
  panel: string[];
  kits: string[];
  finalPanel: string;
}

const userId = (name: string) => {
  const staff = [...RECRUITERS, ...HIRING_MANAGERS, ...INTERVIEWERS] as string[];
  return `user_demo_${staff.indexOf(name) + 1}`;
};

const DEPTS: Record<'eng' | 'design' | 'sales' | 'data' | 'cs', Dept> = {
  eng: { bu: 'Engineering', fn: 'Engineering', hm: 'Sofia Alvarez', recruiter: 'Maya Chen', panel: ['Lucas Moreau', 'Elena Petrova', 'Samir Haddad'], kits: ['Technical Interview', 'System Design', 'Values Interview'], finalPanel: 'Elena Petrova' },
  design: { bu: 'Design', fn: 'Design', hm: 'Daniel Okafor', recruiter: 'Priya Raman', panel: ['Grace Liu', 'Mateo Ruiz', 'Nadia Rahman'], kits: ['Portfolio Review', 'Design Exercise', 'Values Interview'], finalPanel: 'Grace Liu' },
  sales: { bu: 'Sales', fn: 'Sales', hm: 'Hannah Kowalski', recruiter: 'Jordan Ellis', panel: ['Mateo Ruiz', 'Nadia Rahman', 'Owen Gallagher'], kits: ['Sales Pitch', 'Deal Review', 'Values Interview'], finalPanel: 'Nadia Rahman' },
  data: { bu: 'Data', fn: 'Data', hm: 'Theo Nakamura', recruiter: 'Priya Raman', panel: ['Samir Haddad', 'Grace Liu', 'Lucas Moreau'], kits: ['SQL Exercise', 'Case Study', 'Values Interview'], finalPanel: 'Samir Haddad' },
  cs: { bu: 'Customer Success', fn: 'Customer Success', hm: 'Amara Nwosu', recruiter: 'Marcus Webb', panel: ['Nadia Rahman', 'Mateo Ruiz', 'Elena Petrova'], kits: ['Customer Scenario', 'Values Interview'], finalPanel: 'Mateo Ruiz' },
};

// ── Roles ─────────────────────────────────────────────────────────────────

interface OpenRoleSpec {
  key: OpenRoleKey;
  title: string;
  dept: keyof typeof DEPTS;
  level: string;
  family: string;
  openings: number;
  openedDaysAgo: number;
  city: string;
  /** Resolved applications per week, early in the role's life and in the last 12 weeks. */
  pace: [number, number];
  /** Active applications now, by stage. */
  active: Partial<Record<StageKey, number>>;
  headcount: 'New' | 'Backfill';
  /** The start date the team is aiming for, in weeks from today. */
  targetWeeks: number;
}

const OPEN_ROLES: OpenRoleSpec[] = [
  { key: 'backend', title: 'Senior Backend Engineer', dept: 'eng', level: 'IC5', family: 'Backend', openings: 2, openedDaysAgo: 68, city: 'Denver', pace: [1.5, 6], active: { APPLIED: 9, SCREEN: 3, HM_SCREEN: 2, ONSITE: 4, FINAL: 1, OFFER: 1 }, headcount: 'New', targetWeeks: 8 },
  { key: 'designer', title: 'Product Designer', dept: 'design', level: 'IC3', family: 'Product Design', openings: 1, openedDaysAgo: 44, city: 'Remote', pace: [0.9, 1.1], active: { APPLIED: 6, SCREEN: 3, HM_SCREEN: 2, ONSITE: 2, FINAL: 3 }, headcount: 'New', targetWeeks: 6 },
  { key: 'ae', title: 'Account Executive', dept: 'sales', level: 'IC3', family: 'Account Executive', openings: 1, openedDaysAgo: 124, city: 'Chicago', pace: [1, 1.2], active: { APPLIED: 14, SCREEN: 1 }, headcount: 'Backfill', targetWeeks: 7 },
  { key: 'analyst', title: 'Data Analyst', dept: 'data', level: 'IC2', family: 'Analytics', openings: 1, openedDaysAgo: 31, city: 'Remote', pace: [0.8, 1], active: { APPLIED: 8, SCREEN: 2, HM_SCREEN: 2, ONSITE: 1 }, headcount: 'New', targetWeeks: 10 },
  { key: 'csm', title: 'Customer Success Manager', dept: 'cs', level: 'IC3', family: 'Customer Success', openings: 1, openedDaysAgo: 40, city: 'Austin', pace: [0.9, 1.1], active: { APPLIED: 20, SCREEN: 8, HM_SCREEN: 2, ONSITE: 2, FINAL: 2 }, headcount: 'Backfill', targetWeeks: 6 },
  { key: 'em', title: 'Engineering Manager', dept: 'eng', level: 'M1', family: 'Engineering Management', openings: 1, openedDaysAgo: 57, city: 'Denver', pace: [0.7, 0.9], active: { APPLIED: 5, SCREEN: 2, HM_SCREEN: 2, FINAL: 2, OFFER: 1 }, headcount: 'New', targetWeeks: 9 },
];

/**
 * The roles filled before, in the order their hires came: one or two
 * openings each (see CLOSED_OPENINGS), the list run through twice, so a
 * title comes back about six months later.
 */
const CLOSED_ROLES: Array<{ title: string; dept: keyof typeof DEPTS; level: string; family: string; city: string }> = [
  { title: 'Backend Engineer', dept: 'eng', level: 'IC3', family: 'Backend', city: 'Denver' },
  { title: 'Sales Development Representative', dept: 'sales', level: 'IC1', family: 'Sales Development', city: 'Chicago' },
  { title: 'Support Engineer', dept: 'cs', level: 'IC2', family: 'Support', city: 'Austin' },
  { title: 'Frontend Engineer', dept: 'eng', level: 'IC4', family: 'Frontend', city: 'Remote' },
  { title: 'Product Manager', dept: 'design', level: 'IC4', family: 'Product Management', city: 'Denver' },
  { title: 'Data Engineer', dept: 'data', level: 'IC3', family: 'Data Engineering', city: 'Remote' },
  { title: 'Account Executive', dept: 'sales', level: 'IC3', family: 'Account Executive', city: 'Chicago' },
  { title: 'Site Reliability Engineer', dept: 'eng', level: 'IC4', family: 'SRE', city: 'Denver' },
  { title: 'Implementation Specialist', dept: 'cs', level: 'IC2', family: 'Implementation', city: 'Austin' },
  { title: 'UX Researcher', dept: 'design', level: 'IC3', family: 'Research', city: 'Remote' },
  { title: 'Solutions Engineer', dept: 'sales', level: 'IC3', family: 'Solutions', city: 'Chicago' },
  { title: 'Mobile Engineer', dept: 'eng', level: 'IC3', family: 'Mobile', city: 'Remote' },
  { title: 'Analytics Engineer', dept: 'data', level: 'IC3', family: 'Analytics', city: 'Denver' },
  { title: 'Customer Success Manager', dept: 'cs', level: 'IC3', family: 'Customer Success', city: 'Austin' },
  { title: 'Security Engineer', dept: 'eng', level: 'IC4', family: 'Security', city: 'Remote' },
  { title: 'QA Engineer', dept: 'eng', level: 'IC2', family: 'Quality', city: 'Denver' },
];
/** Openings per closed role, in turn: 48 hires over 32 roles. */
const CLOSED_OPENINGS = [2, 1];

/**
 * Days before today each hire accepted, newest first: 14 over the last 90
 * days, uneven the way a real quarter is (a few quiet weeks, mostly one, a
 * couple of twos and one three), and 14 in the 90 before (each moves a few days).
 */
const HIRE_DAYS = [
  2, 8, 10, 25, 29, 30, 31, 51, 58, 59, 66, 73, 80, 86,
  95, 102, 110, 113, 117, 126, 133, 141, 148, 150, 158, 166, 173, 179,
  188, 197, 206, 216, 225, 234, 244, 253, 262, 272, 281, 290, 300, 309, 318, 328, 337, 346, 356, 365, 374,
];
/** The Senior Backend Engineer hire: one of its two openings, filled eight days ago. */
const BACKEND_HIRE_DAY = 8;

const SOURCES: Array<[string, string, number]> = [
  ['Inbound', 'Applied (Career Site)', 0.35],
  ['Job Board', 'Applied (Job Board)', 0.28],
  ['Referral', 'Referral', 0.17],
  ['Sourced', 'Sourced', 0.15],
  ['Agency', 'Agency', 0.05],
];

const REJECT_REASONS: Record<StageKey, string[]> = {
  APPLIED: ['Not enough relevant experience', 'Location does not match', 'Not a fit for the role'],
  SCREEN: ['Compensation misaligned', 'Not enough relevant experience', 'Not a fit for the role'],
  HM_SCREEN: ['Skills gap for the role', 'Not a fit for the team'],
  ONSITE: ['Did not meet the technical bar', 'Skills gap for the role'],
  FINAL: ['Hired another candidate', 'Not a fit for the team'],
  OFFER: ['Hired another candidate'],
};
const WITHDRAW_REASONS = ['Took another offer', 'Not interested in the role', 'Personal reasons'];

// ── Generator ─────────────────────────────────────────────────────────────

interface Sitting {
  stage: Exclude<StageKey, 'APPLIED' | 'OFFER'>;
  kit: string;
  start: Date;
  minutes: number;
  interviewers: string[];
  /** Cards filed (per interviewer); missing means owed. Only for sittings before now. */
  cards: Record<string, Date | null>;
  completed: boolean;
  responses?: Record<string, string>;
  cancelledAt?: Date;
  reschedule?: { count: number; rebookedFrom: string; firstStartedAt: Date };
  eventId?: string;
}

interface Journey {
  id: string;
  reqId: string;
  dept: Dept;
  source: [string, string];
  applied: Date;
  /** Entry into each stage reached, in order. */
  entries: Array<{ stage: StageKey; at: Date }>;
  sittings: Sitting[];
  outcome:
    | { kind: 'active' }
    | { kind: 'rejected'; at: Date; stage: StageKey; reason: string }
    | { kind: 'withdrew'; at: Date; stage: StageKey; reason: string }
    | { kind: 'declined'; at: Date; extended: Date }
    | { kind: 'hired'; at: Date; extended: Date; start: Date };
  offerExtended?: Date;
  recruiter: string;
  /** Show a name for this candidate. */
  named: boolean;
  /** Lower comes first for the featured names. */
  rank: number;
  /** Order made in: ties for a name go to the earlier, so names stay put all day. */
  seq: number;
  /** When the latest offer expires (offers out and accepted). */
  expires?: Date;
  /** The start date proposed on an offer still out. */
  proposedStart?: Date;
}

export function buildDemoRows(at: Date, seed = DEMO_SEED): DemoRows {
  const now = new Date(at);
  const day0 = startOfDay(now);
  const nowTime = now.getTime();
  // The past is drawn as of today's noon, so it reads the same all day.
  const anchor = new Date(day0);
  anchor.setHours(12, 0, 0, 0);
  const anchorTime = anchor.getTime();
  // One stream for the company's shape, and one per person (see stream()):
  // what one person's path draws never moves anyone else's.
  const main = createRng(seed);
  let rng = main;
  let streams = 0;
  const stream = <T,>(build: () => T): T => {
    const outer = rng;
    rng = createRng(mixSeed(seed, ++streams));
    try { return build(); } finally { rng = outer; }
  };
  // The board's week: this one, or last week on Monday and Tuesday, when
  // this week has barely begun. Interviews are placed around now either way.
  const weekday = now.getDay();
  const thisWeek = startOfWeek(now, { weekStartsOn: 1 });
  const earlyWeek = weekday === 1 || weekday === 2;
  const boardWeekStart = earlyWeek ? addWeeks(thisWeek, -1) : thisWeek;

  // A moment in working hours: working days, 9:00 to 17:00. Always two draws,
  // so a stream reads the same whatever the hour it starts from.
  const workTime = (from: Date, direction: 'back' | 'forward' = 'back'): Date => {
    const hour = 9 + rng.int(0, 7);
    const minute = rng.pick([0, 30]);
    let d = new Date(from);
    if (!isWorkingDay(d)) d = direction === 'back' ? previousWorkingDay(d) : nextWorkingDay(d);
    const h = d.getHours();
    if (h < 9 || h >= 17) d.setHours(hour, minute, 0, 0);
    else d.setMinutes(minute, 0, 0);
    // Looking back never lands after now: an hour picked later today moves to the working day before.
    if (direction === 'back' && d.getTime() > nowTime) {
      d = addDays(d, -1);
      while (!isWorkingDay(d)) d = addDays(d, -1);
    }
    return d;
  };
  /** The next moment in working hours at or after `t` (a scorecard filed overnight is filed the next morning). */
  const nextWorkingMoment = (t: number): Date => {
    const minutes = rng.int(0, 50);
    let d = new Date(t);
    if (isWorkingDay(d) && d.getHours() >= 9 && d.getHours() < 17) return d;
    if (d.getHours() >= 17) d = addDays(d, 1);
    while (!isWorkingDay(d)) d = addDays(d, 1);
    d.setHours(9, minutes, 0, 0);
    return d;
  };
  /** The last working half hour before `t`: an exit or a cancellation is someone's working decision. */
  const lastWorkingBefore = (t: number): Date => {
    let d = new Date(t - 30 * 60000);
    d.setMinutes(d.getMinutes() < 30 ? 0 : 30, 0, 0);
    if (isWorkingDay(d) && d.getHours() >= 9 && d.getHours() < 17) return d;
    if (d.getHours() < 9) d = addDays(d, -1);
    while (!isWorkingDay(d)) d = addDays(d, -1);
    d.setHours(16, 30, 0, 0);
    return d;
  };
  // Calendar days before now (people in play), so a date across a clock change keeps its time of day.
  const daysAgo = (days: number) => {
    const whole = Math.floor(days);
    return new Date(addDays(now, -whole).getTime() - (days - whole) * DAY);
  };
  /**
   * `days` working days before `from`: the whole days step over weekends and
   * holidays, the fraction comes off the hours, and a moment that lands off
   * work moves to the working day before. People in play wait in working
   * days, so a weekend never piles a week's moves onto its Friday.
   */
  const workBack = (from: Date, days: number) => {
    const whole = Math.floor(days);
    let d = new Date(from);
    for (let i = 0; i < whole; i++) { d = addDays(d, -1); while (!isWorkingDay(d)) d = addDays(d, -1); }
    d = new Date(d.getTime() - (days - whole) * DAY);
    while (!isWorkingDay(d)) d = addDays(d, -1);
    return d;
  };
  // Calendar days before today's noon: the past, the same all day.
  const histAgo = (days: number) => {
    const whole = Math.floor(days);
    return new Date(addDays(anchor, -whole).getTime() - (days - whole) * DAY);
  };
  /**
   * A slot counted in working days from now: 0.5 is today (or the next
   * working day) at about 1 pm, 1.25 the working day after at about 11 am;
   * -0.5 is the working day before. The fraction sets the hour, 9 to 17. A
   * slot earlier today than now has been held.
   */
  const businessTime = (offset: number): Date => {
    const steps = Math.floor(Math.abs(offset));
    const fraction = Math.abs(offset) - steps;
    let d = new Date(nowTime);
    if (offset >= 0) {
      while (!isWorkingDay(d)) d = addDays(d, 1);
      for (let i = 0; i < steps; i++) { d = addDays(d, 1); while (!isWorkingDay(d)) d = addDays(d, 1); }
    } else {
      d = addDays(d, -1);
      while (!isWorkingDay(d)) d = addDays(d, -1);
      for (let i = 0; i < steps; i++) { d = addDays(d, -1); while (!isWorkingDay(d)) d = addDays(d, -1); }
    }
    d.setHours(9 + Math.min(7, Math.floor(fraction * 8)), fraction * 8 % 1 >= 0.5 ? 30 : 0, 0, 0);
    return d;
  };
  /** A slot that is still ahead: the same hour a working day later when today's has passed. */
  const aheadTime = (offset: number): Date => {
    const slot = businessTime(offset);
    return slot.getTime() > nowTime ? slot : businessTime(offset + 1);
  };
  const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

  const users: Row[] = [
    ...RECRUITERS.map(name => ({ user_id: userId(name), name, role: 'Recruiter', team: 'Talent', manager_user_id: null, email: null })),
    ...HIRING_MANAGERS.map(name => ({ user_id: userId(name), name, role: 'HiringManager', team: Object.values(DEPTS).find(d => d.hm === name)?.bu ?? null, manager_user_id: null, email: null })),
    ...INTERVIEWERS.map(name => ({ user_id: userId(name), name, role: 'HiringManager', team: null, manager_user_id: null, email: null })),
  ];

  const requisitions: Row[] = [];
  const journeys: Journey[] = [];
  let candidateSeq = 0;
  let journeySeq = 0;
  let hireSeq = 0;
  let reqSeq = 0;
  const pickSource = (): [string, string] => {
    let roll = rng.next();
    for (const [raw, norm, p] of SOURCES) { if ((roll -= p) <= 0) return [raw, norm]; }
    return [SOURCES[0][0], SOURCES[0][1]];
  };
  const newCandidateId = () => `cand_demo_${++candidateSeq}`;
  const newHireId = () => `gh-app-${9100000 + ++hireSeq}`;

  // One sitting at a stage, with its panel and kit.
  const sittingAt = (stage: Sitting['stage'], dept: Dept, recruiter: string, start: Date, extra: Partial<Sitting> = {}): Sitting => {
    if (stage === 'SCREEN') return { stage, kit: 'Recruiter Screen', start, minutes: 30, interviewers: [recruiter], cards: {}, completed: true, ...extra };
    if (stage === 'HM_SCREEN') return { stage, kit: 'Hiring Manager Interview', start, minutes: 45, interviewers: [dept.hm], cards: {}, completed: true, ...extra };
    if (stage === 'FINAL') return { stage, kit: 'Final Interview', start, minutes: 45, interviewers: [dept.hm, dept.finalPanel], cards: {}, completed: true, ...extra };
    return { stage, kit: dept.kits[0], start, minutes: 60, interviewers: [dept.panel[0]], cards: {}, completed: true, ...extra };
  };
  // An onsite: two or three back-to-back sittings, one kit each.
  const onsiteDay = (dept: Dept, start: Date, panelOverride?: string[][]): Sitting[] => {
    const kits = dept.kits.slice(0, Math.min(dept.kits.length, rng.int(2, 3)));
    let at = new Date(start);
    if (at.getHours() > 14) at.setHours(rng.int(9, 13), 0, 0, 0);
    return kits.map((kit, index) => {
      const interviewers = panelOverride?.[index] ?? [dept.panel[(index + rng.int(0, 2)) % dept.panel.length]];
      const sitting: Sitting = { stage: 'ONSITE', kit, start: new Date(at), minutes: 60, interviewers, cards: {}, completed: true };
      at = addMinutes(at, 60);
      return sitting;
    });
  };
  // Cards for a held sitting: each interviewer files within a few working hours (in working
  // hours) unless `owed`; one that would land after now is still owed.
  const fileCards = (sittings: Sitting[], owed: (s: Sitting, interviewer: string, index: number) => boolean = () => false) => {
    for (const s of sittings) {
      if (!s.completed || s.cancelledAt) continue;
      const end = addMinutes(s.start, s.minutes);
      for (let index = 0; index < s.interviewers.length; index++) {
        const person = s.interviewers[index];
        if (owed(s, person, index)) { s.cards[person] = null; continue; }
        // Filed before the end of that working day when the interview left time for it, else the next morning.
        let at = end.getTime() + rng.int(0, 5) * 3600000 + rng.int(10, 50) * 60000;
        const close = new Date(end).setHours(16, 50, 0, 0);
        if (at > close && end.getTime() + 10 * 60000 <= close) at = close;
        const filed = nextWorkingMoment(at);
        s.cards[person] = filed.getTime() < nowTime ? filed : null;
      }
    }
  };

  /**
   * A journey forward from `applied` to `exit` (the last stage reached),
   * with a sitting at each interview stage. Returns the time the last stage
   * was settled (its sitting ended, or the entry for a stage with none).
   */
  const forward = (j: Journey, exit: StageKey) => {
    let at = j.applied;
    j.entries.push({ stage: 'APPLIED', at });
    for (const stage of STAGES.slice(1, STAGES.indexOf(exit) + 1)) {
      // The step out of the previous stage comes a working day or more after its sitting.
      // Review takes longer than the step after an interview.
      const enter = workTime(addDays(at, stage === 'SCREEN' ? rng.int(3, 8) : rng.int(1, 3)), 'forward');
      j.entries.push({ stage, at: enter });
      at = enter;
      if (stage === 'OFFER') { j.offerExtended = enter; break; }
      const start = workTime(addDays(enter, stage === 'ONSITE' ? rng.int(4, 8) : rng.int(1, 4)), 'forward');
      const sittings = stage === 'ONSITE' ? onsiteDay(j.dept, start) : [sittingAt(stage as Sitting['stage'], j.dept, j.recruiter, start)];
      j.sittings.push(...sittings);
      at = addMinutes(sittings[sittings.length - 1].start, sittings[sittings.length - 1].minutes);
    }
    return at;
  };

  /**
   * A hire, worked back from the day the offer was accepted: the path is
   * laid out forward, then moved by whole weeks (so weekdays stay weekdays)
   * until the offer lands just before the acceptance, which stays before now.
   */
  const hireJourney = (id: string, reqId: string, dept: Dept, acceptedDaysAgo: number, startAfterDays: [number, number]): Journey => {
    const j = blankJourney(id, reqId, dept, workTime(histAgo(acceptedDaysAgo + 30)));
    forward(j, 'OFFER');
    const target = histAgo(acceptedDaysAgo + 3).getTime();
    let weeks = Math.round((target - j.offerExtended!.getTime()) / (7 * DAY));
    // Whole calendar weeks: a weekday stays a weekday and 10 am stays 10 am across a clock change.
    const shift = (w: number) => {
      j.applied = addWeeks(j.applied, w);
      j.entries.forEach(e => { e.at = addWeeks(e.at, w); });
      j.sittings.forEach(s => { s.start = addWeeks(s.start, w); });
      j.offerExtended = addWeeks(j.offerExtended!, w);
    };
    shift(weeks);
    let accepted = workTime(addDays(j.offerExtended!, rng.int(1, 4)), 'forward');
    // Accepted before today: the same hire all day.
    while (accepted.getTime() >= day0.getTime()) { shift(-1); weeks--; accepted = workTime(addDays(j.offerExtended!, rng.int(1, 4)), 'forward'); }
    j.outcome = { kind: 'hired', at: accepted, extended: j.offerExtended!, start: startDay(addDays(accepted, rng.int(startAfterDays[0], startAfterDays[1]))) };
    j.expires = addDays(j.offerExtended!, 7);
    fileCards(j.sittings);
    j.named = true;
    j.rank = 50;
    return j;
  };

  /**
   * Someone who left the process after reaching `stage`, settled before
   * `cap`. A path that would run past it stops a stage earlier.
   */
  const resolvedJourney = (reqId: string, dept: Dept, applied: Date, stage: StageKey, cap: Date): Journey => {
    for (let index = STAGES.indexOf(stage); ; index--) {
      const j = blankJourney(`pending`, reqId, dept, applied);
      const settled = forward(j, STAGES[index]);
      if (settled.getTime() < cap.getTime() - 2 * DAY || index === 0) {
        j.id = newCandidateId();
        closeJourney(j, STAGES[index], settled, cap);
        fileCards(j.sittings);
        exitAfterCards(j, cap);
        return j;
      }
    }
  };

  // ── Closed roles and their hires ──
  // Oldest first, one or two to a role, the titles taken in turn.
  const hireDays = HIRE_DAYS.filter(d => d !== BACKEND_HIRE_DAY).sort((a, b) => b - a);
  const closedRoleHires: number[][] = [];
  for (let i = 0, k = 0; i < hireDays.length; k++) {
    const take = CLOSED_OPENINGS[k % CLOSED_OPENINGS.length];
    closedRoleHires.push(hireDays.slice(i, i + take));
    i += take;
  }
  closedRoleHires.forEach((hires, index) => {
    const spec = CLOSED_ROLES[index % CLOSED_ROLES.length];
    const dept = DEPTS[spec.dept];
    const reqId = `req_demo_${++reqSeq + 100}`;
    const hired = hires.map(d => stream(() => hireJourney(newHireId(), reqId, dept, d, [16, 34])));
    const opened = startOfDay(addDays(new Date(Math.min(...hired.map(j => j.applied.getTime()))), -main.int(12, 30)));
    const closedAt = new Date(Math.max(...hired.map(j => (j.outcome as { at: Date }).at.getTime())));
    journeys.push(...hired);
    // Everyone else on the role: exits at every stage, more on a role with two openings.
    const h = hires.length;
    const exits: Array<[StageKey, number]> = [['APPLIED', 6 * h], ['SCREEN', 2 * h], ['HM_SCREEN', 1 + h], ['ONSITE', h], ['FINAL', 1], ['OFFER', main.chance(0.3) ? 1 : 0]];
    for (const [stage, count] of exits) {
      for (let n = 0; n < count; n++) {
        const span = Math.max(DAY, closedAt.getTime() - opened.getTime() - 20 * DAY);
        const offset = main.next();
        const j = stream(() => resolvedJourney(reqId, dept, workTime(new Date(opened.getTime() + offset * span), 'forward'), stage, closedAt));
        j.named = j.applied.getTime() > anchorTime - 60 * DAY;
        j.rank = 80;
        journeys.push(j);
      }
    }
    requisitions.push(reqRow(reqId, spec, dept, opened, closedAt, hired.map((j, i) => ({ id: `${reqId}-op-${i + 1}`, status: 'closed', application_id: j.id.replace('gh-app-', ''), opened_at: iso(opened) }))));
  });

  function blankJourney(id: string, reqId: string, dept: Dept, applied: Date): Journey {
    return { id, reqId, dept, source: pickSource(), applied, entries: [], sittings: [], outcome: { kind: 'active' }, recruiter: dept.recruiter, named: false, rank: 90, seq: ++journeySeq };
  }

  /**
   * The decision comes after the feedback it rests on: an exit dated before a
   * scorecard moves to an hour after the last one, or, where that would pass
   * the cap, the late scorecards are filed before the exit instead.
   */
  function exitAfterCards(j: Journey, cap: Date) {
    const o = j.outcome;
    if (o.kind !== 'rejected' && o.kind !== 'withdrew' && o.kind !== 'declined') return;
    const cards = j.sittings.flatMap(s => Object.values(s.cards).filter((d): d is Date => !!d));
    if (!cards.length) return;
    const last = Math.max(...cards.map(d => d.getTime()));
    if (last < o.at.getTime()) return;
    const latest = lastWorkingBefore(Math.min(cap.getTime(), nowTime)).getTime();
    const after = nextWorkingMoment(last + 3600000).getTime();
    if (after <= latest) { o.at = new Date(after); return; }
    for (const s of j.sittings) {
      const end = addMinutes(s.start, s.minutes).getTime();
      for (const person of Object.keys(s.cards)) {
        const filed = s.cards[person];
        if (!filed || filed.getTime() < o.at.getTime()) continue;
        const room = o.at.getTime() - end;
        s.cards[person] = room > 20 * 60000 ? new Date(end + Math.floor(room / 2)) : null;
      }
    }
  }

  // The exit after the last stage reached: a rejection, a withdrawal, or a declined offer.
  // `kind` sets which, where a role's past is written out; otherwise the usual odds decide.
  function closeJourney(j: Journey, stage: StageKey, settled: Date, cap: Date, kind?: LeaverKind) {
    let at = workTime(addDays(settled, stage === 'APPLIED' ? rng.int(3, 10) : rng.int(1, 3)), 'forward');
    const latest = lastWorkingBefore(Math.min(cap.getTime(), nowTime)).getTime();
    if (at.getTime() > latest) at = new Date(Math.max(nextWorkingMoment(settled.getTime() + 3600000).getTime(), latest));
    if (stage === 'OFFER') {
      j.outcome = { kind: 'declined', at, extended: j.offerExtended! };
      return;
    }
    if (kind ? kind === 'withdrew' : rng.chance(stage === 'APPLIED' ? 0.08 : 0.18)) j.outcome = { kind: 'withdrew', at, stage, reason: rng.pick(WITHDRAW_REASONS) };
    else j.outcome = { kind: 'rejected', at, stage, reason: rng.pick(REJECT_REASONS[stage]) };
  }

  // ── Open roles ──
  const roleIds = {} as Record<OpenRoleKey, string>;
  OPEN_ROLES.forEach((spec, index) => {
    const dept = DEPTS[spec.dept];
    const reqId = `req_demo_${index + 1}`;
    roleIds[spec.key] = reqId;
    const opened = startOfDay(histAgo(spec.openedDaysAgo));
    const openings: Row[] = [];

    // Resolved applications over the role's life: steady, busier lately.
    const recentFrom = anchorTime - 84 * DAY;
    for (let t = opened.getTime() + 2 * DAY; t < anchorTime - 9 * DAY;) {
      const pace = t >= recentFrom ? spec.pace[1] : spec.pace[0];
      t += (7 * DAY / pace) * (0.6 + main.next() * 0.8);
      if (t >= anchorTime - 9 * DAY) break;
      const from = new Date(t);
      const roll = main.next();
      // Where they left: mostly at review. The busy backend role screens hard, so few of its many go further.
      const cut = spec.key === 'backend' ? [0.93, 0.975, 0.99, 0.998] : [0.72, 0.87, 0.95, 0.985];
      const stage: StageKey = roll < cut[0] ? 'APPLIED' : roll < cut[1] ? 'SCREEN' : roll < cut[2] ? 'HM_SCREEN' : roll < cut[3] ? 'ONSITE' : 'FINAL';
      // Settled before today: the same people all day.
      const j = stream(() => resolvedJourney(reqId, dept, workTime(from, 'forward'), stage, day0));
      j.named = true;
      j.rank = 70;
      journeys.push(j);
    }

    // The accepted offer on the Senior Backend Engineer: one of two openings filled.
    if (spec.key === 'backend') {
      const j = stream(() => hireJourney(newHireId(), reqId, dept, BACKEND_HIRE_DAY, [24, 30]));
      j.source = ['Referral', 'Referral'];
      j.rank = 0;
      journeys.push(j);
      openings.push({ id: `${reqId}-op-1`, status: 'closed', application_id: j.id.replace('gh-app-', ''), opened_at: iso(opened) });
    }
    while (openings.length < spec.openings) openings.push({ id: `${reqId}-op-${openings.length + 1}`, status: 'open', application_id: null, opened_at: iso(opened) });

    // Who is in play now.
    for (const stage of STAGES) {
      const count = spec.active[stage] ?? 0;
      for (let n = 0; n < count; n++) journeys.push(stream(() => activeJourney(spec, dept, reqId, stage, n)));
    }
    const row = reqRow(reqId, { title: spec.title, level: spec.level, family: spec.family, city: spec.city }, dept, opened, null, openings, spec.openings);
    row.headcount_type = spec.headcount;
    row.target_start_date = iso(startDay(addDays(now, spec.targetWeeks * 7)));
    requisitions.push(row);
  });

  // The Senior Backend Engineer's past applicants who left after the screen:
  // the few it passes still meet the usual losses at HM screen, interview and
  // final, so its funnel narrows past review too. Each on a stream of its own,
  // drawn after everyone else, so no one else's path moves.
  {
    const spec = OPEN_ROLES.find(item => item.key === 'backend') as OpenRoleSpec;
    const dept = DEPTS[spec.dept];
    const opened = startOfDay(histAgo(spec.openedDaysAgo));
    const late: StageKey[] = ['FINAL', 'ONSITE', 'ONSITE', 'HM_SCREEN', 'HM_SCREEN', 'HM_SCREEN'];
    late.forEach((stage, n) => {
      const outer = rng;
      rng = createRng(mixSeed(seed, 0x4c415445 + n));
      try {
        const from = new Date(opened.getTime() + (4 + n * 6 + rng.next() * 3) * DAY);
        const j = resolvedJourney(roleIds.backend, dept, workTime(from, 'forward'), stage, day0);
        j.named = true;
        j.rank = 70;
        journeys.push(j);
      } finally { rng = outer; }
    });
  }

  // Every shown role's past, written out so its funnel narrows the way a
  // real one does (PAST_LEAVERS): enough people decided at each stage that
  // the people in play further on do not make every step read near 100%.
  // Each on a stream of its own, drawn after everyone else, so no one
  // else's path or date moves; named after everyone else, so no name moves.
  // Anyone who sat an interview finished before the board's weeks, so the
  // names a screen shows stay apart.
  const written = new Set<Journey>();
  (Object.keys(PAST_LEAVERS) as OpenRoleKey[]).forEach((key, roleIndex) => {
    const spec = OPEN_ROLES.find(item => item.key === key) as OpenRoleSpec;
    const dept = DEPTS[spec.dept];
    const opened = startOfDay(histAgo(spec.openedDaysAgo));
    let n = 0;
    for (const [stage, rejected, withdrew] of PAST_LEAVERS[key] ?? []) {
      const kinds: LeaverKind[] = [...Array(rejected).fill('rejected'), ...Array(withdrew).fill('withdrew')];
      for (const kind of kinds) {
        const outer = rng;
        rng = createRng(mixSeed(seed, 0x50415354 + roleIndex * 0x100 + n++));
        try {
          const j = pastLeaver(roleIds[key], dept, opened, stage, kind);
          j.named = true;
          j.rank = 70;
          journeys.push(j);
          written.add(j);
        } finally { rng = outer; }
      }
    }
  });

  /**
   * Someone who left `stage` on an open role: applied after it opened, and
   * gone before the board's weeks when they sat an interview (a review exit
   * may come up to a few days ago). Draws again until the path fits.
   */
  function pastLeaver(reqId: string, dept: Dept, opened: Date, stage: StageKey, kind: LeaverKind): Journey {
    const cap = stage === 'APPLIED' ? day0 : histAgo(17);
    const room = cap.getTime() - opened.getTime() - (2 + LEAVER_SPAN[stage]) * DAY;
    for (let attempt = 0; attempt < 40; attempt++) {
      const applied = workTime(new Date(opened.getTime() + DAY + rng.next() * Math.max(DAY, room)), 'forward');
      const j = blankJourney('pending', reqId, dept, applied);
      const settled = forward(j, stage);
      if (settled.getTime() >= cap.getTime() - 2 * DAY) continue;
      j.id = newCandidateId();
      closeJourney(j, stage, settled, cap, kind);
      fileCards(j.sittings);
      exitAfterCards(j, cap);
      return j;
    }
    return resolvedJourney(reqId, dept, opened, stage, cap);
  }

  /**
   * An application in play: in `stage` now, with the stages before it laid
   * out backwards from its entry. What happens at the current stage is
   * scripted per role so the board and the table read as a working week:
   * interviews held and awaiting a decision, interviews booked, people just
   * moved, and, on one role, recruiter screens nobody has booked.
   */
  function activeJourney(spec: OpenRoleSpec, dept: Dept, reqId: string, stage: StageKey, n: number): Journey {
    const plan = PLANS[spec.key][stage]?.[n] ?? (stage === 'APPLIED' ? { age: rng.int(0, 5) } : { age: rng.int(1, 3) });
    // A held interview sits between the stage entry and now; the entry comes a day or more before it.
    // An invite still awaiting a reply, or one an interviewer declined, is for a slot still ahead.
    const ownStart = plan.sitting ? (plan.sitting.declined || plan.sitting.pending ? aheadTime(plan.sitting.at) : businessTime(plan.sitting.at)) : null;
    // A booking Greenhouse cancelled was made after the move into the stage, too.
    const cancelledSlot = plan.sitting?.cancelled !== undefined ? businessTime(plan.sitting.cancelled) : null;
    // Review waits in calendar days (no one meets anyone there); a stage with interviews in working days.
    let enter = stage === 'APPLIED'
      ? workTime(daysAgo(plan.age + 0.2 + rng.next() * 0.5))
      : workTime(workBack(now, plan.age));
    const jitter = 1 + rng.next();
    const earliest = Math.min(...[ownStart, cancelledSlot].filter((d): d is Date => !!d && d.getTime() < nowTime).map(d => d.getTime()));
    if (Number.isFinite(earliest) && enter.getTime() > earliest - 20 * 3600000) {
      enter = workTime(workBack(new Date(earliest), jitter));
    }
    const j = blankJourney(newCandidateId(), reqId, dept, enter);
    j.named = true;
    j.rank = 10 + (5 - STAGES.indexOf(stage));
    // Backwards from today's stage to the application.
    const path = STAGES.slice(0, STAGES.indexOf(stage) + 1);
    const entries: Array<{ stage: StageKey; at: Date }> = [{ stage, at: enter }];
    const sittings: Sitting[] = [];
    let cursor = enter;
    for (let i = path.length - 2; i >= 0; i--) {
      const prev = path[i];
      if (prev !== 'APPLIED' && prev !== 'OFFER') {
        const start = workTime(workBack(cursor, 0.6 + rng.next() * 1.4));
        const prevSittings = prev === 'ONSITE' ? onsiteDay(dept, start) : [sittingAt(prev, dept, j.recruiter, start)];
        // An onsite must end before the step out of it.
        const end = addMinutes(prevSittings[prevSittings.length - 1].start, prevSittings[prevSittings.length - 1].minutes);
        if (end >= cursor) { const shift = end.getTime() - cursor.getTime() + 3 * 3600000; prevSittings.forEach(s => { s.start = new Date(s.start.getTime() - shift); }); }
        sittings.unshift(...prevSittings);
        cursor = workTime(workBack(prevSittings[0].start, rng.int(prev === 'ONSITE' ? 4 : 1, prev === 'ONSITE' ? 7 : 4)));
      } else {
        cursor = workTime(workBack(cursor, rng.int(2, 6)));
      }
      entries.unshift({ stage: prev, at: cursor });
    }
    j.applied = entries[0].at;
    j.entries = entries;
    j.sittings = sittings;
    fileCards(j.sittings);
    // An offer out carries what Greenhouse's offer does: a proposed start and an expiry.
    if (stage === 'OFFER') { j.offerExtended = enter; j.expires = addDays(enter, 7); j.proposedStart = startDay(addDays(enter, 28)); return j; }
    // The current stage's own interview, if any.
    if (stage !== 'APPLIED' && plan.sitting) {
      const s = plan.sitting;
      const start = ownStart as Date;
      const cur = stage as Sitting['stage'];
      const sittingList = cur === 'ONSITE' ? onsiteDay(dept, start, s.panel) : [sittingAt(cur, dept, j.recruiter, start, s.panel ? { interviewers: s.panel[0] } : {})];
      // Held once it has ended; one under way now is still a booking (the calendar shows it in progress).
      const last = sittingList[sittingList.length - 1];
      const past = addMinutes(last.start, last.minutes).getTime() <= nowTime;
      for (const item of sittingList) {
        item.completed = past;
        // One person declines (the last seat of the day), one invite awaits a reply: never a whole panel.
        if (!past) item.responses = Object.fromEntries(item.interviewers.map((p, i) => [p, s.declined && item === last && i === item.interviewers.length - 1 ? 'declined' : s.pending && i === 0 ? 'needs_action' : 'accepted']));
      }
      if (past) fileCards(sittingList, (_, __, index) => !!s.owed && (s.owed === 'all' || index === 0));
      if (s.cancelled !== undefined) {
        // An earlier booking for the same stage that Greenhouse cancelled, then this one.
        // Cancelled in working hours, after the move into the stage and before the slot (and now).
        const first = cancelledSlot as Date;
        const latestCancel = lastWorkingBefore(Math.min(nowTime, first.getTime() - 3600000)).getTime();
        const cancelledAt = new Date(Math.max(Math.min(latestCancel, first.getTime() - DAY), enter.getTime() + 3600000));
        const cancelled: Sitting = { ...sittingList[0], start: first, completed: false, cards: {}, cancelledAt, responses: Object.fromEntries(sittingList[0].interviewers.map(p => [p, 'accepted'])) };
        j.sittings.push(cancelled);
        sittingList[0].reschedule = { count: 1, rebookedFrom: '', firstStartedAt: first };
      }
      j.sittings.push(...sittingList);
    }
    return j;
  }

  // ── Interviewers keep one booking at a time ──
  // Near now for every role, and over the whole life of the open roles (a role page lists them all).
  const openRoles = new Set(Object.values(roleIds));
  keepInterviewersFree(journeys, nowTime, j => openRoles.has(j.reqId), written);

  // ── Names ──
  // The people a screen can show come first, so they get the names no one
  // else shares: who is in play, who sat an interview near the board's week,
  // recent hires, then the Senior Backend Engineer's past applicants.
  const near = (d: Date) => Math.abs(d.getTime() - boardWeekStart.getTime()) < 21 * DAY;
  const visibility = (j: Journey) => {
    if (j.rank < 50) return j.rank;
    if (j.sittings.some(item => near(item.start))) return 20;
    if (j.outcome.kind === 'hired' && j.outcome.at.getTime() > anchorTime - 100 * DAY) return 30;
    if (j.reqId === roleIds.backend && j.sittings.length) return 40;
    return j.rank;
  };
  const ordered = [
    ...journeys.filter(j => j.named && !written.has(j)).map(j => ({ j, v: visibility(j) })).sort((a, b) => a.v - b.v || a.j.seq - b.j.seq).map(item => item.j),
    ...journeys.filter(j => j.named && written.has(j)),
  ];
  const pool = candidateNames(ordered.length, createRng(mixSeed(seed, 0x4e414d45)).shuffle);
  const names = new Map<string, string>();
  ordered.forEach((j, index) => { if (pool[index]) names.set(j.id, pool[index]); });

  // ── Rows ──
  const candidates: Row[] = [];
  const events: Row[] = [];
  let eventSeq = 0;
  const event = (j: Journey, type: string, at: Date, from: string | null, to: string | null, actor: string, metadata: Row | null = null): string => {
    const id = `ev_demo_${++eventSeq}`;
    events.push({ event_id: id, candidate_id: j.id, req_id: j.reqId, event_type: type, from_stage: from, to_stage: to, actor_user_id: userId(actor), event_at: iso(at), metadata });
    return id;
  };
  for (const j of journeys) {
    const recruiter = j.recruiter;
    // Each person's scorecard verdicts from their own stream.
    const verdicts = createRng(mixSeed(seed, 0x5643 + j.seq));
    // Stage moves.
    j.entries.forEach((entry, index) => {
      const from = index === 0 ? null : RAW[j.entries[index - 1].stage];
      event(j, 'STAGE_CHANGE', entry.at, from, RAW[entry.stage], recruiter);
    });
    // Interviews and scorecards.
    let cancelledId = '';
    for (const s of j.sittings) {
      const end = addMinutes(s.start, s.minutes);
      const metadata: Row = {
        started_at: iso(s.start), ended_at: iso(end), duration_min: s.minutes, interview_name: s.kit,
        interviewer_ids: s.interviewers.map(userId),
        responses: Object.fromEntries(s.interviewers.map(p => [userId(p), s.responses?.[p] ?? 'accepted'])),
      };
      if (s.cancelledAt) metadata.cancelled_at = iso(s.cancelledAt);
      if (s.reschedule) Object.assign(metadata, { reschedule_count: 1, rebooked_from: cancelledId || null, first_started_at: iso(s.reschedule.firstStartedAt), inherited_reschedules: 0, decline_tracked_moves: 1 });
      const type = s.completed ? (s.stage === 'SCREEN' ? 'SCREEN_COMPLETED' : 'INTERVIEW_COMPLETED') : 'INTERVIEW_SCHEDULED';
      const id = event(j, type, s.start, null, s.stage, recruiter, metadata);
      if (s.cancelledAt) cancelledId = id;
      if (!s.completed) continue;
      const advanced = j.entries.some(e => STAGES.indexOf(e.stage) > STAGES.indexOf(s.stage));
      for (const person of s.interviewers) {
        const filed = s.cards[person];
        if (!filed) continue;
        const positive = advanced || j.outcome.kind === 'hired' || (j.outcome.kind === 'active' && verdicts.chance(0.75));
        event(j, 'FEEDBACK_SUBMITTED', filed, null, s.stage, person, { interviewer_id: userId(person), overall_recommendation: positive ? verdicts.pick(['yes', 'yes', 'strong_yes']) : verdicts.pick(['no', 'no', 'definitely_not']) });
      }
    }
    const last = j.entries[j.entries.length - 1];
    const o = j.outcome;
    if (j.offerExtended) event(j, 'OFFER_EXTENDED', j.offerExtended, null, RAW.OFFER, recruiter);
    const row: Row = {
      candidate_id: j.id, req_id: j.reqId, source: j.source[0], normalized_source_category: j.source[1],
      applied_at: iso(j.applied), first_contacted_at: null,
      current_stage: RAW[last.stage], current_stage_entered_at: iso(last.at),
      disposition: 'Active', hired_at: null, rejected_at: null, withdrawn_at: null,
      offer_extended_at: iso(j.offerExtended), offer_accepted_at: null, planned_start_at: iso(j.proposedStart), offer_rejected_at: null,
      offer_expires_at: j.expires ? isoDay(j.expires) : null,
      rejection_reason: null, credited_to_id: userId(recruiter), sourced_by_id: j.source[0] === 'Sourced' ? userId(recruiter) : null,
      ats_candidate_id: null,
    };
    if (o.kind === 'hired') {
      event(j, 'OFFER_ACCEPTED', o.at, null, RAW.OFFER, recruiter, { planned_start_at: iso(o.start) });
      event(j, 'STAGE_CHANGE', o.at, RAW.OFFER, RAW.HIRED, recruiter);
      Object.assign(row, { disposition: 'Hired', current_stage: RAW.HIRED, current_stage_entered_at: iso(o.at), hired_at: iso(o.at), offer_accepted_at: iso(o.at), planned_start_at: iso(o.start) });
    } else if (o.kind === 'declined') {
      event(j, 'OFFER_DECLINED', o.at, RAW.OFFER, null, recruiter);
      Object.assign(row, { disposition: 'Withdrawn', withdrawn_at: iso(o.at), offer_rejected_at: iso(o.at), rejection_reason: 'Declined the offer' });
    } else if (o.kind === 'rejected') {
      event(j, 'REJECTION_SENT', o.at, RAW[o.stage], null, recruiter, { reason: o.reason });
      Object.assign(row, { disposition: 'Rejected', rejected_at: iso(o.at), rejection_reason: o.reason });
    } else if (o.kind === 'withdrew') {
      event(j, 'CANDIDATE_WITHDREW', o.at, RAW[o.stage], null, recruiter, { reason: o.reason });
      Object.assign(row, { disposition: 'Withdrawn', withdrawn_at: iso(o.at), rejection_reason: o.reason });
    }
    candidates.push(row);
  }
  events.sort((a, b) => String(a.event_at).localeCompare(String(b.event_at)) || String(a.event_id).localeCompare(String(b.event_id)));

  function reqRow(reqId: string, spec: { title: string; level: string; family: string; city: string }, dept: Dept, opened: Date, closed: Date | null, openings: Row[], openingsCount = openings.length): Row {
    const number = `TB-${1000 + Number(reqId.replace('req_demo_', '')) * 7}`;
    return {
      req_id: reqId, req_number: number, req_title: spec.title, function: dept.fn, job_family: spec.family, level: spec.level,
      location_type: spec.city === 'Remote' ? 'Remote' : 'Hybrid', location_region: 'AMER', location_city: spec.city === 'Remote' ? null : spec.city,
      comp_band_min: null, comp_band_max: null, opened_at: iso(opened), closed_at: iso(closed),
      status: closed ? 'Closed' : 'Open', hiring_manager_id: userId(dept.hm), recruiter_id: userId(dept.recruiter),
      business_unit: dept.bu, headcount_type: null, priority: null, target_start_date: null, openings_count: openingsCount,
      candidate_slate_required: false, search_firm_used: false,
      posted_external_at: closed ? null : iso(addDays(opened, 2)), posting_checked_at: closed ? null : iso(addDays(now, -1)),
      raw_data: { openings, openings_observed: true },
    };
  }

  return {
    company: DEMO_COMPANY,
    today: day0,
    now,
    boardWeekStart,
    requisitions,
    candidates,
    events,
    users,
    names,
    roles: roleIds,
    // The role that needs a look first (stalled review, a gap, pipeline at risk).
    heroReqIds: [roleIds.ae, roleIds.csm, roleIds.backend],
    stageMappings: DEMO_STAGE_MAPPINGS,
  };
}

/**
 * One booking per interviewer at a time. Near now (three weeks either side,
 * the weeks a screen shows), and on the roles `always` names, a candidate's sittings at a stage on a day that
 * overlap someone's other booking move together, half an hour at a time,
 * within the working day (that day first, then the working days around it):
 * a held interview stays held, before its first scorecard and between the
 * stage moves around it; a booked one stays ahead. Where only the hiring
 * manager and recruiter can be fitted, a panel seat goes to a free colleague.
 */
function keepInterviewersFree(journeys: Journey[], nowTime: number, always: (j: Journey) => boolean, written: ReadonlySet<Journey>) {
  interface Unit { j: Journey; sittings: Sitting[]; start: number; end: number; people: string[] }
  const units: Unit[] = [];
  for (const j of journeys) {
    const groups = new Map<string, Sitting[]>();
    for (const sitting of j.sittings) {
      if (sitting.cancelledAt) continue;
      const key = `${sitting.stage}|${startOfDay(sitting.start).getTime()}`;
      const list = groups.get(key);
      if (list) list.push(sitting); else groups.set(key, [sitting]);
    }
    for (const list of groups.values()) {
      units.push({
        j,
        sittings: list,
        start: Math.min(...list.map(item => item.start.getTime())),
        end: Math.max(...list.map(item => item.start.getTime() + item.minutes * 60000)),
        people: [...new Set(list.flatMap(item => item.interviewers))],
      });
    }
  }
  units.sort((a, b) => a.start - b.start);
  const busy = new Map<string, Array<[number, number]>>();
  const clash = (people: string[], start: number, end: number) => people.some(person => (busy.get(person) ?? []).some(([a, b]) => start < b && a < end));
  const book = (unit: Unit) => unit.people.forEach(person => {
    const list = busy.get(person);
    if (list) list.push([unit.start, unit.end]); else busy.set(person, [[unit.start, unit.end]]);
  });
  const checked = (unit: Unit) => Math.abs(unit.start - nowTime) < 21 * DAY || always(unit.j) || written.has(unit.j);
  units.filter(unit => !checked(unit)).forEach(book);
  // The people written in last take what is left, so no one else's booking moves for them.
  for (const unit of [...units.filter(unit => checked(unit) && !written.has(unit.j)), ...units.filter(unit => written.has(unit.j))]) {
    if (!clash(unit.people, unit.start, unit.end)) { book(unit); continue; }
    const held = unit.sittings.every(item => item.completed);
    const length = unit.end - unit.start;
    const cards = unit.sittings.flatMap(item => Object.values(item.cards).filter((d): d is Date => !!d).map(d => d.getTime()));
    const firstCard = cards.length ? Math.min(...cards) : Infinity;
    const o = unit.j.outcome;
    const moments = [...unit.j.entries.map(e => e.at.getTime()), ...(o.kind === 'active' ? [] : [o.at.getTime()])];
    const after = Math.max(unit.j.applied.getTime(), ...moments.filter(t => t < unit.start));
    const before = Math.min(Infinity, ...moments.filter(t => t > unit.start));
    // A slot where `who` are all free: the same day first, then the working days either side.
    const fixed = new Set([unit.j.dept.hm, unit.j.recruiter]);
    const findSlot = (who: string[]): number | null => {
      for (const days of [0, -1, 1, -2, 2]) {
        const base = addDays(new Date(unit.start), days);
        if (!isWorkingDay(base)) continue;
        const opens = new Date(base).setHours(9, 0, 0, 0);
        const closes = new Date(base).setHours(17, 30, 0, 0);
        for (let step = days === 0 ? 1 : 0; step <= 16; step++) {
          for (const direction of step === 0 ? [1] : [1, -1]) {
            const delta = base.getTime() - unit.start + direction * step * 30 * 60000;
            const start = unit.start + delta;
            const end = start + length;
            if (start < opens || end > closes || start <= after || end >= before) continue;
            if (held ? end > nowTime || end >= firstCard : start <= nowTime) continue;
            if (!clash(who, start, end)) return delta;
          }
        }
      }
      return null;
    };
    // Everyone free, else the hiring manager and recruiter free (a panel seat can change hands below).
    const delta = findSlot(unit.people) ?? findSlot(unit.people.filter(person => fixed.has(person)));
    if (delta !== null) {
      unit.sittings.forEach(item => { item.start = new Date(item.start.getTime() + delta); });
      unit.start += delta;
      unit.end += delta;
    }
    // A panel seat still taken goes to a colleague from the same panel who
    // is free then (never the hiring manager's or the recruiter's).
    if (clash(unit.people, unit.start, unit.end)) {
      for (const sitting of unit.sittings) {
        const start = sitting.start.getTime();
        const end = start + sitting.minutes * 60000;
        sitting.interviewers = sitting.interviewers.map(person => {
          if (fixed.has(person) || !clash([person], start, end)) return person;
          const free = unit.j.dept.panel.find(other => !fixed.has(other) && !sitting.interviewers.includes(other) && !clash([other], start, end));
          if (!free) return person;
          if (person in sitting.cards) { sitting.cards[free] = sitting.cards[person]; delete sitting.cards[person]; }
          if (sitting.responses && person in sitting.responses) { sitting.responses[free] = sitting.responses[person]; delete sitting.responses[person]; }
          return free;
        });
      }
      unit.people = [...new Set(unit.sittings.flatMap(item => item.interviewers))];
    }
    book(unit);
  }
}

/**
 * A start date: a Monday, at local noon. Every screen then reads the same
 * calendar day, whichever of them reads it as a day or as an instant.
 */
function startDay(from: Date): Date {
  let day = from.getDay() === 1 ? from : nextMonday(from);
  // A Monday holiday moves the start to the Tuesday.
  while (!isWorkingDay(day)) day = addDays(day, 1);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 12);
}

/** A day's date, as Greenhouse writes an offer's expiry. */
function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** A stream's seed: the company's seed and the stream's number, mixed (splitmix-style). */
function mixSeed(seed: number, n: number): number {
  let x = (seed ^ Math.imul(n + 0x9e3779b9, 0x85ebca6b)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

/**
 * US public holidays the example company takes off: New Year's Day, Memorial
 * Day, July 4, Labor Day, Thanksgiving, December 24 and 25. Nobody
 * interviews, files a scorecard or starts on them.
 */
export function isHoliday(d: Date): boolean {
  const m = d.getMonth();
  const day = d.getDate();
  const dow = d.getDay();
  if ((m === 0 && day === 1) || (m === 6 && day === 4) || (m === 11 && (day === 24 || day === 25))) return true;
  if (m === 4 && dow === 1 && day > 24) return true; // last Monday in May
  if (m === 8 && dow === 1 && day <= 7) return true; // first Monday in September
  if (m === 10 && dow === 4 && day >= 22 && day <= 28) return true; // fourth Thursday in November
  return false;
}

export function isWorkingDay(d: Date): boolean {
  return !isWeekend(d) && !isHoliday(d);
}

/** The working day before `d`, at 4 pm. */
function previousWorkingDay(d: Date): Date {
  let out = addDays(d, -1);
  while (!isWorkingDay(out)) out = addDays(out, -1);
  out.setHours(16, 0, 0, 0);
  return out;
}

/** The working day after `d`, at its start (workTime then picks the hour). */
function nextWorkingDay(d: Date): Date {
  let out = startOfDay(addDays(d, 1));
  while (!isWorkingDay(out)) out = addDays(out, 1);
  return out;
}

// ── Each shown role's past ────────────────────────────────────────────────

type LeaverKind = 'rejected' | 'withdrew';

/**
 * Past applicants written out on the roles the page shows, by the stage they
 * left: [stage, rejected by the company, withdrew]. At Offer, each declined.
 * With the people in play counted as moving on, each role's funnel reads:
 * Review → Recruiter screen 20–50%, Recruiter screen → HM screen 35–70%,
 * HM screen → Interview and Interview → Final 40–80%, Final → Offer 50–90%.
 */
const PAST_LEAVERS: Partial<Record<OpenRoleKey, Array<[StageKey, number, number]>>> = {
  // The old backfill: its one offer was declined, and the search went on.
  ae: [['APPLIED', 5, 1], ['SCREEN', 3, 1], ['ONSITE', 1, 1], ['FINAL', 1, 0], ['OFFER', 1, 0]],
  // A busy inbound role: most applications end at review (under 100 ever
  // reviewed, so the compact Review box fits its count beside the check).
  csm: [['APPLIED', 42, 4], ['SCREEN', 8, 2], ['HM_SCREEN', 2, 1], ['ONSITE', 1, 1]],
  // One of its offers was declined before the other was accepted.
  backend: [['APPLIED', 9, 1], ['SCREEN', 12, 3], ['HM_SCREEN', 1, 1], ['OFFER', 1, 0]],
};

/** The longest a path to each stage runs, in days, from application to its last sitting (see forward). */
const LEAVER_SPAN: Record<StageKey, number> = { APPLIED: 0, SCREEN: 14, HM_SCREEN: 22, ONSITE: 34, FINAL: 41, OFFER: 44 };

// ── What each role's people are doing now ─────────────────────────────────

interface Plan {
  /** Days in the current stage: calendar days at Review, working days at a stage with interviews. */
  age: number;
  sitting?: {
    /** Working days from today (see businessTime): negative was held, positive is booked (or held, if earlier today than now). */
    at: number;
    /** Held: scorecards owed (the first interviewer's, or all). */
    owed?: 'first' | 'all';
    declined?: boolean;
    pending?: boolean;
    /** An earlier booking at this offset that Greenhouse cancelled. */
    cancelled?: number;
    panel?: string[][];
  };
}

const PLANS: Record<OpenRoleKey, Partial<Record<StageKey, Plan[]>>> = {
  backend: {
    SCREEN: [{ age: 3, sitting: { at: 1.2 } }, { age: 4, sitting: { at: -0.4 } }, { age: 1, sitting: { at: 5.3 } }],
    HM_SCREEN: [{ age: 5, sitting: { at: -2.6, owed: 'all' } }, { age: 2, sitting: { at: 0.75 } }],
    ONSITE: [
      { age: 4, sitting: { at: -1.2, panel: [['Imani Brooks'], ['Imani Brooks', 'Owen Gallagher']] } },
      { age: 6, sitting: { at: -3.1, owed: 'first' } },
      { age: 3, sitting: { at: 2.1 } },
      { age: 2, sitting: { at: 0.5, declined: true } },
    ],
    FINAL: [{ age: 3, sitting: { at: 1.6 } }],
    OFFER: [{ age: 2 }],
  },
  designer: {
    SCREEN: [{ age: 2, sitting: { at: 0.3 } }, { age: 3, sitting: { at: 3.6, pending: true } }, { age: 4, sitting: { at: -2.1, owed: 'all' } }],
    HM_SCREEN: [{ age: 5, sitting: { at: -3.6 } }, { age: 2, sitting: { at: 1.5 } }],
    ONSITE: [{ age: 4, sitting: { at: 2.1 } }, { age: 2, sitting: { at: 6.2 } }],
    FINAL: [{ age: 4, sitting: { at: -1.3, owed: 'first' } }, { age: 3, sitting: { at: -0.6 } }, { age: 2, sitting: { at: 0.9 } }],
  },
  ae: {
    // An old role whose review queue has stalled: most applications have waited weeks.
    APPLIED: [{ age: 2 }, { age: 4 }, { age: 9 }, { age: 12 }, { age: 15 }, { age: 17 }, { age: 19 }, { age: 22 }, { age: 24 }, { age: 26 }, { age: 29 }, { age: 31 }, { age: 34 }, { age: 38 }],
    SCREEN: [{ age: 4, sitting: { at: 1.4, cancelled: -1.8 } }],
  },
  analyst: {
    SCREEN: [{ age: 3, sitting: { at: -1.1, owed: 'all' } }, { age: 2, sitting: { at: 2.4 } }],
    HM_SCREEN: [{ age: 3, sitting: { at: 0.2 } }, { age: 1, sitting: { at: 7.4 } }],
    ONSITE: [{ age: 6, sitting: { at: -2.4, owed: 'first' } }],
  },
  csm: {
    SCREEN: [
      { age: 9 }, { age: 11 }, { age: 13 }, { age: 15 }, { age: 17 }, { age: 19 },
      { age: 2, sitting: { at: 0.6 } }, { age: 3, sitting: { at: 3.2, cancelled: 1.3 } },
    ],
    HM_SCREEN: [{ age: 2, sitting: { at: 1.8 } }, { age: 4, sitting: { at: -0.5 } }],
    ONSITE: [{ age: 3, sitting: { at: 2.3 } }, { age: 5, sitting: { at: -0.7 } }],
    FINAL: [{ age: 2, sitting: { at: 3.1 } }, { age: 4, sitting: { at: -1.4 } }],
  },
  em: {
    SCREEN: [{ age: 3, sitting: { at: -0.4, owed: 'all' } }, { age: 1, sitting: { at: 4.5 } }],
    HM_SCREEN: [{ age: 4, sitting: { at: -1.8, owed: 'all' } }, { age: 3, sitting: { at: 3.4 } }],
    FINAL: [{ age: 4, sitting: { at: -1.6 } }, { age: 2, sitting: { at: 5.6 } }],
    OFFER: [{ age: 4 }],
  },
};
