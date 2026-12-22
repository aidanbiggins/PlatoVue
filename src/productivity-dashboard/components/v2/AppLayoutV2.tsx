'use client';

import React, { Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ATS_INTEGRATION_CHANGED_EVENT, useAtsSyncStatus } from '../../hooks/useAtsSyncStatus';
import { firstRunScreen } from './firstRunScreen';
import { GH_FIRST_SYNC_EVENT, type GhFirstSyncDetail } from '../../services/ghFirstSync';
import { GreenhouseOnboardingScreen } from './GreenhouseOnboardingScreen';
import type { ReactNode } from 'react';
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { AppSidebar, DATA_HEALTH_NAV_ID, NAV_CATALOG, TabId, describeNavEntry, diagnoseSubItems, planSubItems } from './AppSidebar';
import { useNavLayout } from '../../hooks/useNavLayout';
import { bucketOrder, isGroupId } from '../../services/navLayout';
import { MobileTopChrome, MobileTabBar, MobileSubTabStrip } from './MobileNavV2';
import { PHONE_SECTION_TITLE, phoneSectionOf, phoneSectionSearch } from './phone/phoneSections';
import { PageFinder } from './PageFinder';
import { buildFinderIndex, type FinderTarget } from './pageFinderIndex';
import { useEntityFinderIndex } from './entityFinderIndex';
import { pageQuestion } from './pageMeta';
import { WhereToStartCard, useWhereToStart } from './WhereToStartCard';
import { parseNavId } from '../../services/navLayout';
import { foldLanding, foldPageOf, foldViewIds } from './pageFolds';
import { canOpenPage, effectiveAccess, filterBlindReason } from '../../services/memberAccessService';
import { ALL_CAPABILITIES, pageDataGap } from '../../services/dataCapabilities';
import { prefetchAppCode } from '../../utils/prefetchAppCode';
import { EmptyStateV2 } from './EmptyStateV2';
import { WorkspaceFilterBar } from '../common/WorkspaceFilterBar';
import { CSVUpload } from '../CSVUpload';
import { calendarWindowLabel } from './interview-calendar/calendarView';
import { useDashboard } from '../../hooks/useDashboardContext';
import { dataWindowStart } from '../../services/dataWindowService';
import { TabErrorBoundary } from './TabErrorBoundary';
import { EvidenceProvider } from './evidence/EvidenceProvider';
import { ReportingLineLayer } from './common/ReportingLineHover';
import { configureAtsLinks } from '../../services/atsLinks';
import { trackEvent } from '../../services/analyticsService';
import { bindNavVia, buildTabViewPayload, clearNavVia, markNavVia, navKeepsTabView, navRowOfPath, tabViewKey, takeNavVia, viewOf } from '../../services/tabViewPayload';
import { useAuth } from '../../../contexts/AuthContext';
import { supabase } from '../../../lib/supabase';
import { dropEmailLandingParams } from '../../../lib/emailLink';
import { useEmailLinkLanding } from '../../hooks/useEmailLinkLanding';
import { useTheme } from '../../../contexts/ThemeContext';
import { useAiKeys } from '../../hooks/useAiVault';
import { AiProvider, DEFAULT_AI_CONFIG } from '../../types/aiTypes';
import { filterScopeLabel } from '../../utils/filterScopeLabel';
import { BUCKET_DEFAULTS, FOLDED_ROUTES, LEGACY_REDIRECTS, ROUTE_CONFIG, getNavigationPath, getPathFromTab, getRedirectPath, getTabFromPath, parseUrl, redirectOwnsQuery, type TabType } from '../../routes';
import { candidateIdFromPath, hiringManagerIdFromPath, roleIdFromPath, rolePath } from '../../routes/entityPaths';
import {
  SidebarProvider,
  SidebarInset,
  initialSidebarOpen,
} from '../../../components/ui/sidebar';
import { LogOut, Moon, Sun, Sparkles } from 'lucide-react';
import { Badge, Button, IconButton, Notice } from '../common/controls';
import { SubViewHeaderNoticeContext } from './SubViewHeader';
import { useMask } from '../../contexts/DataMaskingContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { PendingInviteNotice } from './PendingInviteNotice';
import { InterviewStepsNotice } from './interview-steps/InterviewStepsNotice';
import { SoWhatProvider } from '../../hooks/useSoWhat';
import { SoWhatButton } from './SoWhatButton';
import { SoWhatPanel } from './SoWhatPanel';
import type { DiagnoseSubView } from './DiagnoseTabV2';
import type { PlanSubView } from './PlanTabV2';
import type { SettingsConnectorState, SettingsSubView } from './SettingsTabV2';
import { canOpenSettingsView, settingsEntry, settingsLandingFor, settingsSubTabs } from './settingsNav';
import { chunkReloadAtBoot, lazyWithRetry } from '../../utils/lazyWithRetry';
import { BusyBar } from './BusyBar';
import { markEntryLinkRange } from './activity/useProductivityDateRange';
import { useRecruiterAddress } from './recruiter-detail/useRecruiterAddress';
import { DataLoadingScreen } from './loading/DataLoadingScreen';
import { LoadCompleteSplash } from './loading/LoadCompleteSplash';
import { useBusyWhen } from '../../hooks/useBusy';
import { useMetricsReadiness } from '../../hooks/useMetricsReadiness';
import { useForecastingBenchmarks } from '../../hooks/useForecastingBenchmarks';
import { useOutreachSource } from '../../hooks/useOutreach';
import { actionStatesDatasetId, useAccountActionStates } from '../../hooks/useAccountActionStates';
import { useInterviewRecordingsSource } from '../../hooks/useInterviewRecordings';
import { juiceboxStatusLine } from './outreach/JuiceboxStatusLine';
import '../../dashboard-animations.css';
import { applyFiltersToSearch, readFiltersFromSearch } from '../../utils/urlState';
import { openReqDimensionsEqual, readOpenReqSharedFilters } from '../../utils/openReqViewState';

// Keys match the `TabErrorBoundary` tabKey so a stale-deploy chunk failure is
// guarded by one sessionStorage flag, not two.
/** `page_reloaded` goes once per document, however often the layout remounts. */
let reloadReported = false;

const CommandCenterV2 = lazyWithRetry(() => import('./CommandCenterV2'), 'command-center');
const PhoneHome = lazyWithRetry(() => import('./phone/PhoneHome'), 'phone-home');
const DiagnoseTabV2 = lazyWithRetry(() => import('./DiagnoseTabV2'), 'diagnose');
const PlanTabV2 = lazyWithRetry(() => import('./PlanTabV2'), 'plan');
const SettingsTabV2 = lazyWithRetry(() => import('./SettingsTabV2'), 'settings');
const OpenReqStatus = lazyWithRetry(() => import('./OpenReqStatus'), 'open-req-status');
const OpenReqRolePage = lazyWithRetry(() => import('./OpenReqRolePage'), 'open-req-role');
const HiringManagerPage = lazyWithRetry(() => import('./hiring-manager/HiringManagerPage'), 'hiring-manager-page');
const CandidatePage = lazyWithRetry(() => import('./candidate/CandidatePage'), 'candidate-page');
const LeaderViewV2 = lazyWithRetry(() => import('./leader/LeaderViewV2'), 'leader-view');
const PipelineReviewV2 = lazyWithRetry(() => import('./pipeline-review/PipelineReviewV2'), 'pipeline-review');
const BenchmarksInternalV2 = lazyWithRetry(() => import('./benchmarks/BenchmarksInternalV2'), 'benchmarks');
const HelpCenterV2 = lazyWithRetry(() => import('./help/HelpCenterV2'), 'help');
const OrganizationsInternalV2 = lazyWithRetry(() => import('./admin/OrganizationsInternalV2'), 'organizations');
const AskPlatoVueV2 = lazyWithRetry(() => import('./AskPlatoVueV2'), 'ask-platovue');
// Only on a new organization's first visit to the Command Center, so its code waits until then.
const FirstVisitRoles = lazyWithRetry(() => import('./FirstVisitRoles'), 'first-visit-roles');

interface AppLayoutV2Props {
  defaultTab?: TabId;
}

function normalizePathname(pathname: string): string {
  const stripped = pathname.replace(/\/+$/, '');
  return stripped === '' ? '/' : stripped;
}

/** Import's own address, so Back leaves it and a link can open it. It is a
 *  Settings page with no tab of its own in the route table. */
const DATA_IMPORT_PATH = '/settings/import';

/** Whether the shell has a screen for this address. Anything else used to
 *  render Command Center as if the link had worked. */
function isKnownAppPath(pathname: string): boolean {
  if (pathname === DATA_IMPORT_PATH) return true;
  if (LEGACY_REDIRECTS[pathname] || FOLDED_ROUTES[pathname] || BUCKET_DEFAULTS[pathname]) return true;
  return ROUTE_CONFIG.some(r => r.path === pathname || (r.path !== '/' && pathname.startsWith(`${r.path}/`)));
}

function tabTypeToTopLevel(tab: TabType): TabId {
  // Legacy naming: Control Tower is now Command Center in V2.
  if (tab === 'command-center' || tab === 'control-tower') return 'command-center';
  if (tab === 'ask') return 'ask-platovue';
  if (tab === 'open-req-status') return 'open-req-status';
  if (tab === 'leader-view') return 'leader-view';
  if (tab === 'pipeline-review') return 'pipeline-review';
  if (tab === 'benchmarks') return 'benchmarks';
  if (tab === 'organizations') return 'organizations';
  if (tab === 'help') return 'help';
  if (tab === 'candidate') return 'candidate';

  if (
    tab === 'overview' ||
    tab === 'recruiter' ||
    tab === 'activity' ||
    tab === 'hm-friction' ||
    tab === 'hiring-managers' ||
    tab === 'interviewers' ||
    tab === 'interview-calendar' ||
    tab === 'sourcers' ||
    tab === 'character-sheets' ||
    tab === 'bottlenecks' ||
    tab === 'quality' ||
    tab === 'offers' ||
    tab === 'source-mix' ||
    tab === 'velocity' ||
    tab === 'data-health'
  ) {
    return 'diagnose';
  }

  if (
    tab === 'capacity' ||
    tab === 'capacity-rebalancer' ||
    tab === 'forecasting' ||
    tab === 'hiring-blueprint' ||
    tab === 'scenarios' ||
    tab === 'on-track-plan'
  ) {
    return 'plan';
  }

  if (
    tab === 'org-structure' ||
    tab === 'sla-settings' ||
    tab === 'pipeline-benchmarks' ||
    tab === 'ai-settings' ||
    tab === 'org-settings' ||
    tab === 'privacy' ||
    tab === 'stage-mapping' ||
    tab === 'status-mapping' ||
    tab === 'column-mapping' ||
    tab === 'data-masking' ||
    tab === 'pilot-analytics' ||
    tab === 'greenhouse-integration' ||
    tab === 'juicebox-integration' ||
    tab === 'interview-recordings-integration' ||
    tab === 'connected-apps' ||
    tab === 'counting-rules' ||
    tab === 'interview-steps' ||
    tab === 'weekly-email'
  ) {
    return 'settings';
  }

  return 'command-center';
}

