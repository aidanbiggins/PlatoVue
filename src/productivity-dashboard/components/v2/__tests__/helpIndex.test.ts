import { helpIndexCards, phoneEyebrows } from '../help/helpIndex';
import { HELP_ARTICLES } from '../../../help/articles';
import { SETTINGS_GROUPS } from '../settingsNav';

// AppSidebar (the catalog's home) reads these; the index needs none of them.
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: { config: { featureFlags: {} } } } }) }));
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
jest.mock('../../../../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'dark', setTheme: jest.fn() }) }));
jest.mock('../../../../lib/supabase', () => ({ supabase: null }));

describe('Help index cards', () => {
  const cards = helpIndexCards(HELP_ARTICLES);
  const titles = (eyebrow: string) => cards.filter(c => c.eyebrow === eyebrow).map(c => c.title);

  it('groups Pages by the sidebar sections, ending with Data health', () => {
    expect(titles('Pages')).toEqual(['Command Center', 'Ask PlatoVue', 'Roles', 'Results', 'People', 'Process', 'Plan', 'Data health']);
  });

  it('groups Settings by the Settings rail groups', () => {
    expect(titles('Settings')).toEqual(SETTINGS_GROUPS.map(g => g.label));
  });

  it('lists HM friction under Hiring managers', () => {
    const ids = (title: string) => cards.find(c => c.title === title)!.articles.map(a => a.id);
    const people = ids('People');
    expect(people.indexOf('page-hm-friction')).toBe(people.indexOf('page-hiring-managers') + 1);
    expect(ids('Plan')).not.toContain('page-capacity-rebalancer');
    expect(ids('Roles')).toContain('page-pipeline-review');
  });

  it('names an area on a phone over the first card after each change of area', () => {
    const shown = phoneEyebrows(cards);
    const byTitle = (title: string) => shown[cards.findIndex(c => c.title === title)];
    expect(byTitle('Getting started')).toBeNull();
    expect(byTitle('Command Center')).toBe('Pages');
    expect(byTitle('Ask PlatoVue')).toBeNull();
    expect(byTitle('How numbers are counted')).toBe('Reference');
    expect(byTitle(SETTINGS_GROUPS[0].label)).toBe('Settings');
    expect(byTitle(SETTINGS_GROUPS[1].label)).toBeNull();
    expect(byTitle('AI and connected apps')).toBe('Reference');
    expect(byTitle('Glossary')).toBeNull();
  });

  it('shows every article exactly once, so nothing drops out of the index', () => {
    const shown = cards.flatMap(c => c.articles.map(a => a.id));
    expect(new Set(shown).size).toBe(shown.length);
    expect([...shown].sort()).toEqual(HELP_ARTICLES.map(a => a.id).sort());
    expect(cards.find(c => c.key === 'more')).toBeUndefined();
  });
});
