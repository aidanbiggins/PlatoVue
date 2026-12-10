/**
 * interviewLength — how long an interview took, for hours figures
 * (docs/unbooked-interviews-2026-10-11.md, R4, the owner's option 2).
 *
 * An interview recorded by scorecard alone has no slot, so its length is not
 * recorded. It is estimated, in this order:
 *   slot         the sitting's own booked length (durationMin, > 0)
 *   own-median   the median booked length of the person's own interviews at
 *                the same stage (one booked sample is enough)
 *   org-median   the organization's median booked length at the stage
 *   none         no booked interview at the stage: the length is unknown
 *                (minutes null). Never 0.
 * Screens then keep the capacity config default where one exists today
 * (resolveScreenLoad); that step belongs to the consumer, not here.
 *
 * Samples: sittings with status completed or held, a real booked length
 * (finite, > 0) and no cancellation. A recorded sitting is never a sample (it
 * has no slot). The median of an even count is the mean of the middle two.
 * Medians are built from the unfiltered store's classification over all
 * loaded data (no time window), never from a source-filtered slice;
 * interviewContextOf enforces it (a slice gets the store's kept medians or
 * null), so a person has one estimate on every page.
 *
 * An estimate never enters a truth field: nothing here writes durationMin,
 * endedAt or metadata. The calendar keeps "no end recorded".
 *
 * Who a sample belongs to (one person key, interviewPersonKeyOf):
 *   - Greenhouse writes every user twice, `gh-recruiter-<n>` and `gh-hm-<n>`,
 *     and records interviewers in the HM form. The key reads every id in the
 *     recruiter form (recruiterFormOf, the screen-credit rule), so a card's
 *     `gh-hm-<n>` interviewer and the same person's `gh-recruiter-<n>`
 *     bookings land on one key.
 *   - PlatoVue records that share an email are one person (samePersonIdsOf,
 *     the 2026-09-30 alias rule Productivity rows use). The key is that
 *     person's primary record, in the recruiter form; both Greenhouse forms
 *     of an id are asked for an alias, since either may be the one loaded.
 *   - Placeholder ids have no key (dropped, as screenCredit drops them).
 *   - For SCREEN, a sample's persons are the screen credit's performers
 *     (screenCreditOf on the booking: its interviewers, else its organizer),
 *     the same people the screen is credited to, so the lookup key for a
 *     credited screen equals the key its median was built under. Other
 *     stages: every interviewer on the sitting.
 * Consumers build the medians and look people up with the same key function;
 * interviewMinutes applies the medians' own key to the id it is given, so a
 * raw interviewer id, a recruiter id or an alias all find the same median.
 */

import type { User } from '../types/entities';
import type { CalendarStage, ClassifiedSitting } from './interviewCalendarService';
import { recruiterFormOf, screenCreditOf } from './enrichment/screenCredit';
import { isPlaceholderRecruiterId } from './enrichment/selectors';
import { samePersonIdsOf } from './outreachService';

/** One person's key for interview lengths; null for a placeholder or a missing id. */
export type InterviewPersonKeyOf = (id: string | null | undefined) => string | null;

const recruiterKeyOnly: InterviewPersonKeyOf = id => {
  if (!id) return null;
  const key = recruiterFormOf(id.trim());
  return isPlaceholderRecruiterId(key) ? null : key;
};

const GH_RECRUITER_PREFIX = 'gh-recruiter-';
/** Per users array, and the last users list by content (the metrics Worker gets a fresh copy every run). */
const PERSON_KEY_CACHE = new WeakMap<readonly User[], InterviewPersonKeyOf>();
let lastByContent: { fingerprint: string; keyOf: InterviewPersonKeyOf } | null = null;

/**
 * The one person key interview lengths are built and looked up under (see
 * the module header). Without users, ids are only read in the recruiter
 * form. Kept per users array and per users content, so equal lists give the
 * same function (and the medians kept under it are found again).
 *
 * The key is a fixed point: keyOf(keyOf(id)) === keyOf(id). When a
 * Greenhouse twin pair's two records sit in different email groups, the
 * groups are one person and resolve to one key.
 */
