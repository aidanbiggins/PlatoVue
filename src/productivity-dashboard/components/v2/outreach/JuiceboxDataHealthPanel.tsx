/**
 * JuiceboxDataHealthPanel — Data Health's word on Juicebox outreach, for
 * everyone, members included (they cannot open Settings):
 *
 *   - where the connection stands (a badge and the shared status notice);
 *   - when it last synced, when the next sign-in falls due, and how many
 *     weeks PlatoVue holds, with the ones never synced said as such;
 *   - the Juicebox users PlatoVue cannot match to a person by email, each
 *     opening their weekly rows. Admins also see the email the match failed on.
 *
 * It looks at every week PlatoVue holds (services/juiceboxDataHealth.ts),
 * never feeds the hygiene score, and shows nothing where Juicebox is not
 * available, or to a member while it is not connected.
 */
import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { Badge, type ControlTone } from '../../common/controls';
import { PanelTitle } from '../HeadingsV2';
import { DataTableV2, type DataTableColumn, type SortDirection } from '../table';
import { EmptyStateV2 } from '../EmptyStateV2';
import { useEvidence } from '../evidence';
import { NA } from '../format';
import { useMask } from '../../../contexts/DataMaskingContext';
import { OutreachStatusNotice } from './OutreachStatusNotice';
import { outreachEvidence } from '../../../services/evidenceRows';
import { OUTREACH_LABELS, weekLabel } from '../../../services/outreachService';
import type { JuiceboxHealthFacts } from '../../../services/juiceboxDataHealth';
import type { OutreachPerson, OutreachStatus, OutreachSummary } from '../../../types/outreach';

export interface JuiceboxDataHealthPanelProps {
  summary: OutreachSummary;
  facts: JuiceboxHealthFacts;
  isAdmin: boolean;
  /** Read the outreach again; offered beside a failed weekly-numbers read. */
  onRetry?: () => Promise<void>;
}

interface UnmatchedRow {
  key: string;
  /** The Juicebox name, masked; the dash when no owner was recorded. */
  user: string;
  why: string;
  /** Admins only, masked. */
  email: string | null;
  contacted: number;
  agentAuto: number;
  lastActive: string | null;
  /** What the drawer is titled by. */
  drawerName: string;
}

