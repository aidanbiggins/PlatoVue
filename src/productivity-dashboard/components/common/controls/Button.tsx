/**
 * Button — the one text button.
 *
 * Class strings come from `../buttonStyles`, which the shadcn `ui/button`
 * layer also consumes, so the two can never drift.
 */

import React from 'react';
import { Loader2 } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../../../lib/utils';
import { BUTTON, BUTTON_SIZE, type ButtonSize, type ButtonVariant } from '../buttonStyles';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Visual weight. `primary` is the page's one main action. */
  variant?: ButtonVariant;
  /** `md` (44px, default) or `sm` (36px from `md` up, 44px on a phone). */
  size?: ButtonSize;
  /** Shows a spinner and disables the button. */
  loading?: boolean;
  /** Leading lucide icon, rendered at 16px before the label. */
  icon?: LucideIcon;
  /** Full width on mobile, intrinsic width from `md` up. */
  fullWidthOnMobile?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'secondary',
    size = 'md',
    loading = false,
    icon: Icon,
    fullWidthOnMobile = false,
    className,
    type = 'button',
    disabled,
    children,
    ...rest
  },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        BUTTON[variant],
        BUTTON_SIZE[size],
        fullWidthOnMobile && 'w-full md:w-auto',
        className,
      )}
      {...rest}
    >
      {loading ? (
        <Loader2 className="w-4 h-4 shrink-0 animate-spin" aria-hidden="true" />
      ) : (
        Icon && <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
      )}
      {children}
    </button>
  );
});

export default Button;
