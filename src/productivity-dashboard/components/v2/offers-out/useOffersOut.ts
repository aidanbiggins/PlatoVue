/**
 * Offers out: every offer extended and still waiting on the candidate, by the
 * one rule the Pending offers tile, the phone's Offers out list and Claude's
 * get_offers share (isOutstandingOffer), over the rows the page has already
 * scoped. Each one comes with what it is chased with: the role and its
 * owners, how long it has been out, when it lapses, who is behind it on the
 * role, and the chance it is accepted (the Expected from offers weights).
 *
 * The date range does not apply: an offer still out counts whenever it was
 * extended. Command Center and the Offers page pass the same scoped rows, so
 * both list the same offers as the tile and the phone.
 */

import { useCallback, useMemo } from 'react';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useEvidence } from '../evidence';
import { evidenceLookup, evidenceRowOf, evidenceSection } from '../../../services/evidenceRows';
import { buildOutstandingOfferRows, compareOutstanding, hasLapsed, isInOfferStageNotSent, isOutstandingOffer } from '../../../services/outstandingOffersService';
import { buildOpenReqInventory } from '../../../services/openReqStatusService';
import { computeExpectedHires, type ExpectedHiresResult, type PerOfferPrediction } from '../../../services/expectedHiresService';
import { hiringRequisitions } from '../../../services/requisitionPurpose';
import { getCandidateRecruiterId } from '../../../services/enrichment/selectors';
import { trackEvent } from '../../../services/analyticsService';
import { PRODUCTIVITY_COPY } from '../activity/productivityHelp';
import type { Candidate } from '../../../types/entities';
import type { EvidenceRow } from '../../../types/evidence';

export interface OffersOut {
  /** Soonest to lapse first, then the longest out. */
  pending: Candidate[];
  /** The same offers, in the same order, as rows with their facts. Openings are left unsettled here; the drawer settles them. */
  rows: EvidenceRow[];
  /** Past their expiry with no decision recorded. */
  lapsed: Candidate[];
  /** Each offer's accept probability, by candidate id. */
  odds: Map<string, PerOfferPrediction>;
  expected: ExpectedHiresResult;
  /** The Outstanding offers drawer: every offer out, or the ones given. */
  open: (which?: Candidate[], title?: string) => void;
  /**
   * Active candidates in the Offer stage with nothing sent: the offers being
   * prepared, by the rule the Productivity page and the phone share
   * (isInOfferStageNotSent), over this page's scope. Longest at Offer first
   * (the drawer opens newest first, as every people list does). Not offers
   * out: they join Pending offers once Greenhouse has a sent date on the offer.
   */
  preparing: Candidate[];
  /** The In the Offer stage, nothing sent drawer, as Productivity opens it. */
  openPreparing: () => void;
  /**
   * Each offer's owners by candidate id, for linking the names its row shows:
   * the recruiter credited with it (getCandidateRecruiterId, the rule its
   * recruiter name comes from) and the role's hiring manager.
   */
  owners?: Map<string, OfferOwners>;
}

/** The people an offer row names: the credited recruiter and the role's hiring manager. */
export interface OfferOwners {
  recruiterId: string | null;
  hmId: string | null;
}

/**
 * @param scoped the page's rows in the master filters (Command Center's
 *   filteredCandidates, useHireTotals' scopedCandidates).
 * @param expected the page's own Expected from offers result, when it has one, so it is not computed twice.
 * @param atOffer the scoped rows to find the people at Offer with nothing sent
 *   in, when `scoped` holds only rows with an offer or a hire (the Offers
 *   page); `scoped` itself otherwise.
 */
