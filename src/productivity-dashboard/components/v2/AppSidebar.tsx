'use client';

import React from 'react';
import { LogoHero } from '../../../components/LogoHero';
import {
    LayoutDashboard,
    MessageSquare,
    CalendarClock,
    Settings,
    ChevronRight,
    ChevronsUpDown,
    MessagesSquare,
    Flag,
    LogOut,
    Sun,
    Moon,
    Database,
    // Sub-tab icons
    Activity,
    BarChart3,
    Users,
    Clock,
    UserCheck,
    AlertTriangle,
    Target,
    TrendingUp,
    Gauge,
    Scale,
    LineChart,
    FolderKanban,
    HeartPulse,
    Sparkles,
    Zap,
    PanelLeftClose,
    PanelLeft,
    ListChecks, UserSquare2,
    Handshake,
    Check,
    Search,
    CalendarDays,
    SlidersHorizontal,
    Archive,
    Building2,
    Swords,
    Workflow,
} from 'lucide-react';
import { Search as SearchIcon } from 'lucide-react';
import { CircleHelp, ArrowDown as ArrowDownIcon } from 'lucide-react';

import {
    Sidebar,
    SidebarContent,
    SidebarGroup,
    SidebarGroupAction,
    SidebarGroupContent,
    SidebarGroupLabel,
    SidebarHeader,
    SidebarMenu,
    SidebarMenuButton,
    SidebarMenuItem,
    SidebarMenuSub,
    SidebarMenuSubItem,
    SidebarMenuSubButton,
    SidebarRail,
} from '../../../components/ui/sidebar';
import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
} from '../../../components/ui/collapsible';
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
    DropdownMenuSeparator,
    DropdownMenuLabel,
} from '../../../components/ui/dropdown-menu';
import { Badge } from '../common/controls';
import { useTheme } from '../../../contexts/ThemeContext';
import { useSidebar } from '../../../components/ui/sidebar';
import { ExplainThisPageItem } from './ExplainThisPageItem';
import { useDashboard } from '../../hooks/useDashboardContext';

import type { AtsSyncStatus } from '../../hooks/useAtsSyncStatus';
import { SyncStatusStrip } from './SyncStatusStrip';
import { JuiceboxStatusLine, type JuiceboxStatusLineState } from './outreach/JuiceboxStatusLine';
import { OVERLAY_Z } from '../common/overlay';
import { useNavLayout } from '../../hooks/useNavLayout';
import { isDefaultNavLayout, parseNavId, resolveNav, type NavCatalog, type NavEntry } from '../../services/navLayout';
import { canOpenPage, effectiveAccess, isGrantablePage } from '../../services/memberAccessService';
import { ALL_CAPABILITIES, pageDataGap } from '../../services/dataCapabilities';
import { PAGE_FOLDS, foldLanding } from './pageFolds';
import type { NavItemMeta } from './NavCustomizer';
import { pageQuestion } from './pageMeta';
import { SidebarSectionFlyout, type FlyoutPage } from './SidebarSectionFlyout';
import { calendarDays } from '../../../shared/calendarDays';
import { markNavVia, type NavVia } from '../../services/tabViewPayload';

// The editor carries the drag library; it loads only when someone customizes.
const NavCustomizer = React.lazy(() => import('./NavCustomizer'));

/** `candidate` is one application's page (/candidates/<id>): no sidebar entry, so nothing in the sidebar lights for it. */
export type TabId = 'open-req-status' | 'leader-view' | 'pipeline-review' | 'benchmarks' | 'organizations' | 'help' | 'command-center' | 'ask-platovue' | 'diagnose' | 'plan' | 'settings' | 'candidate';

interface DataStats {
    candidateCount: number;
    reqCount: number;
    /**
     * Latest activity timestamp present in the loaded data (max event_at),
     * NOT when the browser loaded it. This is what "fresh" actually means
     * for an ATS-synced org: if the sync stalls, this date stops moving.
     */
    dataThrough: Date | null;
    /** When this browser loaded the current dataset. */
    loadedAt?: Date | null;
    /** Earliest date loaded when an admin has set a data window; null when everything is loaded. */
    since?: Date | null;
    /** The loaded data is the example (demo) dataset, not the organization's own. */
    isExample?: boolean;
}

interface AppSidebarProps {
    /** The page on screen, named in the Explain this page row's description. */
    currentPageName?: string | null;
    /** A phone's own home is on screen (`/` below 768px), so Command Center's entry is not the current page. */
    phoneHome?: boolean;
    activeTab: TabId;
    onTabChange: (tab: TabId) => void;
    onNavigateToSubTab?: (tab: string) => void;
    activeSubTab?: string;
    userEmail?: string;
    onSignOut?: () => void;
    /** Organizations the user belongs to; more than one shows a switcher. */
    organizations?: Array<{ id: string; name: string; role: string }>;
    currentOrganizationId?: string | null;
    onSwitchOrganization?: (orgId: string) => void;
    /** Org admins (and the platform super admin) configure the org; members use it. */
    isOrgAdmin?: boolean;
    /** Only a platform super admin sees Benchmarks (the cross-organization comparison). */
    isSuperAdmin?: boolean;
    dataStats?: DataStats;
    onNavigateToDataImport?: () => void;
    /** Opens Settings → Greenhouse (ATS orgs). */
    onOpenSyncSettings?: () => void;
    isAiEnabled?: boolean;
    aiProvider?: string;
    onAiSettingsClick?: () => void;
    /** Quick toggle for AI on/off (only works if hasBYOK is true) */
    onAiToggle?: () => void;
    /** Whether user has BYOK configured (API key saved) */
    hasBYOK?: boolean;
    /** Live ATS sync state for the org (undefined when no ATS is connected). */
    syncStatus?: AtsSyncStatus;
    /** Where the numbers on screen stand relative to the server. */
    freshness?: import('../../types').Freshness;
    /** Reload dashboard data from the server (after a sync completes). */
    onRefreshData?: () => void;
    isRefreshing?: boolean;
    /** Juicebox needs an admin (sign-in, analytics, first sync); null when nothing needs doing. Shown to admins only. */
    juiceboxStatus?: JuiceboxStatusLineState | null;
    /** Opens Settings → Juicebox. */
    onOpenJuicebox?: () => void;
    /** Opens the page finder (Cmd/Ctrl+K). The "Find…" row shows when given. */
    onOpenFinder?: () => void;
}

