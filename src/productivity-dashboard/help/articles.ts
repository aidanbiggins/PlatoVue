/**
 * Every help article, in one list (help/types.ts).
 *
 * Page articles are built from what the app already says about each page: its
 * sidebar name (AppSidebar NAV_CATALOG), the question it answers (pageMeta.ts),
 * its address (routes.tsx) and its own help drawer text (help/pageHelp.ts).
 * A page whose drawer is computed from live data has a written article
 * instead (guides/pagesWritten.ts). The other guides are written:
 * getting started, how numbers are counted, settings, AI, glossary.
 */
import { DATA_HEALTH_NAV_ID, NAV_CATALOG, describeNavEntry } from '../components/v2/AppSidebar';
import { foldPageOf, foldViewIds } from '../components/v2/pageFolds';
import { pageQuestion, relatedPages } from '../components/v2/pageMeta';
import { isGroupId, parseNavId } from '../services/navLayout';
import { ROUTE_CONFIG } from '../routes/routes';
import { PAGE_HELP_BY_NAV_ID } from './pageHelp';
import { ROLE_PAGE_HELP } from './pageHelp/views';
import { helpSection } from './panelHelp';
import { START_ARTICLES } from './guides/start';
import { COUNTING_ARTICLES } from './guides/counting';
import { SETTINGS_ARTICLES } from './guides/settings';
import { WRITTEN_PAGE_ARTICLES } from './guides/pagesWritten';
import { AI_ARTICLES } from './guides/ai';
import { GLOSSARY_ARTICLES } from './guides/glossary';
import type { HelpArticle, HelpLink, HelpSection } from './types';

/** Pages that have no customer article (the sidebar's sections are not pages: see isGroupId). */
const NO_PAGE_ARTICLE = new Set(['tab:settings']);

/** A page whose drawer text is not plain text points at the guide that explains it. */
const PAGE_GUIDE: Record<string, { label: string; article: string }> = {
  'tab:ask-platovue': { label: 'Ask PlatoVue', article: 'ask-platovue' },
};

/** Pages reached by a link rather than the sidebar, that other pages name as related. */
const LINKED_PAGES: Record<string, string> = {
  'tab:pipeline-review': 'Funnel report',
  // Data health sits by Settings and Help; HM friction is a view inside Hiring managers. Each keeps its article.
  [DATA_HEALTH_NAV_ID]: 'Data health',
  'diagnose:hm-friction': 'HM friction',
};

/** Nav ids whose address is not the route of a tab of the same id. */
const NAV_ROUTE: Record<string, string> = {
  'group:command-center': '/',
  'tab:ask-platovue': '/ask',
  'tab:leader-view': '/leader',
  'plan:on-track': '/plan/on-track',
  'diagnose:hm-friction': '/diagnose/hiring-managers?view=friction',
};

/** The help article id for a sidebar page ('diagnose:recruiter' → 'page-recruiter'). */
export function pageArticleId(navId: string): string {
  return `page-${parseNavId(navId).id}`;
}

/** A page's address, from the route table. */
export function routeForNav(navId: string): string | undefined {
  if (NAV_ROUTE[navId]) return NAV_ROUTE[navId];
  const { id } = parseNavId(navId);
  return ROUTE_CONFIG.find(r => r.tab === id)?.path;
}

/** Article ids written as 'page-<pageMeta key>' ('page-diagnose:recruiter') read as the page article id. */
function normalizeArticleId(id: string): string {
  const m = /^page-(?:[a-z]+:)?(.+)$/.exec(id);
  return m ? `page-${m[1]}` : id;
}

function normalizeLinks(links: HelpLink[] | undefined): HelpLink[] | undefined {
  return links?.map(l => ('article' in l ? { ...l, article: normalizeArticleId(l.article) } : l));
}

function normalize(article: HelpArticle): HelpArticle {
  return { ...article, id: normalizeArticleId(article.id), sections: article.sections.map(s => ({ ...s, links: normalizeLinks(s.links) })) };
}

