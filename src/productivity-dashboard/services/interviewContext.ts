/**
 * interviewContext — one interview classification per run (R7,
 * docs/unbooked-interviews-2026-10-11.md).
 *
 * Every consumer that counts interviews held or sums interview hours reads
 * the same three things at one clock:
 *   classification  productivityClassificationOf over the rows given (the one
 *                   held rule, cached per events array and clock). The rule
 *                   works per candidate, so a source-filtered slice's held
 *                   sittings are the store's for those candidates.
 *   bookedKits      the kits ever booked (the never-booked rule's set), from
 *                   the whole loaded data: pass the store's set with a slice.
 *   lengthMedians   bookedLengthMedians over the STORE's classification only.
 *                   Built here when the rows are the store; with a slice, the
 *                   caller passes the store's medians it kept, else null.
 *                   Never built from a slice: one person, one estimate.
 * Across the metrics Worker boundary (useMetricsCalculation): a run on the
 * store rows posts its medians back ('length-medians'); the main thread keeps
 * the last ones, across new store arrays, and sends them with every slice
 * run. A Worker on a slice with none asks ('medians-required'); only when
 * none were ever kept does the main thread work them out from the store, once.
 */

import type { Candidate, Event, User } from '../types/entities';
import { bookedKitsOf, type SittingRuleOptions } from './interviewCalendarService';
import { bookedLengthMedians, interviewPersonKeyOf, type BookedLengthMedians, type InterviewPersonKeyOf } from './interviewLength';
import { productivityClassificationOf, type ClassificationEntry } from './recruiterProductivityService';

export interface InterviewContextOptions {
  /** DashboardConfig.countScorecardOnlyInterviews (unset means on). */
  countScorecardOnly?: boolean;
  /** DashboardConfig.timezone. */
  timezone?: string;
  /** DashboardConfig.interviewSteps: the admin's step mapping. */
  interviewSteps?: SittingRuleOptions['interviewSteps'];
  /** The hours after its end a booked slot lapses; unset is the calendar default. */
  staleHours?: number;
  /** Every user, for the person key (aliases by email). Omitted: ids are only read in the recruiter form. */
  users?: readonly User[];
  /** bookedKitsOf over the whole store when the events given are not the whole store; omitted, they are asked. */
  bookedKits?: ReadonlySet<string>;
  /**
   * Are the rows given the whole store (no source filter)? Unset means yes.
   * When false, medians are never built from them: `storeLengthMedians` or null.
   */
  rowsAreStore?: boolean;
  /** The store's medians, kept from an earlier run on the store rows, for a run on a slice. */
  storeLengthMedians?: BookedLengthMedians | null;
}

export interface InterviewContext {
  classification: ClassificationEntry;
  bookedKits: ReadonlySet<string>;
  /** The store's medians; null on a slice when the store's were not given. */
  lengthMedians: BookedLengthMedians | null;
  /** The key lengthMedians were built under: the one consumers credit and look people up with. */
  personKeyOf: InterviewPersonKeyOf;
}

/** Medians per classification entry (itself kept per events array and clock), per person key. */
const MEDIANS_CACHE = new WeakMap<ClassificationEntry, { personKeyOf: InterviewPersonKeyOf; lengthMedians: BookedLengthMedians }>();

/**
 * The run's interview context over these events and candidates at `asOf`.
 * The same arrays, clock window and options (users by content) return the
 * same classification and medians without classifying again.
 */
export function interviewContextOf(
  events: Event[],
  candidates: Candidate[],
  asOf: Date,
  options: InterviewContextOptions = {},
): InterviewContext {
  const countScorecardOnly = options.countScorecardOnly ?? true;
  const bookedKits = options.bookedKits ?? bookedKitsOf(events);
  const classification = productivityClassificationOf(
    events, candidates, asOf,
    { countScorecardOnly, timezone: options.timezone, bookedKits, interviewSteps: options.interviewSteps },
    options.staleHours,
  );
  const personKeyOf = interviewPersonKeyOf(options.users);
  if (options.rowsAreStore === false) {
    const given = options.storeLengthMedians ?? null;
    return { classification, bookedKits, lengthMedians: given, personKeyOf: given?.keyOf ?? personKeyOf };
  }
  let kept = MEDIANS_CACHE.get(classification);
  if (!kept || kept.personKeyOf !== personKeyOf) {
    kept = { personKeyOf, lengthMedians: bookedLengthMedians(classification.sittings, personKeyOf) };
    MEDIANS_CACHE.set(classification, kept);
  }
  return { classification, bookedKits, lengthMedians: kept.lengthMedians, personKeyOf };
}
