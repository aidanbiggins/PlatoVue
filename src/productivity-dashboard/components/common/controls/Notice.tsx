/**
 * Notice — the one status / success / warning / error row.
 *
 * Every screen needs to say "this saved", "this did not save", "this number is
 * held steady, and here is why". Before this primitive each of those was a
 * hand-rolled `<p role="status" className="rounded-xl border border-border p-4
 * text-sm …">`, so the same sentence arrived boxed on one screen and bare on
 * the next, with or without an icon.
 *
 *   <Notice tone="success">Version 2 published.</Notice>
 *   <Notice tone="danger">{error}</Notice>
 *   <Notice action={<Button onClick={undo}>Undo</Button>}>{message}</Notice>
 *
 * The surface is always the same card. The tone tints only the icon and the
 * left accent, so colour keeps encoding meaning instead of painting a panel.
 *
 * `tone="info"` is the data-gap row: "this is not recorded, here is what that
 * means" (see "Data not recorded" in the README).
 *
 * `role` defaults to `status` (`alert` for `danger`), which makes the row a
 * live region: it is announced when it appears. Pass `role="none"` for a
 * standing explanation that was on screen all along.
 */

import React from 'react';
import { AlertCircle, AlertTriangle, Check, Info } from 'lucide-react';
import { cn } from '../../../../lib/utils';

export type NoticeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
export type NoticeRole = 'status' | 'alert' | 'none';

export interface NoticeProps {
  /** Status colour. Tints the icon and the left accent only. */
  tone?: NoticeTone;
  /** Live-region role. Defaults to `status`, or `alert` for `danger`. */
  role?: NoticeRole;
  /** Optional headline above the message. */
  title?: React.ReactNode;
  /** The message. */
  children?: React.ReactNode;
  /** Leading lucide icon. Defaults per tone; pass `null` for none. */
  icon?: React.ComponentType<{ className?: string }> | null;
  /** Trailing control — an Undo or Retry `Button`. Wraps under on a phone. */
  action?: React.ReactNode;
  /** Single-line face: `p-3` instead of `p-4`. */
  compact?: boolean;
  className?: string;
  id?: string;
}

const DEFAULT_ICON: Record<NoticeTone, React.ComponentType<{ className?: string }> | null> = {
  neutral: null,
  info: Info,
  success: Check,
  warning: AlertTriangle,
  danger: AlertCircle,
};

const ACCENT: Record<NoticeTone, string> = {
  neutral: '',
  info: 'border-l-4 border-l-info',
  success: 'border-l-4 border-l-success',
  warning: 'border-l-4 border-l-warning',
  danger: 'border-l-4 border-l-destructive',
};

const ICON_TINT: Record<NoticeTone, string> = {
  neutral: 'text-muted-foreground',
  info: 'text-info',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-destructive',
};

export function Notice({
  tone = 'neutral',
  role,
  title,
  children,
  icon,
  action,
  compact = false,
  className,
  id,
}: NoticeProps) {
  const resolvedRole = role ?? (tone === 'danger' ? 'alert' : 'status');
  const Icon = icon === undefined ? DEFAULT_ICON[tone] : icon;
  return (
    <div
      id={id}
      role={resolvedRole === 'none' ? undefined : resolvedRole}
      className={cn(
        'flex flex-wrap items-start gap-3 rounded-xl border border-border bg-background/20 text-sm',
        // A title-only notice centres its one line on the action beside it.
        !children && 'sm:items-center',
        compact ? 'p-3' : 'p-4',
        ACCENT[tone],
        className,
      )}
    >
      {Icon && (
        <span aria-hidden="true" className={cn('mt-0.5 shrink-0', ICON_TINT[tone])}>
          <Icon className="h-4 w-4" />
        </span>
      )}
      <div className="min-w-0 flex-1 space-y-1">
        {title ? <p className="text-sm font-medium text-foreground">{title}</p> : null}
        {children ? (
          <div className={cn('text-sm', tone === 'danger' ? 'text-foreground' : 'text-muted-foreground')}>
            {children}
          </div>
        ) : null}
      </div>
      {action ? (
        <div className="flex w-full shrink-0 flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">{action}</div>
      ) : null}
    </div>
  );
}

export default Notice;
