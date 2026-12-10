/**
 * The consent page for connecting an AI assistant to PlatoVue (MCP server,
 * docs/mcp-server-plan-2026-10-08.md section 4). Supabase's OAuth server sends
 * the browser here with ?authorization_id=<uuid> after the client asks for
 * access. The page says who is asking and what they will see, lets the person
 * tick the organizations the connection covers, and then approves or denies.
 *
 * Approve order matters: the chosen organizations are saved first
 * (mcp_set_client_organizations); only if that succeeds is the authorization
 * approved. A failure there never approves, so a token can never be wider than
 * what was ticked.
 *
 * Signed-out visitors are sent to /login?returnUrl=<this path and query> by the
 * route in App.js, so authorization_id survives the sign-in round trip.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Building2, ShieldCheck } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../contexts/AuthContext';
import { Button, Checkbox, Notice } from '../../productivity-dashboard/components/common/controls';
import { EmptyStateV2 } from '../../productivity-dashboard/components/v2/EmptyStateV2';
import { PublicPageShell } from '../landing/PublicPageShell';

interface ClientInfo {
  name: string;
  host: string | null;
}

const SEES = [
  'Claude sees the numbers your dashboard shows, and pay bands and offer pay if you are allowed to see pay.',
  'It sees them only for the organizations you tick below, never candidate names.',
  'Every request is logged for your admins.',
];

function hostOf(uri: string | undefined): string | null {
  if (!uri) return null;
  try { return new URL(uri).host || null; } catch { return null; }
}

/** Only a web or loopback redirect is followed. */
function safeRedirect(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? url : null;
  } catch {
    return null;
  }
}

export function ConnectApprovePage() {
  const [params] = useSearchParams();
  const authorizationId = params.get('authorization_id');
  const { user } = useAuth();

  const orgs = useMemo(
    () => (user?.memberships ?? [])
      .filter(m => m.organization && !m.organization.deleted_at)
      .map(m => ({ id: m.organization_id, name: m.organization.name })),
    [user],
  );

  const [client, setClient] = useState<ClientInfo | null>(null);
  const [clientId, setClientId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!authorizationId) { setLoading(false); return undefined; }
    if (!supabase) { setLoadError('Sign-in is not configured.'); setLoading(false); return undefined; }
    setLoading(true);
    supabase.auth.oauth.getAuthorizationDetails(authorizationId)
      .then(({ data, error }) => {
        if (!active) return;
        if (error || !data) {
          setLoadError(error?.message || 'This connection request could not be found. It may have expired.');
          return;
        }
        // Already consented: Supabase hands back the way back to the app.
        const back = safeRedirect(data.redirect_url);
        if (back) { window.location.assign(back); return; }
        setClient({ name: data.client?.name || 'An app', host: hostOf(data.client?.uri) });
        setClientId(data.client?.id ?? null);
      })
      .catch(() => { if (active) setLoadError('This connection request could not be loaded. Try again.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [authorizationId]);

  // Default: every organization ticked.
  const ticked = selected ?? new Set(orgs.map(o => o.id));
  const toggle = (id: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(id); else next.delete(id);
    setSelected(next);
  };

  const finish = (redirectUrl: string | undefined) => {
    const target = safeRedirect(redirectUrl);
    if (!target) {
      setActionError('PlatoVue did not get a safe address to return to. Close this page and try again from Claude.');
      setBusy(null);
      return;
    }
    window.location.assign(target);
  };

  const approve = async () => {
    if (!supabase || !authorizationId || !clientId || ticked.size === 0) return;
    setBusy('approve');
    setActionError(null);
    try {
      const saved = await supabase.rpc('mcp_set_client_organizations', {
        p_client_id: clientId,
        p_org_ids: orgs.filter(o => ticked.has(o.id)).map(o => o.id),
      });
      if (saved.error) {
        setActionError('PlatoVue could not save the organizations you chose, so nothing was approved. Try again.');
        setBusy(null);
        return;
      }
      const { data, error } = await supabase.auth.oauth.approveAuthorization(authorizationId);
      if (error || !data) {
        setActionError(error?.message || 'The approval did not go through. Try again.');
        setBusy(null);
        return;
      }
      finish(data.redirect_url);
    } catch {
      setActionError('The approval did not go through. Check your connection and try again.');
      setBusy(null);
    }
  };

  const deny = async () => {
    if (!supabase || !authorizationId) return;
    setBusy('deny');
    setActionError(null);
    try {
      const { data, error } = await supabase.auth.oauth.denyAuthorization(authorizationId);
      if (error || !data) {
        setActionError(error?.message || 'The request could not be denied. Try again.');
        setBusy(null);
        return;
      }
      finish(data.redirect_url);
    } catch {
      setActionError('The request could not be denied. Check your connection and try again.');
      setBusy(null);
    }
  };

  let body: React.ReactNode;
  if (!authorizationId) {
    body = <EmptyStateV2 className="glass-panel px-6" icon={ShieldCheck} title="No connection request" description="Open this page from the app you are connecting, such as Claude. It sends you here with a request to approve." />;
  } else if (loading) {
    body = <p role="status" className="text-sm text-muted-foreground">Loading the connection request...</p>;
  } else if (loadError || !client) {
    body = <Notice tone="danger">{loadError || 'This connection request could not be loaded.'}</Notice>;
  } else if (orgs.length === 0) {
    body = <EmptyStateV2 className="glass-panel px-6" icon={Building2} title="No organizations to share" description="Your account is not a member of an organization, so there is nothing to connect. Join or create one first." />;
  } else {
    body = (
      <div className="glass-panel rounded-2xl p-5 sm:p-6 space-y-6">
        <div>
          <h1 className="text-xl font-semibold text-foreground">Connect {client.name} to PlatoVue?</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {client.host
              ? <>After you decide, you return to <span className="font-medium text-foreground">{client.host}</span>.</>
              : 'This app is asking for access to your PlatoVue summary numbers.'}
          </p>
        </div>

        <section aria-labelledby="connect-sees">
          <h2 id="connect-sees" className="text-sm font-semibold text-foreground">What Claude will see</h2>
          <ul className="mt-2 space-y-1.5 text-sm text-muted-foreground">
            {SEES.map(line => <li key={line}>{line}</li>)}
          </ul>
        </section>

        <fieldset>
          <legend className="text-sm font-semibold text-foreground">Organizations to include</legend>
          <div className="mt-1">
            {orgs.map(org => (
              <div key={org.id}>
                <Checkbox
                  id={`connect-org-${org.id}`}
                  label={org.name}
                  checked={ticked.has(org.id)}
                  disabled={busy !== null}
                  onCheckedChange={value => toggle(org.id, value === true)}
                />
              </div>
            ))}
          </div>
          {ticked.size === 0 && <p role="status" className="text-xs text-destructive">Choose at least one organization to approve.</p>}
        </fieldset>

        {actionError && <Notice tone="danger">{actionError}</Notice>}

        <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
          <Button variant="secondary" className="min-h-[44px] w-full md:w-auto" onClick={deny} loading={busy === 'deny'} disabled={busy !== null}>Deny</Button>
          <Button variant="primary" className="min-h-[44px] w-full md:w-auto" onClick={approve} loading={busy === 'approve'} disabled={busy !== null || ticked.size === 0}>Approve</Button>
        </div>
      </div>
    );
  }

  return (
    <PublicPageShell>
      <div className="mx-auto w-full max-w-xl px-4">{body}</div>
    </PublicPageShell>
  );
}

export default ConnectApprovePage;
