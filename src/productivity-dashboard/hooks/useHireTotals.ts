// Hires as Command Center's Hires panel counts them, for the pages that show
// the same number: the tenant's complete hire history (the ledger) merged
// with the loaded rows, kept to reqs in the dimension filters, credited by
// getCandidateRecruiterId, counted and compared by buildHiringOutcomes. A
// range that reaches before the admin data window still counts every hire on
// record, and the prior period is the same days immediately before the range
// (cut at the days elapsed while the range is still running).
//
// The ledger read is shared (hiresLedgerService caches it per org), so a page
// using this adds no request.

import { useCallback, useMemo } from 'react';
import { useDashboard } from './useDashboardContext';
import { useAuth } from '../../contexts/AuthContext';
import { useHiresLedger } from './useHiresLedger';
import { candidatesInScope, reqsInDimensionScope } from '../services/commandCenterScope';
import { withHireHistory as mergeHireHistory } from '../services/hiresLedgerService';
import { basisForCandidates, buildHiringOutcomes, type HiringOutcomes } from '../services/hiringOutcomesService';
import { defaultPeriodFor } from '../services/hiresTrendService';
import { dataWindowStart } from '../services/dataWindowService';
import type { Candidate } from '../types/entities';

export interface HireTotals {
  /** Null with no date range (nothing to count in). */
  hiringOutcomes: HiringOutcomes | null;
  /** The rows Hires counted from (the ledger merged in, scoped). */
  hiresCandidates: Candidate[];
  /** The loaded rows in the same scope (no ledger) that carry a hire, offer or start date. */
  scopedCandidates: Candidate[];
}

/**
 * The rows the count can read: buildHiringOutcomes, its trend, the offer
 * decision lag and the hire-date basis read nothing from a row with no hire,
 * offer or start date. Keeping only these (a small share of a large store)
 * before scoping keeps the pass off the rest of the store on the main thread.
 */
const hasOutcome = (c: Candidate) => !!(c.hired_at || c.offer_extended_at || c.planned_start_at);

/**
 * The scoping half on its own: the loaded rows with a hire, offer or start
 * date, in the dimension filters and credited to the selected recruiters. A
 * page that lists offers still out needs these rows and nothing of the Hires
 * count, so it skips the ledger read and the outcomes pass.
 */
export function useScopedOutcomeRows(recruiterIds?: readonly string[]) {
  const { state } = useDashboard();
  const store = state.dataStore;
  const { filters } = state;
  const credited = recruiterIds ?? filters.recruiterIds;

  const dimension = useMemo(
    () => reqsInDimensionScope(store.requisitions, filters),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store.requisitions, filters.functions, filters.businessUnits, filters.costCenters, filters.jobFamilies, filters.levels, filters.regions, filters.locationTypes, filters.hiringManagerIds],
  );
  const scopeReqById = useMemo(() => new Map(dimension.map(req => [req.req_id, req])), [dimension]);
  const creditKey = credited?.join(',') ?? '';
  const scope = useCallback(
    (list: Candidate[]) => candidatesInScope(list, scopeReqById, credited),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the ids, not the array
    [scopeReqById, creditKey],
  );
  const outcomeRows = useMemo(() => store.candidates.filter(hasOutcome), [store.candidates]);
  const scopedCandidates = useMemo(() => scope(outcomeRows), [scope, outcomeRows]);
  return { scope, outcomeRows, scopedCandidates };
}

/**
 * @param recruiterIds who the hires are credited to; the master Recruiters
 *   filter when left out. An empty list means everyone.
 */
export function useHireTotals(recruiterIds?: readonly string[]): HireTotals {
  const { state } = useDashboard();
  const { currentOrg } = useAuth();
  const store = state.dataStore;
  const { filters } = state;
  const { scope, outcomeRows, scopedCandidates } = useScopedOutcomeRows(recruiterIds);
  const hiresLedger = useHiresLedger(currentOrg?.id, store.dataVersion);
  const withHistory = useMemo(() => mergeHireHistory({
    ledgerRows: hiresLedger.rows, candidates: store.candidates, requisitions: store.requisitions, users: store.users, config: store.config, sources: filters.sources,
  }), [hiresLedger.rows, filters.sources, store.candidates, store.requisitions, store.users, store.config]);
  // The ledger merges into every loaded row (a loaded row and its ledger row are one), then the same cut.
  const hiresCandidates = useMemo(() => (withHistory ? scope(withHistory.filter(hasOutcome)) : scopedCandidates), [withHistory, scope, scopedCandidates]);
  const hiringOutcomes = useMemo(() => (!filters.dateRange ? null : buildHiringOutcomes({
    candidates: hiresCandidates,
    historicalCandidates: outcomeRows,
    // The expected-hire weights only shape the chart's pending bars; the total and its comparison do not read them.
    perOffer: [],
    dateRange: filters.dateRange,
    requestedPeriod: defaultPeriodFor(filters.dateRange),
    basis: basisForCandidates(outcomeRows),
    ledgerStatus: hiresLedger.status,
    dataWindowStart: dataWindowStart(store.config.dataWindowDays),
  })), [hiresCandidates, outcomeRows, filters.dateRange, hiresLedger.status, store.config.dataWindowDays]);

  return { hiringOutcomes, hiresCandidates, scopedCandidates };
}
