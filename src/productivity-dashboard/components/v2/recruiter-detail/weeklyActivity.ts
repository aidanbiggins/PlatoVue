/** The weekly activity series behind the Recruiter performance charts. */
import { endOfWeek, eachWeekOfInterval, subWeeks, format } from 'date-fns';
import type { EvidenceRef } from '../../../types/evidence';
import { Requisition, Candidate, Event as DashboardEvent, CanonicalStage, RequisitionStatus, HiringManagerFriction } from '../../../types';
import type { DashboardConfig } from '../../../types/config';
import { calculateAllComplexityScores, createHMWeightsMap } from '../../../services/complexityScoring';
import { isEffectiveHire } from '../../../services/enrichment/selectors';
import { groupStageEntries } from '../../../services/enrichment/stageEntry';

// Fast week-start key: avoids date-fns startOfWeek overhead for 200k+ calls.
// Returns ms timestamp of Monday midnight for the week containing d (weeks
// run Monday to Sunday, as everywhere else in the app).
function mondayKey(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
}

/**
 * Each req's complexity weight, keyed by req id, computed the way the metrics
 * run computes it (calculateAllComplexityScores over the HM weights from its
 * HM friction), so the chart weighs every credited hire as the Weighted hires
 * tile does, including hires on reqs the recruiter does not own.
 */
export function chartComplexityWeights(
  requisitions: Requisition[],
  hmFriction: HiringManagerFriction[],
  config: DashboardConfig
): Map<string, { totalScore: number }> {
  const scores = calculateAllComplexityScores(requisitions, createHMWeightsMap(hmFriction), config);
  const map = new Map<string, { totalScore: number }>();
  scores.forEach((totalScore, reqId) => map.set(reqId, { totalScore }));
  return map;
}

// Helper to calculate weekly activity
// Uses O(N) pre-bucketing instead of O(weeks × N) filtering to handle 200k+ events.
//
// Two populations, each named by its series:
//   - Screens held are the screens the recruiter sat (for the whole team,
//     every screen held on the filtered reqs): the
//     engine's own screen list behind the Screen yield tile (`screenRefs`,
//     every judged and pending screen, each dated by its first sitting), so
//     the bars add up to the tile and to the recruiter's Productivity screens.
//     Nothing is classified here: the metrics run did it once.
//   - Entered HM screen and hires count the candidates credited to the
//     selected recruiter (getCandidateRecruiterId), and the events on those
//     candidates. They deliberately do NOT filter events by actor_user_id: on
//     a Greenhouse tenant only a small share of a req's events carry the req's
//     recruiter as the actor (coordinators, interviewers and HMs log the
//     rest), so an actor filter counted a tiny slice of the work while the
//     hires line counted every hire.
export function calculateWeeklyActivity(
  stageMapping: any,
  recruiterReqs: Requisition[],
  recruiterCandidates: Candidate[],
  recruiterEvents: DashboardEvent[],
  complexityScores?: Map<string, { totalScore: number }>,
  dateRange?: { startDate: Date; endDate: Date },
  /** The screens held behind the Screen yield tile (advanced, missed and pending refs). Omitted: none. */
  screenRefs: readonly EvidenceRef[] = []
) {
  // Use filter date range or default to last 12 weeks
  const end = dateRange?.endDate || new Date();
  const start = dateRange?.startDate || subWeeks(end, 12);
  const weeks = eachWeekOfInterval({ start, end });

  // Entered HM screen: each candidate once, at their first entry. Every
  // event with a to_stage counts as a way in (interview, offer, hire events
  // all carry one), so counting events counted a candidate several times.
  const hmEntriesByWeek = new Map<number, EvidenceRef[]>();
  for (const [candidateId, entries] of groupStageEntries(recruiterEvents, stageMapping)) {
    const first = entries.find(en => en.stage === CanonicalStage.HM_SCREEN);
    if (!first) continue;
    const key = mondayKey(first.at);
    let bucket = hmEntriesByWeek.get(key);
    if (!bucket) { bucket = []; hmEntriesByWeek.set(key, bucket); }
    bucket.push({ candidateId, at: first.at });
  }

  // Screens held, by the week of their first sitting.
  const screensByWeek = new Map<number, EvidenceRef[]>();
  for (const ref of screenRefs) {
    if (!ref.at) continue;
    const key = mondayKey(ref.at);
    let bucket = screensByWeek.get(key);
    if (!bucket) { bucket = []; screensByWeek.set(key, bucket); }
    bucket.push(ref);
  }

  // Pre-bucket hired candidates by week. A hire date alone is not a hire —
  // rescinded/erroneous hire dates are excluded by isEffectiveHire.
  const hiresByWeek = new Map<number, Candidate[]>();
  for (const c of recruiterCandidates) {
    if (c.hired_at && isEffectiveHire(c)) {
      const key = mondayKey(c.hired_at);
      let bucket = hiresByWeek.get(key);
      if (!bucket) { bucket = []; hiresByWeek.set(key, bucket); }
      bucket.push(c);
    }
  }

  return weeks.map(weekStart => {
    const weekEnd = endOfWeek(weekStart);
    // eachWeekOfInterval returns week starts, so weekStart.getTime() matches bucket keys
    const weekKey = weekStart.getTime();
    const hiresThisWeek = hiresByWeek.get(weekKey) || [];
    const hires = hiresThisWeek.length;

    const weightedHires = hiresThisWeek.reduce((sum, c) => {
      return sum + (complexityScores?.get(c.req_id)?.totalScore || 1);
    }, 0);

    const openReqIds = recruiterReqs.filter(r => {
      if (!r.opened_at) return false;
      const openedBefore = r.opened_at <= weekEnd;
      const notClosedYet = !r.closed_at || r.closed_at >= weekStart;
      return openedBefore && notClosedYet && r.status !== RequisitionStatus.Canceled;
    }).map(r => r.req_id);
    const openReqCount = openReqIds.length;

    const productivityIndex = openReqCount > 0 ? weightedHires / openReqCount : null;

    // The rows behind each count, so a bar or point opens what it counted.
    const weekScreenRefs = screensByWeek.get(weekKey) || [];
    // A submittal is any event that puts the candidate into HM screen.
    // Gating on STAGE_CHANGE dropped every ATS interview/offer event that
    // carries a to_stage, a large share of the stage-bearing events.
    const submittalRefs = hmEntriesByWeek.get(weekKey) || [];

    return {
      name: format(weekStart, 'MMM d'),
      weekStart,
      screens: weekScreenRefs.length,
      submittals: submittalRefs.length,
      hires,
      weightedHires,
      openReqCount,
      productivityIndex,
      screenRefs: weekScreenRefs,
      submittalRefs,
      hireIds: hiresThisWeek.map(c => c.candidate_id),
      hireWeights: hiresThisWeek.map(c => complexityScores?.get(c.req_id)?.totalScore || 1),
      openReqIds,
    };
  });
}

/**
 * The weekly activity series, named by what each counts. Screens held are
 * the screen interviews the recruiter sat, booked and held or recorded by
 * scorecard alone (the Screen yield tile's screens). The second series is
 * every candidate who entered the HM screen stage that week: the Overview
 * chart's "Entered HM screen", and not Productivity's "HM screens", which
 * counts held HM screen interviews. The same label for two rules would read
 * as one number.
 */
export const ACTIVITY_SERIES_TITLE = { screens: 'Screens held', submittals: 'Entered HM screen', hires: 'Hires' } as const;