/** The badge beside the title: the connection's state in two words. */
function statusBadge(status: OutreachStatus): { tone: ControlTone; label: string } {
  switch (status.kind) {
    case 'loading': return { tone: 'neutral', label: 'Checking' };
    case 'not_connected': return { tone: 'neutral', label: 'Not connected' };
    case 'disconnected': return { tone: 'warning', label: 'Disconnected' };
    case 'first_sync': return { tone: 'info', label: 'First sync running' };
    case 'first_sync_failed': return { tone: 'warning', label: 'First sync did not finish' };
    case 'reauth_required': return { tone: 'warning', label: 'Sign-in needed' };
    case 'no_analytics': return { tone: 'warning', label: 'No analytics access' };
    case 'status_unreadable': return { tone: 'warning', label: 'Could not check' };
    case 'rows_unreadable': return { tone: 'warning', label: 'Could not read' };
    default:
      if (status.syncing) return { tone: 'info', label: 'Syncing' };
      if (status.stalled) return { tone: 'warning', label: 'Sync stopped' };
      if (status.reauthSoon) return { tone: 'warning', label: 'Sign-in due soon' };
      return { tone: 'success', label: 'Connected' };
  }
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export function JuiceboxDataHealthPanel({ summary, facts, isAdmin, onRetry }: JuiceboxDataHealthPanelProps) {
  const { mask } = useMask();
  const { openEvidence } = useEvidence();
  const [sort, setSort] = useState<{ column: string; direction: SortDirection }>({ column: 'contacted', direction: 'desc' });

  const rows = useMemo<UnmatchedRow[]>(() => facts.unmatched.map((person: OutreachPerson) => {
    const name = person.name ? mask(person.name, 'name') : person.fallbackLabel;
    return {
      key: person.key,
      user: person.kind === 'no_owner' ? NA : name,
      why: person.kind === 'no_owner' ? OUTREACH_LABELS.noOwner : person.why ? OUTREACH_LABELS.why[person.why] : OUTREACH_LABELS.notMatched,
      email: isAdmin && person.email ? mask(person.email, 'email') : null,
      contacted: person.totals.contacted,
      agentAuto: person.totals.byEnrolledBy.agent_auto,
      lastActive: person.lastActiveWeek,
      drawerName: person.kind === 'no_owner' ? OUTREACH_LABELS.noOwner : name,
    };
  }), [facts.unmatched, mask, isAdmin]);

  const sorted = useMemo(() => {
    const dir = sort.direction === 'asc' ? 1 : -1;
    const key = sort.column as keyof UnmatchedRow;
    return [...rows].sort((a, b) => {
      const av = a[key];
      const bv = b[key];
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      return (typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv))) * dir;
    });
  }, [rows, sort]);

  const kind = summary.status.kind;
  if (kind === 'unavailable' || (kind === 'not_connected' && !isAdmin)) return null;

  const { status } = summary;
  const badge = statusBadge(status);
  const showFacts = kind !== 'loading' && kind !== 'not_connected';
  // Nothing was ever read (the weekly rows could not be, or the first sync
  // never finished): the weeks held are unknown, not none, and there is no
  // list to show. The notice says why.
  const couldNotRead = !facts.firstWeek && (kind === 'rows_unreadable' || kind === 'first_sync_failed');

  const openRow = (row: UnmatchedRow) => openEvidence(outreachEvidence(summary, {
    measure: 'contacted',
    personKey: row.key,
    title: `${row.drawerName} · ${OUTREACH_LABELS.contacted.toLowerCase()}`,
  }));

  const columns: DataTableColumn<UnmatchedRow>[] = [
    { key: 'user', header: 'Juicebox user', sortable: true, render: r => <span className="text-foreground">{r.user}</span> },
    { key: 'why', header: 'Why', sortable: true, render: r => <span className="text-muted-foreground">{r.why}</span> },
    ...(isAdmin ? [{ key: 'email', header: 'Email', sortable: true, render: (r: UnmatchedRow) => <span className="text-muted-foreground">{r.email ?? NA}</span> }] : []),
    { key: 'contacted', header: OUTREACH_LABELS.contacted, sortable: true, align: 'right', cellClass: ' tabular-nums', render: r => r.contacted.toLocaleString() },
    { key: 'agentAuto', header: OUTREACH_LABELS.agentAuto, sortable: true, align: 'right', cellClass: ' tabular-nums', render: r => r.agentAuto.toLocaleString() },
    { key: 'lastActive', header: 'Last active week', sortable: true, render: r => (r.lastActive ? weekLabel(r.lastActive) : NA) },
  ];

  const lastLabel = facts.lastIsThisWeek ? 'this week' : facts.lastWeek ? `the week of ${weekLabel(facts.lastWeek)}` : null;

  return (
    <section className="glass-panel p-4 space-y-4" aria-label="Juicebox outreach data">
      <div className="flex flex-wrap items-center gap-2">
        <PanelTitle>Juicebox outreach data</PanelTitle>
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </div>

      <OutreachStatusNotice summary={summary} isAdmin={isAdmin} showScope={false} onRetry={onRetry} />

      {/* Nothing read: the badge and the notice already say so; a list of
          "Not yet / — / Could not read" would say it a third time. */}
      {showFacts && !couldNotRead && (
        <dl className="grid grid-cols-1 sm:grid-cols-[max-content_1fr] gap-x-6 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Last synced</dt>
          <dd>
            {status.lastSyncedAt ? format(status.lastSyncedAt, 'MMM d, h:mm a') : status.syncing ? 'First sync running…' : 'Not yet'}
            {status.syncing && status.lastSyncedAt ? <span className="text-muted-foreground"> · syncing now</span> : null}
          </dd>
          <dt className="text-muted-foreground">Sign-in due</dt>
          <dd className={status.reauthSoon ? 'text-warning' : undefined}>{status.reauthDueAt ? format(status.reauthDueAt, 'MMM d, yyyy') : NA}</dd>
          <dt className="text-muted-foreground">Weeks held</dt>
          <dd>
            {facts.firstWeek && lastLabel
              ? `${plural(facts.weeksHeld, 'week', 'weeks')} · week of ${weekLabel(facts.firstWeek)} to ${lastLabel} · ${facts.neverSynced.toLocaleString()} never synced`
              : 'None yet'}
          </dd>
        </dl>
      )}

      {showFacts && facts.firstWeek && (
        <div className="space-y-2">
          <div>
            <p className="text-sm font-medium text-foreground">Juicebox users PlatoVue cannot match</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              Their outreach over every complete week PlatoVue holds; the master filters do not narrow this list. A Juicebox user is a PlatoVue person when their emails match, never by name.
            </p>
          </div>
          <DataTableV2<UnmatchedRow>
            columns={columns}
            data={sorted}
            keyExtractor={r => r.key}
            sortColumn={sort.column}
            sortDirection={sort.direction}
            onSort={(column, direction) => setSort({ column, direction })}
            onRowClick={openRow}
            rowLabel={r => `${r.drawerName}: ${r.contacted.toLocaleString()} put into outreach`}
            density="compact"
            minWidth={isAdmin ? '760px' : '600px'}
            mobileCards={{ titleKey: 'user', subtitleKey: 'why', primaryKeys: ['contacted', 'agentAuto', 'lastActive'] }}
            emptyState={(
              <EmptyStateV2
                size="sm"
                tone="success"
                title="Every Juicebox user matches a PlatoVue person"
                description="Every Juicebox user with outreach in the complete weeks PlatoVue holds has an email that matches a PlatoVue person."
              />
            )}
            caption="Juicebox users with outreach that PlatoVue cannot match to a person; select a row to see their weekly rows"
          />
        </div>
      )}
    </section>
  );
}

export default JuiceboxDataHealthPanel;
