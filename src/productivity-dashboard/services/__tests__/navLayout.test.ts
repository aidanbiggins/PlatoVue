/**
 * The sidebar arrangement: saved arrangements are made whole against the
 * app, moves keep every page exactly once, removing never deletes, and the
 * phone's page strip follows the sidebar.
 */
import {
  bucketOrder,
  defaultNavLayout,
  isDefaultNavLayout,
  moveNavEntry,
  normalizeNavLayout,
  removeNavEntry,
  resolveNav,
  restoreNavEntry,
  stepNavEntry,
  isGroupId,
  NAV_LAYOUT_VERSION,
  type NavCatalog,
} from '../navLayout';

const catalog: NavCatalog = {
  top: ['group:results', 'tab:open-req-status', 'tab:leader-view', 'tab:ask-platovue', 'group:plan'],
  groups: {
    'group:results': ['diagnose:overview', 'diagnose:recruiter', 'diagnose:interview-calendar', 'diagnose:offers'],
    'group:plan': ['plan:capacity', 'plan:forecasting', 'plan:on-track'],
  },
};
const T = new Date('2026-09-28T12:00:00Z');
const everyId = (l: ReturnType<typeof defaultNavLayout>) => [...l.top, ...Object.values(l.groups).flat()].sort();

describe('normalizeNavLayout', () => {
  it('gives the default for nothing saved, a different version, or junk', () => {
    const def = defaultNavLayout(catalog);
    for (const saved of [null, undefined, 'x', 42, { version: 1, top: [] }, []]) {
      const l = normalizeNavLayout(saved, catalog);
      expect(l.top).toEqual(def.top);
      expect(l.groups).toEqual(def.groups);
      expect(l.removed).toEqual([]);
    }
  });

  it('drops pages the app no longer has, places each page once, and keeps sections out of sections', () => {
    const l = normalizeNavLayout({
      version: 2,
      top: ['tab:ask-platovue', 'diagnose:offers', 'group:plan', 'group:results', 'tab:gone', 'diagnose:offers'],
      groups: { 'group:results': ['diagnose:recruiter', 'diagnose:offers', 'group:plan', 'plan:capacity'], 'group:plan': ['plan:forecasting', 7], 'group:old': ['diagnose:overview'] },
      removed: ['tab:leader-view', 'tab:gone', 'tab:leader-view'],
      updatedAt: '2026-09-01T00:00:00Z',
    }, catalog);
    expect(l.top).toEqual(['tab:ask-platovue', 'diagnose:offers', 'group:plan', 'group:results', 'tab:open-req-status', 'tab:leader-view']);
    expect(l.groups['group:results']).toEqual(['diagnose:overview', 'diagnose:recruiter', 'diagnose:interview-calendar', 'plan:capacity']);
    expect(l.groups['group:plan']).toEqual(['plan:forecasting', 'plan:on-track']);
    expect(l.removed).toEqual(['tab:leader-view']);
    expect(everyId(l)).toEqual(everyId(defaultNavLayout(catalog)));
    expect(l.updatedAt).toBe('2026-09-01T00:00:00Z');
  });

  it('keeps a folded row out of Removed when the arrangement kept one of the pages folded into it', () => {
    const folded: NavCatalog = { top: ['group:p'], groups: { 'group:p': ['diagnose:bottlenecks'] }, folds: { 'diagnose:bottlenecks': ['diagnose:velocity', 'diagnose:quality'] } };
    // Saved before the fold: Bottlenecks put away, Velocity and Quality kept.
    const kept = normalizeNavLayout({ version: 2, top: ['group:p'], groups: { 'group:p': ['diagnose:velocity', 'diagnose:quality'] }, removed: ['diagnose:bottlenecks'], updatedAt: '2026-10-20T00:00:00Z' }, folded);
    expect(kept.removed).toEqual([]);
    expect(kept.groups['group:p']).toEqual(['diagnose:bottlenecks']);
    // All three put away: the row stays put away.
    const all = normalizeNavLayout({ version: 2, top: ['group:p'], groups: { 'group:p': [] }, removed: ['diagnose:bottlenecks', 'diagnose:velocity', 'diagnose:quality'], updatedAt: '2026-10-20T00:00:00Z' }, folded);
    expect(all.removed).toEqual(['diagnose:bottlenecks']);
  });

  it('puts a page added to the app after its default neighbour, even in a rearranged section', () => {
    const saved = { version: 2, top: [...catalog.top], groups: { 'group:results': ['diagnose:offers', 'diagnose:overview', 'diagnose:recruiter'], 'group:plan': ['plan:forecasting', 'plan:capacity', 'plan:on-track'] }, removed: [], updatedAt: T.toISOString() };
    const l = normalizeNavLayout(saved, catalog);
    // interview-calendar is new: the default has it after recruiter.
    expect(l.groups['group:results']).toEqual(['diagnose:offers', 'diagnose:overview', 'diagnose:recruiter', 'diagnose:interview-calendar']);
  });
});

