/**
 * The role's outcome, first thing under its header: every accepted offer
 * with its start date, how many openings are filled, and the offers still
 * out, each with how long it has been out and when it lapses, then anyone
 * at the Offer stage with nothing sent, listed apart (an offer counts once it
 * has a sent date), those the page passes: the role page passes the ones its
 * Needs a move panel does not list, so none is said twice. Each line
 * opens its rows in the shared evidence drawer; the application named in it
 * opens the candidate's page instead, as it does everywhere else on the page.
 *
 * A start date is a calendar day (`startDayOf`), so a bare Greenhouse date is
 * never shown a day early west of UTC; a start date the ATS did not record
 * says so. Openings come from the ATS's opening records, as Open Req Status
 * settles them; when they are not settled the line says so rather than
 * counting. Day counts are calendar days (outstandingOffersService daysOut /
 * daysToExpiry), each beside its date; the tones are the Offers out table's
 * (lapsed red, three days or fewer amber). A role with no accepted offer, no
 * pending offer and no one at Offer with nothing sent renders nothing.
 *
 * Leader View's role rows show the same offer lines (LeaderRoleOffers), with
 * these words, tones and drawers.
 */
import React from 'react';
import { format } from 'date-fns';
import type { Candidate, Requisition, User } from '../../../types/entities';
import type { StageMappingConfig } from '../../../types/config';
import type { EvidenceRequest } from '../../../types/evidence';
import type { RoleAcceptedOffer, RoleOutcome, RolePendingOffer } from '../../../services/roleOutcomeService';
import { evidenceLookup, evidenceRowOf, evidenceRowsForIds, evidenceSection, type EvidenceLookup } from '../../../services/evidenceRows';
import { buildOutstandingOfferRows, daysOut, daysToExpiry } from '../../../services/outstandingOffersService';
import { calendarDaysOrNull } from '../../../../shared/calendarDays';
import { CandidateLabel, CandidateNamesScope } from '../common/CandidateLabel';
import { EntityLink } from '../common/EntityLink';
import { NA } from '../format';
import { useEvidence } from '../evidence';
import { useCompactPresentation } from '../../../contexts/CompactPresentationContext';

interface Props {
  req: Requisition;
  outcome: RoleOutcome;
  /** The loaded candidates (backups on the role are counted from them). */
  candidates: Candidate[];
  requisitions: Requisition[];
  users: User[];
  stageMapping: StageMappingConfig;
  today: Date;
  /** This role's applications at the Offer stage with nothing sent (isInOfferStageNotSent), longest there first. */
  notSent?: Candidate[];
}

/** "Mon Oct 19, 2026" */
export const startDayLabel = (d: Date) => format(d, 'EEE MMM d, yyyy');
/** "Oct 5", with the year when it is not this year's. */
const shortDay = (d: Date, today: Date) => format(d, d.getFullYear() === today.getFullYear() ? 'MMM d' : 'MMM d, yyyy');

/** One line: a 44px row on a phone, the line's own height from md up. */
const LINE_LAYOUT = 'flex min-h-[44px] w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md px-2 py-1.5 text-left text-sm text-foreground transition-colors hover:bg-muted/30 md:min-h-0 md:py-1';
const LINE = `${LINE_LAYOUT} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50`;
/** The lead of a line that names an application: the line's control for a keyboard or a screen reader. */
const LEAD = 'inline-flex min-h-[44px] items-center rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0';
export const SEP = <span className="text-muted-foreground" aria-hidden="true">·</span>;
/** A part and the "·" after it, kept together, so a wrapped line never starts with a dot. */
export function SepAfter({ children }: { children: React.ReactNode }) {
  return <span className="inline-flex min-w-0 max-w-full items-center gap-x-1.5">{children}{SEP}</span>;
}

