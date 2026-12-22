/**
 * PageMoreMenu — the one ⋯ "More for this page" menu in a page header. On a
 * phone it holds the page's occasional tools (passed as items); on every
 * width it lists, under a "Related pages" label, the pages that answer a
 * neighbouring question.
 *
 * An item opens its drawer only after the menu has closed and handed focus
 * back to the ⋯ button, so the drawer's focus trap returns there on close.
 * An `immediate` item runs inside the tap instead (Safari allows the
 * clipboard only there).
 */
import React, { forwardRef, useId, useImperativeHandle, useRef } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuLabel } from '../../../../components/ui/dropdown-menu';
import { IconButton } from '../../common/overlay/IconButton';
import { useMemberAccess } from '../../../hooks/dashboardContextObject';
import { canOpenPage } from '../../../services/memberAccessService';
import { relatedPageName, relatedPagePath } from './RelatedPages';
import { markNavVia } from '../../../services/tabViewPayload';

export interface PageMoreItem {
  /** Stable key; the label when omitted. */
  key?: string;
  label: string;
  icon?: React.ReactNode;
  onSelect: () => void;
  /** Run inside the tap rather than after the menu closes (clipboard). */
  immediate?: boolean;
  disabled?: boolean;
  /**
   * A muted second line under the label, read out as the item's description
   * (the name stays the label). Only for a caveat that used to sit on the
   * page next to this tool.
   */
  hint?: string;
}

interface PageMoreMenuProps {
  items?: readonly PageMoreItem[];
  /** Nav ids (pageMeta.ts); the ones this member cannot open are left out. */
  related?: readonly string[];
  /** The ⋯ button's name; a card's own menu names its card ("More for Stage targets"). */
  label?: string;
}

function RelatedItems({ ids }: { ids: readonly string[] }) {
  const navigate = useNavigate();
  return (
    <>
      <DropdownMenuLabel>Related pages</DropdownMenuLabel>
      {ids.map(id => <DropdownMenuItem key={id} className="min-h-11" onSelect={() => { markNavVia('related', relatedPagePath(id)); navigate(relatedPagePath(id)); }}>{relatedPageName(id)}</DropdownMenuItem>)}
    </>
  );
}

export const PageMoreMenu = forwardRef<HTMLButtonElement | null, PageMoreMenuProps>(function PageMoreMenu({ items = [], related = [], label = 'More for this page' }, ref) {
  const inRouter = useInRouterContext();
  const access = useMemberAccess();
  const trigger = useRef<HTMLButtonElement>(null);
  useImperativeHandle<HTMLButtonElement | null, HTMLButtonElement | null>(ref, () => trigger.current);
  const pending = useRef<(() => void) | null>(null);
  const idBase = useId();
  const openRelated = inRouter ? related.filter(id => canOpenPage(access, id)) : [];
  if (items.length === 0 && openRelated.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton ref={trigger} aria-label={label} className="-my-2 shrink-0 print:hidden">
          <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-64"
        onCloseAutoFocus={event => {
          const action = pending.current;
          pending.current = null;
          if (!action) return;
          event.preventDefault();
          trigger.current?.focus();
          action();
        }}
      >
        {items.map((item, index) => (
          <DropdownMenuItem
            key={item.key ?? item.label}
            className="min-h-11"
            disabled={item.disabled}
            aria-labelledby={item.hint ? `${idBase}-${index}-label` : undefined}
            aria-describedby={item.hint ? `${idBase}-${index}-hint` : undefined}
            onSelect={() => { if (item.immediate) item.onSelect(); else pending.current = item.onSelect; }}
          >
            {item.icon}
            {item.hint ? (
              <span className="flex min-w-0 flex-col">
                <span id={`${idBase}-${index}-label`}>{item.label}</span>
                <span id={`${idBase}-${index}-hint`} className="text-xs text-muted-foreground">{item.hint}</span>
              </span>
            ) : item.label}
          </DropdownMenuItem>
        ))}
        {openRelated.length > 0 && (
          <>
            {items.length > 0 && <DropdownMenuSeparator />}
            <RelatedItems ids={openRelated} />
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
});

export default PageMoreMenu;