const asText = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/** The page's own help drawer, as article sections. Only text: a drawer part drawn as a table stays in the app. */
function sectionsFromPageHelp(navId: string): HelpSection[] {
  const help = PAGE_HELP_BY_NAV_ID[navId] as Record<string, unknown> | undefined;
  if (!help) return [];
  const sections: HelpSection[] = [];
  const what = asText(help.whatYouSee) ?? asText(help.description);
  if (what) sections.push({ heading: 'What you see', paragraphs: [what] });
  const how = asText(help.howItWorks);
  if (how) sections.push({ heading: 'How it works', paragraphs: [how] });
  const look = Array.isArray(help.whatToLookFor) ? (help.whatToLookFor as unknown[]).map(asText).filter((x): x is string => !!x) : [];
  if (look.length) sections.push({ heading: 'What to look for', bullets: look });
  const watch = Array.isArray(help.watchOutFor) ? (help.watchOutFor as unknown[]).map(asText).filter((x): x is string => !!x) : [];
  if (watch.length) sections.push({ heading: 'Watch out for', bullets: watch });
  return sections;
}

const labelOf = (navId: string) => LINKED_PAGES[navId] ?? describeNavEntry(navId).label;

/** One article per page, in sidebar order: the written one where the drawer is built from live data, else built here. */
function buildPageArticles(written: readonly HelpArticle[]): HelpArticle[] {
  const writtenById = new Map(written.map(a => [a.id, a]));
  // A folded page's views keep their own articles (components/v2/pageFolds.ts).
  const navIds = [...NAV_CATALOG.top.flatMap(id => [id, ...(NAV_CATALOG.groups[id] ?? []).flatMap(foldViewIds)]), ...Object.keys(LINKED_PAGES)].filter(id => !isGroupId(id) && !NO_PAGE_ARTICLE.has(id));
  const out: HelpArticle[] = [];
  for (const navId of navIds) {
    const id = pageArticleId(navId);
    const writtenPage = writtenById.get(id);
    if (writtenPage && !PAGE_HELP_BY_NAV_ID[navId]) { out.push(writtenPage); continue; }
    const label = labelOf(navId);
    const route = routeForNav(navId);
    // The other views of its page first (pageFolds.ts), then its related pages.
    const related = [...foldViewIds(foldPageOf(navId)).filter(v => v !== navId), ...relatedPages(navId)]
      .filter(r => !NO_PAGE_ARTICLE.has(r))
      .map(r => ({ label: labelOf(r), article: pageArticleId(r) }));
    const sections = sectionsFromPageHelp(navId);
    // One role's page has no sidebar entry: its panels' help lives in the Open req status article.
    if (navId === 'tab:open-req-status') sections.push(...ROLE_PAGE_HELP.panels.map(p => helpSection(`Role page · ${p.title}`, p.help)));
    const guide = PAGE_GUIDE[navId];
    if (guide) sections.push({ heading: 'The full guide', paragraphs: ['This page has its own guide.'], links: [guide] });
    if (related.length) sections.push({ heading: 'Related pages', links: related });
    out.push({
      id,
      title: label,
      area: 'pages',
      summary: pageQuestion(navId) ?? `What the ${label} page shows.`,
      ...(route ? { route } : {}),
      sections: sections.length ? sections : [{ paragraphs: [pageQuestion(navId) ?? ''] }],
      sources: ['components/v2/AppSidebar.tsx NAV_CATALOG', 'components/v2/pageMeta.ts', 'help/pageHelp.ts'],
    });
  }
  return out;
}

// Written page articles stand only for pages whose drawer is built from live data.
const STATIC_PAGE_IDS = new Set(Object.keys(PAGE_HELP_BY_NAV_ID).map(pageArticleId));
const WRITTEN_PAGES = WRITTEN_PAGE_ARTICLES.map(normalize).filter(a => !STATIC_PAGE_IDS.has(a.id));
const GUIDES = [...START_ARTICLES, ...COUNTING_ARTICLES, ...SETTINGS_ARTICLES, ...AI_ARTICLES, ...GLOSSARY_ARTICLES].map(normalize);

export const HELP_ARTICLES: readonly HelpArticle[] = [...GUIDES, ...buildPageArticles(WRITTEN_PAGES)];

const BY_ID = new Map(HELP_ARTICLES.map(a => [a.id, a]));

export function helpArticleById(id: string): HelpArticle | null {
  return BY_ID.get(id) ?? null;
}
