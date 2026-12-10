/**
 * InfoTip — a themed tooltip on an interactive trigger.
 *
 * Reach for this instead of a native `title=` whenever the thing being
 * explained is a control: `title` does not appear on touch, ignores the theme
 * and waits about a second. Informational `title` on static text is fine and
 * is not worth a mass conversion.
 *
 * A tooltip opens on hover and focus, and Radix tooltips ignore touch, so on
 * a screen that cannot hover the same content opens on a tap instead, as a
 * popover in the same surface. `hoverOnly` keeps a trigger's own tap: a name
 * that opens a page stays a plain link on a touch screen, with no tip.
 */

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { HelpCircle } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../../components/ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from '../../../../components/ui/popover';
import { cn } from '../../../../lib/utils';
import { ICON_BUTTON } from '../buttonStyles';

const HOVER_QUERY = '(hover: none)';
function subscribeHover(onChange: () => void) {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const media = window.matchMedia(HOVER_QUERY);
  media.addEventListener?.('change', onChange);
  return () => media.removeEventListener?.('change', onChange);
}
/** True on a screen that cannot hover (a phone, a tablet without a mouse). */
function useCannotHover(): boolean {
  return useSyncExternalStore(
    subscribeHover,
    () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(HOVER_QUERY).matches,
    () => false,
  );
}

/** How long a tap's click may trail its pointerdown and still be swallowed. */
const DISMISS_CLICK_MS = 700;

/**
 * Swallow the click that follows the tap which dismissed a tip, so it does
 * not also press the tile or row under the finger. Capturing on document runs
 * before React's own listeners. A tap that turned into a scroll sends no
 * click; the guard then lapses on its own.
 */
function swallowNextClick() {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const done = () => {
    document.removeEventListener('click', onClick, true);
    if (timer) clearTimeout(timer);
  };
  const onClick = (event: MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    done();
  };
  document.addEventListener('click', onClick, true);
  timer = setTimeout(done, DISMISS_CLICK_MS);
}

/** The tap-to-open form of InfoTip on a screen that cannot hover. */
function TouchTip({ trigger, side, content }: { trigger: React.ReactElement; side: NonNullable<InfoTipProps['side']>; content: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement | null>(null);

  // A tap outside closes the tip and is spent doing so: it must not also
  // press whatever is under it (a KPI tile opening its breakdown). Closing on
  // pointerdown, not on click, also works where iOS sends no click for a tap
  // on plain content.
  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: Event) => {
      const target = event.target as Element | null;
      // The tip's own content, and its trigger (which toggles it itself).
      const panel = contentRef.current?.closest('[id]');
      if (target && (contentRef.current?.contains(target) || (panel && target.closest(`[aria-controls="${panel.id}"]`)))) return;
      setOpen(false);
      swallowNextClick();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);

  // There is no room beside the trigger on a phone: a tip asked to open to
  // the left or right opens below (flipping above when there is no room
  // below) and is kept 16px inside the screen edges, so no line is cut off.
  const touchSide = side === 'left' || side === 'right' ? 'bottom' : side;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        side={touchSide}
        collisionPadding={16}
        // Outside taps are handled above.
        onPointerDownOutside={event => event.preventDefault()}
        className="w-fit max-w-[min(320px,calc(100vw-2rem))] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto overscroll-contain rounded-xl px-3 py-2 text-xs"
      >
        <div ref={contentRef}>{content}</div>
      </PopoverContent>
    </Popover>
  );
}

export interface InfoTipProps {
  /** Tooltip body. One or two sentences. */
  content: React.ReactNode;
  /**
   * Custom trigger. Omit it to get the default lucide `Info` button — in
   * which case `label` names it for screen readers.
   */
  children?: React.ReactElement;
  /** Accessible name for the default trigger. */
  label?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  className?: string;
  /** No tap-to-open on a screen that cannot hover: the trigger keeps its own tap. */
  hoverOnly?: boolean;
  /** Milliseconds a pointer rests on the trigger before the tip opens (default: at once). Focus always opens it at once. */
  delayDuration?: number;
}

export function InfoTip({
  content,
  children,
  label = 'More information',
  side = 'top',
  className,
  hoverOnly = false,
  delayDuration,
}: InfoTipProps) {
  const cannotHover = useCannotHover();
  if (cannotHover && hoverOnly && children) return children;
  const trigger = children ?? (
    <button type="button" aria-label={label} className={cn(ICON_BUTTON, className)}>
      <HelpCircle className="w-4 h-4" aria-hidden="true" />
    </button>
  );
  if (cannotHover) return <TouchTip trigger={trigger} side={side} content={content} />;
  return (
    <Tooltip delayDuration={delayDuration}>
      <TooltipTrigger asChild>
        {children ?? (
          <button type="button" aria-label={label} className={cn(ICON_BUTTON, className)}>
            <HelpCircle className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </TooltipTrigger>
      <TooltipContent side={side} className="max-w-xs">
        {/* Long tips scroll here, not on the content, which would clip its arrow. */}
        <div className="max-h-[var(--radix-tooltip-content-available-height)] overflow-y-auto">{content}</div>
      </TooltipContent>
    </Tooltip>
  );
}

export default InfoTip;
