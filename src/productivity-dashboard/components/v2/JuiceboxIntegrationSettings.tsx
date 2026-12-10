/**
 * Settings › Juicebox: connect the organization's Juicebox account with
 * Juicebox's own sign-in, see what PlatoVue reads from it, and the last four
 * complete weeks of outreach per person as a check that the sync works.
 *
 * PlatoVue reads analytics only (counts), never candidate names or
 * profiles, and cannot run or change sourcing agents. Admins connect and
 * disconnect; members see the status.
 *
 * The numbers come from the shared outreach layer (hooks/useOutreach.ts),
 * the same copy every page reads: UTC weeks, this week left out, a week not
 * synced said as such. After connect, Sync now and Disconnect, the layer is
 * refreshed so every page updates at once.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { format } from 'date-fns';
import { useAuth } from '../../../contexts/AuthContext';
import { useMask } from '../../contexts/DataMaskingContext';
import { Badge, Button, Notice } from '../common/controls';
import { ConfirmDialog } from '../common/overlay';
import { DataTableV2, type DataTableColumn, type SortDirection } from './table';
import { SettingsLink, SettingsRow, SettingsSection } from './SettingsSection';
import { EmptyStateV2 } from './EmptyStateV2';
import { personLineProps, useReportingLinesOn } from './common/personLine';
import { useEvidence } from './evidence';
import { useOutreach, useOutreachSource } from '../../hooks/useOutreach';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useFlashStatus } from './common/FlashStatus';
import { refreshOutreach } from '../../services/outreachStore';
import { OUTREACH_LABELS, outreachCopy } from '../../services/outreachService';
import { outreachEvidence } from '../../services/evidenceRows';
import type { OutreachEnrolledBy, OutreachMeasure, OutreachWindow } from '../../types/outreach';
import {
  JUICEBOX_RETURN_MESSAGE,
  disconnectJuicebox,
  finishJuiceboxConnect,
  startJuiceboxConnect,
  syncJuiceboxNow,
} from '../../services/juiceboxIntegrationService';

const WEEKS_SHOWN = 4;
/** A sync that finished with nothing to add. A phone flashes it; the notes with a caveat stay on the page. */
const SYNCED = 'Synced.';
/** The four complete UTC weeks before this one. */
const RECENT_WEEKS: OutreachWindow = { kind: 'recent', count: WEEKS_SHOWN };

interface PersonTotals {
  key: string;
  name: string;
  /** The person's PlatoVue accounts, for the reporting-line card. */
  userIds: string[];
  contacted: number;
  replied: number;
  positive: number;
  scheduling: number;
  agentAuto: number;
  searches: number;
  profilesViewed: number;
  exported: number;
}

