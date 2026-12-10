import React, { useMemo, useState } from 'react';
import { GlassModal } from '../../common/overlay/GlassModal';
import { Button, Checkbox, Notice, Segmented } from '../../common/controls';
import { DATA_HEALTH_NAV_ID, NAV_CATALOG, describeNavEntry } from '../AppSidebar';
import { useDashboard } from '../../../hooks/dashboardContextObject';
import { useMask } from '../../../contexts/DataMaskingContext';
import {
  FULL_ACCESS, HM_TEAM_SCOPE, LOCKABLE_LABEL, filterBlindReason, followsHiringManagerTeam, isGrantablePage, lockFromFilters, lockedKeys,
  teamHiringManagerIds, type LockedFilters, type MemberAccess,
} from '../../../services/memberAccessService';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { FOLDED_PAGE_PARENT } from '../../../services/memberAccessRules';
import { foldViewIds } from '../pageFolds';
import { isGroupId } from '../../../services/navLayout';

interface MemberAccessEditorProps {
  open: boolean;
  /** Who the access is for. */
  member: { userId: string; email: string | null };
  /** What they have now; null is full access. */
  access: MemberAccess | null;
  saving?: boolean;
  error?: string | null;
  onSave: (access: MemberAccess) => void;
  onClose: () => void;
}

/**
 * The pages access is decided for, by the sidebar's sections and in its order.
 * HM friction and the Rebalancer are views of Hiring managers and Capacity
 * and follow them, so they are not listed (old rows naming them still read).
 * The views of a folded page (pageFolds.ts) are each decided on their own,
 * as before the fold, so each is listed where the page sits.
 */
function pageSections(): Array<{ title: string; ids: string[] }> {
  const topLevel = [...NAV_CATALOG.top.filter(id => !isGroupId(id)), DATA_HEALTH_NAV_ID];
  const sections = NAV_CATALOG.top.filter(isGroupId).map(id => ({ title: describeNavEntry(id).label, ids: (NAV_CATALOG.groups[id] ?? []).flatMap(foldViewIds) }));
  return [{ title: 'Top level', ids: topLevel }, ...sections].map(s => ({ ...s, ids: s.ids.filter(isGrantablePage) }));
}

const pageName = (id: string) => describeNavEntry(id).label;

/** Saved page ids with the folded pages read as the page they folded into. */
const readPages = (pages: string[] | null | undefined) => (pages ? [...new Set(pages.map(id => FOLDED_PAGE_PARENT[id] ?? id))] : null);

/**
 * Settings › Organization and access: what one member may see. Full access,
 * or chosen pages, filters fixed for them, and offer pay hidden. Enforced in
 * the app: the editor says so, so no admin mistakes it for a data wall.
 */
