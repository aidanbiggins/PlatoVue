/**
 * Related pages — where a nav id opens and what its link reads. Pages that
 * answer neighbouring questions (pageMeta.ts RELATED_PAGES) are listed under
 * "Related pages" in a page header's ⋯ menu (PageMoreMenu).
 */
import { RELATED_PAGE_NAMES } from '../pageMeta';
import { parseNavId } from '../../../services/navLayout';
import { getPathFromTab, type TabType } from '../../../routes/routes';

/** Where a nav id opens. */
export function relatedPagePath(navId: string): string {
  const { bucket, id } = parseNavId(navId);
  if (bucket === 'group') return id === 'command-center' ? '/' : '/plan';
  if (bucket === 'tab') return id === 'ask-platovue' ? '/ask' : getPathFromTab(id as TabType);
  if (bucket === 'plan') return getPathFromTab((id === 'on-track' ? 'on-track-plan' : id) as TabType);
  return getPathFromTab(id as TabType);
}

/** The name a related link reads. */
export function relatedPageName(navId: string): string {
  return RELATED_PAGE_NAMES[navId] ?? parseNavId(navId).id;
}