export function useOffersOut(scoped: Candidate[], expected?: ExpectedHiresResult, atOffer?: Candidate[]): OffersOut {
  const { state } = useDashboard();
  const store = state.dataStore;
  const { openEvidence } = useEvidence();

  const pending = useMemo(() => scoped.filter(isOutstandingOffer).sort(compareOutstanding), [scoped]);
  const lapsed = useMemo(() => {
    const today = new Date();
    return pending.filter(c => hasLapsed(c, today));
  }, [pending]);
  const mapping = store.config.stageMapping;
  const preparing = useMemo(() => {
    // An undated entry is never the longest waiting: it goes last.
    const byEntry = (a: Candidate, b: Candidate) => {
      const x = a.current_stage_entered_at;
      const y = b.current_stage_entered_at;
      if (x && y) return x.getTime() - y.getTime();
      return x ? -1 : y ? 1 : 0;
    };
    return (atOffer ?? scoped).filter(c => isInOfferStageNotSent(c, mapping))
      .sort((a, b) => byEntry(a, b) || a.candidate_id.localeCompare(b.candidate_id));
  }, [atOffer, scoped, mapping]);
  const lookup = useMemo(() => evidenceLookup(store.requisitions, store.users), [store.requisitions, store.users]);

  // Backups are counted from everyone on the same roles, not only the scoped
  // rows. Keyed by the offers, not the array: a filter change that leaves the
  // same offers out (Command Center stays mounted behind other pages) does no work.
  const pendingKey = pending.map(c => `${c.candidate_id}|${c.req_id}`).join(',');
  const rows = useMemo(() => {
    const reqIds = new Set(pending.map(c => c.req_id));
    return buildOutstandingOfferRows({
      pending,
      allCandidates: store.candidates.filter(c => reqIds.has(c.req_id)),
      requisitions: store.requisitions,
      lookup,
      mapping: store.config.stageMapping,
      openings: new Map(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by pendingKey; pending is read from the same render
  }, [pendingKey, store.candidates, store.requisitions, store.config.stageMapping, lookup]);

  const owners = useMemo(() => new Map<string, OfferOwners>(pending.map(c => {
    const req = lookup.reqById.get(c.req_id);
    // The same id evidenceRowOf names the row's recruiter from.
    const recruiterId = req ? getCandidateRecruiterId(c, req) : (c.attributed_recruiter_id ?? c.credited_to_id ?? null);
    return [c.candidate_id, { recruiterId, hmId: req?.hiring_manager_id ?? null }];
  })), [pending, lookup]);

  const result = useMemo(
    () => expected ?? computeExpectedHires(hiringRequisitions(store.requisitions, store.config), scoped, store.candidates),
    [expected, store.requisitions, store.config, scoped, store.candidates],
  );
  const odds = useMemo(() => new Map(result.perOffer.map(p => [p.candidateId, p])), [result.perOffer]);

  const open = useCallback((which: Candidate[] = pending, title = 'Outstanding offers') => {
    const reqIds = new Set(which.map(c => c.req_id));
    const openings = new Map(
      buildOpenReqInventory(store.requisitions.filter(req => reqIds.has(req.req_id)), store.candidates, store.events, store.config, new Date())
        .map(row => [row.req.req_id, row.remaining] as const),
    );
    const drawerRows = buildOutstandingOfferRows({
      pending: which,
      allCandidates: store.candidates,
      requisitions: store.requisitions,
      lookup,
      mapping: store.config.stageMapping,
      openings,
    });
    openEvidence({
      title,
      description: `${drawerRows.length.toLocaleString()} waiting on a candidate decision. `
        + 'Offers extended and not yet accepted or declined, soonest to lapse first. Start and expiry are the latest sent offer\'s; backups are other active candidates at Final and other offers out on the same role.',
      sections: [evidenceSection('outstanding', 'Outstanding offers', drawerRows, 'Offer out', 'outstandingOffer')],
      note: 'An expiry in the past means the offer lapsed without a recorded decision; chase it or close it in Greenhouse.',
    });
    trackEvent('drill_down', { type: 'outstanding_offers' });
  }, [pending, store.requisitions, store.candidates, store.events, store.config, lookup, openEvidence]);

  const openPreparing = useCallback(() => {
    openEvidence({
      title: 'In the Offer stage, nothing sent',
      description: `${preparing.length.toLocaleString()} active ${preparing.length === 1 ? 'candidate' : 'candidates'} in the Offer stage with no offer extended or accepted, as of today.`,
      sections: [evidenceSection('notSent', 'In the Offer stage, nothing sent', preparing.map(c => evidenceRowOf(c, lookup, { at: c.current_stage_entered_at ?? null })), 'Entered on')],
      note: `${PRODUCTIVITY_COPY.offersTip} Each one joins Offers out once the offer has a sent date in Greenhouse.`,
    });
    trackEvent('drill_down', { type: 'offer_stage_not_sent' });
  }, [preparing, lookup, openEvidence]);

  return { pending, rows, lapsed, odds, expected: result, open, preparing, openPreparing, owners };
}
