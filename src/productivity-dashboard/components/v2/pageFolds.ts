/**
 * Pages that are views of one page (owner, 2026-11-01: "the pages are
 * duplicative and overlapping … clean them up"). Bottlenecks, Velocity and
 * Quality all ask how candidates move through the stages; Recruiter,
 * Productivity and Character sheets all describe the recruiting team, person
 * by person. Each fold is one sidebar row with a switch at the top of the
 * page.
 *
 * Unlike the folds made with `?view=` (HM friction in Hiring managers), each
 * view keeps its own address, nav id, question and usage key: old links,
 * member access rows, the assistant's page scope and the page-view history
 * all read the same as before. A member sees the views they may open, and
 * the row while they may open any of them; it lands on the first.
 */

export interface PageFold {
  /** The views in switch order; the first is the page the sidebar row names. */
  views: ReadonlyArray<{ navId: string; label: string }>;
}

/** Keyed by the nav id of the page that keeps the sidebar row. */
export const PAGE_FOLDS: Readonly<Record<string, PageFold>> = {
  'diagnose:bottlenecks': {
    views: [
      { navId: 'diagnose:bottlenecks', label: 'Bottlenecks' },
      { navId: 'diagnose:velocity', label: 'Velocity' },
      { navId: 'diagnose:quality', label: 'Quality' },
    ],
  },
  'diagnose:recruiter': {
    views: [
      { navId: 'diagnose:recruiter', label: 'Recruiter' },
      { navId: 'diagnose:activity', label: 'Productivity' },
      { navId: 'diagnose:character-sheets', label: 'Character sheets' },
    ],
  },
};

/** The nav id of the page a view is folded into (itself when it is the page or folds nowhere). */
export function foldPageOf(navId: string): string {
  for (const [page, fold] of Object.entries(PAGE_FOLDS)) {
    if (fold.views.some(v => v.navId === navId)) return page;
  }
  return navId;
}

/** Every nav id a sidebar row stands for: its fold's views, or itself. */
export function foldViewIds(navId: string): string[] {
  return PAGE_FOLDS[navId]?.views.map(v => v.navId) ?? [navId];
}

/** The page's views this person may open, in switch order. */
export function openFoldViews(pageNavId: string, canOpen: (navId: string) => boolean): Array<{ navId: string; label: string }> {
  const fold = PAGE_FOLDS[foldPageOf(pageNavId)];
  return fold ? fold.views.filter(v => canOpen(v.navId)) : [];
}

/** Where a sidebar row lands: the first of its views this person may open (null when none). */
export function foldLanding(navId: string, canOpen: (navId: string) => boolean): string | null {
  return foldViewIds(navId).find(canOpen) ?? null;
}