function tabTypeToDiagnoseSubView(tab: TabType): DiagnoseSubView | null {
  switch (tab) {
    case 'overview':
      return 'overview';
    case 'recruiter':
      return 'recruiter';
    case 'activity':
      return 'activity';
    // HM friction is a view of Hiring managers (?view=friction).
    case 'hm-friction':
    case 'hiring-managers':
      return 'hiring-managers';
    case 'bottlenecks':
      return 'bottlenecks';
    case 'quality':
      return 'quality';
    case 'offers':
      return 'offers';
    case 'source-mix':
      return 'source-mix';
    case 'velocity':
      return 'velocity';
    case 'interviewers':
      return 'interviewers';
    case 'interview-calendar':
      return 'interview-calendar';
    case 'sourcers':
      return 'sourcers';
    case 'character-sheets':
      return 'character-sheets';
    case 'data-health':
      return 'data-health';
    default:
      return null;
  }
}

function tabTypeToPlanSubView(tab: TabType): PlanSubView | null {
  switch (tab) {
    case 'hiring-blueprint':
      return 'hiring-blueprint';
    case 'capacity':
    case 'capacity-rebalancer': // retired tab id, kept for stored links
      return 'capacity';
    case 'forecasting':
      return 'forecasting';
    case 'scenarios':
      return 'scenarios';
    case 'on-track-plan':
      return 'on-track';
    default:
      return null;
  }
}

function tabTypeToSettingsSubView(tab: TabType): SettingsSubView | null {
  switch (tab) {
    case 'org-structure':
      return 'org-structure';
    case 'sla-settings':
      return 'sla-settings';
    case 'pipeline-benchmarks':
      return 'pipeline-benchmarks';
    case 'ai-settings':
      return 'ai-settings';
    case 'org-settings':
      return 'org-settings';
    case 'privacy':
      return 'privacy';
    case 'stage-mapping':
      return 'stage-mapping';
    case 'status-mapping':
      return 'status-mapping';
    case 'column-mapping':
      return 'column-mapping';
    case 'data-masking':
      return 'data-masking';
    case 'pilot-analytics':
      return 'pilot-analytics';
    case 'greenhouse-integration':
      return 'greenhouse-integration';
    case 'juicebox-integration':
      return 'juicebox-integration';
    case 'interview-recordings-integration':
      return 'interview-recordings-integration';
    case 'connected-apps':
      return 'connected-apps';
    case 'counting-rules':
      return 'counting-rules';
    case 'interview-steps':
      return 'interview-steps';
    case 'weekly-email':
      return 'weekly-email';
    default:
      return null;
  }
}

function diagnoseSubViewToTabType(subView: DiagnoseSubView): TabType {
  return subView;
}

function planSubViewToTabType(subView: PlanSubView): TabType {
  switch (subView) {
    case 'hiring-blueprint':
      return 'hiring-blueprint';
    case 'capacity':
      return 'capacity';
    case 'forecasting':
      return 'forecasting';
    case 'scenarios':
      return 'scenarios';
    case 'on-track':
      return 'on-track-plan';
    default:
      return 'capacity';
  }
}

function settingsSubViewToTabType(subView: SettingsSubView): TabType {
  // Import has no tab in the route table (its address is DATA_IMPORT_PATH);
  // callers that navigate check for it first.
  if (subView === 'data-import') return 'sla-settings';
  return subView;
}

function isDiagnoseSubView(value: string): value is DiagnoseSubView {
  return (
    value === 'overview' ||
    value === 'recruiter' ||
    value === 'activity' ||
    value === 'hm-friction' ||
    value === 'hiring-managers' ||
    value === 'interviewers' ||
    value === 'interview-calendar' ||
    value === 'sourcers' ||
    value === 'character-sheets' ||
    value === 'bottlenecks' ||
    value === 'quality' ||
    value === 'offers' ||
    value === 'source-mix' ||
    value === 'velocity' ||
    value === 'data-health'
  );
}

function isPlanSubView(value: string): value is PlanSubView {
  return value === 'hiring-blueprint' || value === 'capacity' || value === 'forecasting' || value === 'scenarios' || value === 'on-track';
}

/** Plan's internal sub-view names differ from its sidebar/URL ids. */
/**
 * The page on screen, as the nav id member access is decided by; null for
 * screens access does not cover (Settings, Help, the staff pages).
 */
function navIdOfScreen(tab: TabId, diagnoseSubView: DiagnoseSubView, planSubView: PlanSubView): string | null {
  if (tab === 'command-center') return 'group:command-center';
  if (tab === 'diagnose') return `diagnose:${diagnoseSubView}`;
  if (tab === 'plan') return `plan:${planSubViewToSubTabId(planSubView)}`;
  if (tab === 'open-req-status' || tab === 'leader-view' || tab === 'ask-platovue' || tab === 'pipeline-review') return `tab:${tab}`;
  // One application's page opens on the grant the phone's candidate lists use.
  if (tab === 'candidate') return 'tab:open-req-status';
  return null;
}

function planSubViewToSubTabId(subView: PlanSubView): string {
  return subView;
}

/** Every Reports page in the sidebar's catalog, then Data health (which sits by Settings and Help). */
const DIAGNOSE_NAV_IDS = [...Object.values(NAV_CATALOG.groups).flat().flatMap(foldViewIds).filter(id => id.startsWith('diagnose:')), DATA_HEALTH_NAV_ID];

/** What the mobile app bar calls the screen the user is on. Mirrors the
 *  sidebar labels so the two never disagree. */
function getScreenTitle(
  activeTab: TabId,
  diagnoseSubView: DiagnoseSubView,
  planSubView: PlanSubView,
  settingsSubView: SettingsSubView,
): string {
  if (activeTab === 'command-center') return 'Command Center';
  if (activeTab === 'open-req-status') return 'Open req status';
  if (activeTab === 'leader-view') return 'Leader View';
  if (activeTab === 'pipeline-review') return 'Funnel report';
  if (activeTab === 'benchmarks') return 'Benchmarks';
  if (activeTab === 'organizations') return 'Organizations';
  if (activeTab === 'help') return 'Help';
  if (activeTab === 'ask-platovue') return 'Ask PlatoVue';
  // One application's page: never the candidate's name, which would reach the browser tab and history.
  if (activeTab === 'candidate') return 'Candidate';
  if (activeTab === 'diagnose') {
    // HM friction is a view of Hiring managers: the page keeps the sidebar's name.
    return diagnoseSubItems.find((i) => i.id === (diagnoseSubView === 'hm-friction' ? 'hiring-managers' : diagnoseSubView))?.label ?? 'Diagnose';
  }
  if (activeTab === 'plan') {
    return planSubItems.find((i) => i.id === planSubViewToSubTabId(planSubView))?.label ?? 'Plan';
  }
  // The page's own title from the settings nav, so the app bar, the rail and
  // the section header name a settings page the same way.
  return settingsEntry(settingsSubView)?.title ?? 'Settings';
}


function isSettingsSubView(value: string): value is SettingsSubView {
  return (
    value === 'org-structure' ||
    value === 'sla-settings' ||
    value === 'pipeline-benchmarks' ||
    value === 'ai-settings' ||
    value === 'org-settings' ||
    value === 'data-import' ||
    value === 'privacy' ||
    value === 'stage-mapping' ||
    value === 'status-mapping' ||
    value === 'column-mapping' ||
    value === 'data-masking' ||
    value === 'pilot-analytics' ||
    value === 'greenhouse-integration' ||
    value === 'juicebox-integration' ||
    value === 'interview-recordings-integration' ||
    value === 'connected-apps' ||
    value === 'counting-rules' ||
    value === 'interview-steps' ||
    value === 'weekly-email'
  );
}

/** A settings page's address: Import has none in the route table. */
function settingsPath(subView: SettingsSubView): string {
  return subView === 'data-import' ? DATA_IMPORT_PATH : getPathFromTab(settingsSubViewToTabType(subView));
}

/** The pre-data shell header. One copy: the first-run, loading and CSV-upload
 *  screens all render this, so their controls cannot drift apart again. */
