/**
 * GlassDrawer
 *
 * The side sheet of the overlay system: anything that explains or drills into
 * the thing the user is looking at (req / candidate / HM / recruiter detail,
 * evidence, explain, citations, help, column mapping, "show your work").
 *
 * `size` (or legacy `width`) on tablets and desktops, where it slides in from
 * the side over a blurred backdrop. On a phone it rises from the bottom as a
 * sheet instead (`OverlaySheet`): grabber, pull down to dismiss, compact
 * header. The left-hand nav sheet stays a side sheet everywhere. Focus trap,
 * Escape and focus restore come from `hooks/useFocusTrap`; Back closes it
 * first (`useOverlayHistory`).
 *
 *   <GlassDrawer open={isOpen} title="Req detail" subtitle="Evidence"
 *                onClose={close} size="lg" footer={<button …/>}>
 *     …
 *   </GlassDrawer>
 *
 * `open` is optional: omit it and the drawer animates in on mount and is
 * unmounted by the parent (no exit animation).
 */

import React, { useId } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../../../lib/utils';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import { OverlayHeader } from './OverlayHeader';
import { OverlayBackdrop } from './OverlayBackdrop';
import { useBodyScrollLock } from './useBodyScrollLock';
import { useOverlayTransition } from './useOverlayTransition';
import { DRAWER_WIDTHS, OverlaySize } from './overlayConstants';
import { useOverlayLayer } from './useOverlayLayer';
import { useOverlayHistory } from './useOverlayHistory';
import { useSheetMode } from './useSheetMode';
import { OverlaySheet } from './OverlaySheet';
import { useCompactPresentation } from '../../../contexts/CompactPresentationContext';

export interface GlassDrawerProps {
  /** Title displayed in the drawer header. */
  title: string;
  /** Small eyebrow above the title, in sentence case. */
  subtitle?: string;
  /** One-line explanation under the title. */
  description?: React.ReactNode;
  /** Callback when the drawer is closed (Escape, backdrop, close button). */
  onClose: () => void;
  /** Desktop width preset: sm 420 / md 560 / lg 720 / xl 960. Default `md`. */
  size?: OverlaySize;
  /**
   * Explicit desktop width override (e.g. `"480px"`). Legacy escape hatch —
   * prefer `size`.
   */
  width?: string;
  /** Sticky footer, typically `BUTTON` actions. */
  footer?: React.ReactNode;
  /** Which edge the drawer slides from. `left` is for the mobile nav sheet. */
  side?: 'right' | 'left';
  /**
   * When provided the drawer animates out before unmounting. When omitted the
   * drawer is treated as open and animates in on mount.
   */
  open?: boolean;
  onAfterClose?: () => void;
  /** Extra classes on the scrolling body (same escape hatch as `GlassModal`). */
  bodyClassName?: string;
  /** Pinned under the title (section tabs); stays put while the body scrolls. */
  toolbar?: React.ReactNode;
  /** A keyboard open lands on Close even when the description holds a link. */
  focusCloseFirst?: boolean;
  children: React.ReactNode;
}

