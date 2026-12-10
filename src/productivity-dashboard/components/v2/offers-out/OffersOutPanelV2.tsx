// Offers out — Command Center's panel for the offers waiting on a candidate,
// right under Hires: an offer out is the next hire if it is closed. Two
// figures (how many are out, and the hires they are worth on history), then
// the offers themselves, soonest to lapse first, then the people at the Offer
// stage whose offer is not sent yet. Props-only.

import React from 'react';
import { ArrowRight, Handshake } from 'lucide-react';
import { Button } from '../../common/controls';
import { CommandCenterSectionHeader } from '../CommandCenterSectionHeader';
import { KPICardV2 } from '../KPICardV2';
import { MobileKpiGrid } from '../MobileKpiGrid';
import { AnimatedEntry } from '../AnimatedEntry';
import { OffersOutTable } from './OffersOutTable';
import type { OffersOut } from './useOffersOut';
import type { ForecastEvidence } from '../../../services/expectedHiresService';
import { NA } from '../format';
import { OFFERS_OUT_HELP } from '../../../help/pageHelp/reports';

/** Offers listed on Command Center; the rest are one click away. */
export const OFFERS_OUT_SHOWN = 5;

interface OffersOutPanelV2Props {
  offers: Pick<OffersOut, 'pending' | 'rows' | 'odds' | 'open' | 'preparing' | 'openPreparing' | 'owners'>;
  expectedHires: number;
  /** What stands behind the expected-hires figure: how many offers were scored, on what, and how many could not be. */
  evidence: ForecastEvidence;
  onEvidenceClick: () => void;
  /** The Offers page. */
  onViewOffers: () => void;
  computing?: boolean;
}

// The line under Expected from offers, only when it changes how the number
// reads: an offer with no qualifying history is unestimated and adds nothing.
// How the rest were weighted is in the tile's help and its drawer.
function describeExpected(e: ForecastEvidence): string | undefined {
  if (e.pending === 0) return 'No offers out';
  if (e.unestimated === e.pending) return 'None estimated: too few decided offers';
  if (e.unestimated > 0) return `${e.unestimated} of ${e.pending} not estimated`;
  return undefined;
}

// The evidence tile's second line: where the weights came from.
function describeEvidence(e: ForecastEvidence): string {
  if (e.pending === 0) return 'No pending offers to score';
  const parts: string[] = [];
  if (e.specific > 0) parts.push(`${e.specific} on HM, role or recruiter history`);
  if (e.general > 0) parts.push(`${e.general} on the region or org-wide rate`);
  if (e.unestimated > 0) parts.push(`${e.unestimated} unestimated`);
  return parts.join(' · ');
}

/**
 * The people at the Offer stage with nothing sent: offers being prepared,
 * which PlatoVue records only once they are sent (the panel's help says so).
 * Nothing when there are none.
 */
export function OffersPreparingLine({ count, onOpen, className = '' }: { count: number; onOpen: () => void; className?: string }) {
  if (count === 0) return null;
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-0.5 px-1 ${className}`} data-testid="offers-preparing">
      <Button variant="link" size="md" className="px-0" onClick={onOpen}>
        {count.toLocaleString()} {count === 1 ? 'candidate' : 'candidates'} at Offer, nothing sent yet<ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Button>
    </div>
  );
}

export function OffersOutPanelV2({ offers, expectedHires, evidence, onEvidenceClick, onViewOffers, computing }: OffersOutPanelV2Props) {
  const count = offers.pending.length;
  // Expected hires is a fractional expectation, not a count — one decimal is
  // the value, not formatting noise.
  const expectedDisplay = count === 0 ? NA : expectedHires.toFixed(1);
  const byId = new Map(offers.pending.map(c => [c.candidate_id, c]));

  return (
    <AnimatedEntry><section data-testid="offers-out-panel">
      <CommandCenterSectionHeader
        icon={Handshake}
        title="Offers out"
        helpLabel="About offers out"
        help={<>
          <p>{OFFERS_OUT_HELP.list}</p>
          <p className="mt-2">{OFFERS_OUT_HELP.sent}</p>
        </>}
        link={{ label: 'Offers', onClick: onViewOffers }}
      />
      <MobileKpiGrid mobileVisible={2} desktopCols="md:grid-cols-2 md:gap-4">
        <KPICardV2
          label="Pending offers"
          value={count}
          // Every offer still out, whatever its offer date: the date range does
          // not apply, so this is not the in-range pending count on Offers.
          subtitle="Any offer date"
          helpText="Offers extended and not yet accepted or declined by the candidate. An application closed without a decision on the offer (the company rejected it or moved the person, or the candidate left undated) is not waiting on anyone, and is not counted. The date range does not apply: every offer still out counts, whenever it was extended."
          onClick={() => offers.open()}
        />
        <KPICardV2
          label="Expected from offers"
          value={expectedDisplay}
          subtitle={describeExpected(evidence)}
          helpText={`Sum of each pending offer × the accept rate of the most specific history with at least five decided offers behind it. An offer with no such history is unestimated and adds nothing. ${describeEvidence(evidence)}; ${evidence.overallSampleSize.toLocaleString()} decided offers stand behind the org-wide rate.`}
          onClick={onEvidenceClick}
        />
      </MobileKpiGrid>
      {count > 0 && (
        <div className="glass-panel mt-3 min-w-0 p-2 md:mt-4 md:p-3">
          <OffersOutTable
            rows={offers.rows}
            odds={offers.odds}
            limit={OFFERS_OUT_SHOWN}
            onSeeAll={() => offers.open()}
            onOpenOffer={id => { const c = byId.get(id); if (c) offers.open([c], 'Outstanding offer'); }}
            loading={computing}
            owners={offers.owners}
            from="Command Center"
          />
        </div>
      )}
      <OffersPreparingLine count={offers.preparing.length} onOpen={offers.openPreparing} className="mt-2 md:mt-3" />
    </section></AnimatedEntry>
  );
}
