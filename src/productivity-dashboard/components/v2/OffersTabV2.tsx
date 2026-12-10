import React, { useMemo, useState } from 'react';
import { OFFERS_TILE_HELP } from './kpiTileHelp';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';
import { Download, Info } from 'lucide-react';
import { DataTableV2, type DataTableColumn } from './table';
import type { SortDirection } from './table';
import { useDashboard } from '../../hooks/useDashboardContext';
import { buildOfferAnalysis, offerOutcomeOf, formatAmount, type OfferRecord, type BandPosition, type TermAnalysis, type TermsByJobFamily, NotComparableReason, currencyBlockOrder } from '../../services/offerAnalysisService';
import { useEvidence } from './evidence';
import { evidenceLookup, evidenceRowOf, evidenceRowsForIds, evidenceSection } from '../../services/evidenceRows';
import type { Candidate } from '../../types/entities';
import { CHART_AXIS_PROPS, CHART_GRID_PROPS, useChartDefaults } from '../../services/chartTheme';
import { STATUS_COLORS, CHART_PALETTE } from '../../chartColors';
import { useChartScale, ScaleToggle } from '../../hooks/useChartScale';
import { useIsMobile } from '../../hooks/useIsMobile';
import { SubViewHeader } from './SubViewHeader';
import { AnimatedEntry } from './AnimatedEntry';
import { SectionHeaderV2 } from './SectionHeaderV2';
import { KPICardV2, type KPIAccent } from './KPICardV2';
import { MobileKpiGrid } from './MobileKpiGrid';
import { MobileSection } from './MobileSection';
import { ChartSkeletonV2, TableSkeletonV2 } from './ChartSkeletonV2';
import { EmptyStateV2 } from './EmptyStateV2';
import { useMetricsReadiness } from '../../hooks/useMetricsReadiness';
import { Badge, Button, Notice, type ControlTone } from '../common/controls';
import { readAccess } from '../../services/memberAccessService';
import { acceptRatePoints } from '../common/qualityHelpContent';
import { QUALITY_TARGETS } from '../../help/pageHelp/shared';
import { OFFERS_OUT_HELP, OFFERS_PAGE_HELP, OFFERS_PANEL_HELP } from '../../help/pageHelp';
import { NA, formatDate } from './format';
import { CountShareSwitch, formatShare, pctTick, sharePct, useCountShare } from './CountShareSwitch';
import { useMask } from '../../contexts/DataMaskingContext';
import { downloadCSV } from '../../services/exportService';
import { relatedPages } from './pageMeta';
import { OfferAcceptanceBreakdownV2 } from './OfferAcceptanceBreakdownV2';
import { useScopedOutcomeRows } from '../../hooks/useHireTotals';
import { useOffersOut } from './offers-out/useOffersOut';
import { OffersOutTable } from './offers-out/OffersOutTable';
import { EntityLink } from './common/EntityLink';
import { OffersPreparingLine } from './offers-out/OffersOutPanelV2';
import { isInOfferStageNotSent } from '../../services/outstandingOffersService';

const POSITION_LABEL: Record<BandPosition, string> = {
  below: 'Below band',
  within: 'Within band',
  above: 'Above band',
  unknown: 'Not comparable',
};

const NOT_COMPARABLE_LABEL: Record<NotComparableReason, string> = {
  'no-amount': 'No offer amount recorded',
  'no-band': 'No comp band on the req',
  'currency-unknown': 'Currency not recorded on the offer or the band',
  'currency-differs': 'Offer and band in different currencies',
};


const POSITION_COLOR: Record<BandPosition, string> = {
  below: CHART_PALETTE.QUATERNARY,
  within: STATUS_COLORS.good,
  above: STATUS_COLORS.warning,
  unknown: STATUS_COLORS.neutral,
};

const OUTCOME_LABEL: Record<OfferRecord['outcome'], string> = {
  accepted: 'Accepted',
  declined: 'Declined',
  closed: 'Closed, no decision',
  pending: 'Pending',
};

const OUTCOME_TONE: Record<OfferRecord['outcome'], ControlTone> = {
  accepted: 'success',
  declined: 'warning',
  closed: 'neutral',
  // Open offers stand apart from ones closed without a decision.
  pending: 'info',
};

/** The date column for each outcome: the event that settled the offer, or the offer itself while it is open. */
const OUTCOME_DATE_HEADER: Record<OfferRecord['outcome'], string> = {
  accepted: 'Accepted on',
  declined: 'Declined on',
  closed: 'Closed on',
  pending: 'Offer extended on',
};

/**
 * Compact rows keep the card's 16px gutter on the outer columns, so the table
 * lines up with the header above it instead of sitting 8px to the left.
 */
const COMPACT_TABLE_EDGES = '[&_th:first-child]:pl-4 [&_td:first-child]:pl-4 [&_th:last-child]:pr-4 [&_td:last-child]:pr-4';

/** The bands every accept rate is graded by (QUALITY_TARGETS), as Command Center's tile grades it. */
const acceptRateAccent = (rate: number | null | undefined): KPIAccent =>
  rate == null ? 'muted' : rate >= QUALITY_TARGETS.acceptHealthy ? 'success' : rate >= QUALITY_TARGETS.acceptCritical ? 'warning' : 'destructive';

const extendedAt = (c: Candidate) => c.offer_extended_at ?? null;
const acceptedAt = (c: Candidate) => c.offer_accepted_at ?? null;
const declinedAt = (c: Candidate) => offerOutcomeOf(c).resolvedAt;
const closedAt = (c: Candidate) => offerOutcomeOf(c).resolvedAt;


function fmtMoney(v: number | null, currency: string | null): string {
  if (v == null) return NA;
  return formatAmount(v, currency);
}

/** The Declines without a reason tile's line: what the count is out of, or that nothing was declined. */
export function declinesWithoutReasonSub(declined: number): string {
  return declined === 0 ? 'No declines in range' : `of ${declined.toLocaleString()} ${declined === 1 ? 'decline' : 'declines'}`;
}

/** Why offer pay is missing for a member an admin hid it from. */
const PAY_HIDDEN_WHY = 'An admin in your organization hid base salary, equity and sign-on amounts from you, so pay figures and band positions are left out here. Offer counts, dates, outcomes and terms are shown as usual.';

function pct(v: number | null): string {
  return v == null ? NA : `${Math.round(v * 100)}%`;
}

function exportCsv(rows: OfferRecord[]) {
  const header = ['Req', 'Title', 'Level', 'Job family', 'Recruiter', 'Hiring manager', 'Offer date', 'Outcome', 'Reason', 'Offer', 'Band min', 'Band mid', 'Band max', 'Position', 'Ratio to mid', 'Equity type', 'Equity amount', 'Sign-on bonus', 'Sign-on amount', 'Offer currency', 'Band currency', 'Sign-on currency'];
  const yesNo = (v: boolean | null) => (v == null ? '' : v ? 'Yes' : 'No');
  const lines = rows.map((o) => [
    o.reqNumber, o.reqTitle, o.level ?? '', o.jobFamily ?? '', o.recruiterName, o.hiringManagerName,
    o.extendedAt.toISOString().slice(0, 10), o.outcome, o.reason ?? '', o.amount ?? '', o.bandMin ?? '', o.bandMid ?? '', o.bandMax ?? '',
    o.position, o.ratioToMid ?? '', o.equityType ?? '', o.equityAmount ?? '', yesNo(o.hasSignOn), o.signOnAmount ?? '', o.currency ?? '', o.bandCurrency ?? '', o.signOnCurrency ?? '',
  ].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','));
  // Excel on Windows needs the UTF-8 BOM and the charset parameter, otherwise
  // accented recruiter names and the em dash arrive as mojibake.
  downloadCSV([header.join(','), ...lines].join('\n'), 'offers.csv');
}

/** One number inside a term panel. Opens the offers it counted. */
function TermStat({ label, value, sub, onClick }: { label: string; value: string; sub: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="min-w-0 min-h-[44px] text-left rounded-md px-2 py-1.5 -mx-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-muted/30 transition-colors"
    >
      {/* A phone stacks the tiles, so each label and caption reads in full. */}
      <div className="text-sm font-medium text-muted-foreground md:truncate">{label}</div>
      <div className="text-xl font-semibold leading-tight tracking-tight text-foreground tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground md:truncate">{sub}</div>
    </button>
  );
}

