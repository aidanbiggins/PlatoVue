/**
 * Textarea — the multi-line input. Same surface as `Input`, 88px minimum, no
 * resize grabber (the layout sets the height, not the user's drag).
 */

import React from 'react';
import { cn } from '../../../../lib/utils';
import { TEXTAREA, INPUT_INVALID } from './controlStyles';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  invalid?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(function Textarea(
  { invalid, className, rows = 3, ...rest },
  ref,
) {
  return (
    <textarea
      ref={ref}
      rows={rows}
      aria-invalid={invalid || undefined}
      className={cn(TEXTAREA, invalid && INPUT_INVALID, className)}
      {...rest}
    />
  );
});

export default Textarea;
