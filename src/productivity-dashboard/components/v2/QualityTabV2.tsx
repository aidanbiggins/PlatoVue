'use client';

// QualityTabV2 - V2 Design Language
// Quality Guardrails: late-stage fallout and candidate waits (offer acceptance lives on Offers)
// Refined, data-focused aesthetic with proper filter integration

import React, { useMemo } from 'react';
import { Target } from 'lucide-react';
import { SubViewHeader } from './SubViewHeader';
import { useDashboard } from '../../hooks/useDashboardContext';
import { QUALITY_TARGETS } from '../common/qualityHelpContent';
import { QUALITY_PAGE_HELP, QUALITY_PANEL_HELP } from '../../help/pageHelp';
import { useSoWhatRegister } from '../../hooks/useSoWhat';
import type { PageFactPack } from '../../types/soWhatTypes';
import { collectKeyPaths } from '../../services/soWhatScrubber';
import { reqMatchesMetricFilters, candidateMatchesMetricFilters } from '../../services/metricsEngine';
import { AnimatedEntry } from './AnimatedEntry';
import { EmptyStateV2 } from './EmptyStateV2';
import { ChartSkeletonV2 } from './ChartSkeletonV2';
import { useMetricsReadiness } from '../../hooks/useMetricsReadiness';
import { SectionHeaderV2 } from './SectionHeaderV2';
import { KPICardV2, type KPIAccent } from './KPICardV2';
import { QUALITY_TILE_HELP } from './kpiTileHelp';
import { MobileKpiGrid } from './MobileKpiGrid';
import { NA, formatDateRange, formatHours, formatTarget } from './format';
import { calculateQualityMetrics, type FalloutStat } from '../../services/qualityMetrics';
import { useEvidence } from './evidence';
import { evidenceLookup, evidenceRowsForIds, evidenceRowsForRefs, evidenceSection } from '../../services/evidenceRows';
import { relatedPages } from './pageMeta';
import { MovedToPageLine } from './common/MovedToPageLine';
import { useIsMobile } from '../../hooks/useIsMobile';

const T = QUALITY_TARGETS;

type Grade = 'good' | 'warning' | 'critical' | 'neutral';

/**
 * Quality's grades mapped onto the shared KPI card's accents. On target
 * carries no stripe: the page marks what is off target, so a row of healthy
 * tiles is not a wall of green.
 */
const QUALITY_ACCENT: Record<Grade, KPIAccent> = {
  good: 'muted',
  warning: 'warning',
  critical: 'destructive',
  neutral: 'muted',
};

/**
 * A fallout rate to one decimal. A rate over its target never reads as on
 * it: 43 of 451 is 9.5%, green under a 10% target, where a whole-point
 * "10%" contradicted the green; a rate that one decimal would round down
 * onto a line it has crossed gets a second decimal.
 */
function falloutLabel(points: number, targetPct: number): string {
  if (points === 0) return '0%';
  const shown = Math.round(points * 10) / 10;
  const crossed = [targetPct, targetPct * T.falloutCriticalMultiple].some(cut => points > cut && shown <= cut);
  return `${crossed ? points.toFixed(2) : shown.toFixed(1)}%`;
}

/**
 * A wait in days to one decimal (hours under a day), never rounded onto a
 * line it has crossed: 48.4h against a two-day target reads "48.4h", where
 * "2.0d" would contradict its own amber stripe.
 */
function waitLabel(hours: number): string {
  if (hours < 24) return formatHours(hours);
  const shownDays = Math.round((hours / 24) * 10) / 10;
  const line = [T.waitTargetHours, T.waitCriticalHours].find(cut => hours > cut && shownDays <= cut / 24);
  if (line === undefined) return formatHours(hours);
  // Hours to one decimal, or two when one would still land on the line.
  return `${Number(hours.toFixed(1)) > line ? hours.toFixed(1) : hours.toFixed(2)}h`;
}

/**
 * One late-stage fallout rate: the shared KPI tile, the lost over the cohort
 * under it with the target in words. It opens the candidates it counted.
 *
 * When the card has cohort candidates it could not place for want of a date
 * (`stat.unplaced`), its count is a floor: the subtitle names them, and a
 * rate under the target is not called on target (an unknown is not a pass).
 * A rate already over the target stays graded: the unplaced can only add.
 */
