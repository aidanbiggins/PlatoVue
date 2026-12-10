/**
 * The Overview's page fact pack for the assistant ("So what?"): the KPI
 * tiles, Pipeline health, the weekly funnel and the leaderboard's leaders,
 * with the definitions the model must explain them by.
 */
import { format } from 'date-fns';
import type { PageFactPack } from '../../../types/soWhatTypes';
import { collectKeyPaths } from '../../../services/soWhatScrubber';
import type { MetricFilters, OverviewMetrics, RecruiterSummary, WeeklyTrend } from '../../../types';
import type { InsightCategory, PipelineHealthSummary } from '../../../types/pipelineTypes';
import { KPI_DEFINITIONS } from '../../../help/pageHelp';

// What the three interview series count, for the fact pack (the page's help
// states the same rules). Why one can be unknown is said per series
// (heldUnknownReason), naming only the unknown ones.
const HELD_INTERVIEWS_DEFINITION = 'Screens, HM screens and onsites are counted when held: Greenhouse marked the interview complete, or a scorecard was filed for it. Each interview counts once, in the week of its first sitting, even when it was split over several days; screens done without a Greenhouse interview record are not counted.';
const ENTERED_INTERVIEWS_DEFINITION = 'Entered counts the candidates moved into the stage that week, once per move into it.';
// Entered and held in one week are different people: someone screened this
// week may have entered last week. Never a rate between the two.
const ENTERED_VS_HELD_NOTE = 'Entered and held in the same week are different people, so the two are not a conversion rate.';

// Where each kind of pipeline alert is worked on. A kind with no page of its
// own (a low pass rate) is listed with no link.
export const ALERT_DESTINATIONS: Partial<Record<InsightCategory, { view: string; label: string }>> = {
  bottleneck: { view: 'bottlenecks', label: 'View bottlenecks' },
  'hm-latency': { view: 'hm-friction', label: 'View HM friction' },
};

export function overviewFactPack({
  overview, attributedSummaries, pipelineHealth, weeklyTrends, filters,
  requisitionCount, candidateCount, stalledBand, hiresTotal,
}: {
  overview: OverviewMetrics | null;
  attributedSummaries: RecruiterSummary[];
  pipelineHealth: PipelineHealthSummary | null;
  weeklyTrends: WeeklyTrend[];
  filters: MetricFilters;
  requisitionCount: number;
  candidateCount: number;
  stalledBand: { definition: string };
  hiresTotal: number;
}): PageFactPack | null {
  if (!overview) return null;
  // The critical alerts the attention strip shows (the same expression as
  // allCriticalAlerts below), so the page read can name them and the page
  // they are worked on. Who they affect is left out.
  const criticalAlertsForPack = (pipelineHealth?.stagePerformance ?? [])
    .flatMap(s => s.insights)
    .filter(i => i.severity === 'critical')
    .map(i => {
      const destination = ALERT_DESTINATIONS[i.category];
      return {
        category: i.category,
        message: i.message,
        data_point: i.dataPoint,
        recommendation: i.recommendation,
        ...(destination ? { link_tab: destination.view, link_label: destination.label } : {}),
      };
    });
  const data = {
    critical_alerts: criticalAlertsForPack,
    critical_alert_count: criticalAlertsForPack.length,
    kpis: {
      // The tile's count: Command Center's (useHireTotals).
      hires: hiresTotal,
      weighted_hires: overview.totalWeightedHires,
      offers: overview.totalOffers,
      accept_rate: overview.totalOfferAcceptanceRate,
      // Whole days, as the tile prints it and KPI_DEFINITIONS.median_ttf says.
      median_ttf: overview.medianTTF !== null ? Math.round(overview.medianTTF) : null,
      stalled_reqs: overview.stalledReqCount,
    },
    pipeline_health: pipelineHealth ? {
      score: pipelineHealth.healthScore,
      status: pipelineHealth.overallStatus,
      actual_ttf: pipelineHealth.actualMedianTTF !== null ? Math.round(pipelineHealth.actualMedianTTF) : null,
      target_ttf: pipelineHealth.targetTTF,
      // The stage performance rows the card shows, so a question about "the
      // offer pass rate of 44%" can be answered from the number it names.
      stages: pipelineHealth.stagePerformance.map(s => ({
        stage: s.stage, name: s.stageName,
        median_days: s.actualMedianDays, target_days: s.targetDays,
        pass_rate: s.actualPassRate, target_pass_rate: s.targetPassRate,
        candidates_entered: s.passRateSampleSize,
      })),
    } : null,
    // What the numbers mean, in the pack itself: the model must explain a
    // metric with its definition, not guess one (a 44% offer pass rate was
    // read as "56% of offers declined" when the accept rate was 90%).
    definitions: {
      hires: KPI_DEFINITIONS.hires,
      offers: KPI_DEFINITIONS.offers,
      accept_rate: KPI_DEFINITIONS.accept_rate,
      pass_rate: 'Share of candidates who reached a stage in the window and have since reached the next stage. Candidates still in the stage, rejected, or withdrawn all count against it, so the offer pass rate sits below the accept rate and is not a decline rate.',
      median_ttf: KPI_DEFINITIONS.median_ttf,
      stalled_reqs: stalledBand.definition,
      weighted_hires: KPI_DEFINITIONS.weighted_hires,
      productivity: 'A recruiter\'s weighted output per req: weighted hires plus half of weighted offers, divided by the requisitions active in the window plus one. The Weighted output per req tile is this figure averaged across the recruiters on the board: recruiters credited with a hire or offer in the window, and recruiters who own a requisition open today and had a requisition active in the window (opened by its end, not closed before its start) or sent outreach in it.',
      held_interviews: `${HELD_INTERVIEWS_DEFINITION} "not recorded" means the data holds no interview records at that stage, so that count is unknown, not zero.`,
      entered_interview_stages: `${ENTERED_INTERVIEWS_DEFINITION} ${ENTERED_VS_HELD_NOTE} Never divide one by the other.`,
    },
    weekly_trends: weeklyTrends?.slice(-8).map(w => ({
      week: format(w.weekStart, 'MMM d'), hires: w.hires, offers: w.offers,
      screens_entered: w.screensEntered,
      screens_held: w.screens ?? 'not recorded',
      hm_screens_entered: w.submissionsEntered,
      hm_screens_held: w.submissions ?? 'not recorded',
      onsites_entered: w.onsitesEntered,
      onsites_held: w.onsites ?? 'not recorded',
      withdrawals: w.withdrawals, offer_declines: w.offerDeclines, transfers: w.transfers,
      // The week that is still running reads as a collapse otherwise: a
      // Sunday row of zeros is not a drop, and the model must not call it one.
      ...(w.weekEnd.getTime() > Date.now() ? { week_in_progress: true } : {}),
    })),
    top_recruiters: attributedSummaries
      .slice().sort((a, b) => b.productivityIndex - a.productivityIndex)
      .slice(0, 5)
      .map(r => ({ name: r.recruiterName, hires: r.outcomes.hires, productivity: r.productivityIndex })),
    recruiter_count: attributedSummaries.length,
  };
  return {
    page_id: 'diagnose-overview',
    page_label: 'Overview',
    generated_at: new Date().toISOString(),
    data,
    valid_key_paths: collectKeyPaths(data),
    filter_context: {
      recruiters: filters?.recruiterIds,
      functions: filters?.functions,
    },
    data_quality: attributedSummaries.length > 3 ? 'HIGH' : 'MEDIUM',
    sample_sizes: { requisitions: requisitionCount, candidates: candidateCount },
  };
}
