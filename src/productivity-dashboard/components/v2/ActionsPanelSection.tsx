// Actions Panel Section — extracted from CommandCenterV2.tsx
// Props-only presentational component (no useDashboard calls).
// Service calls (saveActionState) are handled via parent onMarkDone callback.
// NOTE: Does NOT include <AnimatedEntry> — shares grid wrapper with Bottlenecks in parent.
// An action row's owner and role link to their pages (common/EntityLink); a
// click anywhere else on the row opens the action, as it always has.

import React from 'react';
import { Zap, ChevronRight, CheckCircle2 } from 'lucide-react';
import { CommandCenterSectionHeader } from './CommandCenterSectionHeader';
import { TinyLabel } from './HeadingsV2';
import { EmptyStateV2 } from './EmptyStateV2';
import { Badge, IconButton } from '../common/controls';
import type { ControlTone } from '../common/controls';
import type { ActionItem } from '../../types/actionTypes';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useMask } from '../../contexts/DataMaskingContext';
import { isStaleAction, isUrgentAction } from '../../services/commandCenterService';
import { isPlaceholderRecruiterId } from '../../services/enrichment/selectors';
import { STALE_ATTENTION_LABEL } from '../../services/execReportService';
import { COMMAND_CENTER_PANEL_HELP } from '../../help/pageHelp/commandCenter';
import { EntityLink, type EntityKind } from './common/EntityLink';
import { personLineProps, useReportingLinesOn } from './common/personLine';
import { linkablePersonId } from '../../routes/entityPaths';

interface ActionsPanelSectionProps {
  openActions: ActionItem[];
  actionCount: number;
  onViewAll: () => void;
  onMarkDone: (actionId: string) => void;
  onSelectAction: (action: ActionItem) => void;
  /** Actions are still being computed — show placeholder rows, not an empty box. */
  isLoading?: boolean;
  /** Opens the full list showing one kind of action (actionKindOf). */
  onViewKind?: (kind: string) => void;
  /** The people the actions wait on (waitingOn), most urgent first; absent, the panel lists no people. */
  people?: WaitingOnPerson[];
  /** Opens the full list on one person's actions (AllActionsModal ownerKey: the owner's name). */
  onViewOwner?: (owner: string) => void;
  /** Opens the full list on one person's urgent actions. */
  onViewOwnerUrgent?: (owner: string) => void;
  /** Opens the full list with its people in the same order as here. */
  onViewPeople?: () => void;
  /** Opens the urgent actions: the header's count. */
  onViewUrgent?: () => void;
  /**
   * Which owners and roles have a page to open: the people and requisitions
   * in the loaded data. A team owner ("HM Team", "TA Ops") or a workspace-wide
   * action has none. Absent, names are plain text.
   */
  hasPage?: ActionPages;
}

export interface ActionPages {
  person: (id: string) => boolean;
  role: (reqId: string) => boolean;
}

/** This page's name on the pages its links open ("Back to Command Center"). */
const LINK_FROM = 'Command Center';

/** The page an action's owner has, by the kind of owner: a hiring manager's or a recruiter's; TA Ops is a team. */
function ownerPageKind(ownerType: ActionItem['owner_type']): EntityKind | null {
  if (ownerType === 'HIRING_MANAGER') return 'hm';
  if (ownerType === 'RECRUITER') return 'recruiter';
  return null;
}

/**
 * A name on an action row that opens its page. It sits above the row's
 * open-the-action overlay; a name with no page is plain text under it, so a
 * click on it still opens the action.
 */
function RowLink({ kind, id, children }: { kind: EntityKind; id: string; children: React.ReactNode }) {
  return <span className="relative z-[1]"><EntityLink kind={kind} id={id} from={LINK_FROM}>{children}</EntityLink></span>;
}

