// Route Definitions for the new IA structure
// This module maps URL paths to internal tab IDs used by ProductivityDashboard

import { usableIdCell } from '../services/importNamespaceId';

// Tab type definition (matches ProductivityDashboard)
/**
 * `capacity-rebalancer` is a retired id (the Rebalancer tab, 2026-10-19); kept so a stored link still lands on Capacity.
 * `candidate` is one application's page (/candidates/<id>): reached by its link, with no sidebar entry of its own.
 */
export type TabType = 'candidate' | 'open-req-status' | 'leader-view' | 'pipeline-review' | 'benchmarks' | 'organizations' | 'org-structure' | 'command-center' | 'control-tower' | 'ask' | 'overview' | 'recruiter' | 'activity' | 'hm-friction' | 'hiring-managers' | 'interviewers' | 'interview-calendar' | 'sourcers' | 'character-sheets' | 'bottlenecks' | 'capacity' | 'capacity-rebalancer' | 'quality' | 'offers' | 'source-mix' | 'velocity' | 'forecasting' | 'hiring-blueprint' | 'scenarios' | 'on-track-plan' | 'data-health' | 'sla-settings' | 'pipeline-benchmarks' | 'ai-settings' | 'org-settings' | 'privacy' | 'stage-mapping' | 'status-mapping' | 'column-mapping' | 'data-masking' | 'pilot-analytics' | 'greenhouse-integration' | 'juicebox-integration' | 'interview-recordings-integration' | 'connected-apps' | 'counting-rules' | 'interview-steps' | 'weekly-email' | 'help';

// Route to tab mapping
export interface RouteConfig {
  path: string;
  tab: TabType;
  bucket: 'control-tower' | 'diagnose' | 'plan' | 'settings';
}

// New route structure mapped to existing tab IDs
export const ROUTE_CONFIG: RouteConfig[] = [
  { path: '/open-req-status', tab: 'open-req-status', bucket: 'control-tower' },
  { path: '/leader', tab: 'leader-view', bucket: 'control-tower' },
  // One application's page, /candidates/<candidateId>: only reached by a link
  // that names one (App.js routes the address with an id, never the bare path).
  { path: '/candidates', tab: 'candidate', bucket: 'control-tower' },
  // Not in the sidebar: reached by its link, which names the groups.
  { path: '/pipeline-review', tab: 'pipeline-review', bucket: 'control-tower' },
  // Super admins only (the sidebar entry and the page both check the role).
  { path: '/benchmarks', tab: 'benchmarks', bucket: 'control-tower' },
  { path: '/organizations', tab: 'organizations', bucket: 'control-tower' },
  // Help: how to use PlatoVue (/help, /help/<article>).
  { path: '/help', tab: 'help', bucket: 'control-tower' },
  { path: '/settings/org-structure', tab: 'org-structure', bucket: 'settings' },
  // Command Center (default landing)
  { path: '/', tab: 'command-center', bucket: 'control-tower' },
  { path: '/command-center', tab: 'command-center', bucket: 'control-tower' },

  // Ops view (legacy Control Tower)
  { path: '/ops', tab: 'control-tower', bucket: 'control-tower' },

  // Ask PlatoVue (top-level)
  { path: '/ask', tab: 'ask', bucket: 'control-tower' },

  // Diagnose bucket
  { path: '/diagnose/overview', tab: 'overview', bucket: 'diagnose' },
  { path: '/diagnose/recruiter', tab: 'recruiter', bucket: 'diagnose' },
  { path: '/diagnose/activity', tab: 'activity', bucket: 'diagnose' },
  { path: '/diagnose/hiring-managers', tab: 'hiring-managers', bucket: 'diagnose' },
  { path: '/diagnose/bottlenecks', tab: 'bottlenecks', bucket: 'diagnose' },
  { path: '/diagnose/quality', tab: 'quality', bucket: 'diagnose' },
  { path: '/diagnose/offers', tab: 'offers', bucket: 'diagnose' },
  { path: '/diagnose/sources', tab: 'source-mix', bucket: 'diagnose' },
  { path: '/diagnose/velocity', tab: 'velocity', bucket: 'diagnose' },
  { path: '/diagnose/interviewers', tab: 'interviewers', bucket: 'diagnose' },
  { path: '/diagnose/interview-calendar', tab: 'interview-calendar', bucket: 'diagnose' },
  { path: '/diagnose/sourcers', tab: 'sourcers', bucket: 'diagnose' },
  { path: '/diagnose/character-sheets', tab: 'character-sheets', bucket: 'diagnose' },

  // Plan bucket
  { path: '/plan/hiring-blueprint', tab: 'hiring-blueprint', bucket: 'plan' },
  { path: '/plan/capacity', tab: 'capacity', bucket: 'plan' },
  { path: '/plan/forecast', tab: 'forecasting', bucket: 'plan' },
  { path: '/plan/scenarios', tab: 'scenarios', bucket: 'plan' },
  { path: '/plan/on-track', tab: 'on-track-plan', bucket: 'plan' },

  // Data Health (under Diagnose — diagnostic, not configuration)
  { path: '/diagnose/data-health', tab: 'data-health', bucket: 'diagnose' },

  // Settings bucket
  { path: '/settings/sla', tab: 'sla-settings', bucket: 'settings' },
  { path: '/settings/pipeline-targets', tab: 'pipeline-benchmarks', bucket: 'settings' },
  { path: '/settings/ai', tab: 'ai-settings', bucket: 'settings' },
  { path: '/settings/org', tab: 'org-settings', bucket: 'settings' },
  { path: '/settings/privacy', tab: 'privacy', bucket: 'settings' },
  { path: '/settings/stage-mapping', tab: 'stage-mapping', bucket: 'settings' },
  { path: '/settings/status-mapping', tab: 'status-mapping', bucket: 'settings' },
  { path: '/settings/column-mapping', tab: 'column-mapping', bucket: 'settings' },
  { path: '/settings/data-masking', tab: 'data-masking', bucket: 'settings' },
  { path: '/settings/pilot-analytics', tab: 'pilot-analytics', bucket: 'settings' },
  { path: '/settings/integrations/greenhouse', tab: 'greenhouse-integration', bucket: 'settings' },
  { path: '/settings/integrations/juicebox', tab: 'juicebox-integration', bucket: 'settings' },
  { path: '/settings/integrations/interview-recordings', tab: 'interview-recordings-integration', bucket: 'settings' },
  { path: '/settings/connected-apps', tab: 'connected-apps', bucket: 'settings' },
  { path: '/settings/counting-rules', tab: 'counting-rules', bucket: 'settings' },
  { path: '/settings/interview-steps', tab: 'interview-steps', bucket: 'settings' },
  { path: '/settings/weekly-email', tab: 'weekly-email', bucket: 'settings' },
];

