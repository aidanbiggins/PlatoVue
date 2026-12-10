/**
 * The runway's verdict in words, shared by its card and the Command Center's
 * answer at the top of the page: one sentence, said once, from the same
 * projection. Pure: no React, no store.
 */

import type { HiringRunway } from '../../services/hiringRunwayService';
import type { RunwayHorizonRecord } from '../../services/runwayTrackRecord';

// One decimal when it carries information ("95.1"), none when it does not:
// "about 160 hires", never "about 160.0 hires".
export const one = (n: number) => { const r = Math.round(n * 10) / 10; return Number.isInteger(r) ? r.toLocaleString() : r.toFixed(1); };
export const whole = (n: number) => Math.round(n).toLocaleString();
/**
 * The headline counts people, so it states whole hires: the expected hires
 * rounded down and the shortfall rounded up, which still add up to the
 * openings. The chips and Show your work keep the decimal.
 */
export const wholeHiresDue = (n: number) => Math.floor(n + 1e-9).toLocaleString();
export const wholeHiresShort = (n: number) => Math.ceil(n - 1e-9).toLocaleString();
export type RunwayVerdict = { tone: 'success' | 'destructive' | 'neutral'; label: string; headline: string; detail: string | null };

/** The one sentence. Says only what the data can carry. Also the Command Center's answer at the top. */
export function runwayVerdict(r: HiringRunway): RunwayVerdict {
  const p = r.projection;
  const H = p.horizonWeeks;
  if (p.expectedHires === null) {
    return {
      tone: 'neutral',
      label: 'Not measurable',
      headline: `Whether ${p.demand} openings can be filled in ${H} weeks cannot be projected from this data.`,
      detail: r.caveats[0] ?? null,
    };
  }
  const expected = p.expectedHires;
  const paceText = r.supply.screensPerWeek === null ? 'with no screening pace' : `at ${whole(r.supply.screensPerWeek)} screens a week`;
  // In-flight candidates are timed: the cohort's median stage-to-hire time,
  // less the time already spent in the stage, decides whether each is due
  // inside the horizon. The sentence says how many are, and how many are not.
  const inFlightNote = p.hiresInFlight !== null
    ? `${one(p.hiresInFlight)} of them are candidates already past the screen and due inside ${H} weeks by the cohort's stage-to-hire times${p.hiresInFlightBeyond !== null && p.hiresInFlightBeyond > 0 ? `; ${one(p.hiresInFlightBeyond)} more are past the screen but due later` : ''}${p.inFlightUntimed > 0 ? `; ${p.inFlightUntimed} sit at stages with no timing and are counted in full` : ''}.`
    : null;
  // Aggregate coverage cannot speak for an opening nobody is working towards.
  const noPipelineNote = r.demand.openingsWithoutPipeline > 0
    ? `${r.demand.openingsWithoutPipeline} ${r.demand.openingsWithoutPipeline === 1 ? 'opening has' : 'openings have'} nobody past the screen.`
    : null;
  if (p.coverage !== null && p.coverage >= 1) {
    return {
      tone: 'success',
      label: 'On track',
      headline: `${paceText[0].toUpperCase()}${paceText.slice(1)}, about ${wholeHiresDue(expected)} hires are due inside ${H} weeks — enough for all ${p.demand} openings.`,
      detail: [inFlightNote, noPipelineNote].filter(Boolean).join(' ') || null,
    };
  }
  const gap = p.gap ?? 0;
  let detail: string | null = null;
  if (p.requiredScreensPerWeek !== null && p.additionalScreensPerWeek !== null) {
    const need = `Closing it inside ${H} weeks needs ${whole(Math.ceil(p.requiredScreensPerWeek))} screens a week — ${whole(Math.ceil(p.additionalScreensPerWeek))} more than today.`;
    if (p.headroomScreensPerWeek === null) detail = need;
    // The capacity model's room, as the model reports it: it has no track record of its own yet.
    else if (p.fitsInHeadroom) detail = `${need} By the capacity model the team has room for ${whole(p.headroomScreensPerWeek)} screens a week.`;
    else detail = `${need} By the capacity model the team has room for only ${whole(p.headroomScreensPerWeek)} screens a week: more recruiters, fewer openings, or a longer horizon.`;
  } else if (p.producingWeeks === 0 && p.lagWeeks !== null) {
    detail = `Nothing screened from now on can land inside ${H} weeks: the median screen-to-hire lag is ${one(p.lagWeeks)} weeks.`;
  }
  return {
    tone: 'destructive',
    label: 'Short',
    headline: `${paceText[0].toUpperCase()}${paceText.slice(1)}, about ${wholeHiresDue(expected)} hires are due inside ${H} weeks against ${p.demand} openings — ${wholeHiresShort(gap)} short.`,
    detail,
  };
}

/** Shared with the Command Center's answer: past forecasts at this horizon, in one sentence. */
export function runwayTrackRecordSentence(record: RunwayHorizonRecord, horizonWeeks: number): string {
  const miss = Math.round(record.typicalMiss);
  const lean = Math.round(record.bias);
  const leaning = lean === 0 ? '' : `, running ${Math.abs(lean)} ${lean > 0 ? 'high' : 'low'} on average`;
  return `Track record: past ${horizonWeeks}-week forecasts were off by about ${miss} ${miss === 1 ? 'hire' : 'hires'} (${record.n} ${record.n === 1 ? 'forecast' : 'forecasts'}, against about ${Math.round(record.meanActual)} hires each time)${leaning}.`;
}

