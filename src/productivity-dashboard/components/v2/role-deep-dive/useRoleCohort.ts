/**
 * useRoleCohort — the role, its comparison cohort and both sides' rows, for
 * the role page's deep-dive panels (RoleSourcesPanel, RolePeerComparison).
 *
 * The rows are cut once per store and cohort (rowsByReq caches on the
 * store's arrays), so the two panels mounted together share one pass over
 * the candidates and one over the events.
 */

import { useMemo } from 'react';
import type { DataStore } from '../../../types';
import type { Requisition } from '../../../types/entities';
import { roleCohortFor, rowsByReq, type ReqRows, type RoleCohort } from '../../../services/roleCohortService';

/** The store slices the deep-dive panels read. On the role page: `storeWithReviewQueues ?? state.dataStore`. */
export type RoleDeepDiveStore = Pick<DataStore, 'requisitions' | 'candidates' | 'events' | 'users' | 'config'>;

/**
 * The props contract both panels share.
 *
 * - `reqId`: the role on the page.
 * - `store`: the store the role page reads (`storeWithReviewQueues ?? state.dataStore`
 *   from `useDashboard()`). The master Source filter is already applied to it.
 * - `asOf`: the assessment clock, the `cutoff` `useOpenReqStatusBuild` returns. It
 *   anchors the cohort's history window (the year before it), as it anchors the
 *   stage baselines.
 */
export interface RoleDeepDiveProps {
  reqId: string;
  store: RoleDeepDiveStore;
  asOf: Date;
}

export interface RoleCohortData {
  req: Requisition | null;
  cohort: RoleCohort | null;
  role: ReqRows | null;
  peers: Array<{ req: Requisition; rows: ReqRows }>;
}

const EMPTY_ROWS: ReqRows = { candidates: [], events: [] };

export function useRoleCohort({ reqId, store, asOf }: RoleDeepDiveProps): RoleCohortData {
  const asOfTime = asOf.getTime();
  const req = useMemo(() => store.requisitions.find(item => item.req_id === reqId) ?? null, [store.requisitions, reqId]);
  const cohort = useMemo(
    () => (req ? roleCohortFor(req, store.requisitions, store.config, new Date(asOfTime)) : null),
    [req, store.requisitions, store.config, asOfTime],
  );
  return useMemo(() => {
    if (!req) return { req, cohort, role: null, peers: [] };
    const cut = rowsByReq(store.candidates, store.events, [req.req_id, ...(cohort?.peers ?? []).map(peer => peer.req_id)]);
    return {
      req,
      cohort,
      role: cut.get(req.req_id) ?? EMPTY_ROWS,
      peers: (cohort?.peers ?? []).map(peer => ({ req: peer, rows: cut.get(peer.req_id) ?? EMPTY_ROWS })),
    };
  }, [req, cohort, store.candidates, store.events]);
}
