/** The lines and help text under the Recruiter performance tiles. */
import type { Candidate, ScreenYield } from '../../../types';
import { offerOutcomeOf } from '../../../services/offerAnalysisService';

/**
 * What the hours per advance stand on: how much is estimated, and from what,
 * or why there are none. A screen with no booked time is timed at the
 * recruiter's median booked screen, else the org's
 * (docs/unbooked-interviews-2026-10-11.md R4); one whose length is unknown
 * leaves the hours unknown, never 0.
 */
export function screenHoursNote(y: ScreenYield): string | null {
  // The hours are the judged screens' hours, so the counts are the judged screens'.
  const basis = y.judgedLengthBasis;
  if (y.hoursPerAdvance !== null) {
    const hours = `${y.hoursPerAdvance} recruiter-hours of screening per advance`;
    if (!basis || !y.estimatedHours || y.screeningHours == null) return hours;
    const estimated = basis.ownMedian + basis.orgMedian;
    const how = [
      basis.ownMedian > 0 ? `${basis.ownMedian} at the recruiter's median booked screen` : null,
      basis.orgMedian > 0 ? `${basis.orgMedian} at the org's` : null,
    ].filter(Boolean).join(', ');
    return `${hours} (${y.estimatedHours} of ${y.screeningHours} h estimated: ${estimated} of ${y.matured} judged ${y.matured === 1 ? 'screen' : 'screens'} had an estimated length, timed ${how})`;
  }
  if (y.matured > 0 && basis && basis.unknown > 0) {
    const screens = `${basis.unknown} judged ${basis.unknown === 1 ? 'screen has' : 'screens have'} no booked time`;
    // The run had no medians (a filtered slice of the data), not an org with no booked screen.
    if (y.lengthEstimatesUnavailable) return `hours per advance unknown: ${screens}, and this filtered view cannot estimate screen length`;
    return `hours per advance unknown: ${screens} and no booked screen to estimate from`;
  }
  return null;
}

export function screenYieldHelp(y: ScreenYield | null | undefined): string {
  const base = 'Share of judged screens held whose candidate went on to HM Screen or beyond. Screens held are screen interviews that were booked and held, or recorded by a scorecard when the screen was never booked. A screen is judged only once it is older than twice the org\'s median screen-to-submittal time; younger screens are pending, not misses.';
  if (!y) return base;
  const parts = [`${y.advanced} of ${y.matured} judged screens advanced`];
  if (y.pending > 0) parts.push(`${y.pending} pending`);
  if (y.maturityDays !== null) parts.push(`judged after ${y.maturityDays} days`);
  const hours = screenHoursNote(y);
  if (hours) parts.push(hours);
  return `${base} ${parts.join(' · ')}.`;
}

/**
 * The line under the Screen yield figure: what the rate was taken over, or,
 * when there is no rate, why. A bare dash left the reader to guess whether
 * nothing was screened or nothing was old enough to judge.
 */
export function screenYieldSubtitle(y: ScreenYield | null | undefined, screensRecorded: boolean = true): string {
  // No yield is unknown, not zero screens: a row with no recruiter to credit,
  // an older cached payload, or a team none of whose rows carries one (the
  // screen count beside it may still be known).
  if (!y) return 'Not measured for this view';
  // Screens here are screens held (booked and held, or recorded by scorecard
  // alone), not entries into the Screen stage: Stage conversion beside this
  // tile counts the entries, so the line names what it counts.
  // Nothing recorded is unknown; a measured zero is "No screens held".
  if (y.screens === 0) return screensRecorded ? 'No screens held in this window' : 'Screens not recorded';
  if (y.advanceRate !== null) return `${y.advanced.toLocaleString()} of ${y.matured.toLocaleString()} judged screens advanced`;
  // No screen-to-submittal time in the org, so no screen can ever be judged:
  // waiting will not bring a rate, and the line must not say it will.
  if (y.maturityDays === null) {
    return `${y.screens.toLocaleString()} ${y.screens === 1 ? 'screen' : 'screens'}; no screen-to-submittal time to judge ${y.screens === 1 ? 'it' : 'them'} by`;
  }
  // Nothing matured yet: every screen is still pending (the help says how long a screen waits).
  return `${y.pending.toLocaleString()} ${y.pending === 1 ? 'screen' : 'screens'}, none old enough to judge yet`;
}

/**
 * The line under the Offer accept rate: the decided offers it is taken over, and
 * what the rest are, so "100%" beside 96 offers says which 69 were decided. An
 * offer is pending only while it awaits the candidate (offerOutcomeOf); one the
 * company closed (rejected, moved, an undated withdrawal) is a fourth state,
 * counted apart. Without the candidates to tell them apart the rest are "not
 * decided". Undefined with no ids (an older cached payload): nothing to say.
 */
export function acceptDecidedSubtitle(
  ids: { offerIds: string[]; acceptedOfferIds: string[]; declinedOfferIds: string[] } | undefined | null,
  candidateById?: ReadonlyMap<string, Candidate>
): string | undefined {
  if (!ids) return undefined;
  const accepted = ids.acceptedOfferIds.length;
  const decided = accepted + ids.declinedOfferIds.length;
  const head = `${accepted.toLocaleString()} of ${decided.toLocaleString()} decided`;
  const settled = new Set([...ids.acceptedOfferIds, ...ids.declinedOfferIds]);
  const rest = ids.offerIds.filter(id => !settled.has(id));
  const rows = candidateById ? rest.map(id => candidateById.get(id)) : [];
  if (!candidateById || rows.some(c => !c)) return `${head} · ${rest.length.toLocaleString()} not decided`;
  const closed = rows.filter(c => offerOutcomeOf(c as Candidate).outcome === 'closed').length;
  return `${head} · ${(rest.length - closed).toLocaleString()} pending${closed > 0 ? ` · ${closed.toLocaleString()} closed` : ''}`;
}
