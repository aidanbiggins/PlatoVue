/**
 * OverlayBackdrop — the dimmed, blurred sheet behind every modal and drawer.
 *
 * Surface comes from the `.glass-backdrop` rule in `src/index.css`
 * (rgba black + 4px blur); this component only owns position, z-index and the
 * opacity transition. Decorative: `aria-hidden`, click closes.
 */

import React from 'react';
import { cn } from '../../../../lib/utils';
import { OVERLAY_Z } from './overlayConstants';

export interface OverlayBackdropProps {
  /** Fade in when true, out when false. */
  visible: boolean;
  /** Click anywhere on the backdrop. */
  onClick?: () => void;
  className?: string;
  zIndex?: number;
}

export function OverlayBackdrop({ visible, onClick, className, zIndex = OVERLAY_Z.backdrop }: OverlayBackdropProps) {
  return (
    <div
      data-testid="overlay-backdrop"
      aria-hidden="true"
      className={cn(
        'fixed inset-0 glass-backdrop transition-opacity motion-reduce:transition-none',
        visible ? 'opacity-100 [transition-duration:220ms] ease-out' : 'opacity-0 [transition-duration:180ms] ease-in',
        className,
      )}
      style={{ zIndex }}
      onClick={onClick}
    />
  );
}

export default OverlayBackdrop;
