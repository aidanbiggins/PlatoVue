/**
 * The Help index's cards. Pages are grouped as the sidebar groups them (Command
 * Center, Ask, Roles, Results, People, Process, Plan, Data health) and Settings
 * as the Settings rail does, both read from the same catalogs (NAV_CATALOG,
 * SETTINGS_GROUPS), so a moved page moves here too. HM friction, a view
 * inside Hiring managers, is listed under that parent; the Funnel report, reached by link from the Roles pages, under Roles.
 * Every other area is one card. An article no group names still shows, in a
 * last "More" card, so nothing in the index goes missing.
 */
import { DATA_HEALTH_NAV_ID, NAV_CATALOG, describeNavEntry } from '../AppSidebar';
import { foldViewIds } from '../pageFolds';
import { SETTINGS_GROUPS } from '../settingsNav';
import { pageArticleId } from '../../../help/articles';
import { isGroupId } from '../../../services/navLayout';
import { HELP_AREA_LABEL, HELP_AREA_ORDER, type HelpArticle } from '../../../help/types';

export interface HelpIndexCard {
  key: string;
  /** The card's heading. */
  title: string;
  /** The Help area it belongs to, shown above the heading when the area has several cards. */
  eyebrow?: string;
  articles: HelpArticle[];
}

/** What a phone calls the areas without an eyebrow (counting, AI, glossary, More). */
export const HELP_REFERENCE_LABEL = 'Reference';

/**
 * On a phone the cards are one column, so each area is named once, over the
 * first card after a change of area. Cards without an eyebrow are named
 * "Reference" there, so "How numbers are counted" does not read as part of
 * Pages, nor Glossary as part of Settings. Getting started leads the page and
 * needs no name.
 */
export function phoneEyebrows(cards: readonly HelpIndexCard[]): Array<string | null> {
  let previous: string | null = null;
  return cards.map(card => {
    const label = card.eyebrow ?? (card.key === 'start' ? null : HELP_REFERENCE_LABEL);
    const shown = label !== previous ? label : null;
    previous = label;
    return shown;
  });
}

/** Views and linked pages listed straight after the page they belong to, by sidebar id. */
const AFTER_PAGE: Record<string, string[]> = {
  'diagnose:hiring-managers': ['diagnose:hm-friction'],
};
const IN_SECTION: Record<string, string[]> = {
  'group:roles': ['tab:pipeline-review'],
};

export function helpIndexCards(articles: readonly HelpArticle[]): HelpIndexCard[] {
  const byId = new Map(articles.map(a => [a.id, a]));
  const used = new Set<string>();
  const take = (id: string): HelpArticle | null => {
    const article = byId.get(id);
    if (!article || used.has(id)) return null;
    used.add(id);
    return article;
  };
  const list = (ids: string[]): HelpArticle[] => ids.map(take).filter((a): a is HelpArticle => !!a);

  // Pages, in sidebar order.
  const pageCards: HelpIndexCard[] = [];
  // A folded page's views (pageFolds.ts) follow it, as HM friction follows Hiring managers.
  const pageIdsFor = (navId: string) => [...foldViewIds(navId).map(pageArticleId), ...(AFTER_PAGE[navId] ?? []).map(pageArticleId)];
  for (const top of NAV_CATALOG.top) {
    if (isGroupId(top)) {
      const ids = [...(NAV_CATALOG.groups[top] ?? []).flatMap(pageIdsFor), ...(IN_SECTION[top] ?? []).map(pageArticleId)];
      pageCards.push({ key: `pages-${top}`, title: describeNavEntry(top).label, eyebrow: HELP_AREA_LABEL.pages, articles: list(ids) });
    } else {
      pageCards.push({ key: `pages-${top}`, title: describeNavEntry(top).label, eyebrow: HELP_AREA_LABEL.pages, articles: list(pageIdsFor(top)) });
    }
  }
  pageCards.push({ key: 'pages-data-health', title: describeNavEntry(DATA_HEALTH_NAV_ID).label, eyebrow: HELP_AREA_LABEL.pages, articles: list([pageArticleId(DATA_HEALTH_NAV_ID)]) });
  // Settings, in the rail's groups.
  const settingsCards: HelpIndexCard[] = SETTINGS_GROUPS.map(group => ({
    key: `settings-${group.id}`,
    title: group.label,
    eyebrow: HELP_AREA_LABEL.settings,
    articles: list(group.items.map(item => `settings-${item.id}`)),
  }));

  const cards: HelpIndexCard[] = [];
  for (const area of HELP_AREA_ORDER) {
    if (area === 'pages') cards.push(...pageCards);
    else if (area === 'settings') cards.push(...settingsCards);
    else cards.push({ key: area, title: HELP_AREA_LABEL[area], articles: articles.filter(a => a.area === area && !used.has(a.id)) });
  }
  // Anything a group did not name (a new page or setting) stays findable.
  const left = articles.filter(a => !used.has(a.id) && !cards.some(c => c.articles.includes(a)));
  const placed = cards.filter(c => c.articles.length > 0);
  if (left.length > 0) placed.push({ key: 'more', title: 'More', articles: left });
  return placed;
}
