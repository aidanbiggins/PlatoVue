/**
 * RolePeerComparison — "Compared with similar roles", for one role.
 *
 * Mount on the role page:
 *   <RolePeerComparison reqId={reqId} store={dataStore} asOf={cutoff} />
 * where `dataStore` is `storeWithReviewQueues ?? state.dataStore` and
 * `cutoff` is what `useOpenReqStatusBuild` returns (RoleDeepDiveProps).
 *
 * The peers are the cohort the role page's historical stage timing already
 * uses (function × level over the year before the clock). Six measures, one
 * row each, read like a benchmark (Google Analytics, Shopify): this role's
 * value, a bar with the peers' middle half shaded, their median ticked and
 * this role as the dot, and a verdict ("Slower than most", "Typical") in
 * green or amber only where the better side is clear. On those measures the
 * track past the middle half is green on the better side and amber on the
 * worse, so where good sits reads before the verdict does. The range under the
 * verdict opens every peer's value and rows in the shared evidence drawer,
 * each with a link to its role page. How it reads is behind the panel's "?".
 *
 * With fewer peers than a typical range needs (MIN_SAMPLE, the rule the
 * service bands by), no measure can have a band, so the panel is one scope
 * line and six small cells: this role's value and the peers' value, which
 * still opens every role's value and rows.
 */

import React, { useMemo } from 'react';
import { format } from 'date-fns';
import { Users } from 'lucide-react';
import { useEvidence } from '../evidence';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { usePhoneFold } from './usePhoneFold';
import { EmptyStateV2 } from '../EmptyStateV2';
import { evidenceLookup, evidenceRowsForRefs, requisitionEvidenceSection } from '../../../services/evidenceRows';
import { buildRolePeerComparison, formatPeerRange, formatPeerValue, peerMeasureVerdict, type PeerMeasure, type PeerVerdict } from '../../../services/rolePeerComparisonService';
import { MIN_SAMPLE } from '../../../services/expectedHiresService';
import { ROLE_PANEL_HELP } from '../../../help/pageHelp/views';
import type { Candidate } from '../../../types/entities';
import { useRoleCohort, type RoleDeepDiveProps } from './useRoleCohort';

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

const MEASURE_NOTES: Record<PeerMeasure['key'], string> = {
  timeToFill: 'Days from the opening each hire filled to the hire (the fill clock the Command Center uses), the median over a role\'s hires. Zombie roles are left out. A role with no hire yet has no time to fill.',
  applicationsPerWeek: 'Applications on the role divided by the calendar weeks from the week it opened to the week it closed, or this week.',
  screenRate: 'Applications that reached the screen or a later step, divided by applications.',
  onsiteToOffer: 'Applications that reached an offer, divided by those that reached the onsite or a later step.',
  offerAcceptRate: 'Accepted offers divided by offers the candidate decided (accepted or declined), as the Command Center counts them.',
  daysToFirstScreen: 'Days from the role\'s recorded open date to its first recorded screen. A first screen dated before the open date is left out.',
};