export interface WaitingOnPerson {
  /** The owner's name: the key the full list filters on. */
  name: string;
  /** The accounts behind the name (its actions' owner ids), for the reporting-line card. */
  ownerIds?: string[];
  /** "Hiring manager", "Recruiter", or both when one person holds actions as each. */
  roles: string[];
  open: number;
  urgent: number;
  /** Their most overdue live action, in days past due (due_in_days, negative when overdue); Infinity with none live. */
  mostOverdueLive: number;
  /** Their most overdue action, stale ones included. */
  mostOverdue: number;
}

/**
 * The people the open actions wait on, most urgent first: by urgent count,
 * then open count, then the longest overdue live action (stale cleanup sorts
 * after live work, as the queue does). People only: a hiring manager or a
 * recruiter with a real record, never a placeholder ("Unknown", "Unassigned"),
 * a team ("TA Ops") or someone who has left (`isPerson`, the people-list
 * rule). Each count is that person's rows in the full list, which filters on
 * the same name.
 */
export function waitingOn(actions: ActionItem[], isPerson: (a: ActionItem) => boolean = () => true): WaitingOnPerson[] {
  const byName = new Map<string, WaitingOnPerson>();
  for (const a of actions) {
    if (!a.owner_name || (a.owner_type !== 'HIRING_MANAGER' && a.owner_type !== 'RECRUITER')) continue;
    if (isPlaceholderRecruiterId(a.owner_id) || !isPerson(a)) continue;
    const p = byName.get(a.owner_name) ?? { name: a.owner_name, ownerIds: [], roles: [], open: 0, urgent: 0, mostOverdueLive: Infinity, mostOverdue: Infinity };
    if (linkablePersonId(a.owner_id) && !p.ownerIds?.includes(a.owner_id)) p.ownerIds?.push(a.owner_id);
    p.open += 1;
    if (isUrgentAction(a)) p.urgent += 1;
    if (!isStaleAction(a)) p.mostOverdueLive = Math.min(p.mostOverdueLive, a.due_in_days);
    p.mostOverdue = Math.min(p.mostOverdue, a.due_in_days);
    const role = ownerLabel(a.owner_type);
    if (!p.roles.includes(role)) p.roles.push(role);
    byName.set(a.owner_name, p);
  }
  return [...byName.values()].sort((a, b) => b.urgent - a.urgent || b.open - a.open
    || a.mostOverdueLive - b.mostOverdueLive || a.mostOverdue - b.mostOverdue || a.name.localeCompare(b.name));
}

/** A role in a narrow row: the app's short form for a hiring manager. */
const shortRole = (role: string) => (role === 'Hiring manager' ? 'HM' : role);

/** The kind an action is counted under: its title, with every pace step as one kind. */
export function actionKindOf(a: Pick<ActionItem, 'action_type' | 'title'>): string {
  return a.action_type === 'PACE_BEHIND' ? 'Waiting past pace' : a.title;
}

/**
 * A plain note of what waits on one person, to paste into Slack or an email:
 * one line per kind of action on each req, in the order given (the queue's
 * ranking), with how many candidates it covers and how overdue the oldest is.
 * No candidate names: the req and the count are enough to act on, and the
 * note leaves the app.
 */
export function actionNote(actions: ActionItem[]): string {
  const lines = new Map<string, { kind: string; req: string; people: number; due: number }>();
  for (const a of actions) {
    const kind = a.title;
    const key = `${kind}\u0000${a.req_id}`;
    const people = a.candidate_ids?.length ?? (a.application_id ? 1 : 0);
    const line = lines.get(key);
    if (line) {
      line.people += people;
      line.due = Math.min(line.due, a.due_in_days);
    } else {
      lines.set(key, { kind, req: a.req_title || 'a req', people, due: a.due_in_days });
    }
  }
  const body = [...lines.values()].map(({ kind, req, people, due }) => {
    const detail = [
      people > 1 ? `${people} candidates` : null,
      due < 0 ? `${people > 1 ? 'oldest ' : ''}${-due} ${due === -1 ? 'day' : 'days'} overdue` : null,
    ].filter(Boolean).join(', ');
    return `• ${kind}: ${req}${detail ? ` (${detail})` : ''}`;
  });
  return ['Waiting on you in Greenhouse:', ...body].join('\n');
}

