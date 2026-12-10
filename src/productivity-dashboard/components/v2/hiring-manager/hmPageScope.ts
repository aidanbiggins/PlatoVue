// Which rows each panel of one hiring manager's page reads. Pure, so the
// rules are tested on their own. The page never reads the master Hiring
// managers filter (the person comes from the address); every other master
// filter applies as the page each panel mirrors reads it, and the member's
// locked filters always apply on top (a lock on Hiring managers included).
//
//   outcomes   every role where they are a hiring manager (a role can have
//              several), open or closed: hires and offers land on roles
//              that have since closed. Inside the dimension filters other
//              than Hiring managers (commandCenterScope, as useHireTotals
//              reads them) and the lock.
//   waiting    the Hiring managers page's own rows for this person: roles
//              where they are the listed hiring manager (the rollup keys on
//              it), open at some point in the date range or with no open
//              date, inside the filters HiringManagersTabV2 reads, the
//              Recruiters filter by owner or by a credited candidate, and
//              the lock.
//   friction   the HM friction measurement (complexityScoring
//              calculateHMFrictionMetrics): roles where they are the listed
//              hiring manager open in the date range, whatever the other
//              filters. It never saw the lock, so a locked member is shown
//              it only when every one of those roles is inside the lock.

import { matchesDimensionFilter, type MetricFilters } from '../../../types/metrics';
import type { Candidate, Requisition } from '../../../types/entities';
import type { DashboardConfig } from '../../../types/config';
import type { LockedFilters } from '../../../services/memberAccessRules';
import type { OpenReqRow } from '../../../services/openReqStatusService';
import type { ScorecardChaseRow } from '../../../types/recruiterProductivityTypes';
import { openReqManagerIds } from '../../../services/openReqStatusService';
import { reqsInDimensionScope } from '../../../services/commandCenterScope';
import { getCandidateRecruiterId } from '../../../services/enrichment/selectors';
import { hasLockedFilters } from '../../../services/memberAccessRules';
import { isReviewQueue } from '../../../services/requisitionPurpose';
import { NO_TEAM } from '../../../services/leaderViewService';
import { reqInLock } from '../entity/EntityPageShell';

/** Every requisition where this person is a hiring manager (a role can have several), any status. */
export function reqsManagedBy(requisitions: readonly Requisition[], hmId: string): Requisition[] {
  return requisitions.filter(req => req.hiring_manager_id === hmId || openReqManagerIds(req).ids.includes(hmId));
}

/** The master filters as this page reads them: every one but Hiring managers. */
export function withoutHiringManagerFilter(filters: MetricFilters): MetricFilters {
  return { ...filters, hiringManagerIds: undefined };
}

/** Their roles for hires, offers and time to fill (see the header). */
export function outcomeScopeReqs(managed: Requisition[], filters: MetricFilters, lock: LockedFilters | null | undefined): Requisition[] {
  return reqsInDimensionScope(managed, withoutHiringManagerFilter(filters)).filter(req => reqInLock(req, lock));
}

/** Open at some point in the range; a role with no open date cannot be placed in time and stays in (HiringManagersTabV2's rule). */
function openInRange(req: Requisition, range: MetricFilters['dateRange'] | undefined): boolean {
  if (!range) return true;
  const openedAt = req.opened_at ? new Date(req.opened_at) : null;
  if (!openedAt) return true;
  const closedAt = req.closed_at ? new Date(req.closed_at) : null;
  return openedAt <= range.endDate && (!closedAt || closedAt >= range.startDate);
}

/**
 * Roles with a candidate credited to one of the selected recruiters
 * (getCandidateRecruiterId): under the Recruiters filter the Hiring managers
 * page keeps a reassigned role for the recruiter who worked it. Null with no
 * Recruiters filter.
 */
export function reqsWithCreditedCandidates(candidates: readonly Candidate[], requisitions: readonly Requisition[], recruiterIds: readonly string[] | undefined): Set<string> | null {
  if (!recruiterIds || recruiterIds.length === 0) return null;
  const wanted = new Set(recruiterIds);
  const reqById = new Map(requisitions.map(req => [req.req_id, req]));
  const out = new Set<string>();
  for (const c of candidates) {
    if (out.has(c.req_id)) continue;
    const credited = getCandidateRecruiterId(c, reqById.get(c.req_id));
    if (credited && wanted.has(credited)) out.add(c.req_id);
  }
  return out;
}