export function RolePeerComparison(props: RoleDeepDiveProps) {
  const { store, asOf } = props;
  const { req, cohort, role, peers } = useRoleCohort(props);
  const { openEvidence } = useEvidence();
  // On a phone it starts folded: reference, below the page's actions.
  const fold = usePhoneFold('Compared with similar roles');
  const asOfTime = asOf.getTime();
  const comparison = useMemo(
    () => (req && role && cohort ? buildRolePeerComparison({ req, rows: role }, peers, store.config, new Date(asOfTime)) : null),
    [req, role, cohort, peers, store.config, asOfTime],
  );
  const lookup = useMemo(() => evidenceLookup(store.requisitions, store.users), [store.requisitions, store.users]);

  if (!req) return null;
  const title = req.req_title?.trim() || 'This role';

  const openMeasure = (measure: PeerMeasure) => {
    if (!cohort || !role) return;
    const candidateById = new Map<string, Candidate>();
    for (const item of [role, ...peers.map(peer => peer.rows)]) for (const candidate of item.candidates) candidateById.set(candidate.candidate_id, candidate);
    const values = [measure.role, ...measure.peers];
    const refs = values.flatMap(value => value.refs);
    const measureText = new Map(values.map(value => [value.reqId, value.value === null ? (value.missing ?? 'Not measured') : `${formatPeerValue(value.value, measure.unit)} · ${value.detail}`]));
    openEvidence({
      title: `${measure.label} · ${cohort.label}`,
      description: `${title} and ${plural(comparison?.peerCount ?? 0, 'peer role')} in ${cohort.label}, open at some point from ${format(cohort.periodStart, 'MMM d, yyyy')} to ${format(cohort.periodEnd, 'MMM d, yyyy')}: the cohort the historical stage timing uses. ${measure.measured} of ${comparison?.peerCount ?? 0} peers measured; a peer without the data is not measured, never counted as zero. ${MEASURE_NOTES[measure.key]}`,
      sections: [requisitionEvidenceSection(
        `peer-${measure.key}`,
        measure.rowsLabel,
        values.map(value => value.reqId),
        lookup,
        evidenceRowsForRefs(refs, candidateById, lookup),
        { measureHeader: measure.label, measureOf: (_requisition, reqId) => ({ value: values.find(value => value.reqId === reqId)?.value ?? null, text: measureText.get(reqId) ?? 'Not measured' }) },
      )],
    });
  };

  return <section aria-label="Compared with similar roles" className="glass-panel space-y-3 p-4">
    <div className={fold.headerClass}><SectionHeaderV2 title="Compared with similar roles" help={ROLE_PANEL_HELP.peers} helpLabel="How the comparison with similar roles reads" actions={fold.toggle} /></div>
    {!fold.open ? null : !cohort ? (
      <EmptyStateV2 size="sm" icon={Users} title="No cohort of similar roles" description="This role records no function, so there are no similar roles to compare it with. The historical stage timing falls back to the whole company for the same reason." />
    ) : !comparison || comparison.peerCount === 0 ? (
      <EmptyStateV2 size="sm" icon={Users} title="No similar roles in the window" description={`No other ${cohort.label} role was open between ${format(cohort.periodStart, 'MMM d, yyyy')} and ${format(cohort.periodEnd, 'MMM d, yyyy')}.`} />
    ) : comparison.peerCount < MIN_SAMPLE ? <>
      <p className="text-sm text-foreground">
        Only {plural(comparison.peerCount, 'similar role')} ({cohort.label}, open in the past year). A typical range needs {MIN_SAMPLE}.{/* caption-ok: scope, who the peers are and why there is no range */}
      </p>
      <ul aria-label="Measures compared with similar roles" className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {comparison.measures.map(measure => <MeasureCell key={measure.key} measure={measure} peerCount={comparison.peerCount} onOpenMeasure={() => openMeasure(measure)} />)}
      </ul>
    </> : <>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs text-muted-foreground">
        {/* caption-ok: scope, who the peers are */}
        <p>Against {plural(comparison.peerCount, 'other role')} in {cohort.label}, open {format(cohort.periodStart, 'MMM d, yyyy')} to {format(cohort.periodEnd, 'MMM d, yyyy')}</p>
        <BarLegend zones={comparison.measures.some(hasZones)} />
      </div>
      <ul aria-label="Measures compared with similar roles" className="divide-y divide-border/50">
        {comparison.measures.map(measure => <MeasureRow key={measure.key} measure={measure} peerCount={comparison.peerCount} onOpenMeasure={() => openMeasure(measure)} />)}
      </ul>
    </>}
  </section>;
}

/**
 * A measure whose track is coloured: a better side that is clear, and a middle
 * half with width to colour beyond. Peers all at one value ("Typical 100%")
 * would paint the whole track amber under a typical role, so it stays grey.
 */
const hasZones = (measure: PeerMeasure) => measure.better !== null && measure.peerLow !== null && measure.peerHigh !== null
  && formatPeerValue(measure.peerLow, measure.unit) !== formatPeerValue(measure.peerHigh, measure.unit);

/** The bar's key: the better and worse ends where a measure has them, the peers' middle half, their median, this role. A chart legend. */
function BarLegend({ zones }: { zones: boolean }) {
  return <ul aria-hidden="true" className="flex flex-wrap items-center gap-x-4 gap-y-1">
    {zones && <li className="flex items-center gap-1.5"><span className="block h-2 w-5 rounded-full bg-success/50" />Better than most</li>}
    {zones && <li className="flex items-center gap-1.5"><span className="block h-2 w-5 rounded-full bg-warning/50" />Worse than most</li>}
    <li className="flex items-center gap-1.5"><span className="block h-2 w-5 rounded-full bg-muted-foreground/35" />Middle half of peers</li>
    <li className="flex items-center gap-1.5"><span className="block h-3 w-0.5 bg-muted-foreground" />Peer median</li>
    <li className="flex items-center gap-1.5"><span className="block h-2.5 w-2.5 rounded-full bg-foreground" />This role</li>
  </ul>;
}