/** One priority vocabulary for the whole app: P0 blocks, P1 slows, P2 informs. */
export const PRIORITY_TONE: Record<string, ControlTone> = {
  P0: 'destructive',
  P1: 'warning',
  P2: 'neutral',
};

/** A panel row's priority as the slim left stripe the Bottlenecks rows carry; P2 informs and goes unmarked. */
const PRIORITY_STRIPE: Record<string, string> = {
  P0: 'hsl(var(--destructive))',
  P1: 'hsl(var(--warning))',
};

export const PRIORITY_MEANING: Record<string, string> = {
  P0: 'P0 — blocks execution',
  P1: 'P1 — slows execution',
  P2: 'P2 — informational',
};

/** The scale in one line; it lives with the page's other help rules. */
export { PRIORITY_SCALE } from './commandCenterHelpers';

/** Owner vocabulary matches AllActionsModal, which this panel opens. */
export function ownerLabel(ownerType: ActionItem['owner_type']): string {
  if (ownerType === 'HIRING_MANAGER') return 'Hiring manager';
  if (ownerType === 'RECRUITER') return 'Recruiter';
  return 'TA Ops';
}

function ActionRowSkeleton() {
  return (
    <div className="flex w-full items-start gap-3 px-4 py-3">
      <div className="w-full animate-pulse space-y-2">
        <div className="h-4 w-3/4 rounded bg-muted" />
        <div className="h-3 w-1/2 rounded bg-muted" />
      </div>
    </div>
  );
}

