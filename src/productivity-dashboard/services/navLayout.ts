/**
 * The sidebar as each person arranges it: the order of the sections and of
 * the pages in them, pages moved from one section to another, and what they
 * have put away under "Removed". It is saved with their preferences, so it
 * follows them to every browser and device.
 *
 * Nothing is ever deleted. A removed page keeps its place, stays reachable
 * by its link and under Removed, and comes back where it was. Pages added to
 * the app later appear where the default puts them.
 *
 * Ids: a section is `group:<id>`; a page is `<bucket>:<id>`, where the
 * bucket is `tab` (a top-level page), `diagnose` or `plan`. Command Center is
 * the one page whose id starts with `group:`.
 */

/**
 * 2 (2026-10-16): the sidebar was regrouped (Roles, Results, People, Process,
 * Plan; Command Center on its own). A saved version-1 arrangement resets to
 * the new default.
 */
export const NAV_LAYOUT_VERSION = 2;

export interface NavLayout {
  version: typeof NAV_LAYOUT_VERSION;
  /** The sidebar from the top: sections and single pages. */
  top: string[];
  /** Each section's pages, in order. */
  groups: Record<string, string[]>;
  /** Put away: pages and sections, each keeping its place for when it comes back. */
  removed: string[];
  /** When this arrangement was made (for the record; the server's revision orders saves, not this). */
  updatedAt: string;
}

/** The app's own arrangement: the sections, their pages, and the top-level order. */
export interface NavCatalog {
  top: string[];
  groups: Record<string, string[]>;
  /** Rows that stand for pages folded into them: the row's page id → the other views' ids (components/v2/pageFolds.ts). */
  folds?: Record<string, string[]>;
}

export type NavEntry =
  | { kind: 'group'; id: string; items: string[] }
  | { kind: 'page'; id: string };

/**
 * Ids that start with `group:` but are pages, not sections: Command Center
 * keeps the id its access rows were saved under (`group:command-center`) and
 * sits on the top level as a page of its own.
 */
const PAGE_GROUP_IDS: ReadonlySet<string> = new Set(['group:command-center']);

/** Whether an id names a section (a list of pages) rather than a page. */
export const isGroupId = (id: string) => id.startsWith('group:') && !PAGE_GROUP_IDS.has(id);

/** `diagnose:quality` → { bucket: 'diagnose', id: 'quality' }. */
export function parseNavId(id: string): { bucket: string; id: string } {
  const at = id.indexOf(':');
  return { bucket: id.slice(0, at), id: id.slice(at + 1) };
}

export function defaultNavLayout(catalog: NavCatalog, now = new Date()): NavLayout {
  return {
    version: NAV_LAYOUT_VERSION,
    top: [...catalog.top],
    groups: Object.fromEntries(Object.entries(catalog.groups).map(([g, items]) => [g, [...items]])),
    removed: [],
    updatedAt: now.toISOString(),
  };
}

const asStrings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

/**
 * A saved arrangement made whole against today's app: unknown ids dropped,
 * each page and section placed exactly once, sections never inside sections,
 * and anything new placed where the default puts it.
 */