function FalloutTile({ label, stat, targetPct, helpText, unplacedNoun, onClick }: { label: string; stat: FalloutStat; targetPct: number; helpText: string; unplacedNoun?: [string, string]; onClick: () => void }) {
  const points = stat.rate === null ? null : stat.rate * 100;
  const unplaced = stat.unplaced?.length ?? 0;
  const measured: Grade = points === null ? 'neutral' : points > targetPct * T.falloutCriticalMultiple ? 'critical' : points > targetPct ? 'warning' : 'good';
  const grade: Grade = measured === 'good' && unplaced > 0 ? 'neutral' : measured;
  const target = formatTarget('≤', targetPct, '%');
  const unplacedPart = unplaced > 0 && unplacedNoun
    ? ` · ${unplaced.toLocaleString()} ${unplaced === 1 ? unplacedNoun[0] : unplacedNoun[1]} with no date, not placed`
    : '';
  // Offers with no decision yet, and offers closed with no candidate decision,
  // are outside the cohort (the decided offers): named beside it, never a quiet part of it.
  const pending = stat.pending?.length ?? 0;
  const closed = stat.closed?.length ?? 0;
  const pendingPart = `${pending > 0 ? ` · ${pending.toLocaleString()} pending` : ''}${closed > 0 ? ` · ${closed.toLocaleString()} closed, no decision` : ''}`;
  return (
    <KPICardV2
      label={label}
      value={points === null ? NA : falloutLabel(points, targetPct)}
      accent={QUALITY_ACCENT[grade]}
      subtitle={points === null ? `${stat.pending !== undefined ? 'No decided offers' : 'No one reached this stage'} in the range${pendingPart} · ${target}` : `${stat.count.toLocaleString()} of ${stat.cohort.toLocaleString()} ${stat.pending !== undefined ? 'decided offers' : 'candidates'}${unplacedPart}${pendingPart} · ${target}`}
      helpText={helpText}
      onClick={onClick}
    />
  );
}

