/**
 * Field — the label / hint / error shell that ~49 inputs re-implement by hand.
 *
 *   <Field label="Target start date" htmlFor="tsd" hint="UTC" error={err}>
 *     <Input id="tsd" type="date" … />
 *   </Field>
 *
 * The hint and error carry ids derived from `htmlFor`, so the caller can point
 * the control's `aria-describedby` at them.
 */

import React from 'react';
import { cn } from '../../../../lib/utils';
import { FIELD_LABEL } from './controlStyles';

export interface FieldProps {
  /** Visible label text. */
  label: React.ReactNode;
  /** id of the control this labels. */
  htmlFor?: string;
  /** One line of guidance under the control. */
  hint?: React.ReactNode;
  /** Validation message. Replaces the hint and is announced. */
  error?: React.ReactNode;
  /** Marks the label with the required asterisk. */
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}

export const Field = React.forwardRef<HTMLDivElement, FieldProps>(function Field(
  { label, htmlFor, hint, error, required = false, className, children },
  ref,
) {
  const hintId = htmlFor && hint && !error ? `${htmlFor}-hint` : undefined;
  const errorId = htmlFor && error ? `${htmlFor}-error` : undefined;
  const linkedChildren = React.Children.map(children, child => {
    if (!React.isValidElement(child) || !htmlFor || child.props.id !== htmlFor) return child;
    const description = [child.props['aria-describedby'], errorId || hintId].filter(Boolean).join(' ');
    return React.cloneElement(child, {
      'aria-describedby': description || undefined,
      'aria-invalid': error ? true : child.props['aria-invalid'],
      'aria-required': required || child.props['aria-required'],
    });
  });

  return (
    <div ref={ref} className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={htmlFor} className={FIELD_LABEL}>
        {label}
        {required && (
          <span className="ml-1 text-destructive" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {linkedChildren}
      {error ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : (
        hint && (
          <p id={hintId} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )
      )}
    </div>
  );
});

export default Field;