export function normalizeNavLayout(saved: unknown, catalog: NavCatalog): NavLayout {
  const raw = saved as Partial<NavLayout> | null | undefined;
  if (!raw || typeof raw !== 'object' || raw.version !== NAV_LAYOUT_VERSION) return defaultNavLayout(catalog);

  const groupIds = Object.keys(catalog.groups);
  const pageIds = new Set([...catalog.top.filter(id => !isGroupId(id)), ...Object.values(catalog.groups).flat()]);
  const placed = new Set<string>();
  const take = (id: string, allowed: (id: string) => boolean) => {
    if (placed.has(id) || !allowed(id)) return false;
    placed.add(id);
    return true;
  };

  const top = asStrings(raw.top).filter(id => take(id, x => pageIds.has(x) || groupIds.includes(x)));
  const savedGroups = raw.groups && typeof raw.groups === 'object' ? raw.groups as Record<string, unknown> : {};
  const groups: Record<string, string[]> = {};
  for (const g of groupIds) groups[g] = asStrings(savedGroups[g]).filter(id => take(id, x => pageIds.has(x)));

  // Anything not placed goes where the default has it: after the entry that
  // precedes it there, if that entry sits in the same list, else first.
  const place = (list: string[], defaults: string[], id: string) => {
    const before = defaults.slice(0, defaults.indexOf(id)).reverse().find(x => list.includes(x));
    list.splice(before ? list.indexOf(before) + 1 : 0, 0, id);
    placed.add(id);
  };
  for (const id of catalog.top) if (!placed.has(id)) place(top, catalog.top, id);
  for (const [g, items] of Object.entries(catalog.groups)) for (const id of items) if (!placed.has(id)) place(groups[g], items, id);

  const known = new Set([...pageIds, ...groupIds]);
  // A folded page's row stays put away only while the arrangement kept none
  // of the pages folded into it: one saved before the fold that put away
  // Bottlenecks but kept Velocity in view keeps the row (Velocity is a view
  // of it now), rather than losing all three.
  const savedPlaced = new Set([...asStrings(raw.top), ...Object.values(savedGroups).flatMap(asStrings)]);
  const savedRemoved = new Set(asStrings(raw.removed));
  const keptAView = (id: string) => (catalog.folds?.[id] ?? []).some(view => savedPlaced.has(view) && !savedRemoved.has(view));
  const removed = [...savedRemoved].filter(id => known.has(id) && !keptAView(id));
  const updatedAt = typeof raw.updatedAt === 'string' && !Number.isNaN(Date.parse(raw.updatedAt)) ? raw.updatedAt : new Date(0).toISOString();
  return { version: NAV_LAYOUT_VERSION, top, groups, removed, updatedAt };
}

/** Where an entry sits: 'top' or the section holding it. */
export function containerOf(layout: NavLayout, id: string): string | null {
  if (layout.top.includes(id)) return 'top';
  return Object.keys(layout.groups).find(g => layout.groups[g].includes(id)) ?? null;
}

const stamp = (layout: NavLayout, now: Date): NavLayout => ({ ...layout, updatedAt: now.toISOString() });

/**
 * Moves an entry to `container` ('top' or a section) at `index`. A section
 * moves only within the top level. Returns the layout unchanged when the
 * move is not allowed.
 */
export function moveNavEntry(layout: NavLayout, id: string, container: string, index: number, now = new Date()): NavLayout {
  const from = containerOf(layout, id);
  if (!from) return layout;
  if (isGroupId(id) && container !== 'top') return layout;
  if (container !== 'top' && !(container in layout.groups)) return layout;
  const top = layout.top.filter(x => x !== id);
  const groups = Object.fromEntries(Object.entries(layout.groups).map(([g, items]) => [g, items.filter(x => x !== id)]));
  const target = container === 'top' ? top : groups[container];
  target.splice(Math.max(0, Math.min(index, target.length)), 0, id);
  return stamp({ ...layout, top, groups }, now);
}

export function removeNavEntry(layout: NavLayout, id: string, now = new Date()): NavLayout {
  if (layout.removed.includes(id) || !containerOf(layout, id)) return layout;
  return stamp({ ...layout, removed: [...layout.removed, id] }, now);
}

export function restoreNavEntry(layout: NavLayout, id: string, now = new Date()): NavLayout {
  if (!layout.removed.includes(id)) return layout;
  return stamp({ ...layout, removed: layout.removed.filter(x => x !== id) }, now);
}

export interface ResolvedNav {
  /** What the sidebar shows, in order. A section with every page removed still shows, empty. */
  entries: NavEntry[];
  /** Under Removed, in the order they were put away. */
  removed: NavEntry[];
}

/**
 * The sidebar to draw. `available` leaves out pages this organization does
 * not have (a feature switched off): they are neither shown nor listed as
 * removed.
 */