// Legacy routes that redirect to new paths
export const LEGACY_REDIRECTS: Record<string, string> = {
  '/overview': '/diagnose/overview',
  '/recruiter': '/diagnose/recruiter',
  '/activity': '/diagnose/activity',
  '/productivity': '/diagnose/activity',
  '/hiring-managers': '/diagnose/hiring-managers',
  '/quality': '/diagnose/quality',
  '/source-mix': '/diagnose/sources',
  '/velocity': '/diagnose/velocity',
  '/interviewers': '/diagnose/interviewers',
  '/sourcers': '/diagnose/sourcers',
  '/capacity': '/plan/capacity',
  '/forecasting': '/plan/forecast',
  '/data-health': '/diagnose/data-health',
  '/settings/data-health': '/diagnose/data-health',
  '/diagnose/source-mix': '/diagnose/sources',
  '/diagnose/source-effectiveness': '/diagnose/sources',
  '/plan/forecasting': '/plan/forecast',
};

/**
 * Pages folded into another as a view (2026-10-16): HM friction is a view of
 * Hiring managers. The old addresses stay valid and redirect to the page with
 * the view named in `?view=`; the other query parameters (dates, recruiters,
 * ...) travel along. An empty `view` means the page has no such view any more
 * (the Rebalancer, retired 2026-10-19 into Capacity): the redirect drops it.
 */
export const FOLDED_ROUTES: Record<string, { path: string; view: string; tab: TabType }> = {
  '/diagnose/hm-friction': { path: '/diagnose/hiring-managers', view: 'friction', tab: 'hiring-managers' },
  '/hm-friction': { path: '/diagnose/hiring-managers', view: 'friction', tab: 'hiring-managers' },
  '/plan/rebalancer': { path: '/plan/capacity', view: '', tab: 'capacity' },
};

/** The tab ids that are now views, with the page that holds them and the `?view=` that opens them. */
const FOLDED_TABS: Partial<Record<TabType, { path: string; view: string }>> = {
  'hm-friction': { path: '/diagnose/hiring-managers', view: 'friction' },
  // Retired: a stored navigation target still lands on Capacity.
  'capacity-rebalancer': { path: '/plan/capacity', view: '' },
};

