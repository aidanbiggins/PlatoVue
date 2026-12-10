/**
 * The help center's articles (owner, 2026-10-11: "documentation about how to
 * use this tool … people can search inside or, if they have an AI key added,
 * they can search and query").
 *
 * An article is plain data: titled sections of short paragraphs and bullets,
 * plus links to the pages it describes. No markdown to parse, so every link
 * is a route the drift tests can check (help/__tests__). Where a page already
 * explains itself in its help drawer, the article reads the same constant
 * (help/pageHelp.ts), so the drawer and the guide cannot disagree.
 */

export type HelpArea =
  | 'start'      // Getting started
  | 'pages'      // The pages, one article each
  | 'counting'   // How the numbers are counted
  | 'settings'   // Settings, one article per page
  | 'ai'         // AI, Ask PlatoVue and connected apps
  | 'glossary';  // Terms

export const HELP_AREA_LABEL: Record<HelpArea, string> = {
  start: 'Getting started',
  pages: 'Pages',
  counting: 'How numbers are counted',
  settings: 'Settings',
  ai: 'AI and connected apps',
  glossary: 'Glossary',
};

export const HELP_AREA_ORDER: HelpArea[] = ['start', 'pages', 'counting', 'settings', 'ai', 'glossary'];

/** A link from an article to a page in the app (a route in routes.tsx ROUTE_CONFIG) or to another article. */
export type HelpLink =
  | { label: string; route: string }
  | { label: string; article: string };

export interface HelpSection {
  heading?: string;
  /** Short paragraphs, plain text. */
  paragraphs?: string[];
  /** Bulleted points, plain text. */
  bullets?: string[];
  links?: HelpLink[];
}

export interface HelpArticle {
  /** Stable id, kebab-case; the URL is /help/<id>. */
  id: string;
  title: string;
  area: HelpArea;
  /** One sentence: the question the article answers. Shown in results. */
  summary: string;
  /** The page the article is about, when it is about one (a route in ROUTE_CONFIG). */
  route?: string;
  /** Extra words people search with that the text may not use ("PTR", "pass-through"). */
  keywords?: string[];
  /** 'admin' when only an organization admin can use what it describes. */
  audience?: 'everyone' | 'admin';
  sections: HelpSection[];
  /**
   * Where each claim comes from (file, constant or doc), for whoever checks
   * the article against the code. Never shown.
   */
  sources?: string[];
}