export function resolveNav(layout: NavLayout, available: (id: string) => boolean = () => true): ResolvedNav {
  const hidden = new Set(layout.removed);
  const entry = (id: string): NavEntry | null => {
    // A section this person may not open (member access: none of its pages) is not shown.
    if (isGroupId(id)) return available(id) ? { kind: 'group', id, items: (layout.groups[id] ?? []).filter(x => available(x) && !hidden.has(x)) } : null;
    return available(id) ? { kind: 'page', id } : null;
  };
  const entries = layout.top.filter(id => !hidden.has(id)).map(entry).filter((e): e is NavEntry => e !== null);
  // A removed section lists the pages that come back with it; a page removed
  // on its own is listed on its own, so each can be put back.
  const removed = layout.removed
    .map(id => (isGroupId(id) ? { kind: 'group' as const, id, items: (layout.groups[id] ?? []).filter(x => available(x) && !hidden.has(x)) } : entry(id)))
    .filter((e): e is NavEntry => e !== null);
  return { entries, removed };
}

/**
 * A bucket's pages in the order the person sees them, without the removed
 * ones: the phone's strip of report or plan pages follows the sidebar.
 */
export function bucketOrder(layout: NavLayout, bucket: string, available: (id: string) => boolean = () => true): string[] {
  const hidden = new Set(layout.removed);
  const seen: string[] = [];
  for (const id of layout.top) {
    if (hidden.has(id)) continue;
    const ids = isGroupId(id) ? layout.groups[id] ?? [] : [id];
    for (const x of ids) if (!hidden.has(x) && available(x) && parseNavId(x).bucket === bucket) seen.push(parseNavId(x).id);
  }
  return seen;
}

/** Whether the arrangement is the app's own (nothing to reset). */
export function isDefaultNavLayout(layout: NavLayout, catalog: NavCatalog): boolean {
  const def = defaultNavLayout(catalog);
  return layout.removed.length === 0
    && JSON.stringify(layout.top) === JSON.stringify(def.top)
    && Object.keys(def.groups).every(g => JSON.stringify(layout.groups[g]) === JSON.stringify(def.groups[g]));
}

/**
 * One step up (-1) or down (+1) through the sidebar as it is shown, for the
 * keyboard. A page steps past its neighbours, out of the top or bottom of
 * its section onto the top level, and into a section it meets (last when
 * coming from below, first when coming from above). A section steps past
 * the top-level entry beside it. `shown` leaves out pages the organization
 * does not have; removed entries are skipped.
 */
export function stepNavEntry(layout: NavLayout, id: string, direction: -1 | 1, shown: (id: string) => boolean = () => true, now = new Date()): NavLayout {
  const hidden = new Set(layout.removed);
  const visible = (x: string) => !hidden.has(x) && (isGroupId(x) || shown(x));
  const beside = (container: string, neighbour: string, after: boolean) => {
    const full = (container === 'top' ? layout.top : layout.groups[container] ?? []).filter(x => x !== id);
    return moveNavEntry(layout, id, container, full.indexOf(neighbour) + (after ? 1 : 0), now);
  };
  const topShown = layout.top.filter(visible);
  if (isGroupId(id)) {
    const neighbour = topShown[topShown.indexOf(id) + direction];
    return topShown.includes(id) && neighbour ? beside('top', neighbour, direction === 1) : layout;
  }
  const flat: Array<{ id: string; container: string }> = [];
  for (const t of topShown) {
    flat.push({ id: t, container: 'top' });
    if (isGroupId(t)) for (const c of (layout.groups[t] ?? []).filter(visible)) flat.push({ id: c, container: t });
  }
  const at = flat.findIndex(e => e.id === id);
  if (at < 0) return layout;
  const me = flat[at];
  if (direction === -1) {
    const prev = flat[at - 1];
    if (!prev) return layout;
    if (isGroupId(prev.id)) {
      // Its own section's name: out, above the section. An empty section: in.
      return me.container === prev.id ? beside('top', prev.id, false) : moveNavEntry(layout, id, prev.id, (layout.groups[prev.id] ?? []).length, now);
    }
    return beside(prev.container, prev.id, prev.container !== me.container);
  }
  const next = flat[at + 1];
  if (me.container !== 'top') {
    // The last page of its section steps out, below the section.
    return next && next.container === me.container ? beside(me.container, next.id, true) : beside('top', me.container, true);
  }
  if (!next) return layout;
  return isGroupId(next.id) ? moveNavEntry(layout, id, next.id, 0, now) : beside('top', next.id, true);
}
