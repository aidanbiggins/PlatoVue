/**
 * What a `tab_view` event says beyond the screen itself (plan item 7, slice 2):
 * which sidebar row the screen belongs to, how the person got there, which
 * `?view=` of the page is on, on what size of screen, and whether the data
 * is the example data. Pure, so the counts the sidebar fold is built from
 * can be checked in tests.
 *
 * Nothing here carries an id, a name or typed text: `nav` is a sidebar row
 * id from the catalog, `via` and `viewport` are fixed words, and `view` is
 * kept only when it is a short plain token.
 */
import { FOLDED_ROUTES, LEGACY_REDIRECTS, ROUTE_CONFIG, getTabFromPath, type TabType } from '../routes/routes';
import type { NavCatalog } from './navLayout';

/** How a person reached a screen. Anything not marked by the caller is a link (a CTA, a name, a deep link, Back). */
export type NavVia = 'sidebar' | 'sidebar_fold' | 'finder' | 'related' | 'tab_bar' | 'phone_strip' | 'link' | 'email';

/** What a person did with the sidebar's fold (`nav_fold` event; the fold itself comes later). */
export type NavFoldAction = 'open' | 'keep' | 'tuck' | 'restore';

export type Viewport = 'mobile' | 'desktop';

/** The `tab_view` properties, in full. */
export type TabViewPayload = {
  tab: string;
  subTab: string;
  path: string;
  nav: string | null;
  via: NavVia;
  view: string | null;
  viewport: Viewport;
  example: boolean;
};

function normalizePath(pathname: string): string {
  const bare = pathname.split('#')[0].split('?')[0];
  const stripped = bare.replace(/\/+$/, '');
  return stripped === '' ? '/' : stripped;
}

/** Whether the route table knows the address (getTabFromPath falls back to Command Center for any other). */
function isKnownPath(pathname: string): boolean {
  const path = normalizePath(pathname);
  if (ROUTE_CONFIG.some(r => r.path === path || (r.path !== '/' && path.startsWith(`${r.path}/`)))) return true;
  return !!FOLDED_ROUTES[path] || !!LEGACY_REDIRECTS[path];
}

/** The catalog's rows: top-level pages and every section's pages (sections themselves are not rows). */
function catalogRows(catalog: NavCatalog): Set<string> {
  const rows = new Set<string>();
  for (const id of catalog.top) if (!catalog.groups[id]) rows.add(id);
  for (const items of Object.values(catalog.groups)) for (const id of items) rows.add(id);
  return rows;
}

const PLAN_LEAF_TO_ID: Partial<Record<TabType, string>> = {
  'hiring-blueprint': 'hiring-blueprint',
  capacity: 'capacity',
  'capacity-rebalancer': 'capacity',
  forecasting: 'forecasting',
  scenarios: 'scenarios',
  'on-track-plan': 'on-track',
};

/** A route leaf as the nav id it is opened by, before folds; null for screens that are never a row. */
function leafNavId(leaf: TabType): string | null {
  if (leaf === 'command-center' || leaf === 'control-tower') return 'group:command-center';
  if (leaf === 'ask') return 'tab:ask-platovue';
  if (leaf === 'open-req-status' || leaf === 'leader-view') return `tab:${leaf}`;
  if (leaf === 'hm-friction') return 'diagnose:hiring-managers';
  const plan = PLAN_LEAF_TO_ID[leaf];
  if (plan) return `plan:${plan}`;
  const route = ROUTE_CONFIG.find(r => r.tab === leaf);
  if (route?.bucket === 'diagnose') return `diagnose:${leaf}`;
  return null;
}

/**
 * The sidebar row a route leaf belongs to: a folded view (Velocity, Productivity,
 * HM friction) counts for the row that holds it. Null when the leaf is not a row
 * (Data health, Settings, Help, a candidate's page, the staff pages).
 */
export function navRowOfLeaf(leaf: TabType, catalog: NavCatalog): string | null {
  const id = leafNavId(leaf);
  if (!id) return null;
  const rows = catalogRows(catalog);
  if (rows.has(id)) return id;
  // A view folded into a row (components/v2/pageFolds.ts, carried in the catalog).
  for (const [row, views] of Object.entries(catalog.folds ?? {})) {
    if (views.includes(id) && rows.has(row)) return row;
  }
  return null;
}