// Diagnose sub-tabs — names and icons for every report page. Which section a
// page sits in is NAV_CATALOG's; this list also names HM friction and Data
// health, which are not rows of a section. Ids are unchanged, so saved
// arrangements and access rows still reconcile.
export const diagnoseSubItems = [
    { id: 'overview', label: 'Overview', icon: <BarChart3 className="w-3.5 h-3.5" /> },
    { id: 'recruiter', label: 'Recruiter', icon: <Users className="w-3.5 h-3.5" /> },
    { id: 'activity', label: 'Productivity', icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'hiring-managers', label: 'Hiring managers', icon: <UserCheck className="w-3.5 h-3.5" /> },
    { id: 'hm-friction', label: 'HM friction', icon: <Clock className="w-3.5 h-3.5" /> },
    { id: 'interviewers', label: 'Interviewers', icon: <MessagesSquare className="w-3.5 h-3.5" /> },
    { id: 'sourcers', label: 'Sourcers', icon: <Search className="w-3.5 h-3.5" /> },
    { id: 'character-sheets', label: 'Character sheets', icon: <Swords className="w-3.5 h-3.5" /> },
    { id: 'bottlenecks', label: 'Bottlenecks', icon: <AlertTriangle className="w-3.5 h-3.5" /> },
    { id: 'velocity', label: 'Velocity', icon: <Gauge className="w-3.5 h-3.5" /> },
    { id: 'quality', label: 'Quality', icon: <Target className="w-3.5 h-3.5" /> },
    { id: 'offers', label: 'Offers', icon: <Handshake className="w-3.5 h-3.5" /> },
    { id: 'source-mix', label: 'Source mix', icon: <TrendingUp className="w-3.5 h-3.5" /> },
    { id: 'interview-calendar', label: 'Interview calendar', icon: <CalendarDays className="w-3.5 h-3.5" /> },
    { id: 'data-health', label: 'Data health', icon: <HeartPulse className="w-3.5 h-3.5" /> },
];

// Plan sub-tabs — also drive the mobile sub-tab strip.
export const planSubItems = [
    { id: 'hiring-blueprint', label: 'Hiring blueprint', icon: <Sparkles className="w-3.5 h-3.5" /> },
    { id: 'capacity', label: 'Capacity', icon: <Scale className="w-3.5 h-3.5" /> },
    { id: 'forecasting', label: 'Forecasting', icon: <LineChart className="w-3.5 h-3.5" /> },
    { id: 'scenarios', label: 'Scenarios', icon: <FolderKanban className="w-3.5 h-3.5" /> },
    { id: 'on-track', label: 'On-track plan', icon: <Flag className="w-3.5 h-3.5" />, featureFlag: 'onTrackPlanV1' as const },
];

export { MEMBER_SETTINGS_IDS } from './settingsNav';

/** One recipe for the four footer icons: a 44px target, rounded, focus ring. */
/** Initials for the account avatar: the first letters of the email's name parts. */
function initialsOf(email?: string | null): string {
    const local = (email || '').split('@')[0];
    const parts = local.split(/[._-]+/).filter(Boolean);
    const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : local.slice(0, 1);
    return (letters || '?').toUpperCase();
}

const FOOTER_ICON = 'flex min-w-[44px] min-h-[44px] items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors hover:bg-sidebar-accent';

const STALE_THRESHOLD_DAYS = 7;

function isDataStale(dataThrough: Date | null): boolean {
    if (!dataThrough) return false;
    return calendarDays(new Date(), new Date(dataThrough)) > STALE_THRESHOLD_DAYS;
}

