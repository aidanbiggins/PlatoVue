/**
 * IconButton — the one close/icon button in overlays.
 *
 * 44x44 minimum touch target, muted → foreground on hover, visible focus ring.
 * `aria-label` is required: an icon-only button has no accessible name without
 * one.
 */

import React from 'react';
import { cn } from '../../../../lib/utils';
import { ICON_BUTTON } from '../buttonStyles';

export type IconButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  'aria-label': string;
};

export const IconButton = React.forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton({ className, type = 'button', children, ...rest }, ref) {
    return (
      <button ref={ref} type={type} className={cn(ICON_BUTTON, className)} {...rest}>
        {children}
      </button>
    );
  },
);

export default IconButton;
