// OfferAcceptanceBreakdownV2 - the accept rate cut by function, by month and
// by recruiter. Offer acceptance lives on the Offers page; these panels were
// on Quality and moved here whole (same cohort, same credited-recruiter rule,
// same drawers), so the Offers page shows everything Quality used to.
//
// Numbers come from the same services Quality ran: computeOfferAcceptance
// (qualityMetrics.ts) and computeOfferAcceptanceTrend, over the candidates the
// master filters keep.

import React, { useMemo } from 'react';
import {
  BarChart, Bar, LabelList, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, ReferenceLine
} from 'recharts';
import { useDashboard } from '../../hooks/useDashboardContext';
import { QUALITY_TARGETS, acceptRatePoints } from '../common/qualityHelpContent';
import { useIsMobile } from '../../hooks/useIsMobile';
import { reqMatchesMetricFilters, candidateMatchesMetricFilters } from '../../services/metricsEngine';
import { AnimatedEntry } from './AnimatedEntry';
import { EmptyStateV2 } from './EmptyStateV2';
import { SectionHeaderV2 } from './SectionHeaderV2';
import { OFFERS_PANEL_HELP } from '../../help/pageHelp';
import { MobileSection } from './MobileSection';
import { EntityLink } from './common/EntityLink';
import { NA, formatDateRange, formatTarget } from './format';
import { useMask } from '../../contexts/DataMaskingContext';
import { CHART_AXIS_PROPS, CHART_GRID_PROPS, useChartDefaults } from '../../services/chartTheme';
import { STATUS_COLORS, CHART_COLORS } from '../../chartColors';
import { computeOfferAcceptance, computeOfferAcceptanceTrend, type OfferTally, type OfferAcceptanceTrendPoint } from '../../services/qualityMetrics';
import { offerOutcomeOf } from '../../services/offerAnalysisService';
import { useEvidence } from './evidence';
import { evidenceLookup, evidenceRowsForIds, evidenceSection } from '../../services/evidenceRows';
import type { Candidate } from '../../types/entities';
import type { EvidenceSectionSpec } from '../../types/evidence';
import { useSoWhatRegister } from '../../hooks/useSoWhat';
import type { PageFactPack } from '../../types/soWhatTypes';
import { collectKeyPaths } from '../../services/soWhatScrubber';

const T = QUALITY_TARGETS;
/** At or above this acceptance rate a recruiter is healthy, below it they need attention. */
const HEALTHY_THRESHOLD = T.acceptHealthy;
/** Fewer decided offers than this is not a track record, so the recruiter is not ranked. */
const MIN_DECIDED_OFFERS = 2;

type Grade = 'good' | 'warning' | 'critical' | 'neutral';

/** Names in reading order: "Role 2" before "Role 10". */
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** An acceptance rate (0-1) against the healthy and critical lines. */
const acceptGrade = (rate: number): Grade => (rate >= T.acceptHealthy ? 'good' : rate >= T.acceptCritical ? 'warning' : 'critical');

/** Ranks with ties shared: five recruiters at 100% are all first, and the next is sixth. */
function sharedRanks(rates: Array<number | null>): number[] {
  return rates.map((rate, i) => rates.indexOf(rate) === i ? i + 1 : rates.indexOf(rate) + 1);
}