describe('the 2026-10-16 regroup', () => {
  it('is version 2, so an arrangement saved under the old sidebar resets to the new default', () => {
    expect(NAV_LAYOUT_VERSION).toBe(2);
    const old = { version: 1, top: ['group:command-center', 'tab:ask-platovue', 'group:plan'], groups: { 'group:command-center': ['diagnose:overview'], 'group:plan': ['plan:capacity'] }, removed: ['diagnose:offers'], updatedAt: '2026-10-01T00:00:00Z' };
    const l = normalizeNavLayout(old, catalog);
    expect(l.top).toEqual(catalog.top);
    expect(l.groups).toEqual(catalog.groups);
    expect(l.removed).toEqual([]);
  });

  it('treats Command Center as a page that happens to keep a group id, not as a section', () => {
    expect(isGroupId('group:command-center')).toBe(false);
    expect(isGroupId('group:roles')).toBe(true);
    const home: NavCatalog = { top: ['group:command-center', 'tab:ask-platovue', 'group:roles'], groups: { 'group:roles': ['tab:open-req-status'] } };
    const l = defaultNavLayout(home, T);
    expect(resolveNav(l).entries).toEqual([{ kind: 'page', id: 'group:command-center' }, { kind: 'page', id: 'tab:ask-platovue' }, { kind: 'group', id: 'group:roles', items: ['tab:open-req-status'] }]);
    // It moves like a page: into a section, and a saved top level keeps it once.
    const moved = moveNavEntry(l, 'group:command-center', 'group:roles', 0, T);
    expect(moved.groups['group:roles']).toEqual(['group:command-center', 'tab:open-req-status']);
    expect(normalizeNavLayout(moved, home).groups['group:roles']).toEqual(['group:command-center', 'tab:open-req-status']);
  });
});

describe('moves', () => {
  it('reorders within a section, moves a page between sections and to the top level, and keeps each page once', () => {
    let l = defaultNavLayout(catalog, T);
    l = moveNavEntry(l, 'diagnose:offers', 'group:results', 0, T);
    expect(l.groups['group:results'][0]).toBe('diagnose:offers');
    l = moveNavEntry(l, 'diagnose:interview-calendar', 'group:plan', 1, T);
    expect(l.groups['group:plan']).toEqual(['plan:capacity', 'diagnose:interview-calendar', 'plan:forecasting', 'plan:on-track']);
    l = moveNavEntry(l, 'plan:capacity', 'top', 0, T);
    expect(l.top[0]).toBe('plan:capacity');
    l = moveNavEntry(l, 'group:plan', 'top', 1, T);
    expect(l.top.slice(0, 2)).toEqual(['plan:capacity', 'group:plan']);
    expect(everyId(l)).toEqual(everyId(defaultNavLayout(catalog)));
  });

  it('will not put a section inside a section, or move to a section that does not exist', () => {
    const l = defaultNavLayout(catalog, T);
    expect(moveNavEntry(l, 'group:plan', 'group:results', 0)).toBe(l);
    expect(moveNavEntry(l, 'diagnose:offers', 'group:nope', 0)).toBe(l);
    expect(moveNavEntry(l, 'tab:nope', 'top', 0)).toBe(l);
  });

  it('stamps the time of each change, so the latest arrangement wins across devices', () => {
    const later = new Date('2026-09-29T08:00:00Z');
    expect(moveNavEntry(defaultNavLayout(catalog, T), 'tab:leader-view', 'top', 0, later).updatedAt).toBe(later.toISOString());
  });
});

describe('removing and restoring', () => {
  it('tucks a page away where it was and brings it back to the same place', () => {
    const base = moveNavEntry(defaultNavLayout(catalog, T), 'diagnose:offers', 'group:results', 1, T);
    const removed = removeNavEntry(base, 'diagnose:offers', T);
    expect(removed.groups).toEqual(base.groups);
    const view = resolveNav(removed);
    const cc = view.entries.find(e => e.id === 'group:results');
    expect(cc && cc.kind === 'group' ? cc.items : []).not.toContain('diagnose:offers');
    expect(view.removed).toEqual([{ kind: 'page', id: 'diagnose:offers' }]);
    expect(restoreNavEntry(removed, 'diagnose:offers', T).groups['group:results'][1]).toBe('diagnose:offers');
    expect(resolveNav(restoreNavEntry(removed, 'diagnose:offers', T)).removed).toEqual([]);
  });

  it('removes a section with its pages; a page removed on its own stays listed on its own', () => {
    let l = removeNavEntry(defaultNavLayout(catalog, T), 'plan:forecasting', T);
    l = removeNavEntry(l, 'group:plan', T);
    const view = resolveNav(l);
    expect(view.entries.map(e => e.id)).not.toContain('group:plan');
    expect(view.removed.map(e => e.id)).toEqual(['plan:forecasting', 'group:plan']);
    // The section counts only the pages that come back with it.
    expect(view.removed[1]).toEqual({ kind: 'group', id: 'group:plan', items: ['plan:capacity', 'plan:on-track'] });
    l = restoreNavEntry(l, 'group:plan', T);
    expect(resolveNav(l).removed.map(e => e.id)).toEqual(['plan:forecasting']);
  });

  it('leaves out pages the organization does not have, shown or removed', () => {
    const l = removeNavEntry(defaultNavLayout(catalog, T), 'plan:on-track', T);
    const view = resolveNav(l, id => id !== 'plan:on-track');
    expect(view.removed).toEqual([]);
    expect(JSON.stringify(view.entries)).not.toContain('plan:on-track');
  });
});