export function GlassDrawer({
  title,
  subtitle,
  description,
  onClose,
  size = 'md',
  width,
  footer,
  side = 'right',
  open,
  onAfterClose,
  bodyClassName,
  toolbar,
  focusCloseFirst,
  children,
}: GlassDrawerProps) {
  const titleId = useId();
  const descriptionId = useId();
  const isOpen = open === undefined ? true : open;
  const { mounted, visible } = useOverlayTransition(isOpen, { onExited: onAfterClose });
  const layer = useOverlayLayer(mounted);
  // Escape closes this drawer unless a dialog is stacked above it (the
  // focus-trap primitive keeps a stack of open layers).
  const trapRef = useFocusTrap(mounted, { onEscape: onClose });
  // The page behind must not scroll under the sheet — the same lock the modal
  // uses, refcounted so a modal opened from this drawer is safe.
  useBodyScrollLock(mounted);
  // Back closes the drawer before it leaves the page.
  useOverlayHistory(isOpen, onClose);
  const phone = useSheetMode();
  // The public landing's example drawers hold a few rows: there the panel
  // takes its content's height (up to the viewport), as the phone sheet does.
  // In the app it is always full height.
  const fitContent = useCompactPresentation();

  if (!mounted) return null;

  if (phone && side === 'right') {
    return createPortal(
      <>
        <OverlayBackdrop visible={visible} onClick={onClose} zIndex={layer.backdrop} />
        <OverlaySheet
          kind="drawer"
          title={title}
          titleId={titleId}
          subtitle={subtitle}
          description={description}
          descriptionId={descriptionId}
          toolbar={toolbar}
          onClose={onClose}
          footer={footer}
          bodyClassName={bodyClassName}
          visible={visible}
          isOpen={isOpen}
          zIndex={layer.panel}
          trapRef={trapRef}
        >
          {children}
        </OverlaySheet>
      </>,
      document.body,
    );
  }

  const resolvedWidth = width ?? `${DRAWER_WIDTHS[size]}px`;
  const closedTransform = side === 'left' ? '-translate-x-full' : 'translate-x-full';

  return createPortal(
    <>
      <OverlayBackdrop visible={visible} onClick={onClose} zIndex={layer.backdrop} />

      <div
        ref={trapRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={typeof description === 'string' ? descriptionId : undefined}
        tabIndex={-1}
        data-testid="glass-drawer"
        data-overlay-root=""
        className={cn(
          'glass-drawer fixed top-2 md:top-3 w-full max-w-[calc(100vw-1rem)] md:max-w-[calc(100vw-1.5rem)] md:w-[var(--overlay-w)]',
          fitContent
            ? 'max-h-[calc(100vh-1rem)] supports-[height:100dvh]:max-h-[calc(100dvh-1rem)] md:max-h-[calc(100vh-1.5rem)] md:supports-[height:100dvh]:max-h-[calc(100dvh-1.5rem)]'
            : 'h-[calc(100vh-1rem)] supports-[height:100dvh]:h-[calc(100dvh-1rem)] md:h-[calc(100vh-1.5rem)] md:supports-[height:100dvh]:h-[calc(100dvh-1.5rem)]',
          // clip, not hidden: a hidden box can still be scrolled by code (scrollIntoView scrolls every ancestor), which would slide the title and close button out of a fixed shell. hidden stays as the fallback where clip is unknown (Safari before 16): its rule comes first in the stylesheet.
          'flex flex-col overflow-hidden overflow-clip rounded-3xl',
          'transition-[transform,opacity] motion-reduce:transition-none',
          side === 'left' ? 'left-2 md:left-3' : 'right-2 md:right-3',
          visible
            ? 'translate-x-0 opacity-100 [transition-duration:220ms] ease-out'
            : `${closedTransform} opacity-0 [transition-duration:180ms] ease-in`,
        )}
        style={
          {
            zIndex: layer.panel,
            '--overlay-w': resolvedWidth,
          } as React.CSSProperties
        }
      >
        <OverlayHeader
          title={title}
          titleId={titleId}
          subtitle={subtitle}
          description={description}
          descriptionId={descriptionId}
          toolbar={toolbar}
          onClose={onClose}
          focusCloseFirst={focusCloseFirst}
        />

        <div tabIndex={0} role="group" aria-label={`${title} content`} className={cn('min-h-0 grow overflow-auto overscroll-contain p-5 md:p-6 space-y-5 text-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50', bodyClassName)}>
          {children}
        </div>

        {footer && (
          <div className="glass-drawer-footer p-4 md:px-6 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col md:flex-row md:justify-end gap-2 shrink-0">
            {footer}
          </div>
        )}
      </div>
    </>,
    document.body,
  );
}

export default GlassDrawer;
