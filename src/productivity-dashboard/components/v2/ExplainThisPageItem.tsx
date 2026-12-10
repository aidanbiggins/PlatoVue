/**
 * ExplainThisPageItem — the sidebar row under "Ask PlatoVue" that opens the
 * assistant drawer about the page on screen (Quick take, What to do next,
 * Deep dive), starting on the Quick take. "Ask PlatoVue" itself opens the full canvas over the whole
 * workspace; this row is the same assistant scoped to what you are looking at.
 *
 * It stays in place on every page so the list never shifts: a page the
 * assistant has nothing to read from shows it dimmed with the reason. On the
 * /ask canvas it goes (the canvas is the assistant), and on a phone the app
 * bar carries the same control.
 */
import React from 'react';
import { Lightbulb } from 'lucide-react';
import { SidebarMenuButton, SidebarMenuItem } from '../../../components/ui/sidebar';
import { useOptionalAssistant } from '../../hooks/useSoWhat';

export const EXPLAIN_THIS_PAGE = 'Explain this page';
const NOT_AVAILABLE = 'This page has nothing to explain yet';

export function ExplainThisPageItem({ pageName, onAfterOpen }: { pageName?: string | null; onAfterOpen?: () => void }) {
  const assistant = useOptionalAssistant();
  // The sidebar can render outside a router (its tests do): read the address directly.
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
  if (!assistant || pathname === '/ask' || pathname.startsWith('/ask/')) return null;
  const { open, panelState, hasScope } = assistant;
  const isOpen = panelState === 'open';
  const description = hasScope
    ? `What ${pageName ? `${pageName} is` : 'this page is'} showing, and what to do about it`
    : NOT_AVAILABLE;
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        // Opens on the Quick take (the drawer reuses this page's answer if it has one).
        onClick={() => { open('quick-take'); onAfterOpen?.(); }}
        disabled={!hasScope || isOpen}
        isActive={isOpen}
        tooltip={`${EXPLAIN_THIS_PAGE}: ${description}`}
        title={description}
        aria-description={description}
        data-testid="explain-this-page"
      >
        <Lightbulb className="w-4 h-4" aria-hidden="true" />
        <span>{EXPLAIN_THIS_PAGE}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export default ExplainThisPageItem;
