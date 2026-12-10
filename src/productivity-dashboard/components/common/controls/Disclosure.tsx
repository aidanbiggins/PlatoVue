/**
 * Disclosure — the one expand/collapse block.
 *
 * A summary line the reader always sees, and a panel they open when they want
 * the detail: a method note under a number, a "show your work" block, the
 * caveats under a report. It replaces the native `<details>`/`<summary>`,
 * which shipped three different summary faces across V2, gave no focus ring,
 * and left the disclosure state invisible to assistive tech.
 *
 *   <Disclosure summary="How this is counted">
 *     <p>…</p>
 *   </Disclosure>
 *
 * Uncontrolled by default (`defaultOpen`); pass `open` + `onOpenChange` when
 * the screen owns the state (one open section at a time, a state restored
 * from a URL).
 *
 * Variant: `bordered` (default) is a card of its own — use it when the block
 * sits between other blocks. `inline` carries no surface, for a note that
 * belongs to the paragraph above it. Size `sm` is the footnote face.
 */

import React, { useCallback, useId, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '../../../../lib/utils';

export interface DisclosureProps {
  /** The always-visible line. Clicking it toggles the panel. */
  summary: React.ReactNode;
  children: React.ReactNode;
  /** Open on first render. Ignored when `open` is provided. */
  defaultOpen?: boolean;
  /** Controlled open state. Pair it with `onOpenChange`. */
  open?: boolean;
  /** Called with the next open state on every toggle. */
  onOpenChange?: (open: boolean) => void;
  /** `bordered` (default) draws its own card; `inline` carries no surface. */
  variant?: 'bordered' | 'inline';
  /** `md` (default) or `sm`, the footnote face. */
  size?: 'md' | 'sm';
  className?: string;
  /** Id for the wrapper element. */
  id?: string;
  /** Extra classes on the summary button. */
  summaryClassName?: string;
  /** Keep the panel mounted (hidden) while closed, so a form inside keeps its unsaved edits. */
  keepMounted?: boolean;
}

export function Disclosure({
  summary,
  children,
  defaultOpen = false,
  open,
  onOpenChange,
  variant = 'bordered',
  size = 'md',
  className,
  id,
  summaryClassName,
  keepMounted = false,
}: DisclosureProps) {
  const reactId = useId();
  const panelId = `${reactId}-panel`;
  const summaryId = `${reactId}-summary`;
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen);
  const isControlled = open !== undefined;
  const isOpen = isControlled ? open : uncontrolledOpen;

  const toggle = useCallback(() => {
    const next = !isOpen;
    if (!isControlled) setUncontrolledOpen(next);
    onOpenChange?.(next);
  }, [isControlled, isOpen, onOpenChange]);

  const bordered = variant === 'bordered';

  return (
    <div
      id={id}
      className={cn(bordered && 'rounded-xl border border-border bg-background/20', className)}
    >
      <button
        type="button"
        id={summaryId}
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={toggle}
        className={cn(
          'flex w-full items-center gap-2 text-left transition-colors rounded-lg',
          'outline-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
          // 44 px on phones (the touch-target rule), the compact height from md up,
          // the same phone-then-desktop pattern BUTTON_SIZE sm uses.
          size === 'sm' ? 'min-h-[44px] md:min-h-9' : 'min-h-11',
          bordered && 'px-4',
          bordered
            ? 'text-sm font-medium text-foreground'
            : size === 'sm'
              ? 'text-xs text-muted-foreground hover:text-foreground'
              : 'text-sm text-foreground',
          summaryClassName,
        )}
      >
        <ChevronRight
          aria-hidden="true"
          className={cn(
            'shrink-0 transition-transform duration-200 motion-reduce:transition-none',
            size === 'sm' ? 'w-3.5 h-3.5' : 'w-4 h-4',
            isOpen && 'rotate-90',
          )}
        />
        <span className="min-w-0 flex-1">{summary}</span>
      </button>

      {(isOpen || keepMounted) && (
        <div
          id={panelId}
          hidden={!isOpen}
          role="region"
          aria-labelledby={summaryId}
          className={cn(bordered ? 'px-4 pb-4' : 'mt-2', size === 'sm' && 'text-xs')}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export default Disclosure;