export function interviewPersonKeyOf(users?: readonly User[] | null): InterviewPersonKeyOf {
  if (!users) return recruiterKeyOnly;
  const kept = PERSON_KEY_CACHE.get(users);
  if (kept) return kept;
  const fingerprint = JSON.stringify(users);
  if (lastByContent?.fingerprint === fingerprint) {
    PERSON_KEY_CACHE.set(users, lastByContent.keyOf);
    return lastByContent.keyOf;
  }
  const samePerson = samePersonIdsOf(users as User[]);
  // One step: the id's alias primary, in the recruiter form.
  const step = (form: string): string => {
    // A person may be loaded as either Greenhouse record, so both forms are
    // asked for an alias (the recruiter form first); none: the id itself.
    const hmForm = form.startsWith(GH_RECRUITER_PREFIX) ? `gh-hm-${form.slice(GH_RECRUITER_PREFIX.length)}` : form;
    for (const id of [form, hmForm]) {
      const person = samePerson.personOf(id);
      if (person !== id) return recruiterFormOf(person);
    }
    return form;
  };
  const resolved = new Map<string, string | null>();
  const keyOf: InterviewPersonKeyOf = id => {
    if (!id) return null;
    const form = recruiterFormOf(id.trim());
    if (isPlaceholderRecruiterId(form)) return null;
    const known = resolved.get(form);
    if (known !== undefined) return known;
    // Step until the key stops moving; a cycle (two groups pointing at each
    // other through a twin pair) settles on its smallest member.
    const seen: string[] = [form];
    let key = form;
    for (;;) {
      const next = step(key);
      if (next === key) break;
      if (seen.includes(next)) { key = seen.slice(seen.indexOf(next)).sort()[0]; break; }
      seen.push(next);
      key = next;
    }
    const result = isPlaceholderRecruiterId(key) ? null : key;
    for (const s of seen) if (!resolved.has(s)) resolved.set(s, result);
    return result;
  };
  PERSON_KEY_CACHE.set(users, keyOf);
  lastByContent = { fingerprint, keyOf };
  return keyOf;
}

/** A median booked length and how many booked interviews it is the median of. */
export interface LengthMedian {
  minutes: number;
  n: number;
}

export interface BookedLengthMedians {
  /** Person key → stage → the person's median booked length there. */
  byPerson: Map<string, Map<CalendarStage, LengthMedian>>;
  /** Stage → the organization's median booked length there (each sitting once). */
  byStage: Map<CalendarStage, LengthMedian>;
  /** The key the medians were built under; interviewMinutes looks people up with it. */
  keyOf: InterviewPersonKeyOf;
}

function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** A booked length a median may read: finite and above zero. */
const realLength = (minutes: number | null | undefined): minutes is number =>
  typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0;

/** Is this sitting a sample: held by its booking (completed or held), with a real booked length, never cancelled? */
export function isLengthSample(s: Pick<ClassifiedSitting, 'status' | 'durationMin' | 'cancelledAt'>): boolean {
  return (s.status === 'completed' || s.status === 'held') && s.cancelledAt == null && realLength(s.durationMin);
}

/** The persons a sample sitting's length counts for, each once, by key. */
function samplePersonsOf(s: ClassifiedSitting, keyOf: InterviewPersonKeyOf): string[] {
  const ids = s.stage === 'SCREEN' ? screenCreditOf(s.event).performerIds : s.interviewerIds;
  const keys = new Set<string>();
  for (const id of ids) {
    const key = keyOf(id);
    if (key) keys.add(key);
  }
  return [...keys];
}

/**
 * Median booked lengths per (person, stage) and per stage, from the sittings
 * of one classification (pass the unfiltered store's, over all loaded data).
 */
