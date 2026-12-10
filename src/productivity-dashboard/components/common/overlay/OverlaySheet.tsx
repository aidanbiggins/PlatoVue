/**
 * OverlaySheet — the phone form of GlassDrawer and GlassModal.
 *
 * Below the `md` breakpoint (and on a phone held sideways) a drawer or modal
 * rises from the bottom edge as a sheet: rounded top, a grabber, sized to its
 * content up to 92% of the visible height (or the whole screen for an
 * editor), pulled down to dismiss, sitting on top of the on-screen keyboard.
 *
 * Only the title row and the footer are pinned. The eyebrow and description
 * scroll with the content, and the footer's buttons share one row, so the
 * content keeps most of a small screen. The drawer's or modal's own focus
 * trap, Escape, history step and scroll lock stay with the caller.
 */

import React, { useCallback, useRef } from 'react';
import { cn } from '../../../../lib/utils';
import { OverlayHeader, OverlaySheetIntro } from './OverlayHeader';
import { useKeyboardInset } from './useKeyboardInset';
import { usePrefersReducedMotion } from './useOverlayTransition';
import { useSheetDrag } from './useSheetDrag';

/** Gap kept above a full-screen sheet so the page behind still reads as "under" it. */
const SHEET_TOP_GAP = 'max(0.5rem, env(safe-area-inset-top))';

/**
 * Capped inner lists (`max-h-[300px] overflow-y-auto`) trap a swipe on a
 * phone: it scrolls the short list and never the sheet. In a sheet the body
 * is the one scroller, so those caps are lifted. An element can keep its own
 * scroller with `data-own-scroll`.
 */
const SINGLE_SCROLLER =
  '[&_[class*=max-h-][class*=overflow-y-auto]:not([data-own-scroll])]:max-h-none ' +
  '[&_[class*=max-h-][class*=overflow-y-auto]:not([data-own-scroll])]:overflow-y-visible';

export interface OverlaySheetProps {
  kind: 'drawer' | 'modal';
  title: string;
  titleId: string;
  subtitle?: string;
  description?: React.ReactNode;
  descriptionId: string;
  icon?: React.ReactNode;
  toolbar?: React.ReactNode;
  hideClose?: boolean;
  onClose: () => void;
  footer?: React.ReactNode;
  bodyClassName?: string;
  /** Take the whole screen (an editor), not just the content's height. */
  fullScreen?: boolean;
  visible: boolean;
  /** The caller's open state: read after a drag asks to close. */
  isOpen: boolean;
  zIndex: number;
  /** The caller's focus-trap ref. */
  trapRef: (node: HTMLDivElement | null) => void;
  children: React.ReactNode;
}

export function OverlaySheet({
  kind,
  title,
  titleId,
  subtitle,
  description,
  descriptionId,
  icon,
  toolbar,
  hideClose,
  onClose,
  footer,
  bodyClassName,
  fullScreen = false,
  visible,
  isOpen,
  zIndex,
  trapRef,
  children,
}: OverlaySheetProps) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const setRefs = useCallback((node: HTMLDivElement | null) => {
    sheetRef.current = node;
    trapRef(node);
  }, [trapRef]);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;
  const reducedMotion = usePrefersReducedMotion();
  const keyboard = useKeyboardInset(true);
  // A sheet with no close button is a decision the user must answer in the
  // footer (a busy confirmation); it does not drag away either.
  useSheetDrag(sheetRef, {
    enabled: !hideClose,
    isOpen: () => isOpenRef.current,
    onDismiss: onClose,
    reducedMotion,
  });

  const keyboardUp = keyboard.bottom > 0;
  const style: React.CSSProperties = { zIndex };
  if (keyboardUp) {
    // Sit on the keyboard and fit what is left of the screen.
    style.bottom = keyboard.bottom;
    if (fullScreen) style.height = `calc(${keyboard.height}px - 0.5rem)`;
    else style.maxHeight = `calc(${keyboard.height}px - 0.5rem)`;
  } else if (fullScreen) {
    style.height = `calc(100dvh - ${SHEET_TOP_GAP})`;
  }
  const flushBody = /(^|\s)!?p-0(\s|$)/.test(bodyClassName ?? '');

  return (
    <div
      ref={setRefs}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={typeof description === 'string' ? descriptionId : undefined}
      tabIndex={-1}
      data-testid={kind === 'drawer' ? 'glass-drawer' : 'glass-modal'}
      data-overlay-root=""
      data-sheet={fullScreen ? 'full' : ''}
      className={cn(
        kind === 'drawer' ? 'glass-drawer' : 'glass-modal',
        // clip, not hidden: code can still scroll a hidden box (scrollIntoView scrolls every ancestor), which would slide the title and close button off a fixed sheet. hidden stays as the fallback where clip is unknown (Safari before 16): its rule comes first in the stylesheet.
        'fixed inset-x-0 bottom-0 mx-auto flex w-full max-w-[640px] flex-col overflow-hidden overflow-clip rounded-t-3xl',
        !fullScreen && 'max-h-[92vh] supports-[height:100dvh]:max-h-[92dvh]',
        'transition-transform motion-reduce:transition-none',
        visible
          ? 'translate-y-0 [transition-duration:220ms] ease-out'
          : 'translate-y-full [transition-duration:180ms] ease-in',
      )}
      style={style}
    >
      <OverlayHeader
        compact
        title={title}
        titleId={titleId}
        descriptionId={descriptionId}
        icon={icon}
        toolbar={toolbar}
        hideClose={hideClose}
        onClose={onClose}
      />

      <div
        tabIndex={0}
        role="group"
        aria-label={`${title} content`}
        className={cn(
          'min-h-0 grow overflow-auto overscroll-none px-4 pb-4 pt-3 space-y-4 text-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50',
          SINGLE_SCROLLER,
          // No footer: the body's last line clears the home indicator itself.
          !footer && 'pb-[max(1rem,env(safe-area-inset-bottom))]',
          bodyClassName,
        )}
      >
        {(subtitle || description) && (
          <div className={flushBody ? 'px-4 pt-3' : undefined}>
            <OverlaySheetIntro subtitle={subtitle} description={description} descriptionId={descriptionId} />
          </div>
        )}
        {children}
      </div>

      {/* A full-screen editor hides its footer while the keyboard is up: the
          rows being typed into need the room, and Save is one tap on Done away. */}
      {footer && !(fullScreen && keyboardUp) && (
        <div
          className={cn(
            'glass-drawer-footer flex shrink-0 flex-row flex-wrap items-center justify-end gap-2 px-4 pt-3',
            // The home indicator, unless the keyboard is covering it.
            keyboardUp ? 'pb-3' : 'pb-[max(0.75rem,env(safe-area-inset-bottom))]',
            // One row: the actions share it, each growing from its own label's
            // width, whatever width the caller gave them for a stacked layout.
            '[&>button]:w-auto [&>button]:min-w-0 [&>button]:flex-[1_1_auto] [&>a]:w-auto [&>a]:flex-[1_1_auto]',
            '[&>p]:basis-full',
          )}
        >
          {footer}
        </div>
      )}
    </div>
  );
}

export default OverlaySheet;
