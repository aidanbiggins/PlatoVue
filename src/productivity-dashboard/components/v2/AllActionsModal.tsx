// All Actions Modal — extracted from CommandCenterV2.tsx
// Props-only presentational component (no useDashboard calls).
// Service calls (saveActionState) are handled via parent onMarkDone callback.

import React, { useId, useLayoutEffect, useMemo, useState } from 'react';
import { Zap, CheckCircle2, Clock, ExternalLink, ChevronRight, Copy, Check } from 'lucide-react';
import { GlassModal } from '../common';
import { TinyLabel } from './HeadingsV2';
import { Badge, Button, Chip, Select } from '../common/controls';
import { PRIORITY_TONE, PRIORITY_MEANING, ownerLabel, actionKindOf, actionNote } from './ActionsPanelSection';
import { isStaleAction } from '../../services/commandCenterService';
import { STALE_ATTENTION_LABEL } from '../../services/execReportService';
import type { ActionItem } from '../../types/actionTypes';
import { useMask } from '../../contexts/DataMaskingContext';
import { CandidateLabel, CandidateNamesScope } from './common/CandidateLabel';
import { copyText } from './common/copyText';
import { OverlayEntityLink } from './OverlayEntityLink';
import type { EntityKind } from './common/EntityLink';
import { personLineProps, useReportingLinesOn } from './common/personLine';
import { linkablePersonId } from '../../routes/entityPaths';

interface AllActionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  actions: ActionItem[];
  actionCount: number;
  onMarkDone: (actionId: string) => void;
  /** Deep link into Greenhouse for the action's application, when the row carries the ids. */
  greenhouseUrlFor?: (applicationId: string) => string | null;
  /**
   * Opens the action's detail. The second argument is the list as shown here
   * (filtered, grouped by owner), so Back / Next walk the order on screen.
   */
  onSelectAction?: (action: ActionItem, shownOrder: ActionItem[]) => void;
  /** Opens on live or stale actions only (the alert strip's two links). */
  initialStale?: 'live' | 'stale';
  /** Opens on one kind of action (actionKindOf: a title, or every pace step together). */
  initialKind?: string;
  /** Opens every person an action is about (an action with candidate_ids). */
  onOpenPeople?: (action: ActionItem) => void;
  /**
   * Opened from "N urgent actions (P0)": show only the urgent (P0)
   * actions first, with a control to show the whole queue.
   */
  initialPriority?: 'P0';
  /** Opens on one owner's actions (ownerKey), every priority and kind: the panel's "Waiting on" names. */
  initialOwner?: string;
  /**
   * Owner names in the order to list them (the panel's "Waiting on", most
   * urgent first): the groups and the Owner list follow it, anyone not in it
   * after. Absent, a group sits where its first action does.
   */
  ownerRank?: string[];
}

/**
 * One person's queue as a note to send them (actionNote): the step after
 * "Waiting on" names who to chase. Copies only; nothing is sent from here.
 */
