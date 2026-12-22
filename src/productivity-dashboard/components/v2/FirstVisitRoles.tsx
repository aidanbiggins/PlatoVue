/**
 * FirstVisitRoles — "Roles that need you", the first visit's answer on the
 * desktop Command Center, inside the Where to start card.
 *
 * The list is the phone's Today list, by the one "needs attention" rule
 * (owner decision 2026-12-21): the whole workspace's brief (useEntityBrief,
 * whose Open Req build runs in its worker), attentionRoles, cut at
 * BRIEF_LIST_TOP, from services/phoneBriefService. Nothing is ranked here.
 *
 * States, in order: skeleton rows until the shell knows whether this is a
 * Greenhouse org and has read its sync state; a Greenhouse org whose
 * interviews are still syncing says so with the step count (both run no
 * build); skeleton rows while the build runs; one line when no role is
 * flagged; else the roles.
 *
 * Clicks: a line opens every candidate its counts name (waiting, close to
 * offer, parked) and the role with its openings to fill (or, with no one
 * counted, the role's active applications) in the shared evidence drawer,
 * with the role page as its link-out; the count opens every role listed; "Role page" goes
 * to the role's page. Events: first_value_shown once per person and org,
 * first_value_opened on each click. Fixed codes and counts only.
 *
 * The shell mounts it only on the Command Center, on a desktop, while the
 * Where to start card is due (a new organization's first data).
 */
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { ChevronRight } from 'lucide-react';
import { SectionHeaderV2 } from './SectionHeaderV2';
import { InAppLink } from './common/InAppLink';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useEntityBrief, type EntityScope } from '../../hooks/useEntityBrief';
import { useEvidence } from './evidence/EvidenceProvider';
import { evidenceLookup, evidenceSection } from '../../services/evidenceRows';
import { attentionRoles, BRIEF_LIST_TOP, type PhoneBrief, type PhoneRole } from '../../services/phoneBriefService';
import { openReqLeadSignal, openReqNextAction } from '../../services/openReqScan';
import { ABANDONED_STAGE_DAYS } from '../../services/reqHealthService';
import type { SittingRuleOptions } from '../../services/interviewCalendarService';
import { trackEvent } from '../../services/analyticsService';
import { FIRST_VISIT_ROLES_HELP } from '../../help/pageHelp/commandCenter';
import type { AtsSyncStatus } from '../../hooks/useAtsSyncStatus';
import { candidateListRequest, rolesRequest, type PhoneEvidenceContext } from './phone/phoneEvidence';
import { interviewsStillSyncing } from './greenhouseSyncSteps';

/** Where this organization's first data came from, as first_value_shown reports it. */
export type FirstValueSource = 'demo' | 'csv' | 'gh';

/** What was opened, as first_value_opened reports it. */
export type FirstValueOpened = 'role' | 'count' | 'role_page';

export const FIRST_VISIT_ROLES_TITLE = 'Roles that need you';
export const FIRST_VISIT_NONE = 'No open role needs attention by the open-role rules.';
export const FIRST_VISIT_SYNCING = 'Reading interviews from Greenhouse';

const WHOLE_WORKSPACE: EntityScope = { kind: 'all' };
const HEALTH_TONE = { success: 'text-success', warning: 'text-warning', danger: 'text-destructive', neutral: 'text-muted-foreground' } as const;

const roleTitle = (role: PhoneRole) => role.row.req.req_title || role.row.req.req_id;

/** The finding the role leads with and its figure: the weekdays without a stage move, or the stage's wait against its history. */
function whyLine(role: PhoneRole): string | null {
  const signal = openReqLeadSignal(role.row);
  if (!signal) return null;
  if (signal.id === 'no-movement') return role.row.movementBusinessDays === null ? signal.title : `${signal.title} · ${role.row.movementBusinessDays.toLocaleString()} weekdays`;
  const evidence = openReqNextAction(role.row).evidence;
  return evidence && evidence !== signal.title ? evidence : signal.title;
}

const countsLine = (role: PhoneRole) => [
  role.waiting.length ? `${role.waiting.length.toLocaleString()} waiting` : null,
  role.closeToOffer.length ? `${role.closeToOffer.length.toLocaleString()} close to offer` : null,
  role.parked.length ? `${role.parked.length.toLocaleString()} parked` : null,
].filter(Boolean).join(' · ');

export interface FirstVisitRolesViewProps {
  /** Null while the Open Req build runs. */
  brief: Pick<PhoneBrief, 'roles'> | null;
  /** Set while a Greenhouse org's interviews are still syncing: no list is shown. */
  syncing?: { done: number; total: number } | null;
  onRole: (role: PhoneRole) => void;
  onCount: (roles: PhoneRole[]) => void;
  onRolePage: (role: PhoneRole) => void;
}

