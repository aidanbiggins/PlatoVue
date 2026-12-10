/**
 * OutreachStatusNotice — where Juicebox outreach stands, above any outreach
 * numbers: the connection's state, the weeks that are not synced or may be
 * incomplete, and the master filters outreach cannot follow. Every sentence
 * comes from outreachCopy; nothing here writes its own.
 *
 * Healthy, it is one muted footer ("Juicebox · as of Sep 28, 2:17 PM").
 * Members see nothing while Juicebox is not connected; admins get a way to
 * Settings wherever a Settings action fixes the state.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Notice } from '../../common/controls';
import { outreachCopy, outreachShowsNumbers } from '../../../services/outreachService';
import type { OutreachStatusKind, OutreachSummary } from '../../../types/outreach';

export const JUICEBOX_SETTINGS_PATH = '/settings/integrations/juicebox';

/** States an admin fixes in Settings. */
const SETTINGS_FIXES: ReadonlySet<OutreachStatusKind> = new Set(['not_connected', 'disconnected', 'first_sync_failed', 'reauth_required', 'no_analytics']);

export interface OutreachStatusNoticeProps {
  summary: OutreachSummary;
  isAdmin: boolean;
  /** Say which active master filters do not narrow outreach (default true). */
  showScope?: boolean;
  className?: string;
  /**
   * Re-run the outreach read. Given, a weekly-numbers read that failed with
   * nothing to show (the danger notice) carries a "Try again" beside it.
   */
  onRetry?: () => Promise<void>;
}

export function OutreachStatusNotice({ summary, isAdmin, showScope = true, className, onRetry }: OutreachStatusNoticeProps) {
  const navigate = useNavigate();
  const [retrying, setRetrying] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const kind = summary.status.kind;
  if (kind === 'unavailable' || (kind === 'not_connected' && !isAdmin)) return null;

  if (kind === 'loading') {
    return (
      <p role="status" aria-busy="true" className={`text-xs text-muted-foreground animate-pulse ${className ?? ''}`}>
        {outreachCopy.status(summary, { isAdmin })?.text}
      </p>
    );
  }

  const line = outreachCopy.status(summary, { isAdmin });
  const numbers = outreachShowsNumbers(summary);
  const coverage = numbers ? outreachCopy.coverage(summary) : [];
  const scope = numbers && showScope ? outreachCopy.scope(summary) : [];
  const footer = !line ? outreachCopy.footer(summary) : null;

  return (
    <div className={`space-y-2 ${className ?? ''}`} data-outreach-status={kind}>
      {line && (
        <Notice
          tone={line.tone}
          compact
          action={isAdmin && SETTINGS_FIXES.has(kind) ? (
            <Button variant="secondary" onClick={() => navigate(JUICEBOX_SETTINGS_PATH)}>Juicebox settings</Button>
          ) : onRetry && kind === 'rows_unreadable' && line.tone === 'danger' ? (
            <Button
              variant="secondary"
              disabled={retrying}
              onClick={() => {
                setRetrying(true);
                onRetry().catch(() => undefined).finally(() => { if (mounted.current) setRetrying(false); });
              }}
            >
              {retrying ? 'Trying again…' : 'Try again'}
            </Button>
          ) : undefined}
        >
          {line.text}
        </Notice>
      )}
      {(coverage.length > 0 || scope.length > 0) && (
        <Notice tone={summary.coverage.truncatedWeeks > 0 ? 'warning' : 'neutral'} role="none" compact>
          {[...coverage, ...scope].map(text => <p key={text}>{text}</p>)}
        </Notice>
      )}
      {footer && <p className="text-xs text-muted-foreground">{footer}</p>}
    </div>
  );
}

export default OutreachStatusNotice;
