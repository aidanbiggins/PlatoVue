/**
 * screenLoad — what recruiters actually spend on screens, from the ATS.
 *
 * The workload model assumes 30 minutes per screen for every candidate a
 * pipeline still needs. That is an assumption about the future. The ATS
 * records the screens that happened, so the load a recruiter is actually
 * carrying can be measured instead. This module does the measuring;
 * lifecycleWorkloadService decides what to do with it.
 *
 * Which screens (docs/unbooked-interviews-2026-10-11.md, R1/R2): screens
 * HELD, read from the one held rule (classifyInterviewSittings): a sitting at
 * stage SCREEN whose status is completed (Greenhouse marked it done), held (a
 * scorecard was filed against the booked slot) or recorded (a scorecard is
 * the only record; only while config.countScorecardOnlyInterviews is on,
 * which the classification already applied). One screen counts once
 * (groupLoops: one candidate's sittings that share a Greenhouse interview
 * step or a day), in the week of its first sitting, the weekly funnel's
 * "Screens held" rule. Each person who sat it (screenCreditOfSitting) is
 * credited with it once.
 *
 * How long (R4, the owner's option 2): each sitting's length is its booked
 * slot; a screen with no slot (recorded by scorecard, or booked with no
 * length) is estimated at the person's own median booked screen length,
 * else the org's (interviewMinutes over the store's medians). Estimates are
 * counted apart from measured minutes, and a screen whose length is unknown
 * is counted as unknown, never as 0. Nothing here writes an estimate into a
 * sitting.
 *
 * A window with no screens in it, for anyone, has no observations at all and
 * the model stays on its assumption — a stale sync must not read as a team
 * that stopped screening.
 */

import { addWeeks, startOfWeek, subWeeks } from 'date-fns';
import type { Candidate, Event, User } from '../types/entities';
import type { DashboardConfig } from '../types/config';
import type { EvidenceRef } from '../types/evidence';
import { SCREEN_CREDIT_REASON, screenCreditOfSitting, type ScreenCreditBasis } from './enrichment/screenCredit';
import {
  heldCountsAt,
  groupLoops,
  interviewStatusLabel,
  isHeldStatus,
  type CalendarVisit,
  type ClassifiedSitting,
} from './interviewCalendarService';
import {
  interviewMinutes,
  lengthBasisText,
  type BookedLengthMedians,
  type InterviewLengthEstimate,
} from './interviewLength';
import { interviewContextOf } from './interviewContext';

/** The interviews a screen-load or runway pass reads, and the store's booked-length medians. */
export interface ScreenSittings {
  /** Classified sittings (interviewContextOf(...).classification.sittings), any stage and status; held SCREEN ones are read. */
  sittings: readonly ClassifiedSitting[];
  /** The store's booked-length medians; null when they are not known (lengths of unbooked screens are then unknown). */
  lengthMedians: BookedLengthMedians | null;
}

export interface RecruiterScreenObservation {
  recruiterId: string;
  /** Screens held in each full week of the window, oldest first (one per screen the person sat). */
  weeklyCounts: number[];
  /** Median of weeklyCounts — zero weeks included, they are real. */
  screensPerWeek: number;
  /** Booked slot lengths of the person's screens in the window, minutes: measured. */
  durationsMin: number[];
  /** Every known length of the person's screens in the window: the booked slot, else the estimate. */
  lengthsMin: number[];
  /** Median of lengthsMin; null when no screen of theirs in the window has a known length. */
  medianDurationMin: number | null;
  /** The person's screens in the window by where their length came from: a booked slot, an estimate (own or org median), unknown. */
  bookedScreens: number;
  estimatedScreens: number;
  unknownLengthScreens: number;
  /** Minutes behind those lengths: booked slots, and estimates. */
  measuredMinutes: number;
  estimatedMinutes: number;
  /** The screens counted in `weeklyCounts`, each with its first sitting's time, credit rule, status and length basis. */
  screens: EvidenceRef[];
}

export interface ScreenLoadObservations {
  windowWeeks: number;
  /** Inclusive start of the first full week. */
  windowStart: Date;
  /** Exclusive end: the start of the current, incomplete week. */
  windowEnd: Date;
  /** True when at least one screen, by anyone, was held inside the window. */
  available: boolean;
  /** Median booked slot length across every screen sitting in the window, any recruiter (measured only). */
  orgMedianDurationMin: number | null;
  /** Every screen sitting in the window, each once, by where its length came from, and the minutes behind them. */
  org: {
    bookedSittings: number;
    estimatedSittings: number;
    unknownLengthSittings: number;
    measuredMinutes: number;
    estimatedMinutes: number;
  };
  byRecruiter: Map<string, RecruiterScreenObservation>;
  /** The store's medians the estimates came from; read by the model for a person with no screen in the window. */
  lengthMedians: BookedLengthMedians | null;
}