// V2 Recruiter Row
function RecruiterRow({
  recruiterId,
  name,
  decidedCount,
  pendingCount,
  closedCount,
  acceptRate,
  rank,
  onClick
}: {
  recruiterId: string;
  name: string;
  decidedCount: number;
  pendingCount: number;
  closedCount: number;
  acceptRate: number | null;
  rank: number;
  onClick: () => void;
}) {
  const rate = acceptRate !== null ? acceptRate * 100 : 0;
  // Only a rate under the healthy line takes a colour; the rank is a place, not a verdict.
  const tone = acceptRate === null ? 'text-muted-foreground' : acceptRate >= T.acceptHealthy ? 'text-foreground' : acceptRate >= T.acceptCritical ? 'text-warning' : 'text-destructive';

  // The row opens this recruiter's offers; the name over it opens their page.
  // Two buttons side by side, never one inside the other: the row's button
  // covers the row, and the name sits above it (a name that is not a link
  // lets the click through to the row).
  return (
    <div className="relative w-full flex items-center gap-3 py-3 min-h-[44px] text-left border-b border-border/50 last:border-0 hover:bg-muted/30 rounded-md">
      <button
        type="button"
        aria-label={`${name}: ${acceptRate !== null ? `${Math.floor(rate)}%` : NA} offer acceptance over ${decidedCount} decided offers`}
        onClick={onClick}
        className="absolute inset-0 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      />
      <span className="w-6 h-6 shrink-0 rounded-full flex items-center justify-center bg-muted text-xs font-medium tabular-nums text-muted-foreground">
        {rank}
      </span>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium text-foreground truncate" title={name}>
          <span className="pointer-events-none relative [&_button]:pointer-events-auto">
            <EntityLink kind="recruiter" id={recruiterId} from="Offers"><span className="min-w-0 truncate">{name}</span></EntityLink>
          </span>
        </div>
        <div className="text-xs text-muted-foreground">
          {decidedCount} decided offer{decidedCount !== 1 ? 's' : ''}
          {pendingCount > 0 ? ` · ${pendingCount} pending` : ''}
          {closedCount > 0 ? ` · ${closedCount} closed, no decision` : ''}
        </div>
      </div>
      {/* Floor, not round: the two lists split at exactly 80%, so a 79.6%
          recruiter must not read "80%" inside "Needs attention". */}
      <span className={`shrink-0 text-right text-sm font-semibold tabular-nums ${tone}`}>
        {acceptRate !== null ? `${Math.floor(rate)}%` : NA}
      </span>
    </div>
  );
}

/**
 * A few months are a few numbers, not a line: each month's rate and its
 * decided offers, each opening the offers behind it.
 */
