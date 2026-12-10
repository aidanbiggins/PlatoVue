/**
 * Checkbox — the one check box. Radix under the hood (`ui/checkbox`), which
 * gives keyboard, form and indeterminate handling for free.
 *
 * The box itself is 16px because that is what a check box looks like; the
 * touch target comes from the 44px label row, so always pass a `label` (or
 * wrap a bare box in your own 44px row).
 *
 * `CheckboxIndicator` is the same box with no interactivity, for places that
 * already own the click — a `role="option"` row inside a listbox, for
 * instance, where nesting a real check box would be invalid.
 */

import React from 'react';
import { Checkbox as UiCheckbox } from '../../../../components/ui/checkbox';
import { Check } from 'lucide-react';
import { cn } from '../../../../lib/utils';
import { CHECKBOX_BOX, CHECKBOX_BOX_CHECKED, CHECKBOX_BOX_IDLE } from './controlStyles';

export interface CheckboxProps
  extends React.ComponentPropsWithoutRef<typeof UiCheckbox> {
  /** Text beside the box. Renders the 44px row that makes it touch-sized. */
  label?: React.ReactNode;
  /** Class for the label row (ignored when there is no label). */
  rowClassName?: string;
}

export const Checkbox = React.forwardRef<
  React.ElementRef<typeof UiCheckbox>,
  CheckboxProps
>(function Checkbox({ label, rowClassName, className, id, ...rest }, ref) {
  const box = <UiCheckbox ref={ref} id={id} className={className} {...rest} />;

  if (!label) return box;

  return (
    <label
      htmlFor={id}
      className={cn(
        'inline-flex items-center gap-2 min-h-[44px] cursor-pointer select-none text-sm text-foreground',
        rest.disabled && 'opacity-50 cursor-not-allowed',
        rowClassName,
      )}
    >
      {box}
      <span>{label}</span>
    </label>
  );
});

export interface CheckboxIndicatorProps {
  checked: boolean;
  className?: string;
}

/** Decorative check box. The row around it owns the click and the ARIA state. */
export function CheckboxIndicator({ checked, className }: CheckboxIndicatorProps) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        CHECKBOX_BOX,
        checked ? CHECKBOX_BOX_CHECKED : CHECKBOX_BOX_IDLE,
        className,
      )}
    >
      {checked && <Check className="size-3.5" />}
    </span>
  );
}

export default Checkbox;
