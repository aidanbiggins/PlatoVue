/**
 * InAppLink — a name or label that opens a page inside PlatoVue.
 *
 * Text that reads as text, with a quiet underline to say it goes somewhere
 * (the Greenhouse links carry an external mark instead). A button, not an
 * anchor: the caller decides how to get there (close the drawer, then
 * navigate). 44px tall on a phone; from `md` up it keeps the line's height so
 * a row of names does not grow. It forwards its ref, so it can be the trigger
 * of a tooltip (InfoTip) that anchors to it.
 */
import React from 'react';
import { cn } from '../../../../lib/utils';

interface InAppLinkProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  /** `primary` for an action ("Open role"); `quiet` (default) for a name. */
  tone?: 'quiet' | 'primary';
}

export const InAppLink = React.forwardRef<HTMLButtonElement, InAppLinkProps>(function InAppLink({ tone = 'quiet', className, children, ...rest }, ref) {
  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        'inline-flex max-w-full min-h-[44px] items-center gap-1 rounded text-left outline-none transition-colors md:min-h-0',
        'underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring/50',
        tone === 'primary' ? 'text-primary underline decoration-primary/40 hover:decoration-primary' : 'text-foreground underline decoration-muted-foreground/40 hover:text-primary hover:decoration-primary',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});

export default InAppLink;
