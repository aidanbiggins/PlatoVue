/**
 * The frame every page of one thing shares (the hiring manager page, the
 * candidate page): a Back that returns to the page that opened it, then the
 * page, or one of the states that replace it. A page that cannot be shown
 * says why and shows nothing else: no such thing in the loaded data, or a
 * member whose admin fixed filters that leave it out ("You don't have
 * access", never its data).
 */
import React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, Lock, SearchX } from 'lucide-react';
import { Button } from '../../common/controls';
import { EmptyStateV2 } from '../EmptyStateV2';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import { reqMatchesFilters } from '../../../services/filterUtils';
import { applyFilterLock } from '../../../services/memberAccessService';
import { hasLockedFilters, type LockedFilters } from '../../../services/memberAccessRules';
import type { Requisition } from '../../../types/entities';
import type { MetricFilters } from '../../../types/metrics';
import { entityBackTarget } from './entityBack';

const ALL_TIME: MetricFilters = { dateRange: { startDate: new Date(0), endDate: new Date(8.64e15) }, useWeighted: false, normalizeByLoad: false };

/**
 * Whether a requisition is inside what an admin fixed for this member: their
 * locked filters, and nothing they chose for themselves. True when nothing is
 * locked. The source lock narrows candidates, not roles, so it is the
 * caller's to apply to a candidate.
 */
export function reqInLock(req: Requisition, lock: LockedFilters | null | undefined): boolean {
  if (!hasLockedFilters(lock)) return true;
  return reqMatchesFilters(req, applyFilterLock(ALL_TIME, lock));
}

/** Back: one step back, named after the page that opened this one; on a fresh tab, to that page's address, else `fallback`. */
export function EntityBack({ fallback }: { fallback: { label: string; to: string } }) {
  const navigate = useNavigate();
  const location = useLocation();
  const target = entityBackTarget(location.state, location.key, fallback);
  return (
    <Button variant="ghost" icon={ArrowLeft} className="-ml-4" onClick={() => (target.to === -1 ? navigate(-1) : navigate(target.to))}>
      {target.label}
    </Button>
  );
}

/** The page's frame: Back, then the page or the state that replaces it. */
export function EntityPageShell({ back, children }: { back: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-[1600px] space-y-4 pb-16">
      {back}
      {children}
    </div>
  );
}

/** While the workspace's rows are still loading: the page's shape, not a verdict. */
export function EntityLoading() {
  return <section className="glass-panel p-4" aria-busy="true"><TableSkeletonV2 rows={4} /></section>;
}

/** Nothing by this id in the loaded data (an unknown or placeholder id, or one deleted in the ATS). */
export function EntityNotFound({ title, description, action }: { title: string; description: string; action?: { label: string; onClick: () => void } }) {
  return (
    <section className="glass-panel">
      <EmptyStateV2
        icon={SearchX}
        title={title}
        description={description}
        actions={action ? <Button variant="secondary" onClick={action.onClick}>{action.label}</Button> : undefined}
      />
    </section>
  );
}

/** Outside what an admin fixed for this member: said, and nothing else shown. */
export function EntityNoAccess({ title }: { title: string }) {
  return <EmptyStateV2 icon={Lock} title={title} description="It is outside the filters an admin in your organization set for you." />;
}

/** The page's body until the page's own panels replace it. */
export function EntityPagePlaceholder({ label }: { label: string }) {
  return (
    <section aria-label={label} data-testid="entity-page-placeholder" className="glass-panel p-4">
      <EmptyStateV2 size="sm" title="Nothing to show here yet" />
    </section>
  );
}
