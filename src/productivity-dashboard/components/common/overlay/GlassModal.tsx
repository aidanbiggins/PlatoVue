/**
 * GlassModal
 *
 * The centered shell of the overlay system: decisions and documents —
 * confirmations, PII warnings, import progress, exec brief, drill-down record
 * lists, meeting pack.
 *
 * Same header / footer / close conventions as `GlassDrawer`; scales + fades in
 * over a blurred backdrop on tablets and desktops. On a phone it rises from the
 * bottom as a sheet (`OverlaySheet`), full screen for an editor
 * (`fullScreenOnPhone`). Focus trap, Escape and focus restore come from
 * `hooks/useFocusTrap`; Back closes it first (`useOverlayHistory`); the page
 * behind cannot scroll while it is open.
 *
 *   <GlassModal open={isOpen} title="Clear data?" size="sm"
 *               onClose={close} footer={<button className={BUTTON.danger}/>}>
 *     …
 *   </GlassModal>
 */

import React, { useId } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../../../../lib/utils';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import { OverlayHeader } from './OverlayHeader';
import { OverlayBackdrop } from './OverlayBackdrop';
import { useBodyScrollLock } from './useBodyScrollLock';
import { useOverlayTransition } from './useOverlayTransition';
import { MODAL_WIDTHS, OverlaySize } from './overlayConstants';
import { useOverlayLayer } from './useOverlayLayer';
import { useOverlayHistory } from './useOverlayHistory';
import { useSheetMode } from './useSheetMode';
import { OverlaySheet } from './OverlaySheet';

export interface GlassModalProps {
  /** Title displayed in the modal header. */
  title: string;
  /** Small eyebrow above the title, in sentence case. */
  subtitle?: string;
  /** One-line explanation under the title. */
  description?: React.ReactNode;
  /** Optional leading icon block in the header (status badge, shield, …). */
  icon?: React.ReactNode;
  /** Callback when the modal is closed (Escape, backdrop, close button). */
  onClose: () => void;
  /** Width preset: sm 448 / md 640 / lg 896 / xl 1152. */
  size?: OverlaySize;
  /** `top` for document-like content (exec brief, drill-down lists). */
  align?: 'center' | 'top';
  /** Sticky footer, typically `BUTTON` actions. */
  footer?: React.ReactNode;
  /** Hide the header close button (a confirmation with only footer actions). */
  hideClose?: boolean;
  /**
   * When provided the modal animates out before unmounting. When omitted the
   * modal is treated as open and animates in on mount.
   */
  open?: boolean;
  onAfterClose?: () => void;
  /** Extra classes on the scrolling body. */
  bodyClassName?: string;
  /** Pinned under the title (a report switch, section tabs). */
  toolbar?: React.ReactNode;
  /** On a phone, take the whole screen: an editor with many fields. */
  fullScreenOnPhone?: boolean;
  children: React.ReactNode;
}

export function GlassModal({
  title,
  subtitle,
  description,
  icon,
  onClose,
  size = 'md',
  align = 'center',
  footer,
  hideClose = false,
  open,
  onAfterClose,
  bodyClassName,
  toolbar,
  fullScreenOnPhone = false,
  children,
}: GlassModalProps) {
  const titleId = useId();
  const descriptionId = useId();
  const isOpen = open === undefined ? true : open;
  const { mounted, visible } = useOverlayTransition(isOpen, { onExited: onAfterClose });
  const layer = useOverlayLayer(mounted);
  const trapRef = useFocusTrap(mounted, { onEscape: onClose });
  useBodyScrollLock(mounted);
  // Back closes the modal before it leaves the page.
  useOverlayHistory(isOpen, onClose);
  const phone = useSheetMode();

  if (!mounted) return null;

  if (phone) {
    return createPortal(
      <>
        <OverlayBackdrop visible={visible} onClick={onClose} zIndex={layer.backdrop} />
        <OverlaySheet
          kind="modal"
          title={title}
          titleId={titleId}
          subtitle={subtitle}
          description={description}
          descriptionId={descriptionId}
          icon={icon}
          toolbar={toolbar}
          hideClose={hideClose}
          onClose={onClose}
          footer={footer}
          bodyClassName={bodyClassName}
          fullScreen={fullScreenOnPhone}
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

  return createPortal(
    <>
      <OverlayBackdrop visible={visible} onClick={onClose} zIndex={layer.backdrop} />

      <div
        data-overlay-root=""
        className={cn(
          'fixed inset-0 flex justify-center overflow-y-auto p-4',
          align === 'top' ? 'items-start pt-[6vh]' : 'items-center',
        )}
        style={{ zIndex: layer.panel }}
        onClick={(e) => {
          // Only a click on the padding around the panel closes it.
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          ref={trapRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={typeof description === 'string' ? descriptionId : undefined}
          tabIndex={-1}
          data-testid="glass-modal"
          className={cn(
            'glass-modal rounded-3xl flex flex-col overflow-hidden',
            // `90dvh` tracks iOS Safari's visible viewport, which shrinks and
            // grows with the toolbar; `90vh` does not, so a tall modal's footer
            // ends up under it. `max-h-[90vh]` stays as the fallback.
            'w-[var(--overlay-w)] max-w-[calc(100vw-2rem)]',
            'max-h-[90vh] supports-[height:100dvh]:max-h-[90dvh]',
            'transition-[transform,opacity] motion-reduce:transition-none',
            visible
              ? 'opacity-100 scale-100 [transition-duration:220ms] ease-out'
              : 'opacity-0 scale-[0.98] [transition-duration:180ms] ease-in',
          )}
          style={{ '--overlay-w': `${MODAL_WIDTHS[size]}px` } as React.CSSProperties}
        >
          <OverlayHeader
            title={title}
            titleId={titleId}
            subtitle={subtitle}
            description={description}
            descriptionId={descriptionId}
            icon={icon}
            toolbar={toolbar}
            hideClose={hideClose}
            onClose={onClose}
          />

          <div tabIndex={0} role="group" aria-label={`${title} content`} className={cn('min-h-0 grow overflow-auto overscroll-contain p-5 md:p-6 space-y-5 text-sm leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50', bodyClassName)}>
            {children}
          </div>

          {footer && (
            <div className="glass-drawer-footer p-4 md:px-6 pb-[max(1rem,env(safe-area-inset-bottom))] flex flex-col md:flex-row md:flex-wrap md:justify-end gap-2 shrink-0">
              {footer}
            </div>
          )}
        </div>
      </div>
    </>,
    document.body,
  );
}

export default GlassModal;
