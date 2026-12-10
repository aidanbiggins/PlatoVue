/**
 * CollapsibleSection — a secondary panel the reader can fold away.
 *
 * On a phone a screen that stacks eight panels is eight screens of scrolling
 * before the reader reaches anything below the fold. Wrapping the secondary
 * panels in this collapses them by default on mobile and leaves them open on
 * desktop, where the horizontal room exists.
 *
 *   <CollapsibleSection id="stalled" title="Stalled reqs" summary="12 reqs">
 *     <StalledReqTable … />
 *   </CollapsibleSection>
 *
 * The open/closed default is per breakpoint, decided once from `useIsMobile`;
 * after that it is the reader's, so resizing does not throw their state away.
 * `lazy` keeps children unmounted until the first open, which is what makes
 * this worth using around an expensive table.
 *
 * A badge, a "?" or a link can sit on the title row (`headerExtra`, or
 * portalled into the element `headerSlotRef` receives). They stay outside the
 * toggle, each its own control; the rest of the row still opens and closes
 * the section.
 */

import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { useIsMobile } from '../../hooks/useIsMobile';
import { LabelTitle } from '../v2/HeadingsV2';

const REVEAL_EVENT = 'platovue:reveal-section';

/**
 * Bring a target into view, opening the fold it sits in first: a link that
 * scrolls to a closed fold on a phone shows the reader nothing. The fold
 * mounts its children on open, so the scroll waits for the next layout.
 */
export function revealSection(targetId: string, foldId?: string) {
  if (foldId) window.dispatchEvent(new CustomEvent(REVEAL_EVENT, { detail: foldId }));
  requestAnimationFrame(() => requestAnimationFrame(() => {
    document.getElementById(targetId)?.scrollIntoView({ block: 'start' });
  }));
}

export interface CollapsibleSectionProps {
  /** Stable id — names the region for `aria-controls` / `aria-labelledby`. */
  id: string;
  /** Section heading. Rendered as `LabelTitle`, the section-header level. */
  title: string;
  /** One line shown beside the title while collapsed (e.g. "12 reqs"). */
  summary?: React.ReactNode;
  /** Open state on a phone. Default `false` — that is the point of the wrapper. */
  defaultOpenMobile?: boolean;
  /** Open state from `md` up. Default `true`. */
  defaultOpenDesktop?: boolean;
  /** Mount children only once the section has been opened. */
  lazy?: boolean;
  /** Extra classes on the wrapper. */
  className?: string;
  /** On the title row, outside the toggle: a badge, a "?", a link. Shown open or closed. */
  headerExtra?: React.ReactNode;
  /**
   * Receives an element on the title row, after `headerExtra`, for content
   * portalled in from inside the section. Setting either opts into the row.
   */
  headerSlotRef?: (el: HTMLElement | null) => void;
  children: React.ReactNode;
}

export function CollapsibleSection({
  id,
  title,
  summary,
  defaultOpenMobile = false,
  defaultOpenDesktop = true,
  lazy = false,
  className,
  headerExtra,
  headerSlotRef,
  children,
}: CollapsibleSectionProps) {
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(() =>
    isMobile ? defaultOpenMobile : defaultOpenDesktop
  );
  // Once the reader has touched the control, the breakpoint no longer decides.
  const touched = useRef(false);
  // Idempotent latch: children stay mounted after the first open so a lazy
  // section does not re-run its work every time it is folded and unfolded.
  const everOpened = useRef(false);
  everOpened.current = everOpened.current || open;

  useEffect(() => {
    if (touched.current) return;
    setOpen(isMobile ? defaultOpenMobile : defaultOpenDesktop);
  }, [isMobile, defaultOpenMobile, defaultOpenDesktop]);

  // A link elsewhere on the page asked for this fold (revealSection).
  useEffect(() => {
    const onReveal = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== id) return;
      touched.current = true;
      setOpen(true);
    };
    window.addEventListener(REVEAL_EVENT, onReveal);
    return () => window.removeEventListener(REVEAL_EVENT, onReveal);
  }, [id]);

  const toggle = () => {
    touched.current = true;
    setOpen((prev) => !prev);
  };

  const headerId = `${id}-header`;
  const shouldRenderChildren = !lazy || everOpened.current;
  const chevron = (
    <ChevronDown
      aria-hidden="true"
      className={cn(
        'w-4 h-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
        open && 'rotate-180'
      )}
    />
  );
  const titleAndSummary = (
    // The summary keeps at least 8rem beside the title; under a long title it
    // drops to its own line rather than truncating to a word.
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
      <LabelTitle className="shrink-0">{title}</LabelTitle>
      {summary && !open && (
        <span className="min-w-[8rem] max-w-full flex-1 truncate text-xs text-muted-foreground">{summary}</span>
      )}
    </span>
  );
  const hasHeaderRow = headerExtra !== undefined || headerSlotRef !== undefined;

  return (
    <div className={cn('border-b border-border/50 last:border-b-0', className)}>
      {hasHeaderRow ? (
        // The toggle's tap area (its ::after) covers the whole row; the
        // extras sit above it, so each is its own control.
        <div className="relative flex min-h-[44px] items-center gap-2 py-2">
          <button
            type="button"
            id={headerId}
            onClick={toggle}
            aria-expanded={open}
            aria-controls={id}
            className={cn(
              'flex min-w-0 text-left outline-none transition-colors hover:text-foreground',
              'after:absolute after:inset-0 after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring/50'
            )}
          >
            {titleAndSummary}
          </button>
          <div className="relative z-10 flex shrink-0 items-center gap-2">
            {headerExtra}
            <div ref={headerSlotRef} className="contents" />
          </div>
          <span className="ml-auto flex shrink-0">{chevron}</span>
        </div>
      ) : (
        <button
          type="button"
          id={headerId}
          onClick={toggle}
          aria-expanded={open}
          aria-controls={id}
          className={cn(
            'flex w-full min-h-[44px] items-center justify-between gap-3 py-2 text-left',
            'outline-none transition-colors hover:text-foreground',
            'focus-visible:ring-2 focus-visible:ring-ring/50'
          )}
        >
          {titleAndSummary}
          {chevron}
        </button>
      )}

      <div
        id={id}
        role="region"
        aria-labelledby={headerId}
        hidden={!open}
        className="pb-3"
      >
        {shouldRenderChildren ? children : null}
      </div>
    </div>
  );
}

export default CollapsibleSection;