interface TermPanelProps {
  id: string;
  title: string;
  /** "equity" / "a sign-on bonus" — how the term reads in a sentence. */
  noun: string;
  amountLabel: string;
  /** Money shows a currency; a plain number is the ATS field's own unit (shares or a value), never labelled. */
  amountKind: 'money' | 'number';
  term: TermAnalysis;
  totalOffers: number;
  isCalculating: boolean;
  chartLabel: string;
  onOpenWith: () => void;
  onOpenWithout: () => void;
  onOpenAmount: () => void;
  onOpenNotRecorded: () => void;
  onOpenGroup: (key: string) => void;
}

/** Equity or sign-on bonus: who got it, whether it moved the accept rate, and the breakdown. */
/**
 * What the median tile's caption counts. When only one currency is known the
 * tile shows that currency's median, so the caption must not count the
 * unknown-currency offers as if they were behind it.
 */
function amountSub(term: TermAnalysis): string {
  if (term.amountIds.length === 0) return 'no amount recorded';
  const byCurrency = term.amountsByCurrency;
  if (!byCurrency) return `${term.amountIds.length.toLocaleString()} with an amount`;
  const known = byCurrency.reduce((n, g) => n + g.candidateIds.length, 0);
  const unknown = term.amountIds.length - known;
  if (unknown === 0) return `${term.amountIds.length.toLocaleString()} with an amount`;
  const knownPart = byCurrency.length === 1 ? `${known.toLocaleString()} in ${byCurrency[0].currency}` : `${known.toLocaleString()} in a known currency`;
  return `${knownPart} · ${unknown.toLocaleString()} currency unknown, not in the median`;
}

function TermPanel(p: TermPanelProps) {
  const { term } = p;
  const chart = useChartDefaults(term.groups.length);
  const chartHeight = Math.max(120, Math.min(chart.isMobile ? 220 : 300, 40 + term.groups.length * 28));
  const share = term.recorded > 0 ? Math.round((term.with / term.recorded) * 100) : null;
  const withRate = pct(term.acceptRateWith);
  const withoutRate = pct(term.acceptRateWithout);
  const fmtAmount = (v: number, currency = term.amountCurrency ?? null) => (p.amountKind === 'money' ? formatAmount(v, currency) : v.toLocaleString());
  // # / %: a group's offers, or its share of the offers that included the term (the groups add up to term.with).
  const [mode, setMode] = useCountShare();
  const asShare = mode === 'share';
  const plotted = term.groups.map(g => ({ ...g, plotted: asShare ? sharePct(g.offers, term.with) : g.offers }));
  const showChart = !p.isCalculating && p.totalOffers > 0 && term.recorded > 0 && term.groups.length > 0;
  const shareSwitch = <CountShareSwitch value={mode} onChange={setMode} ariaLabel={`Show ${p.title.toLowerCase()} as`} />;
  // On a phone the fold is a bare row, as on Overview, and its body is the card.
  return (
    <div className={chart.isMobile ? 'min-w-0' : 'glass-panel glass-chart min-w-0'}>
      {/* What counts as included, and what the chart groups by, is behind the "?" and in the page's help. */}
      <div className="hidden md:block px-4 pt-3">
        <SectionHeaderV2 title={p.title} help={OFFERS_PANEL_HELP.terms} actions={showChart ? shareSwitch : undefined} />
      </div>
      <MobileSection
        id={p.id}
        title={p.title}
        summary={term.recorded === 0 ? 'not recorded' : `${term.with} of ${term.recorded} offers`}
      >
        <div className={chart.isMobile ? 'glass-panel glass-chart p-4' : 'p-4'}>
          {p.isCalculating ? (
            <ChartSkeletonV2 height={chartHeight} bars={3} />
          ) : p.totalOffers === 0 ? (
            <EmptyStateV2 size="sm" title="No offers in range" />
          ) : term.recorded === 0 ? (
            // One sentence: the fix when only this term is missing (the other is recorded).
            <EmptyStateV2
              size="sm"
              tone="warning"
              title={`${p.title} not recorded on these offers`}
              description="Re-pull the offers with this field mapped."
            />
          ) : (
            <>
              <div className="grid grid-cols-1 gap-1 mb-3 md:grid-cols-3 md:gap-3">
                <TermStat
                  label={`Included ${p.noun}`}
                  value={term.with.toLocaleString()}
                  sub={share == null ? NA : `${share}% of ${term.recorded.toLocaleString()} recorded`}
                  onClick={p.onOpenWith}
                />
                <TermStat
                  label="Accept rate"
                  value={withRate}
                  sub={term.without > 0 ? `${withoutRate} without` : 'no offers without'}
                  onClick={p.onOpenWithout}
                />
                <TermStat
                  label={p.amountLabel}
                  value={term.medianAmount == null ? (term.amountsByCurrency?.map(group => formatAmount(group.medianAmount, group.currency)).join(' / ') || NA) : fmtAmount(term.medianAmount)}
                  sub={amountSub(term)}
                  onClick={p.onOpenAmount}
                />
              </div>
              {showChart && <div className="mb-2 flex justify-end md:hidden">{shareSwitch}</div>}
              <figure role="img" aria-label={p.chartLabel} className="m-0">
                <ResponsiveContainer width="100%" height={chartHeight}>
                  <BarChart data={plotted} layout="vertical" barSize={16} margin={{ top: 4, right: 24, left: 0, bottom: 4 }}>
                    <CartesianGrid {...CHART_GRID_PROPS} horizontal={false} />
                    <XAxis {...CHART_AXIS_PROPS} type="number" domain={[0, 'auto']} allowDecimals={false} axisLine={false} tickFormatter={asShare ? pctTick : undefined} />
                    <YAxis {...CHART_AXIS_PROPS} tick={chart.xAxisProps.tick} type="category" dataKey="label" width={chart.isMobile ? 96 : 150} axisLine={false} />
                    <Tooltip
                      cursor={{ fill: 'hsl(var(--muted) / 0.3)' }}
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const d = payload[0].payload as TermAnalysis['groups'][number];
                        return (
                          <div className="recharts-default-tooltip" style={{ padding: '8px 12px' }}>
                            <div className="text-xs font-semibold text-foreground mb-1">{d.label}</div>
                            <div className="text-xs text-foreground">{d.offers} of {term.with.toLocaleString()} offers with {p.noun}, {formatShare(d.offers, term.with)} · accept rate {pct(d.acceptRate)}</div>
                            <div className="text-micro text-muted-foreground">
                              {d.accepted} accepted · {d.declined} declined · {d.pending} pending{d.closed > 0 ? ` · ${d.closed} closed, no decision` : ''}
                              {d.medianAmount != null ? ` · median ${fmtAmount(d.medianAmount, d.amountCurrency ?? null)}` : ''}
                            </div>
                          </div>
                        );
                      }}
                    />
                    <Bar dataKey="plotted" radius={[0, 4, 4, 0]} minPointSize={2} className="cursor-pointer" onClick={(bar) => { const key = (bar.payload as { key?: string } | undefined)?.key; if (key) p.onOpenGroup(key); }}>
                      {term.groups.map((g) => <Cell key={g.key} fill={CHART_PALETTE.PRIMARY} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </figure>
              {term.notRecorded > 0 && (
                <button
                  type="button"
                  onClick={p.onOpenNotRecorded}
                  className="mt-2 min-h-[44px] w-full text-left text-xs text-muted-foreground rounded-md px-2 -mx-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-muted/30 transition-colors"
                >
                  {term.notRecorded.toLocaleString()} of {p.totalOffers.toLocaleString()} offers in range have no record of {p.noun} either way
                </button>
              )}
            </>
          )}
        </div>
      </MobileSection>
    </div>
  );
}

/** Offers out listed on the page; past this the drawer, which pages, holds the rest. */
const OFFERS_OUT_PAGE_LIMIT = 25;