/** An address with its view set and every other parameter kept (replacing any `view` already there). */
export function withView(path: string, search: string, view: string): string {
  const params = new URLSearchParams(search);
  if (view) params.set('view', view);
  else params.delete('view');
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** Views that no longer exist, by page: a link naming one lands on the page itself. */
const RETIRED_VIEWS: Record<string, string> = {
  '/plan/capacity': 'rebalancer',
};

/**
 * The address a link to a retired view (`/plan/capacity?view=rebalancer`)
 * lands on: the page with that view dropped and every other parameter kept.
 * Null when the address names no retired view.
 */
export function retiredViewRedirect(pathname: string, search = ''): string | null {
  const retired = RETIRED_VIEWS[pathname];
  if (!retired || new URLSearchParams(search).get('view') !== retired) return null;
  return withView(pathname, search, '');
}

/** Whether the redirect for this address already carries its own query (folded pages, retired views). */
export function redirectOwnsQuery(pathname: string, search = ''): boolean {
  return !!FOLDED_ROUTES[pathname] || retiredViewRedirect(pathname, search) !== null;
}

// Bucket default routes. The shell (AppLayoutV2) resolves a bare /settings per
// role instead: Import for an admin, Data masking for a member. The static
// entry stays so /settings reads as a known address.
export const BUCKET_DEFAULTS: Record<string, string> = {
  '/diagnose': '/diagnose/overview',
  '/plan': '/plan/capacity',
  '/settings': '/settings/sla',
};

// Get tab from URL path
export function getTabFromPath(address: string): TabType {
  // An address may carry a query (a view's link): the path decides the tab.
  const pathname = address.split('?')[0];
  // Check for exact match first
  const route = ROUTE_CONFIG.find(r => r.path === pathname);
  if (route) return route.tab;

  // Check for path prefix matches (e.g., /diagnose/recruiter/123)
  for (const r of ROUTE_CONFIG) {
    if (pathname.startsWith(r.path + '/')) {
      return r.tab;
    }
  }

  const folded = FOLDED_ROUTES[pathname];
  if (folded) return folded.tab;

  // Check legacy routes
  const legacyRedirect = LEGACY_REDIRECTS[pathname];
  if (legacyRedirect) {
    return getTabFromPath(legacyRedirect);
  }

  // Default to command center
  return 'command-center';
}

// Get new path from tab ID (for URL updates)
export function getPathFromTab(tab: TabType): string {
  const folded = FOLDED_TABS[tab];
  if (folded) return withView(folded.path, '', folded.view);
  const route = ROUTE_CONFIG.find(r => r.tab === tab);
  return route?.path || '/';
}

/**
 * Where a link to a tab goes, with what its params carry: the recruiter
 * page nests the recruiter id; Sourcers opens its Outreach view when a link
 * asks for it (Ask's outreach answers). Every other tab is its canonical path.
 */
export function getNavigationPath(tab: TabType, params?: Record<string, string>): string {
  const basePath = getPathFromTab(tab);

  // Only recruiter supports a nested identifier today; keep everything else as canonical paths.
  if (tab === 'recruiter') {
    const recruiterId = params?.recruiterId || params?.recruiter_id || params?.id;
    if (recruiterId) return `${basePath}/${encodeURIComponent(recruiterId)}`;
  }

  if (tab === 'sourcers' && params?.view === 'outreach') return `${basePath}?view=outreach`;

  return basePath;
}

// Check if a path should redirect
export function getRedirectPath(pathname: string, search = ''): string | null {
  const retired = retiredViewRedirect(pathname, search);
  if (retired) return retired;

  // A folded page goes to its parent with the view named, keeping the other parameters.
  const folded = FOLDED_ROUTES[pathname];
  if (folded) return withView(folded.path, search, folded.view);

  // Check legacy redirects
  if (LEGACY_REDIRECTS[pathname]) {
    return LEGACY_REDIRECTS[pathname];
  }

  // Check bucket defaults
  if (BUCKET_DEFAULTS[pathname]) {
    return BUCKET_DEFAULTS[pathname];
  }

  return null;
}

/**
 * The one id an address `<base>/<id>` names, decoded; null for the base page
 * itself, a deeper address or an id that does not decode.
 */
export function pathIdAfter(base: string, pathname: string): string | null {
  if (!pathname.startsWith(`${base}/`)) return null;
  const rest = pathname.slice(base.length + 1).replace(/\/+$/, '');
  if (!rest || rest.includes('/')) return null;
  try { return decodeURIComponent(rest); } catch { return null; }
}

export interface ParsedUrl {
  tab: TabType;
  recruiterId?: string;
  reqId?: string;
  /** A hiring manager's own page (/diagnose/hiring-managers/<id>). */
  hiringManagerId?: string;
  /** One application's page (/candidates/<id>); never an id the import would not keep as one. */
  candidateId?: string;
}

// Parse URL and extract tab + params
export function parseUrl(pathname: string, search: string): ParsedUrl {
  const tab = getTabFromPath(pathname);
  const result: ParsedUrl = { tab };

  // Extract recruiter ID from path or query params
  const recruiterMatch = pathname.match(/\/diagnose\/recruiter\/([^/]+)/);
  if (recruiterMatch) {
    result.recruiterId = recruiterMatch[1];
  } else {
    const params = new URLSearchParams(search);
    const idParam = params.get('id');
    if (idParam && tab === 'recruiter') {
      result.recruiterId = idParam;
    }
  }

  if (tab === 'hiring-managers') {
    const hiringManagerId = pathIdAfter(getPathFromTab('hiring-managers'), pathname);
    if (hiringManagerId) result.hiringManagerId = hiringManagerId;
  }

  if (tab === 'candidate') {
    const candidateId = pathIdAfter(getPathFromTab('candidate'), pathname);
    if (candidateId && usableIdCell(candidateId) === candidateId) result.candidateId = candidateId;
  }

  // Extract req ID for on-track plan deep links
  if (tab === 'on-track-plan') {
    const params = new URLSearchParams(search);
    const reqParam = params.get('req');
    if (reqParam) {
      result.reqId = reqParam;
    }
  }

  return result;
}

export default ROUTE_CONFIG;