function CopyNoteButton({ actions, name }: { actions: ActionItem[]; name: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  React.useEffect(() => {
    if (state === 'idle') return;
    const t = window.setTimeout(() => setState('idle'), 2500);
    return () => window.clearTimeout(t);
  }, [state]);
  return (
    <>
      <Button
        variant="secondary"
        icon={state === 'copied' ? Check : Copy}
        onClick={() => { void copyText(actionNote(actions)).then(ok => setState(ok ? 'copied' : 'failed')); }}
        aria-label={`Copy a note to ${name} listing the ${actions.length} ${actions.length === 1 ? 'action' : 'actions'} shown`}
        title="A plain list of what waits on them, by req, to paste into Slack or email. No candidate names."
        className="min-w-[8.5rem]"
        data-testid="copy-action-note"
      >
        {state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : 'Copy note'}
      </Button>
      <span className="sr-only" role="status">{state === 'copied' ? 'Note copied' : state === 'failed' ? 'The note could not be copied' : ''}</span>
    </>
  );
}

type Priority = 'P0' | 'P1' | 'P2';
const PRIORITIES: Priority[] = ['P0', 'P1', 'P2'];

/**
 * Owner ids the action services give a team, not a person: "all_recruiters"
 * and "all_hms" (actionQueueService, preMortemService), "ta_ops_team" (the
 * queue's default and rebalanceActionService), "ta-ops" (scenario plans).
 */
const TEAM_OWNER_IDS = new Set(['all_recruiters', 'all_hms', 'ta_ops_team', 'ta-ops']);

/** The page an action's owner opens: a recruiter's or a hiring manager's. A team, or TA Ops, has none. */
export function actionOwnerLink(action: Pick<ActionItem, 'owner_type' | 'owner_id'>): { kind: Extract<EntityKind, 'recruiter' | 'hm'>; id: string } | null {
  if (!action.owner_id || TEAM_OWNER_IDS.has(action.owner_id)) return null;
  if (action.owner_type === 'RECRUITER') return { kind: 'recruiter', id: action.owner_id };
  if (action.owner_type === 'HIRING_MANAGER') return { kind: 'hm', id: action.owner_id };
  return null;
}

/** The requisition an action is on; 'general' is the queue's word for none. */
export const actionRoleId = (action: Pick<ActionItem, 'req_id'>): string | null => (action.req_id && action.req_id !== 'general' ? action.req_id : null);

/**
 * The owner a row is grouped and filtered under: the person when named, else
 * the role, kept apart from names ("role:TA_OPS"), so an action owned by the
 * team named "TA Ops" never shares a group with unnamed ones.
 */
export function ownerKey(action: ActionItem): string {
  return action.owner_name || `role:${action.owner_type}`;
}

export function AllActionsModal({ isOpen, onClose, actions, actionCount, onMarkDone, greenhouseUrlFor, onSelectAction, onOpenPeople, initialPriority, initialKind, initialStale, initialOwner, ownerRank }: AllActionsModalProps) {
  const { mask } = useMask();
  const linesOn = useReportingLinesOn();
  const ownerSelectId = useId();
  // Each opening starts from the filter it was opened with (a layout effect,
  // so a reopened modal never paints the previous opening's full list first).
  // The three slices are pure client-side filters over the actions prop:
  // priority, kind (the action's title) and owner.
  const [priority, setPriority] = useState<Priority | null>(initialPriority ?? null);
  const [kind, setKind] = useState<string | null>(initialKind ?? null);
  const [staleOnly, setStaleOnly] = useState<'live' | 'stale' | null>(initialStale ?? null);
  const [owner, setOwner] = useState<string>(initialOwner ?? '');
  useLayoutEffect(() => {
    if (isOpen) {
      setPriority(initialPriority ?? null);
      setKind(initialKind ?? null);
      setStaleOnly(initialStale ?? null);
      setOwner(initialOwner ?? '');
    }
  }, [isOpen, initialPriority, initialKind, initialStale, initialOwner]);

  // Counts for the chips come from the queue, or from the one owner shown, so
  // a chip always says how many it would show.
  const scoped = useMemo(() => (owner === '' ? actions : actions.filter(a => ownerKey(a) === owner)), [actions, owner]);
  const priorityCounts = useMemo(() => {
    const m = new Map<Priority, number>();
    for (const a of scoped) m.set(a.priority as Priority, (m.get(a.priority as Priority) ?? 0) + 1);
    return m;
  }, [scoped]);
  const kinds = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of scoped) m.set(a.title, (m.get(a.title) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [scoped]);
  // A group keyed by a person's name is masked; one keyed by a role
  // ("Hiring manager", for an action with no owner name) is not a name.
  const namedOwners = useMemo(() => new Set(actions.map(a => a.owner_name).filter((n): n is string => !!n)), [actions]);
  // A role group reads as its role; beside a named group of the same words
  // (the team named "TA Ops"), it says it has no name, so the two never read alike.
  const showOwner = (key: string) => {
    if (!key.startsWith('role:')) return namedOwners.has(key) ? mask(key, 'name') : key;
    const role = ownerLabel(key.slice(5) as ActionItem['owner_type']);
    return namedOwners.has(role) ? `${role}, no name recorded` : role;
  };
  // Where an owner sits in the given order; anyone not in it comes after.
  const rankOf = useMemo(() => {
    const rank = new Map((ownerRank ?? []).map((name, i) => [name, i] as const));
    return (key: string) => rank.get(key) ?? Infinity;
  }, [ownerRank]);
  const owners = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of actions) m.set(ownerKey(a), (m.get(ownerKey(a)) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => rankOf(a[0]) - rankOf(b[0]) || b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [actions, rankOf]);

  const shownActions = actions.filter(a =>
    (priority === null || a.priority === priority) &&
    (kind === null || a.title === kind || actionKindOf(a) === kind) &&
    (staleOnly === null || (staleOnly === 'stale') === isStaleAction(a)) &&
    (owner === '' || ownerKey(a) === owner)
  );
  const filtered = priority !== null || kind !== null || owner !== '' || staleOnly !== null;
  const clearFilters = () => { setPriority(null); setKind(null); setOwner(''); setStaleOnly(null); };

  // With no owner chosen the list groups by owner, each group headed by the
  // name and its count, so "everything waiting on one manager" reads as one
  // block. Groups keep the queue's ranking (a group sits where its first,
  // highest-ranked action does), or the order given (ownerRank).
  const groups = useMemo(() => {
    if (owner !== '') return [{ key: owner, actions: shownActions }];
    const byOwner = new Map<string, ActionItem[]>();
    for (const a of shownActions) {
      const k = ownerKey(a);
      const list = byOwner.get(k);
      if (list) list.push(a); else byOwner.set(k, [a]);
    }
    const listed = [...byOwner.entries()].map(([key, list]) => ({ key, actions: list }));
    // A stable sort: owners outside the order keep the queue's.
    return ownerRank ? listed.sort((a, b) => rankOf(a.key) - rankOf(b.key)) : listed;
  }, [shownActions, owner, ownerRank, rankOf]);

  // The order on screen, group by group: what Back / Next in the detail walk.
  const shownOrder = useMemo(() => groups.flatMap(g => g.actions), [groups]);

  const candidateIds = shownActions.map(a => a.application_id).filter((id): id is string => !!id);
  // Tagged and counted, not re-ranked (the existing stale rule).
  const staleCount = shownActions.filter(isStaleAction).length;
  const staleText = staleCount > 0 ? ` · ${staleCount} stale` : '';
  const priorityOnly = priority !== null && kind === null && owner === '' && staleOnly !== 'stale';
  const description = filtered
    ? `${shownActions.length}${priorityOnly && priority === 'P0' ? ' urgent (P0)' : ''} of ${actionCount} actions${staleText}`
    : `${actionCount} actions requiring attention${staleText}`;

  return (
    <GlassModal
      open={isOpen}
      title="Action queue"
      size="md"
      onClose={onClose}
      icon={<Zap className="h-5 w-5 text-accent" />}
      description={description}
      toolbar={
        // Pinned under the title: priority, kind and owner, each a slice of
        // the actions prop. The chips carry the panel's vocabulary and say
        // what each code means on hover.
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter actions">
            {PRIORITIES.filter(p => (priorityCounts.get(p) ?? 0) > 0).map(p => (
              <Chip
                key={p}
                selected={priority === p}
                onClick={() => setPriority(priority === p ? null : p)}
                title={PRIORITY_MEANING[p]}
              >
                {`${p} · ${priorityCounts.get(p)}`}
              </Chip>
            ))}
            {kinds.length > 1 && kinds.map(([title, count]) => (
              <Chip key={title} selected={kind === title} onClick={() => setKind(kind === title ? null : title)}>
                {title} · {count}
              </Chip>
            ))}
          </div>
          {owners.length > 1 && (
            <div className="flex flex-wrap items-center gap-2">
              <label id={`${ownerSelectId}-label`} htmlFor={ownerSelectId} className="text-xs text-muted-foreground">Owner</label>
              <Select
                id={ownerSelectId}
                labelledBy={`${ownerSelectId}-label`}
                value={owner}
                onChange={setOwner}
                allowEmpty
                placeholder="All owners"
                options={owners.map(([name, count]) => ({ value: name, label: showOwner(name), hint: `${count} ${count === 1 ? 'action' : 'actions'}` }))}
                className="min-w-[14rem]"
              />
              {/* A person's own queue can go to them as a note. */}
              {owner !== '' && !owner.startsWith('role:') && shownActions.length > 0 && (
                <CopyNoteButton actions={shownActions} name={showOwner(owner)} />
              )}
            </div>
          )}
        </div>
      }
      footer={
        <p className="text-xs text-muted-foreground md:mr-auto">
          Actions are generated from HM pending reviews, system recommendations, and Ask PlatoVue action plans.
        </p>
      }
    >
      <CandidateNamesScope candidateIds={candidateIds}>
      {filtered && (
        <Button variant="link" onClick={clearFilters} className="mb-2">
          Show all {actionCount}
        </Button>
      )}
      <div className="space-y-4">
        {groups.map(group => (
          <section key={group.key} aria-label={`${showOwner(group.key)} · ${group.actions.length}`}>
            {owner === '' && (
              <div className="mb-2 flex items-center gap-2">
                <TinyLabel {...personLineProps(group.key.startsWith('role:') ? null : [...new Set(group.actions.map(a => a.owner_id).filter(linkablePersonId))], linesOn)}>{showOwner(group.key)}</TinyLabel>
                <Badge tone="neutral">{group.actions.length}</Badge>
              </div>
            )}
            <div className="space-y-3">
        {group.actions.map((action) => {
          const roleLabel = ownerLabel(action.owner_type);
          const ownerLink = actionOwnerLink(action);
          const ghUrl = action.application_id && greenhouseUrlFor ? greenhouseUrlFor(action.application_id) : null;
          return (
            <div
              key={action.action_id}
              className="rounded-lg border border-border bg-muted/20 overflow-hidden"
            >
              {/* Card Header. On a phone the Mark done button takes its own
                  full-width row under the title, so the title keeps one line
                  beside the priority badge; from md up it sits on the right. */}
              <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-border/50">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {onSelectAction ? (
                    <button
                      type="button"
                      onClick={() => onSelectAction(action, shownOrder)}
                      className="inline-flex items-center gap-1 min-h-[44px] -my-2 rounded-md text-sm font-semibold text-foreground hover:text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring/50 text-left"
                    >
                      {action.title}
                      <ChevronRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                    </button>
                  ) : (
                    <span className="text-sm font-semibold text-foreground">{action.title}</span>
                  )}
                  {/* The panel's vocabulary and tones: P0 blocks, P1 slows, P2 informs. */}
                  <Badge
                    tone={PRIORITY_TONE[action.priority] ?? 'neutral'}
                    aria-label={PRIORITY_MEANING[action.priority] ?? action.priority}
                    title={PRIORITY_MEANING[action.priority] ?? action.priority}
                    className="shrink-0"
                  >
                    {action.priority}
                  </Badge>
                </div>
                <Button
                  variant="secondary"
                  icon={CheckCircle2}
                  onClick={() => onMarkDone(action.action_id)}
                  fullWidthOnMobile
                  className="basis-full md:basis-auto shrink-0 hover:text-success"
                >
                  Mark done
                </Button>
              </div>

              {/* Card Body */}
              <div className="px-4 py-3 space-y-2">
                {/* Key details */}
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {action.application_id && (
                    <div className="inline-flex items-center gap-1">
                      <span className="text-muted-foreground">Candidate:</span>{' '}
                      {ghUrl ? (
                        <a
                          href={ghUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-foreground underline-offset-2 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded"
                          title="Open in Greenhouse"
                        >
                          <CandidateLabel candidateId={action.application_id} link={false} />
                          <ExternalLink className="w-3.5 h-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        </a>
                      ) : (
                        <CandidateLabel candidateId={action.application_id} link={false} className="text-foreground" />
                      )}
                    </div>
                  )}
                  {action.req_title && (
                    <div>
                      <span className="text-muted-foreground">Req:</span>{' '}
                      <span className="text-foreground"><OverlayEntityLink kind="role" id={actionRoleId(action)} from="Command Center" onLeave={onClose}>{action.req_title}</OverlayEntityLink></span>
                    </div>
                  )}
                  <div>
                    <span className="text-muted-foreground">Owner:</span>{' '}
                    <span className="text-foreground">{action.owner_name
                      ? <OverlayEntityLink kind={ownerLink?.kind ?? 'recruiter'} id={ownerLink?.id} from="Command Center" onLeave={onClose}>{mask(action.owner_name)}</OverlayEntityLink>
                      : roleLabel}</span>
                  </div>
                </div>

                {isStaleAction(action) && (
                  <div className="text-xs italic text-muted-foreground">{STALE_ATTENTION_LABEL}</div>
                )}

                {/* Status */}
                {action.evidence?.short_reason && (
                  <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                    <span className="text-foreground">{action.evidence.short_reason}</span>
                    {onOpenPeople && (action.candidate_ids?.length ?? 0) > 1 && (
                      <button type="button" onClick={() => onOpenPeople(action)} className="ml-1 min-h-[44px] shrink-0 font-medium text-primary underline-offset-2 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded md:min-h-0">
                        See the {action.candidate_ids!.length} people
                      </button>
                    )}
                  </div>
                )}

                {/* Recommended action */}
                {action.recommended_steps && action.recommended_steps.length > 0 && (
                  <div className="pt-2 border-t border-border/50">
                    <TinyLabel className="mb-2">Next step</TinyLabel>
                    {action.recommended_steps.map((step, stepIdx) => (
                      <p key={stepIdx} className="text-sm text-foreground leading-relaxed">
                        {step}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
            </div>
          </section>
        ))}
        {shownActions.length === 0 && (
          <p className="py-6 text-center text-sm text-muted-foreground">No action matches these filters.</p>
        )}
      </div>
      </CandidateNamesScope>
    </GlassModal>
  );
}