export function formatDataThrough(dataThrough: Date | null): string {
    if (!dataThrough) return 'unknown';
    const now = new Date();
    const date = new Date(dataThrough);
    const diffDays = calendarDays(now, date);

    if (diffDays <= 0) return 'today';
    if (diffDays === 1) return 'yesterday';
    if (diffDays < 7) return `${diffDays}d ago`;
    if (diffDays < 30) return `${Math.floor(diffDays / 7)}w ago`;
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

const mainNavItems: { id: TabId; label: string; icon: React.ReactNode }[] = [
    { id: 'open-req-status', label: 'Open req status', icon: <ListChecks className="w-4 h-4" /> },
    { id: 'leader-view', label: 'Leader View', icon: <UserSquare2 className="w-4 h-4" /> },
    { id: 'ask-platovue', label: 'Ask PlatoVue', icon: <MessageSquare className="w-4 h-4" /> },
];

/**
 * The sidebar's sections and Command Center, with how they read. A section has
 * no page of its own: its name folds and unfolds its pages. Command Center is
 * a page on the top level that keeps the id its access rows were saved under.
 */
const NAV_GROUPS: Record<string, { label: string; icon: React.ReactNode; beta?: boolean }> = {
    'group:command-center': { label: 'Command Center', icon: <LayoutDashboard className="w-4 h-4" /> },
    'group:roles': { label: 'Roles', icon: <ListChecks className="w-4 h-4" /> },
    'group:results': { label: 'Results', icon: <BarChart3 className="w-4 h-4" /> },
    'group:people': { label: 'People', icon: <Users className="w-4 h-4" /> },
    'group:process': { label: 'Process', icon: <Workflow className="w-4 h-4" /> },
    'group:plan': { label: 'Plan', icon: <CalendarClock className="w-4 h-4" />, beta: true },
};

/**
 * The app's own arrangement; each person may rearrange it (services/navLayout.ts).
 * HM friction is a view inside Hiring managers, and Data health sits by
 * Settings and Help, so neither is listed. Velocity and Quality are views of
 * Bottlenecks, Productivity and Character sheets views of Recruiter, each at
 * its own address (pageFolds.ts), so one row stands for each fold.
 */
export const NAV_CATALOG: NavCatalog = {
    top: ['group:command-center', 'tab:ask-platovue', 'group:roles', 'group:results', 'group:people', 'group:process', 'group:plan'],
    groups: {
        'group:roles': ['tab:open-req-status', 'diagnose:interview-calendar', 'tab:leader-view'],
        'group:results': ['diagnose:overview', 'diagnose:offers', 'diagnose:source-mix'],
        'group:people': ['diagnose:recruiter', 'diagnose:hiring-managers', 'diagnose:interviewers', 'diagnose:sourcers'],
        'group:process': ['diagnose:bottlenecks'],
        'group:plan': ['plan:hiring-blueprint', 'plan:capacity', 'plan:forecasting', 'plan:scenarios', 'plan:on-track'],
    },
    folds: Object.fromEntries(Object.entries(PAGE_FOLDS).map(([page, fold]) => [page, fold.views.slice(1).map(view => view.navId)])),
};

/** Data health: a page of its own beside Settings and Help, outside the arrangeable catalog. */
export const DATA_HEALTH_NAV_ID = 'diagnose:data-health';

const COMMAND_CENTER_ID = 'group:command-center';

/** A nav entry's name, icon and the question it answers, for the sidebar, the editor and the finder. */
export function describeNavEntry(id: string): NavItemMeta {
    const description = pageQuestion(id) ?? undefined;
    const group = NAV_GROUPS[id];
    if (group) return { label: group.label, icon: group.icon, description };
    const { bucket, id: key } = parseNavId(id);
    const list: { id: string; label: string; icon: React.ReactNode }[] = bucket === 'tab' ? mainNavItems : bucket === 'diagnose' ? diagnoseSubItems : planSubItems;
    const item = list.find(x => x.id === key);
    return { label: item?.label ?? key, icon: item?.icon ?? null, description };
}

/** The collapsed rail's tooltip: the name, and under it the question the page answers. */
function railTooltip(label: string, question: string | null | undefined) {
    if (!question) return label;
    return {
        children: (
            <span className="block max-w-[16rem]">
                <span className="block font-medium">{label}</span>
                <span className="block text-muted-foreground">{question}</span>
            </span>
        ),
    };
}

/** A tiny muted eyebrow over a run of rows (a report cluster, the staff pages). */
const EYEBROW = 'block px-2 pt-2 pb-0.5 text-micro font-medium uppercase tracking-wider text-muted-foreground';


export function AppSidebar({ activeTab, onTabChange, onNavigateToSubTab, activeSubTab, userEmail, onSignOut, organizations, currentOrganizationId, onSwitchOrganization, isOrgAdmin = false, isSuperAdmin = false, dataStats, onNavigateToDataImport, onOpenSyncSettings, isAiEnabled, aiProvider, onAiSettingsClick, onAiToggle, hasBYOK, syncStatus, onRefreshData, isRefreshing, freshness, juiceboxStatus, onOpenJuicebox, onOpenFinder, currentPageName, phoneHome = false }: AppSidebarProps) {
    const { theme, setTheme } = useTheme();
    const { state: dashState, dataCapabilities } = useDashboard();
    const { state, toggleSidebar, isMobile, setOpenMobile, openMobile } = useSidebar();
    // The phone sheet is never the icon rail, whatever the desktop sidebar was left as.
    const isCollapsed = !isMobile && state === 'collapsed';
    const currentOrgName = organizations?.find(o => o.id === currentOrganizationId)?.name ?? null;
    const stale = dataStats ? isDataStale(dataStats.dataThrough) : false;
    const featureFlags = dashState.dataStore.config.featureFlags;
    // Pages behind a switched-off feature are neither shown nor listed as removed.
    // Pages an admin did not give this member are not listed (member access).
    // A section stays while any page in it is theirs; its own row then lands
    // on the first of them.
    const memberAccess = effectiveAccess(dashState.memberAccess, isOrgAdmin || isSuperAdmin);
    // A page the loaded data cannot support (no interviews, no stage history)
    // is not listed either (services/dataCapabilities).
    const capabilities = dataCapabilities ?? ALL_CAPABILITIES;
    const pageOpen = React.useCallback((navId: string) => canOpenPage(memberAccess, navId) && !pageDataGap(navId, capabilities), [memberAccess, capabilities]);
    const available = React.useCallback((id: string) => {
        const { bucket, id: key } = parseNavId(id);
        // A folded page's row stands for its views: it shows while any of them may open (pageFolds.ts).
        const open = (navId: string) => !!foldLanding(navId, pageOpen);
        if (bucket === 'group') return (isGrantablePage(id) && pageOpen(id)) || (NAV_CATALOG.groups[id] ?? []).some(open);
        if (!open(id)) return false;
        if (bucket !== 'plan') return true;
        const item = planSubItems.find(x => x.id === key);
        return !item || !('featureFlag' in item) || !!featureFlags?.[item.featureFlag as keyof typeof featureFlags];
    }, [featureFlags, pageOpen]);

    // The sidebar as this person arranged it, on every device they use.
    const { layout, setLayout, reset, refresh } = useNavLayout(NAV_CATALOG);
    const startEditing = () => { refresh(); setEditing(true); };
    const nav = resolveNav(layout, available);
    const [editing, setEditing] = React.useState(false);
    // Closing the phone's menu mid-edit ends the edit; it reopens on the navigation.
    React.useEffect(() => { if (isMobile && !openMobile) setEditing(false); }, [isMobile, openMobile]);
    // After Done, focus returns to Customize rather than the top of the page.
    const customizeRef = React.useRef<HTMLButtonElement>(null);
    const wasEditing = React.useRef(false);
    React.useEffect(() => {
        if (wasEditing.current && !editing) customizeRef.current?.focus();
        wasEditing.current = editing;
    }, [editing]);

    const isActive = (id: string) => {
        // Command Center is a page whose id starts with `group:`. On a phone
        // `/` is the phone home, not Command Center (which is /command-center).
        if (id === COMMAND_CENTER_ID) return activeTab === 'command-center' && !phoneHome;
        const { bucket, id: key } = parseNavId(id);
        if (bucket === 'tab') return activeTab === key;
        return activeTab === bucket && activeSubTab === key;
    };
    // A section is current when the page on screen sits in it.
    const groupHolds = (entry: NavEntry) => entry.kind === 'group' && entry.items.some(isActive);

    // Which sections are open: the one holding the current page opens itself,
    // and on each move to a page in another section the rest fold, so the
    // active section's pages fit on screen (Command Center's fourteen reports
    // used to push Plan's children below the fold at 900px). A section opened
    // by hand on the page you are on stays open until you move.
    const [openGroups, setOpenGroups] = React.useState<Set<string>>(() => new Set(nav.entries.filter(groupHolds).map(e => e.id)));
    const holdingKey = nav.entries.filter(groupHolds).map(e => e.id).join(',');
    React.useEffect(() => {
        if (!holdingKey) return;
        setOpenGroups(prev => {
            const ids = holdingKey.split(',');
            if (ids.every(id => prev.has(id)) && prev.size === ids.length) return prev;
            return new Set(ids);
        });
        // Each move to another page opens the section holding it again.
    }, [holdingKey, activeTab, activeSubTab]);
    // The active row stays in view: a deep link to a Plan page scrolls the rail
    // to it instead of leaving it under the fold. Not while editing the layout.
    const navRef = React.useRef<HTMLDivElement>(null);
    React.useEffect(() => {
        if (editing) return;
        const current = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
        if (current && typeof current.scrollIntoView === 'function') current.scrollIntoView({ block: 'nearest' });
    }, [activeTab, activeSubTab, editing, openGroups]);
    // More of the rail below the fold: the fade alone read as the end of the
    // list, so a labelled cue says there is more and scrolls to it.
    const [moreBelow, setMoreBelow] = React.useState(false);
    React.useEffect(() => {
        const scroller = navRef.current?.closest<HTMLElement>('[data-sidebar="content"]');
        if (!scroller) return undefined;
        const measure = () => setMoreBelow(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop > 1);
        measure();
        scroller.addEventListener('scroll', measure, { passive: true });
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
        observer?.observe(scroller);
        if (navRef.current) observer?.observe(navRef.current);
        return () => { scroller.removeEventListener('scroll', measure); observer?.disconnect(); };
    }, [editing, isCollapsed, isMobile, openGroups]);
    const scrollRailDown = () => {
        const scroller = navRef.current?.closest<HTMLElement>('[data-sidebar="content"]');
        if (scroller) scroller.scrollBy({ top: Math.max(120, scroller.clientHeight - 48), behavior: 'smooth' });
    };
    const setGroupOpen = (id: string, open: boolean) => setOpenGroups(prev => {
        const next = new Set(prev);
        if (open) next.add(id); else next.delete(id);
        return next;
    });
    const [removedOpen, setRemovedOpen] = React.useState(false);

    // Every page opened from here is counted as reached from the sidebar (tab_view via).
    const handleNavigation = (tabId: TabId, via: NavVia = 'sidebar') => {
        markNavVia(via);
        onTabChange(tabId);
        if (isMobile) setOpenMobile(false);
    };

    const handleSubTabClick = (subTabId: string, via: NavVia = 'sidebar') => {
        markNavVia(via);
        if (onNavigateToSubTab) onNavigateToSubTab(subTabId);
        if (isMobile) setOpenMobile(false);
    };

    // A folded page's row reads as the view it opens: a member who may open
    // Velocity but not Bottlenecks sees "Velocity", with its question.
    const shownAs = (id: string) => foldLanding(id, pageOpen) ?? id;

    const openPage = (id: string, via: NavVia = 'sidebar') => {
        if (id === COMMAND_CENTER_ID) { handleNavigation('command-center', via); return; }
        // A folded page opens on the first of its views this person may open.
        const { bucket, id: key } = parseNavId(foldLanding(id, pageOpen) ?? id);
        if (bucket === 'tab') handleNavigation(key as TabId, via); else handleSubTabClick(key, via);
    };

    /** A page in a section (or in the Removed fold, `via` sidebar_fold). The question it answers is its tooltip. */
    const subPage = (id: string, via: NavVia = 'sidebar') => {
        const meta = describeNavEntry(shownAs(id));
        return (
            <SidebarMenuSubItem key={id}>
                <SidebarMenuSubButton
                    onClick={() => openPage(id, via)}
                    isActive={isActive(id)}
                    aria-current={isActive(id) ? 'page' : undefined}
                    title={meta.description}
                    aria-description={meta.description}
                    className="cursor-pointer"
                >
                    {meta.icon}
                    <span>{meta.label}</span>
                </SidebarMenuSubButton>
            </SidebarMenuSubItem>
        );
    };

    /** A section's pages, in the order this person arranged them. */
    const sectionPages = (entry: Extract<NavEntry, { kind: 'group' }>) => entry.items.map(id => subPage(id));

    /** A page on the top level. On a phone the question reads under the name. */
    const topPage = (id: string) => {
        const meta = describeNavEntry(shownAs(id));
        return (
            <SidebarMenuItem key={id}>
                <SidebarMenuButton
                    onClick={() => openPage(id)}
                    isActive={isActive(id)}
                    aria-current={isActive(id) ? 'page' : undefined}
                    tooltip={railTooltip(meta.label, meta.description)}
                    title={isCollapsed || isMobile ? undefined : meta.description}
                    aria-description={meta.description}
                    className={isMobile && meta.description ? 'h-auto min-h-[44px] py-1.5' : undefined}
                >
                    {meta.icon}
                    {isMobile && meta.description ? (
                        <span className="flex min-w-0 flex-col !whitespace-normal">
                            <span className="group-data-[active=true]/menu-button:text-primary">{meta.label}</span>
                            <span className="text-xs font-normal text-muted-foreground">{meta.description}</span>
                        </span>
                    ) : (
                        <span className="group-data-[active=true]/menu-button:text-primary">{meta.label}</span>
                    )}
                </SidebarMenuButton>
            </SidebarMenuItem>
        );
    };

    /**
     * A section on the folded icon rail: its icon opens a flyout of its pages,
     * so folding the rail no longer hides them.
     */
    const railSection = (entry: Extract<NavEntry, { kind: 'group' }>) => {
        const group = NAV_GROUPS[entry.id];
        const pages: FlyoutPage[] = entry.items.map(id => {
            const meta = describeNavEntry(shownAs(id));
            return { id, label: meta.label, icon: meta.icon, question: meta.description ?? null, active: isActive(id) };
        });
        return (
            <SidebarMenuItem key={entry.id}>
                <SidebarSectionFlyout
                    label={group.beta ? `${group.label} (beta)` : group.label}
                    question={pageQuestion(entry.id)}
                    pages={pages}
                    onSelect={id => openPage(id)}
                    trigger={(
                        <SidebarMenuButton
                            isActive={groupHolds(entry)}
                            aria-label={`${group.label}: show its pages`}
                        >
                            {group.icon}
                            <span>{group.label}</span>
                        </SidebarMenuButton>
                    )}
                />
            </SidebarMenuItem>
        );
    };

    /** A section: its name folds and unfolds its pages (it has no page of its own). */
    const section = (entry: Extract<NavEntry, { kind: 'group' }>) => {
        if (isCollapsed) return railSection(entry);
        const group = NAV_GROUPS[entry.id];
        const open = openGroups.has(entry.id);
        return (
            <Collapsible
                key={entry.id}
                asChild
                open={open}
                onOpenChange={value => setGroupOpen(entry.id, value)}
                className="group/collapsible"
            >
                <SidebarMenuItem>
                    <CollapsibleTrigger asChild>
                        <SidebarMenuButton
                            // One highlight per screen: the page. The section holding it just reads in full ink.
                            className={groupHolds(entry) ? 'text-sm text-foreground font-medium' : undefined}
                            tooltip={railTooltip(group.beta ? `${group.label} (beta)` : group.label, pageQuestion(entry.id))}
                            title={pageQuestion(entry.id) ?? undefined}
                            aria-description={pageQuestion(entry.id) ?? undefined}
                        >
                            {group.icon}
                            <span>{group.label}</span>
                            {group.beta && (
                                <Badge tone="info" className="ml-1" title={`${group.label} features are in beta: expect rough edges`}>Beta</Badge>
                            )}
                            <ChevronRight className="ml-auto h-4 w-4 shrink-0 transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                        </SidebarMenuButton>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                        <SidebarMenuSub>
                            {sectionPages(entry)}
                        </SidebarMenuSub>
                    </CollapsibleContent>
                </SidebarMenuItem>
            </Collapsible>
        );
    };

    return (
        <Sidebar collapsible="icon">
            <SidebarHeader>
                {/* Collapsed state: just show expand button */}
                {isCollapsed ? (
                    <button
                        type="button"
                        onClick={toggleSidebar}
                        className="flex min-w-[44px] min-h-[44px] items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-sidebar-accent outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors mx-auto"
                        aria-label="Expand sidebar (Cmd+B)"
                        aria-keyshortcuts="Meta+B Control+B"
                    >
                        <PanelLeft className="size-4" />
                    </button>
                ) : (
                    <div className="flex items-center justify-between">
                        <SidebarMenu className="flex-1">
                            <SidebarMenuItem>
                                <SidebarMenuButton
                                    size="lg"
                                    aria-label="PlatoVue Command Center"
                                    onClick={() => handleNavigation('command-center')}
                                    className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
                                >
                                    <LogoHero size="sm" tone="adaptive" className="text-sidebar-foreground" />
                                </SidebarMenuButton>
                            </SidebarMenuItem>
                        </SidebarMenu>
                        {/* Collapse button. Desktop only: in the mobile sheet
                            this sits under the sheet's own close button, and
                            "collapse" is not what a phone reader wants there. */}
                        <button
                            type="button"
                            onClick={toggleSidebar}
                            className="hidden md:flex min-w-[44px] min-h-[44px] items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-sidebar-accent outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors"
                            aria-label="Collapse sidebar (Cmd+B)"
                            aria-keyshortcuts="Meta+B Control+B"
                        >
                            <PanelLeftClose className="size-4" />
                        </button>
                    </div>
                )}
            </SidebarHeader>

            {/* In the phone sheet the sheet itself scrolls, so the editor's Done bar can stay pinned. */}
            <SidebarContent className={isMobile ? 'overflow-visible' : undefined}>
              <div ref={navRef}>
                {/* Find: the finder (Cmd/Ctrl+K) from the top of the rail. */}
                {onOpenFinder && !editing && (
                    <div className={isCollapsed ? 'flex justify-center px-1 pt-1' : 'flex items-center gap-1 px-2 pt-1'}>
                        <button
                            type="button"
                            onClick={() => { onOpenFinder(); if (isMobile) setOpenMobile(false); }}
                            aria-label="Find a page, role or person"
                            aria-keyshortcuts="Meta+K Control+K"
                            title={isCollapsed ? 'Find (⌘K)' : undefined}
                            data-testid="find-a-page"
                            className={isCollapsed
                                ? FOOTER_ICON + ' text-muted-foreground hover:text-foreground'
                                : 'flex min-w-0 flex-1 min-h-[44px] md:min-h-9 items-center gap-2 rounded-md border border-sidebar-border bg-sidebar-accent/40 px-2 text-sm text-muted-foreground outline-none transition-colors hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50'}
                        >
                            <SearchIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                            {!isCollapsed && <span className="flex-1 text-left">Find…</span>}
                            {!isCollapsed && !isMobile && (
                                <kbd className="hidden md:inline-flex items-center rounded border border-sidebar-border px-1.5 text-micro text-muted-foreground" aria-hidden="true">⌘K</kbd>
                            )}
                        </button>
                        {/* Customize sits beside the finder on desktop, so the list
                            starts one row higher and its pages stay in view. */}
                        {!isCollapsed && !isMobile && (
                            <button
                                type="button"
                                ref={customizeRef}
                                onClick={startEditing}
                                aria-label="Customize navigation"
                                title="Customize navigation"
                                className="flex min-h-[44px] min-w-[44px] md:min-h-9 md:min-w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-sidebar-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                            >
                                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                            </button>
                        )}
                    </div>
                )}
                {/* Main navigation, in the order this person arranged it. */}
                <SidebarGroup>
                    {/* The phone sheet already carries its own title. */}
                    {!isMobile && !(onOpenFinder && !editing && !isCollapsed) && <SidebarGroupLabel>Navigation</SidebarGroupLabel>}
                    {/* The icon keeps its place by the label; its hit area reaches 44px
                        (20px icon, 12px around). The labelled row at the foot of the
                        list is the one most people find. */}
                    {!editing && !isMobile && !(onOpenFinder && !isCollapsed) && (
                        <SidebarGroupAction ref={customizeRef} onClick={startEditing} aria-label="Customize navigation" title="Customize navigation" className="after:md:block after:-inset-3">
                            <SlidersHorizontal />
                        </SidebarGroupAction>
                    )}
                    <SidebarGroupContent>
                        {editing && !isCollapsed ? (
                            <React.Suspense fallback={<p className="px-3 py-2 text-xs text-muted-foreground" role="status">Opening the editor…</p>}>
                                <NavCustomizer
                                    layout={layout}
                                    available={available}
                                    describe={describeNavEntry}
                                    isDefault={isDefaultNavLayout(layout, NAV_CATALOG)}
                                    onChange={setLayout}
                                    onReset={reset}
                                    onDone={() => setEditing(false)}
                                />
                            </React.Suspense>
                        ) : (
                            <>
                            <SidebarMenu>
                                {/* The phone's tab bar holds its own four screens (Today,
                                    Candidates, People, Roles), so More lists every page, as
                                    the rail does: Command Center, Ask and each section. The
                                    page's own assistant is the phone app bar's lightbulb. */}
                                {nav.entries.flatMap(entry => (entry.kind === 'group'
                                    ? [section(entry)]
                                    // The page's own assistant sits under the workspace one.
                                    : entry.id === 'tab:ask-platovue' && !isMobile
                                        ? [topPage(entry.id), <ExplainThisPageItem key="explain-this-page" pageName={currentPageName} />]
                                        : [topPage(entry.id)]))}
                                {/* Staff only, outside the arrangeable catalog, under their own
                                    eyebrow so a prospect watching a demo can tell them from the
                                    customer pages: the comparison across organizations, and
                                    every organization and what it has connected. */}
                                {isSuperAdmin && !isCollapsed && (
                                    <SidebarMenuItem role="presentation" className={isMobile ? 'mt-2 border-t border-sidebar-border/60' : 'mt-2'}>
                                        <span className={EYEBROW} data-testid="staff-eyebrow">PlatoVue staff</span>
                                    </SidebarMenuItem>
                                )}
                                {isSuperAdmin && (
                                    <SidebarMenuItem>
                                        <SidebarMenuButton
                                            onClick={() => handleNavigation('benchmarks')}
                                            isActive={activeTab === 'benchmarks'}
                                            aria-current={activeTab === 'benchmarks' ? 'page' : undefined}
                                            tooltip={railTooltip('Benchmarks · PlatoVue staff', pageQuestion('tab:benchmarks'))}
                                            title={isCollapsed || isMobile ? undefined : pageQuestion('tab:benchmarks') ?? undefined}
                                            aria-description={pageQuestion('tab:benchmarks') ?? undefined}
                                        >
                                            <BarChart3 className="w-4 h-4" />
                                            <span className="group-data-[active=true]/menu-button:text-primary">Benchmarks</span>
                                        </SidebarMenuButton>
                                    </SidebarMenuItem>
                                )}
                                {isSuperAdmin && (
                                    <SidebarMenuItem>
                                        <SidebarMenuButton
                                            onClick={() => handleNavigation('organizations')}
                                            isActive={activeTab === 'organizations'}
                                            aria-current={activeTab === 'organizations' ? 'page' : undefined}
                                            tooltip={railTooltip('Organizations · PlatoVue staff', pageQuestion('tab:organizations'))}
                                            title={isCollapsed || isMobile ? undefined : pageQuestion('tab:organizations') ?? undefined}
                                            aria-description={pageQuestion('tab:organizations') ?? undefined}
                                        >
                                            <Building2 className="w-4 h-4" />
                                            <span className="group-data-[active=true]/menu-button:text-primary">Organizations</span>
                                        </SidebarMenuButton>
                                    </SidebarMenuItem>
                                )}
                                {/* Put away, never deleted: still one click from here. */}
                                {nav.removed.length > 0 && !isCollapsed && (
                                    <Collapsible asChild open={removedOpen} onOpenChange={setRemovedOpen} className="group/collapsible">
                                        <SidebarMenuItem>
                                            <CollapsibleTrigger asChild>
                                                <SidebarMenuButton tooltip="Removed">
                                                    <Archive className="w-4 h-4" />
                                                    <span className="text-muted-foreground">Removed</span>
                                                    <span className="text-xs tabular-nums text-muted-foreground">{nav.removed.length}</span>
                                                    <ChevronRight className="ml-auto h-4 w-4 shrink-0 transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                                                </SidebarMenuButton>
                                            </CollapsibleTrigger>
                                            <CollapsibleContent>
                                                <SidebarMenuSub>
                                                    {/* A removed section keeps every page one click away, under its name. */}
                                                    {nav.removed.flatMap(entry => (entry.kind === 'group' ? [
                                                        <SidebarMenuSubItem key={entry.id}>
                                                            <span className="flex min-h-[32px] items-center gap-2 px-2 text-xs font-medium text-muted-foreground">
                                                                {describeNavEntry(entry.id).icon}
                                                                {describeNavEntry(entry.id).label}
                                                            </span>
                                                        </SidebarMenuSubItem>,
                                                        ...entry.items.map(id => subPage(id, 'sidebar_fold')),
                                                    ] : [subPage(entry.id, 'sidebar_fold')]))}
                                                </SidebarMenuSub>
                                            </CollapsibleContent>
                                        </SidebarMenuItem>
                                    </Collapsible>
                                )}
                            </SidebarMenu>
                            {/* A labelled row at the foot of the list, on every device: on a
                                phone the arrangement still decides the Reports and Plan strips;
                                on a desktop the icon by the label is easy to miss. Folded to
                                icons the row goes; the editor needs the labels. */}
                            {!isCollapsed && (
                                <button
                                    type="button"
                                    ref={isMobile ? customizeRef : undefined}
                                    onClick={startEditing}
                                    data-testid="customize-navigation-row"
                                    className="mt-1 flex min-h-[44px] w-full items-center gap-2 rounded-md px-2 text-sm text-muted-foreground hover:text-foreground hover:bg-sidebar-accent outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                                >
                                    <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                                    Customize navigation
                                </button>
                            )}
                            </>
                        )}
                    </SidebarGroupContent>
                </SidebarGroup>
              </div>
            </SidebarContent>

            {moreBelow && !isCollapsed && !isMobile && !editing && (
                <button
                    type="button"
                    onClick={scrollRailDown}
                    data-testid="sidebar-more"
                    className="flex min-h-[32px] w-full items-center justify-center gap-1 border-t border-sidebar-border/60 text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-sidebar-accent/50 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                    More
                    <ArrowDownIcon className="h-3 w-3" aria-hidden="true" />
                </button>
            )}

            {/* Live ATS sync state: pulling / new data / synced */}
            {syncStatus && syncStatus.connected && !isCollapsed && (
                <div className="border-t border-sidebar-border">
                    <SyncStatusStrip sync={syncStatus} loadedAt={dataStats?.loadedAt ?? null} onRefresh={onRefreshData} refreshing={isRefreshing} onOpenSettings={onOpenSyncSettings} freshness={freshness} />
                </div>
            )}
            {syncStatus && syncStatus.connected && isCollapsed && (
                <button
                    type="button"
                    onClick={() => { if (syncStatus.lastError) onOpenSyncSettings?.(); else onRefreshData?.(); }}
                    className="w-full min-h-[44px] flex items-center justify-center border-t border-sidebar-border hover:bg-sidebar-accent/50 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors"
                    title={syncStatus.lastError
                        ? `Last Greenhouse sync hit an error: ${syncStatus.lastError}`
                        : syncStatus.inProgress
                            ? 'Syncing Greenhouse'
                            : syncStatus.newDataSince(dataStats?.loadedAt ?? null)
                                ? 'New Greenhouse data. Click to refresh.'
                                : 'Greenhouse up to date'}
                    aria-label={`Greenhouse sync: ${syncStatus.lastError ? 'error' : syncStatus.inProgress ? 'in progress' : syncStatus.newDataSince(dataStats?.loadedAt ?? null) ? 'new data available' : 'up to date'}`}
                >
                    <span className={`inline-flex rounded-full h-2 w-2 ${syncStatus.lastError ? 'bg-warning' : syncStatus.inProgress ? 'bg-primary animate-pulse' : syncStatus.newDataSince(dataStats?.loadedAt ?? null) ? 'bg-primary' : 'bg-success'}`} />
                </button>
            )}

            {/* Juicebox, for admins, only when something needs doing */}
            {isOrgAdmin && juiceboxStatus && onOpenJuicebox && (
                <JuiceboxStatusLine
                    status={juiceboxStatus}
                    collapsed={isCollapsed}
                    onOpen={() => { onOpenJuicebox(); if (isMobile) setOpenMobile(false); }}
                />
            )}

            {/* Folded to icons, the data footer stays as one icon whose tooltip
                carries the counts and the freshness line, so a stale dataset is
                still visible with the rail out of the way. */}
            {dataStats && dataStats.candidateCount > 0 && isCollapsed && (
                <div className="flex justify-center border-t border-sidebar-border py-1">
                    <button
                        type="button"
                        onClick={() => { if (syncStatus?.connected) onRefreshData?.(); else onNavigateToDataImport?.(); }}
                        className={`${FOOTER_ICON} ${stale ? 'text-warning' : 'text-muted-foreground hover:text-foreground'}`}
                        title={`${dataStats.reqCount.toLocaleString()} reqs · ${dataStats.candidateCount.toLocaleString()} candidates · Data through ${formatDataThrough(dataStats.dataThrough)}${stale ? ' · refresh recommended' : ''}${dataStats.since ? ` · Since ${formatDataThrough(dataStats.since)} (admin data window)` : ''}`}
                        aria-label={`${dataStats.reqCount.toLocaleString()} reqs, ${dataStats.candidateCount.toLocaleString()} candidates, data through ${formatDataThrough(dataStats.dataThrough)}${stale ? ', refresh recommended' : ''}. ${syncStatus?.connected ? 'Reload the latest Greenhouse data' : 'Update data'}`}
                        data-testid="data-stats-collapsed"
                    >
                        <Database className="h-4 w-4" aria-hidden="true" />
                    </button>
                </div>
            )}

            {/* Data Stats - compact display, clickable to update */}
            {dataStats && dataStats.candidateCount > 0 && !isCollapsed && (
                <button
                    type="button"
                    onClick={() => { if (syncStatus?.connected) onRefreshData?.(); else onNavigateToDataImport?.(); if (isMobile) setOpenMobile(false); }}
                    className="w-full min-h-[44px] px-3 py-2 border-t border-sidebar-border text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors hover:bg-sidebar-accent/50"
                    data-testid="data-stats"
                    title={syncStatus?.connected
                      ? 'Click to reload the latest Greenhouse data'
                      : dataStats.isExample ? 'Example data: click to connect Greenhouse or import your own'
                      : stale ? `No activity since ${formatDataThrough(dataStats.dataThrough)}. Click to update.` : 'Click to update data'}
                >
                    <div className="flex items-start gap-1.5 text-xs text-muted-foreground">
                        <Database className={`h-3 w-3 mt-0.5 shrink-0 ${stale ? 'text-warning' : 'text-sidebar-foreground/50'}`} />
                        <div className="min-w-0 flex-1">
                            <span className="block truncate">
                                {dataStats.reqCount.toLocaleString()} reqs · {dataStats.candidateCount.toLocaleString()} candidates
                            </span>
                            <span className={`block text-micro mt-0.5 ${stale ? 'text-warning' : 'text-muted-foreground'}`}>
                                Data through {formatDataThrough(dataStats.dataThrough)}
                                {stale && ' · refresh recommended'}
                            </span>
                            {dataStats.isExample && (
                                <span className="block text-micro mt-0.5 text-warning" data-testid="data-stats-example">
                                    Example data · use your own
                                </span>
                            )}
                            {dataStats.since && (
                                <span className="block text-micro text-muted-foreground" title="An organization admin set a data window in Settings › Counting rules">
                                    Since {formatDataThrough(dataStats.since)} · admin data window
                                </span>
                            )}
                        </div>
                        {stale && (
                            <span className="flex items-center shrink-0 mt-1">
                                <span className="relative flex h-1.5 w-1.5">
                                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-warning opacity-75"></span>
                                    <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-warning"></span>
                                </span>
                            </span>
                        )}
                    </div>
                </button>
            )}

            {/* The bottom-left corner, as Untitled UI sets it: Settings as a
                labelled row, then the account (initials, email, organization)
                whose menu holds the theme, the AI switch and sign-out, each
                named with its state. Folded to icons, Settings and the avatar
                stay. */}
            <div className={`border-t border-sidebar-border p-2 ${isCollapsed ? 'flex flex-col items-center gap-1' : 'space-y-1'}`}>
                {/* Data health, Settings and Help: the app's own upkeep, below the pages.
                    Settings and Help share one row (the review measured every extra row
                    against the 1440×900 fold). */}
                {available(DATA_HEALTH_NAV_ID) && (
                <button
                    type="button"
                    onClick={() => handleSubTabClick('data-health')}
                    aria-label="Data health"
                    title={isCollapsed ? `Data health — ${pageQuestion(DATA_HEALTH_NAV_ID)}` : pageQuestion(DATA_HEALTH_NAV_ID) ?? undefined}
                    aria-current={isActive(DATA_HEALTH_NAV_ID) ? 'page' : undefined}
                    data-testid="sidebar-data-health"
                    className={isCollapsed
                        ? `${FOOTER_ICON} ${isActive(DATA_HEALTH_NAV_ID) ? 'brand-navigation-active bg-sidebar-accent' : 'text-muted-foreground hover:text-foreground'}`
                        : `flex w-full min-h-[44px] items-center gap-2 rounded-md px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-sidebar-accent ${isActive(DATA_HEALTH_NAV_ID) ? 'brand-navigation-active bg-sidebar-accent' : 'text-sidebar-foreground/80 hover:text-foreground'}`}
                >
                    <HeartPulse className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {!isCollapsed && <span>Data health</span>}
                </button>
                )}
                <div className={isCollapsed ? 'flex flex-col items-center gap-1' : 'flex items-stretch gap-1'}>
                <button
                    type="button"
                    onClick={() => handleNavigation('settings')}
                    aria-label="Settings"
                    title={isCollapsed ? `Settings — ${pageQuestion('tab:settings')}` : pageQuestion('tab:settings') ?? undefined}
                    aria-current={activeTab === 'settings' ? 'page' : undefined}
                    className={isCollapsed
                        ? `${FOOTER_ICON} ${activeTab === 'settings' ? 'brand-navigation-active bg-sidebar-accent' : 'text-muted-foreground hover:text-foreground'}`
                        : `flex flex-1 min-h-[44px] items-center gap-2 rounded-md px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-sidebar-accent ${activeTab === 'settings' ? 'brand-navigation-active bg-sidebar-accent' : 'text-sidebar-foreground/80 hover:text-foreground'}`}
                >
                    <Settings className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {!isCollapsed && <span>Settings</span>}
                </button>
                <button
                    type="button"
                    onClick={() => handleNavigation('help')}
                    aria-label="Help"
                    title={isCollapsed ? `Help — ${pageQuestion('tab:help')}` : pageQuestion('tab:help') ?? undefined}
                    aria-current={activeTab === 'help' ? 'page' : undefined}
                    data-testid="sidebar-help"
                    className={isCollapsed
                        ? `${FOOTER_ICON} ${activeTab === 'help' ? 'brand-navigation-active bg-sidebar-accent' : 'text-muted-foreground hover:text-foreground'}`
                        : `flex flex-1 min-h-[44px] items-center gap-2 rounded-md px-2 text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-sidebar-accent ${activeTab === 'help' ? 'brand-navigation-active bg-sidebar-accent' : 'text-sidebar-foreground/80 hover:text-foreground'}`}
                >
                    <CircleHelp className="w-4 h-4 shrink-0" aria-hidden="true" />
                    {!isCollapsed && <span>Help</span>}
                </button>
                </div>
                <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                        <button
                            type="button"
                            aria-label={userEmail ? `Account: ${userEmail}` : 'Account'}
                            title={isCollapsed ? (userEmail || 'Account') : undefined}
                            className={isCollapsed
                                ? `${FOOTER_ICON} text-muted-foreground hover:text-foreground`
                                : 'flex w-full min-h-[48px] items-center gap-2.5 rounded-md px-2 text-left outline-none transition-colors hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring/50'}
                        >
                            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground ring-1 ring-border" aria-hidden="true">
                                {initialsOf(userEmail)}
                            </span>
                            {!isCollapsed && (
                                <>
                                    <span className="min-w-0 flex-1">
                                        <span className="block truncate text-sm font-medium text-foreground">{userEmail || 'Account'}</span>
                                        {currentOrgName && <span className="block truncate text-xs text-muted-foreground">{currentOrgName}</span>}
                                    </span>
                                    <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                                </>
                            )}
                        </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                        className="min-w-60 rounded-lg"
                        style={{ zIndex: OVERLAY_Z.panel }}
                        side={isCollapsed ? 'right' : 'top'}
                        align={isCollapsed ? 'end' : 'start'}
                        sideOffset={4}
                    >
                        {userEmail && (
                            <>
                                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground truncate">
                                    {userEmail}
                                </DropdownMenuLabel>
                                <DropdownMenuSeparator />
                            </>
                        )}
                        {organizations && organizations.length > 1 && (
                            <>
                                <DropdownMenuLabel className="text-xs text-muted-foreground">
                                    Organization
                                </DropdownMenuLabel>
                                {organizations.map((org) => {
                                    const active = org.id === currentOrganizationId;
                                    return (
                                        <DropdownMenuItem
                                            key={org.id}
                                            onClick={() => { if (!active) onSwitchOrganization?.(org.id); }}
                                            aria-current={active ? 'true' : undefined}
                                            className="gap-2"
                                        >
                                            <Check className={`w-4 h-4 shrink-0 ${active ? 'opacity-100' : 'opacity-0'}`} aria-hidden="true" />
                                            <span className="truncate">{org.name}</span>
                                            <span className="ml-auto text-xs text-muted-foreground capitalize">{org.role}</span>
                                        </DropdownMenuItem>
                                    );
                                })}
                                <DropdownMenuSeparator />
                            </>
                        )}
                        <DropdownMenuItem
                            className="gap-2"
                            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
                        >
                            {theme === 'dark' ? <Moon className="w-4 h-4" aria-hidden="true" /> : <Sun className="w-4 h-4" aria-hidden="true" />}
                            <span>Theme</span>
                            <span className="ml-auto text-xs text-muted-foreground">{theme === 'dark' ? 'Dark' : 'Light'}</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            className="gap-2"
                            onClick={() => {
                                // With a key this switches AI answers on or off; without one it opens AI settings.
                                if (hasBYOK && onAiToggle) onAiToggle(); else onAiSettingsClick?.();
                            }}
                        >
                            {isAiEnabled ? <Zap className="w-4 h-4 text-warning" aria-hidden="true" /> : <Sparkles className="w-4 h-4" aria-hidden="true" />}
                            <span>{hasBYOK ? 'AI answers' : 'Set up AI'}</span>
                            {hasBYOK && (
                                <span className="ml-auto text-xs text-muted-foreground">
                                    {isAiEnabled ? `On${aiProvider ? ` · ${aiProvider}` : ''}` : 'Off'}
                                </span>
                            )}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={onSignOut} className="gap-2">
                            <LogOut className="w-4 h-4" aria-hidden="true" />
                            <span>Sign out</span>
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            </div>

            <SidebarRail />
        </Sidebar>
    );
}

export default AppSidebar;
