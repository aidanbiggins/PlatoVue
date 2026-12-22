'use client';

// Connect Greenhouse.
//
// Single-screen onboarding: paste a Harvest v3 (OAuth) credential → validate →
// discover → first sync. Greenhouse turned Harvest v1 keys off, so an org
// connects with the v3 credential alone (greenhouse-validate-key creates the
// integration row, migration 103). The edge function calls are independent
// so each failure surfaces its own message.

import React, { useContext, useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import { useAuth } from '../../../contexts/AuthContext';
import { invalidateCache } from '../../services/dataCache';
import { getCandidateNamesIngest, getOrgMemberEmails, setCandidateNamesIngest } from '../../services/organizationService';
import type { CandidateNamesIngest } from '../../services/organizationService';
import { DataTableV2, type DataTableColumn, type SortDirection } from './table';
import { ATS_INTEGRATION_CHANGED_EVENT, RESOURCE_LABEL, useAtsSyncStatus } from '../../hooks/useAtsSyncStatus';
import { timeLabel } from './SyncStatusStrip';
import { Badge, Button, Disclosure, Input, Notice, Select, SELECT, VERBATIM_INPUT_PROPS } from '../common/controls';
import type { ControlTone } from '../common/controls';
import { PanelTitle } from './HeadingsV2';
import { SettingsLink, SettingsRow, SettingsSaveBar, SettingsSection, SettingsSwitchRow } from './SettingsSection';
import { formatDate } from './format';
import { trackEvent } from '../../services/analyticsService';
import { readExampleDataFlag } from '../../services/exampleDataFlag';
import { handOffFirstSync } from '../../services/ghFirstSync';
import { DashboardContext } from '../../hooks/dashboardContextObject';
import { useIsMobile } from '../../hooks/useIsMobile';

type Step = 'paste' | 'discovering' | 'discovered' | 'error';

interface DiscoverySummary {
  offices: number;
  departments: number;
  users: number;
  active_jobs: number;
  archived_jobs: number;
  stages_sampled: number;
  custom_fields: { candidate: number; application: number; job: number; offer: number };
  sources: number;
  eeoc_available: boolean;
}

export function GreenhouseIntegrationSettings() {
  const { currentOrg, userRole, user } = useAuth();
  const orgId = currentOrg?.id ?? null;
  // Candidate names: only the organization's own admins may turn ingestion
  // on; platform super-admin status confers nothing there (migration 080).
  const isOrgRoleAdmin = !!orgId && (user?.memberships.some(m => m.organization_id === orgId && m.role === 'admin') ?? false);
  // Writes to gh_integrations / gh_interview_names are admin-only under RLS
  // (is_org_admin OR is_super_admin). Mirror that here so the save controls
  // are disabled up front instead of silently no-op'ing.
  const isOrgAdmin = userRole === 'admin' || userRole === 'super_admin';

  const [step, setStep] = useState<Step>('paste');
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<DiscoverySummary | null>(null);
  const [schemaHash, setSchemaHash] = useState<string | null>(null);
  // Set by a v3 connect: the offers warning to keep on screen, and whether
  // the connect created the integration (then the first sync starts at once).
  const [connectWarning, setConnectWarning] = useState<string | null>(null);
  const [autoStartSync, setAutoStartSync] = useState(false);
  // A phone keeps Replace credential in the card's ⋯; it waits while a sync runs.
  const phone = useIsMobile();
  const [syncRunning, setSyncRunning] = useState(false);
  // Whether this browser holds any rows for the org, read when a connect
  // finishes (after Connect removed example data, the count is back to 0).
  // Optional: the component tests render this page without the provider.
  const dashboard = useContext(DashboardContext);
  const heldRowsRef = useRef(0);
  heldRowsRef.current = dashboard?.state.dataStore?.requisitions?.length ?? 0;

  // Rehydrate the connected/discovered state on mount. Without this the
  // component always shows the empty "paste your API key" form, even when
  // the org already has a valid gh_integrations row and a stored
  // fingerprint. Surfaces "Connected. Tenant discovered." plus the backfill
  // controls immediately on page load.
  useEffect(() => {
    let cancelled = false;
    async function rehydrate() {
      if (!supabase || !orgId) return;
      const { data: fp } = await supabase
        .from('gh_tenant_fingerprint')
        .select('schema_hash, offices_count, departments_count, users_count, active_jobs_count, archived_jobs_count, discovered_payload')
        .eq('organization_id', orgId)
        .maybeSingle();
      if (cancelled || !fp) return;

      // Best-effort stage count: gh_stage_mapping has one row per discovered
      // (job, stage) pair, so it doubles as the "stages catalogued" figure
      // that the discovered-state UI displays.
      const { count: stageCount } = await supabase
        .from('gh_stage_mapping')
        .select('id', { count: 'exact', head: true })
        .eq('organization_id', orgId);

      const payload = (fp.discovered_payload ?? {}) as {
        custom_fields?: {
          candidate?: unknown[];
          application?: unknown[];
          job?: unknown[];
          offer?: unknown[];
        };
        sources?: unknown[];
        eeoc_available?: boolean;
      };

      if (cancelled) return;
      setSummary({
        offices: fp.offices_count ?? 0,
        departments: fp.departments_count ?? 0,
        users: fp.users_count ?? 0,
        active_jobs: fp.active_jobs_count ?? 0,
        archived_jobs: fp.archived_jobs_count ?? 0,
        stages_sampled: stageCount ?? 0,
        custom_fields: {
          candidate: payload.custom_fields?.candidate?.length ?? 0,
          application: payload.custom_fields?.application?.length ?? 0,
          job: payload.custom_fields?.job?.length ?? 0,
          offer: payload.custom_fields?.offer?.length ?? 0,
        },
        sources: payload.sources?.length ?? 0,
        eeoc_available: !!payload.eeoc_available,
      });
      setSchemaHash(fp.schema_hash ?? null);
      setStep('discovered');
    }
    void rehydrate();
    return () => { cancelled = true; };
  }, [orgId]);

  /** Reads the tenant's shape (offices, jobs, stages, custom fields). False on failure, with the reason on screen. */
  const discover = async (headers: Record<string, string>): Promise<boolean> => {
    setStep('discovering');
    const discoverRes = await fetch(`${supabaseFunctionsBase()}/greenhouse-discover`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ organization_id: orgId }),
    });
    const discoverBody = await discoverRes.json().catch(() => ({}));
    if (!discoverRes.ok || discoverBody.ok === false) {
      const msg = (discoverBody as { message?: string; error?: string }).message
        ?? (discoverBody as { error?: string }).error
        ?? `Discovery failed (HTTP ${discoverRes.status})`;
      setError(msg);
      setStep('error');
      return false;
    }
    setSummary(discoverBody.summary as DiscoverySummary);
    setSchemaHash(discoverBody.schema_hash as string);
    return true;
  };

  /** After the v3 credential passed its test and was stored: discover, then show the sync. */
  const handleV3Connected = async ({ created, warning }: { created: boolean; warning: string | null }) => {
    window.dispatchEvent(new Event(ATS_INTEGRATION_CHANGED_EVENT));
    if (!supabase) return;
    setError(null);
    const { data: { session } } = await supabase.auth.getSession();
    const jwt = session?.access_token;
    if (!jwt) {
      setError('No active session.');
      setStep('error');
      return;
    }
    if (await discover({ 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` })) {
      // A first connection in an empty workspace: the waiting screen at '/'
      // takes the first pull (and the warning). Otherwise, or when nothing
      // takes it, the pull starts here as before.
      const handedOff = created && heldRowsRef.current === 0 && !!orgId && handOffFirstSync({ orgId, warning });
      setConnectWarning(warning);
      setAutoStartSync(created && !handedOff);
      setStep('discovered');
    }
  };

  const replaceCredential = () => {
    setError(null);
    setConnectWarning(null);
    setAutoStartSync(false);
    setStep('paste');
  };
  // From the phone's ⋯ the menu goes with the connected view, so focus
  // would fall to the page: it moves to the form the item opened instead.
  const focusClientIdNext = useRef(false);
  const replaceCredentialFromMenu = () => {
    focusClientIdNext.current = true;
    replaceCredential();
  };
  useEffect(() => {
    if (step !== 'paste' || !focusClientIdNext.current) return;
    focusClientIdNext.current = false;
    document.getElementById('harvest-v3-client-id')?.focus();
  }, [step]);

  return (
    <>
    {/* How the credential is kept and how often it syncs are in the page's help. */}
    <SettingsSection
      title="Harvest connection"
      moreItems={step === 'discovered' && summary
        ? [{ label: 'Replace credential…', onSelect: replaceCredentialFromMenu, disabled: syncRunning || !isOrgAdmin }]
        : undefined}
    >
        {step !== 'discovered' && (
          <>
            <HarvestV3Credentials
              mode="connect"
              orgId={orgId}
              isOrgAdmin={isOrgAdmin}
              discovering={step === 'discovering'}
              onConnected={handleV3Connected}
            />
          </>
        )}

        {error && (
          <Notice tone="danger" className="mt-4">{error}</Notice>
        )}

        {step === 'discovered' && connectWarning && (
          <Notice tone="warning" className="mb-4">{connectWarning}</Notice>
        )}

        {step === 'discovered' && summary && (
          <DiscoveryResult
            summary={summary}
            schemaHash={schemaHash}
            orgId={orgId}
            isOrgAdmin={isOrgAdmin}
            autoStart={autoStartSync}
            onReconnect={replaceCredential}
            onRunningChange={setSyncRunning}
            showReplace={!phone}
          />
        )}
    </SettingsSection>
    {step === 'discovered' && <HarvestV3Credentials mode="manage" orgId={orgId} isOrgAdmin={isOrgAdmin} />}
    {step === 'discovered' && summary && (
      <>
        <CandidateNamesIngestControl orgId={orgId} isOrgAdmin={isOrgRoleAdmin} />
        <ReqNumberSourceControl orgId={orgId} isOrgAdmin={isOrgAdmin} />
        <FieldMappingControl orgId={orgId} isOrgAdmin={isOrgAdmin} />
        <InterviewNamesControl orgId={orgId} isOrgAdmin={isOrgAdmin} />
      </>
    )}
    </>
  );
}

// ---- Harvest v3 (OAuth) credential -------------------------------------------

/** Same words as greenhouse-validate-key's V3_ONLY_NOT_READY_MESSAGE. */
const V3_ONLY_NOT_READY =
  'Connecting Greenhouse with a Harvest v3 credential alone is not switched on yet. Import a CSV or Excel export for now, or try again later.';
//
// The v3 OAuth credential (client id + secret, optional acting user), stored
// through greenhouse-validate-key's v3 path, which mints a token, reads
// /v3/users and checks that offers are visible before saving.
//   * `connect`: the primary path in "Harvest connection" before the tenant
//     is discovered. A new org connects here with nothing else; the parent
//     then discovers the tenant and starts the first sync.
//   * `manage`: its own section once connected, to re-test or rotate.
//
// A new connection is refused while the workspace holds any rows
// (greenhouse-validate-key, org_has_data): Greenhouse records beside them
// would double every count. When those rows are the example data this browser
// loaded (the first-run default), Connect removes them first, through the
// same clear as Settings' Danger zone, and says so on the button. Rows from a
// file are the customer's own and still need the explicit Clear data.

interface V3Status {
  clientId: string | null;
  subUserId: string | null;
  validatedAt: string | null;
}

function HarvestV3Credentials({
  orgId,
  isOrgAdmin,
  mode,
  discovering = false,
  onConnected,
}: {
  orgId: string | null;
  isOrgAdmin: boolean;
  mode: 'connect' | 'manage';
  /** Connect mode: the parent is discovering the tenant after a successful connect. */
  discovering?: boolean;
  onConnected?: (result: { created: boolean; warning: string | null }) => void;
}) {
  const [status, setStatus] = useState<V3Status | null>(null);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [subUserId, setSubUserId] = useState('');
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  // Optional: the component tests render this form without the provider.
  const dashboard = useContext(DashboardContext);
  // The server's example-data flag (migration 133), read here as well: in a
  // browser that never loaded the example data, or before its rows have
  // loaded, the connect must still remove them first. When the server
  // answers it decides, since the connect deletes what it calls example data.
  const [serverExample, setServerExample] = useState<boolean | null>(null);
  useEffect(() => {
    setServerExample(null);
    if (mode !== 'connect' || !orgId) return;
    let cancelled = false;
    void readExampleDataFlag(orgId).then(flag => { if (!cancelled) setServerExample(flag); });
    return () => { cancelled = true; };
  }, [mode, orgId]);
  const showingExample = mode === 'connect'
    && (serverExample !== null ? serverExample : dashboard?.state.dataStore?.importSource === 'demo');

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!supabase || !orgId) return;
      // Fails quietly until migration 098 adds the columns.
      const { data, error: loadError } = await supabase
        .from('gh_integrations')
        .select('v3_client_id, v3_sub_user_id, v3_validated_at')
        .eq('organization_id', orgId)
        .maybeSingle();
      if (cancelled || loadError || !data) return;
      const row = data as { v3_client_id?: string | null; v3_sub_user_id?: string | null; v3_validated_at?: string | null };
      setStatus({ clientId: row.v3_client_id ?? null, subUserId: row.v3_sub_user_id ?? null, validatedAt: row.v3_validated_at ?? null });
      setClientId(row.v3_client_id ?? '');
      setSubUserId(row.v3_sub_user_id ?? '');
    }
    void load();
    return () => { cancelled = true; };
  }, [orgId]);

  const saveAndTest = async () => {
    setError(null);
    setWarning(null);
    if (!supabase || !orgId) { setError('Not signed in or no organization selected.'); return; }
    if (!clientId.trim()) { setError('Enter the Client ID.'); return; }
    if (!clientSecret.trim()) { setError('Enter the client secret. Greenhouse shows it once, when the credential is created.'); return; }
    if (subUserId.trim() && !/^[0-9]+$/.test(subUserId.trim())) { setError('The Greenhouse user ID must be a number.'); return; }

    setTesting(true);
    const track = mode === 'connect';
    if (track) trackEvent('gh_connect_started', { credential: 'v3_oauth' });
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const jwt = session?.access_token;
      if (!jwt) { setError('No active session.'); if (track) trackEvent('gh_connect_failed', { credential: 'v3_oauth', error_class: 'no_session' }); return; }
      if (showingExample && dashboard) {
        const cleared = await dashboard.clearPersistedData();
        if (!cleared.success) {
          setError(`Could not remove the example data, so nothing was connected. ${cleared.error ?? ''}`.trim());
          if (track) trackEvent('gh_connect_failed', { credential: 'v3_oauth', error_class: 'example_clear' });
          return;
        }
      }
      const res = await fetch(`${supabaseFunctionsBase()}/greenhouse-validate-key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
        body: JSON.stringify({
          organization_id: orgId,
          v3: { client_id: clientId.trim(), client_secret: clientSecret.trim(), sub_user_id: subUserId.trim() || null },
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean; message?: string; error?: string; warning?: string | null; v3_validated_at?: string; created?: boolean;
      };
      if (!res.ok || body.ok !== true) {
        // A function deployed before v3-only connections (it asks for the
        // v1 key, whose form a new org does not see) means the release is
        // not finished; say that rather than send them to a hidden form.
        const notReady = res.status === 409 && /Harvest API key first/i.test(body.message ?? '');
        setError(notReady ? V3_ONLY_NOT_READY : (body.message ?? body.error ?? `The test failed (HTTP ${res.status}).`));
        if (track) trackEvent('gh_connect_failed', { credential: 'v3_oauth', error_class: notReady ? 'not_ready' : `http_${res.status}` });
        return;
      }
      setClientSecret(''); // do not leave plaintext in component state
      setStatus({ clientId: clientId.trim(), subUserId: subUserId.trim() || null, validatedAt: body.v3_validated_at ?? new Date().toISOString() });
      if (mode === 'connect') {
        trackEvent('gh_connect_succeeded', { credential: 'v3_oauth' });
        onConnected?.({ created: body.created === true, warning: body.warning ?? null });
      } else {
        setWarning(body.warning ?? null);
      }
    } catch {
      setError('Could not reach PlatoVue to test the credential. Try again.');
      if (track) trackEvent('gh_connect_failed', { credential: 'v3_oauth', error_class: 'network' });
    } finally {
      setTesting(false);
    }
  };

  const testedOn = status?.validatedAt
    ? new Date(status.validatedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
    : null;
  const disabled = testing || discovering || !isOrgAdmin || !orgId;
  const adminOnlyHint = 'Only an organization admin can change the Greenhouse connection.';

  // Where to create the credential in Greenhouse, that it shows the secret
  // once, and what Connect and Test check are in the page's help. A row keeps
  // a hint only for what its label cannot say (what a blank user ID means),
  // and an admin-only reason when the form is locked.
  const fields = (
    <div className="divide-y divide-border/60">
      <SettingsRow
        label="Client ID"
        htmlFor="harvest-v3-client-id"
      >
        <Input
          id="harvest-v3-client-id"
          autoComplete="off"
          {...VERBATIM_INPUT_PROPS}
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          disabled={disabled}
        />
      </SettingsRow>
      <SettingsRow
        label="Client secret"
        htmlFor="harvest-v3-client-secret"
      >
        <Input
          id="harvest-v3-client-secret"
          type="password"
          autoComplete="new-password"
          {...VERBATIM_INPUT_PROPS}
          placeholder={status?.validatedAt ? 'Saved. Paste it again to re-test or replace it.' : undefined}
          value={clientSecret}
          onChange={(e) => setClientSecret(e.target.value)}
          disabled={disabled}
        />
      </SettingsRow>
      <SettingsRow
        label="Greenhouse user ID (optional)"
        htmlFor="harvest-v3-sub"
        hint="Blank uses Greenhouse's integration user, which sees the whole account. A user you enter must be allowed to see private fields, salary and offers."
      >
        <Input
          id="harvest-v3-sub"
          inputMode="numeric"
          autoComplete="off"
          {...VERBATIM_INPUT_PROPS}
          value={subUserId}
          onChange={(e) => setSubUserId(e.target.value)}
          disabled={disabled}
        />
      </SettingsRow>
      {mode === 'connect' ? (
        <SettingsRow label="Connect" hint={isOrgAdmin ? undefined : adminOnlyHint}>
          <Button variant="primary" onClick={saveAndTest} loading={testing || discovering} disabled={disabled} fullWidthOnMobile className="self-start">
            {testing ? 'Connecting…' : discovering ? 'Discovering tenant…' : showingExample ? 'Remove example data and connect' : 'Connect'}
          </Button>
        </SettingsRow>
      ) : (
        <SettingsRow label="Test" hint={isOrgAdmin ? undefined : adminOnlyHint}>
          <div className="flex flex-col gap-3">
            <Button variant="primary" onClick={saveAndTest} loading={testing} disabled={disabled} fullWidthOnMobile className="self-start">
              {testing ? 'Testing…' : 'Save and test'}
            </Button>
            <p className="text-sm text-muted-foreground" data-testid="harvest-v3-status">
              {testedOn ? `Connected · tested ${testedOn}` : 'Not connected yet.'}
            </p>
          </div>
        </SettingsRow>
      )}
    </div>
  );

  if (mode === 'connect') {
    return (
      <div data-testid="harvest-v3-connect">
        {showingExample && (
          <Notice tone="info" role="none" className="mb-4" id="harvest-v3-example-notice">
            This workspace is showing example data. Connecting removes it first, so every number you see is your own.
          </Notice>
        )}
        {fields}
        {error && <Notice tone="danger" className="mt-4">{error}</Notice>}
      </div>
    );
  }

  return (
    <SettingsSection
      title="Harvest v3 (OAuth)"
      actions={testedOn ? <Badge tone="success">Connected</Badge> : undefined}
      data-testid="harvest-v3-credentials"
    >
      {fields}
      {error && <Notice tone="danger" className="mt-4">{error}</Notice>}
      {warning && <Notice tone="warning" className="mt-4">{warning}</Notice>}
    </SettingsSection>
  );
}

type BackfillStatus =
  | 'noop'
  | 'noop_completed'
  | 'completed'
  | 'already_completed'
  | 'paused'
  | 'running'
  | 'failed'
  | 'budget_exhausted';
interface ResourceReport {
  rows_persisted: number;
  status: BackfillStatus;
  /** 'delta' when the pass only pulled changes since the last completed pass. */
  mode?: 'full' | 'delta';
  error?: string;
}
type BackfillReport = Record<string, ResourceReport>;

const MAX_INVOCATIONS = 50; // safety bound; ~50 × 25s = ~20 minutes of backfill time

function isStillWorking(report: BackfillReport): boolean {
  return Object.entries(report).some(
    ([, r]) => r.status === 'paused' || r.status === 'running' || r.status === 'budget_exhausted',
  );
}

function firstFailure(report: BackfillReport): { resource: string; error: string } | null {
  for (const [resource, r] of Object.entries(report)) {
    if (r.status === 'failed') return { resource, error: r.error ?? 'unknown error' };
  }
  return null;
}

function DiscoveryResult({
  summary,
  schemaHash,
  orgId,
  isOrgAdmin,
  autoStart = false,
  onReconnect,
  onRunningChange,
  showReplace = true,
}: {
  summary: DiscoverySummary;
  schemaHash: string | null;
  orgId: string | null;
  isOrgAdmin: boolean;
  /** Start the first sync on mount: the connect just created the integration. */
  autoStart?: boolean;
  onReconnect: () => void;
  /** Told when a sync starts and stops (the phone's ⋯ Replace credential waits for it). */
  onRunningChange?: (running: boolean) => void;
  /** The Replace credential button; a phone has it in the card's ⋯ instead. */
  showReplace?: boolean;
}) {
  const [running, setRunning] = useState(false);
  useEffect(() => { onRunningChange?.(running); }, [running, onRunningChange]);
  const [invocations, setInvocations] = useState(0);
  const [totals, setTotals] = useState<Record<string, number>>({});
  const [lastReport, setLastReport] = useState<BackfillReport | null>(null);
  const [backfillError, setBackfillError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const cancelRef = useRef(false);

  const startBackfill = async () => {
    if (!supabase) {
      setBackfillError('Supabase client not configured.');
      return;
    }
    cancelRef.current = false;
    setRunning(true);
    setBackfillError(null);
    setDone(false);
    setInvocations(0);
    setTotals({});
    setLastReport(null);

    const { data: { session } } = await supabase.auth.getSession();
    const jwt = session?.access_token;
    if (!jwt) {
      setBackfillError('No active session.');
      setRunning(false);
      return;
    }

    const accumulated: Record<string, number> = {};

    for (let i = 0; i < MAX_INVOCATIONS; i++) {
      if (cancelRef.current) {
        setBackfillError('Cancelled.');
        break;
      }
      setInvocations(i + 1);

      let res: Response;
      try {
        res = await fetch(`${supabaseFunctionsBase()}/greenhouse-backfill`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
          body: JSON.stringify({ organization_id: orgId }),
        });
      } catch (e: unknown) {
        setBackfillError(`Network error: ${(e as Error).message ?? 'unknown'}`);
        break;
      }
      const body = (await res.json().catch(() => ({}))) as { report?: BackfillReport; error?: string; skipped?: string };
      if (!res.ok) {
        setBackfillError(body.error ?? `HTTP ${res.status}`);
        break;
      }
      if (body.skipped === 'in_progress') {
        // The scheduled sync (or another tab) is mid-chunk; wait and retry.
        await new Promise((r) => setTimeout(r, 15_000));
        continue;
      }
      const report = body.report ?? {};
      setLastReport(report);

      // Accumulate per-resource rows across invocations
      for (const [resource, r] of Object.entries(report)) {
        if (resource.startsWith('_')) continue;
        accumulated[resource] = (accumulated[resource] ?? 0) + (r.rows_persisted ?? 0);
      }
      setTotals({ ...accumulated });

      const failure = firstFailure(report);
      if (failure) {
        setBackfillError(`${failure.resource}: ${failure.error}`);
        break;
      }
      if (!isStillWorking(report)) {
        setDone(true);
        // Backfill wrote directly to Supabase via service role, bypassing the
        // client-side IndexedDB cache. Without this, the dashboard would keep
        // serving the pre-backfill snapshot until the 24-hour TTL expires.
        if (orgId) {
          invalidateCache(orgId).catch((err) => {
            console.warn('[backfill] cache invalidate failed:', err);
          });
        }
        break;
      }
    }

    setRunning(false);
  };

  const cancel = () => {
    cancelRef.current = true;
  };

  // A new connection starts its first pull at once, so the progress shows
  // here and on the first-run screen. If the user leaves, the 10-minute
  // scheduled sync finishes it.
  const autoStartedRef = useRef(false);
  useEffect(() => {
    if (!autoStart || !isOrgAdmin || autoStartedRef.current) return;
    autoStartedRef.current = true;
    void startBackfill();
    // Once per mount; startBackfill is recreated every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, isOrgAdmin]);

  return (
    <div>
      {/* settings-13: the connected page opens on how the sync is doing; the
          tenant's shape is one tap away. */}
      <GreenhouseSyncStatus
        orgId={orgId}
        running={running}
        pass={invocations}
        canSync={isOrgAdmin}
        onSyncNow={() => { void startBackfill(); }}
        onCancel={cancel}
      />
      <Disclosure className="mb-4" summary="What PlatoVue found in Greenhouse">
      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-3 text-sm">
        <Row label="Offices" value={summary.offices} />
        <Row label="Departments" value={summary.departments} />
        <Row label="Users" value={summary.users} />
        <Row label="Open jobs" value={summary.active_jobs} />
        <Row label="Closed jobs (last 24mo)" value={summary.archived_jobs} />
        <Row label="Stages catalogued" value={summary.stages_sampled} />
        <Row label="Custom fields (candidate)" value={summary.custom_fields.candidate} />
        <Row label="Custom fields (application)" value={summary.custom_fields.application} />
        <Row label="Custom fields (job)" value={summary.custom_fields.job} />
        <Row label="Custom fields (offer)" value={summary.custom_fields.offer} />
        <Row label="Sources" value={summary.sources} />
        <Row
          label="EEOC enabled"
          value={
            <Badge tone={summary.eeoc_available ? 'success' : 'neutral'}>
              {summary.eeoc_available ? 'Yes' : 'No'}
            </Badge>
          }
        />
      </dl>
      </Disclosure>
      {showReplace && (
        <div className="mt-4 flex flex-col md:flex-row gap-2">
          <Button variant="secondary" onClick={onReconnect} disabled={running || !isOrgAdmin} fullWidthOnMobile>
            Replace credential
          </Button>
        </div>
      )}

      {/* How the sync works (a full backfill, then changes only) is in the
          page's help; this shows how it is doing. */}

      {(running || done || lastReport) && (
        <BackfillProgress
          running={running}
          done={done}
          totals={totals}
          lastReport={lastReport}
          error={backfillError}
        />
      )}
    </div>
  );
}

function BackfillProgress({
  running,
  done,
  totals,
  lastReport,
  error,
}: {
  running: boolean;
  done: boolean;
  totals: Record<string, number>;
  lastReport: BackfillReport | null;
  error: string | null;
}) {
  const visible = Object.entries(totals).filter(([resource, total]) => {
    const r = lastReport?.[resource];
    return total > 0 || (r && r.status !== 'noop');
  });
  const isDelta = Object.values(lastReport ?? {}).some((r) => r.mode === 'delta');
  const noun = isDelta ? 'Sync' : 'Backfill';

  return (
    <div className="mt-4 p-4 rounded-md border border-border bg-muted/30">
      <div className="text-sm font-medium mb-2">
        {error
          ? `${noun} stopped`
          : done
          ? `${noun} complete`
          : running
          ? `${noun} in progress…`
          : `${noun} paused`}
      </div>
      {visible.length === 0 ? (
        <p className="text-xs text-muted-foreground">Starting…</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {visible.map(([resource, total]) => {
            const status = lastReport?.[resource]?.status ?? 'paused';
            const mode = lastReport?.[resource]?.mode;
            return (
              <li key={resource} className="flex items-center justify-between tabular-nums text-xs">
                <span className="text-muted-foreground">
                  {RESOURCE_LABEL[resource] ?? resource}
                  {mode === 'delta' && <span className="ml-1 text-muted-foreground">(changes only)</span>}
                </span>
                <span className="flex items-center gap-3">
                  <span>{total.toLocaleString()} rows</span>
                  <StatusBadge status={status} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {error && (
        <div className="mt-3 p-2 rounded-md border bg-destructive/10 border-destructive/20 text-destructive text-xs" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: BackfillStatus }) {
  const tone: Record<BackfillStatus, ControlTone> = {
    completed: 'success',
    already_completed: 'success',
    noop_completed: 'success',
    noop: 'neutral',
    paused: 'warning',
    running: 'warning',
    budget_exhausted: 'warning',
    failed: 'destructive',
  };
  const label: Record<BackfillStatus, string> = {
    completed: 'Done', already_completed: 'Done', noop_completed: 'Done', noop: 'Skipped',
    paused: 'In progress', running: 'In progress', budget_exhausted: 'In progress', failed: 'Failed',
  };
  return <Badge tone={tone[status] ?? 'neutral'}>{label[status] ?? status.replace(/_/g, ' ')}</Badge>;
}

/**
 * The connected page's first line: connected, when the last sync finished (or
 * what it is pulling now), that it runs on its own every 10 minutes, the last
 * error if there is one, and Sync now. Read from the same sync state the
 * sidebar's strip shows.
 */
function GreenhouseSyncStatus({ orgId, running, pass, canSync, onSyncNow, onCancel }: { orgId: string | null; running: boolean; pass: number; canSync: boolean; onSyncNow: () => void; onCancel: () => void }) {
  const sync = useAtsSyncStatus(orgId, true);
  const last = sync.lastCompletedAt;
  return (
    <section aria-label="Sync status" className="mb-4 rounded-lg border border-border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Badge tone="success">Connected</Badge>
        <p className="min-w-0 flex-1 text-sm text-foreground">
          {sync.inProgress && sync.active
            ? <>Syncing now · {sync.active.label}</>
            : <>Last sync {last ? timeLabel(last) : 'not finished yet'}</>}
          <span className="text-muted-foreground"> · syncs on its own every 10 minutes</span>
        </p>
        {/* The one place to start a sync, first or later; Cancel appears only while one runs. */}
        <Button variant="primary" size="sm" disabled={running || !canSync} onClick={onSyncNow}>{running ? `Syncing… (pass ${pass})` : 'Sync now'}</Button>
        {running && <Button variant="secondary" size="sm" onClick={onCancel}>Cancel</Button>}
      </div>
      {sync.lastError && <p className="mt-2 text-sm text-warning">Last error: {sync.lastError}</p>}
    </section>
  );
}

function Row({ label, value }: { label: string; value: number | React.ReactNode }) {
  return (
    <div className="flex items-center justify-between border border-border rounded-md px-3 py-2 bg-muted/30">
      <span className="text-muted-foreground">{label}</span>
      <span className="tabular-nums">{typeof value === 'number' ? value.toLocaleString() : value}</span>
    </div>
  );
}

function supabaseFunctionsBase(): string {
  const url = process.env.REACT_APP_SUPABASE_URL;
  if (!url) throw new Error('REACT_APP_SUPABASE_URL is not configured');
  return `${url}/functions/v1`;
}

export default GreenhouseIntegrationSettings;

// ---- Requisition number source -------------------------------------------
//
// Greenhouse's numeric job id is only meaningful inside Greenhouse. Companies
// refer to reqs by their own number (Workday "JR…" etc.), which Greenhouse
// carries in job.requisition_id, per opening in openings[].opening_id, or in a
// job custom field. Persisted to gh_integrations.req_number_source and applied
// on the next sync (jobs are re-pulled every cycle).

type ReqNumberSourceKind = 'auto' | 'requisition_id' | 'opening_id' | 'job_id' | 'custom';

const REQ_NUMBER_SOURCE_OPTIONS: Array<{ id: ReqNumberSourceKind; label: string; hint: string }> = [
  { id: 'auto', label: 'Auto', hint: 'Requisition ID if set, otherwise the opening ID' },
  { id: 'requisition_id', label: 'Requisition ID', hint: 'Greenhouse job field "Requisition ID"' },
  { id: 'opening_id', label: 'Opening ID', hint: 'Per-opening ID (first opening on the job)' },
  { id: 'custom', label: 'Custom field', hint: 'A job custom field, by its API key' },
  { id: 'job_id', label: 'Greenhouse job ID', hint: 'The numeric Greenhouse id' },
];

function ReqNumberSourceControl({ orgId, isOrgAdmin }: { orgId: string | null; isOrgAdmin: boolean }) {
  const [kind, setKind] = useState<ReqNumberSourceKind>('auto');
  const [customKey, setCustomKey] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase || !orgId) return;
    let cancelled = false;
    supabase
      .from('gh_integrations')
      .select('req_number_source')
      .eq('organization_id', orgId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) {
          // Could not read the saved choice; fall back to 'auto' so the
          // editor still works instead of staying disabled.
          console.warn('[gh-settings] req_number_source read failed:', error.message);
        }
        const v = (data as { req_number_source?: string | null } | null)?.req_number_source ?? 'auto';
        setSaved(v);
        if (v.startsWith('custom:')) {
          setKind('custom');
          setCustomKey(v.slice('custom:'.length));
        } else {
          setKind(v as ReqNumberSourceKind);
        }
      });
    return () => { cancelled = true; };
  }, [orgId]);

  const value = kind === 'custom' ? `custom:${customKey.trim()}` : kind;
  const dirty = saved !== null && value !== saved;
  const customKeyMissing = kind === 'custom' && customKey.trim().length === 0;

  const applyValue = (v: string) => {
    if (v.startsWith('custom:')) {
      setKind('custom');
      setCustomKey(v.slice('custom:'.length));
    } else {
      setKind(v as ReqNumberSourceKind);
      setCustomKey('');
    }
  };

  const save = async () => {
    if (!supabase || !orgId || customKeyMissing) return;
    setStatus('saving');
    setErrorMsg(null);
    // updated_at is what the backfill compares against the last completed jobs
    // pass to decide it must re-pull every job. There is no BEFORE UPDATE
    // trigger on gh_integrations, so without setting it here the promised
    // "applies on the next sync" never happens.
    const { data, error } = await supabase
      .from('gh_integrations')
      .update({ req_number_source: value, updated_at: new Date().toISOString() })
      .eq('organization_id', orgId)
      .select('id');
    if (error) {
      setStatus('error');
      setErrorMsg('Could not save.');
      return;
    }
    // RLS restricts the update to org admins with USING only, so a member's
    // update matches zero rows and returns no error. An empty result is a
    // rejected write, not a success.
    if (!data || data.length === 0) {
      setStatus('error');
      setErrorMsg('Only org admins can change integration settings.');
      return;
    }
    setSaved(value);
    setStatus('saved');
  };

  return (
    <SettingsSection
      title="Requisition number"
      description="The Greenhouse field that holds your req number (for example JR12345). Applies on the next sync."
    >
      <SettingsRow
        label="Source field"
        htmlFor="req-number-source"
        labelId="req-number-source-label"
        hint={REQ_NUMBER_SOURCE_OPTIONS.find((o) => o.id === kind)?.hint}
      >
        <div className="flex flex-col md:flex-row gap-2">
          <Select
            id="req-number-source"
            labelledBy="req-number-source-label"
            className="w-full md:w-auto md:min-w-[220px]"
            value={kind}
            onChange={(v) => { setKind(v as ReqNumberSourceKind); setStatus('idle'); }}
            disabled={!isOrgAdmin}
            options={REQ_NUMBER_SOURCE_OPTIONS.map((o) => ({ value: o.id, label: o.label, hint: o.hint }))}
          />
          {kind === 'custom' && (
            <Input
              type="text"
              aria-label="Requisition number custom field key"
              value={customKey}
              onChange={(e) => { setCustomKey(e.target.value); setStatus('idle'); }}
              placeholder="custom field key"
              spellCheck={false}
              disabled={!isOrgAdmin}
              className="tabular-nums w-full md:w-auto"
            />
          )}
        </div>
        {!isOrgAdmin && <p className="mt-2 text-xs text-muted-foreground">Only org admins can change integration settings.</p>}
      </SettingsRow>
      <SettingsSaveBar
        className="mt-5"
        dirty={isOrgAdmin && dirty}
        onSave={() => { void save(); }}
        onDiscard={() => { if (saved !== null) applyValue(saved); setStatus('idle'); setErrorMsg(null); }}
        saving={status === 'saving'}
        blockedReason={customKeyMissing ? 'Enter the custom field key.' : null}
        error={status === 'error' ? (errorMsg ?? 'Could not save.') : null}
        savedMessage={status === 'saved' ? 'Saved. Applies on the next sync, within 10 minutes.' : null}
        subject="the requisition number source"
      />
    </SettingsSection>
  );
}

// ---- Field mapping: Function and Region --------------------------------------
//
// Which Greenhouse job field feeds PlatoVue's Function / Region, and how each
// distinct Greenhouse value translates. Persisted to
// gh_integrations.field_mapping; applied on the next sync.

type FieldSource = 'department' | 'office' | 'custom' | 'none';
interface FieldRuleState { source: FieldSource; customKey: string; values: Record<string, string> }
interface FieldMappingState { function: FieldRuleState; region: FieldRuleState; level: FieldRuleState; job_family: FieldRuleState }

/** A job custom field as discovered from the tenant (select options when it is a single_select). */
interface JobCustomField { key: string; name: string; valueType: string; options: string[] }

const FUNCTION_TARGETS = ['Engineering', 'Product', 'Sales', 'G&A', 'Marketing', 'Operations', 'Finance', 'Legal', 'HR', 'Other'];
const REGION_TARGETS = ['AMER', 'EMEA', 'APAC', 'LATAM'];

function parseRule(raw: { source?: string; values?: Record<string, string> } | undefined, fallback: FieldSource): FieldRuleState {
  const src = raw?.source ?? fallback;
  if (src.startsWith('custom:')) return { source: 'custom', customKey: src.slice('custom:'.length), values: raw?.values ?? {} };
  const known: FieldSource[] = ['department', 'office', 'none'];
  return { source: known.includes(src as FieldSource) ? (src as FieldSource) : fallback, customKey: '', values: raw?.values ?? {} };
}

function stateFromSerialized(json: string): FieldMappingState {
  const fm = (JSON.parse(json) ?? {}) as Record<string, { source?: string; values?: Record<string, string> }>;
  return {
    function: parseRule(fm.function, 'department'),
    region: parseRule(fm.region, 'office'),
    level: parseRule(fm.level, 'none'),
    job_family: parseRule(fm.job_family, 'none'),
  };
}

function slugFieldName(name: string): string {
  return name.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function serializeAll(st: FieldMappingState): Record<keyof FieldMappingState, { source: string; values: Record<string, string> }> {
  return {
    function: serializeRule(st.function),
    region: serializeRule(st.region),
    level: serializeRule(st.level),
    job_family: serializeRule(st.job_family),
  };
}

function serializeRule(r: FieldRuleState): { source: string; values: Record<string, string> } {
  const source = r.source === 'custom' ? `custom:${r.customKey.trim()}` : r.source;
  return { source, values: r.values };
}

function FieldMappingControl({ orgId, isOrgAdmin }: { orgId: string | null; isOrgAdmin: boolean }) {
  const [state, setState] = useState<FieldMappingState | null>(null);
  const [savedJson, setSavedJson] = useState<string>('');
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // Distinct Greenhouse values seen on this org's jobs, per source.
  const [seen, setSeen] = useState<{ department: Map<string, number>; office: Map<string, number> }>({ department: new Map(), office: new Map() });
  const [customFields, setCustomFields] = useState<JobCustomField[]>([]);
  // Per-rule sort for the value tables (standard DataTableV2, controlled).
  const [valueSort, setValueSort] = useState<Record<string, { column: string; direction: SortDirection }>>({});

  useEffect(() => {
    if (!supabase || !orgId) return;
    let cancelled = false;
    (async () => {
      const { data: integ } = await supabase
        .from('gh_integrations')
        .select('field_mapping')
        .eq('organization_id', orgId)
        .maybeSingle();
      const fm = ((integ as { field_mapping?: Record<string, { source?: string; values?: Record<string, string> }> } | null)?.field_mapping) ?? {};
      const next: FieldMappingState = {
        function: parseRule(fm.function, 'department'),
        region: parseRule(fm.region, 'office'),
        level: parseRule(fm.level, 'none'),
        job_family: parseRule(fm.job_family, 'none'),
      };
      // Job custom fields from discovery, so custom sources are a pick list
      // and single-select fields bring their options to the value table.
      const { data: fp } = await supabase
        .from('gh_tenant_fingerprint')
        .select('discovered_payload')
        .eq('organization_id', orgId)
        .maybeSingle();
      const jobFields = (((fp as { discovered_payload?: { custom_fields?: { job?: Array<Record<string, unknown>> } } } | null)?.discovered_payload?.custom_fields?.job) ?? [])
        .filter((f) => typeof f.name_key === 'string' && f.active !== false)
        .map((f) => ({
          // Greenhouse keys job/offer payload custom_fields by a slug of the
          // DISPLAY name ("Level" → "level"), not by name_key ("seniority").
          key: slugFieldName(String(f.name ?? f.name_key)),
          name: String(f.name ?? f.name_key),
          valueType: String(f.value_type ?? ''),
          options: ((f.custom_field_options as Array<{ name?: string }> | undefined) ?? []).map((o) => o.name ?? '').filter(Boolean),
        }));
      // Department names are on every req (business_unit); offices come from the
      // identifier snapshot written by the latest backfill.
      const { data: reqs } = await supabase
        .from('requisitions')
        .select('business_unit, raw_data')
        .eq('organization_id', orgId)
        .limit(5000);
      const department = new Map<string, number>();
      const office = new Map<string, number>();
      for (const r of (reqs ?? []) as Array<{ business_unit?: string | null; raw_data?: { offices?: Array<string | null> } | null }>) {
        if (r.business_unit) department.set(r.business_unit, (department.get(r.business_unit) ?? 0) + 1);
        const o = r.raw_data?.offices?.[0];
        if (o) office.set(o, (office.get(o) ?? 0) + 1);
      }
      if (cancelled) return;
      setState(next);
      setSavedJson(JSON.stringify(serializeAll(next)));
      setSeen({ department, office });
      setCustomFields(jobFields);
    })();
    return () => { cancelled = true; };
  }, [orgId]);

  if (!state) return null;

  const payload = serializeAll(state);
  const dirty = JSON.stringify(payload) !== savedJson;
  const customUnset = (['function', 'region', 'level', 'job_family'] as Array<keyof FieldMappingState>).filter((k) => state[k].source === 'custom' && !state[k].customKey.trim());
  const FIELD_TITLE: Record<keyof FieldMappingState, string> = { function: 'Function', region: 'Region', level: 'Level', job_family: 'Job family / class' };

  const update = (field: keyof FieldMappingState, patch: Partial<FieldRuleState>) => {
    setState((prev) => prev ? { ...prev, [field]: { ...prev[field], ...patch } } : prev);
    setStatus('idle');
  };
  const setValue = (field: keyof FieldMappingState, ghValue: string, target: string | null) => {
    setState((prev) => {
      if (!prev) return prev;
      const values = { ...prev[field].values };
      if (target === null) delete values[ghValue]; else values[ghValue] = target;
      return { ...prev, [field]: { ...prev[field], values } };
    });
    setStatus('idle');
  };

  const save = async () => {
    if (!supabase || !orgId) return;
    setStatus('saving');
    setErrorMsg(null);
    // See ReqNumberSourceControl.save: updated_at is the signal the backfill
    // uses to re-pull every job, and nothing else bumps it.
    const { data, error } = await supabase
      .from('gh_integrations')
      .update({ field_mapping: payload, updated_at: new Date().toISOString() })
      .eq('organization_id', orgId)
      .select('id');
    if (error) { setStatus('error'); setErrorMsg('Could not save.'); return; }
    if (!data || data.length === 0) {
      setStatus('error');
      setErrorMsg('Only org admins can change integration settings.');
      return;
    }
    setSavedJson(JSON.stringify(payload));
    setStatus('saved');
  };

  const valuesFor = (rule: FieldRuleState): Array<[string, number]> => {
    if (rule.source === 'custom') {
      // Options of a single-select field, in the tenant's own order; counts
      // are unknown until the next sync.
      const field = customFields.find((f) => f.key === rule.customKey);
      return (field?.options ?? []).map((o) => [o, 0]);
    }
    const m = rule.source === 'department' ? seen.department : rule.source === 'office' ? seen.office : new Map<string, number>();
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]);
  };

  const renderRule = (
    field: keyof FieldMappingState,
    title: string,
    help: string,
    targets: string[],
    passThroughLabel: string,
    allowIgnore: boolean,
    sources: Array<{ id: FieldSource; label: string }>,
  ) => {
    const rule = state[field];
    const rows = valuesFor(rule);
    return (
      <div className="mt-4">
        <PanelTitle>{title}</PanelTitle>
        <p className="text-xs text-muted-foreground mb-2">{help}</p>
        <div className="flex flex-col md:flex-row gap-2">
          <label id={`${field}-source-label`} htmlFor={`${field}-source`} className="sr-only">
            {`${title} source`}
          </label>
          <Select
            id={`${field}-source`}
            labelledBy={`${field}-source-label`}
            className="w-full md:w-auto md:min-w-[200px]"
            value={rule.source}
            onChange={(v) => update(field, { source: v as FieldSource })}
            disabled={!isOrgAdmin}
            options={sources.map((s) => ({ value: s.id, label: s.label }))}
          />
          {rule.source === 'custom' && (
            customFields.length > 0 ? (
              <>
                <label id={`${field}-custom-label`} htmlFor={`${field}-custom`} className="sr-only">
                  {`${title} custom field`}
                </label>
                <Select
                  id={`${field}-custom`}
                  labelledBy={`${field}-custom-label`}
                  className="w-full md:w-auto md:min-w-[200px]"
                  value={rule.customKey}
                  onChange={(v) => update(field, { customKey: v })}
                  disabled={!isOrgAdmin}
                  options={customFields.map((f) => ({ value: f.key, label: f.name }))}
                  placeholder="Choose a job field…"
                  allowEmpty
                />
              </>
            ) : (
              <Input
                type="text"
                aria-label={`${title} custom field key`}
                value={rule.customKey}
                onChange={(e) => update(field, { customKey: e.target.value })}
                placeholder="custom field key"
                spellCheck={false}
                disabled={!isOrgAdmin}
                className="tabular-nums w-full md:w-auto"
              />
            )
          )}
        </div>
        {rule.source !== 'none' && (
          rows.length === 0 ? (
            <p className="text-xs text-muted-foreground mt-2">
              {rule.source === 'custom' ? 'Custom field values are mapped after the next sync.' : 'No values yet. Run a sync to load them.'}
            </p>
          ) : (
            <div className="mt-2">
              {(() => {
                const sort = valueSort[field] ?? { column: 'count', direction: 'desc' as SortDirection };
                type ValueRow = { ghValue: string; count: number; mapped: string | undefined };
                const tableRows: ValueRow[] = rows
                  .map(([ghValue, count]) => ({ ghValue, count, mapped: rule.values[ghValue] }))
                  .sort((a, b) => {
                    const av = sort.column === 'ghValue' ? a.ghValue : sort.column === 'mapped' ? (a.mapped ?? '') : a.count;
                    const bv = sort.column === 'ghValue' ? b.ghValue : sort.column === 'mapped' ? (b.mapped ?? '') : b.count;
                    if (av === bv) return 0;
                    const cmp = av < bv ? -1 : 1;
                    return sort.direction === 'asc' ? cmp : -cmp;
                  });
                const columns: DataTableColumn<ValueRow>[] = [
                  { key: 'ghValue', header: 'Greenhouse value', sortable: true, render: (r) => <span className="text-foreground">{r.ghValue}</span> },
                  { key: 'count', header: 'Reqs', sortable: true, align: 'right', cellClass: 'tabular-nums text-xs text-muted-foreground', render: (r) => (r.count > 0 ? r.count : '—') },
                  { key: 'mapped', header: 'Shows as', sortable: true, render: (r) => {
                    const selectValue = r.mapped === undefined ? '__keep__' : r.mapped === '' ? '__ignore__' : r.mapped;
                    return (
                      <div className="relative">
                        <select
                          aria-label={`Map ${r.ghValue}`}
                          value={selectValue}
                          disabled={!isOrgAdmin}
                          onChange={(e) => {
                            const v = e.target.value;
                            setValue(field, r.ghValue, v === '__keep__' ? null : v === '__ignore__' ? '' : v);
                          }}
                          className={SELECT}
                        >
                          <option value="__keep__">{passThroughLabel}</option>
                          {targets.map((t) => <option key={t} value={t}>{t}</option>)}
                          {allowIgnore && <option value="__ignore__">Ignore (blank)</option>}
                        </select>
                        <ChevronDown
                          className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
                          aria-hidden="true"
                        />
                      </div>
                    );
                  } },
                ];
                return (
                  <DataTableV2
                    columns={columns}
                    data={tableRows}
                    keyExtractor={(r) => r.ghValue}
                    noEvidence="Each row is a Greenhouse field value and the number of records that carry it; the mapping is configuration, not a count of candidates."

                    sortColumn={sort.column}
                    sortDirection={sort.direction}
                    onSort={(column, direction) => setValueSort((prev) => ({ ...prev, [field]: { column, direction } }))}
                    minWidth="420px"
                    mobileCards={{ titleKey: 'ghValue', badgeKey: 'count', primaryKeys: ['mapped'] }}
                    fixedLayout={false}
                    caption={`${title} values`}
                  />
                );
              })()}
            </div>
          )
        )}
      </div>
    );
  };

  return (
    // Each rule says what it drives; what the section is for is in the page's
    // help, and the save bar says it applies on the next sync.
    <SettingsSection title="Field mapping">
      <div className="-mt-4">
      {renderRule(
        'function',
        'Function',
        'Drives the Function filter and every per-function breakdown.',
        FUNCTION_TARGETS,
        'Keep Greenhouse value',
        true,
        [
          { id: 'department', label: 'Department' },
          { id: 'office', label: 'Office' },
          { id: 'custom', label: 'Custom field' },
          { id: 'none', label: 'Not tracked' },
        ],
      )}
      {renderRule(
        'level',
        'Level',
        'Seniority or grade (for example M3, P5, S2). Drives the Level filter.',
        [],
        'Keep Greenhouse value',
        true,
        [
          { id: 'none', label: 'Not tracked' },
          { id: 'custom', label: 'Custom field' },
        ],
      )}
      {renderRule(
        'job_family',
        'Job family / class',
        'A second grouping such as exempt status, job family, or cost center. Drives the Job Family filter.',
        [],
        'Keep Greenhouse value',
        true,
        [
          { id: 'none', label: 'Not tracked' },
          { id: 'custom', label: 'Custom field' },
          { id: 'department', label: 'Department' },
        ],
      )}
      {renderRule(
        'region',
        'Region',
        'Drives the Region filter. Jobs with no value fall back to AMER.',
        REGION_TARGETS,
        'Keep Greenhouse value',
        true,
        [
          { id: 'office', label: 'Office' },
          { id: 'custom', label: 'Custom field' },
          { id: 'none', label: 'Not tracked (AMER)' },
        ],
      )}
      </div>
      {!isOrgAdmin && <p className="mt-4 text-xs text-muted-foreground">Only org admins can change integration settings.</p>}
      <SettingsSaveBar
        className="mt-5"
        dirty={isOrgAdmin && dirty}
        onSave={() => { void save(); }}
        onDiscard={() => { setState(stateFromSerialized(savedJson)); setStatus('idle'); setErrorMsg(null); }}
        saving={status === 'saving'}
        blockedReason={customUnset.length > 0 ? `Choose the custom field for ${customUnset.map((k) => FIELD_TITLE[k]).join(' and ')}.` : null}
        error={status === 'error' ? (errorMsg ?? 'Could not save.') : null}
        savedMessage={status === 'saved' ? 'Saved. Applies on the next sync, within 10 minutes.' : null}
        subject="the field mapping"
        saveLabel="Save field mapping"
      />
    </SettingsSection>
  );
}

// ---- Interview names → stage --------------------------------------------------
//
// Stage-entry events are built from interview kit names. Names that match a
// mapped stage resolve automatically; anything else can be pinned here.
// Changing a pin requires rebuilding interview events (old ones carry the
// stage in their id), which re-pulls /scheduled_interviews in full.

const INTERVIEW_STAGE_OPTIONS: Array<{ id: string; label: string }> = [
  { id: 'SCREEN', label: 'Screen' },
  { id: 'HM_SCREEN', label: 'HM Screen' },
  { id: 'ONSITE', label: 'Onsite' },
  { id: 'FINAL', label: 'Final' },
];

interface InterviewNameRow { name: string; canonical_stage: string | null; seen_count: number; override_stage: string | null; override_set: boolean }

/** How many names the list reads, most-seen first. */
const INTERVIEW_NAMES_LIMIT = 200;

/** "Resolved as" in words: the stage keys and the skip marker. */
const RESOLVED_LABELS: Record<string, string> = {
  SCREEN: 'Screen',
  HM_SCREEN: 'HM screen',
  ONSITE: 'Onsite',
  FINAL: 'Final',
  skipped: 'Skipped',
};

function InterviewNamesControl({ orgId, isOrgAdmin }: { orgId: string | null; isOrgAdmin: boolean }) {
  const [rows, setRows] = useState<InterviewNameRow[] | null>(null);
  const [savingName, setSavingName] = useState<string | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const [dirtySinceSync, setDirtySinceSync] = useState(false);
  const [rebuild, setRebuild] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [rebuildMsg, setRebuildMsg] = useState<string | null>(null);
  const [nameSort, setNameSort] = useState<{ column: string; direction: SortDirection }>({ column: 'seen_count', direction: 'desc' });

  useEffect(() => {
    if (!supabase || !orgId) return;
    let cancelled = false;
    supabase
      .from('gh_interview_names')
      .select('name, canonical_stage, seen_count, override_stage, override_set')
      .eq('organization_id', orgId)
      .order('seen_count', { ascending: false })
      .limit(INTERVIEW_NAMES_LIMIT)
      .then(({ data }) => { if (!cancelled) setRows((data ?? []) as InterviewNameRow[]); });
    return () => { cancelled = true; };
  }, [orgId]);

  if (!rows || rows.length === 0) return null;

  const resolvedOf = (r: InterviewNameRow) => (r.override_set ? (r.override_stage ?? 'skipped') : (r.canonical_stage ?? 'skipped'));
  const sortedRows = [...rows].sort((a, b) => {
    const av = nameSort.column === 'name' ? a.name : nameSort.column === 'resolved' ? resolvedOf(a) : a.seen_count;
    const bv = nameSort.column === 'name' ? b.name : nameSort.column === 'resolved' ? resolvedOf(b) : b.seen_count;
    if (av === bv) return 0;
    const cmp = av < bv ? -1 : 1;
    return nameSort.direction === 'asc' ? cmp : -cmp;
  });
  const nameColumns: DataTableColumn<InterviewNameRow>[] = [
    { key: 'name', header: 'Interview', sortable: true, render: (r) => <span className="text-foreground">{r.name}</span> },
    { key: 'seen_count', header: 'Seen', sortable: true, align: 'right', cellClass: 'tabular-nums text-xs text-muted-foreground', render: (r) => r.seen_count.toLocaleString() },
    { key: 'resolved', header: 'Resolved as', sortable: true, render: (r) => {
      const resolved = resolvedOf(r);
      return <span className={`text-xs ${resolved === 'skipped' ? 'text-warning' : 'text-muted-foreground'}`}>{RESOLVED_LABELS[resolved] ?? resolved}</span>;
    } },
    { key: 'pin', header: 'Pin', render: (r) => {
      const selectValue = !r.override_set ? '__auto__' : r.override_stage ?? '__skip__';
      return (
        <div className="relative">
          <select
            aria-label={`Stage for ${r.name}`}
            value={selectValue}
            disabled={!isOrgAdmin || savingName === r.name}
            onChange={(e) => setOverride(r.name, e.target.value)}
            className={SELECT}
          >
            <option value="__auto__">Auto</option>
            {INTERVIEW_STAGE_OPTIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            <option value="__skip__">Skip</option>
          </select>
          <ChevronDown
            className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
            aria-hidden="true"
          />
        </div>
      );
    } },
  ];

  const setOverride = async (name: string, value: string) => {
    if (!supabase || !orgId) return;
    setSavingName(name);
    const patch = value === '__auto__'
      ? { override_set: false, override_stage: null }
      : value === '__skip__'
        ? { override_set: true, override_stage: null }
        : { override_set: true, override_stage: value };
    // .select() so an RLS-rejected write (member, not admin) is visible: the
    // UPDATE policy is USING-only, so a non-admin matches zero rows and gets
    // no error back. Only override_stage / override_set are granted here, so
    // updated_at is deliberately not part of the patch.
    const { data, error } = await supabase
      .from('gh_interview_names')
      .update(patch)
      .eq('organization_id', orgId)
      .eq('name', name)
      .select('name');
    setSavingName(null);
    if (error || !data || data.length === 0) {
      setPinError(`Could not save the pin for "${name}". Only org admins can change interview mappings.`);
      return;
    }
    setPinError(null);
    setRows((prev) => (prev ?? []).map((r) => (r.name === name ? { ...r, ...patch } : r)));
    setDirtySinceSync(true);
  };

  const runRebuild = async () => {
    if (!supabase || !orgId) return;
    setRebuild('running');
    setRebuildMsg(null);
    const { data: { session } } = await supabase.auth.getSession();
    const jwt = session?.access_token;
    if (!jwt) { setRebuild('error'); setRebuildMsg('No active session.'); return; }
    try {
      for (let i = 0; i < MAX_INVOCATIONS; i++) {
        const res = await fetch(`${supabaseFunctionsBase()}/greenhouse-backfill`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${jwt}` },
          body: JSON.stringify({ organization_id: orgId, rebuild_interviews: i === 0 }),
        });
        const body = (await res.json().catch(() => ({}))) as { report?: BackfillReport; error?: string; skipped?: string };
        if (!res.ok) { setRebuild('error'); setRebuildMsg(body.error ?? `HTTP ${res.status}`); return; }
        if (body.skipped === 'in_progress') { setRebuildMsg('Waiting for the current sync to finish…'); await new Promise((r) => setTimeout(r, 15_000)); continue; }
        const report = body.report ?? {};
        const failure = firstFailure(report);
        if (failure) { setRebuild('error'); setRebuildMsg(`${failure.resource}: ${failure.error}`); return; }
        if (!isStillWorking(report)) break;
        setRebuildMsg(`Rebuilding… pass ${i + 1}`);
      }
      await invalidateCache(orgId).catch(() => {});
      setRebuild('done');
      setRebuildMsg('Interview events rebuilt. Reload the dashboard to see the new stage counts.');
      setDirtySinceSync(false);
    } catch (e: unknown) {
      setRebuild('error');
      setRebuildMsg((e as Error).message ?? 'unknown error');
    }
  };

  return (
    <SettingsSection
      title="Interview names"
      // What a pin sets, and where counts and hours are set instead. What
      // Auto does, and that an Interview steps answer wins over a pin, are
      // in the page's help.
      description={(
        <>
          A pin sets the funnel stage an interview enters candidates into. Counts and hours follow{' '}
          <SettingsLink to="/settings/interview-steps">Settings › Interview steps</SettingsLink>.
        </>
      )}
    >
      {rows.length >= INTERVIEW_NAMES_LIMIT && (
        <p className="text-xs text-muted-foreground mb-2">Showing the {INTERVIEW_NAMES_LIMIT} most-seen names</p>
      )}
      {!isOrgAdmin && <p className="text-xs text-muted-foreground mb-2">Only org admins can change interview mappings.</p>}
      {pinError && <p className="text-xs text-destructive mb-2" role="alert">{pinError}</p>}
      <DataTableV2
        columns={nameColumns}
        data={sortedRows}
        keyExtractor={(r) => r.name}
        noEvidence="Each row is an interview name and the stage it resolves to; the mapping is configuration, not a count of candidates."

        sortColumn={nameSort.column}
        sortDirection={nameSort.direction}
        onSort={(column, direction) => setNameSort({ column, direction })}
        minWidth="520px"
        mobileCards={{ titleKey: 'name', subtitleKey: 'resolved', badgeKey: 'seen_count', primaryKeys: ['pin'] }}
        fixedLayout={false}
        caption="Interview names and the stage each resolves to"
      />
      <div className="mt-3 flex flex-col md:flex-row md:items-center gap-2">
        <Button
          variant={dirtySinceSync ? 'primary' : 'secondary'}
          onClick={runRebuild}
          disabled={rebuild === 'running'}
          fullWidthOnMobile
        >
          {rebuild === 'running' ? 'Rebuilding…' : 'Rebuild interview events'}
        </Button>
        {dirtySinceSync && rebuild !== 'running' && <span className="text-xs text-warning">Pins changed. Rebuild to apply.</span>}
        {rebuildMsg && <span className={`text-xs ${rebuild === 'error' ? 'text-destructive' : 'text-muted-foreground'}`}>{rebuildMsg}</span>}
      </div>
    </SettingsSection>
  );
}

// ---- Candidate names: the ingest switch ---------------------------------------
//
// The scheduled sync has no user, so gh_integrations.names_ingest_enabled is
// the gate, and that column is writable only through the audited RPC
// set_candidate_names_ingest (org admin; migration 080, design D4). Turning it
// on forgets the candidates sync row so the next pass walks every person and
// stores each name as it goes.

function CandidateNamesIngestControl({ orgId, isOrgAdmin }: { orgId: string | null; isOrgAdmin: boolean }) {
  const [ingest, setIngest] = useState<CandidateNamesIngest | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [changedByEmail, setChangedByEmail] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!orgId) return;
    let cancelled = false;
    const load = async () => {
      let row: CandidateNamesIngest | null = null;
      try {
        row = await getCandidateNamesIngest(orgId);
      } catch (e: unknown) {
        // Could not read the switch; leave it disabled rather than paint a
        // state the server never confirmed.
        console.warn('[gh-settings] names ingest read failed:', (e as Error).message);
      }
      if (cancelled) return;
      setIngest(row);
      setLoaded(true);
      if (!row?.changedBy) return;
      const emails = await getOrgMemberEmails(orgId).catch(() => new Map<string, string>());
      if (!cancelled) setChangedByEmail(emails.get(row.changedBy) ?? null);
    };
    void load();
    return () => { cancelled = true; };
  }, [orgId, reloadKey]);

  const toggle = async (next: boolean) => {
    if (!orgId || !ingest || status === 'saving') return;
    const previous = ingest;
    setStatus('saving');
    setErrorMsg(null);
    setIngest({ ...previous, enabled: next });
    try {
      await setCandidateNamesIngest(orgId, next);
      setStatus('saved');
      // Re-read so "Changed by … on …" is the server's row, not a guess.
      setReloadKey((k) => k + 1);
    } catch (e: unknown) {
      setIngest(previous);
      setStatus('error');
      setErrorMsg((e as Error).message || 'Could not save.');
    }
  };

  // No integration row yet: there is nothing for the switch to gate.
  if (loaded && !ingest) return null;

  const changedAt = ingest?.changedAt ? formatDate(new Date(ingest.changedAt)) : null;
  const changedBy = ingest?.changedBy ? (changedByEmail ?? `${ingest.changedBy.slice(0, 8)}…`) : null;

  return (
    <SettingsSection title="Candidate names">
      <SettingsSwitchRow
        label="Ingest candidate names"
        hint="Store each candidate's name from Greenhouse in the protected name store, shown only to accounts an admin has granted."
        checked={ingest?.enabled ?? false}
        onChange={(next) => { void toggle(next); }}
        disabled={!isOrgAdmin || !loaded || !ingest || status === 'saving'}
      >
        {changedBy && changedAt && (
          <p className="text-xs text-muted-foreground mt-2">Changed by {changedBy} on {changedAt}</p>
        )}
        <p className="text-xs text-muted-foreground mt-2">
          {/* Why (a person Greenhouse forgets is forgotten here too) is in the page's help. */}
          Requires the Greenhouse webhook to send candidate_anonymized, delete_candidate and merge_candidates.
          {!isOrgAdmin && <span> · Only org admins can change integration settings.</span>}
          {status === 'saved' && (
            <span className="text-success">
              {ingest?.enabled
                ? ' · Saved. The next sync starts from the first candidate, within 10 minutes.'
                : ' · Saved. Applies on the next sync, within 10 minutes.'}
            </span>
          )}
          {status === 'error' && <span className="text-destructive" role="alert"> · {errorMsg ?? 'Could not save.'}</span>}
        </p>
      </SettingsSwitchRow>
    </SettingsSection>
  );
}