export function MemberAccessEditor({ open, member, access, saving = false, error = null, onSave, onClose }: MemberAccessEditorProps) {
  const { state } = useDashboard();
  const { mask } = useMask();
  const users = state.dataStore.users;
  const onTrackOn = !!state.dataStore.config.featureFlags?.onTrackPlanV1;
  const sections = useMemo(() => pageSections().map(s => ({ ...s, ids: s.ids.filter(id => id !== 'plan:on-track' || onTrackOn) })), [onTrackOn]);
  const allPages = useMemo(() => sections.flatMap(s => s.ids), [sections]);

  const [mode, setMode] = useState<'full' | 'restricted'>(access ? 'restricted' : 'full');
  const [pages, setPages] = useState<Set<string>>(() => new Set(readPages(access?.pages) ?? allPages));
  const [allPagesOn, setAllPagesOn] = useState<boolean>(!access || access.pages === null);
  const [hidePay, setHidePay] = useState<boolean>(access?.hideOfferPay ?? false);
  const [lock, setLock] = useState<LockedFilters | null>(access?.lockedFilters ?? null);

  // The member's own ATS records, matched on email: one person can be both a
  // recruiter and a hiring manager record.
  const ownRecords = useMemo(() => {
    const email = member.email?.trim().toLowerCase();
    if (!email) return [];
    return users.filter(u => u.email?.trim().toLowerCase() === email);
  }, [users, member.email]);
  // Of those, the records that own reqs: what "their own reqs" locks to.
  const ownRecruiterIds = useMemo(() => {
    const owners = new Set(state.dataStore.requisitions.map(r => r.recruiter_id));
    return ownRecords.map(u => u.user_id).filter(id => owners.has(id));
  }, [ownRecords, state.dataStore.requisitions]);
  // And the records that are a req's hiring manager.
  const ownHiringManagerIds = useMemo(() => {
    const managers = new Set(state.dataStore.requisitions.map(r => r.hiring_manager_id));
    return ownRecords.map(u => u.user_id).filter(id => managers.has(id));
  }, [ownRecords, state.dataStore.requisitions]);
  const recruiterReason = ownRecruiterIds.length ? null : `No recruiter who owns reqs has the email ${member.email ?? ''} in your ATS data.`;
  const hiringManagerReason = ownHiringManagerIds.length ? null : `No hiring manager on a req has the email ${member.email ?? ''} in your ATS data.`;
  // Their team as hiring manager: their own records and every manager under
  // them in the published org chart. The lock stores only their own records
  // and follows the chart from then on; this is today's reach, for the preview.
  const structure = useOrgStructure();
  const chart = structure.version?.payload ?? null;
  const reqManagers = useMemo(() => new Set(state.dataStore.requisitions.map(r => r.hiring_manager_id)), [state.dataStore.requisitions]);
  const teamManagerIds = useMemo(
    () => (ownHiringManagerIds.length ? teamHiringManagerIds(ownHiringManagerIds, chart) : null),
    [ownHiringManagerIds, chart],
  );
  const teamReason = hiringManagerReason
    ?? (structure.loading ? 'Loading the org chart…'
      : structure.error ? `The org chart could not be read: ${structure.error}`
        : !chart ? 'No org chart is published. Publish one in Settings › Org structure.'
          : !teamManagerIds ? `${member.email ?? 'They'} ${member.email ? 'is' : 'are'} not matched to a person in the published org chart.`
            : null);
  /** Managers on a req today, under the leader in the chart (the leader included). */
  const teamManagersWithReqs = (ids: readonly string[] | null) => (ids ?? []).filter(id => reqManagers.has(id));
  const myFilters = lockFromFilters(state.filters);
  const filtersReason = myFilters ? null : 'Set filters in the filter bar first.';
  const nameOf = (id: string) => mask(users.find(u => u.user_id === id)?.name ?? id, 'name');

  const toggle = (id: string, on: boolean) => {
    setAllPagesOn(false);
    setPages(prev => {
      const next = new Set(prev);
      if (on) next.add(id); else next.delete(id);
      return next;
    });
  };

  const result: MemberAccess = mode === 'full'
    ? FULL_ACCESS
    : { pages: allPagesOn ? null : allPages.filter(id => pages.has(id)), lockedFilters: lock, hideOfferPay: hidePay };
  // Pages that would actually open: the fixed filters close the ones that show the whole team.
  const openable = allPages.filter(id => (allPagesOn || pages.has(id)) && !filterBlindReason(id, lock));
  const noPages = mode === 'restricted' && openable.length === 0;

  return (
    <GlassModal
      open={open}
      title={`Access · ${member.email ?? 'Member'}`}
      // A warning, so it stays; "what this member sees" is the title's.
      description="This shapes the app, not the data: their browser still receives your organization's records, so it is not a security boundary."
      size="lg"
      onClose={onClose}
      footer={(
        <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
          <Button variant="secondary" onClick={onClose} className="w-full md:w-auto">Cancel</Button>
          <Button onClick={() => onSave(result)} disabled={saving || noPages} className="w-full md:w-auto">{saving ? 'Saving…' : 'Save access'}</Button>
        </div>
      )}
    >
      <div className="space-y-5">
        <Segmented
          ariaLabel="Access"
          value={mode}
          onChange={setMode}
          options={[{ value: 'full', label: 'Full access' }, { value: 'restricted', label: 'Restricted' }]}
        />
        {mode === 'full' ? (
          <p className="text-sm text-muted-foreground">Every page, every filter, and offer pay, like any member.</p>
        ) : (
          <>
            <section className="space-y-2" aria-labelledby="access-pages">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 id="access-pages" className="text-sm font-semibold text-foreground">Pages they can open</h4>
                <div className="flex gap-2">
                  <Button variant="ghost" size="sm" onClick={() => { setAllPagesOn(true); setPages(new Set(allPages)); }}>All pages</Button>
                  <Button variant="ghost" size="sm" onClick={() => { setAllPagesOn(false); setPages(new Set()); }}>None</Button>
                </div>
              </div>
              <p className="text-xs text-muted-foreground">
                {allPagesOn ? 'Every page, including pages added later.' : 'Only the ticked pages. A page added to PlatoVue later starts hidden for them.'} Settings and Help are always open.
              </p>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {sections.map(sec => (
                  <fieldset key={sec.title} className="flex flex-col">
                    <legend className="text-xs font-medium text-muted-foreground mb-1">{sec.title}</legend>
                    {sec.ids.map(id => {
                      // A page that cannot apply the fixed filters stays closed while they are set.
                      const blind = filterBlindReason(id, lock);
                      return (
                        <div key={id}>
                          <Checkbox
                            id={`access-page-${id}`}
                            className="border-muted-foreground/60"
                            label={pageName(id)}
                            checked={!blind && (allPagesOn || pages.has(id))}
                            disabled={!!blind}
                            onCheckedChange={v => toggle(id, v === true)}
                          />
                          {blind && <p className="-mt-2 mb-1 ml-7 text-xs text-muted-foreground">{blind}</p>}
                        </div>
                      );
                    })}
                  </fieldset>
                ))}
              </div>
              {noPages && <p role="alert" className="text-xs text-destructive">Choose at least one page they can open with these filters.</p>}
            </section>

            <section className="space-y-2 border-t border-border pt-4" aria-labelledby="access-filters">
              {/* What fixed filters do is in the page's help; the warning that
                  they close pages is below, and each closed page says so beside its tick. */}
              <h4 id="access-filters" className="text-sm font-semibold text-foreground">Filters fixed for them</h4>
              {lock && lockedKeys(lock).length > 0 ? (
                <ul className="space-y-1 text-sm text-foreground" data-testid="access-lock-summary">
                  {lockedKeys(lock).map(k => (
                    <li key={k}>
                      <span className="text-muted-foreground">{LOCKABLE_LABEL[k]}:</span>{' '}
                      {(lock[k] ?? []).map(v => (k === 'recruiterIds' || k === 'hiringManagerIds' ? nameOf(v) : v)).join(', ')}
                      {k === 'hiringManagerIds' && followsHiringManagerTeam(lock) && (() => {
                        const today = teamManagersWithReqs(teamHiringManagerIds(lock.hiringManagerIds ?? [], chart));
                        return (
                          <>
                            {' '}& team
                            <span className="block text-xs text-muted-foreground">
                              Follows the org chart: every manager under them, as the chart is published.
                              {chart ? ` Today that is ${today.length} ${today.length === 1 ? 'hiring manager' : 'hiring managers'} with reqs.` : ''}
                            </span>
                          </>
                        );
                      })()}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">None.</p>
              )}
              {lock && lockedKeys(lock).length > 0 && <p className="text-xs text-muted-foreground">Fixed filters close Plan, the Funnel report, and Leader View when hiring managers are fixed.</p>}{/* caption-ok: warning, a page closes while filters are fixed */}
              <div className="flex flex-col gap-2 md:flex-row md:flex-wrap">
                <Button
                  variant="secondary"
                  className="w-full md:w-auto"
                  disabled={!!recruiterReason}
                  aria-describedby={recruiterReason ? 'access-reason-recruiter' : undefined}
                  onClick={() => setLock({ recruiterIds: ownRecruiterIds })}
                >
                  Their own reqs as recruiter
                </Button>
                <Button
                  variant="secondary"
                  className="w-full md:w-auto"
                  disabled={!!hiringManagerReason}
                  aria-describedby={hiringManagerReason ? 'access-reason-hm' : undefined}
                  onClick={() => setLock({ hiringManagerIds: ownHiringManagerIds })}
                >
                  Their own reqs as hiring manager
                </Button>
                <Button
                  variant="secondary"
                  className="w-full md:w-auto"
                  disabled={!!teamReason}
                  aria-describedby={hiringManagerReason ? 'access-reason-hm' : teamReason ? 'access-reason-team' : undefined}
                  onClick={() => setLock({ hiringManagerIds: ownHiringManagerIds, hiringManagerScope: [HM_TEAM_SCOPE] })}
                >
                  Their team's reqs as hiring manager
                </Button>
                <Button
                  variant="secondary"
                  className="w-full md:w-auto"
                  disabled={!!filtersReason}
                  aria-describedby={filtersReason ? 'access-reason-filters' : undefined}
                  onClick={() => setLock(myFilters)}
                >
                  Use my current filters
                </Button>
                {lock && <Button variant="ghost" className="w-full md:w-auto" onClick={() => setLock(null)}>Remove fixed filters</Button>}
              </div>
              {/* Why a button is off, in words: a tooltip does not show on a phone or to a keyboard. */}
              {(recruiterReason || hiringManagerReason || teamReason || filtersReason) && (
                <ul className="space-y-0.5 text-xs text-muted-foreground">
                  {recruiterReason && <li id="access-reason-recruiter">Their own reqs as recruiter: {recruiterReason}</li>}
                  {hiringManagerReason && <li id="access-reason-hm">Their own reqs as hiring manager: {hiringManagerReason}</li>}
                  {teamReason && !hiringManagerReason && <li id="access-reason-team">Their team&apos;s reqs as hiring manager: {teamReason}</li>}
                  {filtersReason && <li id="access-reason-filters">Use my current filters: {filtersReason}</li>}
                </ul>
              )}
            </section>

            <section className="space-y-1 border-t border-border pt-4" aria-labelledby="access-pay">
              <h4 id="access-pay" className="text-sm font-semibold text-foreground">Offer pay</h4>
              <Checkbox
                id="access-hide-pay"
                className="border-muted-foreground/60"
                label="Hide base salary, equity and sign-on amounts"
                checked={hidePay}
                onCheckedChange={v => setHidePay(v === true)}
              />
              <p className="text-xs text-muted-foreground">Offer counts, dates, outcomes and accept rates stay visible.</p>
            </section>
          </>
        )}
        {error && <Notice tone="danger" role="alert">{error}</Notice>}
      </div>
    </GlassModal>
  );
}
