/**
 * PendingInviteNotice — a signed-in member's open invitations.
 *
 * The onboarding page only ever showed invites to people with no organization.
 * Anyone who already belonged somewhere else was dropped into their last org
 * and never learned they had been invited. This strip asks the server once per
 * session (migration 053, `my_pending_invites`) and offers Accept inline.
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import { Button } from '../common/controls';
import {
  acceptInvite,
  getMyPendingInvites,
  type PendingInvite,
} from '../../services/organizationService';

const DISMISS_KEY = 'platovue.pendingInvites.dismissed';

function readDismissed(): Set<string> {
  try {
    const raw = sessionStorage.getItem(DISMISS_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

function writeDismissed(ids: Set<string>) {
  try {
    sessionStorage.setItem(DISMISS_KEY, JSON.stringify([...ids]));
  } catch {
    // Session storage is a convenience only.
  }
}

export function PendingInviteNotice() {
  const { supabaseUser, refreshMemberships, switchOrganization } = useAuth();
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const userId = supabaseUser?.id ?? null;

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    getMyPendingInvites()
      .then((rows) => {
        if (cancelled) return;
        const dismissed = readDismissed();
        setInvites(rows.filter((r) => !dismissed.has(r.id)));
      })
      .catch(() => {
        /* the strip is optional; a failed lookup shows nothing */
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  const accept = useCallback(
    async (invite: PendingInvite) => {
      if (!userId) return;
      setBusyId(invite.id);
      setError(null);
      try {
        const membership = await acceptInvite(invite.token, userId);
        await refreshMemberships();
        switchOrganization(membership.organization_id);
        setInvites((prev) => prev.filter((i) => i.id !== invite.id));
      } catch (err: any) {
        setError(err?.message || 'Could not accept the invitation.');
      } finally {
        setBusyId(null);
      }
    },
    [userId, refreshMemberships, switchOrganization]
  );

  const dismiss = useCallback((invite: PendingInvite) => {
    const dismissed = readDismissed();
    dismissed.add(invite.id);
    writeDismissed(dismissed);
    setInvites((prev) => prev.filter((i) => i.id !== invite.id));
  }, []);

  if (invites.length === 0) return null;

  return (
    <div className="px-4 md:px-6 pt-4" role="status" aria-live="polite">
      {invites.map((invite) => (
        <div
          key={invite.id}
          className="glass-panel p-3 md:p-4 mb-2 flex flex-col gap-3 md:flex-row md:items-center"
          style={{ borderLeft: '4px solid hsl(var(--info))' }}
          data-testid="pending-invite"
        >
          <Mail className="w-4 h-4 shrink-0 text-muted-foreground hidden md:block" aria-hidden="true" />
          <p className="text-sm text-foreground grow min-w-0">
            You have been invited to join <span className="font-semibold">{invite.organization_name}</span>
            <span className="text-muted-foreground"> as {invite.role}</span>.
          </p>
          <div className="flex gap-2 w-full md:w-auto">
            <Button
              variant="primary"
              size="sm"
              className="w-full md:w-auto"
              onClick={() => accept(invite)}
              disabled={busyId === invite.id}
            >
              {busyId === invite.id ? 'Joining…' : 'Accept'}
            </Button>
            <Button variant="ghost" size="sm" className="w-full md:w-auto" onClick={() => dismiss(invite)}>
              Not now
            </Button>
          </div>
          {error && busyId === null && (
            <p className="text-sm text-destructive md:basis-full">{error}</p>
          )}
        </div>
      ))}
    </div>
  );
}
