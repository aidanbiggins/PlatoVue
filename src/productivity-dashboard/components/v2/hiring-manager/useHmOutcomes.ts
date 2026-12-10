// Results on one hiring manager's roles in the master date range: outcomes,
// never derived from the live pipeline.
//
// Hires: the Command Center's rule (hooks/useHireTotals), the same pieces with
// the same arguments, with this person's roles as the scope in place of the
// master Hiring managers filter (the page never reads it, so a filter naming
// someone else cannot empty this page). The loaded rows on their roles merged
// with the hire history (the ledger), credited to the selected recruiters
// (getCandidateRecruiterId), counted and compared by buildHiringOutcomes.
// Merging per role is the same merge: rows join by application id, and the
// scope keeps only these roles either way.
//
// Offers, the accept rate and time to fill: metricsEngine's
// calculateOutcomeMetrics over the loaded rows on their roles (the Overview's
// rule), with the ids it counted.
//
// Their roles: hmPageScope.outcomeScopeReqs (any status, any of the role's
// managers, the dimension filters other than Hiring managers, the lock).

import { useMemo } from 'react';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useMemberAccess } from '../../../hooks/dashboardContextObject';
import { useHiresLedger } from '../../../hooks/useHiresLedger';
import { useAuth } from '../../../../contexts/AuthContext';
import { candidatesInScope } from '../../../services/commandCenterScope';
import { withHireHistory } from '../../../services/hiresLedgerService';
import { basisForCandidates, buildHiringOutcomes, type HiringOutcomes } from '../../../services/hiringOutcomesService';
import { defaultPeriodFor } from '../../../services/hiresTrendService';
import { dataWindowStart } from '../../../services/dataWindowService';
import { calculateOutcomeMetrics } from '../../../services/metricsEngine';
import type { Candidate, Requisition } from '../../../types/entities';
import type { OutcomeMetrics } from '../../../types/metrics';
import { outcomeScopeReqs, reqsManagedBy, withoutHiringManagerFilter } from './hmPageScope';

export interface HmOutcomes {
  /** Hires in the range and the prior period; null with no date range. */
  hires: HiringOutcomes | null;
  /** The rows the hires were counted from (ledger merged, scoped): the drawer reads them. */
  hiresCandidates: Candidate[];
  /** Offers, accept rate and time to fill, with their ids; null with no date range. */
  outcomes: OutcomeMetrics | null;
  /** Their roles in scope, any status. */
  reqs: Requisition[];
  /** The loaded rows on those roles. */
  candidates: Candidate[];
}

/** useHireTotals' prefilter: only a row with a hire, offer or start date counts toward hires. */
const hasOutcome = (c: Candidate) => !!(c.hired_at || c.offer_extended_at || c.planned_start_at);

export function useHmOutcomes(hmId: string): HmOutcomes {
  const { state } = useDashboard();
  const { currentOrg } = useAuth();
  const lock = useMemberAccess()?.lockedFilters ?? null;
  const store = state.dataStore;
  const { filters } = state;

  const reqs = useMemo(
    () => outcomeScopeReqs(reqsManagedBy(store.requisitions, hmId), filters, lock),
    [store.requisitions, hmId, filters, lock],
  );
  const reqById = useMemo(() => new Map(reqs.map(req => [req.req_id, req])), [reqs]);
  const candidates = useMemo(() => store.candidates.filter(c => reqById.has(c.req_id)), [store.candidates, reqById]);

  // The whole store's outcome rows, as useHireTotals passes them: the hire-date
  // basis and the offer decision lag are the workspace's, not this person's.
  const outcomeRows = useMemo(() => store.candidates.filter(hasOutcome), [store.candidates]);
  const ledger = useHiresLedger(currentOrg?.id, store.dataVersion);
  const theirLedger = useMemo(() => ledger.rows.filter(c => reqById.has(c.req_id)), [ledger.rows, reqById]);
  const merged = useMemo(() => withHireHistory({
    ledgerRows: theirLedger, candidates, requisitions: store.requisitions, users: store.users, config: store.config, sources: filters.sources,
  }), [theirLedger, candidates, store.requisitions, store.users, store.config, filters.sources]);
  const recruiterKey = filters.recruiterIds?.join(',') ?? '';
  const hiresCandidates = useMemo(
    () => candidatesInScope((merged ?? candidates).filter(hasOutcome), reqById, filters.recruiterIds),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the ids, not the array
    [merged, candidates, reqById, recruiterKey],
  );
  const hires = useMemo(() => (!filters.dateRange ? null : buildHiringOutcomes({
    candidates: hiresCandidates,
    historicalCandidates: outcomeRows,
    perOffer: [],
    dateRange: filters.dateRange,
    requestedPeriod: defaultPeriodFor(filters.dateRange),
    basis: basisForCandidates(outcomeRows),
    ledgerStatus: ledger.status,
    dataWindowStart: dataWindowStart(store.config.dataWindowDays),
  })), [hiresCandidates, outcomeRows, filters.dateRange, ledger.status, store.config.dataWindowDays]);

  const outcomes = useMemo(
    () => (filters.dateRange ? calculateOutcomeMetrics(candidates, reqs, withoutHiringManagerFilter(filters)) : null),
    [candidates, reqs, filters],
  );

  return { hires, hiresCandidates, outcomes, reqs, candidates };
}