/** This role's value as the rows and cells show it: the value, the days open so far, or a dash with the reason. */
function roleReading(measure: PeerMeasure) {
  const roleValue = measure.role.value;
  const soFar = roleValue === null ? measure.roleOpenSoFar : null;
  return {
    roleValue,
    soFar,
    marker: roleValue ?? soFar,
    text: roleValue !== null ? formatPeerValue(roleValue, measure.unit) : soFar !== null ? `${formatPeerValue(soFar, 'days')} so far` : '—',
    detail: roleValue !== null ? measure.role.detail : soFar !== null ? 'Open, no hire yet' : (measure.role.missing ?? 'Not measured'),
  };
}

/** Text that opens rows: underlined at rest, as a link is. */
const ROWS_LINK = 'text-foreground underline decoration-muted-foreground/40 underline-offset-4 hover:text-primary hover:decoration-primary';

/** One measure with too few peers for a range: the label, this role's value, and the peers' value, which opens every role. */
function MeasureCell({ measure, peerCount, onOpenMeasure }: {
  measure: PeerMeasure;
  peerCount: number;
  onOpenMeasure: () => void;
}) {
  const reading = roleReading(measure);
  const peerText = measure.peerMedian === null || measure.measured === 0
    ? 'Peer: no data'
    : `${measure.measured === 1 ? 'Peer' : 'Peers\' median'}: ${formatPeerValue(measure.peerMedian, measure.unit)}`;
  // A peer without the data shows on the cell, never silently dropped: how many were measured, and any left out.
  const shown = peerText
    + (measure.measured < peerCount ? ` · ${measure.measured} of ${plural(peerCount, 'peer')}` : '')
    + (measure.excluded.length ? ` · ${measure.excluded.length} left out` : '');
  return <li data-measure={measure.key} className="min-w-0 rounded-md bg-muted/30 p-3">
    <p className="text-xs text-muted-foreground">{measure.label}</p>
    <p className="text-base font-semibold tabular-nums text-foreground">{reading.text}</p>
    {reading.marker === null && <p className="text-xs text-muted-foreground">{reading.detail}{/* caption-ok: the dash's reason */}</p>}
    <button
      type="button"
      onClick={onOpenMeasure}
      className={`-ml-1 min-h-[44px] rounded-md px-1 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${ROWS_LINK}`}
      aria-label={`${measure.label}: ${peerText}. ${measure.measured} of ${peerCount} peers measured${measure.excluded.length ? `, ${measure.excluded.length} left out` : ''}. Open every role's value and rows`}
    >{shown}</button>
  </li>;
}

const TONE_TEXT: Record<PeerVerdict['tone'], string> = { good: 'text-success', bad: 'text-warning', neutral: 'text-foreground' };
const TONE_DOT: Record<PeerVerdict['tone'], string> = { good: 'bg-success', bad: 'bg-warning', neutral: 'bg-foreground' };

