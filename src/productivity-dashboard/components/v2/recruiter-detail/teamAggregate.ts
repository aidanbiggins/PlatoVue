/** The All recruiters row: the filtered recruiters' summaries added up into one. */
import { RequisitionStatus } from '../../../types';
import type { OverviewMetrics, RecruiterSummary, Requisition, ScreenYield } from '../../../types';
import type { OutcomeIds } from '../../../types/metrics';
import { averageProductivityIndex, combineScreenYields } from '../../../services/metricsEngine';
import { calendarDays } from '../../../../shared/calendarDays';
import { FUNNEL_NOT_CALCULATED } from './stageConversion';

/** Sum that stays null when every input is null (unknown, not zero). */
function sumOrNull(values: (number | null)[]): number | null {
  const known = values.filter((v): v is number => v !== null);
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0);
}

/** The Req aging buckets, as metricsEngine's calculateAgingMetrics draws them (used only when the team view has no per-recruiter buckets to sum). */
const AGING_BUCKET_BOUNDS: Array<[string, number, number | null]> = [
  ['0-30 days', 0, 30],
  ['31-60 days', 31, 60],
  ['61-90 days', 61, 90],
  ['91-120 days', 91, 120],
  ['120+ days', 121, null],
];

/**
 * The team row the page shows when no one recruiter is picked, from the
 * filtered recruiters' summaries and the metrics run's own team figures.
 */