export function ActionsPanelSection({
  openActions,
  actionCount,
  onViewAll,
  onMarkDone,
  onSelectAction,
  isLoading = false,
  onViewKind,
  people = [],
  onViewOwner,
  onViewOwnerUrgent,
  onViewPeople,
  onViewUrgent,
  hasPage,
}: ActionsPanelSectionProps) {
  const showSkeleton = isLoading && openActions.length === 0;
  const rowId = React.useId();
  const isMobile = useIsMobile();
  // The owner's name, masked when the data-masking provider is on, as the
  // modal prints it: five "Hiring decision needed · Hiring manager" rows gave
  // the reader nobody to chase.
  const { mask } = useMask();
  const linesOn = useReportingLinesOn();
  // A 400px scroll box inside a scrolling page steals the page scroll on
  // touch. On a phone the panel shows three rows and sends the rest to the
  // full-screen list instead.
  const visibleCount = isMobile ? 3 : 5;
  // Tagged, not re-ranked: an action whose candidate has waited past the
  // existing stale rule (STALE_ACTION_DAYS) says so, and the header counts them.
  const staleCount = openActions.filter(isStaleAction).length;
  const urgentCount = openActions.filter(isUrgentAction).length;
  // Who the work waits on: a TA leader's week is nudging people, not reading 261 rows.
  const peopleShown = isMobile ? 3 : 5;
  // Every kind with its count, so what sits below the first five is still seen.
  const kinds = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const a of openActions) m.set(actionKindOf(a), (m.get(actionKindOf(a)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [openActions]);

  return (
    <section>
      {/* The same header as Bottlenecks beside it, so the titles line up. The
          way to the full list is once, under the last row: a second "View
          all" up here said the same thing twice. */}
      <CommandCenterSectionHeader
        icon={Zap}
        title="Actions"
        help={COMMAND_CENTER_PANEL_HELP.actions}
        badge={(
          <>
            {/* The answer above says "N urgent actions": the same count, here where they are. */}
            {/* The count opens its rows; the negative margins keep the 44px target from growing the header. */}
            {!showSkeleton && urgentCount > 0 && (onViewUrgent ? (
              <button
                type="button"
                onClick={onViewUrgent}
                aria-label={`${urgentCount} urgent actions: show them`}
                title={PRIORITY_MEANING.P0}
                className="-mx-1 -my-2 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full px-1 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <Badge tone="destructive">{urgentCount} urgent</Badge>
              </button>
            ) : <Badge tone="destructive" title={PRIORITY_MEANING.P0}>{urgentCount} urgent</Badge>)}
            {!showSkeleton && <Badge tone="neutral">{actionCount} open</Badge>}
            {!showSkeleton && staleCount > 0 && (
              <Badge tone="neutral" title={`${staleCount} of these sit on candidates past the stale rule: ${STALE_ATTENTION_LABEL}`}>
                {staleCount} stale
              </Badge>
            )}
          </>
        )}
      />
      {/* Unified Action Queue: at most five rows, so no inner scroller */}
      <div className="glass-panel overflow-hidden">
        {!showSkeleton && onViewKind && kinds.length > 1 && (
          <div className="flex flex-wrap gap-x-4 gap-y-0.5 border-b border-border px-4 py-2">
            {kinds.map(([kind, n]) => (
              <button
                key={kind}
                type="button"
                onClick={() => onViewKind(kind)}
                className="min-h-[44px] rounded text-left text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0 md:py-1"
              >
                <span className="font-semibold tabular-nums text-foreground">{n}</span> {kind.toLowerCase()}
              </button>
            ))}
          </div>
        )}
        {!showSkeleton && onViewOwner && people.length > 0 && (
          <div className="border-b border-border px-4 pb-2 pt-3" data-waiting-on>
            <div className="flex items-baseline justify-between gap-2">
              <TinyLabel>Waiting on</TinyLabel>
              {/* How many; the order (most urgent first) is in the page's help. */}
              <span className="text-xs text-muted-foreground">{people.length.toLocaleString()} {people.length === 1 ? 'person' : 'people'}</span>
            </div>
            <ul className="mt-1">
              {people.slice(0, peopleShown).map(p => {
                const name = mask(p.name, 'name');
                const roles = p.roles.join(' and ').toLowerCase();
                return (
                  <li key={p.name} className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onViewOwner(p.name)}
                      aria-label={`${name}, ${roles}: ${p.open} open. Show their actions`}
                      className="-ml-2 flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-md pl-2 pr-1 text-left outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-[36px]"
                    >
                      {/* The name gives way before the role, which is short. */}
                      <span className="min-w-0 truncate text-sm text-foreground" {...personLineProps(p.ownerIds, linesOn)}>{name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{p.roles.map(shortRole).join(' · ')}</span>
                      <span className="ml-auto w-16 shrink-0 text-right text-xs tabular-nums text-muted-foreground">{p.open} open</span>
                    </button>
                    {/* Urgent opens only their urgent rows; a column of its own, held even when empty. */}
                    {p.urgent > 0 && onViewOwnerUrgent ? (
                      <button
                        type="button"
                        onClick={() => onViewOwnerUrgent(p.name)}
                        aria-label={`${name}: ${p.urgent} urgent ${p.urgent === 1 ? 'action' : 'actions'}. Show them`}
                        className="-mr-2 flex min-h-[44px] w-20 shrink-0 items-center justify-end rounded-md px-2 text-xs font-medium tabular-nums text-destructive outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-[36px]"
                      >
                        {p.urgent} urgent
                      </button>
                    ) : (
                      <span className="-mr-2 w-20 shrink-0" aria-hidden="true" />
                    )}
                  </li>
                );
              })}
            </ul>
            {people.length > peopleShown && (
              <button
                type="button"
                onClick={onViewPeople ?? onViewAll}
                className="flex min-h-[44px] items-center gap-1 rounded text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-[32px]"
              >
                {people.length - peopleShown} more {people.length - peopleShown === 1 ? 'person' : 'people'}
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
        <div className="divide-y divide-border">
          {showSkeleton ? (
            <>
              <ActionRowSkeleton />
              <ActionRowSkeleton />
              <ActionRowSkeleton />
            </>
          ) : openActions.length === 0 ? (
            <EmptyStateV2 className="px-6 py-6" size="sm" title="No open actions" />
          ) : (
            openActions.slice(0, visibleCount).map((action) => {
              const ownerKind = ownerPageKind(action.owner_type);
              const ownerLinked = !!ownerKind && !!hasPage?.person(action.owner_id);
              const roleLinked = action.req_id !== 'general' && !!hasPage?.role(action.req_id);
              const detailsId = `${rowId}-${action.action_id}`;
              const ownerName = action.owner_name ? mask(action.owner_name, 'name') : null;
              return (
              <div
                key={action.action_id}
                data-action-priority={action.priority}
                className="group relative flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/30"
              >
                {/* Priority rides the left edge, as a bottleneck's severity does beside
                    it: five rows of red P0 chips made every row equally loud. */}
                {PRIORITY_STRIPE[action.priority] && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute left-0 top-3 bottom-3 w-[3px] rounded-r-full"
                    style={{ backgroundColor: PRIORITY_STRIPE[action.priority] }}
                  />
                )}
                <div className="min-w-0 flex-1">
                  {/* The row's button: its overlay covers the whole row, so a
                      click anywhere but a name or Mark done opens the action. */}
                  <button
                    type="button"
                    onClick={() => onSelectAction(action)}
                    title={PRIORITY_MEANING[action.priority] ?? action.priority}
                    aria-describedby={detailsId}
                    className="block w-full min-w-0 text-left rounded outline-none after:absolute after:inset-0 after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring/50"
                  >
                    <span className="mb-1 block truncate text-sm font-medium text-foreground transition-colors group-hover:text-accent">
                      {action.title}
                      <span className="sr-only">, {PRIORITY_MEANING[action.priority] ?? action.priority}</span>
                    </span>
                  </button>
                  <div id={detailsId}>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      {/* Who to chase: the owner's name, in the row's strongest small
                          type, their role beside it. With no name, the role alone. */}
                      {ownerName ? (
                        <>
                          <span className="text-xs font-medium text-foreground" {...(ownerLinked && ownerKind ? {} : personLineProps(linkablePersonId(action.owner_id) ? action.owner_id : null, linesOn))}>
                            {ownerLinked && ownerKind ? <RowLink kind={ownerKind} id={action.owner_id}>{ownerName}</RowLink> : ownerName}
                          </span>
                          <span className="text-xs text-muted-foreground">{ownerLabel(action.owner_type)}</span>
                        </>
                      ) : (
                        <span className="text-xs font-medium text-foreground">{ownerLabel(action.owner_type)}</span>
                      )}
                      {isStaleAction(action) && (
                        <span className="text-xs italic text-muted-foreground">{STALE_ATTENTION_LABEL}</span>
                      )}
                      {action.req_title && (
                        <span className="min-w-0 truncate text-xs text-muted-foreground">
                          {/* On a phone the req takes its own line, so no dot leads it. */}
                          <span aria-hidden="true" className="mr-2 hidden md:inline">·</span>
                          {roleLinked ? <RowLink kind="role" id={action.req_id}><span className="min-w-0 truncate">{action.req_title}</span></RowLink> : action.req_title}
                        </span>
                      )}
                    </div>
                    {action.evidence?.short_reason && (
                      <div className="mt-1 text-xs text-muted-foreground">{action.evidence.short_reason}</div>
                    )}
                  </div>
                </div>
                <IconButton
                  aria-label={`Mark "${action.title}" as done`}
                  title="Mark done"
                  onClick={(e) => {
                    e.stopPropagation();
                    onMarkDone(action.action_id);
                  }}
                  className="relative z-[1] mt-1 shrink-0 hover:text-success"
                >
                  <CheckCircle2 className="h-4 w-4" />
                </IconButton>
              </div>
              );
            })
          )}
        </div>
        {/* The way to the rest sits under the last row, where the reader
            finishes the list, at every width. */}
        {!showSkeleton && actionCount > visibleCount && (
          <div className="border-t border-border">
            <button
              type="button"
              onClick={onViewAll}
              className="flex min-h-[44px] w-full items-center justify-center gap-1 text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-muted/30 hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
            >
              View all {actionCount} actions
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
