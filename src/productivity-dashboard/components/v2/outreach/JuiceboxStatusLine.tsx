/**
 * JuiceboxStatusLine — the sidebar's one line about Juicebox, for admins,
 * shown only when something needs doing:
 *
 *   Juicebox needs a fresh sign-in     Outreach stops at the week of Sep 14
 *   Juicebox sign-in due Oct 2         (inside the 5-day warning window)
 *   Juicebox cannot read analytics     Outreach is not syncing
 *   First Juicebox sync running        Outreach shows when it finishes
 *
 * Healthy, not connected, or anything else: nothing. The line is a button to
 * Settings → Juicebox; the collapsed rail shows a dot with the same name.
 */
import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { buildOutreachSummary, outreachStatus, weekLabel } from '../../../services/outreachService';
import { utcWeekStart } from '../../../../shared/juiceboxSync';
import type { OutreachSnapshot } from '../../../types/outreach';

export type JuiceboxStatusLineKind = 'reauth_required' | 'reauth_due' | 'no_analytics' | 'first_sync';

export interface JuiceboxStatusLineState {
  kind: JuiceboxStatusLineKind;
  title: string;
  detail: string;
  tone: 'warning' | 'neutral';
}

/** The line the sidebar shows for the outreach store's state, or null when nothing needs doing. */
export function juiceboxStatusLine(snapshot: OutreachSnapshot, now: Date): JuiceboxStatusLineState | null {
  const status = outreachStatus(snapshot, now);
  switch (status.kind) {
    case 'reauth_required': {
      // The last week read, as every outreach screen says it (outreachCopy).
      const { coverage } = buildOutreachSummary({ snapshot, window: { kind: 'recent', count: 0 }, filters: null, users: [], now });
      const stop = coverage.syncedThrough ?? (status.lastSyncedAt ? utcWeekStart(status.lastSyncedAt) : null);
      return {
        kind: 'reauth_required',
        title: 'Juicebox needs a fresh sign-in',
        detail: stop ? `Outreach stops at the week of ${weekLabel(stop)}` : 'Nothing has synced yet',
        tone: 'warning',
      };
    }
    case 'no_analytics':
      return { kind: 'no_analytics', title: 'Juicebox cannot read analytics', detail: 'Outreach is not syncing', tone: 'warning' };
    case 'first_sync':
      return { kind: 'first_sync', title: 'First Juicebox sync running', detail: 'Outreach shows when it finishes', tone: 'neutral' };
    default:
      break;
  }
  if (status.reauthSoon && status.reauthDueAt) {
    const date = status.reauthDueAt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const past = status.reauthDueAt.getTime() <= now.getTime();
    return {
      kind: 'reauth_due',
      title: past ? `Juicebox sign-in was due ${date}` : `Juicebox sign-in due ${date}`,
      detail: 'Sign in again to keep outreach syncing',
      tone: 'warning',
    };
  }
  return null;
}

export interface JuiceboxStatusLineProps {
  status: JuiceboxStatusLineState;
  /** The icon rail: a dot with the same name. */
  collapsed?: boolean;
  onOpen: () => void;
}

export function JuiceboxStatusLine({ status, collapsed = false, onOpen }: JuiceboxStatusLineProps) {
  const label = `${status.title}. ${status.detail}. Open Juicebox settings`;
  const warning = status.tone === 'warning';

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={onOpen}
        title={label}
        aria-label={label}
        className="w-full min-h-[44px] flex items-center justify-center border-t border-sidebar-border hover:bg-sidebar-accent/50 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors"
      >
        <span className={`inline-flex rounded-full h-2 w-2 ${warning ? 'bg-warning' : 'bg-primary animate-pulse'}`} aria-hidden="true" />
      </button>
    );
  }

  const Icon = warning ? AlertTriangle : RefreshCw;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={label}
      aria-label={label}
      className="w-full min-h-[44px] px-3 py-2 border-t border-sidebar-border text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors hover:bg-sidebar-accent/50"
    >
      <span className="flex items-start gap-1.5 text-xs">
        <Icon className={`h-3.5 w-3.5 mt-px shrink-0 ${warning ? 'text-warning' : 'text-muted-foreground'}`} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className={`block truncate ${warning ? 'text-warning' : 'text-foreground'}`}>{status.title}</span>
          <span className="block text-micro mt-0.5 text-muted-foreground">{status.detail}</span>
        </span>
      </span>
    </button>
  );
}

export default JuiceboxStatusLine;