export function QualityTabV2() {
  const { state } = useDashboard();
  const { computing } = useMetricsReadiness(state);
  // On a phone the late-stage fallout (the answer) leads the waits.
  const isMobile = useIsMobile();
  const { dataStore, filters } = state;
  const { requisitions, candidates, events, users } = dataStore;

  // The master filters, by the rules the Overview and the Offers page apply
  // (metricsEngine's shared matchers): a candidate is in scope when their req
  // passes every req filter and the recruiter filter matches the recruiter
  // the ATS credits on the application, not the req's current owner. The
  // requisitions are the ones the filters keep plus the reqs those candidates
  // sit on, so a credited offer keeps its req (function, recruiter row).
  const reqById = useMemo(() => new Map(requisitions.map(r => [r.req_id, r])), [requisitions]);

  const filteredCandidates = useMemo(() => {
    return candidates.filter(c => candidateMatchesMetricFilters(c, reqById.get(c.req_id), filters));
  }, [candidates, reqById, filters]);

  const filteredRequisitions = useMemo(() => {
    const candidateReqIds = new Set(filteredCandidates.map(c => c.req_id));
    return requisitions.filter(r => candidateReqIds.has(r.req_id) || reqMatchesMetricFilters(r, filters));
  }, [requisitions, filteredCandidates, filters]);

  // Events of the candidates in scope: every Quality number reads events per candidate.
  const filteredEvents = useMemo(() => {
    const ids = new Set(filteredCandidates.map(c => c.candidate_id));
    return events.filter(e => ids.has(e.candidate_id));
  }, [events, filteredCandidates]);

  // Calculate quality metrics with proper filtering.
  //
  // Every number on this page comes out of calculateQualityMetrics — the same
  // service the metrics engine and the Ask fact pack run — so the tab can never
  // disagree with the rest of the app about an acceptance rate, a fallout
  // cohort or a step-to-step wait.
  const qualityData = useMemo(() => {
    const metrics = calculateQualityMetrics(
      filteredRequisitions,
      filteredCandidates,
      filteredEvents,
      users,
      filters,
      dataStore.config
    );
    return metrics;
  }, [filteredRequisitions, filteredCandidates, filteredEvents, users, filters, dataStore.config]);

  // ---- Evidence: every number opens the rows it was counted from ----
  //
  // calculateQualityMetrics leaves the ids beside each count (fallout
  // cohorts, accepted/declined ids, first-touch ids, step gaps); this maps
  // them to rows and never re-derives a set.
  const { openEvidence } = useEvidence();
  const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  const candidateById = useMemo(() => new Map(candidates.map(c => [c.candidate_id, c])), [candidates]);
  const rangeLabel = useMemo(
    () => (filters?.dateRange ? formatDateRange(filters.dateRange.startDate, filters.dateRange.endDate) : 'the selected range'),
    [filters?.dateRange]
  );

  const openFallout = (title: string, stat: FalloutStat, lostLabel: string, lostDateHeader: string, cohortLabel: string, cohortDateHeader: string, sentence: string, unplacedLabel?: string) => {
    const unplaced = stat.unplaced ?? [];
    openEvidence({
      title,
      description: sentence,
      sections: [
        evidenceSection('lost', lostLabel, evidenceRowsForRefs(stat.counted, candidateById, lookup), lostDateHeader, 'reason'),
        // The cohort candidates the count could not place: listed, never counted.
        ...(unplaced.length > 0 && unplacedLabel
          ? [evidenceSection('unplaced', unplacedLabel, evidenceRowsForRefs(unplaced, candidateById, lookup), lostDateHeader, 'reason')]
          : []),
        // Offers still awaiting a decision, and offers closed with no candidate
        // decision: outside the cohort and the rate, listed apart.
        ...((stat.pending?.length ?? 0) > 0
          ? [evidenceSection('pending', 'Still pending (not in the rate)', evidenceRowsForRefs(stat.pending!, candidateById, lookup), cohortDateHeader)]
          : []),
        ...((stat.closed?.length ?? 0) > 0
          ? [evidenceSection('closed', 'Closed, no decision (not in the rate)', evidenceRowsForRefs(stat.closed!, candidateById, lookup), cohortDateHeader)]
          : []),
        evidenceSection('cohort', cohortLabel, evidenceRowsForRefs(stat.cohortCandidates, candidateById, lookup), cohortDateHeader),
      ],
    });
  };
  const openFirstTouch = () => openEvidence({
    title: 'Application to first touch',
    description: `Candidates who applied in ${rangeLabel} and have a first-contact date; the median is taken over their wait.`,
    sections: [evidenceSection('first-touch', 'Candidates', evidenceRowsForIds(qualityData.candidateExperience.applicationToFirstTouchCandidateIds, candidateById, lookup, c => c.first_contacted_at ?? null), 'First contacted on')],
    note: 'Candidates with no first-contact date are not in the median.',
  });
  const openBetweenSteps = () => openEvidence({
    title: 'Time between steps',
    description: `Every stage-to-stage move in ${rangeLabel}, dated by the stage entered; the median is taken over the wait before each move.`,
    sections: [evidenceSection('steps', 'Stage moves', evidenceRowsForRefs(qualityData.candidateExperience.timeBetweenStepsSamples, candidateById, lookup), 'Entered on', 'reason')],
    note: 'One row per move, so a candidate who moved three times appears three times.',
  });
  // "So what?" copilot — register fact pack for this page
  const soWhatFactPack = useMemo<PageFactPack | null>(() => {
    if (!filteredCandidates.length && !filteredRequisitions.length) return null;
    const data = {
      late_stage_fallout: {
        onsite_to_reject: qualityData.lateStageFallout.onsiteToReject,
        offer_to_decline: qualityData.lateStageFallout.offerToDecline,
        // Dated withdrawals on or after the offer that are not counted as declines.
        withdrew_after_offer_not_declined: qualityData.lateStageFallout.offerToWithdraw,
      },
      candidate_experience: {
        app_to_first_touch_median_hrs: qualityData.candidateExperience.applicationToFirstTouchMedian,
        time_between_steps_median_hrs: qualityData.candidateExperience.timeBetweenStepsMedian,
      },
    };
    return {
      page_id: 'diagnose-quality',
      page_label: 'Quality',
      generated_at: new Date().toISOString(),
      data,
      valid_key_paths: collectKeyPaths(data),
      filter_context: {
        recruiters: filters?.recruiterIds,
        functions: filters?.functions,
      },
      data_quality: filteredCandidates.length > 20 ? 'HIGH' : filteredCandidates.length > 5 ? 'MEDIUM' : 'LOW',
      sample_sizes: {
        requisitions: filteredRequisitions.length,
        candidates: filteredCandidates.length,
      },
    };
  }, [qualityData, filteredCandidates.length, filteredRequisitions.length, filters]);
  useSoWhatRegister(soWhatFactPack);

  // KPI status calculations
  const waitGrade = (hours: number | null): Grade => (hours === null ? 'neutral' : hours <= T.waitTargetHours ? 'good' : hours <= T.waitCriticalHours ? 'warning' : 'critical');
  // The wait tiles' one line is their target; that each is a median is in the tile help.
  const waitTarget = formatTarget('≤', T.waitTargetHours / 24, 'd', { leading: true });
  const firstTouchHrs = qualityData.candidateExperience.applicationToFirstTouchMedian;
  const firstTouchStatus = waitGrade(firstTouchHrs);

  const betweenStepsHrs = qualityData.candidateExperience.timeBetweenStepsMedian;
  const betweenStepsStatus = waitGrade(betweenStepsHrs);

  // Check if we have data
  const hasData = filteredCandidates.length > 0 || filteredRequisitions.length > 0;

  if (!hasData && computing) {
    return (
      <div className="space-y-4">
        <SubViewHeader
          title="Quality"
          related={relatedPages('diagnose:quality')}
          navId="diagnose:quality"
          helpContent={QUALITY_PAGE_HELP}
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[0, 1].map((i) => (
            <div key={i} className="glass-panel p-4 animate-pulse space-y-3">
              <div className="h-3 w-2/3 rounded bg-muted" />
              <div className="h-8 w-1/2 rounded bg-muted" />
            </div>
          ))}
        </div>
        <div className="glass-panel p-4">
          <ChartSkeletonV2 height={220} bars={5} />
        </div>
      </div>
    );
  }

  if (!hasData) {
    return (
      <div className="space-y-4">
        <SubViewHeader
          title="Quality"
          related={relatedPages('diagnose:quality')}
          navId="diagnose:quality"
          helpContent={QUALITY_PAGE_HELP}
        />
        <EmptyStateV2
          className="glass-panel px-6"
          icon={Target}
          title="No quality data yet"
          description="Import data to view quality guardrails."
        />
      </div>
    );
  }

  // Late-stage fallout: three rates on the shared tile, no card around them.
  const fallout = (
    <AnimatedEntry><section>
      <SectionHeaderV2 title="Late-stage fallout" help={QUALITY_PANEL_HELP.lateStageFallout} />
      <MobileKpiGrid mobileVisible={3} desktopCols="md:grid-cols-3">
        <FalloutTile
          label="Rejected at onsite"
          stat={qualityData.lateStageFallout.onsiteToReject}
          targetPct={T.onsiteRejectPct}
          helpText="Of the candidates who reached onsite in the range, the share the company rejected while at onsite."
          onClick={() => openFallout(
            'Rejected at onsite', qualityData.lateStageFallout.onsiteToReject,
            'Rejected at onsite', 'Rejected on', 'Reached onsite', 'Reached onsite on',
            `Of ${qualityData.lateStageFallout.onsiteToReject.cohort} candidates who reached onsite in ${rangeLabel}, ${qualityData.lateStageFallout.onsiteToReject.count} were rejected by the company while at onsite.`,
          )}
        />
        <FalloutTile
          label="Offers declined"
          stat={qualityData.lateStageFallout.offerToDecline}
          targetPct={T.offerDeclinePct}
          helpText="Of the decided offers (accepted + declined) among offers extended in the range, the share the candidate declined: the other half of the Offer accept rate. A withdrawal date on the application on or after the offer, with no acceptance, counts as declining it. Offers still pending and offers closed with no candidate decision are named beside it and are in neither half."
          onClick={() => openFallout(
            'Offers declined', qualityData.lateStageFallout.offerToDecline,
            'Declined the offer', 'Declined on', 'Decided offers (accepted + declined)', 'Offer extended on',
            `Of ${qualityData.lateStageFallout.offerToDecline.cohort} decided offers (accepted + declined) extended in ${rangeLabel}, ${qualityData.lateStageFallout.offerToDecline.count} were declined.${(qualityData.lateStageFallout.offerToDecline.pending?.length ?? 0) > 0 ? ` ${qualityData.lateStageFallout.offerToDecline.pending!.length} are still pending and not in the rate.` : ''}${(qualityData.lateStageFallout.offerToDecline.closed?.length ?? 0) > 0 ? ` ${qualityData.lateStageFallout.offerToDecline.closed!.length} closed with no candidate decision and are not in the rate.` : ''}`,
          )}
        />
        <FalloutTile
          label="Withdrew after offer, not a decline"
          stat={qualityData.lateStageFallout.offerToWithdraw}
          targetPct={T.offerWithdrawPct}
          helpText="Of the candidates with an offer extended in the range, the share with a withdrawal dated on or after the offer who are not counted as declining it: they had accepted first, or the withdrawal is dated only by a stage move to Withdrew, with no withdrawal date on the application. A withdrawal with no date at all is not counted: nothing shows it came after the offer. The card names how many there are."
          unplacedNoun={['withdrawal', 'withdrawals']}
          onClick={() => openFallout(
            'Withdrew after offer, not a decline', qualityData.lateStageFallout.offerToWithdraw,
            'Withdrew after the offer, not a decline', 'Withdrew on', 'Offer extended', 'Offer extended on',
            `Of ${qualityData.lateStageFallout.offerToWithdraw.cohort} candidates with an offer extended in ${rangeLabel}, ${qualityData.lateStageFallout.offerToWithdraw.count} have a withdrawal dated on or after the offer and are not counted as declining it.${(qualityData.lateStageFallout.offerToWithdraw.unplaced?.length ?? 0) > 0 ? ` ${qualityData.lateStageFallout.offerToWithdraw.unplaced!.length} withdrew with no date, so whether they left before or after the offer is unknown; they are listed apart and not counted.` : ''}`,
            'Withdrew, no date (not placed, not counted)',
          )}
        />
      </MobileKpiGrid>
    </section></AnimatedEntry>
  );

  return (
    <div className="space-y-4">
      {/* Header */}
      <SubViewHeader
        title="Quality"
        related={relatedPages('diagnose:quality')}
        navId="diagnose:quality"
        helpContent={QUALITY_PAGE_HELP}
      />

      {/* On a phone the late-stage fallout leads: it answers the page's
          question, and the waits that explain it follow. */}
      {isMobile && fallout}

      {/* Candidate Experience KPIs */}
      <MobileKpiGrid mobileVisible={4} desktopCols="sm:grid-cols-2 sm:gap-3">
        <KPICardV2
          label="Application to first touch"
          helpText={QUALITY_TILE_HELP.firstTouch}
          value={firstTouchHrs !== null ? waitLabel(firstTouchHrs) : NA}
          accent={QUALITY_ACCENT[firstTouchStatus]}
          subtitle={firstTouchHrs !== null ? waitTarget : 'No first-contact dates in this data'}
          onClick={openFirstTouch}
        />
        <KPICardV2
          label="Time between steps"
          helpText={QUALITY_TILE_HELP.betweenSteps}
          value={betweenStepsHrs !== null ? waitLabel(betweenStepsHrs) : NA}
          accent={QUALITY_ACCENT[betweenStepsStatus]}
          subtitle={waitTarget}
          onClick={openBetweenSteps}
        />
      </MobileKpiGrid>

      {!isMobile && fallout}

      {/* Offer acceptance moved to the Offers page: the rate, and its cuts by
          function, month and recruiter (the page's help names them). */}
      <MovedToPageLine navId="diagnose:offers" lead="Offer acceptance lives on" />

    </div>
  );
}

export default QualityTabV2;
