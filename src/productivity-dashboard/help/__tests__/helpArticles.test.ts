/**
 * The help center cannot drift from the app: every link goes somewhere real,
 * every page and every setting has its article, every page's help drawer
 * links to an article that exists, the page articles say what the drawers
 * say, and the words follow the product's terms.
 */
import { HELP_ARTICLES, helpArticleById, pageArticleId } from '../articles';
import { searchHelp } from '../search';
import { guidePathForTitle } from '../guideLink';
import { PAGE_HELP_BY_NAV_ID } from '../pageHelp';
import { ROUTE_CONFIG } from '../../routes/routes';
import { NAV_CATALOG, describeNavEntry } from '../../components/v2/AppSidebar';
import { isGroupId } from '../../services/navLayout';
import { settingsGroupsFor } from '../../components/v2/settingsNav';
import type { HelpLink } from '../types';

// The sidebar module (page names) pulls in the dashboard hooks; stub them as the finder's test does.
jest.mock('../../hooks/useDashboardContext', () => ({ useDashboard: () => ({ state: { dataStore: { config: { featureFlags: {} } } } }) }));
jest.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ user: null }) }));
jest.mock('../../../contexts/ThemeContext', () => ({ useTheme: () => ({ theme: 'dark', setTheme: jest.fn() }) }));
jest.mock('../../../lib/supabase', () => ({ supabase: null }));


/** Addresses the shell answers: the route table, plus Import (which has its own path). */
const KNOWN_PATHS = new Set([...ROUTE_CONFIG.map(r => r.path), '/settings/import']);
const pathOnly = (route: string) => route.split(/[?#]/)[0];
const NO_PAGE_ARTICLE = new Set(['tab:settings']);
// Sections are not pages. HM friction and Data health sit outside the sections but keep their articles.
const navPages = [...NAV_CATALOG.top.flatMap(id => [id, ...(NAV_CATALOG.groups[id] ?? [])]), 'diagnose:data-health', 'diagnose:hm-friction']
  .filter(id => !isGroupId(id) && !NO_PAGE_ARTICLE.has(id));

const allLinks = (): Array<{ from: string; link: HelpLink }> =>
  HELP_ARTICLES.flatMap(a => a.sections.flatMap(s => (s.links ?? []).map(link => ({ from: a.id, link }))));

describe('help articles', () => {
  it('have unique kebab-case ids, a title, a summary and something to read', () => {
    const ids = HELP_ARTICLES.map(a => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const a of HELP_ARTICLES) {
      expect(a.id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(a.title.trim()).not.toBe('');
      expect(a.summary.trim()).not.toBe('');
      const words = a.sections.reduce((n, s) => n + [...(s.paragraphs ?? []), ...(s.bullets ?? [])].join(' ').split(/\s+/).filter(Boolean).length, 0);
      expect({ id: a.id, words: words > 0 }).toEqual({ id: a.id, words: true });
    }
  });

  it('link only to pages and articles that exist', () => {
    const broken: string[] = [];
    for (const a of HELP_ARTICLES) {
      if (a.route && !KNOWN_PATHS.has(pathOnly(a.route))) broken.push(`${a.id} route ${a.route}`);
    }
    for (const { from, link } of allLinks()) {
      if ('route' in link && !KNOWN_PATHS.has(pathOnly(link.route))) broken.push(`${from} → ${link.route}`);
      if ('article' in link && !helpArticleById(link.article)) broken.push(`${from} → article ${link.article}`);
    }
    expect(broken).toEqual([]);
  });

  it('cover every page in the sidebar, and every drawer links to its page article', () => {
    const missing = navPages.filter(id => !helpArticleById(pageArticleId(id)));
    expect(missing).toEqual([]);
    const badGuides = navPages
      .map(id => ({ id, path: guidePathForTitle(describeNavEntry(id).label) }))
      .filter(({ path }) => !helpArticleById(decodeURIComponent(path.replace('/help/', ''))))
      .map(({ id, path }) => `${id} → ${path}`);
    expect(badGuides).toEqual([]);
  });

  it('cover every settings page', () => {
    const ids = settingsGroupsFor(true).flatMap(g => g.items.map(i => i.id));
    expect(ids.filter(id => !helpArticleById(`settings-${id}`))).toEqual([]);
  });

  it('say on each page what its help drawer says', () => {
    for (const [navId, help] of Object.entries(PAGE_HELP_BY_NAV_ID)) {
      const article = helpArticleById(pageArticleId(navId));
      if (!article || !NAV_CATALOG.top.concat(...Object.values(NAV_CATALOG.groups)).includes(navId)) continue;
      const how = (help as { howItWorks?: unknown }).howItWorks;
      if (typeof how !== 'string') continue;
      const text = article.sections.flatMap(s => s.paragraphs ?? []).join('\n');
      expect({ navId, has: text.includes(how) }).toEqual({ navId, has: true });
    }
  });

  it('use the product\'s terms: a company rejects, a candidate withdraws or declines an offer', () => {
    const bad = /\bdeclin(e|ed|es|ing) (a|the) candidate|\bcompany declined|candidate rejected the offer|[\u{1F300}-\u{1FAFF}]/iu;
    // The terminology article quotes the wrong phrasings to teach the right ones.
    const offenders = HELP_ARTICLES.filter(a => a.id !== 'terminology' && bad.test(JSON.stringify(a.sections) + a.title + a.summary)).map(a => a.id);
    expect(offenders).toEqual([]);
  });
});

describe('searchHelp', () => {
  const top = (q: string, n = 3) => searchHelp(HELP_ARTICLES, q).slice(0, n).map(h => h.article.id);

  it('finds the article people mean', () => {
    expect(top('held interview')).toContain('held-interviews');
    expect(top('zombie')).toContain('req-health');
    expect(top('exempt')).toContain('hires-starts-offers');
    expect(top('interview steps')).toContain('interview-steps');
    expect(top('greenhouse connect')).toEqual(expect.arrayContaining([expect.stringMatching(/getting-started|settings-greenhouse-integration/)]));
  });

  it('matches word starts and plurals, needs every word, and ignores filler words', () => {
    expect(top('interv', 50)).toContain('held-interviews');
    expect(top('how do I find the zombies')).toContain('req-health');
    expect(searchHelp(HELP_ARTICLES, 'zzzqqq')).toEqual([]);
    expect(searchHelp(HELP_ARTICLES, '   ')).toEqual([]);
  });

  it('gives each hit a line of text', () => {
    for (const hit of searchHelp(HELP_ARTICLES, 'scorecard')) expect(hit.snippet.length).toBeGreaterThan(0);
  });
});
