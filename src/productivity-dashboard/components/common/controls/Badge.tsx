/**
 * Badge — a static status label. Never interactive: if it can be clicked or
 * dismissed it is a `Chip`, not a badge.
 *
 * Radius rule for the whole app: badges are `rounded-md`, chips and segmented
 * tracks are `rounded-full`.
 */

import React from 'react';
import { cn } from '../../../../lib/utils';
import { BADGE, TONE, type ControlTone } from './controlStyles';

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** Status colour. Colour encodes meaning here, never decoration. */
  tone?: ControlTone;
}

export const Badge = React.forwardRef<HTMLSpanElement, BadgeProps>(function Badge(
  { tone = 'neutral', className, children, ...rest },
  ref,
) {
  return (
    <span ref={ref} className={cn(BADGE, TONE[tone], 'border-0', className)} {...rest}>
      {children}
    </span>
  );
});

export default Badge;