const daysWord = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'day' : 'days'}`;

/** "extended Sep 30 · 5 days out", in the Offers out table's words. */
export function outText(extendedAt: Date | null, today: Date): string {
  if (!extendedAt) return 'extended date not recorded';
  const when = `extended ${shortDay(extendedAt, today)}`;
  const out = daysOut(extendedAt, today)!;
  // Dated ahead of today: not waiting yet, and worth a look.
  if (out < 0) return `${when} · dated in ${daysWord(-out)}`;
  return `${when} · ${out === 0 ? 'sent today' : `${daysWord(out)} out`}`;
}

/** "expires Oct 9 · in 4 days", or lapsed, or not recorded; toned as the Offers out table tones it. */
export function expiryParts(expiresAt: Date | null, today: Date): { text: string; className: string } {
  if (!expiresAt) return { text: 'no expiry recorded', className: 'text-muted-foreground' };
  const left = daysToExpiry(expiresAt, today)!;
  if (left < 0) return { text: `lapsed ${shortDay(expiresAt, today)} · ${daysWord(-left)} ago`, className: 'text-destructive' };
  if (left === 0) return { text: `expires today, ${shortDay(expiresAt, today)}`, className: 'text-warning' };
  return { text: `expires ${shortDay(expiresAt, today)} · in ${daysWord(left)}`, className: left <= 3 ? 'text-warning' : 'text-muted-foreground' };
}

/** "at Offer since Oct 20 · 5 days", or that the move into the stage was not recorded. */
export function atOfferText(enteredAt: Date | null | undefined, today: Date): string {
  const waited = calendarDaysOrNull(today, enteredAt);
  return enteredAt && waited !== null ? `at Offer since ${shortDay(enteredAt, today)} · ${daysWord(waited)}` : 'stage entry not recorded';
}

function acceptedParts(offer: RoleAcceptedOffer, today: Date): { lead: string; start: string; hired: string } {
  const lead = offer.greenhouse ? 'Offer accepted' : 'Hired';
  const start = offer.startDay
    ? `${offer.startsLater ? 'starts' : 'started'} ${startDayLabel(offer.startDay)}`
    : 'start date not recorded';
  const hiredVerb = offer.greenhouse ? 'marked hired' : 'hired';
  const hired = offer.hiredAt ? `${hiredVerb} ${shortDay(offer.hiredAt, today)}` : 'hire date not recorded';
  return { lead, start, hired };
}

/**
 * The drawer an "Offer out" line opens: the offer as the Offers out table
 * lists it. `openingsOpen` is the role's openings still open, null when the
 * ATS data does not settle them.
 */
export function offerOutEvidence({ title, reqId, candidate, candidates, requisitions, lookup, stageMapping, openingsOpen, compact }: {
  title: string;
  reqId: string;
  candidate: Candidate;
  candidates: Candidate[];
  requisitions: Requisition[];
  lookup: EvidenceLookup;
  stageMapping: StageMappingConfig;
  openingsOpen: number | null;
  compact: boolean;
}): EvidenceRequest {
  const rows = buildOutstandingOfferRows({
    pending: [candidate],
    allCandidates: candidates,
    requisitions,
    lookup,
    mapping: stageMapping,
    openings: new Map([[reqId, openingsOpen]]),
  });
  const extendedAt = candidate.offer_extended_at ?? null;
  return {
    title: `${title} · Offer out`,
    description: `An offer extended${extendedAt ? ` ${format(extendedAt, 'MMM d, yyyy')}` : ''} and not yet accepted or declined.${compact ? '' : ' Start and expiry are the latest sent offer\'s.'}`,
    sections: [evidenceSection('outstanding', 'Offer out', rows, 'Offer out', 'outstandingOffer')],
  };
}

/** The drawer an "At Offer, nothing sent" line opens, as Productivity and the Offers page open the same list (useOffersOut openPreparing). */
export function notSentEvidence(title: string, c: Candidate, lookup: EvidenceLookup, today: Date): EvidenceRequest {
  return {
    title: `${title} · At Offer, nothing sent`,
    description: `In the Offer stage with no offer extended or accepted, as of today. ${atOfferText(c.current_stage_entered_at, today)}.`,
    sections: [evidenceSection('notSent', 'In the Offer stage, nothing sent', [evidenceRowOf(c, lookup, { at: c.current_stage_entered_at ?? null })], 'Entered on')],
    note: 'An offer counts once it has a sent date in Greenhouse; this one then joins the offers out.',
  };
}

/**
 * A line that names an application. The whole line opens its rows (a click
 * anywhere on it, or the lead button from a keyboard, whose click reaches the
 * line's handler); the application's name opens the candidate's page, and
 * that click stops at the name (EntityLink). The name is outside any button,
 * so it can be a link at all.
 */
export function CandidateLine({ lead, leadLabel, candidateId, from, nameClassName, onOpen, children }: {
  lead: React.ReactNode;
  /** The lead button's name: the line's words without the application, which follows it. */
  leadLabel: string;
  candidateId: string;
  from: string;
  nameClassName?: string;
  onOpen: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className={`${LINE_LAYOUT} cursor-pointer`} onClick={onOpen}>
      <SepAfter><button type="button" className={LEAD} aria-label={leadLabel}>{lead}</button></SepAfter>
      <SepAfter><EntityLink kind="candidate" id={candidateId} from={from} className={nameClassName}><CandidateLabel candidateId={candidateId} link={false} /></EntityLink></SepAfter>
      {children}
    </div>
  );
}

export function RoleOutcomeCallout({ req, outcome, candidates, requisitions, users, stageMapping, today, notSent = [] }: Props) {
  const { openEvidence } = useEvidence();
  const compact = useCompactPresentation();
  const { accepted, pending, openings } = outcome;
  if (!accepted.length && !pending.length && !notSent.length) return null;

  const lookup = evidenceLookup(requisitions, users);
  const byId = new Map(candidates.map(c => [c.candidate_id, c]));
  const title = (req.req_title ?? '').trim() || 'This role';

  const openAccepted = (offer: RoleAcceptedOffer) => {
    const parts = acceptedParts(offer, today);
    const hiredHeader = offer.greenhouse ? 'Marked hired' : 'Hired on';
    const row = evidenceRowOf(offer.candidate, lookup, { at: offer.startDay ?? offer.hiredAt });
    openEvidence({
      title: `${title} · ${parts.lead}`,
      description: `${parts.lead}, ${parts.start}, ${parts.hired}.${offer.greenhouse && !compact ? ' On Greenhouse rows the hire is the offer acceptance, dated by when it was marked hired.' : ''}`,
      sections: [offer.startDay
        ? {
          ...evidenceSection('accepted', parts.lead, [{ ...row, measure: { value: offer.hiredAt ? offer.hiredAt.getTime() : null, text: offer.hiredAt ? format(offer.hiredAt, 'MMM d, yyyy') : NA } }], 'Starts on', 'hire'),
          measureHeader: hiredHeader,
        }
        : evidenceSection('accepted', parts.lead, [row], hiredHeader, 'hire')],
      note: offer.startDay ? undefined : 'The ATS recorded no start date on this offer, so none is shown.',
    });
  };

  const openOpenings = () => {
    if (!openings) return;
    const found = openings.filledCandidateIds.filter(id => byId.has(id));
    const missing = openings.filledCandidateIds.length - found.length;
    openEvidence({
      title: `${title} · Openings`,
      description: `${openings.filled} of ${openings.total} openings filled${openings.open ? `, ${openings.open} still open` : ''}${openings.closedUnfilled ? `, ${openings.closedUnfilled} closed without a hire` : ''}.${compact ? '' : ' These are the applications the ATS tied to a filled opening.'}`,
      sections: [evidenceSection('filled', 'Filled openings', evidenceRowsForIds(found, byId, lookup, c => c.hired_at ?? null), 'Marked hired', 'hire')],
      note: compact && !missing ? undefined : `Openings are requisition records, not people.${missing ? ` ${missing} filled ${missing === 1 ? 'opening names an application' : 'openings name applications'} not in the loaded data.` : ''}`,
    });
  };

  const openPending = (offer: RolePendingOffer) => openEvidence(offerOutEvidence({
    title,
    reqId: req.req_id,
    candidate: offer.candidate,
    candidates,
    requisitions,
    lookup,
    stageMapping,
    openingsOpen: openings ? openings.open : null,
    compact,
  }));

  const openNotSent = (c: Candidate) => openEvidence(notSentEvidence(title, c, lookup, today));

  const tone = accepted.length ? 'hsl(var(--success))' : 'hsl(var(--info))';
  const ids = [...[...accepted, ...pending].map(item => item.candidate.candidate_id), ...notSent.map(c => c.candidate_id)];

  return (
    <section aria-label="Role outcome" className="glass-panel p-2 sm:p-3" style={{ borderLeftWidth: '4px', borderLeftColor: tone }}>
      <CandidateNamesScope candidateIds={ids} notice={false}>
        <ul className="space-y-0.5">
          {accepted.map(offer => {
            const parts = acceptedParts(offer, today);
            return (
              <li key={offer.candidate.candidate_id}>
                <CandidateLine
                  lead={<span className="font-semibold text-success">{parts.lead}</span>}
                  leadLabel={`${parts.lead}, ${parts.start}, ${parts.hired}`}
                  candidateId={offer.candidate.candidate_id}
                  from={title}
                  nameClassName="font-medium"
                  onOpen={() => openAccepted(offer)}
                >
                  <SepAfter><span className={offer.startDay ? 'font-medium tabular-nums' : 'text-muted-foreground'}>{parts.start}</span></SepAfter>
                  <span className={offer.hiredAt ? 'tabular-nums text-muted-foreground' : 'text-muted-foreground'}>{parts.hired}</span>
                </CandidateLine>
              </li>
            );
          })}
          <li>
            {openings === null
              ? <p className="flex min-h-[44px] items-center px-2 text-sm text-muted-foreground md:min-h-0 md:py-1">Openings not settled in the ATS data for this role{/* caption-ok: state, the ATS has not settled this role's openings */}</p>
              : openings.total === 0
                ? <p className="flex min-h-[44px] items-center px-2 text-sm text-muted-foreground md:min-h-0 md:py-1">No openings recorded on this role</p>
                : (
                  <button type="button" className={LINE} onClick={openOpenings}>
                    <span className="tabular-nums">{openings.filled} of {openings.total} openings filled</span>
                    {openings.open > 0 && <>{SEP}<span className="tabular-nums text-muted-foreground">{openings.open} still open</span></>}
                    {openings.closedUnfilled > 0 && <>{SEP}<span className="tabular-nums text-muted-foreground">{openings.closedUnfilled} closed without a hire</span></>}
                  </button>
                )}
          </li>
          {pending.map(offer => {
            const expiry = expiryParts(offer.candidate.offer_expires_at ?? null, today);
            return (
              <li key={offer.candidate.candidate_id}>
                <CandidateLine
                  lead={<span className="font-semibold">Offer out</span>}
                  leadLabel={`Offer out, ${outText(offer.extendedAt, today)}, ${expiry.text}`}
                  candidateId={offer.candidate.candidate_id}
                  from={title}
                  onOpen={() => openPending(offer)}
                >
                  <SepAfter><span className="tabular-nums text-muted-foreground">{outText(offer.extendedAt, today)}</span></SepAfter>
                  <span className={`tabular-nums ${expiry.className}`}>{expiry.text}</span>
                </CandidateLine>
              </li>
            );
          })}
          {notSent.map(c => (
            <li key={c.candidate_id}>
              <CandidateLine
                lead={<span className="font-semibold">At Offer, nothing sent</span>}
                leadLabel={`At Offer, nothing sent, ${atOfferText(c.current_stage_entered_at, today)}`}
                candidateId={c.candidate_id}
                from={title}
                onOpen={() => openNotSent(c)}
              >
                <span className="tabular-nums text-muted-foreground">{atOfferText(c.current_stage_entered_at, today)}</span>
              </CandidateLine>
            </li>
          ))}
        </ul>
      </CandidateNamesScope>
    </section>
  );
}
