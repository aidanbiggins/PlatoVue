import { buildFinderIndex, matchFinder, KEYBOARD_SHORTCUTS } from '../pageFinderIndex';
import { NAV_CATALOG } from '../AppSidebar';
import { isGroupId } from '../../../services/navLayout';
import { SETTINGS_GROUPS, MEMBER_SETTINGS_IDS } from '../settingsNav';

// AppSidebar (the catalog's home) reads these; the index needs none of them.
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: { config: { featureFlags: {} } } } }) }));
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
jest.mock('../../../../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'dark', setTheme: jest.fn() }) }));
jest.mock('../../../../lib/supabase', () => ({ supabase: null }));

const names = (items: { name: string }[]) => items.map(item => item.name);

describe('page finder index', () => {
  it('holds every page in the sidebar catalog and every Settings entry for an admin', () => {
    const index = buildFinderIndex({ canManage: true });
    const keys = new Set(index.map(item => item.key));
    // A section is not a page: its pages are found one by one.
    for (const id of NAV_CATALOG.top) expect(keys.has(id)).toBe(!isGroupId(id));
    for (const children of Object.values(NAV_CATALOG.groups)) for (const id of children) expect(keys.has(id)).toBe(true);
    for (const group of SETTINGS_GROUPS) for (const entry of group.items) expect(keys.has(`settings:${entry.id}`)).toBe(true);
    expect(keys.has('shortcuts')).toBe(true);
  });

  it('gives a member only the Settings entries they may open, and no staff pages', () => {
    const index = buildFinderIndex({ canManage: false });
    const settings = index.filter(item => item.target.kind === 'settings');
    expect(settings.map(item => item.key.replace('settings:', '')).sort()).toEqual([...MEMBER_SETTINGS_IDS].sort());
    expect(index.some(item => item.key === 'tab:benchmarks')).toBe(false);
  });

  it('lists the staff pages for PlatoVue staff only, under their own section', () => {
    const index = buildFinderIndex({ canManage: true, isSuperAdmin: true });
    const staff = index.filter(item => item.section === 'PlatoVue staff');
    expect(names(staff)).toEqual(['Benchmarks', 'Organizations']);
  });

  it('leaves out a page that is switched off, and marks one removed from the sidebar', () => {
    const index = buildFinderIndex({ canManage: true, isAvailable: id => id !== 'plan:on-track', removed: ['diagnose:offers'] });
    expect(index.some(item => item.key === 'plan:on-track')).toBe(false);
    expect(index.find(item => item.key === 'diagnose:offers')?.note).toBe('removed from your sidebar');
  });

  it('finds the Funnel report by name and by its words, for those who can open it', () => {
    expect(buildFinderIndex({ canManage: true }).some(item => item.key === 'tab:pipeline-review')).toBe(false);
    const index = buildFinderIndex({ canManage: true, funnelReport: true });
    const report = index.find(item => item.key === 'tab:pipeline-review');
    expect(report).toMatchObject({ name: 'Funnel report', target: { kind: 'tab', tab: 'pipeline-review' } });
    for (const query of ['funnel report', 'weekly funnel', 'org groups']) expect(names(matchFinder(index, query))).toContain('Funnel report');
    expect(buildFinderIndex({ canManage: true, funnelReport: true, isAvailable: id => id !== 'tab:pipeline-review' }).some(item => item.key === 'tab:pipeline-review')).toBe(false);
  });

  it('shows name, section and the question each page answers', () => {
    const index = buildFinderIndex({ canManage: true });
    const offers = index.find(item => item.key === 'diagnose:offers');
    expect(offers).toMatchObject({ name: 'Offers', section: 'Results', target: { kind: 'page', id: 'offers' } });
    expect(offers?.question).toMatch(/declined/);
    const response = index.find(item => item.key === 'settings:sla-settings');
    expect(response?.section).toBe('Settings › How we count');
  });
});

describe('page finder matching', () => {
  const index = buildFinderIndex({ canManage: true, isSuperAdmin: true });

  it('finds Offers from "declin"', () => {
    expect(names(matchFinder(index, 'declin'))[0]).toBe('Offers');
  });

  it('finds Response targets from "response target"', () => {
    expect(names(matchFinder(index, 'response target'))[0]).toBe('Response targets');
  });

  it('finds the counting rules from "timezone"', () => {
    expect(matchFinder(index, 'timezone').map(item => item.key)).toContain('settings:counting-rules');
  });

  it('ranks a name that starts with the query first', () => {
    expect(names(matchFinder(index, 'hir'))[0]).toBe('Hiring managers');
  });

  it('needs every word to match, and returns the whole index for an empty query', () => {
    expect(matchFinder(index, 'offers zebra')).toEqual([]);
    expect(matchFinder(index, '  ')).toHaveLength(index.length);
  });

  it('lists the keyboard shortcuts the app answers to', () => {
    expect(names(matchFinder(index, 'shortcuts'))).toContain('Keyboard shortcuts');
    expect(KEYBOARD_SHORTCUTS.map(s => s.keys)).toEqual(expect.arrayContaining(['⌘K / Ctrl+K', '⌘B / Ctrl+B']));
  });
});
