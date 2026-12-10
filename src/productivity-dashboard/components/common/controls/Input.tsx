/**
 * Input — text, number, date and search fields.
 *
 * Date inputs stay native `type="date"`: the OS picker is the one every user
 * already knows and it works on touch without shipping a calendar widget.
 *
 * A `type="number"` field asks the phone for the keypad that fits it (see
 * `numberInputMode`) and labels the return key "Done", unless the caller sets
 * `inputMode` / `enterKeyHint` itself. For a number the user must not leave
 * empty, use `NumberInput`, which also keeps a cleared field empty while the
 * user types.
 */

import React from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../../../lib/utils';
import { INPUT, INPUT_INVALID } from './controlStyles';

/**
 * The on-screen keyboard for a number field. A whole number that cannot go
 * below zero gets the digits-only pad, a fraction that cannot go below zero
 * the pad with a decimal point. A field that may go negative keeps the full
 * numbers-and-punctuation keyboard, the only one on iOS with a minus key.
 */
export function numberInputMode(
  min: React.InputHTMLAttributes<HTMLInputElement>['min'],
  step: React.InputHTMLAttributes<HTMLInputElement>['step'],
): React.HTMLAttributes<HTMLInputElement>['inputMode'] {
  const minValue = min === undefined || min === '' ? NaN : Number(min);
  if (!(minValue >= 0)) return undefined;
  const stepValue = step === undefined || step === '' ? 1 : step === 'any' ? NaN : Number(step);
  const wholeSteps = Number.isInteger(stepValue) && Number.isInteger(minValue);
  return wholeSteps ? 'numeric' : 'decimal';
}

/**
 * Spread on a field whose text must reach the app exactly as typed: an API
 * key, a model or column id, a host, a typed confirmation. A phone keyboard
 * otherwise capitalises the first letter ("Sk-…" fails the "sk-" check) and
 * "corrects" words it does not know ("localhost").
 */
export const VERBATIM_INPUT_PROPS = {
  autoCapitalize: 'off',
  autoCorrect: 'off',
  spellCheck: false,
} as const;

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  /** Lucide icon drawn inside the left edge; adds the matching left padding. */
  leadingIcon?: LucideIcon;
  /** Node pinned to the right edge (a clear button, a unit, a reveal toggle). */
  trailingSlot?: React.ReactNode;
  /** Paints the destructive border and ring. Pair it with `Field`'s `error`. */
  invalid?: boolean;
  /** Class for the positioning wrapper (only rendered when a slot is used). */
  wrapperClassName?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(function Input(
  { leadingIcon: Icon, trailingSlot, invalid, className, wrapperClassName, ...rest },
  ref,
) {
  const isNumber = rest.type === 'number';
  const field = (
    <input
      ref={ref}
      inputMode={isNumber ? numberInputMode(rest.min, rest.step) : undefined}
      enterKeyHint={isNumber ? 'done' : undefined}
      aria-invalid={invalid || undefined}
      className={cn(
        INPUT,
        invalid && INPUT_INVALID,
        Icon && 'pl-9',
        trailingSlot && 'pr-11',
        className,
      )}
      {...rest}
    />
  );

  if (!Icon && !trailingSlot) return field;

  return (
    <div className={cn('relative w-full', wrapperClassName)}>
      {Icon && (
        <Icon
          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
          aria-hidden="true"
        />
      )}
      {field}
      {trailingSlot && (
        <div className="absolute right-1 top-1/2 -translate-y-1/2 flex items-center">
          {trailingSlot}
        </div>
      )}
    </div>
  );
});

export default Input;