const day = (iso: string | null | undefined) => (iso ? format(new Date(iso), 'MMM d, yyyy') : null);
const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 100)}%` : '–');

export function JuiceboxIntegrationSettings() {
  const { currentOrg, userRole, signOut } = useAuth();
  const { mask } = useMask();
  const phone = useIsMobile();
  const { openEvidence } = useEvidence();
  const linesOn = useReportingLinesOn();
  const orgId = currentOrg?.id ?? null;
  const isAdmin = userRole === 'admin' || userRole === 'super_admin';
  const [params, setParams] = useSearchParams();
  const [returned, setReturned] = useState(() => (params.get('juicebox') === 'finish' ? null : params.get('juicebox')));
  // Back from Juicebox's sign-in: the one-time secret rides in the fragment.
  const [finishSecret] = useState(() => (params.get('juicebox') === 'finish' ? new URLSearchParams(window.location.hash.slice(1)).get('jbf') : null));
  const [finishing, setFinishing] = useState(!!finishSecret);
  const finishStarted = useRef(false);
  const source = useOutreachSource();
  // Settings has no filter bar: the whole team, whatever the master filters say.
  const summary = useOutreach(RECENT_WEEKS, { followFilters: false });
  const conn = source.connection;
  const loadError = source.connectionError;
  const rowsError = source.rowsError;
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'connect' | 'sync' | 'disconnect' | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [syncNote, setSyncNote] = useState<string | null>(null);
  // A phone says a plain "Synced." in a moment's flash over the tab bar, not a
  // notice that pushes the Connection card down.
  const flash = useFlashStatus();
  const flashSynced = phone && syncNote === SYNCED;
  useEffect(() => { if (flashSynced) flash(SYNCED); }, [flashSynced, flash]);
  const [sort, setSort] = useState<{ column: string; direction: SortDirection }>({ column: 'contacted', direction: 'desc' });

  // The redirect back from Juicebox carries ?juicebox=<outcome> (and, to
  // finish, a secret in the fragment): say it once, then drop both.
  useEffect(() => {
    if (!params.has('juicebox')) return;
    const next = new URLSearchParams(params);
    next.delete('juicebox');
    setParams(next, { replace: true });
  }, [params, setParams]);
  useEffect(() => {
    if (window.location.hash.includes('jbf=')) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  }, []);

  // Finish the sign-in with this admin's session, once.
  useEffect(() => {
    if (!finishSecret || !orgId || finishStarted.current) return;
    finishStarted.current = true;
    finishJuiceboxConnect(orgId, finishSecret)
      .then(outcome => setReturned(JUICEBOX_RETURN_MESSAGE[outcome] ? outcome : 'failed'))
      .catch(() => setReturned('failed'))
      .finally(() => { setFinishing(false); void refreshOutreach(orgId, { force: true }); });
  }, [finishSecret, orgId]);

  // A sync holds the connection while it runs (the layer checks again every
  // 15 s meanwhile); one held past the lease stopped.
  const { syncing: running, stalled, reauthSoon } = summary.status;

  const connect = async () => {
    if (!orgId) return;
    setBusy('connect');
    setActionError(null);
    try {
      window.location.assign(await startJuiceboxConnect(orgId));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
      setBusy(null);
    }
  };

  const syncNow = async () => {
    if (!orgId) return;
    setBusy('sync');
    setActionError(null);
    setSyncNote(null);
    try {
      const result = await syncJuiceboxNow(orgId);
      if (result.skipped === 'in_progress') setSyncNote('A sync is already running. Check back in a minute.');
      else if (result.status === 'reauth_required') setSyncNote('Juicebox needs a fresh sign-in before it can sync.');
      else if (!result.ok) setActionError(result.error ?? 'The sync did not finish.');
      // A capped week may be missing outreach; a capped team list only names.
      else if (result.truncated_weeks) setSyncNote('Synced. Some weeks passed Juicebox\'s 100-row limit and may be incomplete.');
      else setSyncNote(result.partial ? 'Synced. Juicebox\'s team list passed its 100-row limit, so some names may be missing.' : SYNCED);
      await refreshOutreach(orgId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async () => {
    if (!orgId) return;
    setBusy('disconnect');
    setActionError(null);
    try {
      await disconnectJuicebox(orgId);
      setConfirmDisconnect(false);
      await refreshOutreach(orgId);
    } catch (err) {
      // Closed either way, so the error shows on the card, not behind the dialog.
      setConfirmDisconnect(false);
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  // Everyone with outreach in the four weeks, from the shared summary: it
  // adds up to the totals, and a person's rows open in the evidence drawer.
  const people = useMemo<PersonTotals[]>(() => summary.people.map(person => ({
    key: person.key,
    name: person.name ? mask(person.name, 'name') : person.fallbackLabel,
    userIds: person.userIds,
    contacted: person.totals.contacted,
    replied: person.totals.replied,
    positive: person.totals.interested,
    scheduling: person.totals.scheduling,
    agentAuto: person.totals.byEnrolledBy.agent_auto,
    searches: person.totals.searches,
    profilesViewed: person.totals.profilesViewed,
    exported: person.totals.exported,
  })), [summary.people, mask]);

  const sorted = useMemo(() => {
    const dir = sort.direction === 'asc' ? 1 : -1;
    return [...people].sort((a, b) => {
      const av = a[sort.column as keyof PersonTotals];
      const bv = b[sort.column as keyof PersonTotals];
      return (typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv))) * dir;
    });
  }, [people, sort]);

  const openPerson = (person: PersonTotals) => openEvidence(outreachEvidence(summary, {
    measure: 'contacted', personKey: person.key, title: `${person.name} · ${OUTREACH_LABELS.contacted.toLowerCase()}`,
  }));
  // Each total in the sentence opens the same weeks' rows it adds up, as the
  // Command Center's top-of-funnel line does.
  const openTotal = (measure: OutreachMeasure, title: string, enrolledBy?: OutreachEnrolledBy) => () =>
    openEvidence(outreachEvidence(summary, { measure, enrolledBy, title }));
  // On a phone each total is a 44px-tall box in the line, so no two totals share a tap.
  const totalClass = `rounded-sm text-left underline decoration-border decoration-dotted underline-offset-4 outline-none transition-colors hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring/50${phone ? ' inline-flex min-h-[44px] items-center' : ''}`;

  const columns: DataTableColumn<PersonTotals>[] = [
    { key: 'name', header: 'Recruiter', sortable: true, render: t => <span {...personLineProps(t.userIds, linesOn)}>{t.name}</span> },
    { key: 'contacted', header: OUTREACH_LABELS.contacted, sortable: true, align: 'right', cellClass: ' tabular-nums', render: t => t.contacted.toLocaleString() },
    { key: 'replied', header: OUTREACH_LABELS.replied, sortable: true, align: 'right', cellClass: ' tabular-nums', render: t => <span>{t.replied.toLocaleString()} <span className="text-muted-foreground"><span className="sr-only">, reply rate </span>{pct(t.replied, t.contacted)}</span></span> },
    { key: 'positive', header: OUTREACH_LABELS.interested, sortable: true, align: 'right', cellClass: ' tabular-nums', render: t => t.positive.toLocaleString() },
    { key: 'scheduling', header: OUTREACH_LABELS.scheduling, sortable: true, align: 'right', cellClass: ' tabular-nums', render: t => t.scheduling.toLocaleString() },
    { key: 'agentAuto', header: OUTREACH_LABELS.agentAuto, sortable: true, align: 'right', cellClass: ' tabular-nums', render: t => t.agentAuto.toLocaleString() },
    { key: 'searches', header: 'Searches', sortable: true, align: 'right', cellClass: ' tabular-nums', render: t => t.searches.toLocaleString() },
    { key: 'profilesViewed', header: 'Profiles viewed', sortable: true, align: 'right', cellClass: ' tabular-nums', render: t => t.profilesViewed.toLocaleString() },
    { key: 'exported', header: 'Exported', sortable: true, align: 'right', cellClass: ' tabular-nums', render: t => t.exported.toLocaleString() },
  ];

  const returnMessage = returned ? JUICEBOX_RETURN_MESSAGE[returned] : null;
  const totals = summary.totals;
  const period = outreachCopy.period(summary);
  const hasRows = (source.rows?.length ?? 0) > 0;
  const reauthLine = summary.status.kind === 'reauth_required' ? outreachCopy.status(summary, { isAdmin }) : null;

  const statusBadge = conn?.connected ? (
    <Badge tone={conn.status === 'connected' ? 'success' : 'warning'} className="self-start whitespace-nowrap">
      {conn.status === 'connected' ? 'Connected' : conn.status === 'reauth_required' ? 'Sign-in needed' : conn.status === 'no_analytics' ? 'No analytics access' : 'Needs attention'}
    </Badge>
  ) : null;
  const syncNowButton = conn?.connected && isAdmin
    ? <Button variant="secondary" onClick={syncNow} disabled={busy !== null || conn.status !== 'connected'}>{busy === 'sync' ? 'Syncing…' : 'Sync now'}</Button>
    : null;
  const connectionActions = conn?.connected ? (
    <>
      {statusBadge}
      {isAdmin && (
        <>
          {syncNowButton}
          <Button variant="ghost" onClick={connect} disabled={busy !== null}>Reconnect</Button>
          <Button variant="ghost" onClick={() => setConfirmDisconnect(true)} disabled={busy !== null}>Disconnect</Button>
        </>
      )}
    </>
  ) : undefined;
  // A phone keeps the status and Sync now on one line; Reconnect and
  // Disconnect (which still asks first) wait in the card's ⋯.
  const phoneConnectionActions = conn?.connected ? <>{statusBadge}{syncNowButton}</> : undefined;
  const connectionMore = conn?.connected && isAdmin ? [
    { label: 'Reconnect…', onSelect: () => { void connect(); }, disabled: busy !== null },
    { label: 'Disconnect…', onSelect: () => setConfirmDisconnect(true), disabled: busy !== null },
  ] : undefined;

  return (
    <div className="space-y-6">
      {finishing && <p className="text-sm text-muted-foreground" role="status">Finishing the Juicebox sign-in…</p>}
      {returnMessage && <Notice tone={returnMessage.tone}>{returnMessage.text}</Notice>}
      {loadError && (
        <Notice
          tone="danger"
          // The failure as the title, the reason as its own sentence under it.
          title="Could not read the Juicebox connection"
          action={/sign in again/i.test(loadError)
            // The PlatoVue session lapsed: signing out and back in is the way back.
            ? <Button size="sm" variant="secondary" onClick={() => { void signOut(); }}>Sign out and sign in again</Button>
            : <Button size="sm" variant="secondary" onClick={() => { void refreshOutreach(orgId, { force: true }); }}>Try again</Button>}
        >
          {loadError}
        </Notice>
      )}
      {actionError && <Notice tone="danger">{actionError}</Notice>}
      {syncNote && !flashSynced && <Notice tone="neutral">{syncNote}</Notice>}

      {/* The card is the connection's state. Who must sign in and how often
          it syncs are in the page's help; before connecting, one line says
          what connecting shares, a scope, at the moment it is granted. */}
      <SettingsSection
        title="Connection"
        actions={connectionActions}
        phoneActions={phoneConnectionActions}
        moreItems={connectionMore}
      >
        {!conn ? (
          !loadError && <p className="text-sm text-muted-foreground" role="status">Checking the Juicebox connection…</p>
        ) : !conn.connected ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">PlatoVue reads outreach analytics only and never sees candidate names or profiles.</p>
            {isAdmin ? (
              <Button onClick={connect} disabled={busy !== null} fullWidthOnMobile>{busy === 'connect' ? 'Opening Juicebox…' : 'Connect Juicebox'}</Button>
            ) : (
              <p className="text-sm text-muted-foreground">An organization admin can connect Juicebox.</p>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {reauthLine && (
              <Notice tone="warning" action={isAdmin ? <Button size="sm" variant="secondary" onClick={connect} disabled={busy !== null}>Sign in again</Button> : undefined}>
                {reauthLine.text}
              </Notice>
            )}
            {conn.status === 'no_analytics' && (
              <Notice tone="warning" action={isAdmin ? <Button size="sm" variant="secondary" onClick={connect} disabled={busy !== null}>Use another account</Button> : undefined}>
                {conn.juicebox_email ?? 'This account'} cannot read Juicebox analytics. Sign in with a Juicebox admin, or a teammate with Analytics access.
              </Notice>
            )}
            <div className="divide-y divide-border/60">
              <SettingsRow label="Account">
                <p className="text-sm text-foreground">{conn.juicebox_email ?? '–'}{conn.juicebox_plan ? <span className="text-muted-foreground"> · {conn.juicebox_plan.replace(/_plan$/, '').replace(/_/g, ' ')} plan</span> : null}</p>
              </SettingsRow>
              <SettingsRow label="Connected">
                <p className="text-sm text-foreground">{day(conn.connected_at) ?? '–'}{conn.connected_by_email ? <span className="text-muted-foreground"> by {conn.connected_by_email}</span> : null}</p>
              </SettingsRow>
              <SettingsRow label="Next sign-in due">
                <p className={`text-sm ${reauthSoon ? 'text-warning' : 'text-foreground'}`}>{day(conn.reauth_due_at) ?? '–'}</p>
              </SettingsRow>
              <SettingsRow label="Last synced">
                <p className="text-sm text-foreground">
                  {conn.last_synced_at ? format(new Date(conn.last_synced_at), 'MMM d, h:mm a') : running ? 'First sync running…' : 'Not yet'}
                  {running && conn.last_synced_at ? <span className="text-muted-foreground"> · syncing now</span> : null}
                  {stalled ? <span className="block text-xs text-warning">The last sync stopped before it finished. Sync now to try again.</span> : null}
                  {!running && conn.last_sync_error ? <span className="block text-xs text-warning">{conn.last_synced_at ? '' : 'The first sync did not finish: '}{conn.last_sync_error}</span> : null}
                </p>
              </SettingsRow>
            </div>
          </div>
        )}
      </SettingsSection>

      {conn?.connected && (rowsError || source.rows) && (conn.last_synced_at || hasRows) && (
        <SettingsSection
          title={`Last ${WEEKS_SHOWN} weeks`}
          description={(
            <>
              The full outreach views are in{' '}
              {/* A phone's link is 44px tall: it ends the sentence on a line of its own. */}
              {phone
                ? <span className="block"><SettingsLink to="/diagnose/sourcers">Sourcers › Outreach</SettingsLink></span>
                : <><SettingsLink to="/diagnose/sourcers">Sourcers › Outreach</SettingsLink>.</>}
            </>
          )}
        >
          {rowsError && !source.rows && <Notice tone="danger" action={<Button size="sm" variant="secondary" onClick={() => { void refreshOutreach(orgId, { force: true }); }}>Try again</Button>}>Could not read the weekly numbers: {rowsError}</Notice>}
          {source.rows && (
            <div className="space-y-2">
              {rowsError && <Notice tone="warning">Could not refresh the weekly numbers: {rowsError}. These are from the last read.</Notice>}
              <p className="text-sm">
                {period && <span className="text-muted-foreground">{period}: </span>}
                {totals ? (
                  <>
                    <button type="button" className={totalClass} onClick={openTotal('contacted', OUTREACH_LABELS.contacted)}>{totals.contacted.toLocaleString()} put into outreach</button>
                    {', '}
                    <button type="button" className={totalClass} onClick={openTotal('replied', OUTREACH_LABELS.replied)}>{totals.replied.toLocaleString()} replied so far ({pct(totals.replied, totals.contacted)})</button>
                    {', '}
                    <button type="button" className={totalClass} onClick={openTotal('interested', OUTREACH_LABELS.interested)}>{totals.interested.toLocaleString()} positive</button>
                    {', '}
                    <button type="button" className={totalClass} onClick={openTotal('scheduling', OUTREACH_LABELS.scheduling)}>{totals.scheduling.toLocaleString()} scheduling</button>
                    {'. '}
                    <button type="button" className={totalClass} onClick={openTotal('contacted', OUTREACH_LABELS.agentAuto, 'agent_auto')}>{totals.byEnrolledBy.agent_auto.toLocaleString()} were put into outreach by agents with no one approving</button>
                    .
                  </>
                ) : 'none of these weeks is synced from Juicebox, so their counts are unknown.'}
              </p>
              {outreachCopy.coverage(summary).map(line => <p key={line} className="text-xs text-muted-foreground">{line}</p>)}
              {totals && (
                <div className="overflow-x-auto">
                  <DataTableV2<PersonTotals>
                    columns={columns}
                    data={sorted}
                    keyExtractor={t => t.key}
                    sortColumn={sort.column}
                    sortDirection={sort.direction}
                    onSort={(column, direction) => setSort({ column, direction })}
                    onRowClick={openPerson}
                    rowLabel={t => `${t.name}: ${t.contacted.toLocaleString()} put into outreach`}
                    density="compact"
                    minWidth="860px"
                    // A phone: one card per person instead of a sideways scroll; each still opens that person's weeks.
                    mobileCards={{ titleKey: 'name', primaryKeys: ['contacted', 'replied', 'positive'] }}
                    emptyState={<EmptyStateV2 size="sm" title="No Juicebox activity" description="Nobody was put into outreach in these weeks." />}
                    caption="Juicebox outreach per recruiter over the last four weeks; select a row to see that person's weekly rows"
                  />
                </div>
              )}
              {/* The scope of these numbers. What positive and scheduling mean,
                  and whom an agent's lead counts for, are in the page's help. */}
              <p className="text-xs text-muted-foreground">
                Weeks run Monday to Sunday in UTC; this week is left out until it ends.
                Replies are as of the last sync; recent weeks keep settling while sequences run.
              </p>
            </div>
          )}
        </SettingsSection>
      )}

      <ConfirmDialog
        open={confirmDisconnect}
        title="Disconnect Juicebox?"
        confirmLabel="Disconnect"
        tone="danger"
        busy={busy === 'disconnect'}
        onConfirm={disconnect}
        onCancel={() => setConfirmDisconnect(false)}
      >
        PlatoVue stops syncing and asks Juicebox to revoke its access. The weekly numbers already synced stay; connect again any time.
      </ConfirmDialog>
      {/* Out of the flow, last, so it never moves the page. */}
      {phone && flash.node}
    </div>
  );
}

export default JuiceboxIntegrationSettings;
