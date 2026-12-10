/**
 * Settings -> Connected apps: how to connect PlatoVue to Claude (MCP server,
 * docs/mcp-server-plan-2026-10-08.md), the apps this person has connected with
 * a Disconnect for each, and, for organization admins, the last 50 tool calls
 * in the current organization.
 *
 * Grants are the signed-in person's own (supabase.auth.oauth.listGrants /
 * revokeGrant), so members see this page too. The activity log reads mcp_audit,
 * which holds who called which tool and when, never the question or the answer.
 *
 * On a phone the apps already connected come first (what is connected, and
 * Disconnect), then the server address with the Claude Code command folded
 * away (it is a computer task), then the activity. The setup steps, what
 * Claude sees and what the log keeps are in the page's help (settings.ts).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { Check, Copy } from 'lucide-react';
import type { OAuthGrant } from '@supabase/supabase-js';
import { supabase } from '../../../lib/supabase';
import { useAuth } from '../../../contexts/AuthContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { Button, Disclosure, Notice } from '../common/controls';
import { ConfirmDialog } from '../common/overlay';
import { DataTableV2, type DataTableColumn, type SortDirection } from './table';
import { SettingsSection } from './SettingsSection';
import { EmptyStateV2 } from './EmptyStateV2';

/** The written line when the grant list cannot load (settings-15: the raw provider message used to be the headline). */
const GRANTS_ERROR = 'Your connected apps could not be loaded.';
/** The same failure when the cause is the session, not the network: the fix is to sign in again. */
const GRANTS_AUTH_ERROR = 'Your sign-in expired. Sign in again to see your connected apps.';

/** Whether a load error means the person's session is gone (401/403, a missing or expired token). */
function isAuthFailure(error: { message?: string; status?: number; code?: string | number } | null | undefined): boolean {
  if (!error) return false;
  if (error.status === 401 || error.status === 403) return true;
  return /auth session missing|not authenticated|jwt|token|sign[\s-]?in|expired|unauthori[sz]ed/i.test(error.message ?? '');
}

export const MCP_SERVER_URL = 'https://app.platovue.com/api/mcp';
export const CLAUDE_CODE_COMMAND = `claude mcp add --transport http platovue ${MCP_SERVER_URL} --callback-port 3118`;
const AUDIT_LIMIT = 50;

interface AuditRow {
  id: string;
  when: string | null;
  who: string;
  tool: string;
  status: string;
}

type GrantRow = OAuthGrant & { last_used_at?: string | null };

const when = (iso: string | null | undefined) => {
  if (!iso) return '–';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '–' : format(d, 'MMM d, yyyy h:mm a');
};

/** Sorts rows by a column's raw value; blanks last. */
function sortRows<T>(rows: T[], column: string, direction: SortDirection, value: (row: T, column: string) => string | number | null): T[] {
  const dir = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const av = value(a, column);
    const bv = value(b, column);
    if (av === null && bv === null) return 0;
    if (av === null) return 1;
    if (bv === null) return -1;
    if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
    return String(av).localeCompare(String(bv)) * dir;
  });
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the text stays selectable on the page */
    }
  };
  return (
    <Button variant="secondary" size="sm" icon={copied ? Check : Copy} onClick={copy} aria-label={label}>
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}

