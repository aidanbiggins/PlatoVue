/**
 * One application's offer, by the Offers rules (services/candidateStoryService
 * offerFacts over offerOutcomeOf and outstandingOffersService): its state,
 * when it was sent, how long it has been out, when it lapses, when it was
 * decided and the start date it carries. An offer out opens the same row the
 * Offers out list opens; any other offer opens its row with its outcome. Pay
 * shows only to a member allowed to see it (offer pay hidden is blanked at
 * the store, and said here rather than read as "not recorded").
 */
import React from 'react';
import { useEvidence } from '../evidence';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { Badge, type ControlTone } from '../../common/controls';
import { NA } from '../format';
import { CANDIDATE_PANEL_HELP } from '../../../help/pageHelp/entities';
import { evidenceRowOf, evidenceSection, type EvidenceLookup } from '../../../services/evidenceRows';
import { buildOutstandingOfferRows } from '../../../services/outstandingOffersService';
import { formatAmount } from '../../../services/offerAnalysisService';
import type { OfferFacts, OfferStatus } from '../../../services/candidateStoryService';
import type { Candidate, Requisition } from '../../../types/entities';
import type { StageMappingConfig } from '../../../types/config';
import { OFFER_WORD, dayCount, dayText } from './candidateWords';

const TONE: Record<OfferStatus, ControlTone> = { out: 'info', accepted: 'success', declined: 'warning', closed: 'neutral', notSent: 'warning' };
const RESOLVED_WORD: Partial<Record<OfferStatus, string>> = { accepted: 'Accepted on', declined: 'Declined on', closed: 'Closed on' };

export interface CandidateOfferPanelProps {
  candidate: Candidate;
  offer: OfferFacts;
  /** The member may not see offer pay. */
  hidePay: boolean;
  lookup: EvidenceLookup;
  requisitions: Requisition[];
  /** The applications on the same role (for the people behind an offer out). */
  roleCandidates: () => Candidate[];
  mapping: StageMappingConfig;
  /** Openings the role still has, as Open Req Status settles them; null when not settled. */
  openings: number | null;
}

