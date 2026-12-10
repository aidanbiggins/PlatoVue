/**
 * Results in the period: outcomes on every role where this person is a
 * hiring manager, in the master date range (useHmOutcomes). Hires by the
 * Command Center's rule, offers, the accept rate and time to fill by the
 * metrics engine's; each opens the rows it counted, in the drawers the
 * Overview and Recruiter pages open for the same numbers.
 */
import React, { useId, useMemo } from 'react';
import { useEvidence } from '../evidence';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { KPICardV2 } from '../KPICardV2';
import { MobileKpiGrid } from '../MobileKpiGrid';
import { NA } from '../format';
import { hiresTotalRequest } from '../hiresEvidence';
import { acceptRateEvidence, offersEvidence, timeToFillEvidence, type OutcomeEvidenceContext } from '../../../services/outcomeEvidence';
import type { EvidenceLookup } from '../../../services/evidenceRows';
import { HIRING_MANAGER_PANEL_HELP, HIRING_MANAGER_TILE_HELP } from '../../../help/pageHelp/entities';
import type { HmOutcomes } from './useHmOutcomes';

export interface HmResultsPanelProps {
  results: HmOutcomes;
  /** Their name as the page shows it (masked). */
  name: string;
  lookup: EvidenceLookup;
  /** "Aug 3 – Nov 1, 2026" */
  rangeLabel: string;
}

const NO_RANGE = 'No date range is set, so there is no period to count in.';

export function HmResultsPanel({ results, name, lookup, rangeLabel }: HmResultsPanelProps) {
  const titleId = useId();
  const { openEvidence } = useEvidence();
  const { hires, hiresCandidates, outcomes, candidates } = results;
  const ctx = useMemo<OutcomeEvidenceContext>(() => ({
    candidateById: new Map(candidates.map(c => [c.candidate_id, c])),
    lookup,
    rangeLabel,
    scope: `${name}'s roles`,
    subtitle: 'Hiring manager',
  }), [candidates, lookup, rangeLabel, name]);

  const rate = outcomes?.offerAcceptanceRate ?? null;
  const ttf = outcomes?.timeToFillMedian ?? null;
  // The rate's base in the Offers page's words, so 0% beside one offer reads as one decided offer.
  const ids = outcomes?.ids;
  const decidedLine = ids
    ? `${ids.acceptedOfferIds.length.toLocaleString()} of ${(ids.acceptedOfferIds.length + ids.declinedOfferIds.length).toLocaleString()} decided`
    : undefined;

  return (
    <section aria-labelledby={titleId} className="min-w-0">
      <SectionHeaderV2 title="Results in the period" titleId={titleId} help={HIRING_MANAGER_PANEL_HELP.results} />
      <MobileKpiGrid mobileVisible={4} desktopCols="md:grid-cols-4 md:gap-3">
        <KPICardV2
          label="Hires"
          helpText={HIRING_MANAGER_TILE_HELP.hires}
          value={hires ? hires.total.toLocaleString() : NA}
          subtitle={hires?.comparison ? `${hires.comparison.priorTotal.toLocaleString()} prior period` : undefined} // caption-ok: comparison figure
          onClick={hires ? () => openEvidence({ ...hiresTotalRequest(hires, hiresCandidates, lookup), subtitle: 'Hiring manager' }) : undefined}
          noEvidence={hires ? undefined : NO_RANGE}
        />
        <KPICardV2
          label="Offers"
          helpText={HIRING_MANAGER_TILE_HELP.offers}
          value={outcomes ? outcomes.offersExtended.toLocaleString() : NA}
          onClick={outcomes ? () => openEvidence(offersEvidence(outcomes.ids, ctx, 'Offers')) : undefined}
          noEvidence={outcomes ? undefined : NO_RANGE}
        />
        <KPICardV2
          label="Accept rate"
          helpText={HIRING_MANAGER_TILE_HELP.acceptRate}
          value={rate === null ? NA : `${Math.round(rate * 100)}%`}
          subtitle={outcomes && rate === null ? 'No decided offer in range' : rate !== null ? decidedLine : undefined} // caption-ok: the rate's base, or the reason for –
          onClick={outcomes ? () => openEvidence(acceptRateEvidence(outcomes.ids, ctx)) : undefined}
          noEvidence={outcomes ? undefined : NO_RANGE}
        />
        <KPICardV2
          label="Time to fill"
          helpText={HIRING_MANAGER_TILE_HELP.timeToFill}
          value={ttf === null ? NA : `${Math.round(ttf).toLocaleString()}d`}
          subtitle={outcomes && ttf === null ? 'No measurable hire in range' : outcomes ? `${outcomes.timeToFillSample.toLocaleString()} ${outcomes.timeToFillSample === 1 ? 'hire' : 'hires'} measured` : undefined} // caption-ok: the sample, or the reason for –
          onClick={outcomes ? () => openEvidence(timeToFillEvidence(outcomes.ids, ctx, 'Time to fill')) : undefined}
          noEvidence={outcomes ? undefined : NO_RANGE}
        />
      </MobileKpiGrid>
    </section>
  );
}