export function ConnectedAppsSettings() {
  const { currentOrg, canManageMembers } = useAuth();
  const phone = useIsMobile();
  const orgId = currentOrg?.id ?? null;

  const [grants, setGrants] = useState<GrantRow[] | null>(null);
  const [grantsError, setGrantsError] = useState<string | null>(null);
  const [grantsErrorDetail, setGrantsErrorDetail] = useState<string | null>(null);
  const [grantSort, setGrantSort] = useState<{ column: string; direction: SortDirection }>({ column: 'granted_at', direction: 'desc' });
  const [confirming, setConfirming] = useState<GrantRow | null>(null);
  const [revoking, setRevoking] = useState(false);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  const [audit, setAudit] = useState<AuditRow[] | null>(null);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditReload, setAuditReload] = useState(0);
  const [auditSort, setAuditSort] = useState<{ column: string; direction: SortDirection }>({ column: 'when', direction: 'desc' });

  const loadGrants = useCallback(async () => {
    if (!supabase) { setGrants([]); return; }
    try {
      const { data, error } = await supabase.auth.oauth.listGrants();
      // The written sentence leads; the provider's own words sit under it, never as the headline.
      if (error) {
        setGrantsError(isAuthFailure(error as { message?: string; status?: number }) ? GRANTS_AUTH_ERROR : GRANTS_ERROR);
        setGrantsErrorDetail(error.message || null);
        setGrants([]);
        return;
      }
      setGrantsError(null);
      setGrantsErrorDetail(null);
      setGrants((data ?? []) as GrantRow[]);
    } catch {
      setGrantsError(GRANTS_ERROR);
      setGrantsErrorDetail(null);
      setGrants([]);
    }
  }, []);

  useEffect(() => { loadGrants(); }, [loadGrants]);

  useEffect(() => {
    if (!canManageMembers || !orgId || !supabase) { setAudit(null); return undefined; }
    let active = true;
    setAudit(null);
    setAuditError(null);
    Promise.resolve(
      supabase.from('mcp_audit')
        .select('*')
        .eq('organization_id', orgId)
        .order('created_at', { ascending: false })
        .limit(AUDIT_LIMIT),
    )
      .then(({ data, error }: { data: any[] | null; error: { message?: string } | null }) => {
        if (!active) return;
        if (error) { setAuditError('The activity log could not be loaded.'); setAudit([]); return; }
        setAudit((data ?? []).map((r, i) => ({
          id: String(r.id ?? i),
          when: r.created_at ?? r.at ?? null,
          who: r.user_id ? `${String(r.user_id).slice(0, 8)}...` : '–',
          tool: r.tool ?? '–',
          status: r.status ?? (r.http_status != null ? String(r.http_status) : '–'),
        })));
      })
      .catch(() => { if (active) { setAuditError('The activity log could not be loaded.'); setAudit([]); } });
    return () => { active = false; };
  }, [canManageMembers, orgId, auditReload]);

  const revoke = async () => {
    if (!confirming || !supabase) return;
    setRevoking(true);
    setRevokeError(null);
    try {
      const { error } = await supabase.auth.oauth.revokeGrant({ clientId: confirming.client.id });
      if (error) { setRevokeError(error.message || 'The app could not be disconnected. Try again.'); setRevoking(false); setConfirming(null); return; }
      setConfirming(null);
      setRevoking(false);
      await loadGrants();
    } catch {
      setRevokeError('The app could not be disconnected. Try again.');
      setRevoking(false);
      setConfirming(null);
    }
  };

  const showLastUsed = (grants ?? []).some(g => g.last_used_at);
  const grantColumns: DataTableColumn<GrantRow>[] = [
    { key: 'client', header: 'App', sortable: true, render: g => g.client.name || 'Unnamed app' },
    { key: 'scopes', header: 'Access', sortable: true, render: g => (g.scopes ?? []).join(', ') || '–' },
    { key: 'granted_at', header: 'Connected', sortable: true, render: g => when(g.granted_at) },
    { key: 'last_used_at', header: 'Last used', sortable: true, hidden: !showLastUsed, render: g => when(g.last_used_at) },
    {
      key: 'actions', header: 'Disconnect', align: 'right',
      render: g => (
        <Button variant="secondary" size="sm" onClick={() => { setRevokeError(null); setConfirming(g); }} aria-label={`Disconnect ${g.client.name || 'app'}`}>
          Disconnect
        </Button>
      ),
    },
  ];
  const sortedGrants = useMemo(() => sortRows(grants ?? [], grantSort.column, grantSort.direction, (g, c) => {
    if (c === 'client') return g.client.name ?? '';
    if (c === 'scopes') return (g.scopes ?? []).join(' ');
    if (c === 'granted_at') return g.granted_at ? new Date(g.granted_at).getTime() : null;
    if (c === 'last_used_at') return g.last_used_at ? new Date(g.last_used_at).getTime() : null;
    return null;
  }), [grants, grantSort]);

  const auditColumns: DataTableColumn<AuditRow>[] = [
    { key: 'when', header: 'When', sortable: true, render: r => when(r.when) },
    { key: 'who', header: 'Who', sortable: true, render: r => <span className="font-mono text-xs">{r.who}</span> },
    { key: 'tool', header: 'Tool', sortable: true, render: r => r.tool },
    { key: 'status', header: 'Status', sortable: true, render: r => r.status },
  ];
  const sortedAudit = useMemo(() => sortRows(audit ?? [], auditSort.column, auditSort.direction, (r, c) => {
    if (c === 'when') return r.when ? new Date(r.when).getTime() : null;
    if (c === 'who') return r.who;
    if (c === 'tool') return r.tool;
    if (c === 'status') return r.status;
    return null;
  }), [audit, auditSort]);

  const claudeCode = (
    <>
      <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-start">
        <pre className="min-w-0 flex-1 overflow-x-auto rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-foreground"><code>{CLAUDE_CODE_COMMAND}</code></pre>
        <CopyButton text={CLAUDE_CODE_COMMAND} label="Copy Claude Code command" />
      </div>
    </>
  );
  // The address and the command, each with its Copy, under one line saying
  // what connecting shares (a scope: pay goes along for someone who may see
  // it). The steps in claude.ai and Claude Code are in the page's help.
  const setupSection = (
      <SettingsSection
        title="Connect PlatoVue to Claude"
        description="Claude gets the numbers your dashboard shows, and pay if you may see it. Never candidate names."
      >
        <div className="space-y-5">
          <div>
            <p className="text-sm font-medium text-foreground">Server address</p>
            <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-center">
              <code className="min-w-0 flex-1 break-all rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">{MCP_SERVER_URL}</code>
              <CopyButton text={MCP_SERVER_URL} label="Copy server address" />
            </div>
          </div>

          {phone ? (
            <Disclosure summary="Using Claude Code?">{claudeCode}</Disclosure>
          ) : (
            <div>
              <p className="text-sm font-medium text-foreground">In Claude Code</p>
              {claudeCode}
            </div>
          )}
        </div>
      </SettingsSection>
  );
  const grantsSection = (
      <SettingsSection title="Your connected apps">
        {revokeError && <div className="mb-4"><Notice tone="danger">{revokeError}</Notice></div>}
        {grantsError && (
          <div className="mb-4">
            <Notice tone="danger" action={<Button onClick={() => { void loadGrants(); }}>Retry</Button>}>
              {grantsError}
              {grantsErrorDetail && (
                <Disclosure variant="inline" size="sm" summary="Details" className="mt-1">
                  <span className="text-xs text-muted-foreground">{grantsErrorDetail}</span>
                </Disclosure>
              )}
            </Notice>
          </div>
        )}
        {grants === null ? (
          <p role="status" className="text-sm text-muted-foreground">Loading your connected apps...</p>
        ) : grantsError ? null : (
          <div className="overflow-x-auto">
            <DataTableV2<GrantRow>
              columns={grantColumns}
              data={sortedGrants}
              keyExtractor={g => g.client.id}
              sortColumn={grantSort.column}
              sortDirection={grantSort.direction}
              onSort={(column, direction) => setGrantSort({ column, direction })}
              noEvidence="Connected apps are a list of grants, not a count of records."
              rowLabel={g => g.client.name || 'Unnamed app'}
              density="compact"
              minWidth="560px"
              emptyState={<EmptyStateV2 size="sm" title="No apps connected" description="Apps you approve in Claude show up here." />}
              caption="Apps connected to your PlatoVue account"
              mobileCards={{ titleKey: 'client', badgeKey: 'actions', primaryKeys: ['granted_at', 'last_used_at', 'scopes'], wideKeys: ['scopes'] }}
            />
          </div>
        )}
      </SettingsSection>
  );

  return (
    <div className="space-y-6">
      {phone ? <>{grantsSection}{setupSection}</> : <>{setupSection}{grantsSection}</>}

      {canManageMembers && (
        <SettingsSection title="Activity" description={`The last ${AUDIT_LIMIT} requests from connected apps in ${currentOrg?.name ?? 'this organization'}.`}>
          {auditError && <div className="mb-4"><Notice tone="danger" action={<Button onClick={() => setAuditReload(n => n + 1)}>Retry</Button>}>{auditError}</Notice></div>}
          {audit === null ? (
            <p role="status" className="text-sm text-muted-foreground">Loading activity...</p>
          ) : auditError ? null : (
            <div className="overflow-x-auto">
              <DataTableV2<AuditRow>
                columns={auditColumns}
                data={sortedAudit}
                keyExtractor={r => r.id}
                sortColumn={auditSort.column}
                sortDirection={auditSort.direction}
                onSort={(column, direction) => setAuditSort({ column, direction })}
                noEvidence="Log rows are the evidence."
                rowLabel={r => `${r.tool} at ${when(r.when)}`}
                density="compact"
                minWidth="480px"
                emptyState={<EmptyStateV2 size="sm" title="No requests yet" description="Requests from connected apps show up here." />}
                caption="Recent requests from connected apps"
                mobileCards={{ titleKey: 'tool', subtitleKey: 'who', primaryKeys: ['when', 'status'] }}
              />
            </div>
          )}
        </SettingsSection>
      )}

      <ConfirmDialog
        open={confirming !== null}
        title={`Disconnect ${confirming?.client.name || 'this app'}?`}
        confirmLabel="Disconnect"
        tone="danger"
        busy={revoking}
        onConfirm={revoke}
        onCancel={() => setConfirming(null)}
      >
        The app loses access to PlatoVue right away. You can connect it again any time.
      </ConfirmDialog>
    </div>
  );
}

export default ConnectedAppsSettings;
