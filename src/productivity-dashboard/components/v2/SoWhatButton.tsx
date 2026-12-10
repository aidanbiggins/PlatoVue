/**
 * AssistantButton — the phone's way into the page-scoped assistant.
 *
 * From md up the way in is the sidebar row "Explain this page" under "Ask
 * PlatoVue" (ExplainThisPageItem): the page keeps a fixed place for it and
 * nothing floats over what someone is reading. A phone has no sidebar on
 * screen, so its app bar carries the same control as an icon, with the same
 * name. It opens the drawer scoped to the page (Quick take, What to do next,
 * Deep dive). On `/ask` it does not render at all: that canvas is the
 * assistant, and the tab bar's Ask already goes there. On a page that never
 * has anything to explain (NO_ASSISTANT_ROUTES) the icon is left out but its
 * slot is kept, so the bar's other icons stay put from page to page.
 *
 * The file keeps its old name and exports `SoWhatButton` as an alias, so the
 * layout that mounts it keeps compiling while the surface is renamed.
 */

import React from 'react';
import { useLocation } from 'react-router-dom';
import { Lightbulb } from 'lucide-react';
import { useAssistant } from '../../hooks/useSoWhat';
import { useIsMobile } from '../../hooks/useIsMobile';
import { ICON_BUTTON } from '../common/buttonStyles';
import { cn } from '../../../lib/utils';
import { LEGACY_REDIRECTS } from '../../routes';
import { hiringManagerIdFromPath } from '../../routes/entityPaths';
import { EXPLAIN_THIS_PAGE } from './ExplainThisPageItem';

/**
 * The routes whose pages never register a page pack (no `useAssistantRegister`
 * anywhere under them, checked against the code 2026-10-31), each with every
 * address under it. A fixed list rather than the assistant's own state, which
 * is empty on every page until its pack is built: deciding by that would flash
 * the icon on and off. A page that starts registering a pack leaves the list.
 */
export const NO_ASSISTANT_ROUTES: readonly string[] = [
  '/candidates',
  '/open-req-status',
  '/leader',
  '/pipeline-review',
  '/benchmarks',
  '/organizations',
  '/help',
  '/settings',
  '/diagnose/interview-calendar',
  '/diagnose/character-sheets',
  '/plan/hiring-blueprint',
  '/plan/forecast',
  '/plan/scenarios',
];

/**
 * Whether the page at this address can ever have something to explain. An
 * old address is judged by where it leads. One hiring manager's page
 * (/diagnose/hiring-managers/<id>) registers no pack, though the Hiring
 * managers page it sits under does.
 */
export function routeHasAssistant(pathname: string): boolean {
  const trimmed = pathname.replace(/\/+$/, '') || '/';
  const path = LEGACY_REDIRECTS[trimmed] ?? trimmed;
  if (hiringManagerIdFromPath(path) !== null) return false;
  return !NO_ASSISTANT_ROUTES.some(route => path === route || path.startsWith(`${route}/`));
}

export interface AssistantButtonProps {
  /** Render nothing at all — the layout passes this where the canvas lives. */
  hidden?: boolean;
  className?: string;
}

export function AssistantButton({ hidden = false, className }: AssistantButtonProps) {
  const { open, panelState, hasScope } = useAssistant();
  const { pathname } = useLocation();
  // 768 is Tailwind's md: under it the app bar is on screen and the sidebar is not.
  const phone = useIsMobile(768);
  if (hidden || !phone || pathname === '/ask' || pathname.startsWith('/ask/')) return null;
  // Nothing to explain on this page, ever: an empty box the icon's size, so
  // Find a page beside it sits in the same place on every page. A phone's
  // `/` is the phone home (its lists carry their own Ask PlatoVue row), not
  // Command Center's page.
  if (!routeHasAssistant(pathname) || pathname === '/') {
    return <span aria-hidden="true" data-testid="explain-this-page-slot" className={cn(ICON_BUTTON, 'invisible', className)} />;
  }

  const label = hasScope ? EXPLAIN_THIS_PAGE : `${EXPLAIN_THIS_PAGE} (not available for this page)`;
  return (
    <button
      type="button"
      onClick={() => open('quick-take')}
      disabled={!hasScope || panelState === 'open'}
      aria-label={label}
      title={hasScope ? undefined : label}
      className={cn(ICON_BUTTON, 'gap-2', className)}
    >
      <Lightbulb className="h-5 w-5" aria-hidden="true" />
    </button>
  );
}

/** The name the layout still imports. */
export const SoWhatButton = AssistantButton;

export default AssistantButton;