/** Minutes the ATS recorded for this screen, or null. Never a default. */
export function screenDurationMinutes(e: Event): number | null {
  if (!e.metadata_json) return null;
  try {
    const meta = JSON.parse(e.metadata_json) as { duration_min?: unknown };
    const d = meta?.duration_min;
    return typeof d === 'number' && Number.isFinite(d) && d >= 0 ? d : null;
  } catch {
    return null;
  }
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

/** Is this sitting a screen held (completed, held or recorded at stage SCREEN)? */
export const isHeldScreen = (s: Pick<ClassifiedSitting, 'stage' | 'status'>): boolean => s.stage === 'SCREEN' && isHeldStatus(s.status);

const LOOPS_CACHE = new WeakMap<readonly ClassifiedSitting[], { at: number; loops: CalendarVisit<ClassifiedSitting>[] }>();

/**
 * Screens held up to `asOf`, one per loop (groupLoops over every held SCREEN
 * sitting: a loop begun before a window belongs to the week of its first
 * sitting), sorted by start. Kept per sittings array and clock.
 */
export function heldScreenLoops(sittings: readonly ClassifiedSitting[], asOf: Date): CalendarVisit<ClassifiedSitting>[] {
  const at = asOf.getTime();
  const kept = LOOPS_CACHE.get(sittings);
  if (kept && kept.at === at) return kept.loops;
  const held = sittings.filter(s => isHeldScreen(s) && heldCountsAt(s, at) <= at);
  const loops = groupLoops(held);
  LOOPS_CACHE.set(sittings, { at, loops });
  return loops;
}

/** A sitting's length for a person: interviewMinutes over the medians, or the slot alone when there are none. */
function lengthOf(s: ClassifiedSitting, personId: string | null, medians: BookedLengthMedians | null): InterviewLengthEstimate {
  if (medians) return interviewMinutes(s, personId, medians);
  const slot = s.durationMin;
  return typeof slot === 'number' && Number.isFinite(slot) && slot > 0
    ? { minutes: slot, basis: 'slot', n: 1, stage: s.stage }
    : { minutes: null, basis: 'none', n: 0, stage: s.stage };
}

const BASIS_RANK: Record<ScreenCreditBasis, number> = { none: 0, organizer: 1, interviewer: 2 };

/** One screen (loop) as one person sat it: their sittings in it, and how they were credited. */
interface PersonScreen {
  sittings: ClassifiedSitting[];
  basis: ScreenCreditBasis;
}

/**
 * Screens per recruiter over the last `weeks` FULL weeks before `now`. The
 * current week is excluded because it is incomplete; counting it would make
 * every Monday look like a collapse in screening.
 *
 * Weeks run Monday to Sunday, the same boundary the Overview trends use.
 */
export function observeScreenLoad(
  source: ScreenSittings,
  weeks: number,
  now: Date = new Date()
): ScreenLoadObservations {
  const windowWeeks = Math.max(1, Math.floor(weeks));
  const windowEnd = startOfWeek(now);
  const windowStart = subWeeks(windowEnd, windowWeeks);
  const startMs = windowStart.getTime();
  const endMs = windowEnd.getTime();
  const weekIndex = new Map<number, number>();
  for (let i = 0; i < windowWeeks; i++) weekIndex.set(addWeeks(windowStart, i).getTime(), i);
  const medians = source.lengthMedians;

  const byRecruiter = new Map<string, RecruiterScreenObservation>();
  const orgDurations: number[] = [];
  const org = { bookedSittings: 0, estimatedSittings: 0, unknownLengthSittings: 0, measuredMinutes: 0, estimatedMinutes: 0 };
  let seen = 0;

  for (const loop of heldScreenLoops(source.sittings, now)) {
    const at = loop.startedAt.getTime();
    if (at < startMs || at >= endMs) continue;
    const week = weekIndex.get(startOfWeek(loop.startedAt).getTime());
    if (week === undefined) continue;
    seen++;
    // Who sat it: each sitting's credit (screenCreditOfSitting). A screen
    // nobody is recorded on counts for the org, not for anyone's load.
    const persons = new Map<string, PersonScreen>();
    for (const s of loop.interviews) {
      const credit = screenCreditOfSitting(s);
      // The org reads each sitting once, priced for its first performer.
      const orgLength = lengthOf(s, credit.performerIds[0] ?? null, medians);
      if (orgLength.basis === 'slot') {
        org.bookedSittings++;
        org.measuredMinutes += orgLength.minutes as number;
        orgDurations.push(orgLength.minutes as number);
      } else if (orgLength.minutes === null) org.unknownLengthSittings++;
      else { org.estimatedSittings++; org.estimatedMinutes += orgLength.minutes; }
      for (const id of credit.performerIds) {
        const p = persons.get(id);
        if (!p) persons.set(id, { sittings: [s], basis: credit.basis });
        else {
          p.sittings.push(s);
          if (BASIS_RANK[credit.basis] > BASIS_RANK[p.basis]) p.basis = credit.basis;
        }
      }
    }
    for (const [recruiterId, p] of persons) {
      let obs = byRecruiter.get(recruiterId);
      if (!obs) {
        obs = {
          recruiterId,
          weeklyCounts: new Array<number>(windowWeeks).fill(0),
          screensPerWeek: 0,
          durationsMin: [],
          lengthsMin: [],
          medianDurationMin: null,
          bookedScreens: 0,
          estimatedScreens: 0,
          unknownLengthScreens: 0,
          measuredMinutes: 0,
          estimatedMinutes: 0,
          screens: [],
        };
        byRecruiter.set(recruiterId, obs);
      }
      obs.weeklyCounts[week]++;
      // Hours are per sitting the person sat: the screen's length is the
      // sum of theirs in it, unknown when any of them is.
      const lengths = p.sittings.map(s => lengthOf(s, recruiterId, medians));
      const unknown = lengths.some(l => l.minutes === null);
      const minutes = lengths.reduce((sum, l) => sum + (l.minutes ?? 0), 0);
      if (unknown) obs.unknownLengthScreens++;
      else if (lengths.every(l => l.basis === 'slot')) {
        obs.bookedScreens++;
        obs.measuredMinutes += minutes;
        obs.durationsMin.push(minutes);
        obs.lengthsMin.push(minutes);
      } else {
        obs.estimatedScreens++;
        for (const l of lengths) {
          if (l.basis === 'slot') obs.measuredMinutes += l.minutes as number;
          else obs.estimatedMinutes += l.minutes as number;
        }
        obs.lengthsMin.push(minutes);
      }
      // The row says who it was credited to and why, how it was held when
      // Greenhouse did not mark it done, and where its length came from.
      const status = p.sittings.find(s => s.status !== 'completed');
      const parts = [SCREEN_CREDIT_REASON[p.basis]];
      if (status) parts.push(interviewStatusLabel(status, now));
      parts.push(lengths.map(lengthBasisText).join(' + '));
      obs.screens.push({ candidateId: loop.first.candidateId, at: loop.startedAt, eventId: loop.first.event.event_id, reason: parts.join(' · ') });
    }
  }

  for (const obs of byRecruiter.values()) {
    obs.screensPerWeek = median(obs.weeklyCounts) ?? 0;
    obs.medianDurationMin = median(obs.lengthsMin);
  }

  return {
    windowWeeks,
    windowStart,
    windowEnd,
    available: seen > 0,
    orgMedianDurationMin: median(orgDurations),
    org,
    byRecruiter,
    lengthMedians: medians,
  };
}

/** The rows a main-thread fallback reads: the store, and the view a filter left of it. */
export interface InterviewViewInput {
  /** Before the source filter (useDashboard().hiringDataStore): the arrays the classification is kept for. */
  store: { events: Event[]; candidates: Candidate[] };
  /** The view's candidates (state.dataStore.candidates); the store's own array means no source filter. */
  viewCandidates: readonly Candidate[];
  /** Only sittings on these requisitions (a dimension filter); omitted, every requisition. */
  reqIds?: ReadonlySet<string>;
  config: Pick<DashboardConfig, 'countScorecardOnlyInterviews' | 'timezone' | 'interviewSteps'>;
  users: readonly User[];
  /** useDashboard().bookedKits; omitted, the store's events are asked. */
  bookedKits?: ReadonlySet<string>;
  asOf: Date;
}

/**
 * The interviews a main-thread fallback reads (R7): the STORE's
 * classification (kept per store events array and clock, so a second surface
 * pays nothing) with the store's booked-length medians, its sittings narrowed
 * to the view's candidates (the source filter is a candidate attribute, and
 * the held rule works per candidate) and to `reqIds`. A filtered slice is
 * never classified on its own.
 */
export function interviewSittingsForView(input: InterviewViewInput): ScreenSittings {
  const { store, viewCandidates, reqIds, config, users, bookedKits, asOf } = input;
  const context = interviewContextOf(store.events, store.candidates, asOf, {
    countScorecardOnly: config.countScorecardOnlyInterviews ?? true,
    timezone: config.timezone,
    interviewSteps: config.interviewSteps,
    users,
    bookedKits,
  });
  const all = context.classification.sittings;
  const inView = viewCandidates === store.candidates ? null : new Set(viewCandidates.map(c => c.candidate_id));
  const sittings = !inView && !reqIds
    ? all
    : all.filter(s => (!inView || inView.has(s.candidateId)) && (!reqIds || reqIds.has(s.reqId)));
  return { sittings, lengthMedians: context.lengthMedians };
}
