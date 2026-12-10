/**
 * Where a page's help drawer sends a reader for the full guide: the page's
 * article in Help (/help/page-<sidebar id>). Page headers carry the sidebar
 * name as their title, so the title finds the page; the few names that differ
 * from the sidebar id are listed. A light module with no imports, so every
 * page header can use it without loading the help center.
 */

/** Sidebar names whose id is not the name in kebab case. */
const NAME_TO_ID: Record<string, string> = {
  productivity: 'activity',
  rebalancer: 'capacity',
  'on-track-plan': 'on-track',
};

const slug = (text: string) => text.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The Help address for a page titled `title`. */
export function guidePathForTitle(title: string): string {
  const s = slug(title);
  return `/help/page-${NAME_TO_ID[s] ?? s}`;
}
