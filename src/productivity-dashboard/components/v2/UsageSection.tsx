/**
 * UsageSection — who signs in and what they use, for org admins.
 *
 * Reads the three usage functions from migration 055 (per person, per day,
 * recent events). Every number here is a count of recorded events; there is
 * no sampling and nothing is inferred.
 */

import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import {
  fetchRecentActivity,
  fetchUsageByDay,
  fetchUsageByUser,
  type RecentActivity,
  type RecentActivityFilter,
  type UsageByDay,
  type UsageByUser,
} from '../../services/pilotMetricsService';
import { DataTableV2, type DataTableColumn } from './table/DataTableV2';
import { EmptyStateV2 } from './EmptyStateV2';
import { SettingsSection } from './SettingsSection';
import { Button, Notice, Select } from '../common/controls';
import { ViewButton, ViewSheet, ViewSheetSection, ViewStateLine } from './common/ViewSheet';
import { useIsMobile } from '../../hooks/useIsMobile';
import { NA, formatDate } from './format';
import { calendarDays } from '../../../shared/calendarDays';

const WINDOW_DAYS = 30;
const LOG_PAGE = 50;

/**
 * The activity kinds the log filters by. Each is a set of recorded event
 * types; "Everything else" is every type not named here, so the kinds cover
 * the log without overlap.
 */
const ACTIVITY_KINDS: { value: string; label: string; types: string[] }[] = [
  { value: 'signins', label: 'Sign-ins', types: ['session_started'] },
  { value: 'screens', label: 'Screens viewed', types: ['tab_view'] },
  { value: 'ask', label: 'Asked PlatoVue', types: ['ai_query'] },
  { value: 'drilldowns', label: 'Drill-downs', types: ['drill_down'] },
  { value: 'errors', label: 'Errors', types: ['tab_error'] },
];
const OTHER_KIND = 'other';

export function activityFilter(kind: string, userId: string): RecentActivityFilter {
  const filter: RecentActivityFilter = { userId: userId || null };
  if (kind === OTHER_KIND) filter.excludeTypes = ACTIVITY_KINDS.flatMap(k => k.types);
  else {
    const match = ACTIVITY_KINDS.find(k => k.value === kind);
    if (match) filter.eventTypes = match.types;
  }
  return filter;
}

interface LogRow {
  key: string;
  at: string;
  atMs: number;
  person: string;
  activity: string;
}

/** Screen ids as the sidebar names them. Unknown ids show as they are. */
const SCREEN_LABELS: Record<string, string> = {
  'command-center': 'Command Center',
  'ask-platovue': 'Ask PlatoVue',
  diagnose: 'Diagnose',
  plan: 'Plan',
  settings: 'Settings',
  overview: 'Overview',
  recruiter: 'Recruiter',
  activity: 'Activity',
  'hm-friction': 'HM friction',
  'hiring-managers': 'Hiring managers',
  bottlenecks: 'Bottlenecks',
  quality: 'Quality',
  offers: 'Offers',
  'source-mix': 'Source mix',
  velocity: 'Velocity',
  'data-health': 'Data health',
  capacity: 'Capacity',
  'capacity-rebalancer': 'Capacity', // the retired Rebalancer tab, as past usage events name it
  forecasting: 'Forecasting',
  scenarios: 'Scenarios',
  'on-track': 'On-track plan',
  'data-import': 'Import',
  'greenhouse-integration': 'Greenhouse',
  'juicebox-integration': 'Juicebox',
  'interview-recordings-integration': 'Interview recordings',
  'column-mapping': 'Column Mapping',
  'stage-mapping': 'Stage Mapping',
  'status-mapping': 'Status Mapping',
  'sla-settings': 'Response targets',
  'counting-rules': 'Counting rules',
  'interview-steps': 'Interview steps',
  'pipeline-benchmarks': 'Benchmarks',
  'data-masking': 'Data Masking',
  privacy: 'Privacy',
  'org-settings': 'Organization and access',
  'ai-settings': 'AI assistance',
  'pilot-analytics': 'Analytics',
  'open-req-status': 'Open req status',
  'leader-view': 'Leader View',
  benchmarks: 'Benchmarks',
  help: 'Help',
  interviewers: 'Interviewers',
  'interview-calendar': 'Interview calendar',
  sourcers: 'Sourcers',
  'hiring-blueprint': 'Hiring blueprint',
  'org-structure': 'Org Structure',
};