/** The Hiring managers page's rows for this person (see the header). */
export function waitingScopeReqs(
  requisitions: readonly Requisition[],
  hmId: string,
  filters: MetricFilters,
  credited: ReadonlySet<string> | null,
  lock: LockedFilters | null | undefined,
): Requisition[] {
  const { dateRange, functions, businessUnits, costCenters, jobFamilies, levels, regions, recruiterIds } = filters;
  return requisitions.filter(req => {
    if (req.hiring_manager_id !== hmId) return false;
    if (!openInRange(req, dateRange)) return false;
    if (!matchesDimensionFilter(req.function as string | null, functions)) return false;
    if (!matchesDimensionFilter(req.business_unit, businessUnits)) return false;
    if (!matchesDimensionFilter(req.cost_center ?? null, costCenters)) return false;
    if (!matchesDimensionFilter(req.job_family, jobFamilies)) return false;
    if (!matchesDimensionFilter(req.level, levels)) return false;
    if (!matchesDimensionFilter(req.location_region, regions)) return false;
    if (recruiterIds && recruiterIds.length > 0 && !recruiterIds.includes(req.recruiter_id) && !credited?.has(req.req_id)) return false;
    return reqInLock(req, lock);
  });
}

/** The roles the HM friction measurement covers for this person (see the header). */
export function frictionScopeReqs(requisitions: readonly Requisition[], hmId: string, range: MetricFilters['dateRange'] | undefined): Requisition[] {
  return requisitions.filter(req => req.hiring_manager_id === hmId && openInRange(req, range));
}

/** True when a locked member may not be shown the friction readings: one of the roles they cover is outside the lock. */
export function frictionOutsideLock(requisitions: readonly Requisition[], hmId: string, range: MetricFilters['dateRange'] | undefined, lock: LockedFilters | null | undefined): boolean {
  if (!hasLockedFilters(lock)) return false;
  return frictionScopeReqs(requisitions, hmId, range).some(req => !reqInLock(req, lock));
}

/** Their open roles as Open Req Status lists hiring roles: review queues are not hiring roles. */
export function hiringRoleRows(rows: readonly OpenReqRow[], config: DashboardConfig): OpenReqRow[] {
  return rows.filter(row => !isReviewQueue(row.req.req_id, config));
}

/**
 * Their hiring roles split as Open req status and Leader View count them: a
 * role on hold (paused in the ATS) is listed but not counted as open.
 */
export function splitOnHold(rows: readonly OpenReqRow[]): { open: OpenReqRow[]; onHold: OpenReqRow[] } {
  return {
    open: rows.filter(row => row.condition !== 'Paused'),
    onHold: rows.filter(row => row.condition === 'Paused'),
  };
}

/** The departments of their roles, as Leader View groups them (trimmed; none recorded is NO_TEAM). */
export function departmentsOf(rows: readonly OpenReqRow[]): string[] {
  const names = new Set(rows.map(row => (row.req.business_unit ?? '').trim() || NO_TEAM));
  return [...names].sort((a, b) => (a === NO_TEAM ? 1 : b === NO_TEAM ? -1 : a.localeCompare(b)));
}

/**
 * The scorecards this person owes as an interviewer (the follow-ups'
 * owedRows: their own card missing 48 hours after an interview in the date
 * range), on roles inside the member's lock. The follow-ups were measured
 * under the master filters, which already carry the lock; the check here
 * keeps a lock that follows a leader's team.
 */
export function scorecardsOwedBy(owed: readonly ScorecardChaseRow[], hmId: string, reqById: ReadonlyMap<string, Requisition>, lock: LockedFilters | null | undefined): ScorecardChaseRow[] {
  return owed.filter(card => {
    if (card.interviewerId !== hmId) return false;
    if (!hasLockedFilters(lock)) return true;
    const req = reqById.get(card.reqId);
    return !!req && reqInLock(req, lock);
  });
}