/** The sidebar row an address belongs to; null for an address the route table does not know. */
export function navRowOfPath(pathname: string, catalog: NavCatalog): string | null {
  if (!isKnownPath(pathname)) return null;
  return navRowOfLeaf(getTabFromPath(normalizePath(pathname)), catalog);
}

/** The page's `?view=` (HM friction, Sourcers' outreach), when it is a plain token; anything else is dropped. */
export function viewOf(search: string): string | null {
  const view = new URLSearchParams(search).get('view');
  return view && /^[a-z][a-z0-9-]{0,39}$/.test(view) ? view : null;
}

/**
 * Whether a navigation from the address on screen to `to` keeps the same
 * screen and view, so no new tab_view follows and a via marker must be let go.
 * The same page with its ?view= dropped (Hiring managers from HM friction) is
 * a new tab_view, so the marker goes with it.
 */
export function navKeepsTabView(to: string, pathname: string, search: string): boolean {
  const [path, query = ''] = to.split('#')[0].split('?');
  return normalizePath(path) === normalizePath(pathname) && viewOf(query ? `?${query}` : '') === viewOf(search);
}

/** One tab_view per screen and view: a filter change rewrites the query but not the view. */
export function tabViewKey(screenKey: string, view: string | null): string {
  return `${screenKey}|${view ?? ''}`;
}

/** The same split session_started uses. */
export function viewportOf(width: number): Viewport {
  return width < 768 ? 'mobile' : 'desktop';
}

// ── The via marker ──────────────────────────────────────────
// A caller that knows how the person is moving (the sidebar, the finder, a
// strip) drops a marker just before it navigates. A marker without a path is
// given one by the shell's navigation call in the same click; one that is
// never given a path is gone by the next task. The next tab_view takes the
// marker whatever it holds: it counts only when its path is the screen's.

interface ViaMarker { via: NavVia; path: string | null }
let marker: ViaMarker | null = null;

/** Note how the next navigation is made; `to` when the caller knows where it goes. */
export function markNavVia(via: NavVia, to?: string): void {
  const next: ViaMarker = { via, path: to === undefined ? null : normalizePath(to) };
  marker = next;
  if (next.path === null) {
    setTimeout(() => { if (marker === next && next.path === null) marker = null; }, 0);
  }
}

/** The shell's navigation call: a marker dropped without a path in this click goes with `to`. */
export function bindNavVia(to: string): void {
  if (marker && marker.path === null) marker = { via: marker.via, path: normalizePath(to) };
}

/** Drops any marker (a click that stays on the page it is on). */
export function clearNavVia(): void {
  marker = null;
}

/** The marker as it stands, for tests. */
export function pendingNavVia(): Readonly<ViaMarker> | null {
  return marker;
}

/** How the screen at `pathname` was reached. The marker is used up either way. */
export function takeNavVia(pathname: string): NavVia {
  const taken = marker;
  marker = null;
  return taken && taken.path !== null && taken.path === normalizePath(pathname) ? taken.via : 'link';
}

// ── The payload ─────────────────────────────────────────────

export interface TabViewInput {
  tab: string;
  subTab: string;
  path: string;
  /** The page's view (viewOf), or null. */
  view: string | null;
  /** The sidebar row, or null when the screen is not one (navRowOfPath; null on the phone home and Import). */
  nav: string | null;
  via: NavVia;
  viewportWidth: number;
  /** The loaded data is the example data (importSource 'demo'). */
  example: boolean;
}

export function buildTabViewPayload(input: TabViewInput): TabViewPayload {
  return {
    tab: input.tab,
    subTab: input.subTab,
    path: input.path,
    nav: input.nav,
    via: input.via,
    view: input.view,
    viewport: viewportOf(input.viewportWidth),
    example: input.example === true,
  };
}

// ── Finder picks ────────────────────────────────────────────

const ENTITY_KINDS = new Set(['recruiter', 'hm', 'role', 'department', 'team']);

/**
 * What kind of result was picked in the finder: never the query and never the
 * address (an entity's address carries its id).
 */
export function finderPickKind(item: { key: string; target: { kind: string } }): string {
  if (item.key === 'help-search') return 'help';
  if (item.key.startsWith('entity:')) {
    const kind = item.key.split(':')[1];
    return ENTITY_KINDS.has(kind) ? kind : 'entity';
  }
  if (item.target.kind === 'settings') return 'settings';
  if (item.target.kind === 'path') return 'view';
  return 'page';
}