export function aggregateRecruiterSummaries(
  filteredRecruiterSummaries: RecruiterSummary[],
  filteredRequisitions: Requisition[],
  teamScreenYield: ScreenYield | null,
  overview: OverviewMetrics | null
): RecruiterSummary {
  // Aggregate all filtered recruiters. The team's screens held are the
  // run's own team list (every held screen on the filtered reqs, whoever
  // sat it: the Overview's count); the rows added up drop a screen sat by
  // someone with no row. Under a recruiter filter the rows are the view.
  const allScreenYield = teamScreenYield ?? combineScreenYields(filteredRecruiterSummaries.map(r => r.executionVolume.screenYield));
  // The board's hires and offers are the sum of its rows, so their ids are
  // the rows' ids pooled. Unknown when any row was computed without them.
  const rowIds = filteredRecruiterSummaries.map(r => r.outcomes.ids);
  const pooledIds: OutcomeIds | undefined = rowIds.every((ids): ids is OutcomeIds => !!ids)
    ? {
      hireIds: rowIds.flatMap(ids => ids.hireIds),
      offerIds: rowIds.flatMap(ids => ids.offerIds),
      acceptedOfferIds: rowIds.flatMap(ids => ids.acceptedOfferIds),
      declinedOfferIds: rowIds.flatMap(ids => ids.declinedOfferIds),
      timeToFillMeasuredIds: [],
      timeToFillExcludedIds: [],
    }
    : undefined;
  const openReqIds = filteredRequisitions.filter(r => r.status === RequisitionStatus.Open).map(r => r.req_id);
  const aggregated: RecruiterSummary = {
    recruiterId: 'all',
    recruiterName: 'All Recruiters',
    team: null,
    outcomes: {
      hires: filteredRecruiterSummaries.reduce((sum, r) => sum + r.outcomes.hires, 0),
      offersExtended: filteredRecruiterSummaries.reduce((sum, r) => sum + r.outcomes.offersExtended, 0),
      offersAccepted: filteredRecruiterSummaries.reduce((sum, r) => sum + r.outcomes.offersAccepted, 0),
      offerAcceptanceRate: null,
      timeToFillMedian: null, timeToFillSample: 0, timeToFillExcluded: 0, timeToFillStartedAfterApplied: 0, timeToHireMedian: null, timeToHireSample: 0,
      ids: pooledIds,
    },
    executionVolume: {
      outreachSent: sumOrNull(filteredRecruiterSummaries.map(r => r.executionVolume.outreachSent)),
      // Each screen once: a screen two recruiters sat is in both their counts.
      screensCompleted: allScreenYield?.screens ?? filteredRecruiterSummaries.reduce((sum, r) => sum + r.executionVolume.screensCompleted, 0),
      submittalsToHM: filteredRecruiterSummaries.reduce((sum, r) => sum + r.executionVolume.submittalsToHM, 0),
      interviewLoopsScheduled: filteredRecruiterSummaries.reduce((sum, r) => sum + r.executionVolume.interviewLoopsScheduled, 0),
      followUpVelocityMedian: null,
      screenYield: allScreenYield
    },
    // The team funnel the engine computed once over every req in the
    // filters. Adding up the rows dropped the reqs whose owner has no row
    // (closed and on-hold reqs of a recruiter with no outcome). Until it
    // arrives the funnel is not known, not empty.
    funnelConversion: overview?.funnelConversion ?? FUNNEL_NOT_CALCULATED,
    aging: {
      openReqCount: openReqIds.length,
      openReqIds,
      agingBuckets: [],
      // The Overview's one count over every req in the filters, as the
      // funnel above: adding up the rows dropped a stalled req whose owner
      // has no row on the board (live: 1 here against 2 on the Overview).
      stalledReqs: overview?.stalledReqIds
        ? { count: overview.stalledReqCount, threshold: 30, reqIds: overview.stalledReqIds }
        : {
          count: filteredRecruiterSummaries.reduce((sum, r) => sum + r.aging.stalledReqs.count, 0),
          threshold: 30,
          reqIds: filteredRecruiterSummaries.flatMap(r => r.aging.stalledReqs.reqIds)
        }
    },
    weighted: {
      weightedHires: filteredRecruiterSummaries.reduce((sum, r) => sum + r.weighted.weightedHires, 0),
      weightedOffers: filteredRecruiterSummaries.reduce((sum, r) => sum + r.weighted.weightedOffers, 0),
      offerMultiplier: 1,
      complexityScores: filteredRecruiterSummaries.flatMap(r => r.weighted.complexityScores),
      hireIds: filteredRecruiterSummaries.flatMap(r => r.weighted.hireIds ?? []),
      offerIds: filteredRecruiterSummaries.flatMap(r => r.weighted.offerIds ?? []),
      hireWeights: Object.assign({}, ...filteredRecruiterSummaries.map(r => r.weighted.hireWeights ?? {})),
    },
    // Medians do not pool across recruiters, and one recruiter's are not the
    // team's: the team view has none (the section asks for one recruiter).
    timeAttribution: {
      recruiterControlledTime: { leadToFirstAction: null, screenToSubmittal: null },
      hmControlledTime: { feedbackLatency: null, decisionLatency: null },
      opsControlledTime: { offerApprovalLatency: null, available: false }
    },
    productivityIndex: filteredRecruiterSummaries.length > 0
      ? filteredRecruiterSummaries.reduce((sum, r) => sum + r.productivityIndex, 0) / filteredRecruiterSummaries.length
      : 0,
    activeReqLoad: filteredRecruiterSummaries.reduce((sum, r) => sum + r.activeReqLoad, 0)
  };

  // Accepted / (accepted + declined), the one definition (metricsEngine), over
  // the same filtered run: the Overview's team rate. The summaries carry no
  // declined count to pool, and accepted / extended counted pending offers
  // as losses (a second rate under the same label, against a prior period
  // measured the first way).
  aggregated.outcomes.offerAcceptanceRate = overview?.totalOfferAcceptanceRate ?? null;

  // Offers, Weighted hires and Weighted output per req: the Overview's team
  // figures, from the same run. Adding up the rows dropped the outcomes
  // credited to no one (the Unattributed row) and to recruiters who own no
  // req in the filters, so the two totals disagreed under the same label
  // and prior.
  if (overview) {
    aggregated.outcomes.offersExtended = overview.totalOffers ?? aggregated.outcomes.offersExtended;
    if (overview.outcomeIds) aggregated.outcomes.ids = overview.outcomeIds;
    aggregated.weighted = {
      ...aggregated.weighted,
      weightedHires: overview.totalWeightedHires ?? aggregated.weighted.weightedHires,
      weightedOffers: overview.recruiterSummaries
        ? overview.recruiterSummaries.reduce((sum, r) => sum + r.weighted.weightedOffers, 0)
        : aggregated.weighted.weightedOffers,
      hireIds: overview.outcomeIds?.hireIds ?? aggregated.weighted.hireIds,
      hireWeights: overview.hireWeights ?? aggregated.weighted.hireWeights,
    };
    if (overview.recruiterSummaries) aggregated.productivityIndex = averageProductivityIndex(overview.recruiterSummaries) ?? 0;
  }

  // Aggregate aging buckets
  const bucketMap = new Map<string, { label: string; min: number; max: number | null; count: number; reqIds: string[] }>();
  filteredRecruiterSummaries.forEach(r => {
    r.aging.agingBuckets.forEach(bucket => {
      const existing = bucketMap.get(bucket.label);
      if (existing) {
        existing.count += bucket.count;
        existing.reqIds.push(...bucket.reqIds);
      } else {
        bucketMap.set(bucket.label, { ...bucket, reqIds: [...bucket.reqIds] });
      }
    });
  });
  // The bars must add up to the Open reqs tile. Summing the rows drops the
  // open reqs whose owner has no row, so every open req with an opened date
  // that no bucket holds yet is placed by its age, in the same buckets.
  // A req with no opened date is never aged (it is named under the chart).
  if (bucketMap.size === 0) {
    for (const [label, min, max] of AGING_BUCKET_BOUNDS) bucketMap.set(label, { label, min, max, count: 0, reqIds: [] });
  }
  const placed = new Set(Array.from(bucketMap.values()).flatMap(bucket => bucket.reqIds));
  const now = new Date();
  for (const req of filteredRequisitions) {
    if (req.status !== RequisitionStatus.Open || !req.opened_at || placed.has(req.req_id)) continue;
    const age = calendarDays(now, req.opened_at);
    const home = Array.from(bucketMap.values()).find(bucket => age >= bucket.min && (bucket.max === null || age <= bucket.max));
    if (!home) continue;
    home.count += 1;
    home.reqIds.push(req.req_id);
  }
  aggregated.aging.agingBuckets = Array.from(bucketMap.values()).sort((a, b) => a.min - b.min);

  return aggregated;
}