function MonthValues({ points, onOpen }: { points: OfferAcceptanceTrendPoint[]; onOpen: (p: OfferAcceptanceTrendPoint) => void }) {
  return (
    <ul className="flex flex-wrap gap-x-8 gap-y-2" aria-label="Offer accept rate by month">
      {points.map(p => {
        const rate = p.offers > 0 ? p.accepted / p.offers : null;
        const grade = rate === null ? 'neutral' : acceptGrade(rate);
        return (
          <li key={p.month}>
            <button
              type="button"
              onClick={() => onOpen(p)}
              aria-label={`${p.label}: ${rate === null ? NA : `${acceptRatePoints(rate)}%`}, ${p.accepted} of ${p.offers} decided offers accepted`}
              className="-mx-2 min-h-[44px] rounded-md px-2 py-1 text-left hover:bg-muted/40 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors"
            >
              <span className="block text-xs text-muted-foreground">{p.label}</span>
              <span className={`block text-2xl font-semibold tabular-nums ${grade === 'warning' ? 'text-warning' : grade === 'critical' ? 'text-destructive' : 'text-foreground'}`}>
                {rate === null ? NA : `${acceptRatePoints(rate)}%`}
              </span>
              <span className="block text-xs text-muted-foreground tabular-nums">{p.accepted} of {p.offers} decided</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function OfferAcceptanceBreakdownV2() {
  const { state } = useDashboard();
  const { mask } = useMask();
  const { dataStore, filters } = state;
  const { requisitions, candidates, users } = dataStore;

  const isMobile = useIsMobile();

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

  const acceptance = useMemo(() => {
    const isInDateRange = (date: Date | null): boolean => {
      if (!date || !filters?.dateRange) return false;
      const d = date instanceof Date ? date : new Date(date);
      return d >= filters.dateRange.startDate && d <= filters.dateRange.endDate;
    };
    const { byRecruiter, byFunction } = computeOfferAcceptance(filteredRequisitions, filteredCandidates, users, isInDateRange);
    return {
      offerAcceptanceByRecruiter: byRecruiter,
      offerAcceptanceByFunction: byFunction,
      oaTrend: computeOfferAcceptanceTrend(filteredCandidates, isInDateRange),
    };
  }, [filteredRequisitions, filteredCandidates, users, filters]);

  // ---- Evidence: every number opens the rows it was counted from ----
  const { openEvidence } = useEvidence();
  const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  const candidateById = useMemo(() => new Map(candidates.map(c => [c.candidate_id, c])), [candidates]);
  const rangeLabel = useMemo(
    () => (filters?.dateRange ? formatDateRange(filters.dateRange.startDate, filters.dateRange.endDate) : 'the selected range'),
    [filters?.dateRange]
  );

  const acceptedAt = (c: Candidate) => c.offer_accepted_at ?? null;
  const declinedAt = (c: Candidate) => offerOutcomeOf(c).resolvedAt;
  const extendedAt = (c: Candidate) => c.offer_extended_at ?? null;
  /** Accepted / Declined (/ Pending / Closed without a decision) sections for one offer tally. */
  const offerSections = (t: OfferTally, withPending: boolean): EvidenceSectionSpec[] => {
    const sections = [
      evidenceSection('accepted', 'Accepted', evidenceRowsForIds(t.acceptedIds, candidateById, lookup, acceptedAt), 'Accepted on'),
      evidenceSection('declined', 'Declined', evidenceRowsForIds(t.declinedIds, candidateById, lookup, declinedAt), 'Declined on', 'reason'),
    ];
    if (withPending) {
      sections.push(evidenceSection('pending', 'Pending', evidenceRowsForIds(t.pendingIds, candidateById, lookup, extendedAt), 'Offer extended on'));
      if (t.closedIds.length > 0) {
        sections.push(evidenceSection('closed', 'Closed without a decision on the offer (not in the rate)', evidenceRowsForIds(t.closedIds, candidateById, lookup, extendedAt), 'Offer extended on'));
      }
    }
    return sections;
  };
  const openFunction = (name: string) => {
    const f = acceptance.offerAcceptanceByFunction.find(x => x.function === name);
    if (!f) return;
    openEvidence({
      title: `Offer accept rate · ${name}`,
      description: `Offers on ${name} requisitions extended in ${rangeLabel} with a settled outcome: ${f.accepted} accepted, ${f.declined} declined.`,
      sections: offerSections(f, false),
    });
  };
  const openRecruiter = (r: OfferTally & { recruiterName: string }) => openEvidence({
    title: mask(r.recruiterName, 'name'),
    description: `Offers credited to this recruiter, extended in ${rangeLabel}: ${r.accepted} accepted, ${r.declined} declined, ${r.pendingCount} pending${r.closedCount > 0 ? `, ${r.closedCount} closed without a decision` : ''}. The rate is accepted over decided.`,
    sections: offerSections(r, true),
  });
  const openMonth = (p: OfferAcceptanceTrendPoint) => openEvidence({
    title: `Offer accept rate · ${p.label}`,
    description: `Offers extended in ${p.label} with a settled outcome: ${p.accepted} accepted, ${p.declined} declined.`,
    sections: offerSections({ ...p, offerCount: p.offers, pendingCount: 0, closedCount: 0, decidedCount: p.offers, acceptanceRate: null, pendingIds: [], closedIds: [] }, false),
  });

  // Offer accept rate by function: one row per function with at least one
  // decided offer. The label on the bar carries the rate and the sample, so a
  // 0% row (which draws no bar at all) is still readable.
  const functionChartData = useMemo(() => acceptance.offerAcceptanceByFunction
    .filter(f => f.decidedCount >= 1 && f.acceptanceRate !== null)
    // Ties (ten functions at 100%) go the one with more decided offers first.
    .sort((a, b) => (b.acceptanceRate ?? 0) - (a.acceptanceRate ?? 0) || b.decidedCount - a.decidedCount || byName(a.function, b.function))
    .map(f => {
      const rate = acceptRatePoints(f.acceptanceRate ?? 0);
      return {
        name: f.function,
        rate,
        grade: acceptGrade(f.acceptanceRate ?? 0),
        decided: f.decidedCount,
        accepted: f.accepted,
        declined: f.declined,
        // Short enough to sit inside the chart's right margin: "83% of 12".
        barLabel: `${rate}% of ${f.decidedCount}`,
      };
    }), [acceptance.offerAcceptanceByFunction]);
  // The chart's one thing, said first in words.
  const functionsBelow = functionChartData.filter(f => f.grade !== 'good').length;
  const functionTakeaway = functionsBelow === 0
    ? (functionChartData.length === 1 ? `The one function is at or above ${Math.round(HEALTHY_THRESHOLD * 100)}%.` : `All ${functionChartData.length} functions are at or above ${Math.round(HEALTHY_THRESHOLD * 100)}%.`)
    : `${functionsBelow} of ${functionChartData.length} function${functionChartData.length === 1 ? '' : 's'} ${functionsBelow === 1 ? 'is' : 'are'} below ${Math.round(HEALTHY_THRESHOLD * 100)}%.`;

  // Chart geometry. The function chart plots rate on the x axis, so only its
  // height comes from the shared defaults; the monthly trend has a real
  // category axis and takes the tick thinning too.
  const functionChart = useChartDefaults(functionChartData.length, { tall: true });
  const trendChart = useChartDefaults(acceptance.oaTrend.length);

  // Leaderboard: two lists that never overlap. A recruiter is above the
  // healthy threshold or below it, never in both, and only recruiters with
  // enough decided offers to mean anything appear at all.
  const { topRecruiters, bottomRecruiters, qualifyingRecruiterCount } = useMemo(() => {
    const qualifying = acceptance.offerAcceptanceByRecruiter.filter(
      r => r.decidedCount >= MIN_DECIDED_OFFERS && r.acceptanceRate !== null
    );
    // Ties go the recruiter with more decided offers first: more of a record.
    return {
      qualifyingRecruiterCount: qualifying.length,
      topRecruiters: qualifying
        .filter(r => (r.acceptanceRate ?? 0) >= HEALTHY_THRESHOLD)
        .sort((a, b) => (b.acceptanceRate ?? 0) - (a.acceptanceRate ?? 0) || b.decidedCount - a.decidedCount || byName(a.recruiterName, b.recruiterName))
        .slice(0, 5),
      bottomRecruiters: qualifying
        .filter(r => (r.acceptanceRate ?? 0) < HEALTHY_THRESHOLD)
        .sort((a, b) => (a.acceptanceRate ?? 0) - (b.acceptanceRate ?? 0) || b.decidedCount - a.decidedCount || byName(a.recruiterName, b.recruiterName))
        .slice(0, 5),
    };
  }, [acceptance.offerAcceptanceByRecruiter]);

  // "So what?" / Ask fact pack for the Offers page. These are the accept-rate
  // cuts Quality registered before they moved here, under the same key names.
  const soWhatFactPack = useMemo<PageFactPack | null>(() => {
    if (!filteredCandidates.length && !filteredRequisitions.length) return null;
    const data = {
      offer_acceptance_by_function: acceptance.offerAcceptanceByFunction
        .filter(f => f.decidedCount >= 1)
        .slice(0, 5)
        .map(f => ({ function: f.function, accept_rate: f.acceptanceRate, decided_offers: f.decidedCount })),
      top_recruiters: topRecruiters
        .map(r => ({ name: r.recruiterName, accept_rate: r.acceptanceRate, decided_offers: r.decidedCount })),
      bottom_recruiters: bottomRecruiters
        .map(r => ({ name: r.recruiterName, accept_rate: r.acceptanceRate, decided_offers: r.decidedCount })),
      oa_trend: acceptance.oaTrend.slice(-6).map(t => ({ month: t.month, rate: t.rate, offers: t.offers })),
    };
    return {
      page_id: 'diagnose-offers',
      page_label: 'Offers',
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
  }, [acceptance, topRecruiters, bottomRecruiters, filteredCandidates.length, filteredRequisitions.length, filters]);
  useSoWhatRegister(soWhatFactPack);

  // On a phone a fold is a bare row, as on Overview and Source mix, and what
  // it opens is the card; wider screens keep the panel around the section.
  // No captions under the titles: the rate, the month rule and who each
  // recruiter list holds are behind each panel's "?" and in the Offers
  // page's help (one sentence, OFFERS_PANEL_HELP).
  const panelClass = (desktop: string) => (isMobile ? 'min-w-0' : desktop);
  const foldCard = (className: string, body: React.ReactNode) => (isMobile ? <div className={className}>{body}</div> : body);

  const rankTop = sharedRanks(topRecruiters.map(r => r.acceptanceRate));
  const rankBottom = sharedRanks(bottomRecruiters.map(r => r.acceptanceRate));

  return (
    <>
      {/* Offer Acceptance by Function */}
      {functionChartData.length > 0 && (
        <AnimatedEntry><div className={panelClass('glass-panel glass-chart p-4')}>
          <div className="hidden md:block">
            <SectionHeaderV2 title="Offer accept rate by function" help={OFFERS_PANEL_HELP.acceptRateCuts} />
          </div>
          <MobileSection
            id="offers-oa-by-function"
            title="Offer accept rate by function"
            summary={`${functionChartData.length} function${functionChartData.length === 1 ? '' : 's'}`}
          >
          {foldCard('glass-panel glass-chart p-4', <>
          <p className="mb-2 text-sm text-foreground">{functionTakeaway}</p>
          <ResponsiveContainer width="100%" height={functionChart.height}>
            <BarChart
              data={functionChartData}
              layout="vertical"
              barSize={isMobile ? 12 : 14}
              margin={{ top: 20, right: isMobile ? 72 : 88, bottom: 4, left: 0 }}
            >
              <CartesianGrid {...CHART_GRID_PROPS} horizontal={false} />
              <XAxis
                {...CHART_AXIS_PROPS}
                type="number"
                domain={[0, 100]}
                tickFormatter={(v) => `${v}%`}
                axisLine={{ stroke: 'hsl(var(--border))' }}
              />
              <YAxis
                {...CHART_AXIS_PROPS}
                type="category"
                dataKey="name"
                width={isMobile ? 70 : 100}
                axisLine={false}
              />
              <Tooltip
                cursor={{ fill: 'hsl(var(--muted) / 0.3)' }}
                formatter={(value, _name, props) => {
                  const v = typeof value === 'number' ? value : 0;
                  const p = props?.payload as { decided?: number; accepted?: number; declined?: number } | undefined;
                  return [
                    `${v.toFixed(0)}% — ${p?.accepted ?? 0} accepted, ${p?.declined ?? 0} declined of ${p?.decided ?? 0} decided`,
                    'Offer accept rate',
                  ];
                }}
              />
              {/* The target is a line on the chart, not a legend of colour bands. */}
              <ReferenceLine
                x={HEALTHY_THRESHOLD * 100}
                stroke="hsl(var(--muted-foreground))"
                strokeDasharray="4 4"
                label={{ value: formatTarget('≥', Math.round(HEALTHY_THRESHOLD * 100), '%', { leading: true }), position: 'top', fill: 'hsl(var(--muted-foreground))', fontSize: 11 }}
              />
              {/* No animation: Recharts replays it on every redraw and hides the labels while it runs. */}
              <Bar dataKey="rate" radius={[0, 4, 4, 0]} isAnimationActive={false} className="cursor-pointer" onClick={(bar) => { const name = (bar.payload as { name?: string } | undefined)?.name; if (name) openFunction(name); }}>
                {/* One neutral colour for every function on target; only a
                    function under it takes the warning or critical colour. */}
                {functionChartData.map((entry, index) => (
                  <Cell
                    key={`cell-${index}`}
                    fill={entry.grade === 'good' ? CHART_COLORS[0] : entry.grade === 'warning' ? STATUS_COLORS.warning : STATUS_COLORS.critical}
                    fillOpacity={entry.grade === 'good' ? 0.6 : 1}
                  />
                ))}
                <LabelList
                  dataKey="barLabel"
                  position="right"
                  fill="hsl(var(--muted-foreground))"
                  fontSize={11}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          </>)}
          </MobileSection>
        </div></AnimatedEntry>
      )}

      {/* Offer accept rate by month */}
      {acceptance.oaTrend.length >= 2 && (
        <AnimatedEntry><div className={panelClass('glass-panel glass-chart p-4')}>
          <div className="hidden md:block">
            <SectionHeaderV2 title="Offer accept rate by month" help={OFFERS_PANEL_HELP.acceptRateCuts} />
          </div>
          <MobileSection
            id="offers-oa-trend"
            title="Offer accept rate by month"
            summary={`${acceptance.oaTrend.length} months`}
          >
          {foldCard('glass-panel glass-chart p-4', acceptance.oaTrend.length < 4 ? (
            <MonthValues points={acceptance.oaTrend} onOpen={openMonth} />
          ) : (
          <ResponsiveContainer width="100%" height={trendChart.height}>
            <LineChart
              data={acceptance.oaTrend}
              className="cursor-pointer"
              margin={{ top: 12, right: 12, bottom: 0, left: 0 }}
              onClick={(chart) => {
                const point = typeof chart.activeTooltipIndex === 'number' ? acceptance.oaTrend[chart.activeTooltipIndex] : undefined;
                if (point) openMonth(point);
              }}
            >
              <CartesianGrid {...CHART_GRID_PROPS} />
              {/* Month labels: `xAxisProps` thins them to four on a phone and
                  truncates what is left, instead of overprinting twelve. */}
              <XAxis
                {...CHART_AXIS_PROPS}
                {...trendChart.xAxisProps}
                dataKey="label"
                padding={{ left: 12, right: 12 }}
                axisLine={{ stroke: 'hsl(var(--border))' }}
              />
              <YAxis
                {...CHART_AXIS_PROPS}
                domain={[0, 100]}
                tickFormatter={(v) => `${v}%`}
                axisLine={false}
                width={45}
              />
              <ReferenceLine
                y={HEALTHY_THRESHOLD * 100}
                stroke="hsl(var(--muted-foreground))"
                strokeDasharray="4 4"
                label={{ value: formatTarget('≥', Math.round(HEALTHY_THRESHOLD * 100), '%', { leading: true }), position: 'insideTopRight', fill: 'hsl(var(--muted-foreground))', fontSize: 11 }}
              />
              <Tooltip
                cursor={{ stroke: 'hsl(var(--border))' }}
                formatter={(value, _name, props) => {
                  const offers = (props?.payload as { offers?: number })?.offers ?? 0;
                  const accepted = (props?.payload as { accepted?: number })?.accepted ?? 0;
                  return [`${Number(value)}% (${accepted} of ${offers} decided offers)`, 'Offer accept rate'];
                }}
              />
              <Line
                type="monotone"
                dataKey="rate"
                stroke={CHART_COLORS[0]}
                strokeWidth={2}
                dot={{ fill: CHART_COLORS[0], r: 4 }}
                activeDot={{ r: 6, fill: CHART_COLORS[0] }}
              />
            </LineChart>
          </ResponsiveContainer>
          ))}
          </MobileSection>
        </div></AnimatedEntry>
      )}

      {/* Recruiter Leaderboard */}
      <AnimatedEntry><div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Top Performers */}
        <div className={panelClass('glass-panel p-4 min-w-0')}>
          <div className="hidden md:block">
            <SectionHeaderV2 title="Top performers" help={OFFERS_PANEL_HELP.recruiterLists} />
          </div>
          <MobileSection
            id="offers-top-performers"
            title="Top performers"
            summary={topRecruiters.length === 0 ? 'none at 80%+' : `${topRecruiters.length} at 80%+`}
          >
          {foldCard('glass-panel p-4', <div className="space-y-0">
            {topRecruiters.length > 0 ? (
              topRecruiters.map((r, i) => (
                <RecruiterRow
                  key={r.recruiterId}
                  recruiterId={r.recruiterId}
                  name={mask(r.recruiterName, 'name')}
                  decidedCount={r.decidedCount}
                  pendingCount={r.pendingCount}
                  closedCount={r.closedCount}
                  acceptRate={r.acceptanceRate}
                  rank={rankTop[i]}
                  onClick={() => openRecruiter(r)}
                />
              ))
            ) : (
              <EmptyStateV2
                size="sm"
                title="No top performers"
                description="No recruiter is at or above 80% with 2 or more decided offers."
              />
            )}
          </div>)}
          </MobileSection>
        </div>

        {/* Bottom Performers */}
        <div className={panelClass('glass-panel p-4 min-w-0')}>
          <div className="hidden md:block">
            <SectionHeaderV2 title="Needs attention" help={OFFERS_PANEL_HELP.recruiterLists} />
          </div>
          <MobileSection
            id="offers-needs-attention"
            title="Needs attention"
            summary={bottomRecruiters.length === 0 ? 'nothing to flag' : `${bottomRecruiters.length} under 80%`}
          >
          {foldCard('glass-panel p-4', <div className="space-y-0">
            {bottomRecruiters.length > 0 ? (
              bottomRecruiters.map((r, i) => (
                <RecruiterRow
                  key={r.recruiterId}
                  recruiterId={r.recruiterId}
                  name={mask(r.recruiterName, 'name')}
                  decidedCount={r.decidedCount}
                  pendingCount={r.pendingCount}
                  closedCount={r.closedCount}
                  acceptRate={r.acceptanceRate}
                  rank={rankBottom[i]}
                  onClick={() => openRecruiter(r)}
                />
              ))
            ) : (
              <EmptyStateV2
                size="sm"
                title="Nothing to flag"
                description={qualifyingRecruiterCount > 0
                  ? 'Every recruiter with 2 or more decided offers is at or above 80%.'
                  : 'No recruiter has 2 or more decided offers in this range.'}
              />
            )}
          </div>)}
          </MobileSection>
        </div>
      </div></AnimatedEntry>
    </>
  );
}

export default OfferAcceptanceBreakdownV2;