export function screenLabel(id: string | null | undefined): string {
  if (!id) return NA;
  return SCREEN_LABELS[id] ?? id;
}

/** "just now", "12 min ago", "3 h ago", "2 d ago", else a date. */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return NA;
  const diffMin = Math.round((now.getTime() - then) / 60_000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `${diffH} h ago`;
  const diffD = calendarDays(now, new Date(iso));
  if (diffD === 0) return `${diffH} h ago`;
  if (diffD < 14) return `${diffD} d ago`;
  return formatDate(new Date(iso));
}

/** One plain sentence per event type. */
export function describeActivity(a: RecentActivity): string {
  const d = a.detail ?? {};
  switch (a.eventType) {
    case 'session_started':
      return `Signed in${d.viewport === 'mobile' ? ' on a phone' : ''}`;
    case 'tab_view':
      return `Viewed ${screenLabel((d.subTab as string) ?? (d.tab as string))}`;
    case 'brief_opened':
      return 'Opened the executive brief';
    case 'ai_query':
      return d.mode === 'ai' ? 'Asked PlatoVue (AI)' : 'Asked PlatoVue';
    case 'csv_upload':
      return 'Imported a CSV';
    case 'drill_down':
      return `Drilled into ${String(d.type ?? 'a metric').replace(/_/g, ' ')}`;
    case 'tab_error':
      return `Hit an error on ${screenLabel(d.tab as string)}`;
    case 'capacity_planning_started':
      return 'Started capacity planning';
    case 'planning_session_completed':
      return 'Finished a planning session';
    case 'rebalance_decision':
      return 'Made a rebalance decision';
    case 'rebalance_export':
      return 'Exported a rebalance plan';
    case 'follow_through_updated':
      return 'Updated follow-through';
    case 'weekly_planning_session':
      return 'Weekly planning session';
    case 'import_guide':
      return 'Opened the import guide';
    case 'email_link_opened':
      return d.path_kind === 'role' ? 'Opened a role from the weekly email'
        : d.path_kind === 'command_center' ? 'Opened Command Center from the weekly email'
        : 'Opened a link in the weekly email';
    default:
      return a.eventType.replace(/_/g, ' ');
  }
}

type SortKey = 'email' | 'lastSeen' | 'sessions' | 'screenViews' | 'topScreen';

/** Member activity's orders, in words, for a phone's View sheet and the line that says how the list is set. */
const LOG_SORTS: Array<{ value: string; label: string }> = [
  { value: 'when:desc', label: 'Newest first' },
  { value: 'when:asc', label: 'Oldest first' },
  { value: 'person:asc', label: 'Person, A to Z' },
  { value: 'person:desc', label: 'Person, Z to A' },
  { value: 'activity:asc', label: 'Activity, A to Z' },
  { value: 'activity:desc', label: 'Activity, Z to A' },
];

/** A label joined into the state line: only its first word lowercased ("Asked PlatoVue" → "asked PlatoVue", "Person, A to Z" → "person, A to Z"). */
const lowerFirst = (text: string) => (/^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text);