/** The panel itself, from a brief: every state, no data reads. */
export function FirstVisitRolesView({ brief, syncing = null, onRole, onCount, onRolePage }: FirstVisitRolesViewProps) {
  const attention = brief ? attentionRoles(brief.roles) : [];
  const top = attention.slice(0, BRIEF_LIST_TOP);
  const count = brief && !syncing && attention.length > 0 ? (
    <button
      type="button"
      onClick={() => onCount(attention)}
      className="min-h-[44px] rounded-sm px-1 text-sm font-medium tabular-nums text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
      aria-label={`${attention.length} of ${brief.roles.length} open roles need attention. See them`}
      data-testid="first-visit-roles-count"
    >
      {attention.length.toLocaleString()} of {brief.roles.length.toLocaleString()} open roles
    </button>
  ) : null;
  return (
    <section aria-labelledby="first-visit-roles-title" data-testid="first-visit-roles">
      <SectionHeaderV2 title={FIRST_VISIT_ROLES_TITLE} titleId="first-visit-roles-title" help={FIRST_VISIT_ROLES_HELP} actions={count} />
      {syncing ? (
        <p className="py-2 text-sm text-foreground" role="status" data-testid="first-visit-roles-syncing">
          {FIRST_VISIT_SYNCING} <span className="tabular-nums text-muted-foreground">· {syncing.done} of {syncing.total} steps done</span>
        </p>
      ) : !brief ? (
        <ul aria-busy="true" aria-label="Finding the roles that need you" data-testid="first-visit-roles-loading">
          {Array.from({ length: BRIEF_LIST_TOP }, (_, index) => (
            <li key={index} className="flex min-h-[3.75rem] items-center gap-3 py-2" aria-hidden="true">
              <span className="flex-1 space-y-2">
                <span className="block h-3.5 w-48 rounded bg-muted/70 motion-safe:animate-pulse" />
                <span className="block h-3 w-72 max-w-full rounded bg-muted/50 motion-safe:animate-pulse" />
              </span>
            </li>
          ))}
        </ul>
      ) : top.length === 0 ? (
        <p className="py-2 text-sm text-foreground" data-testid="first-visit-roles-none">{FIRST_VISIT_NONE}</p>
      ) : (
        <ul className="divide-y divide-border/60" data-testid="first-visit-roles-list">
          {top.map(role => {
            const why = whyLine(role);
            const counts = countsLine(role);
            return (
              <li key={role.row.req.req_id} className="flex items-center gap-2" data-testid="first-visit-role">
                <button
                  type="button"
                  onClick={() => onRole(role)}
                  className="flex min-h-[3.75rem] min-w-0 flex-1 items-center gap-3 rounded-md px-2 py-2 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">{roleTitle(role)}</span>
                    <span className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 text-xs">
                      {why && <span className="text-warning">{why}</span>}
                      <span className={`font-medium ${HEALTH_TONE[role.health.tone]}`}>{role.health.label}</span>
                      {counts && <span className="text-muted-foreground">{counts}</span>}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end">
                    <span className="font-mono text-base font-semibold tabular-nums text-foreground">{role.row.remaining === null ? '—' : role.row.remaining.toLocaleString()}</span>
                    <span className="text-micro text-muted-foreground">to fill</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
                <InAppLink tone="primary" onClick={() => onRolePage(role)} className="shrink-0 text-sm md:min-h-[44px]" aria-label={`Role page: ${roleTitle(role)}`}>
                  Role page
                </InAppLink>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export interface FirstVisitRolesProps {
  userId: string | null | undefined;
  orgId: string | null | undefined;
  source: FirstValueSource;
  /** Whether this org has a Greenhouse connection is not known yet (the shell's check has not answered). */
  checking?: boolean;
  /** The org's Greenhouse sync, when it has one (not connected until its first read). */
  sync?: AtsSyncStatus | null;
  /** When the rows on screen were loaded. */
  loadedAt: Date | null;
  /** To the role's page (the card is then done). */
  onRolePage: (reqId: string) => void;
}

const opened = (kind: FirstValueOpened) => trackEvent('first_value_opened', { kind });

const shownKey = (userId: string, orgId: string) => `platovue_first_value_shown:${userId}:${orgId}`;

/** True the first time this person sees the first value in this org (in this browser). */
function firstShown(userId: string | null | undefined, orgId: string | null | undefined): boolean {
  if (!userId || !orgId) return false;
  try {
    if (localStorage.getItem(shownKey(userId, orgId))) return false;
    localStorage.setItem(shownKey(userId, orgId), '1');
  } catch { /* private mode: once per mount, by the caller's ref */ }
  return true;
}

function FirstVisitRolesLive({ userId, orgId, source, onRolePage }: Omit<FirstVisitRolesProps, 'sync' | 'loadedAt'>) {
  const { brief, cutoff } = useEntityBrief(WHOLE_WORKSPACE);
  const { state, storeWithReviewQueues, bookedKits } = useDashboard();
  const store = storeWithReviewQueues ?? state.dataStore;
  const { openEvidence } = useEvidence();

  // first_value_shown once the answer is settled: the list, or the line saying there is none.
  const sentFor = useRef<string | null>(null);
  const flagged = brief ? attentionRoles(brief.roles).length : null;
  useEffect(() => {
    const scope = `${userId ?? ''}:${orgId ?? ''}`;
    if (flagged === null || sentFor.current === scope) return;
    sentFor.current = scope;
    if (firstShown(userId, orgId)) trackEvent('first_value_shown', { source, flagged_count: flagged });
  }, [flagged, userId, orgId, source]);

  const lookup = useMemo(() => evidenceLookup(store.requisitions, store.users), [store.requisitions, store.users]);
  const config = store.config;
  const rules = useMemo<SittingRuleOptions>(() => ({ countScorecardOnly: config.countScorecardOnlyInterviews ?? true, timezone: config.timezone, interviewSteps: config.interviewSteps, bookedKits }), [config.countScorecardOnlyInterviews, config.timezone, config.interviewSteps, bookedKits]);
  // Built on a click, never while rendering: the drawer's rounds read the events.
  const context = useCallback((): PhoneEvidenceContext => ({ events: store.events, lookup, rules, now: cutoff }), [store.events, lookup, rules, cutoff]);

  const openRole = useCallback((role: PhoneRole) => {
    opened('role');
    const title = roleTitle(role);
    const actions = [{ label: 'Open the role', onSelect: () => onRolePage(role.row.req.req_id) }];
    // The role itself: the openings the line's "to fill" counts, and its active applications.
    const roleOnly = rolesRequest({ title, roles: [role], lookup, description: '' });
    const groups = [
      { key: 'waiting', label: 'Waiting past the usual time', items: role.waiting },
      { key: 'close', label: 'Close to offer', items: role.closeToOffer },
      { key: 'parked', label: 'Parked', items: role.parked },
    ].filter(group => group.items.length > 0);
    const items = groups.flatMap(group => group.items);
    if (items.length) {
      // Every candidate the line counts, one section per count, rows built once.
      const list = candidateListRequest({ title, items, context: context(), description: '' });
      const rows = list.sections[0].rows;
      let at = 0;
      const sections = groups.map(group => {
        const section = evidenceSection(group.key, group.label, rows.slice(at, at + group.items.length), 'In stage since', 'stageScorecards');
        at += group.items.length;
        return section;
      });
      openEvidence({
        ...list,
        description: `On this role: waiting past the usual time for their stage with nothing booked, close to an offer, and parked (${ABANDONED_STAGE_DAYS} days or more in the stage, nothing booked); then the role with the openings it still has to fill.`,
        sections: [...sections, ...roleOnly.sections],
        note: [list.note, roleOnly.note].filter(Boolean).join(' '),
        actions,
      });
      return;
    }
    // Flagged with nobody waiting, close to offer or parked (no stage move on the role): its active applications.
    openEvidence({
      ...roleOnly,
      description: 'Nobody on this role is waiting past the usual time, close to an offer or parked. Its active applications, with the openings it still has to fill.',
      actions,
    });
  }, [openEvidence, context, lookup, onRolePage]);

  const openCount = useCallback((roles: PhoneRole[]) => {
    opened('count');
    openEvidence(rolesRequest({ title: FIRST_VISIT_ROLES_TITLE, roles, lookup, description: `${roles.length.toLocaleString()} open roles need attention by the Open Req Status rules (paused roles and review queues left out), with the openings each still has to fill and the active applications on it.` }));
  }, [openEvidence, lookup]);

  const openPage = useCallback((role: PhoneRole) => {
    opened('role_page');
    onRolePage(role.row.req.req_id);
  }, [onRolePage]);

  return <FirstVisitRolesView brief={brief} onRole={openRole} onCount={openCount} onRolePage={openPage} />;
}

const idle = () => {};

/**
 * The panel. Until it is known whether this is a Greenhouse org and, for one,
 * until its sync state has been read, skeleton rows only: no build and no
 * event, so a Greenhouse org mid-sync is never shown (or counted) a list
 * read without its interviews. While its interviews are still syncing it
 * says so and mounts no Open Req build; after that, the roles from the build.
 */
export function FirstVisitRoles({ checking = false, sync = null, loadedAt, ...props }: FirstVisitRolesProps) {
  if (checking || (sync && !sync.connected)) return <FirstVisitRolesView brief={null} onRole={idle} onCount={idle} onRolePage={idle} />;
  const syncing = sync ? interviewsStillSyncing(sync, loadedAt) : null;
  if (syncing) return <FirstVisitRolesView brief={null} syncing={syncing} onRole={idle} onCount={idle} onRolePage={idle} />;
  return <FirstVisitRolesLive {...props} />;
}

export default FirstVisitRoles;
