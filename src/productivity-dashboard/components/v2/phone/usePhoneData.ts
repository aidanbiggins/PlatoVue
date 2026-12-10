// Everything the phone screens read, from builds the app already runs.
//
// - The whole workspace's brief (hooks/useEntityBrief, the one engine every
//   page of one thing uses): the Open Req build, narrowed to the master
//   filters, read into the candidate lists, the people and the roles
//   (services/phoneBriefService), with the metrics worker's owed scorecards.
// - Hires: the same complete ledger, scope and rule as Command Center's Hires
//   panel (buildHiringOutcomes over withHireHistory), so the two agree.
// - Offers out: the Command Center tile's rule (isOutstandingOffer).
//
// Command Center is not mounted on a phone's Today, so none of this runs
// twice; nothing here walks the store beyond the scoping Command Center does.

import { useMemo } from 'react';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useEntityBrief, type EntityScope } from '../../../hooks/useEntityBrief';
import type { PhoneBrief } from '../../../services/phoneBriefService';
import type { HiringOutcomes } from '../../../services/hiringOutcomesService';
import { useHireTotals } from '../../../hooks/useHireTotals';
import { compareOutstanding, isOutstandingOffer } from '../../../services/outstandingOffersService';
import { isReviewQueue } from '../../../services/requisitionPurpose';
import type { Candidate } from '../../../types/entities';
import type { OpenReqStatusBuild } from '../../../services/openReqBuild';
import type { OpenReqRow } from '../../../services/openReqStatusService';

export interface PhoneData {
  /** Null until the Open Req build has answered for these filters. */
  brief: PhoneBrief | null;
  build: OpenReqStatusBuild | null;
  /** The in-scope Open Req rows (review queues and paused roles included; the brief leaves them out where it should). */
  rows: OpenReqRow[] | null;
  cutoff: Date;
  /** True once the metrics worker has answered, so "no scorecards owed" is a claim the data can make. */
  scorecardsReady: boolean;
  hiringOutcomes: HiringOutcomes;
  /** The rows Hires counted from (the ledger merged in, scoped). */
  hiresCandidates: Candidate[];
  /** Offers extended and still pending, in scope, soonest to lapse first (no expiry last), as the offers drawer lists them. */
  pendingOffers: Candidate[];
  /** Openings still to fill on the open, unpaused hiring roles in scope (0 when there are none); null while the build is out. `known` of `roles` have a count. */
  openings: { total: number; known: number; roles: number } | null;
}

/** The phone's scope: the whole workspace, under the master filters. */
const WHOLE_WORKSPACE: EntityScope = { kind: 'all' };

export function usePhoneData(): PhoneData {
  const { state, storeWithReviewQueues } = useDashboard();
  const withQueues = storeWithReviewQueues ?? state.dataStore;

  // The Open Req build and the brief read from it, as every page of one thing reads them.
  const { brief, build, rows, cutoff, scorecardsReady } = useEntityBrief(WHOLE_WORKSPACE);

  // Hires and offers, scoped as Command Center scopes them.
  const totals = useHireTotals();
  // The master filters always carry a date range in the app.
  const hiringOutcomes = totals.hiringOutcomes!;
  const { hiresCandidates, scopedCandidates: filteredCandidates } = totals;
  const pendingOffers = useMemo(() => filteredCandidates.filter(isOutstandingOffer).sort(compareOutstanding), [filteredCandidates]);

  // Openings, as Open Req Status totals them: open, unpaused hiring roles whose count is known.
  const openings = useMemo(() => {
    if (!rows) return null;
    const active = rows.filter(row => row.condition !== 'Paused' && !isReviewQueue(row.req.req_id, withQueues.config));
    const known = active.filter(row => row.remaining !== null);
    return { total: known.reduce((sum, row) => sum + (row.remaining || 0), 0), known: known.length, roles: active.length };
  }, [rows, withQueues.config]);

  return { brief, build, rows, cutoff, scorecardsReady, hiringOutcomes, hiresCandidates, pendingOffers, openings };
}