function MeasureRow({ measure, peerCount, onOpenMeasure }: {
  measure: PeerMeasure;
  peerCount: number;
  onOpenMeasure: () => void;
}) {
  const { roleValue, marker, text: roleText, detail: roleDetail } = roleReading(measure);
  const { peerMedian, peerLow, peerHigh, unit } = measure;
  const verdict = peerMeasureVerdict(measure);
  const tone = verdict?.tone ?? 'neutral';
  // Too few peers measured for a range: the range line under it says so, once.
  const verdictText = verdict?.text === 'Too few peers' ? null : verdict?.text;
  // Rates on 0–100%; counts and days from 0 to a quarter past the furthest of
  // this role and the peers' upper range, so one far-off peer cannot squeeze the band.
  const top = unit === 'percent' ? 1 : Math.max(marker ?? 0, peerHigh ?? peerMedian ?? 0, peerMedian ?? 0) * 1.25;
  const at = (value: number) => `${top > 0 ? Math.min(100, value / top * 100) : 0}%`;
  const range = peerLow !== null && peerHigh !== null ? `Typical ${formatPeerRange(peerLow, peerHigh, unit)}` : peerMedian !== null ? `Median ${formatPeerValue(peerMedian, unit)}` : 'No peer data';
  const excluded = measure.excluded.length;
  const zones = hasZones(measure);
  const betterSide = measure.better === 'lower' ? '; lower is better' : measure.better === 'higher' ? '; higher is better' : '';
  const rangeLabel = `${measure.label}: ${range}. ${measure.measured} of ${peerCount} peers measured${excluded ? `, ${excluded} left out` : ''}. Open every role's value and rows`;

  // Nothing on either side: one muted line with this role's reason and the peers' side (none measured, any left out), which still opens every role.
  if (marker === null && peerMedian === null) return <li data-measure={measure.key} className="py-1">
    <button type="button" onClick={onOpenMeasure} aria-label={rangeLabel} className="-ml-2 min-h-[44px] rounded-md px-2 text-left text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
      {measure.label} · {roleDetail} · {range} · {measure.measured} of {plural(peerCount, 'peer')}
      {excluded ? ` · ${excluded} left out` : ''}
    </button>
  </li>;

  return <li data-measure={measure.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 py-3 xl:gap-y-0 xl:grid-cols-[minmax(0,11rem)_minmax(0,10rem)_minmax(8rem,1fr)_minmax(0,16rem)]">
    {/* Below xl (a phone, a tablet, a narrow window): label and verdict, then value, bar, range. From xl: one line, the verdict over its range at the end. */}
    <p className="text-sm font-medium text-foreground xl:col-start-1 xl:row-span-2 xl:row-start-1">{measure.label}</p>
    <p data-verdict className={`text-right text-sm font-medium xl:col-start-4 xl:row-start-1 xl:self-end ${TONE_TEXT[tone]}`}>{verdictText}</p>
    <div className="col-span-2 min-w-0 xl:col-span-1 xl:col-start-2 xl:row-span-2 xl:row-start-1">
      <p className="text-base font-semibold tabular-nums text-foreground">{roleText}</p>
      <p className="text-xs text-muted-foreground">{roleDetail}</p>
    </div>
    <div className="col-span-2 py-1 xl:col-span-1 xl:col-start-3 xl:row-span-2 xl:row-start-1" role="img" aria-label={`${measure.label}: this role ${roleText}; ${range.toLowerCase()} across ${measure.measured} peers measured${betterSide}`}>
      <div className="relative h-4">
        <span className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-muted" />
        {/* Past the middle half: green on the better side, amber on the worse. */}
        {zones && peerLow !== null && peerHigh !== null && <>
          <span data-zone={measure.better === 'lower' ? 'better' : 'worse'} className={`absolute top-1/2 h-1.5 -translate-y-1/2 rounded-l-full ${measure.better === 'lower' ? 'bg-success/50' : 'bg-warning/50'}`} style={{ left: 0, width: at(peerLow) }} />
          <span data-zone={measure.better === 'higher' ? 'better' : 'worse'} className={`absolute top-1/2 h-1.5 -translate-y-1/2 rounded-r-full ${measure.better === 'higher' ? 'bg-success/50' : 'bg-warning/50'}`} style={{ left: at(peerHigh), right: 0 }} />
        </>}
        {peerLow !== null && peerHigh !== null && <span data-peer-band className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-muted-foreground/35" style={{ left: at(peerLow), width: `calc(${at(peerHigh)} - ${at(peerLow)})` }} />}
        {peerMedian !== null && <span data-peer-median className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-muted-foreground" style={{ left: at(peerMedian) }} />}
        {marker !== null && <span data-role-dot className={`absolute top-1/2 block h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-card ${roleValue !== null ? TONE_DOT[tone] : `border-2 bg-card ${tone === 'bad' ? 'border-warning' : 'border-foreground'}`}`} style={{ left: at(marker) }} />}
      </div>
    </div>
    <div className="col-span-2 min-w-0 xl:col-span-1 xl:col-start-4 xl:row-start-2 xl:self-start xl:text-right">
      <button
        type="button"
        onClick={onOpenMeasure}
        className={`-ml-2 min-h-[44px] rounded-md px-2 text-left text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 xl:-mr-2 xl:ml-0 xl:min-h-0 xl:py-0.5 xl:text-right ${ROWS_LINK}`}
        aria-label={rangeLabel}
      >
        {range} · {measure.measured} of {plural(peerCount, 'peer')}
        {excluded ? ` · ${excluded} left out` : ''}
      </button>
    </div>
  </li>;
}

export default RolePeerComparison;