function AppShellHeader({
  theme,
  onToggleTheme,
  onSignOut,
  children,
}: {
  theme: string;
  onToggleTheme: () => void;
  /** These screens have no sidebar, so this is the only way out (a wrong Google account, say). */
  onSignOut: () => void;
  children?: ReactNode;
}) {
  return (
    <header className="sticky top-0 z-50 flex h-14 shrink-0 items-center justify-between border-b border-border bg-background/80 backdrop-blur-xl px-4 md:px-6">
      <div className="flex items-center gap-2">
        <span className="text-lg font-semibold text-foreground">PlatoVue</span>
      </div>
      <div className="flex items-center gap-2">
        {children}
        <IconButton aria-label="Toggle theme" onClick={onToggleTheme}>
          {theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
        </IconButton>
        {/* No click event reaches signOut: its one argument is a return path. */}
        <Button variant="ghost" icon={LogOut} onClick={() => onSignOut()}>
          Sign out
        </Button>
      </div>
    </header>
  );
}

/** Shaped like a tab: a title line, a KPI row and a panel. */
function TabLoadingFallback() {
  return (
    <div className="space-y-4" role="status" aria-label="Loading">
      <div className="animate-pulse space-y-4">
        <div className="h-7 w-56 rounded bg-muted" />
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <div className="h-24 rounded-lg bg-muted" />
          <div className="h-24 rounded-lg bg-muted" />
          <div className="h-24 rounded-lg bg-muted" />
          <div className="h-24 rounded-lg bg-muted" />
        </div>
        <div className="h-64 w-full rounded-lg bg-muted" />
      </div>
    </div>
  );
}


export function AppLayoutV2({ defaultTab = 'command-center' }: AppLayoutV2Props) {
  const [activeTab, setActiveTab] = useState<TabId>(defaultTab);
  const [diagnoseSubView, setDiagnoseSubView] = useState<DiagnoseSubView>('overview');
  const [planSubView, setPlanSubView] = useState<PlanSubView>('capacity');
  const [planReqId, setPlanReqId] = useState<string | undefined>(undefined);
  const [settingsSubView, setSettingsSubView] = useState<SettingsSubView>('data-import');
  // The filter bar is collapsed on mobile until the app bar's toggle opens it;
  // on desktop it is always shown and this flag is ignored.
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  // The filter bar's hiring-manager chip words, so the Hires panel can name its scope the same way.
  const [hiringManagerSummary, setHiringManagerSummary] = useState<string | null>(null);

  // Perf mark: dashboard usable (fires once after first data-loaded render)
  const perfMarkedRef = React.useRef(false);

  const location = useLocation();
  const isMobile = useIsMobile();
  // On a phone, `/` is PlatoVue's phone home (Today, Candidates, People,
  // Roles); Command Center itself stays at /command-center. Its screens
  // differ only in the query, so the shell keys "a new screen" on screenKey.
  const phoneSection = isMobile && location.pathname === '/' ? phoneSectionOf(location.search) : null;
  const screenKey = phoneSection ? `/?section=${phoneSection}` : location.pathname;
  const navigate = useNavigate();
  const { mask } = useMask();

  const { state, selectRecruiter, updateFilters, importCSVs, isAiEnabled, aiConfig, setAiConfig, toggleAiEnabled, refetchData, refreshFromServer, rawDataStore, hiringDataStore, dataCapabilities } = useDashboard();
  const capabilities = dataCapabilities ?? ALL_CAPABILITIES;

  // Every Greenhouse deep link on the main thread is built for this org's host.
  const greenhouseAppHost = state.dataStore.config?.greenhouseAppHost ?? null;
  useEffect(() => { configureAtsLinks({ greenhouseAppHost }); }, [greenhouseAppHost]);
  const { user, signOut, currentOrg, switchOrganization, canManageMembers, userRole } = useAuth();
  // Mark done, Undo and Capacity's Reject/Defer save to this member's account
  // on every page (the phone home, a member without Command Center, a deep
  // link), so the shell sets the member and reads their account, not Command Center.
  useAccountActionStates(actionStatesDatasetId(state.dataStore));
  // The phone's page strips follow the sidebar as this person arranged it.
  const { layout: navLayout } = useNavLayout(NAV_CATALOG);
  // Find a page (Cmd/Ctrl+K anywhere in the shell, the sidebar row, the phone's search icon).
  const [finderOpen, setFinderOpen] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setFinderOpen(open => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // Juicebox, read once here for the sidebar's admin line. Worked out on
  // every render: a sign-in falls due and a sync's lease ends with no new read.
  const outreachSource = useOutreachSource();
  const juiceboxStatus = canManageMembers ? juiceboxStatusLine(outreachSource, new Date()) : null;

  // One "signed in and opened the app" event per browser session and org,
  // so admins can see who is using PlatoVue and how often.
  useEffect(() => {
    if (!currentOrg?.id) return;
    const key = `platovue.session_started.${currentOrg.id}`;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch {
      // Session storage unavailable: still record the visit once per mount.
    }
    trackEvent('session_started', {
      path: window.location.pathname,
      viewport: window.innerWidth < 768 ? 'mobile' : 'desktop',
    });
  }, [currentOrg?.id]);

  // A document that was reloaded, or brought back after the browser dropped the
  // tab: once per document, with why, so a phone's memory reloads can be told
  // apart from a deploy's chunk reload. No names, only the path and the signals.
  useEffect(() => {
    if (!currentOrg?.id || reloadReported) return;
    const navigation = (performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined)?.type ?? null;
    const discarded = (document as Document & { wasDiscarded?: boolean }).wasDiscarded === true;
    if (navigation !== 'reload' && !discarded && !chunkReloadAtBoot) return;
    reloadReported = true;
    trackEvent('page_reloaded', {
      navigation,
      discarded,
      chunk_reload: chunkReloadAtBoot,
      path: window.location.pathname,
      viewport: window.innerWidth < 768 ? 'mobile' : 'desktop',
    });
  }, [currentOrg?.id]);

  // A link from the Monday email: counted once and its ?src/?wk dropped,
  // before the filter-to-URL write below and the tab_view below (via 'email').
  useEmailLinkLanding(currentOrg?.id);

  // ── Filters ⇄ URL ────────────────────────────────────────
  // A shared link carries the filters (?businessUnits=BETA&recruiters=…), so
  // the recipient sees the same slice. On the first render the URL wins;
  // after that the URL follows the filter bar (replace, never a history
  // entry), and every other query parameter is left untouched.
  const urlFiltersAppliedRef = useRef(false);
  // Filters as they were when the link's filters were dispatched; until the
  // store reflects them, the URL must not be rewritten from the stale state
  // (that rewrite is what used to strip ?businessUnits=BETA on load).
  const filtersBeforeUrlApplyRef = useRef<string | null>(null);
  useEffect(() => {
    if (urlFiltersAppliedRef.current) return;
    urlFiltersAppliedRef.current = true;
    if (location.pathname === '/open-req-status' && new URLSearchParams(location.search).has('reqView')) return;
    const fromUrl = readFiltersFromSearch(location.search);
    if (Object.keys(fromUrl).length > 0) {
      filtersBeforeUrlApplyRef.current = JSON.stringify(state.filters);
      if (fromUrl.dateRange) markEntryLinkRange(fromUrl.dateRange, location.pathname);
      updateFilters(fromUrl);
    }
    // Mount only: later URL changes are ours.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const sharedViewNavigation = useRef('');
  useEffect(() => {
    if (location.pathname !== '/open-req-status') { sharedViewNavigation.current = ''; return; }
    const navigation = JSON.stringify([location.key, currentOrg?.id, location.search]);
    if (sharedViewNavigation.current === navigation) return;
    sharedViewNavigation.current = navigation;
    const incoming = readOpenReqSharedFilters(location.search, currentOrg?.id);
    if (incoming && !openReqDimensionsEqual(state.filters, incoming)) {
      filtersBeforeUrlApplyRef.current = JSON.stringify(state.filters);
      updateFilters(incoming);
    }
  }, [location.pathname, location.key, location.search, currentOrg?.id, state.filters, updateFilters]);
  useEffect(() => {
    if (!urlFiltersAppliedRef.current) return;
    const requestedWorkspace = new URLSearchParams(location.search).get('workspace');
    if (location.pathname === '/open-req-status' && requestedWorkspace && requestedWorkspace !== currentOrg?.id) return;
    if (filtersBeforeUrlApplyRef.current !== null) {
      if (JSON.stringify(state.filters) === filtersBeforeUrlApplyRef.current) return; // not applied yet
      filtersBeforeUrlApplyRef.current = null;
    }
    // The email link's ?src/?wk never ride along (useEmailLinkLanding has read them on the first render).
    const next = applyFiltersToSearch(dropEmailLandingParams(location.search), state.filters);
    const current = location.search.startsWith('?') ? location.search.slice(1) : location.search;
    if (next === current) return;
    // The state rides along: a page opened from a name keeps its "Back to <page>".
    navigate({ pathname: location.pathname, search: next ? `?${next}` : '' }, { replace: true, state: location.state });
    // Re-run after a tab switch too: sidebar navigation writes a bare path,
    // and the filters must follow the user onto the new screen's URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.filters, location.pathname]);

  // One tab_view per screen and ?view= actually shown, whatever got the user
  // there: a sidebar click, a deep link, back/forward, or a shared URL. The leaf
  // screen comes from the route table so the analytics names match the nav;
  // nav, via, view, viewport and example say which sidebar row, how it was
  // reached (services/tabViewPayload), and on what (plan item 7, slice 2).
  const lastTrackedPathRef = useRef<string | null>(null);
  const isExampleData = state.dataStore.importSource === 'demo';
  const trackedView = viewOf(location.search);
  useEffect(() => {
    if (!currentOrg?.id) return;
    const path = location.pathname;
    const key = tabViewKey(screenKey, trackedView);
    if (lastTrackedPathRef.current === key) return;
    lastTrackedPathRef.current = key;
    // Taken only once the screen is new: a filter's URL rewrite must not use it up.
    const via = takeNavVia(path);
    const base = { path, view: trackedView, via, viewportWidth: window.innerWidth, example: isExampleData };
    if (phoneSection) {
      trackEvent('tab_view', buildTabViewPayload({ ...base, tab: 'control-tower', subTab: `phone-${phoneSection}`, nav: null }));
      return;
    }
    if (normalizePathname(path) === DATA_IMPORT_PATH) {
      trackEvent('tab_view', buildTabViewPayload({ ...base, tab: 'settings', subTab: 'data-import', nav: null }));
      return;
    }
    const leaf = getTabFromPath(path);
    trackEvent('tab_view', buildTabViewPayload({ ...base, tab: tabTypeToTopLevel(leaf), subTab: leaf, nav: navRowOfPath(path, NAV_CATALOG) }));
  }, [currentOrg?.id, location.pathname, screenKey, phoneSection, trackedView, isExampleData]);
  const { resolvedTheme: theme, setTheme } = useTheme();

  // ── AI vault auto-restore ──────────────────────────────────
  // On page refresh, load stored BYOK keys from vault and restore aiConfig.
  // Without this, isAiEnabled resets to false because aiConfig starts null.
  const { keyState, loadKeys, getEffectiveKey } = useAiKeys();
  const [aiKeysLoaded, setAiKeysLoaded] = useState(false);

  // "Data through" = latest activity timestamp in the loaded data, not the
  // time the browser loaded it. Prefer events.event_at (true activity);
  // fall back to the overall boundary max, then to the import time for
  // datasets that skipped enrichment. Clamp at now: a future hired_at
  // (offer start date) must not read as "fresh".
  const dataThrough = useMemo<Date | null>(() => {
    const boundary = state.dataBoundary;
    const eventsMax = boundary?.fieldBoundaries.find((f) => f.field === 'events.event_at')?.maxDate ?? null;
    const raw = eventsMax ?? boundary?.overallMaxDate ?? state.dataStore.lastImportAt;
    if (!raw) return null;
    const now = new Date();
    return raw > now ? now : raw;
  }, [state.dataBoundary, state.dataStore.lastImportAt]);

  // Load keys from vault when user is authenticated
  useEffect(() => {
    if (user?.id && !aiKeysLoaded) {
      loadKeys(currentOrg?.id ?? null).then(() => {
        setAiKeysLoaded(true);
      });
    }
  }, [user?.id, currentOrg?.id, aiKeysLoaded, loadKeys]);

  // Restore aiConfig from vault keys once loaded
  useEffect(() => {
    if (aiKeysLoaded && !keyState.isLoading && !aiConfig) {
      // Don't auto-restore if user explicitly cleared AI config
      const wasCleared = localStorage.getItem('platovue_ai_cleared') === 'true';
      if (wasCleared) return;

      const providers: AiProvider[] = ['openai', 'anthropic', 'gemini', 'openai_compatible'];
      for (const provider of providers) {
        const key = getEffectiveKey(provider);
        if (key) {
          setAiConfig({
            ...DEFAULT_AI_CONFIG,
            provider,
            apiKey: key.apiKey,
            model: key.model || DEFAULT_AI_CONFIG.model,
            baseUrl: key.baseUrl,
            aiEnabled: true,
          });
          break;
        }
      }
    }
  }, [aiKeysLoaded, keyState.isLoading, aiConfig, getEffectiveKey, setAiConfig]);

  // Toggle theme
  const toggleTheme = () => {
    const newTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(newTheme);
  };

  // Check if data is loaded
  const hasData = state.dataStore.requisitions.length > 0;

  // ===== "Something is running" =====
  // Two long passes used to run with nothing on screen to say so. Both now
  // register with the busy registry, which drives the 2px bar under the app
  // bar. Mounting the benchmark hook here (not only on the tabs that read it)
  // starts the pass as soon as the metrics pass finishes, so On-Track Plan and
  // Forecast are usually ready by the time a user opens them.
  const { computing: metricsComputing } = useMetricsReadiness(state);
  // The bar is for work a user is waiting on (first load, a filter or config
  // change, an import). A silent recompute — new rows from a Greenhouse sync
  // or a refresh swapped in behind numbers already on screen — runs every
  // ~10 minutes during the working day and does not belong here: the
  // sidebar's freshness line says "Checking for updates…" until it lands and
  // "Updated · time" after.
  useBusyWhen(metricsComputing, 'Updating metrics');
  useForecastingBenchmarks(state);
  // Keep every page's code in this tab from soon after the shell is up, so a
  // deploy while it is open never reloads it mid-work (utils/prefetchAppCode).
  // Not held for the data: on a large workspace that wait, and every loud
  // metrics pass restarting it, left the tab open to a deploy for minutes.
  useEffect(() => {
    const timer = setTimeout(prefetchAppCode, 2000);
    return () => clearTimeout(timer);
  }, []);
  // The first-run screen must not flash while a connected org's cached data
  // is still loading: wait until one load has finished (or, if no load ever
  // starts, a short grace period) before deciding the org has nothing.
  const sawLoadingRef = useRef(false);
  const [initialLoadSettled, setInitialLoadSettled] = useState(false);
  useEffect(() => {
    if (state.isLoading) { sawLoadingRef.current = true; return; }
    if (sawLoadingRef.current || hasData) { setInitialLoadSettled(true); return; }
    const t = setTimeout(() => setInitialLoadSettled(true), 2500);
    return () => clearTimeout(t);
  }, [state.isLoading, hasData]);

  // Detect whether the current org has an ATS integration connected. If it
  // does, the empty-state UX should not full-screen the CSV uploader — the
  // user needs the sidebar so they can navigate to Settings → Greenhouse
  // and (re)run the backfill. Hidden behind an effect because we
  // don't want to block the first paint on this; default of `false` falls
  // back to the existing CSV-only screen.
  const [hasAtsIntegration, setHasAtsIntegration] = useState<boolean>(false);
  // The first gh_integrations read has answered: until then "connected" is unknown, not false.
  const [atsChecked, setAtsChecked] = useState(false);
  const syncStatus = useAtsSyncStatus(currentOrg?.id ?? null, hasAtsIntegration);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const handleRefreshData = async () => {
    setIsRefreshing(true);
    try { await refetchData(); } finally { setIsRefreshing(false); }
  };

  // A finished Greenhouse sync means the server has rows this page does not.
  // Pull them in ourselves rather than waiting to be asked — once per sync,
  // and only while the user is actually looking at the tab.
  const handledSyncAtRef = useRef<number | null>(null);
  useEffect(() => {
    if (!hasAtsIntegration) return;
    const completedAt = syncStatus.lastCompletedAt?.getTime() ?? null;
    if (completedAt === null) return;
    if (handledSyncAtRef.current === completedAt) return;
    if (!syncStatus.newDataSince(state.dataStore.lastImportAt)) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    handledSyncAtRef.current = completedAt;
    void refreshFromServer('sync');
  }, [hasAtsIntegration, syncStatus, state.dataStore.lastImportAt, refreshFromServer]);
  // Settings says when this tab connected Greenhouse, so a new org is not
  // dropped back into the CSV uploader on leaving Settings.
  const [integrationCheck, setIntegrationCheck] = useState(0);
  useEffect(() => {
    const recheck = () => setIntegrationCheck((n) => n + 1);
    window.addEventListener(ATS_INTEGRATION_CHANGED_EVENT, recheck);
    return () => window.removeEventListener(ATS_INTEGRATION_CHANGED_EVENT, recheck);
  }, []);
  // Connect Greenhouse hands a new, empty workspace's first pull here: the
  // waiting screen at '/' starts it, instead of leaving the person among
  // Settings' advanced controls (which stay on Settings, untouched).
  const [ghFirstSync, setGhFirstSync] = useState<GhFirstSyncDetail | null>(null);
  const currentOrgIdRef = useRef<string | null>(null);
  currentOrgIdRef.current = currentOrg?.id ?? null;
  useEffect(() => {
    const takeFirstSync = (event: Event) => {
      const detail = (event as CustomEvent<GhFirstSyncDetail>).detail;
      if (!detail?.orgId || detail.orgId !== currentOrgIdRef.current) return;
      event.preventDefault();
      setGhFirstSync(detail);
      setIntegrationCheck((n) => n + 1);
      navigate('/');
    };
    window.addEventListener(GH_FIRST_SYNC_EVENT, takeFirstSync);
    return () => window.removeEventListener(GH_FIRST_SYNC_EVENT, takeFirstSync);
  }, [navigate]);
  const firstSyncPending = !!currentOrg?.id && ghFirstSync?.orgId === currentOrg.id;
  // The org the answer above belongs to. On a switch, the previous org's
  // answer says nothing about this one: back to unknown until it answers.
  const atsCheckedOrgRef = useRef<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    async function check() {
      const orgId = currentOrg?.id ?? null;
      if (atsCheckedOrgRef.current !== orgId) {
        atsCheckedOrgRef.current = orgId;
        setAtsChecked(false);
        setHasAtsIntegration(false);
      }
      if (!currentOrg?.id || !supabase) {
        setHasAtsIntegration(false);
        return;
      }
      const { data, error } = await supabase
        .from('gh_integrations')
        .select('id')
        .eq('organization_id', currentOrg.id)
        .maybeSingle();
      if (cancelled) return;
      // A failed read says nothing about the org; keep the previous answer
      // rather than dropping a connected org into the CSV uploader.
      if (error) { console.warn('[layout] gh_integrations check failed:', error.message); return; }
      setHasAtsIntegration(!!data);
      setAtsChecked(true);
    }
    void check();
    return () => { cancelled = true; };
  }, [currentOrg?.id, integrationCheck]);

  // Perf mark: dashboard usable (fires when overview metrics are available,
  // not just when raw data is loaded — KPI cards need computed values)
  const hasOverview = state.overview !== null;
  useEffect(() => {
    if (hasOverview && !perfMarkedRef.current) {
      perfMarkedRef.current = true;
      performance.mark?.('platovue-dashboard-usable');
    }
  }, [hasOverview]);

  // Keep URL redirects (bucket roots + legacy paths) consistent. A bare
  // /settings opens the first page this person may use (Import for an admin,
  // Data masking for a member), never a page that only says admins manage it.
  useEffect(() => {
    const normalized = normalizePathname(location.pathname);
    const redirect = normalized === '/settings' ? settingsPath(settingsLandingFor(!!canManageMembers)) : getRedirectPath(normalized, location.search);
    if (redirect && (redirect !== normalized || redirectOwnsQuery(normalized, location.search))) {
      // A folded page's or retired view's redirect already carries the query (merged with the link's own).
      navigate(redirect.includes('?') || redirectOwnsQuery(normalized, location.search) ? redirect : redirect + location.search, { replace: true });
    }
  }, [location.pathname, location.search, navigate, canManageMembers]);

  // ── Scroll position per history entry ─────────────────────────────
  // A new screen opens at its top; Back and Forward return to where the
  // reader was. Without this a screen opened at the previous one's scroll
  // position, its header and alerts already off-screen. The browser's own
  // restoration is off: it runs before the lazy tab has any height.
  const navigationType = useNavigationType();
  const scrollByEntryRef = useRef(new Map<string, number>());
  const scrollEntryRef = useRef(location.key);
  const scrollPathRef = useRef(screenKey);
  useEffect(() => {
    const history = window.history;
    if (!history || !('scrollRestoration' in history)) return;
    const previous = history.scrollRestoration;
    history.scrollRestoration = 'manual';
    return () => { history.scrollRestoration = previous; };
  }, []);
  useEffect(() => {
    const remember = () => { scrollByEntryRef.current.set(scrollEntryRef.current, window.scrollY); };
    window.addEventListener('scroll', remember, { passive: true });
    return () => window.removeEventListener('scroll', remember);
  }, []);
  useLayoutEffect(() => {
    const previousEntry = scrollEntryRef.current;
    scrollEntryRef.current = location.key;
    const pathChanged = scrollPathRef.current !== screenKey;
    scrollPathRef.current = screenKey;
    if (!pathChanged) {
      // Only the query changed (the filters follow the URL): same place.
      if (previousEntry !== location.key) scrollByEntryRef.current.set(location.key, window.scrollY);
      return;
    }
    if (typeof window.scrollTo !== 'function') return;
    if (navigationType !== 'POP') {
      window.scrollTo(0, 0);
      return;
    }
    // Back/Forward: the screen may still be loading, so hold the saved
    // position for 1.5s, unless the reader starts scrolling first. Reaching it
    // once is not enough: chrome that mounts later (the sub-tab strip) makes
    // Chrome's scroll anchoring push the page down by its height.
    const target = scrollByEntryRef.current.get(location.key) ?? 0;
    const until = Date.now() + 1500;
    let frame = 0;
    const stop = () => { if (frame) cancelAnimationFrame(frame); frame = 0; };
    const attempt = () => {
      if (Math.abs(window.scrollY - target) > 2) window.scrollTo(0, target);
      frame = Date.now() < until ? requestAnimationFrame(attempt) : 0;
    };
    attempt();
    window.addEventListener('pointerdown', stop, { passive: true, once: true });
    window.addEventListener('touchstart', stop, { passive: true, once: true });
    window.addEventListener('wheel', stop, { passive: true, once: true });
    window.addEventListener('keydown', stop, { once: true });
    return () => {
      stop();
      window.removeEventListener('pointerdown', stop);
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('wheel', stop);
      window.removeEventListener('keydown', stop);
    };
  }, [location.key, location.pathname, screenKey, navigationType]);

  // Whether a settings page has been open this session: the Settings button
  // then returns to it instead of the role's landing page.
  const settingsVisitedRef = useRef(false);
  useEffect(() => {
    const normalized = normalizePathname(location.pathname);
    if (normalized !== '/settings' && normalized.startsWith('/settings')) settingsVisitedRef.current = true;
  }, [location.pathname]);

  // Sync URL -> activeTab/subviews (deep-link correctness)
  useEffect(() => {
    if (normalizePathname(location.pathname) === DATA_IMPORT_PATH) {
      setActiveTab('settings');
      setSettingsSubView('data-import');
      return;
    }
    const { tab, reqId } = parseUrl(location.pathname, location.search);

    // Feature flag guard: redirect to /plan/capacity when on-track flag is off
    if (tab === 'on-track-plan' && !state.dataStore.config.featureFlags?.onTrackPlanV1) {
      navigate('/plan/capacity', { replace: true });
      return;
    }

    const topLevel = tabTypeToTopLevel(tab);
    setActiveTab(topLevel);

    const diag = tabTypeToDiagnoseSubView(tab);
    if (diag) setDiagnoseSubView(diag);

    const plan = tabTypeToPlanSubView(tab);
    if (plan) setPlanSubView(plan);

    const settings = tabTypeToSettingsSubView(tab);
    if (settings) setSettingsSubView(settings);

    if (tab === 'on-track-plan' && reqId) {
      setPlanReqId(reqId);
    }
  }, [location.pathname, location.search, navigate, state.dataStore.config.featureFlags?.onTrackPlanV1]);

  // The Recruiter page's address picks the person (/diagnose/recruiter/<id>);
  // landing on the team address lets go of the pick, never rewrites it back.
  useRecruiterAddress(state.selectedRecruiterId, selectRecruiter, state.datasetEpoch);

  // Choosing the page already on screen replaces its history entry instead of
  // adding a second one, so Back leaves the page in one press. A link to the
  // same page with different params (another recruiter) is still a step.
  const navigateFromNav = (to: string) => {
    const [path, query = ''] = to.split('#')[0].split('?');
    const samePage = normalizePathname(path) === normalizePathname(location.pathname)
      && (query === '' || `?${query}` === location.search);
    // A sidebar, finder or strip click marked how it moves; this is where it goes,
    // unless the page and its ?view= stay as they are (no new tab_view follows).
    if (samePage && navKeepsTabView(to, location.pathname, location.search)) clearNavVia(); else bindNavVia(to);
    navigate(to, samePage ? { replace: true } : undefined);
  };

  // The path, with what the params carry (a recruiter id, Sourcers' Outreach view), is routes' rule.
  const navigateToTabType = (tab: TabType, params?: Record<string, string>) => {
    // The sidebar's Recruiter entry is the team page: a person chosen earlier
    // is let go, so the entry never stays stuck on one recruiter.
    if (tab === 'recruiter' && !params?.recruiterId && !params?.recruiter_id && !params?.id) selectRecruiter(null);
    navigateFromNav(getNavigationPath(tab, params));
  };

  // Navigation handler used by CTAs / deep links (supports legacy v1 tab names)
  const handleNavigateToTab = (tab: string, params?: Record<string, string>) => {
    // Top-level tabs (sidebar)
    if (tab === 'command-center' || tab === 'ask-platovue' || tab === 'diagnose' || tab === 'plan' || tab === 'settings') {
      // Support passing a leaf subview via params (used by Ask/command-center deep links)
      const subview = params?.subview;
      if (tab === 'diagnose' && subview && isDiagnoseSubView(subview)) {
        setActiveTab('diagnose');
        setDiagnoseSubView(subview);
        navigateToTabType(diagnoseSubViewToTabType(subview), params);
        return;
      }
      if (tab === 'plan' && subview && isPlanSubView(subview)) {
        setActiveTab('plan');
        setPlanSubView(subview);
        navigateToTabType(planSubViewToTabType(subview), params);
        return;
      }
      if (tab === 'settings' && subview && isSettingsSubView(subview)) {
        setActiveTab('settings');
        setSettingsSubView(subview);
        if (subview === 'data-import') navigateFromNav(DATA_IMPORT_PATH);
        else navigateToTabType(settingsSubViewToTabType(subview), params);
        return;
      }

      handleTopLevelTabChange(tab as TabId);
      return;
    }

    if (tab === 'data-import') {
      setActiveTab('settings');
      setSettingsSubView('data-import');
      navigateFromNav(DATA_IMPORT_PATH);
      return;
    }

    // Sidebar sub-tabs may pass PlanSubView IDs (e.g. 'on-track') that
    // aren't valid TabTypes. Convert them before the leaf-tab lookup.
    if (isPlanSubView(tab)) {
      setActiveTab('plan');
      setPlanSubView(tab as PlanSubView);
      navigateToTabType(planSubViewToTabType(tab as PlanSubView), params);
      return;
    }

    const normalized: string = tab;

    // Leaf tabs from V1/V2 deep links
    const asTabType = normalized as TabType;

    // Update local subview state for smoother transitions (URL effect will also enforce this)
    const topLevel = tabTypeToTopLevel(asTabType);
    setActiveTab(topLevel);

    const diag = tabTypeToDiagnoseSubView(asTabType);
    if (diag) setDiagnoseSubView(diag);

    const plan = tabTypeToPlanSubView(asTabType);
    if (plan) setPlanSubView(plan);

    const settings = tabTypeToSettingsSubView(asTabType);
    if (settings) setSettingsSubView(settings);

    navigateToTabType(asTabType, params);
  };

  const handleTopLevelTabChange = (tab: TabId) => {
    performance.mark?.('platovue-tab-switch-start');
    setActiveTab(tab);

    switch (tab) {
      case 'open-req-status':
        navigateFromNav('/open-req-status');
        return;
      case 'leader-view':
        navigateFromNav('/leader');
        return;
      case 'pipeline-review':
        navigateFromNav('/pipeline-review');
        return;
      case 'benchmarks':
        navigateFromNav('/benchmarks');
        return;
      case 'organizations':
        navigateFromNav('/organizations');
        return;
      case 'help':
        navigateFromNav('/help');
        return;
      case 'command-center':
        // On a phone `/` is the phone home; Command Center itself lives at /command-center.
        navigateFromNav(isMobile ? '/command-center' : '/');
        return;
      case 'ask-platovue':
        navigateFromNav('/ask');
        return;
      case 'diagnose': {
        // The page last open, unless it is closed to this member now: then their first report.
        const access = effectiveAccess(state.memberAccess, !!canManageMembers);
        if (!canOpenPage(access, `diagnose:${diagnoseSubView}`)) {
          const first = DIAGNOSE_NAV_IDS.find(id => canOpenPage(access, id));
          if (first) { navigateFromNav(getPathFromTab(parseNavId(first).id as TabType)); return; }
        }
        navigateFromNav(getPathFromTab(diagnoseSubViewToTabType(diagnoseSubView)));
        return;
      }
      case 'plan': {
        const access = effectiveAccess(state.memberAccess, !!canManageMembers);
        if (!canOpenPage(access, `plan:${planSubViewToSubTabId(planSubView)}`)) {
          const first = (NAV_CATALOG.groups['group:plan'] ?? []).find(id => canOpenPage(access, id));
          if (first) { const id = parseNavId(first).id; navigateFromNav(getPathFromTab((id === 'on-track' ? 'on-track-plan' : id) as TabType)); return; }
        }
        navigateFromNav(getPathFromTab(planSubViewToTabType(planSubView)));
        return;
      }
      case 'settings': {
        // The Settings button returns to the settings page last open this
        // session; before any, it opens the first page this person may use
        // (Import for an admin, Data masking for a member), the same one a
        // bare /settings leads to.
        const landing = settingsVisitedRef.current && canOpenSettingsView(settingsSubView, !!canManageMembers)
          ? settingsSubView
          : settingsLandingFor(!!canManageMembers);
        navigateFromNav(settingsPath(landing));
        return;
      }
      default:
        navigateFromNav('/');
    }
  };

  const handleDiagnoseSubViewChange = (subView: DiagnoseSubView) => {
    setDiagnoseSubView(subView);
    navigateFromNav(getPathFromTab(diagnoseSubViewToTabType(subView)));
  };

  const handlePlanSubViewChange = (subView: PlanSubView) => {
    setPlanSubView(subView);
    navigateFromNav(getPathFromTab(planSubViewToTabType(subView)));
  };

  const handleSettingsSubViewChange = (subView: SettingsSubView) => {
    setSettingsSubView(subView);
    navigateFromNav(settingsPath(subView));
  };

  // Member access (Settings › Organization and access): the pages an admin
  // gave this member. Admins and unrestricted members have null: every page.
  // Until a member's access is read, no page opens (no flash of what a
  // restriction hides); the content area shows the loading view meanwhile.
  const accessPending = state.memberAccess === 'pending' && !canManageMembers;
  const accessFailed = state.memberAccess === 'error' && !canManageMembers;
  const memberAccess = effectiveAccess(state.memberAccess, !!canManageMembers);
  const screenNavId = navIdOfScreen(activeTab, diagnoseSubView, planSubView);
  // The phone home is its own screen: its numbers come from Command Center,
  // its lists from Open Req Status, and either is enough to open it.
  const commandCenterAllowed = canOpenPage(memberAccess, 'group:command-center');
  const phoneHomeAllowed = commandCenterAllowed || canOpenPage(memberAccess, 'tab:open-req-status');
  const screenAllowed = phoneSection ? phoneHomeAllowed : (!screenNavId || canOpenPage(memberAccess, screenNavId));
  // A page this person may open and the data supports: a folded page's switch lists only these.
  const pageOpen = (navId: string) => canOpenPage(memberAccess, navId) && !pageDataGap(navId, capabilities);
  // A page the loaded data cannot support: not listed, and said plainly when
  // reached by its address (services/dataCapabilities).
  const screenDataGap = screenNavId ? pageDataGap(screenNavId, capabilities) : null;
  const firstAllowedNavId = useMemo(() => {
    if (!memberAccess || memberAccess.pages === null) return null;
    const onTrack = !!state.dataStore.config.featureFlags?.onTrackPlanV1;
    // Pages in the sidebar's order; a section is not a page to land on.
    // A folded page's views each count, in switch order (pageFolds.ts), as before the fold.
    const ordered = NAV_CATALOG.top.flatMap(id => (isGroupId(id) ? [] : [id]).concat((NAV_CATALOG.groups[id] ?? []).flatMap(foldViewIds))).concat(DATA_HEALTH_NAV_ID);
    return ordered.find(id => canOpenPage(memberAccess, id) && (id !== 'plan:on-track' || onTrack)) ?? null;
  }, [memberAccess, state.dataStore.config.featureFlags?.onTrackPlanV1]);
  const openNavId = React.useCallback((navId: string) => {
    const { bucket, id } = parseNavId(navId);
    if (bucket === 'group') handleTopLevelTabChange(id as TabId);
    else if (bucket === 'tab') handleTopLevelTabChange(id as TabId);
    else if (bucket === 'plan') handleNavigateToTab((id === 'on-track' ? 'on-track-plan' : id) as TabType);
    else handleNavigateToTab(id as TabType);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the handlers are recreated each render
  }, [location.pathname]);
  // Landing on Command Center without access to it goes to the first page
  // this member may open, rather than a closed door.
  useEffect(() => {
    if (activeTab === 'command-center' && !screenAllowed && firstAllowedNavId) openNavId(firstAllowedNavId);
  }, [activeTab, screenAllowed, firstAllowedNavId, openNavId]);

  // The page finder's index: every page this person may open, by name and by
  // the question it answers; then roles, people, departments and teams by
  // name, each only where this person may open its page (entityFinderIndex).
  // Built once per access and loaded dataset, not on every render.
  const onTrackPlanOn = !!state.dataStore.config.featureFlags?.onTrackPlanV1;
  const finderIndex = useMemo(() => buildFinderIndex({
    canManage: !!canManageMembers,
    funnelReport: !!canManageMembers,
    isSuperAdmin: userRole === 'super_admin',
    isAvailable: (navId) => canOpenPage(memberAccess, navId) && !pageDataGap(navId, capabilities) && !(parseNavId(navId).bucket === 'plan' && parseNavId(navId).id === 'on-track' && !onTrackPlanOn),
    removed: navLayout.removed,
  }), [canManageMembers, userRole, memberAccess, capabilities, onTrackPlanOn, navLayout.removed]);
  const finderEntities = useEntityFinderIndex({
    open: finderOpen,
    orgId: currentOrg?.id,
    requisitions: state.dataStore.requisitions,
    users: state.dataStore.users,
    mask,
    lock: memberAccess?.lockedFilters ?? null,
    pages: {
      roles: pageOpen('tab:open-req-status'),
      recruiters: pageOpen('diagnose:recruiter'),
      hiringManagers: pageOpen('diagnose:hiring-managers'),
      leaderView: pageOpen('tab:leader-view'),
    },
  });

  // Interview recordings, read only for an admin in Settings (the only place
  // its connected state shows), so no other page starts the read.
  const recordingsSource = useInterviewRecordingsSource(!!canManageMembers && activeTab === 'settings');
  // Whether Greenhouse, Juicebox and the recording tool are connected, once
  // known: the Settings rail marks them, and so does the phone's Settings list.
  const settingsConnectors: SettingsConnectorState = {
    // Known once the gh_integrations check has answered.
    greenhouse: atsChecked ? hasAtsIntegration : null,
    juicebox: outreachSource.available ? (outreachSource.connection ? outreachSource.connection.connected : null) : null,
    interviewRecordings: recordingsSource.available ? (recordingsSource.connection ? recordingsSource.connection.connected : null) : null,
  };

  const renderTabContent = () => {
    if (accessPending) return <TabLoadingFallback />;
    if (accessFailed) {
      return (
        <EmptyStateV2
          tone="danger"
          title="We couldn't load what you can see"
          description="Your access could not be read, so no page is shown. Check your connection and try again."
          actions={<Button onClick={() => window.location.reload()}>Try again</Button>}
        />
      );
    }
    // A page an admin did not give this member: said plainly, with the way
    // to a page they can open. Command Center is not mounted for them.
    if (!screenAllowed) {
      return (
        <EmptyStateV2
          title="You don't have access to this page"
          description={screenNavId && filterBlindReason(screenNavId, memberAccess?.lockedFilters)
            ? 'This page shows the whole team, and an admin in your organization fixed filters for you, so it stays closed.'
            : 'An admin in your organization chose the pages you can open. Ask them if you need this one.'}
          actions={firstAllowedNavId ? <Button onClick={() => openNavId(firstAllowedNavId)}>Go to {describeNavEntry(firstAllowedNavId).label}</Button> : undefined}
        />
      );
    }
    if (screenDataGap) {
      return (
        <EmptyStateV2
          title={screenDataGap.title}
          description={screenDataGap.description}
          actions={<Button onClick={() => handleTopLevelTabChange('command-center')}>Go to Command Center</Button>}
        />
      );
    }
    // Command Center is kept mounted (hidden when inactive) to preserve
    // expensive useMemo caches (~300ms of index + metrics computation).
    // Other tabs mount/unmount normally.
    let otherContent: ReactNode = null;
    if (activeTab !== 'command-center') {
      switch (activeTab) {
        case 'open-req-status': {
          // /open-req-status/<reqId> is one role's page; the sidebar keeps Open Req Status lit.
          const roleId = roleIdFromPath(location.pathname);
          otherContent = roleId
            ? <OpenReqRolePage key={`${currentOrg?.id || 'no-workspace'}:${roleId}`} reqId={roleId} atsSynced={atsChecked ? hasAtsIntegration : null} />
            : <OpenReqStatus key={currentOrg?.id || 'no-workspace'} />;
          break;
        }
        case 'leader-view':
          otherContent = <LeaderViewV2 key={currentOrg?.id || 'no-workspace'} />;
          break;
        case 'candidate': {
          // /candidates/<id> is one application's page; an id that may not travel in an address names none.
          const candidateId = candidateIdFromPath(location.pathname);
          otherContent = <CandidatePage key={`${currentOrg?.id || 'no-workspace'}:${candidateId ?? ''}`} candidateId={candidateId} />;
          break;
        }
        case 'benchmarks':
          otherContent = <BenchmarksInternalV2 key={currentOrg?.id || 'no-workspace'} />;
          break;
        case 'organizations':
          otherContent = <OrganizationsInternalV2 key={currentOrg?.id || 'no-workspace'} />;
          break;
        case 'help':
          otherContent = <HelpCenterV2 />;
          break;
        case 'pipeline-review':
          otherContent = <PipelineReviewV2 key={currentOrg?.id || 'no-workspace'} />;
          break;
        case 'ask-platovue':
          otherContent = <AskPlatoVueV2 onNavigateToTab={handleNavigateToTab} />;
          break;
        case 'diagnose': {
          // /diagnose/hiring-managers/<id> is one hiring manager's page; the sidebar keeps Hiring managers lit.
          const hmId = hiringManagerIdFromPath(location.pathname);
          if (hmId) {
            otherContent = <HiringManagerPage key={`${currentOrg?.id || 'no-workspace'}:${hmId}`} hmId={hmId} />;
            break;
          }
          otherContent = (
            <DiagnoseTabV2
              defaultSubView={diagnoseSubView}
              onSubViewChange={handleDiagnoseSubViewChange}
              atsSynced={atsChecked ? hasAtsIntegration : null}
              pageOpen={pageOpen}
            />
          );
          break;
        }
        case 'plan':
          otherContent = (
            <SubViewHeaderNoticeContext.Provider value={planFilterNotice}>
              <PlanTabV2
                defaultSubView={planSubView}
                onSubViewChange={handlePlanSubViewChange}
                initialReqId={planReqId}
              />
            </SubViewHeaderNoticeContext.Provider>
          );
          break;
        case 'settings':
          otherContent = (
            <SettingsTabV2
              defaultSubView={settingsSubView}
              onSubViewChange={handleSettingsSubViewChange}
              connectors={settingsConnectors}
            />
          );
          break;
      }
    }

    const commandCenter = (
      <SubViewHeaderNoticeContext.Provider value={activeTab === 'command-center' ? commandCenterWhereToStartSlot : null}>
        <TabErrorBoundary tabKey="command-center">
          <Suspense fallback={<TabLoadingFallback />}>
            <CommandCenterV2
              onNavigateToTab={handleNavigateToTab}
              isActive={activeTab === 'command-center'}
              atsConnected={hasAtsIntegration}
              scopeLabel={filterScopeLabel(state.filters, state.dataStore.users, hiringManagerSummary)}
              syncStatus={hasAtsIntegration ? syncStatus : undefined}
              loadError={state.error}
              onRetry={handleRefreshData}
              retrying={isRefreshing}
            />
          </Suspense>
        </TabErrorBoundary>
      </SubViewHeaderNoticeContext.Provider>
    );

    return (
      <>
        {/* The active page comes first in the document, so the first heading
            on every route is that route's own title; Command Center, kept
            mounted but hidden, follows (xcut-12). */}
        {otherContent && (
          <SubViewHeaderNoticeContext.Provider value={whereToStartSlot}>
            <TabErrorBoundary key={activeTab} tabKey={activeTab}>
              <Suspense fallback={<TabLoadingFallback />}>
                {otherContent}
              </Suspense>
            </TabErrorBoundary>
          </SubViewHeaderNoticeContext.Provider>
        )}
        {/* CC stays mounted to preserve useMemo caches (not for a member without it).
            On a phone, `/` is the phone's own home (PhoneHome) and Command
            Center mounts only at /command-center: one or the other, never
            both, and nothing hidden behind other pages. */}
        {isMobile ? (
          activeTab === 'command-center' && (phoneSection ? (phoneHomeAllowed && (
            <TabErrorBoundary tabKey="phone-home">
              <Suspense fallback={<TabLoadingFallback />}>
                <PhoneHome
                  onAsk={() => handleTopLevelTabChange('ask-platovue')}
                  loadError={state.error}
                  onRetry={handleRefreshData}
                  retrying={isRefreshing}
                  atsConnected={hasAtsIntegration}
                  syncStatus={hasAtsIntegration ? syncStatus : undefined}
                  onOpenGreenhouse={() => handleNavigateToTab('greenhouse-integration')}
                />
              </Suspense>
            </TabErrorBoundary>
          )) : commandCenterAllowed && commandCenter)
        ) : commandCenterAllowed && <div hidden={activeTab !== 'command-center'}>{commandCenter}</div>}
      </>
    );
  };

  // ATS org with nothing loaded yet: the first-run view. Rendered before the
  // loading branch so a load attempt does not unmount it (which reset its
  // auto-load guard and could loop on a failed or empty fetch).
  // The browser tab and history read the screen name, not the product
  // tagline. Above the early returns so the hook runs on every render.
  // First-load stage and landing splash: the splash plays once per page load,
  // and only when the loading stage was actually on screen (a snapshot paint
  // or a background refresh never shows it).
  const loadingStageShown = state.isLoading && !hasData;
  const loadStageSeenRef = useRef(false);
  const splashPlayedRef = useRef(false);
  const lastProgressRef = useRef(state.loadingProgress);
  if (state.loadingProgress) lastProgressRef.current = state.loadingProgress;
  const [splash, setSplash] = useState<{ rows: number; seconds: number } | null>(null);
  useEffect(() => {
    if (loadingStageShown) { loadStageSeenRef.current = true; return; }
    if (!hasData || !loadStageSeenRef.current || splashPlayedRef.current) return;
    splashPlayedRef.current = true;
    const last = lastProgressRef.current;
    const rows = last ? Object.values(last.tables).reduce((n, t) => n + t.rows, 0) : 0;
    if (rows > 0) setSplash({ rows, seconds: last ? (Date.now() - last.startedAt) / 1000 : 0 });
  }, [loadingStageShown, hasData]);
  const endSplash = React.useCallback(() => setSplash(null), []);

  const notFound = !isKnownAppPath(normalizePathname(location.pathname));
  const tabTitle = notFound ? 'Page not found' : phoneSection ? PHONE_SECTION_TITLE[phoneSection] : getScreenTitle(activeTab, diagnoseSubView, planSubView, settingsSubView);
  useEffect(() => {
    const previous = document.title;
    document.title = `${tabTitle} · PlatoVue`;
    return () => { document.title = previous; };
  }, [tabTitle]);

  // ── A new screen is announced and takes focus ─────────────────────
  // Changing screens swaps the page under a screen reader without a word,
  // and leaves focus on the tab that was tapped (at the bottom of a phone).
  // The live region names the new screen; focus moves to the page itself,
  // so the next swipe or Tab starts at its top. Focus another part of the
  // app moved on purpose (an input that focuses itself, an open dialog) is
  // left where it is.
  const titleRef = useRef(tabTitle);
  titleRef.current = tabTitle;
  const [routeAnnouncement, setRouteAnnouncement] = useState('');
  const announcedPathRef = useRef(screenKey);
  useEffect(() => {
    if (announcedPathRef.current === screenKey) return;
    announcedPathRef.current = screenKey;
    if (navigationType === 'REPLACE') return;
    const focusedAtNavigation = document.activeElement;
    // Late enough for the screen's own state (its title) to have settled and
    // for a closing sheet to hand focus back.
    const timer = window.setTimeout(() => {
      setRouteAnnouncement(titleRef.current);
      const focused = document.activeElement;
      if (document.querySelector('[aria-modal="true"]')) return;
      const onNavigation = !!focused?.closest('nav, [data-sidebar], [data-mobile-chrome]');
      if (focused && focused !== document.body && focused !== focusedAtNavigation && !onNavigation) return;
      document.getElementById('main-content')?.focus({ preventScroll: true });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [location.pathname, screenKey, navigationType]);

  // A page can ask for the master filters ("Choose a recruiter in Filters"):
  // window event 'platovue:open-filters' opens the sheet on a phone and
  // unfolds the panel at the top of the page on a desktop.
  useEffect(() => {
    const openFilters = () => {
      setMobileFiltersOpen(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    window.addEventListener('platovue:open-filters', openFilters);
    return () => window.removeEventListener('platovue:open-filters', openFilters);
  }, []);

  // The open flag means a sheet on a phone and the unfolded panel on a
  // desktop. Rotating across the breakpoint is not a request for either, so
  // a flip folds the filters away (the More sheet does the same, in sidebar.tsx).
  const layoutWasMobileRef = useRef(isMobile);
  useEffect(() => {
    if (layoutWasMobileRef.current === isMobile) return;
    layoutWasMobileRef.current = isMobile;
    setMobileFiltersOpen(false);
  }, [isMobile]);

  // The sticky master filter bar's height as --filter-bar-h on the root, so a
  // page's own sticky header can sit under it instead of behind it. 0px when
  // no bar is pinned (a phone, Settings, most of Plan, or the bar unfolded).
  const [stickyFilterBar, setStickyFilterBar] = useState<HTMLDivElement | null>(null);
  useEffect(() => {
    const root = document.documentElement;
    if (!stickyFilterBar) {
      root.style.setProperty('--filter-bar-h', '0px');
      return () => { root.style.removeProperty('--filter-bar-h'); };
    }
    const measure = () => root.style.setProperty('--filter-bar-h', `${Math.round(stickyFilterBar.getBoundingClientRect().height)}px`);
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(stickyFilterBar);
    return () => {
      observer?.disconnect();
      root.style.removeProperty('--filter-bar-h');
    };
  }, [stickyFilterBar]);

  // Re-tapping the tab you are on: from a page inside Reports or Plan, back to
  // the section's first page (as iOS and Android tab bars pop to the root);
  // already there, back to the top.

  const firstRun = firstRunScreen({
    hasData,
    hasAtsIntegration,
    syncConnected: syncStatus.connected,
    firstSyncPending,
    hasOrg: !!currentOrg?.id,
    initialLoadSettled,
    onSettings: activeTab === 'settings' || normalizePathname(location.pathname).startsWith('/settings'),
  });

  // The one-time "Where to start" card: due once this person has seen the
  // first-run screen, shown once data has arrived, until they dismiss it.
  // Only a settled first load counts: an org with data passes through an
  // empty first paint on its way in.
  // The uploader counts only once this org's Greenhouse check has answered:
  // until then a connected org reads as "uploader" for a moment.
  const sawFirstRun = firstRun !== null && (firstRun !== 'uploader' || atsChecked)
    && !hasData && initialLoadSettled && !state.isLoading && !!currentOrg?.id;
  const whereToStart = useWhereToStart(user?.id, currentOrg?.id, sawFirstRun, hasData);
  // The card sits under the page's own header (SubViewHeader renders the shell's
  // notice after the title row), on report pages
  // only: never on Settings, Help or Ask.
  const whereToStartPage = activeTab === 'command-center' || activeTab === 'diagnose' || activeTab === 'open-req-status' || activeTab === 'leader-view';

  if (firstRun === 'greenhouse-sync' && currentOrg?.id) {
    return (
      <GreenhouseOnboardingScreen
        sync={syncStatus}
        orgId={currentOrg.id}
        onLoadData={handleRefreshData}
        loading={isRefreshing || state.isLoading}
        loadingStatus={state.loadingStatus}
        loadError={state.error}
        onOpenSettings={() => handleNavigateToTab('greenhouse-integration')}
        header={<AppShellHeader theme={theme} onToggleTheme={toggleTheme} onSignOut={signOut} />}
        autoStart={firstSyncPending}
        connectWarning={firstSyncPending ? ghFirstSync?.warning ?? null : null}
      />
    );
  }

  // If loading data (no data yet), show loading indicator
  if (state.isLoading && !hasData) {
    return (
      <DataLoadingScreen
        progress={state.loadingProgress}
        statusText={state.loadingStatus || (hasAtsIntegration ? 'Loading your Greenhouse data…' : 'Loading your data…')}
        header={<AppShellHeader theme={theme} onToggleTheme={toggleTheme} onSignOut={signOut} />}
      />
    );
  }

  // If no data AND no ATS connected, drop straight into the CSV uploader —
  // that's a fresh-org / CSV-only path and the full-screen importer is the
  // right call. It carries a Connect Greenhouse card, and Settings stays
  // reachable (firstRunScreen) so a new org can connect there.
  //
  // If no data BUT an ATS IS connected, the user almost certainly wants the
  // sidebar so they can navigate to Settings → Greenhouse and
  // restart the backfill (we got "trapped at CSV upload after a hard refresh"
  // feedback when this gate was unconditional). Fall through to the regular
  // V2 layout below — every tab already has an empty-state path.
  if (firstRun === 'uploader') {
    return (
      <div className="min-h-screen bg-background">
        {/* V0 Header for upload state */}
        <AppShellHeader theme={theme} onToggleTheme={toggleTheme} onSignOut={signOut}>
          {/* AI Status Indicator - disabled before data load. Matches the
              sidebar's off-state treatment. */}
          <span
            className="inline-flex items-center gap-1.5 min-h-[44px] px-2.5 rounded-lg text-xs font-medium text-muted-foreground cursor-not-allowed"
            title="Load data to configure AI"
          >
            <Sparkles className="w-4 h-4" />
            <span className="hidden sm:inline">AI Off</span>
          </span>
        </AppShellHeader>
        <main className="flex-1">
          <CSVUpload
            onUpload={importCSVs}
            isLoading={state.isLoading}
            onConnectGreenhouse={() => handleNavigateToTab('greenhouse-integration')}
          />
        </main>
      </div>
    );
  }

  // The filter bar is meaningless on Settings and on most of Plan.
  // The pipeline review covers fixed groups; the master filters do not apply there.
  const showFilterBar = activeTab !== 'settings' && activeTab !== 'pipeline-review' && activeTab !== 'benchmarks' && activeTab !== 'organizations' && activeTab !== 'help' && (activeTab !== 'plan' || planSubView === 'on-track');

  // Only the Plan sub-views the org has switched on, in the person's order,
  // without the ones they removed from the sidebar.
  // The page on screen always stays in its strip, even when it was removed
  // from the sidebar (it is still reachable, so it must still show where it is).
  const withCurrent = (ids: string[], current: string | undefined) => (current && !ids.includes(current) ? [...ids, current] : ids);
  const mobilePlanSubItems = withCurrent(bucketOrder(navLayout, 'plan'), activeTab === 'plan' ? planSubViewToSubTabId(planSubView) : undefined)
    .map((id) => planSubItems.find((item) => item.id === id))
    .filter((item): item is (typeof planSubItems)[number] => !!item && (!('featureFlag' in item) || !!state.dataStore.config.featureFlags?.[item.featureFlag as 'onTrackPlanV1']) && canOpenPage(memberAccess, `plan:${item.id}`) && !pageDataGap(`plan:${item.id}`, capabilities))
    .map(({ id, label }) => ({ id, label, description: pageQuestion(`plan:${id}`) ?? undefined }));
  // The sidebar section a page sits in, as this person arranged it: the phone's list names it above the section's first page.
  const sectionLabelOf = (navId: string) => {
    const section = Object.keys(navLayout.groups).find(g => navLayout.groups[g].includes(navId));
    return section ? describeNavEntry(section).label : undefined;
  };
  // Data health sits by Settings and Help on the desktop; on the phone it ends the Reports strip.
  // A folded page is one item, open while any of its views is, and lands on the first of them (pageFolds.ts).
  const reportPageOf = (sub: string) => (sub === 'hm-friction' ? 'hiring-managers' : parseNavId(foldPageOf(`diagnose:${sub}`)).id);
  const mobileReportItems = withCurrent([...bucketOrder(navLayout, 'diagnose'), 'data-health'], activeTab === 'diagnose' ? reportPageOf(diagnoseSubView) : undefined)
    .map((id) => diagnoseSubItems.find((item) => item.id === id))
    .filter((item): item is (typeof diagnoseSubItems)[number] => !!item && !!foldLanding(`diagnose:${item.id}`, pageOpen))
    .map(({ id, label }) => {
      // A folded page's item reads as the view it opens for this person (pageFolds.ts).
      const shown = foldLanding(`diagnose:${id}`, pageOpen) ?? `diagnose:${id}`;
      return { id, label: shown === `diagnose:${id}` ? label : describeNavEntry(shown).label, description: pageQuestion(shown) ?? undefined, group: sectionLabelOf(`diagnose:${id}`) };
    });
  // Settings' strip lists what its rail lists, in the rail's order and groups:
  // a member sees only their own pages, and Interview steps needs interviews.
  // A member who reached an admin page by its address is not given it here.
  const mobileSettingsItems = settingsSubTabs(!!canManageMembers, dataCapabilities?.interviews ?? true, settingsConnectors);

  // The finder's results open through the sidebar's own calls.
  const goToFinderTarget = (target: FinderTarget) => {
    switch (target.kind) {
      case 'tab':
        handleTopLevelTabChange(target.tab as TabId);
        return;
      case 'page':
        handleNavigateToTab(target.id);
        return;
      case 'settings':
        handleNavigateToTab('settings', { subview: target.id });
        return;
      case 'path':
        navigateFromNav(target.path);
        return;
      default:
    }
  };

  const currentScreenTitle = tabTitle;

  // Plan pages other than On-Track hide the filter bar and plan for the whole
  // team. When filters set on another page are on, say they do not apply here.
  const filterDimensionCount = (['recruiterIds', 'functions', 'businessUnits', 'costCenters', 'jobFamilies', 'levels', 'regions'] as const)
    .reduce((sum, key) => sum + (state.filters[key]?.length ?? 0), 0)
    + (state.filters.hiringManagerIds?.length ? 1 : 0);
  const planIgnoresFilters = activeTab === 'plan' && planSubView !== 'on-track' && filterDimensionCount > 0;
  // The Source master filter is applied where the data is loaded, so Plan pages
  // still count only those channels' candidates; say so (plan-01).
  const planSources = activeTab === 'plan' && planSubView !== 'on-track' ? (state.filters.sources ?? []) : [];
  const hiringManagerIds = state.filters.hiringManagerIds ?? [];
  const planFilterSummary = planIgnoresFilters
    ? filterScopeLabel(
      { ...state.filters, sources: undefined },
      state.dataStore.users.map(u => ({ user_id: u.user_id, name: mask(u.name, 'name') })),
      !hiringManagerIds.length
        ? null
        : hiringManagerSummary ?? (hiringManagerIds.length === 1
          ? mask(state.dataStore.users.find(u => u.user_id === hiringManagerIds[0])?.name || hiringManagerIds[0], 'name')
          : `${hiringManagerIds.length} hiring managers`),
    )
    : null;
  const planScopeNotice = planIgnoresFilters ? (
    <Notice
      compact
      role="none"
      className="sm:items-center"
      action={(
        <Button
          variant="link"
          size="sm"
          onClick={() => updateFilters({ recruiterIds: undefined, functions: undefined, businessUnits: undefined, costCenters: undefined, jobFamilies: undefined, levels: undefined, regions: undefined, hiringManagerIds: undefined })}
        >
          Clear filters
        </Button>
      )}
    >
      Whole team. The filters set on other pages{planFilterSummary ? ` (${planFilterSummary})` : ''} do not apply here.
    </Notice>
  ) : null;
  const planSourcesNotice = planSources.length > 0 ? (
    <Notice
      compact
      role="none"
      className="sm:items-center"
      action={<Button variant="link" size="sm" onClick={() => updateFilters({ sources: undefined })}>Clear</Button>}
    >
      Only candidates from {planSources.length <= 2 ? planSources.join(' and ') : `${planSources[0]} and ${planSources.length - 1} more`} are counted.
    </Notice>
  ) : null;
  const planFilterNotice = planScopeNotice || planSourcesNotice ? <div className="space-y-2">{planScopeNotice}{planSourcesNotice}</div> : null;

  const whereToStartCard = <WhereToStartCard hidden={!!memberAccess} onGo={goToFinderTarget} onOpenFinder={() => setFinderOpen(true)} onDismiss={whereToStart.dismiss} />;
  const whereToStartSlot = whereToStart.show && whereToStartPage ? whereToStartCard : null;
  // The Command Center's card leads with the first visit's roles, on a desktop
  // only (the phone's Today already lists them). Only there: the card on
  // Diagnose, Open req status and Leader View stays as it was, so the Open Req
  // build behind the roles runs on no other page. A member an admin restricted
  // never sees the card (hidden above), so never the roles either.
  const commandCenterWhereToStartSlot = whereToStart.show && !isMobile && !memberAccess ? (
    <WhereToStartCard
      onGo={goToFinderTarget}
      onOpenFinder={() => setFinderOpen(true)}
      onDismiss={whereToStart.dismiss}
      roles={(
        <Suspense fallback={null}>
          <FirstVisitRoles
            userId={user?.id}
            orgId={currentOrg?.id}
            // Without a database client there is no Greenhouse to ask about (the local harness build).
            checking={!!supabase && !atsChecked}
            source={hasAtsIntegration ? 'gh' : state.dataStore.importSource === 'demo' ? 'demo' : 'csv'}
            sync={hasAtsIntegration ? syncStatus : null}
            loadedAt={state.dataStore.lastImportAt}
            onRolePage={reqId => { goToFinderTarget({ kind: 'path', path: rolePath(reqId) }); whereToStart.dismiss(); }}
          />
        </Suspense>
      )}
    />
  ) : whereToStartSlot;

  // One filter bar: in the phone's app bar as a summary chip and a sheet, or
  // above the page on a desktop. Mounted once so the two never disagree.
  const filterBar = showFilterBar && !notFound ? (
    <WorkspaceFilterBar
      filters={state.filters}
      requisitions={state.dataStore.requisitions}
      candidates={(hiringDataStore ?? rawDataStore).candidates}
      users={state.dataStore.users}
      onChange={updateFilters}
      dataDateRange={activeTab === 'open-req-status' || activeTab === 'leader-view' ? undefined : state.overview?.dataDateRange}
      currentInventory={activeTab === 'open-req-status' || activeTab === 'leader-view'}
      windowLabel={activeTab === 'diagnose' && diagnoseSubView === 'interview-calendar' ? calendarWindowLabel(location.search, new Date()) : undefined}
      expanded={mobileFiltersOpen}
      onExpandedChange={setMobileFiltersOpen}
      onHiringManagerSummary={setHiringManagerSummary}
    />
  ) : null;

  // A link to a page that does not exist says so, and offers the section's
  // first page (or Command Center), instead of quietly showing Command Center.
  const notFoundTarget = BUCKET_DEFAULTS[`/${normalizePathname(location.pathname).split('/')[1] ?? ''}`] ?? '/';
  const notFoundTargetTab = getTabFromPath(notFoundTarget);
  // On a phone `/` is Today, not Command Center.
  const notFoundTargetTitle = isMobile && notFoundTarget === '/' ? PHONE_SECTION_TITLE.today : getScreenTitle(
    tabTypeToTopLevel(notFoundTargetTab),
    tabTypeToDiagnoseSubView(notFoundTargetTab) ?? 'overview',
    tabTypeToPlanSubView(notFoundTargetTab) ?? 'capacity',
    tabTypeToSettingsSubView(notFoundTargetTab) ?? 'sla-settings',
  );

  // Compute current activeSubTab for sidebar highlighting
  const getActiveSubTab = (): string | undefined => {
    switch (activeTab) {
      case 'diagnose':
        // HM friction is a view of Hiring managers; a folded page's views light its row (pageFolds.ts).
        return diagnoseSubView === 'hm-friction' ? 'hiring-managers' : parseNavId(foldPageOf(`diagnose:${diagnoseSubView}`)).id;
      case 'plan':
        // Map internal plan subviews to URL-style names.
        if (planSubView === 'scenarios') return 'scenarios';
        if (planSubView === 'on-track') return 'on-track';
        return planSubView;
      case 'settings':
        return settingsSubView;
      default:
        return undefined;
    }
  };

  return (
    <SidebarProvider defaultOpen={initialSidebarOpen}>
      {/* The assistant wraps the sidebar too: its "Explain this page" row opens the page's drawer. */}
      <SoWhatProvider aiConfig={aiConfig ?? null} isAiEnabled={isAiEnabled}>
      {splash && <LoadCompleteSplash rows={splash.rows} seconds={splash.seconds} onDone={endSplash} />}
      {/* Names each new screen for a screen reader (see the route effect). */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">{routeAnnouncement}</div>
      {/* Keyboard users jump past the sidebar; visible only while focused. */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-card focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-lg focus:ring-2 focus:ring-ring"
      >
        Skip to content
      </a>
      <AppSidebar
        activeTab={activeTab}
        onTabChange={handleTopLevelTabChange}
        onNavigateToSubTab={handleNavigateToTab}
        activeSubTab={getActiveSubTab()}
        userEmail={user?.email}
        onSignOut={signOut}
        organizations={(user?.memberships ?? []).map(m => ({ id: m.organization_id, name: m.organization?.name ?? m.organization_id, role: m.role }))}
        currentOrganizationId={currentOrg?.id ?? null}
        onSwitchOrganization={switchOrganization}
        isOrgAdmin={canManageMembers}
        isSuperAdmin={userRole === 'super_admin'}
        dataStats={{
          // Every loaded row, review queues included: the data footprint.
          candidateCount: rawDataStore.candidates.length,
          reqCount: rawDataStore.requisitions.length,
          dataThrough,
          loadedAt: state.dataStore.lastImportAt,
          // The first whole day loaded: the date the filter bar names too.
          since: dataWindowStart(state.dataStore.config.dataWindowDays),
          isExample: state.dataStore.importSource === 'demo',
        }}
        syncStatus={hasAtsIntegration ? syncStatus : undefined}
        freshness={hasAtsIntegration ? state.freshness : undefined}
        onRefreshData={handleRefreshData}
        isRefreshing={isRefreshing}
        onNavigateToDataImport={() => {
          setActiveTab('settings');
          setSettingsSubView('data-import');
          navigateFromNav(DATA_IMPORT_PATH);
        }}
        onOpenSyncSettings={() => handleNavigateToTab('greenhouse-integration')}
        isAiEnabled={isAiEnabled}
        aiProvider={aiConfig?.provider}
        onAiSettingsClick={() => {
          setActiveTab('settings');
          setSettingsSubView('ai-settings');
          navigateFromNav('/settings/ai');
        }}
        onAiToggle={toggleAiEnabled}
        hasBYOK={aiConfig !== null && aiConfig.apiKey.length > 0}
        juiceboxStatus={juiceboxStatus}
        onOpenJuicebox={() => handleNavigateToTab('juicebox-integration')}
        onOpenFinder={() => setFinderOpen(true)}
        currentPageName={tabTitle}
        phoneHome={!!phoneSection}
      />
      <PageFinder open={finderOpen} onClose={() => setFinderOpen(false)} index={finderIndex} entities={finderEntities} onGo={goToFinderTarget} />
      <SidebarInset className="app-workspace">
        {/* One evidence drawer for the page and for the Ask PlatoVue drawer: numbers in an answer open their rows in it. */}
        <EvidenceProvider pageName={tabTitle}>
        {/* Any person's name, on any page or drawer: hover it for who they report to. */}
        <ReportingLineLayer>
        {/* The phone's top chrome — desktop uses the rail. One compact app bar
            (the screen's name, and the filter summary that opens the filter
            sheet) over the sub-tab strip inside Diagnose, Plan and Settings. Scrolling
            down slides the app bar away; the strip stays. Every other screen
            is one tap away in the tab bar's More. */}
        <MobileTopChrome
          title={currentScreenTitle}
          titleBadge={activeTab === 'plan' && !notFound ? <Badge tone="info" className="shrink-0" title="Plan features are in beta: expect rough edges">Beta</Badge> : undefined}
          trailing={(
            <>
              {hasData && <SoWhatButton hidden={activeTab === 'ask-platovue' || accessPending || accessFailed} />}
              {isMobile ? filterBar : null}
            </>
          )}
          autoHide={activeTab !== 'ask-platovue'}
          resetKey={screenKey}
          onOpenFinder={() => setFinderOpen(true)}
        >
          {activeTab === 'diagnose' && !notFound && (
            <MobileSubTabStrip
              ariaLabel="Report sections"
              items={mobileReportItems}
              activeId={reportPageOf(diagnoseSubView)}
              onSelect={(id) => handleNavigateToTab(parseNavId(foldLanding(`diagnose:${id}`, pageOpen) ?? `diagnose:${id}`).id)}
              pickerTitle="Reports"
            />
          )}
          {activeTab === 'plan' && !notFound && (
            <MobileSubTabStrip
              ariaLabel="Plan sections"
              items={mobilePlanSubItems}
              activeId={planSubViewToSubTabId(planSubView)}
              onSelect={(id) => handleNavigateToTab(id)}
              pickerTitle="Plan"
            />
          )}
          {activeTab === 'settings' && !notFound && (
            <MobileSubTabStrip
              ariaLabel="Settings sections"
              items={mobileSettingsItems}
              activeId={settingsSubView}
              onSelect={(id) => handleSettingsSubViewChange(id as SettingsSubView)}
              pickerTitle="Settings"
            />
          )}
        </MobileTopChrome>

        {/* Open invitations for a signed-in member (none for most people). */}
        <PendingInviteNotice />
        {/* Interview steps an admin has not mapped yet (admins only). */}
        <InterviewStepsNotice />

        {/* Global Filter Bar on a desktop - hidden on Settings and Plan pages
            (except On-Track Plan). On a phone it lives in the app bar. */}
        {!isMobile && filterBar && (
          <div
            ref={mobileFiltersOpen ? undefined : setStickyFilterBar}
            className={
              mobileFiltersOpen
                ? 'px-4 md:px-6 pt-4'
                : // Collapsed: one row that stays put at the top as the page
                  // scrolls, so the window and filters the numbers cover
                  // never leave the screen. Sticky has to live here: inside
                  // the bar it would have nowhere to travel.
                  'sticky top-14 z-20 bg-background/90 backdrop-blur-xl md:top-0 md:bg-background/85 md:px-6 md:pt-4 md:pb-2'
            }
          >
            {/* The page's assistant lives in the sidebar ("Explain this page"), not on this row. */}
            <div className="min-w-0">{filterBar}</div>
          </div>
        )}

        {/* One quiet, app-wide "still working" signal. Renders nothing when
            nothing is registered — see hooks/useBusy. */}
        <BusyBar />

        {/* Main Content — the one page gutter for every tab. The bottom
            padding lets the last row scroll clear of the floating Ask button
            on a desktop and of the tab bar on a phone. */}
        <main id="main-content" tabIndex={-1} className="flex-1 p-4 md:p-6 pb-24 md:pb-24 outline-none">
          {notFound ? (
            <EmptyStateV2
              tone="warning"
              title="Page not found"
              description="This link does not match a page in PlatoVue. It may be out of date."
              actions={<Button variant="primary" onClick={() => navigate(notFoundTarget)}>Go to {notFoundTargetTitle}</Button>}
            />
          ) : renderTabContent()}
        </main>

        {/* The page's assistant drawer. The sidebar's "Explain this page" opens it
            (a phone's app bar carries the same control). */}
        {hasData && (
          <SoWhatPanel onNavigateToSettings={() => handleNavigateToTab('ai-settings')} onOpenTab={handleNavigateToTab} />
        )}

        <MobileTabBar
          activeTab={notFound ? null : phoneSection ?? 'more'}
          onTabChange={(section) => {
            performance.mark?.('platovue-tab-switch-start');
            setActiveTab('command-center');
            markNavVia('tab_bar', '/');
            // The master filters ride along, as they do on every page.
            navigate({ pathname: '/', search: phoneSectionSearch(applyFiltersToSearch('', state.filters), section) });
          }}
          autoHide={activeTab !== 'ask-platovue'}
          resetKey={screenKey}
          isAvailable={(section) => (section === 'today' ? phoneHomeAllowed : canOpenPage(memberAccess, 'tab:open-req-status'))}
        />
        </ReportingLineLayer>
        </EvidenceProvider>
      </SidebarInset>
      </SoWhatProvider>
    </SidebarProvider>
  );
}

export default AppLayoutV2;