export function OffersTabV2() {
  const { state } = useDashboard();
  const { mask } = useMask();
  const { dataStore, filters } = state;
  // The first load / metrics pass has not settled. While it is true the charts
  // render skeletons: "No offers in range" is a claim about the data, and this
  // tab is mounted before the data has landed. One rule for every screen:
  // hooks/useMetricsReadiness.
  const { computing: isCalculating } = useMetricsReadiness(state);
  const isMobile = useIsMobile();
  const [positionScale, setPositionScale] = useChartScale('platovue.offers.positionScale', 'linear');
  const [reasonScale, setReasonScale] = useChartScale('platovue.offers.reasonScale', 'linear');
  const [reasonMode, setReasonMode] = useCountShare();

  // The offers still out, as Command Center and the phone list them (the
  // same scoped rows and rule), whatever their offer date: they lead the page.
  const { scope, scopedCandidates } = useScopedOutcomeRows();
  // Those rows carry an offer or a hire; the people at Offer with nothing sent
  // carry neither, so they come from every loaded row, under the same scope.
  const stageMapping = dataStore.config.stageMapping;
  const atOfferNotSent = useMemo(
    () => scope(dataStore.candidates.filter(c => isInOfferStageNotSent(c, stageMapping))),
    [scope, dataStore.candidates, stageMapping],
  );
  const offersOut = useOffersOut(scopedCandidates, undefined, atOfferNotSent);
  const offersOutById = useMemo(() => new Map(offersOut.pending.map(c => [c.candidate_id, c])), [offersOut.pending]);

  const analysis = useMemo(
    () => buildOfferAnalysis({ candidates: dataStore.candidates, requisitions: dataStore.requisitions, users: dataStore.users, filters }),
    [dataStore.candidates, dataStore.requisitions, dataStore.users, filters],
  );

  // ---- Evidence: every number opens the offers it counted ----
  //
  // buildOfferAnalysis leaves the candidate ids beside each count; this only
  // maps them to rows, dated by the event that put them in the count.
  const { openEvidence } = useEvidence();
  const lookup = useMemo(() => evidenceLookup(dataStore.requisitions, dataStore.users), [dataStore.requisitions, dataStore.users]);
  const candidateById = useMemo(() => new Map(dataStore.candidates.map((c) => [c.candidate_id, c])), [dataStore.candidates]);
  const rangeLabel = useMemo(() => {
    const fmt = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    return `${fmt(filters.dateRange.startDate)} – ${fmt(filters.dateRange.endDate)}`;
  }, [filters.dateRange]);
  const offerById = useMemo(() => new Map(analysis.offers.map(offer => [offer.candidateId, offer])), [analysis.offers]);
  const rows = (ids: string[], at: (c: Candidate) => Date | null) => evidenceRowsForIds(ids, candidateById, lookup, at).map(row => {
    const offer = offerById.get(row.candidateId);
    return { ...row, offerOutcome: offer?.outcome, reason: offer?.reason ?? null };
  });
  const outcomeSections = (accepted: string[], declined: string[], pending: string[], closed: string[] = []) => [
    evidenceSection('accepted', 'Accepted', rows(accepted, acceptedAt), 'Accepted on', 'offer'),
    evidenceSection('declined', 'Declined', rows(declined, declinedAt), 'Declined on', 'offer'),
    evidenceSection('pending', 'Pending', rows(pending, extendedAt), 'Offer extended on', 'offer'),
    ...(closed.length ? [evidenceSection('closed', 'Closed without a decision on the offer (not in the rate)', rows(closed, closedAt), 'Closed on', 'offer')] : []),
  ];
  const openOffers = () => openEvidence({
    title: 'Offers',
    description: `Every offer extended in ${rangeLabel} on a requisition in the current filters.`,
    sections: [evidenceSection('offers', 'Offers', rows(analysis.offers.map((o) => o.candidateId), extendedAt), 'Offer extended on', 'offer')],
  });
  const openAcceptRate = () => openEvidence({
    title: 'Offer accept rate',
    description: `Offers extended in ${rangeLabel}: accepted over accepted plus declined. Pending offers, and applications closed without a decision on the offer, are listed but not in the rate.`,
    sections: outcomeSections(analysis.acceptedIds, analysis.declinedIds, analysis.pendingIds, analysis.closedIds),
    note: 'A withdrawal date on the application on or after the offer, with no acceptance and the offer never resolved in the ATS, counts as a decline. An application withdrawn with no withdrawal date, or one dated before the offer, is closed without a decision.',
  });
  const openWithinBand = () => openEvidence({
    title: 'Within band',
    description: `The ${analysis.comparable} offers extended in ${rangeLabel} with an amount and a comp band in the same known currency; within band over all of them. Offers that could not be scored follow, with the reason.`,
    sections: [
      ...analysis.byPosition
        .filter((p) => p.position !== 'unknown')
        .map((p) => evidenceSection(p.position, POSITION_LABEL[p.position], rows(p.candidateIds, extendedAt), 'Offer extended on', 'offer')),
      ...analysis.notComparableByReason
        .map((r) => evidenceSection(`not-comparable-${r.reason}`, `Not comparable · ${NOT_COMPARABLE_LABEL[r.reason]}`, rows(r.candidateIds, extendedAt), 'Offer extended on', 'offer')),
    ],
  });
  const openDeclinedWithoutReason = () => openEvidence({
    title: 'Declines without a reason',
    description: `Offers extended in ${rangeLabel} that the candidate declined with no reason recorded in the ATS.`,
    sections: [evidenceSection('no-reason', 'Declines without a reason', rows(analysis.declinedWithoutReasonIds, declinedAt), 'Declined on', 'offer')],
  });
  const openPosition = (position: BandPosition) => {
    const p = analysis.byPosition.find((x) => x.position === position);
    if (!p) return;
    openEvidence({
      title: POSITION_LABEL[position],
      description: `Offers extended in ${rangeLabel} that landed ${POSITION_LABEL[position].toLowerCase()}: ${p.accepted} accepted, ${p.declined} declined, ${p.pending} pending${p.closed > 0 ? `, ${p.closed} closed without a decision` : ''}.`,
      sections: position === 'unknown'
        ? analysis.notComparableByReason.map((r) => evidenceSection(`not-comparable-${r.reason}`, NOT_COMPARABLE_LABEL[r.reason], rows(r.candidateIds, extendedAt), 'Offer extended on', 'offer'))
        : [evidenceSection(position, POSITION_LABEL[position], rows(p.candidateIds, extendedAt), 'Offer extended on', 'offer')],
    });
  };
  const openNotComparable = (reason: NotComparableReason) => {
    const r = analysis.notComparableByReason.find((x) => x.reason === reason);
    if (!r) return;
    openEvidence({
      title: `Not comparable · ${NOT_COMPARABLE_LABEL[reason]}`,
      description: `Offers extended in ${rangeLabel} that could not be scored against a comp band: ${NOT_COMPARABLE_LABEL[reason].toLowerCase()}.`,
      sections: [evidenceSection(`not-comparable-${reason}`, NOT_COMPARABLE_LABEL[reason], rows(r.candidateIds, extendedAt), 'Offer extended on', 'offer')],
    });
  };
  const openReason = (reason: string) => {
    const r = analysis.declineReasons.find((x) => x.reason === reason);
    if (!r) return;
    openEvidence({
      title: reason,
      description: `Offers extended in ${rangeLabel} that the candidate declined for this recorded reason.`,
      sections: [evidenceSection('reason', 'Declined', rows(r.candidateIds, declinedAt), 'Declined on', 'offer')],
    });
  };
  const openOffer = (o: OfferRecord) => {
    const c = candidateById.get(o.candidateId);
    openEvidence({
      title: `${o.reqNumber} · ${o.reqTitle}`,
      description: `This offer, extended ${o.extendedAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}: ${OUTCOME_LABEL[o.outcome].toLowerCase()}.`,
      sections: [evidenceSection(
        o.outcome, OUTCOME_LABEL[o.outcome],
        c ? [{ ...evidenceRowOf(c, lookup, { at: o.outcome === 'pending' ? o.extendedAt : o.resolvedAt, reason: o.reason }), offerOutcome: o.outcome }] : [],
        OUTCOME_DATE_HEADER[o.outcome],
        'offer',
      )],
    });
  };

  // Equity and sign-on: each number opens the offers it counted.
  const TERM_LABEL = { equity: 'Equity', signOn: 'Sign-on bonus' } as const;
  const TERM_NOUN = { equity: 'equity', signOn: 'a sign-on bonus' } as const;
  const termOf = (which: 'equity' | 'signOn') => (which === 'equity' ? analysis.equity : analysis.signOn);
  const openTermWith = (which: 'equity' | 'signOn') => {
    const t = termOf(which);
    openEvidence({
      title: `Offers that included ${TERM_NOUN[which]}`,
      description: `Offers extended in ${rangeLabel} whose ATS offer form recorded ${TERM_NOUN[which]}: ${t.with} of ${t.recorded} with a record either way.`,
      sections: [
        evidenceSection('with', `Included ${TERM_NOUN[which]}`, rows(t.withIds, extendedAt), 'Offer extended on', 'offer'),
        evidenceSection('without', `Without ${TERM_NOUN[which]}`, rows(t.withoutIds, extendedAt), 'Offer extended on', 'offer'),
      ],
    });
  };
  const openTermRate = (which: 'equity' | 'signOn') => {
    const t = termOf(which);
    openEvidence({
      title: `Accept rate with and without ${TERM_NOUN[which]}`,
      description: `Offers extended in ${rangeLabel}, accepted over accepted plus declined, split by whether the offer included ${TERM_NOUN[which]}: ${pct(t.acceptRateWith)} with, ${pct(t.acceptRateWithout)} without. Pending offers are listed but not in either rate.`,
      sections: [
        evidenceSection('with', `With ${TERM_NOUN[which]}`, rows(t.withIds, extendedAt), 'Offer extended on', 'offer'),
        evidenceSection('without', `Without ${TERM_NOUN[which]}`, rows(t.withoutIds, extendedAt), 'Offer extended on', 'offer'),
      ],
    });
  };
  const openTermAmount = (which: 'equity' | 'signOn') => {
    const t = termOf(which);
    openEvidence({
      title: which === 'equity' ? 'Equity amounts' : 'Sign-on bonus amounts',
      description: `Offers extended in ${rangeLabel} that included ${TERM_NOUN[which]} and carry an amount. ${which === 'signOn' ? 'Medians are calculated separately per known currency; unknown currencies are not combined.' : `The median is over these ${t.amountIds.length} offers.`}`,
      sections: (() => {
        if (!t.amountsByCurrency) return [evidenceSection('amount', 'With an amount', rows(t.amountIds, extendedAt), 'Offer extended on', 'offer')];
        const known = new Set(t.amountsByCurrency.flatMap((g) => g.candidateIds));
        const unknownIds = t.amountIds.filter((id) => !known.has(id));
        return [
          ...t.amountsByCurrency.map((g) => evidenceSection(`amount-${g.currency}`, `In ${g.currency} · median ${formatAmount(g.medianAmount, g.currency)}`, rows(g.candidateIds, extendedAt), 'Offer extended on', 'offer')),
          ...(unknownIds.length ? [evidenceSection('amount-unknown', 'Currency unknown · not in any median', rows(unknownIds, extendedAt), 'Offer extended on', 'offer')] : []),
        ];
      })(),
    });
  };
  const openTermNotRecorded = (which: 'equity' | 'signOn') => {
    const t = termOf(which);
    openEvidence({
      title: `${TERM_LABEL[which]} not recorded`,
      description: `Offers extended in ${rangeLabel} whose ATS offer form holds no ${which === 'equity' ? 'equity type or amount' : 'sign-on bonus yes/no or amount'}. Not counted as none.`,
      sections: [evidenceSection('not-recorded', 'Not recorded', rows(t.notRecordedIds, extendedAt), 'Offer extended on', 'offer')],
    });
  };
  const openTermsNotRecorded = () => {
    const signOnNotRecorded = new Set(analysis.signOn.notRecordedIds);
    openEvidence({
      title: 'Equity and sign-on bonus not recorded',
      description: `Offers extended in ${rangeLabel} whose ATS offer form holds neither an equity type or amount nor a sign-on bonus yes/no or amount. Not counted as none. Once offers are re-pulled with these fields mapped, the comp and equity panels appear.`,
      sections: [evidenceSection('not-recorded', 'Not recorded', rows(analysis.equity.notRecordedIds.filter((id) => signOnNotRecorded.has(id)), extendedAt), 'Offer extended on', 'offer')],
    });
  };
  const openTermGroup = (which: 'equity' | 'signOn', key: string) => {
    const g = termOf(which).groups.find((x) => x.key === key);
    if (!g) return;
    openEvidence({
      title: `${TERM_LABEL[which]}: ${g.label}`,
      description: `Offers extended in ${rangeLabel} in this group: ${g.accepted} accepted, ${g.declined} declined, ${g.pending} pending${g.closed > 0 ? `, ${g.closed} closed without a decision` : ''}.`,
      sections: [evidenceSection(g.key, g.label, rows(g.candidateIds, extendedAt), 'Offer extended on', 'offer')],
    });
  };
  const openJobFamily = (f: TermsByJobFamily) => {
    openEvidence({
      title: `${f.jobFamily}: equity and sign-on bonus`,
      description: `The ${f.offers} offers extended in ${rangeLabel} on ${f.jobFamily} reqs. Both and neither are over the ${f.recordedBoth} offers with both terms recorded.`,
      sections: [
        evidenceSection('equity', 'Included equity', rows(f.equityIds, extendedAt), 'Offer extended on', 'offer'),
        evidenceSection('sign-on', 'Included a sign-on bonus', rows(f.signOnIds, extendedAt), 'Offer extended on', 'offer'),
        evidenceSection('both', 'Both', rows(f.bothIds, extendedAt), 'Offer extended on', 'offer'),
        evidenceSection('neither', 'Neither', rows(f.neitherIds, extendedAt), 'Offer extended on', 'offer'),
        evidenceSection('all', 'All offers', rows(f.candidateIds, extendedAt), 'Offer extended on', 'offer'),
      ],
    });
  };

  // Offer detail table: standard DataTableV2 with controlled sort, search, pagination.
  const [sortColumn, setSortColumn] = useState<string>('extendedAt');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const PAGE_SIZE = 25;

  const tableRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q
      ? analysis.offers.filter((o) =>
          o.reqNumber.toLowerCase().includes(q) || o.reqTitle.toLowerCase().includes(q) ||
          o.recruiterName.toLowerCase().includes(q) || (o.level ?? '').toLowerCase().includes(q) ||
          (o.reason ?? '').toLowerCase().includes(q) || o.outcome.includes(q) ||
          (o.equityType ?? '').toLowerCase().includes(q))
      : analysis.offers;
    const value = (o: OfferRecord): string | number | null => {
      switch (sortColumn) {
        case 'reqNumber': return o.reqNumber;
        case 'level': return o.level;
        case 'recruiterName': return o.recruiterName;
        case 'extendedAt': return o.extendedAt.getTime();
        case 'bandMin': return o.bandMin;
        case 'bandMid': return o.bandMid;
        case 'bandMax': return o.bandMax;
        case 'amount': return o.amount;
        case 'position': return o.ratioToMid;
        case 'outcome': return o.outcome;
        case 'reason': return o.reason;
        case 'equity': return o.equityAmount ?? (o.hasEquity == null ? null : o.hasEquity ? 0 : -1);
        case 'signOn': return o.signOnAmount ?? (o.hasSignOn == null ? null : o.hasSignOn ? 0 : -1);
        default: return o.extendedAt.getTime();
      }
    };
    return [...filtered].sort((a, b) => {
      const currency = (offer: OfferRecord) => sortColumn.startsWith('band') ? offer.bandCurrency : sortColumn === 'amount' ? offer.currency : sortColumn === 'signOn' ? offer.signOnCurrency : '';
      const currencyOrder = currencyBlockOrder(currency(a), currency(b), sortDirection);
      if (currencyOrder) return currencyOrder;
      const av = value(a); const bv = value(b);
      if (av === bv) return 0;
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      const cmp = av < bv ? -1 : 1;
      return sortDirection === 'asc' ? cmp : -cmp;
    });
  }, [analysis.offers, search, sortColumn, sortDirection]);

  const pagedRows = tableRows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  // A column whose value is unrecorded on every offer in range is only
  // dashes: hide it, and say once above the table what is hidden and why.
  // Unknown stays unknown; nothing is shown as zero. Judged on every offer in
  // range, not on the search result, so columns do not come and go as you type.
  const unrecorded = useMemo(() => {
    const none = (has: (o: OfferRecord) => boolean) => analysis.offers.length > 0 && !analysis.offers.some(has);
    return {
      bandMin: none((o) => o.bandMin != null),
      bandMid: none((o) => o.bandMid != null),
      bandMax: none((o) => o.bandMax != null),
      amount: none((o) => o.amount != null),
      position: none((o) => o.position !== 'unknown' || o.ratioToMid != null),
      equity: none((o) => o.hasEquity != null),
      signOn: none((o) => o.hasSignOn != null),
    };
  }, [analysis.offers]);
  type OptionalColumn = keyof typeof unrecorded;
  // A reason belongs to a decline. With no decline and no reason on any offer
  // in range the column is blank on every row, so it goes too, and says why.
  const noDeclineReasons = analysis.offers.length > 0 && !analysis.offers.some((o) => o.reason != null || o.outcome === 'declined');
  const hiddenColumnNames = [
    ...(unrecorded.bandMin && unrecorded.bandMid && unrecorded.bandMax ? ['comp band'] : []),
    ...(unrecorded.amount ? ['offer amount'] : []),
    ...(unrecorded.position ? ['band position'] : []),
    ...(unrecorded.equity ? ['equity'] : []),
    ...(unrecorded.signOn ? ['sign-on bonus'] : []),
  ];
  const hiddenCount = (Object.keys(unrecorded) as OptionalColumn[]).filter((key) => unrecorded[key]).length + (noDeclineReasons ? 1 : 0);
  // With every comp column gone the caption says "comp columns" once; the
  // tile, panel and notice above have already named each absence.
  const allCompHidden = hiddenColumnNames.length === 5;
  const unrecordedNote = hiddenColumnNames.length === 0 ? null : allCompHidden ? 'Comp columns hidden: not recorded on any offer in range.' : (() => {
    const names = hiddenColumnNames.length === 1
      ? hiddenColumnNames[0]
      : `${hiddenColumnNames.slice(0, -1).join(', ')} and ${hiddenColumnNames[hiddenColumnNames.length - 1]}`;
    return `${names.charAt(0).toUpperCase()}${names.slice(1)} hidden: not recorded on any offer in range.`;
  })();
  const hiddenNotes = [unrecordedNote, noDeclineReasons ? 'Reason hidden: no offer in range was declined.' : null].filter((n): n is string => n !== null);
  const facePrimary = (['position', 'amount', 'equity', 'signOn'] as OptionalColumn[]).filter((key) => !unrecorded[key]);

  const offerColumns: DataTableColumn<OfferRecord>[] = [
    { key: 'reqNumber', header: 'Req', sortable: true, render: (o) => (
      <div className="flex min-w-0 items-baseline gap-2">
        <span className="block min-w-0 truncate max-w-[260px] text-sm text-foreground" title={o.reqTitle}><EntityLink kind="role" id={o.reqId} from="Offers"><span className="min-w-0 truncate">{o.reqTitle}</span></EntityLink></span>
        <span className="shrink-0 whitespace-nowrap tabular-nums text-xs text-muted-foreground">{o.reqNumber}</span>
      </div>
    ) },
    { key: 'level', header: 'Level', sortable: true, cellClass: 'text-xs text-muted-foreground whitespace-nowrap', render: (o) => o.level ?? NA },
    { key: 'recruiterName', header: 'Recruiter', sortable: true, cellClass: 'text-xs text-muted-foreground whitespace-nowrap', render: (o) => <EntityLink kind="recruiter" id={o.recruiterId} from="Offers" className="text-muted-foreground">{mask(o.recruiterName, 'name')}</EntityLink> },
    { key: 'extendedAt', header: 'Offer date', sortable: true, cellClass: 'text-xs text-muted-foreground whitespace-nowrap', render: (o) => formatDate(o.extendedAt) },
    { key: 'bandMin', header: 'Band min', sortable: true, align: 'right', hidden: unrecorded.bandMin, cellClass: 'tabular-nums text-xs', render: (o) => fmtMoney(o.bandMin, o.bandCurrency) },
    { key: 'bandMid', header: 'Mid', sortable: true, align: 'right', hidden: unrecorded.bandMid, cellClass: 'tabular-nums text-xs', render: (o) => fmtMoney(o.bandMid, o.bandCurrency) },
    { key: 'bandMax', header: 'Max', sortable: true, align: 'right', hidden: unrecorded.bandMax, cellClass: 'tabular-nums text-xs', render: (o) => fmtMoney(o.bandMax, o.bandCurrency) },
    { key: 'amount', header: 'Offer', sortable: true, align: 'right', hidden: unrecorded.amount, cellClass: 'tabular-nums text-sm text-foreground', render: (o) => fmtMoney(o.amount, o.currency) },
    { key: 'position', header: 'Position', sortable: true, align: 'right', hidden: unrecorded.position, cellClass: 'text-xs whitespace-nowrap', render: (o) => (
      <span>
        {o.position === 'unknown' ? NA : <Badge tone={o.position === 'above' ? 'warning' : o.position === 'within' ? 'success' : 'info'}>{POSITION_LABEL[o.position]}</Badge>}
        {o.ratioToMid != null && <span className="text-muted-foreground"> · {Math.round(o.ratioToMid * 100)}% of mid</span>}
      </span>
    ) },
    { key: 'outcome', header: 'Outcome', sortable: true, render: (o) => (
      <Badge tone={OUTCOME_TONE[o.outcome]}>{OUTCOME_LABEL[o.outcome]}</Badge>
    ) },
    { key: 'reason', header: 'Reason', sortable: true, hidden: noDeclineReasons, cellClass: 'text-xs text-muted-foreground', render: (o) => o.reason ?? (o.outcome === 'declined' ? 'Not recorded' : NA) },
    { key: 'equity', header: 'Equity', sortable: true, hidden: unrecorded.equity, cellClass: 'text-xs whitespace-nowrap', render: (o) => (
      o.hasEquity == null ? <span className="text-muted-foreground">{NA}</span>
        : !o.hasEquity ? <span className="text-muted-foreground">None</span>
        : <span className="text-foreground">{o.equityAmount != null ? o.equityAmount.toLocaleString() : 'Yes'}{o.equityType ? <span className="text-muted-foreground"> · {o.equityType}</span> : null}</span>
    ) },
    { key: 'signOn', header: 'Sign-on', sortable: true, align: 'right', hidden: unrecorded.signOn, cellClass: 'tabular-nums text-xs whitespace-nowrap', render: (o) => (
      o.hasSignOn == null ? <span className="text-muted-foreground">{NA}</span>
        : !o.hasSignOn ? <span className="text-muted-foreground">None</span>
        : o.signOnAmount != null ? fmtMoney(o.signOnAmount, o.signOnCurrency) : 'Yes'
    ) },
  ];

  const familyColumns: DataTableColumn<TermsByJobFamily>[] = [
    { key: 'jobFamily', header: 'Job family', sortable: true, cellClass: 'text-sm text-foreground', render: (f) => f.jobFamily },
    { key: 'offers', header: 'Offers', sortable: true, align: 'right', cellClass: 'tabular-nums text-sm', render: (f) => f.offers.toLocaleString() },
    { key: 'equity', header: 'Equity', sortable: true, align: 'right', cellClass: 'tabular-nums text-sm', render: (f) => f.equity.toLocaleString() },
    { key: 'signOn', header: 'Sign-on bonus', sortable: true, align: 'right', cellClass: 'tabular-nums text-sm', render: (f) => f.signOn.toLocaleString() },
    { key: 'both', header: 'Both', sortable: true, align: 'right', cellClass: 'tabular-nums text-sm', render: (f) => f.both.toLocaleString() },
    { key: 'neither', header: 'Neither', sortable: true, align: 'right', cellClass: 'tabular-nums text-sm', render: (f) => f.neither.toLocaleString() },
    { key: 'recordedBoth', header: 'Both recorded', sortable: true, align: 'right', cellClass: 'tabular-nums text-xs text-muted-foreground', render: (f) => f.recordedBoth.toLocaleString() },
  ];
  const [familySort, setFamilySort] = useState<{ column: string; direction: SortDirection }>({ column: 'offers', direction: 'desc' });
  const familyRows = useMemo(() => {
    const value = (f: TermsByJobFamily): string | number => {
      switch (familySort.column) {
        case 'jobFamily': return f.jobFamily;
        case 'equity': return f.equity;
        case 'signOn': return f.signOn;
        case 'both': return f.both;
        case 'neither': return f.neither;
        case 'recordedBoth': return f.recordedBoth;
        default: return f.offers;
      }
    };
    return [...analysis.termsByJobFamily].sort((a, b) => {
      const av = value(a); const bv = value(b);
      if (av === bv) return 0;
      const cmp = av < bv ? -1 : 1;
      return familySort.direction === 'asc' ? cmp : -cmp;
    });
  }, [analysis.termsByJobFamily, familySort]);
  const anyTermRecorded = analysis.equity.recorded > 0 || analysis.signOn.recorded > 0;

  const positionData = analysis.byPosition
    .filter((p) => p.offers > 0)
    .map((p) => ({ name: POSITION_LABEL[p.position], position: p.position, offers: p.offers, accepted: p.accepted, declined: p.declined, acceptRate: p.acceptRate }));
  // A phone shows the six reasons that carry the declines; a 360px-tall bar
  // stack of every long-tail reason is unreadable on one.
  // In % mode a bar is its share of every decline with a reason, the phone's
  // cut-off reasons included, so six bars need not reach 100%.
  const reasonTotal = analysis.declineReasons.reduce((n, r) => n + r.count, 0);
  const reasonAsShare = reasonMode === 'share';
  const reasonData = analysis.declineReasons
    .slice(0, isMobile ? 6 : undefined)
    .map((r) => ({ name: r.reason, count: r.count, plotted: reasonAsShare ? sharePct(r.count, reasonTotal) : r.count }));

  // Every offer lands in "Not comparable": there is no band position to chart.
  const noneComparable = positionData.length > 0 && positionData.every((p) => p.position === 'unknown');
  // A scale toggle belongs to a chart; it renders only when its chart does.
  const showPositionChart = !isCalculating && positionData.length > 0 && !noneComparable;
  const showReasonChart = !isCalculating && reasonData.length > 0;
  const noTermRecorded = !isCalculating && analysis.total > 0 && analysis.equity.recorded === 0 && analysis.signOn.recorded === 0;
  // No band, amount, equity or sign-on on any offer: one notice says so, in
  // place of a tile, a panel and a second notice that each repeat it.
  const noCompAtAll = noneComparable && noTermRecorded;
  const positionChart = useChartDefaults(positionData.length);
  const reasonChart = useChartDefaults(reasonData.length);
  // One row per reason, capped so the panel never outgrows the viewport.
  const reasonChartHeight = Math.max(160, Math.min(reasonChart.isMobile ? 240 : 360, 40 + reasonData.length * 26));

  // The accept rate is accepted over decided (pending and closed without a
  // decision out). Offer acceptance lives here: Quality and Velocity point to this page.
  const decided = analysis.accepted + analysis.declined;
  const kpis: { label: string; value: string; sub: string; accent: KPIAccent; help: string; onClick: () => void }[] = [
    { label: 'Offers', value: analysis.total.toLocaleString(), sub: 'Extended in range', accent: 'info', help: OFFERS_TILE_HELP.offers, onClick: openOffers },
    { label: 'Offer accept rate', value: analysis.acceptRate == null ? NA : `${acceptRatePoints(analysis.acceptRate)}%`, sub: `${analysis.accepted.toLocaleString()} of ${decided.toLocaleString()} decided · ${analysis.pending.toLocaleString()} still pending${analysis.closed > 0 ? ` · ${analysis.closed.toLocaleString()} closed, no decision` : ''}`, accent: acceptRateAccent(analysis.acceptRate), help: OFFERS_TILE_HELP.acceptRate, onClick: openAcceptRate },
    // No target exists for within band, so it carries no status colour. With
    // nothing declined, "0 without a reason" is not a result: no colour either.
    ...(noCompAtAll ? [] : [{ label: 'Within band', value: pct(analysis.withinBandRate), sub: analysis.comparable > 0 ? `${analysis.withinBandIds.length.toLocaleString()} of ${analysis.comparable.toLocaleString()} comparable offers` : 'No offer has an amount and a band in one known currency', accent: 'info' as KPIAccent, help: OFFERS_TILE_HELP.withinBand, onClick: openWithinBand }]),
    // With nothing declined the reasons panel already says so.
    ...(analysis.declined === 0 ? [] : [{ label: 'Declines without a reason', value: analysis.declinedWithoutReason.toLocaleString(), sub: declinesWithoutReasonSub(analysis.declined), accent: (analysis.declinedWithoutReason > 0 ? 'warning' : 'success') as KPIAccent, help: OFFERS_TILE_HELP.declinesWithoutReason, onClick: openDeclinedWithoutReason }]),
  ];

  // On a phone a fold is a bare row, as on Overview and Source mix, and what
  // it opens is the card; wider screens keep the panel around the section.
  const payHidden = !!readAccess(state.memberAccess)?.hideOfferPay;
  const panelClass = isMobile ? 'min-w-0' : 'glass-panel glass-chart min-w-0';
  const foldCard = (body: React.ReactNode) => (isMobile ? <div className="glass-panel glass-chart px-4 pt-3">{body}</div> : body);

  return (
    <div className="space-y-4">
      <SubViewHeader
        title="Offers"
        related={relatedPages('diagnose:offers')}
        navId="diagnose:offers"
        helpContent={OFFERS_PAGE_HELP}
        // A phone's offer export: run inside the tap, so Safari allows the download.
        moreItems={[{ label: 'Export offers (CSV)', icon: <Download className="h-4 w-4" aria-hidden="true" />, onSelect: () => exportCsv(tableRows), immediate: true }]}
      />

      {payHidden && (
        <Notice tone="neutral" compact={isMobile} title="Offer pay is hidden for your account">
          {/* On a phone the why sits under the content: the title is the fact. */}
          {isMobile ? null : PAY_HIDDEN_WHY}
        </Notice>
      )}

      {/* Offers out now: the next hires, if they are closed. First on the
          page, and outside the date range: an offer still out counts whenever
          it was extended. The range tiles and charts below start at the line. */}
      <AnimatedEntry><div className={panelClass} id="offers-out-now">
        <div className="hidden md:block px-4 pt-3">
          {/* The scope beside the title: every offer still out counts, whatever
              its offer date. Who it waits on and the order are in the help. */}
          <SectionHeaderV2
            title="Offers out now"
            help={<><p>{OFFERS_OUT_HELP.list}</p><p className="mt-2">{OFFERS_OUT_HELP.sent}</p></>}
            badge={<span className="text-xs text-muted-foreground font-normal">Any offer date</span>}
            actions={offersOut.lapsed.length > 0 ? (
              <Button variant="link" size="md" className="px-0 text-destructive" onClick={() => offersOut.open(offersOut.lapsed, 'Lapsed offers')}>
                {offersOut.lapsed.length.toLocaleString()} lapsed
              </Button>
            ) : undefined}
          />
        </div>
        <MobileSection
          id="offers-out-now-fold"
          title="Offers out now"
          summary={[
            offersOut.pending.length === 0 ? 'none waiting' : `${offersOut.pending.length.toLocaleString()} waiting`,
            offersOut.lapsed.length > 0 ? `${offersOut.lapsed.length.toLocaleString()} lapsed` : null,
            offersOut.preparing.length > 0 ? `${offersOut.preparing.length.toLocaleString()} at Offer, not sent` : null,
          ].filter(Boolean).join(' · ')}
          defaultOpenMobile
          className={isMobile ? undefined : 'px-4 md:px-0'}
        >
          {foldCard(
            <div className="py-3 md:px-4 md:pb-4">
              {/* Below md the header is hidden: the lapsed offers keep their way in here. */}
              {offersOut.lapsed.length > 0 && (
                <div className="md:hidden">
                  <Button variant="link" size="md" className="px-0 text-destructive" onClick={() => offersOut.open(offersOut.lapsed, 'Lapsed offers')}>
                    {offersOut.lapsed.length.toLocaleString()} lapsed
                  </Button>
                </div>
              )}
              <OffersOutTable
                rows={offersOut.rows}
                odds={offersOut.odds}
                limit={OFFERS_OUT_PAGE_LIMIT}
                onSeeAll={() => offersOut.open()}
                onOpenOffer={id => { const c = offersOutById.get(id); if (c) offersOut.open([c], 'Outstanding offer'); }}
                loading={isCalculating}
                owners={offersOut.owners}
                from="Offers"
              />
              <OffersPreparingLine count={offersOut.preparing.length} onOpen={offersOut.openPreparing} className="mt-2" />
            </div>,
          )}
        </MobileSection>
      </div></AnimatedEntry>

      {/* The selected date range from here down. */}
      <MobileKpiGrid mobileVisible={4} desktopCols={kpis.length >= 4 ? 'sm:grid-cols-2 lg:grid-cols-4 sm:gap-3' : kpis.length === 3 ? 'sm:grid-cols-3 sm:gap-3' : 'sm:grid-cols-2 sm:gap-3'}>
        {kpis.map((k) => (
          <KPICardV2 key={k.label} label={k.label} value={k.value} subtitle={k.sub} accent={k.accent} helpText={k.help} onClick={k.onClick} />
        ))}
      </MobileKpiGrid>

      <AnimatedEntry><div className={noCompAtAll ? 'grid grid-cols-1 gap-4' : 'grid grid-cols-1 md:grid-cols-2 gap-4'}>
        {!noCompAtAll && (
        <div className={panelClass}>
          <div className="hidden md:block px-4 pt-3">
            <SectionHeaderV2
              title="Offers by band position"
              help={OFFERS_PANEL_HELP.bandPosition}
              actions={showPositionChart ? <ScaleToggle scale={positionScale} onChange={setPositionScale} logHint="Log axis so small groups stay visible" /> : undefined}
            />
          </div>
          <MobileSection
            id="offers-by-band"
            title="Offers by band position"
            summary={noneComparable ? 'not comparable' : `${positionData.length} position${positionData.length === 1 ? '' : 's'}`}
            className={isMobile ? undefined : 'px-4 md:px-0'}
          >
          {foldCard(<>
          {showPositionChart && (
            <div className="md:hidden">
              <ScaleToggle scale={positionScale} onChange={setPositionScale} logHint="Log axis so small groups stay visible" />
            </div>
          )}
          <div className="py-4 md:p-4">
            {isCalculating ? (
              <ChartSkeletonV2 height={positionChart.height} bars={4} />
            ) : positionData.length === 0 ? (
              <EmptyStateV2 size="sm" title="No offers in range" />
            ) : noneComparable ? (
              // One grey "Not comparable" bar on a full axis is chrome around
              // data that does not exist. Say why instead, one line per reason,
              // each opening its offers. The Within band tile already says no
              // offer could be scored; this panel lists why.
              <div>
                <ul className="divide-y divide-border/60">
                  {analysis.notComparableByReason.map((r) => (
                    <li key={r.reason}>
                      <button
                        type="button"
                        onClick={() => openNotComparable(r.reason)}
                        aria-label={`Open the ${r.count} offers not comparable: ${NOT_COMPARABLE_LABEL[r.reason]}`}
                        className="flex w-full min-h-[44px] items-center justify-between gap-3 rounded-md px-2 -mx-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-muted/30 transition-colors"
                      >
                        <span className="text-sm text-foreground">{NOT_COMPARABLE_LABEL[r.reason]}</span>
                        <span className="text-sm font-medium tabular-nums text-foreground">{r.count.toLocaleString()}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <figure role="img" aria-label="Offers by position in the comp band, with accept rate" className="m-0">
                <ResponsiveContainer width="100%" height={positionChart.height}>
                  <BarChart data={positionData} layout="vertical" barSize={18} margin={{ top: 4, right: 24, left: 0, bottom: 4 }}>
                    <CartesianGrid {...CHART_GRID_PROPS} horizontal={false} />
                    {positionScale === 'log'
                      ? <XAxis {...CHART_AXIS_PROPS} type="number" scale="log" domain={[1, 'auto']} allowDataOverflow axisLine={false} />
                      : <XAxis {...CHART_AXIS_PROPS} type="number" domain={[0, 'auto']} axisLine={false} />}
                    <YAxis {...CHART_AXIS_PROPS} tick={positionChart.xAxisProps.tick} type="category" dataKey="name" width={positionChart.isMobile ? 84 : 120} axisLine={false} />
                    <Tooltip
                      cursor={{ fill: 'hsl(var(--muted) / 0.3)' }}
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const d = payload[0].payload as (typeof positionData)[number];
                        return (
                          <div className="recharts-default-tooltip" style={{ padding: '8px 12px' }}>
                            <div className="text-xs font-semibold text-foreground mb-1">{d.name}</div>
                            <div className="text-xs text-foreground">{d.offers} offers · accept rate {pct(d.acceptRate)}</div>
                            <div className="text-micro text-muted-foreground">{d.accepted} accepted · {d.declined} declined</div>
                          </div>
                        );
                      }}
                    />
                    <Bar dataKey="offers" radius={[0, 4, 4, 0]} minPointSize={2} className="cursor-pointer" onClick={(bar) => { const position = (bar.payload as { position?: BandPosition } | undefined)?.position; if (position) openPosition(position); }}>
                      {positionData.map((entry) => <Cell key={entry.position} fill={POSITION_COLOR[entry.position]} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </figure>
            )}
          </div>
          </>)}
          </MobileSection>
        </div>
        )}

        <div className={panelClass}>
          <div className="hidden md:block px-4 pt-3">
            <SectionHeaderV2
              title="Why candidates declined"
              help={OFFERS_PANEL_HELP.declineReasons}
              actions={showReasonChart ? (
                <>
                  <ScaleToggle scale={reasonScale} onChange={setReasonScale} logHint="Log axis so rare reasons stay visible" />
                  <CountShareSwitch value={reasonMode} onChange={setReasonMode} ariaLabel="Show decline reasons as" />
                </>
              ) : undefined}
            />
          </div>
          <MobileSection
            id="offers-decline-reasons"
            title="Why candidates declined"
            summary={reasonData.length === 0 ? 'no reasons recorded' : `${reasonData.length} reason${reasonData.length === 1 ? '' : 's'}`}
            className={isMobile ? undefined : 'px-4 md:px-0'}
          >
          {foldCard(<>
          {showReasonChart && (
            <div className="flex items-center gap-2 md:hidden">
              <ScaleToggle scale={reasonScale} onChange={setReasonScale} logHint="Log axis so rare reasons stay visible" />
              <CountShareSwitch value={reasonMode} onChange={setReasonMode} ariaLabel="Show decline reasons as" />
            </div>
          )}
          <div className="py-4 md:p-4">
            {isCalculating ? (
              <ChartSkeletonV2 height={reasonChartHeight} bars={5} />
            ) : reasonData.length === 0 ? (
              <EmptyStateV2
                size="sm"
                tone={analysis.declined > 0 ? 'warning' : 'success'}
                title={analysis.declined > 0 ? 'No decline reasons recorded' : 'No declined offers in range'}
              />
            ) : (
              <figure role="img" aria-label={`Reasons candidates declined offers, by ${reasonAsShare ? 'share of declines with a reason' : 'count'}`} className="m-0">
                <ResponsiveContainer width="100%" height={reasonChartHeight}>
                  <BarChart data={reasonData} layout="vertical" barSize={16} margin={{ top: 4, right: 24, left: 0, bottom: 4 }}>
                    <CartesianGrid {...CHART_GRID_PROPS} horizontal={false} />
                    {reasonScale === 'log'
                      ? <XAxis {...CHART_AXIS_PROPS} type="number" scale="log" domain={[reasonAsShare ? sharePct(1, reasonTotal) : 1, 'auto']} allowDataOverflow axisLine={false} tickFormatter={reasonAsShare ? pctTick : undefined} />
                      : <XAxis {...CHART_AXIS_PROPS} type="number" domain={[0, 'auto']} allowDecimals={false} axisLine={false} tickFormatter={reasonAsShare ? pctTick : undefined} />}
                    <YAxis {...CHART_AXIS_PROPS} tick={reasonChart.xAxisProps.tick} type="category" dataKey="name" width={reasonChart.isMobile ? 96 : 150} axisLine={false} />
                    <Tooltip
                      cursor={{ fill: 'hsl(var(--muted) / 0.3)' }}
                      formatter={(_value, _name, props) => {
                        const count = (props?.payload as { count?: number })?.count ?? 0;
                        return [`${count.toLocaleString()} of ${reasonTotal.toLocaleString()} declines with a reason, ${formatShare(count, reasonTotal)}`, 'Declines'];
                      }}
                    />
                    <Bar dataKey="plotted" fill={STATUS_COLORS.warning} radius={[0, 4, 4, 0]} minPointSize={2} className="cursor-pointer" onClick={(bar) => { const name = (bar.payload as { name?: string } | undefined)?.name; if (name) openReason(name); }} />
                  </BarChart>
                </ResponsiveContainer>
              </figure>
            )}
          </div>
          </>)}
          </MobileSection>
        </div>
      </div></AnimatedEntry>

      {/* The accept rate by function, month and recruiter (moved here from Quality). */}
      {!isCalculating && analysis.total > 0 && <OfferAcceptanceBreakdownV2 />}

      {noTermRecorded ? (
        // Neither term is on any offer's form: one line, not two half-page
        // panels repeating the same "not recorded" paragraph. How to fill
        // them in is in the drawer the button opens and in the page's help.
        <AnimatedEntry>
          {noCompAtAll ? (
            <Notice
              role="none"
              compact
              icon={Info}
              title="Offer amount, band, equity and sign-on are not on any offer in range"
              action={<Button variant="secondary" onClick={openTermsNotRecorded}>View the offers</Button>}
            />
          ) : (
          <Notice
            role="none"
            compact
            icon={Info}
            title="Equity and sign-on bonus are not recorded"
            action={<Button variant="secondary" onClick={openTermsNotRecorded}>View the offers</Button>}
          />
          )}
        </AnimatedEntry>
      ) : (
      <AnimatedEntry><div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <TermPanel
          id="offers-equity"
          title="Equity"
          noun="equity"
          amountLabel="Median equity"
          amountKind="number"
          term={analysis.equity}
          totalOffers={analysis.total}
          isCalculating={isCalculating}
          chartLabel="Offers by equity type, with accept rate"
          onOpenWith={() => openTermWith('equity')}
          onOpenWithout={() => openTermRate('equity')}
          onOpenAmount={() => openTermAmount('equity')}
          onOpenNotRecorded={() => openTermNotRecorded('equity')}
          onOpenGroup={(key) => openTermGroup('equity', key)}
        />
        <TermPanel
          id="offers-sign-on"
          title="Sign-on bonuses"
          noun="a sign-on bonus"
          amountLabel="Median bonus"
          amountKind="money"
          term={analysis.signOn}
          totalOffers={analysis.total}
          isCalculating={isCalculating}
          chartLabel="Offers by sign-on bonus amount, with accept rate"
          onOpenWith={() => openTermWith('signOn')}
          onOpenWithout={() => openTermRate('signOn')}
          onOpenAmount={() => openTermAmount('signOn')}
          onOpenNotRecorded={() => openTermNotRecorded('signOn')}
          onOpenGroup={(key) => openTermGroup('signOn', key)}
        />
      </div></AnimatedEntry>
      )}

      {anyTermRecorded && (
        <AnimatedEntry><div className="glass-panel overflow-hidden">
          <div className="px-4 pt-3">
            <SectionHeaderV2 title="Equity and sign-on bonus by job family" help={OFFERS_PANEL_HELP.jobFamily} />
          </div>
          <DataTableV2<TermsByJobFamily>
            columns={familyColumns}
            data={familyRows}
            keyExtractor={(f) => f.jobFamily}
            sortColumn={familySort.column}
            sortDirection={familySort.direction}
            onSort={(column, direction) => setFamilySort({ column, direction })}
            onRowClick={openJobFamily}
            rowLabel={(f) => f.jobFamily}
            emptyState={<EmptyStateV2 size="sm" title="No offers in the selected range" />}
            mobileCards={{ titleKey: 'jobFamily', primaryKeys: ['offers', 'equity', 'signOn'] }}
            minWidth="640px"
            caption="Offers per job family that included equity, a sign-on bonus, both, or neither"
          />
        </div></AnimatedEntry>
      )}

      <AnimatedEntry><div className="glass-panel overflow-hidden">
        {/* What is hidden, and why, sits under the title: in the toolbar it
            crowded the search box down to its icon. */}
        <div className="px-4 pt-3">
          <SectionHeaderV2
            title="Offer detail"
            badge={!isCalculating ? <Badge tone="neutral">{tableRows.length.toLocaleString()}</Badge> : undefined}
            subtitle={hiddenNotes.length > 0 ? hiddenNotes.map((note, i) => <span key={note}>{i > 0 && ' '}{note}</span>) : undefined}
          />
        </div>
        <DataTableV2<OfferRecord>
          columns={offerColumns}
          data={pagedRows}
          keyExtractor={(o) => o.candidateId}
          sortColumn={sortColumn}
          sortDirection={sortDirection}
          onSort={(col, dir) => { setSortColumn(col); setSortDirection(dir); setPage(0); }}
          onRowClick={openOffer}
          rowLabel={(o) => `${o.reqNumber} · ${OUTCOME_LABEL[o.outcome]}`}
          toolbar={{
            search: { value: search, onChange: (v) => { setSearch(v); setPage(0); }, placeholder: 'Search req, title, recruiter, level, reason…' },
            // On a phone the export is in the page's ⋯ menu.
            export: isMobile ? undefined : { onExport: () => exportCsv(tableRows), label: 'Export CSV' },
          }}
          density="compact"
          className={COMPACT_TABLE_EDGES}
          pagination={{ page, pageSize: PAGE_SIZE, totalItems: tableRows.length, onPageChange: setPage }}
          emptyState={isCalculating
            ? <TableSkeletonV2 rows={6} />
            : search.trim()
              // A search with no match is not an empty range: say so, and offer the way out.
              ? <EmptyStateV2 size="sm" title={`No offers match "${search.trim()}"`} actions={<Button variant="secondary" onClick={() => { setSearch(''); setPage(0); }}>Clear search</Button>} />
              : <EmptyStateV2 size="sm" title="No offers in the selected range" />}
          // Thirteen columns is five screens of sideways scroll on a phone.
          mobileCards={{
            titleKey: 'reqNumber',
            badgeKey: 'outcome',
            primaryKeys: facePrimary.length > 0 ? ['extendedAt', ...facePrimary] : ['extendedAt', 'recruiterName', ...(noDeclineReasons ? [] : ['reason'])],
          }}
          // Each hidden column gives its width back, so six columns do not scroll sideways.
          minWidth={`${Math.max(720, 1160 - hiddenCount * 70)}px`}
          fixedLayout={false}
          caption="Offers with comp band position, outcome, decline reason, equity, and sign-on bonus"
        />
      </div></AnimatedEntry>
      {isMobile && payHidden && <p className="px-1 text-xs text-muted-foreground">{PAY_HIDDEN_WHY}</p>}
    </div>
  );
}
