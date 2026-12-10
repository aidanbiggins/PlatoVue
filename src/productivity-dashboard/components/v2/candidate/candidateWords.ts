// The candidate page's words: an outcome, an offer's state and a day, said
// the way the rest of the app says them (the role page's outcomes, the Offers
// page's states). A stage is said by the shared stageWord (../stageWords), so
// the header, the timeline and the to-do rows name it the same way. The
// company rejects; the candidate withdraws, or declines an offer.

import { format } from 'date-fns';
import type { CandidateOutcomeKind } from '../../../services/roleInterviewsService';
import type { OfferStatus } from '../../../services/candidateStoryService';
import { NA } from '../format';

/** How a closed application ended, as a word; null for one still open. */
export const OUTCOME_WORD: Partial<Record<CandidateOutcomeKind, string>> = {
  hired: 'Hired',
  declined: 'Declined the offer',
  rejected: 'Rejected',
  withdrew: 'Withdrew',
  transferred: 'Moved to another role',
};

export const OFFER_WORD: Record<OfferStatus, string> = {
  out: 'Offer out',
  accepted: 'Accepted',
  declined: 'Declined',
  closed: 'Closed, no decision',
  notSent: 'At Offer, nothing sent',
};

/** "Sep 2, 2026", or the dash for a date not recorded. */
export const dayText = (date: Date | null | undefined): string => (date && Number.isFinite(date.getTime()) ? format(date, 'MMM d, yyyy') : NA);

/** "3 days", "1 day". */
export const dayCount = (days: number): string => `${days.toLocaleString()} ${Math.abs(days) === 1 ? 'day' : 'days'}`;

/** The page's own name, for "Back to Candidate" on the pages its links open: never the candidate's name. */
export const CANDIDATE_PAGE_FROM = 'Candidate';