function dayKey(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export interface UsageSectionProps {
  /** Bump to load everything again (the parent's Retry). */
  reloadToken?: number;
  /**
   * Hand the failure up instead of saying it here: the parent shows one
   * message for the whole page, and these cards stay quiet.
   */
  onFailureChange?: (failed: boolean) => void;
}

export function UsageSection({ reloadToken = 0, onFailureChange }: UsageSectionProps = {}) {
  const { currentOrg } = useAuth();
  const orgId = currentOrg?.id ?? null;
  const [localReload, setLocalReload] = useState(0);

  const [users, setUsers] = useState<UsageByUser[] | null>(null);
  const [days, setDays] = useState<UsageByDay[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [sortColumn, setSortColumn] = useState<string>('lastSeen');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  // Member activity log: filtered and paged in the database, so a filter
  // searches the whole history, not just the rows already on screen.
  const [personFilter, setPersonFilter] = useState('');
  const [kindFilter, setKindFilter] = useState('');
  const [recent, setRecent] = useState<RecentActivity[] | null>(null);
  const [logLoading, setLogLoading] = useState(true);
  const [logFailed, setLogFailed] = useState(false);
  const [olderLoading, setOlderLoading] = useState(false);
  const [olderFailed, setOlderFailed] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [logSort, setLogSort] = useState<{ column: string; direction: 'asc' | 'desc' }>({ column: 'when', direction: 'desc' });
  const personLabelId = useId();
  const kindLabelId = useId();
  // A phone: Member activity's Person, Activity and sort (and Clear, when
  // narrowed) live in one View sheet opened from the card's title row, and
  // one line says how the list is set.
  const phone = useIsMobile();
  const [activitySheetOpen, setActivitySheetOpen] = useState(false);
  const sheetId = useId();
  useEffect(() => { if (!phone) setActivitySheetOpen(false); }, [phone]);

  useEffect(() => {
    setUsers(null); setDays(null); setFailed(false);
    if (!orgId) { setLoading(false); return; }
    setLoading(true);
    let cancelled = false;
    (async () => {
      const [u, d] = await Promise.all([
        fetchUsageByUser(orgId, WINDOW_DAYS),
        fetchUsageByDay(orgId, 14),
      ]);
      if (cancelled) return;
      if (!u || !d) setFailed(true);
      setUsers(u ?? []); setDays(d ?? []);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [orgId, reloadToken, localReload]);

  useEffect(() => {
    setRecent(null); setLogFailed(false); setHasOlder(false);
    if (!orgId) { setLogLoading(false); return; }
    setLogLoading(true);
    let cancelled = false;
    (async () => {
      const r = await fetchRecentActivity(orgId, LOG_PAGE, activityFilter(kindFilter, personFilter));
      if (cancelled) return;
      setLogFailed(!r);
      setRecent(r ?? []);
      setHasOlder((r?.length ?? 0) === LOG_PAGE);
      setLogLoading(false);
    })();
    return () => { cancelled = true; };
  }, [orgId, personFilter, kindFilter, reloadToken, localReload]);

  const loadOlder = useCallback(async () => {
    if (!orgId || !recent?.length) return;
    setOlderLoading(true);
    setOlderFailed(false);
    const before = recent[recent.length - 1].at;
    const r = await fetchRecentActivity(orgId, LOG_PAGE, { ...activityFilter(kindFilter, personFilter), before });
    setOlderLoading(false);
    // The rows on screen are still good; only the next page is missing.
    if (!r) { setOlderFailed(true); return; }
    setRecent(prev => [...(prev ?? []), ...r]);
    setHasOlder(r.length === LOG_PAGE);
  }, [orgId, recent, kindFilter, personFilter]);

  // People to filter by: everyone active in the usage window, by email.
  const personOptions = useMemo(() => [
    { value: '', label: 'Anyone' },
    ...[...(users ?? [])]
      .sort((a, b) => (a.email ?? a.userId).localeCompare(b.email ?? b.userId))
      .map(u => ({ value: u.userId, label: u.email ?? u.userId.slice(0, 8) })),
  ], [users]);
  const kindOptions = useMemo(() => [
    { value: '', label: 'All activity' },
    ...ACTIVITY_KINDS.map(k => ({ value: k.value, label: k.label })),
    { value: OTHER_KIND, label: 'Everything else' },
  ], []);
  const filtered = personFilter !== '' || kindFilter !== '';
  const logSortValue = `${logSort.column}:${logSort.direction}`;
  const activityState = [
    personOptions.find(o => o.value === personFilter)?.label ?? 'Anyone',
    lowerFirst(kindOptions.find(o => o.value === kindFilter)?.label ?? 'All activity'),
    lowerFirst(LOG_SORTS.find(o => o.value === logSortValue)?.label ?? 'Newest first'),
  ].join(' · ');

  const logRows = useMemo<LogRow[]>(() => {
    const rows = (recent ?? []).map((a, i): LogRow => ({
      key: `${a.at}-${i}`,
      at: a.at,
      atMs: new Date(a.at).getTime(),
      person: a.email ?? 'Unknown user',
      activity: describeActivity(a),
    }));
    const dir = logSort.direction === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      if (logSort.column === 'when') return (a.atMs - b.atMs) * dir;
      const key = logSort.column as 'person' | 'activity';
      return a[key].localeCompare(b[key]) * dir;
    });
    return rows;
  }, [recent, logSort]);

  const logColumns = useMemo<DataTableColumn<LogRow>[]>(() => [
    {
      key: 'when',
      header: 'When',
      sortable: true,
      render: (r) => <span className="text-sm text-muted-foreground tabular-nums" title={new Date(r.at).toLocaleString()}>{relativeTime(r.at)}</span>,
    },
    { key: 'person', header: 'Person', sortable: true, render: (r) => <span className="block truncate text-sm text-foreground" title={r.person}>{r.person}</span> },
    { key: 'activity', header: 'Activity', sortable: true, render: (r) => <span className="text-sm text-muted-foreground">{r.activity}</span> },
  ], []);

  const summary = useMemo(() => {
    if (!days) return null;
    const today = dayKey(new Date());
    const weekAgo = new Date(); weekAgo.setUTCDate(weekAgo.getUTCDate() - 6);
    const weekKey = dayKey(weekAgo);
    const todayRow = days.find((d) => d.day === today);
    const week = days.filter((d) => d.day >= weekKey);
    return {
      activeToday: todayRow?.activeUsers ?? 0,
      sessionsWeek: week.reduce((n, d) => n + d.sessions, 0),
      // Distinct people across the week are not derivable from per-day rows;
      // the per-person table below carries that. Show the busiest day instead.
      peakDay: week.reduce((best, d) => (d.activeUsers > (best?.activeUsers ?? -1) ? d : best), null as UsageByDay | null),
    };
  }, [days]);

  const sorted = useMemo(() => {
    const rows = [...(users ?? [])];
    const dir = sortDirection === 'asc' ? 1 : -1;
    const key = sortColumn as SortKey;
    rows.sort((a, b) => {
      const av = a[key] ?? '';
      const bv = b[key] ?? '';
      if (typeof av === 'number' && typeof bv === 'number') return (av - bv) * dir;
      return String(av).localeCompare(String(bv)) * dir;
    });
    return rows;
  }, [users, sortColumn, sortDirection]);

  const columns = useMemo<DataTableColumn<UsageByUser>[]>(() => [
    {
      key: 'email',
      header: 'Person',
      sortable: true,
      width: '36%',
      render: (r) => (
        <span className="block truncate text-sm text-foreground" title={r.email ?? r.userId}>
          {r.email ?? r.userId.slice(0, 8)}
        </span>
      ),
    },
    {
      key: 'lastSeen',
      header: 'Last active',
      sortable: true,
      render: (r) => <span className="text-sm text-muted-foreground" title={new Date(r.lastSeen).toLocaleString()}>{relativeTime(r.lastSeen)}</span>,
    },
    { key: 'sessions', header: 'Sign-ins', align: 'right', sortable: true, render: (r) => <span className="tabular-nums text-sm">{r.sessions.toLocaleString()}</span> },
    { key: 'screenViews', header: 'Screens viewed', align: 'right', sortable: true, render: (r) => <span className="tabular-nums text-sm">{r.screenViews.toLocaleString()}</span> },
    { key: 'topScreen', header: 'Most used', sortable: true, render: (r) => <span className="text-sm text-muted-foreground">{screenLabel(r.topScreen)}</span> },
  ], []);

  const usageFailed = failed && (users?.length ?? 0) === 0;
  const anyFailed = usageFailed || logFailed;
  useEffect(() => { onFailureChange?.(anyFailed); }, [anyFailed, onFailureChange]);
  // Nothing to filter by: no people to pick, or no log to search.
  const personFilterIdle = loading || (users?.length ?? 0) === 0;
  const kindFilterIdle = logFailed || (!filtered && !logLoading && (recent?.length ?? 0) === 0);
  const notLoaded = <p className="text-sm text-muted-foreground">Not loaded.</p>;

  return (
    <div className="space-y-6" data-testid="usage-section">
      {anyFailed && !onFailureChange && (
        <Notice tone="danger" action={<Button onClick={() => setLocalReload(n => n + 1)}>Retry</Button>}>
          {usageFailed && logFailed ? 'Usage and member activity could not be loaded.' : usageFailed ? 'Usage could not be loaded.' : 'Member activity could not be loaded.'}
          {' '}Check your connection and try again.
        </Notice>
      )}

      {/* The window is the scope the counts read in; the columns say what they count. */}
      <SettingsSection
        title="Who is using PlatoVue"
        description={`Last ${WINDOW_DAYS} days.`}
      >
        {loading ? (
          <div className="h-24 rounded-lg bg-muted/30 animate-pulse" aria-hidden="true" />
        ) : usageFailed ? notLoaded : (users?.length ?? 0) === 0 ? (
          <EmptyStateV2
            size="sm"
            className="py-4"
            title="No usage recorded yet"
            description="Sign-ins and screen views are recorded from the next visit onwards."
          />
        ) : (
          <>
            {summary && (
              <p className="text-sm text-foreground mb-3">
                Active today: <span className="tabular-nums">{summary.activeToday}</span>
                <span className="text-muted-foreground"> · Sign-ins this week: </span><span className="tabular-nums">{summary.sessionsWeek}</span>
                {summary.peakDay && summary.peakDay.activeUsers > 0 && (
                  <span className="text-muted-foreground"> · Busiest day: {new Date(`${summary.peakDay.day}T00:00:00Z`).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })} ({summary.peakDay.activeUsers} people)</span>
                )}
              </p>
            )}
            <DataTableV2
              columns={columns}
              data={sorted}
              keyExtractor={(r) => r.userId}
              sortColumn={sortColumn}
              sortDirection={sortDirection}
              onSort={(col, dir) => { setSortColumn(col); setSortDirection(dir); }}
              minWidth="760px"
              mobileCards={{ titleKey: 'email', primaryKeys: ['lastSeen', 'sessions', 'topScreen'] }}
              noEvidence="Rows count sign-ins and screen views recorded per person using PlatoVue. They are product usage, not recruiting data: there are no candidates behind them."
            />
          </>
        )}
      </SettingsSection>

      <SettingsSection
        title="Member activity"
        // A scope: the list shows the latest, the filters reach further back.
        description="The filters search the whole history."
        // A phone: the card's title row is the list's control row, View at its right end.
        phoneTitleAction={<ViewButton state={activityState} onClick={() => setActivitySheetOpen(true)} />}
      >
        {phone ? (
          // The line saying what is shown, full width, first in the card. It
          // keeps two lines' room, so a choice never moves the list.
          <ViewStateLine className="mb-4">{activityState}</ViewStateLine>
        ) : (
        <div className="flex flex-col md:flex-row md:items-end gap-3 mb-4">
          <div className="w-full md:w-72">
            <span id={personLabelId} className="block text-xs text-muted-foreground mb-1">Person</span>
            <Select id={`${personLabelId}-select`} labelledBy={personLabelId} value={personFilter} onChange={setPersonFilter} options={personOptions} searchable disabled={personFilterIdle && personFilter === ''} />
          </div>
          <div className="w-full md:w-56">
            <span id={kindLabelId} className="block text-xs text-muted-foreground mb-1">Activity</span>
            <Select id={`${kindLabelId}-select`} labelledBy={kindLabelId} value={kindFilter} onChange={setKindFilter} options={kindOptions} disabled={kindFilterIdle && kindFilter === ''} />
          </div>
          {filtered && (
            <Button variant="ghost" className="w-full md:w-auto" onClick={() => { setPersonFilter(''); setKindFilter(''); }}>
              Clear filters
            </Button>
          )}
        </div>
        )}
        {logLoading ? (
          <div className="h-32 rounded-lg bg-muted/30 animate-pulse" aria-hidden="true" />
        ) : logFailed ? notLoaded : logRows.length === 0 ? (
          <EmptyStateV2
            size="sm"
            className="py-4"
            title={filtered ? 'Nothing matches these filters' : 'Nothing recorded yet'}
            description={filtered ? (phone ? 'Clear the filters under View to see all activity.' : 'Clear the filters to see all activity.') : 'Member activity shows up here as people use PlatoVue.'}
          />
        ) : (
          <>
            <DataTableV2
              columns={logColumns}
              data={logRows}
              keyExtractor={(r) => r.key}
              sortColumn={logSort.column}
              sortDirection={logSort.direction}
              onSort={(column, direction) => setLogSort({ column, direction })}
              minWidth="560px"
              fixedLayout={false}
              mobileCards={{ titleKey: 'activity', subtitleKey: 'person', primaryKeys: ['when'], sortControl: phone ? 'none' : 'inline' }}
              caption="What each member did in PlatoVue, newest first"
              rowLabel={(r) => `${r.person}: ${r.activity}`}
              noEvidence="Each row is one recorded action by a member in PlatoVue. It is product usage, not recruiting data: there are no candidates behind it."
            />
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 mt-3">
              <p className="text-xs text-muted-foreground">
                {logRows.length.toLocaleString()} most recent {logRows.length === 1 ? 'event' : 'events'}{filtered ? ' matching the filters' : ''}
                {olderFailed && <span className="text-destructive"> · Older activity could not be loaded.</span>}
              </p>
              {hasOlder && (
                <Button variant="secondary" className="w-full md:w-auto" onClick={() => void loadOlder()} disabled={olderLoading}>
                  {olderLoading ? 'Loading…' : olderFailed ? 'Try again' : 'Show older'}
                </Button>
              )}
            </div>
          </>
        )}
      </SettingsSection>
      {phone && (
        <ViewSheet open={activitySheetOpen} onClose={() => setActivitySheetOpen(false)} subtitle="Member activity">
          <ViewSheetSection label="Person" labelId={`${sheetId}-person`}>
            <Select id={`${sheetId}-person-select`} labelledBy={`${sheetId}-person`} value={personFilter} onChange={setPersonFilter} options={personOptions} searchable disabled={personFilterIdle && personFilter === ''} />
          </ViewSheetSection>
          <ViewSheetSection label="Activity" labelId={`${sheetId}-kind`}>
            <Select id={`${sheetId}-kind-select`} labelledBy={`${sheetId}-kind`} value={kindFilter} onChange={setKindFilter} options={kindOptions} disabled={kindFilterIdle && kindFilter === ''} />
          </ViewSheetSection>
          <ViewSheetSection label="Sort by" labelId={`${sheetId}-sort`}>
            <Select
              id={`${sheetId}-sort-select`}
              labelledBy={`${sheetId}-sort`}
              value={logSortValue}
              onChange={value => { const [column, direction] = value.split(':'); setLogSort({ column, direction: direction as 'asc' | 'desc' }); }}
              options={LOG_SORTS}
            />
          </ViewSheetSection>
          {filtered && (
            <Button variant="secondary" className="w-full" onClick={() => { setPersonFilter(''); setKindFilter(''); }}>
              Clear filters
            </Button>
          )}
        </ViewSheet>
      )}
    </div>
  );
}