export function bookedLengthMedians(sittings: readonly ClassifiedSitting[], personKeyOf: InterviewPersonKeyOf): BookedLengthMedians {
  const perPerson = new Map<string, Map<CalendarStage, number[]>>();
  const perStage = new Map<CalendarStage, number[]>();
  for (const s of sittings) {
    if (!isLengthSample(s)) continue;
    const minutes = s.durationMin as number;
    const org = perStage.get(s.stage);
    if (org) org.push(minutes); else perStage.set(s.stage, [minutes]);
    for (const key of samplePersonsOf(s, personKeyOf)) {
      let stages = perPerson.get(key);
      if (!stages) { stages = new Map(); perPerson.set(key, stages); }
      const list = stages.get(s.stage);
      if (list) list.push(minutes); else stages.set(s.stage, [minutes]);
    }
  }
  const toMedian = (values: number[]): LengthMedian => ({ minutes: medianOf(values), n: values.length });
  const byPerson = new Map<string, Map<CalendarStage, LengthMedian>>();
  for (const [key, stages] of perPerson) {
    byPerson.set(key, new Map([...stages].map(([stage, values]) => [stage, toMedian(values)])));
  }
  const byStage = new Map([...perStage].map(([stage, values]) => [stage, toMedian(values)]));
  return { byPerson, byStage, keyOf: personKeyOf };
}

/** Where an interview's length comes from. */
export type InterviewLengthBasis = 'slot' | 'own-median' | 'org-median' | 'none';

export interface InterviewLengthEstimate {
  /** Minutes; null when unknown (basis 'none'). Never 0 for unknown. */
  minutes: number | null;
  basis: InterviewLengthBasis;
  /** Booked interviews behind the number: 1 for the sitting's own slot, the median's sample size, 0 when none. */
  n: number;
  stage: CalendarStage;
}

/**
 * How long `sitting` took, for `personId` (any of their ids: raw interviewer
 * id, recruiter id or alias; the medians' key is applied here). Slot first,
 * then the person's own median at the stage, then the org's, else unknown.
 * A slot of 0 minutes is not a length (the medians skip it too).
 */
export function interviewMinutes(
  sitting: Pick<ClassifiedSitting, 'stage' | 'durationMin'>,
  personId: string | null | undefined,
  medians: BookedLengthMedians,
): InterviewLengthEstimate {
  const stage = sitting.stage;
  if (realLength(sitting.durationMin)) return { minutes: sitting.durationMin, basis: 'slot', n: 1, stage };
  const key = medians.keyOf(personId);
  const own = key ? medians.byPerson.get(key)?.get(stage) : undefined;
  if (own && own.n >= 1) return { minutes: own.minutes, basis: 'own-median', n: own.n, stage };
  const org = medians.byStage.get(stage);
  if (org && org.n >= 1) return { minutes: org.minutes, basis: 'org-median', n: org.n, stage };
  return { minutes: null, basis: 'none', n: 0, stage };
}

const STAGE_NOUN: Record<CalendarStage, [string, string]> = {
  SCREEN: ['screen', 'screens'],
  HM_SCREEN: ['HM screen', 'HM screens'],
  ONSITE: ['onsite', 'onsites'],
  FINAL: ['final', 'finals'],
};

const minutesText = (minutes: number) => `${Math.round(minutes * 10) / 10} min`;

/**
 * The basis line an evidence row or a total carries:
 * "15 min booked slot", "est. 15 min, own median of 12 booked screens",
 * "est. 30 min, org median of 500 booked screens", "length unknown".
 */
export function lengthBasisText(est: InterviewLengthEstimate): string {
  if (est.minutes === null || est.basis === 'none') return 'length unknown';
  if (est.basis === 'slot') return `${minutesText(est.minutes)} booked slot`;
  const [one, many] = STAGE_NOUN[est.stage];
  const who = est.basis === 'own-median' ? 'own' : 'org';
  return `est. ${minutesText(est.minutes)}, ${who} median of ${est.n} booked ${est.n === 1 ? one : many}`;
}
