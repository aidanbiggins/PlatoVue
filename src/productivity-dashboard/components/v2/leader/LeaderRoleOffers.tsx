/**
 * A Leader View role's offer step, under its status: each offer out (who,
 * when it went out, when it lapses) and anyone at the Offer stage with
 * nothing sent, in the role page's words and tones (RoleOutcomeCallout).
 * Each line opens the offer's rows; the name opens the candidate's page.
 * The signed-in page only: a shared pack carries no offer lines.
 */
import React from 'react';
import type { LeaderRoleOffer, LeaderRoleRow } from '../../../services/leaderViewService';
import { CandidateLine, SepAfter, atOfferText, expiryParts, outText } from '../role-page/RoleOutcomeCallout';
import { LEADER_VIEW_LINK_FROM as LINK_FROM } from './LeaderCharts';

export function LeaderRoleOffers({ row, today, onOpen }: {
  row: LeaderRoleRow;
  /** The pack's as-of day, the day its counts are taken on. */
  today: Date;
  onOpen: (row: LeaderRoleRow, offer: LeaderRoleOffer) => void;
}) {
  const offers = row.offers ?? [];
  if (!offers.length) return null;
  return (
    // A line opens its own rows, never the role's: its click stops here.
    <ul
      aria-label={`Offers on ${row.title}`}
      // As wide as the status reason above it, so the column (and the table) keeps its width.
      className="mt-1.5 space-y-0.5 rounded-md bg-muted/30 font-normal md:w-60"
      style={{ borderLeftWidth: '4px', borderLeftStyle: 'solid', borderLeftColor: 'hsl(var(--info))' }}
      onClick={event => event.stopPropagation()}
    >
      {offers.map(offer => {
        if (offer.kind === 'notSent') {
          const since = atOfferText(offer.enteredAt, today);
          return (
            <li key={offer.candidateId}>
              <CandidateLine
                lead={<span className="font-semibold">At Offer, nothing sent</span>}
                leadLabel={`At Offer, nothing sent, ${since}`}
                candidateId={offer.candidateId}
                from={LINK_FROM}
                onOpen={() => onOpen(row, offer)}
              >
                <span className="tabular-nums text-muted-foreground">{since}</span>
              </CandidateLine>
            </li>
          );
        }
        const out = outText(offer.extendedAt, today);
        const expiry = expiryParts(offer.expiresAt, today);
        return (
          <li key={offer.candidateId}>
            <CandidateLine
              lead={<span className="font-semibold">Offer out</span>}
              leadLabel={`Offer out, ${out}, ${expiry.text}`}
              candidateId={offer.candidateId}
              from={LINK_FROM}
              onOpen={() => onOpen(row, offer)}
            >
              <SepAfter><span className="tabular-nums text-muted-foreground">{out}</span></SepAfter>
              <span className={`tabular-nums ${expiry.className}`}>{expiry.text}</span>
            </CandidateLine>
          </li>
        );
      })}
    </ul>
  );
}