export function CandidateOfferPanel({ candidate, offer, hidePay, lookup, requisitions, roleCandidates, mapping, openings }: CandidateOfferPanelProps) {
  const { openEvidence } = useEvidence();
  const open = () => {
    if (offer.status === 'out') {
      const rows = buildOutstandingOfferRows({ pending: [candidate], allCandidates: roleCandidates(), requisitions, lookup, mapping, openings: new Map([[candidate.req_id, openings]]) });
      openEvidence({
        title: 'Offer out',
        description: 'Sent and waiting on the candidate: when it went out, the start date it proposes, when it lapses, and who else is close on the role.',
        sections: [evidenceSection('offer-out', 'Offer out', rows, 'Offer out', 'outstandingOffer')],
      });
      return;
    }
    const outcome = offer.status === 'accepted' || offer.status === 'declined' || offer.status === 'closed' ? offer.status : undefined;
    openEvidence({
      title: OFFER_WORD[offer.status],
      description: offer.status === 'notSent'
        ? 'The application is in the Offer stage and no offer has gone out.'
        : 'The offer on this application and what happened to it, as the ATS recorded it.',
      sections: [evidenceSection('offer', OFFER_WORD[offer.status], [{ ...evidenceRowOf(candidate, lookup, { at: offer.sentAt }), ...(outcome ? { offerOutcome: outcome } : {}) }], 'Offer sent', outcome ? 'offer' : 'people')],
    });
  };

  const button = (content: React.ReactNode, aria: string) => (
    <button
      type="button"
      onClick={open}
      aria-label={aria}
      className="-mx-1 inline-flex min-h-[44px] items-center rounded-md px-1 text-left tabular-nums outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0"
    >
      {content}
    </button>
  );
  const expiry = offer.daysToExpiry;
  const expiryTone = expiry === null ? 'text-foreground' : expiry < 0 ? 'text-destructive' : expiry <= 3 ? 'text-warning' : 'text-foreground';
  const facts: Array<{ label: string; value: React.ReactNode }> = [
    { label: 'Status', value: button(<Badge tone={TONE[offer.status]}>{OFFER_WORD[offer.status]}</Badge>, `${OFFER_WORD[offer.status]}. Open the offer`) },
  ];
  if (offer.status !== 'notSent') facts.push({ label: 'Sent', value: <span className="tabular-nums">{dayText(offer.sentAt)}</span> });
  if (offer.status === 'out') {
    facts.push({
      label: 'Out for',
      value: offer.daysOut === null ? NA : button(
        offer.daysOut < 0 ? `dated in ${dayCount(-offer.daysOut)}` : offer.daysOut === 0 ? 'Sent today' : dayCount(offer.daysOut),
        `Out for ${offer.daysOut === null ? 'unknown' : dayCount(offer.daysOut)}. Open the offer`,
      ),
    });
    facts.push({
      label: 'Expires',
      value: offer.expiresAt ? button(
        <span className={expiryTone}>{dayText(offer.expiresAt)} · {expiry === null ? NA : expiry < 0 ? `lapsed ${dayCount(-expiry)} ago` : expiry === 0 ? 'today' : `in ${dayCount(expiry)}`}</span>,
        `Expires ${dayText(offer.expiresAt)}. Open the offer`,
      ) : <span className="text-muted-foreground">{NA} not recorded</span>,
    });
  }
  const resolved = RESOLVED_WORD[offer.status];
  if (resolved) facts.push({ label: resolved, value: <span className="tabular-nums">{offer.resolvedAt ? dayText(offer.resolvedAt) : <span className="text-muted-foreground">{NA} not recorded</span>}</span> });
  if (offer.status !== 'notSent') facts.push({ label: 'Start date', value: offer.plannedStart ? <span className="tabular-nums">{dayText(offer.plannedStart)}</span> : <span className="text-muted-foreground">{NA} not on the offer</span> });

  const terms = offer.status === 'notSent' ? [] : offerTerms(candidate);
  return (
    <section className="glass-panel p-4" aria-label="Offer">
      <SectionHeaderV2 title="Offer" help={CANDIDATE_PANEL_HELP.offer} />
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {facts.map(fact => (
          <div key={fact.label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{fact.label}</dt>
            <dd className="mt-0.5 text-foreground">{fact.value}</dd>
          </div>
        ))}
        {offer.status !== 'notSent' && (hidePay
          ? (
            <div className="min-w-0">
              <dt className="text-xs text-muted-foreground">Terms</dt>
              <dd className="mt-0.5 text-muted-foreground">Hidden for your account</dd>
            </div>
          )
          : terms.map(term => (
            <div key={term.label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{term.label}</dt>
              <dd className="mt-0.5 tabular-nums text-foreground">{term.value}</dd>
            </div>
          )))}
      </dl>
    </section>
  );
}

/** The terms the ATS recorded on the latest offer; a term it did not record is left out, never shown as none. */
function offerTerms(c: Candidate): Array<{ label: string; value: string }> {
  const terms: Array<{ label: string; value: string }> = [];
  if (c.offer_base_salary != null) terms.push({ label: 'Base pay', value: formatAmount(c.offer_base_salary, c.offer_currency ?? null) });
  if (c.offer_equity_type || c.offer_equity_amount != null) {
    terms.push({ label: 'Equity', value: [c.offer_equity_type, c.offer_equity_amount != null ? c.offer_equity_amount.toLocaleString() : null].filter(Boolean).join(' · ') });
  }
  if (c.offer_sign_on_bonus != null || c.offer_sign_on_bonus_amount != null) {
    const amount = c.offer_sign_on_bonus_amount != null ? formatAmount(c.offer_sign_on_bonus_amount, c.offer_sign_on_bonus_currency ?? c.offer_currency ?? null) : null;
    terms.push({ label: 'Sign-on bonus', value: amount ?? (c.offer_sign_on_bonus ? 'Yes' : 'No') });
  }
  return terms;
}

export default CandidateOfferPanel;