describe('bucketOrder', () => {
  it('lists a bucket\'s pages in the sidebar\'s order, wherever they sit, without the removed ones', () => {
    let l = defaultNavLayout(catalog, T);
    l = moveNavEntry(l, 'diagnose:offers', 'top', 0, T);
    l = moveNavEntry(l, 'diagnose:recruiter', 'group:plan', 0, T);
    l = removeNavEntry(l, 'diagnose:overview', T);
    expect(bucketOrder(l, 'diagnose')).toEqual(['offers', 'interview-calendar', 'recruiter']);
    expect(bucketOrder(l, 'plan', id => id !== 'plan:on-track')).toEqual(['capacity', 'forecasting']);
  });
});

it('knows the default arrangement', () => {
  expect(isDefaultNavLayout(defaultNavLayout(catalog), catalog)).toBe(true);
  expect(isDefaultNavLayout(removeNavEntry(defaultNavLayout(catalog), 'tab:leader-view'), catalog)).toBe(false);
  expect(isDefaultNavLayout(moveNavEntry(defaultNavLayout(catalog), 'tab:leader-view', 'top', 0), catalog)).toBe(false);
});

describe('stepNavEntry (the keyboard)', () => {
  const flat = (l: ReturnType<typeof defaultNavLayout>) => l.top.flatMap(id => (id.startsWith('group:') ? [id, ...l.groups[id].map(c => `  ${c}`)] : [id]));

  it('steps a page past its neighbours, out of its section at either end, and into the next section', () => {
    let l = defaultNavLayout(catalog, T);
    l = stepNavEntry(l, 'diagnose:recruiter', -1);
    expect(l.groups['group:results'].slice(0, 2)).toEqual(['diagnose:recruiter', 'diagnose:overview']);
    l = stepNavEntry(l, 'diagnose:recruiter', -1);
    expect(l.top.slice(0, 2)).toEqual(['diagnose:recruiter', 'group:results']);
    l = stepNavEntry(l, 'diagnose:recruiter', 1);
    expect(l.groups['group:results'][0]).toBe('diagnose:recruiter');
    // The last page of a section steps out below it.
    l = stepNavEntry(l, 'diagnose:offers', 1);
    expect(flat(l).indexOf('diagnose:offers')).toBe(flat(l).indexOf('  diagnose:interview-calendar') + 1);
    // A top-level page steps into the section below it, first.
    l = stepNavEntry(l, 'tab:ask-platovue', 1);
    expect(l.groups['group:plan'][0]).toBe('tab:ask-platovue');
    // From below, a section's last page is the next stop.
    let m = defaultNavLayout(catalog, T);
    m = stepNavEntry(m, 'tab:open-req-status', -1);
    expect(m.groups['group:results'].slice(-1)).toEqual(['tab:open-req-status']);
  });

  it('skips removed pages and ones the organization does not have, and stops at the ends', () => {
    let l = removeNavEntry(defaultNavLayout(catalog, T), 'plan:forecasting', T);
    l = stepNavEntry(l, 'plan:on-track', -1, id => id !== 'plan:on-track');
    expect(l.groups['group:plan']).toEqual(['plan:capacity', 'plan:forecasting', 'plan:on-track']);
    // Capacity steps out above Plan; On-Track, with Forecasting removed, is then first and follows it out.
    l = stepNavEntry(defaultNavLayout(catalog, T), 'plan:capacity', -1);
    l = stepNavEntry(removeNavEntry(l, 'plan:forecasting', T), 'plan:on-track', -1);
    expect(l.top.slice(-3)).toEqual(['plan:capacity', 'plan:on-track', 'group:plan']);
    expect(l.groups['group:plan']).toEqual(['plan:forecasting']);
    const first = defaultNavLayout(catalog, T);
    expect(stepNavEntry(first, 'group:results', -1)).toBe(first);
  });

  it('steps a section past the top-level entry beside it', () => {
    let l = stepNavEntry(defaultNavLayout(catalog, T), 'group:plan', -1);
    expect(l.top).toEqual(['group:results', 'tab:open-req-status', 'tab:leader-view', 'group:plan', 'tab:ask-platovue']);
    l = stepNavEntry(l, 'group:results', 1);
    expect(l.top[0]).toBe('tab:open-req-status');
  });
});
