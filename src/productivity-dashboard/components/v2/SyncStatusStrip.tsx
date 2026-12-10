import React, { useEffect, useState } from 'react';
import { RefreshCw, CheckCircle2, AlertTriangle } from 'lucide-react';
import { Button } from '../common/controls';
import type { AtsSyncStatus } from '../../hooks/useAtsSyncStatus';
import type { Freshness } from '../../types';

interface SyncStatusStripProps {
  sync: AtsSyncStatus;
  /** When the dashboard's current data was loaded into the browser. */
  loadedAt: Date | null;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** Compact (sidebar) or full-width (empty states). */
  variant?: 'sidebar' | 'panel';
  /** Opens Settings → Greenhouse; shown on the error state. */
  onOpenSettings?: () => void;
  /** Where the numbers on screen stand relative to the server. */
  freshness?: Freshness;
}

/** How long "Updated" stays up before it settles into "Up to date". */
const UPDATED_HOLD_MS = 60_000;

function clockLabel(d: Date): string {
  return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

/** "just now", "12m ago", "3h ago", or a date. Also read by Settings › Greenhouse's status line. */
export function timeLabel(d: Date): string {
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60_000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `${diffH}h ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** One padding and one type size per variant, so the strip keeps its height
 *  and rhythm as the sync state changes underneath it. */
const ROW = {
  sidebar: 'px-3 py-2 text-xs',
  panel: 'px-4 py-3 text-sm rounded-md border border-border bg-muted/30',
} as const;

/** One status-icon size across every state. */
const ICON = 'h-3.5 w-3.5 shrink-0';

/**
 * One line that tells a user what Greenhouse is doing for them right now:
 * pulling (which resource, how many rows so far), finished with newer data
 * than the page is showing (with a refresh action), or quiet.
 */
export function SyncStatusStrip({ sync, loadedAt, onRefresh, refreshing = false, variant = 'sidebar', onOpenSettings, freshness }: SyncStatusStripProps) {
  // "Updated" is a moment, not a state: hold it for a minute, then settle.
  const [, setTick] = useState(0);
  const updatedAt = freshness?.state === 'updated' ? freshness.checkedAt?.getTime() ?? null : null;
  useEffect(() => {
    if (updatedAt === null) return;
    const remaining = UPDATED_HOLD_MS - (Date.now() - updatedAt);
    if (remaining <= 0) return;
    const t = setTimeout(() => setTick(n => n + 1), remaining);
    return () => clearTimeout(t);
  }, [updatedAt]);

  if (!sync.connected) return null;
  const row = ROW[variant];
  const hasNew = sync.newDataSince(loadedAt);

  if (sync.lastError || sync.reconciliation === 'error') {
    return <div className={`flex items-start gap-2 ${row}`} role="status">
      <AlertTriangle className={`${ICON} text-warning`} />
      <span className="min-w-0">
        <span className="text-warning block">{sync.lastError ? 'Greenhouse sync incomplete' : 'Refresh incomplete · showing saved data'}</span>
        {loadedAt && <span className="block text-muted-foreground">Data loaded {timeLabel(loadedAt)}</span>}
        {sync.lastError && onOpenSettings && <Button variant="link" onClick={onOpenSettings}>Check Greenhouse sync</Button>}
        {sync.reconciliation === 'error' && onRefresh && <Button variant="link" onClick={onRefresh} disabled={refreshing}>Retry refresh</Button>}
      </span>
    </div>;
  }

  if (sync.reconciliation === 'checking') {
    return <div className={`flex items-center gap-2 text-muted-foreground ${row}`} role="status">
      <RefreshCw className={`${ICON} animate-spin`} /><span>Verifying complete data · showing saved data</span>
    </div>;
  }

  // The server check owns this line whenever it has something to say: it is
  // the more specific fact, and it is the one that just moved.
  if (freshness && freshness.state !== 'cold' && freshness.state !== 'snapshot' && !sync.inProgress) {
    if (freshness.state === 'checking') {
      return (
        <div className={`flex items-center gap-2 text-muted-foreground ${row}`} role="status" aria-live="polite">
          <RefreshCw className={`${ICON} animate-spin`} />
          <span>Checking for updates…</span>
        </div>
      );
    }
    if (freshness.state === 'error') {
      return (
        <button
          type="button"
          onClick={onRefresh}
          disabled={!onRefresh || refreshing}
          className={`flex items-center gap-2 w-full text-left min-h-[44px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors hover:bg-sidebar-accent/50 disabled:opacity-60 ${row}`}
        >
          <AlertTriangle className={`${ICON} text-warning`} />
          <span className="text-foreground">Couldn't check for updates · retry</span>
        </button>
      );
    }
    const at = freshness.checkedAt ? clockLabel(freshness.checkedAt) : null;
    const justUpdated = updatedAt !== null && Date.now() - updatedAt < UPDATED_HOLD_MS;
    return (
      <div className={`flex items-center gap-2 text-muted-foreground ${row}`} role="status" aria-live="polite">
        <CheckCircle2 className={`${ICON} text-success`} />
        <span>{justUpdated ? 'Updated' : 'Up to date'}{at ? ` · ${at}` : ''}</span>
      </div>
    );
  }

  if (sync.inProgress && sync.active) {
    const rows = sync.active.rowsPersisted;
    return (
      <div className={`flex items-center gap-2 ${row}`} role="status" aria-live="polite">
        <span className="relative flex h-2 w-2 shrink-0">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-primary opacity-75" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-primary" />
        </span>
        <span className="text-foreground truncate">
          Syncing Greenhouse · {sync.active.label}
          {rows > 0 && <span className="text-muted-foreground"> · {rows.toLocaleString()} so far</span>}
        </span>
      </div>
    );
  }

  if (hasNew) {
    return (
      <button
        type="button"
        onClick={onRefresh}
        disabled={refreshing || !onRefresh}
        className={`flex items-center gap-2 w-full text-left min-h-[44px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors hover:bg-sidebar-accent/50 disabled:opacity-60 ${row}`}
        aria-label="Greenhouse finished syncing after this page loaded. Reload the data."
      >
        <RefreshCw className={`${ICON} text-primary ${refreshing ? 'animate-spin' : ''}`} />
        <span className="text-foreground">{refreshing ? 'Refreshing…' : 'New Greenhouse data · refresh'}</span>
      </button>
    );
  }

  if (sync.lastCompletedAt) {
    return (
      <div className={`flex items-center gap-2 text-muted-foreground ${row}`}>
        <CheckCircle2 className={`${ICON} text-success`} />
        <span>Greenhouse synced {timeLabel(sync.lastCompletedAt)}</span>
      </div>
    );
  }
  return null;
}
