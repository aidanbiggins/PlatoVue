/**
 * SidebarSectionFlyout — a section on the folded icon rail.
 *
 * Folded to icons, the rail used to drop a section's pages (Command Center's
 * fourteen reports, Plan's six) and its icon opened the section page instead.
 * Now the icon opens a flyout to its right listing the section's pages: on
 * hover (no focus taken, so the pointer can move on), on click, and on Enter
 * or Space (focus moves into the list). Choosing a row opens that page. The
 * flyout replaces the icon's tooltip: its heading carries the same name and
 * question.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '../../../components/ui/popover';
import { cn } from '../../../lib/utils';

export interface FlyoutPage {
  id: string;
  label: string;
  icon?: React.ReactNode;
  /** The question the page answers, under its name. */
  question?: string | null;
  active: boolean;
}

interface SidebarSectionFlyoutProps {
  label: string;
  question?: string | null;
  /** The rail's icon button. Rendered as the trigger; give it no tooltip. */
  trigger: React.ReactElement;
  pages: FlyoutPage[];
  onSelect: (id: string) => void;
}

/** How long the pointer may be off both the icon and the flyout before it closes. */
const HOVER_CLOSE_MS = 150;

export function SidebarSectionFlyout({ label, question, trigger, pages, onSelect }: SidebarSectionFlyoutProps) {
  const [open, setOpen] = useState(false);
  // Opened by the pointer: focus stays where it is, so hovering past does not steal it.
  const byHover = useRef(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClose = useCallback(() => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  }, []);
  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimer.current = setTimeout(() => { if (byHover.current) setOpen(false); }, HOVER_CLOSE_MS);
  }, [cancelClose]);
  useEffect(() => cancelClose, [cancelClose]);

  const onOpenChange = (next: boolean) => {
    cancelClose();
    byHover.current = false;
    setOpen(next);
  };

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger
        asChild
        onPointerEnter={event => {
          if (event.pointerType !== 'mouse') return;
          cancelClose();
          if (!open) { byHover.current = true; setOpen(true); }
        }}
        onPointerLeave={event => { if (event.pointerType === 'mouse') scheduleClose(); }}
        onClick={event => {
          // A click on a flyout the pointer opened keeps it open (pinned), rather than toggling it shut.
          if (open && byHover.current) { event.preventDefault(); byHover.current = false; cancelClose(); }
        }}
      >
        {trigger}
      </PopoverTrigger>
      <PopoverContent
        side="right"
        align="start"
        sideOffset={8}
        className="w-72 p-2"
        aria-label={`${label} pages`}
        onOpenAutoFocus={event => { if (byHover.current) event.preventDefault(); }}
        onPointerEnter={cancelClose}
        onPointerLeave={event => { if (event.pointerType === 'mouse') scheduleClose(); }}
      >
        <div className="px-2 pb-2 pt-1">
          <p className="text-sm font-medium text-foreground">{label}</p>
          {question && <p className="text-xs text-muted-foreground">{question}</p>}
        </div>
        <ul className="max-h-[70vh] overflow-y-auto">
          {pages.map(page => (
            <li key={page.id}>
              <button
                type="button"
                aria-current={page.active ? 'page' : undefined}
                title={page.question ?? undefined}
                onClick={() => { byHover.current = false; setOpen(false); onSelect(page.id); }}
                className={cn(
                  'flex min-h-[44px] md:min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none transition-colors',
                  'hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50',
                  page.active ? 'font-medium text-primary' : 'text-foreground',
                )}
              >
                {page.icon && <span className="shrink-0 text-muted-foreground" aria-hidden="true">{page.icon}</span>}
                <span className="min-w-0 truncate">{page.label}</span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export default SidebarSectionFlyout;
