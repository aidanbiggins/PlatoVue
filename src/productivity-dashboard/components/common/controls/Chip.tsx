/**
 * Chip — a pill the user put there.
 *
 * Two shapes, one component:
 *  - static (default): an applied filter. Tinted by `tone`, optionally
 *    removable via `onRemove`, which renders a real 44px `IconButton` pulled
 *    into the chip with negative margins.
 *  - interactive (`onClick`): a selectable pill, 44px tall, `aria-pressed`.
 */

import React from 'react';
import { X } from 'lucide-react';
import { cn } from '../../../../lib/utils';
import { IconButton } from '../overlay/IconButton';
import {
  CHIP,
  CHIP_IDLE,
  CHIP_INTERACTIVE,
  CHIP_SELECTED,
  CHIP_STATIC,
  TONE,
  type ControlTone,
} from './controlStyles';

export interface ChipProps {
  children: React.ReactNode;
  /** Tint for a static chip. Ignored when `onClick` is set. */
  tone?: ControlTone;
  /** Pressed state of an interactive chip. */
  selected?: boolean;
  /** Makes the chip a toggle button. */
  onClick?: () => void;
  /** Adds a remove button to a static chip. */
  onRemove?: () => void;
  /** Accessible name for the remove button. Required with `onRemove`. */
  removeLabel?: string;
  disabled?: boolean;
  className?: string;
  /** Hover text, e.g. why a chip is dimmed. */
  title?: string;
}

export const Chip = React.forwardRef<HTMLElement, ChipProps>(function Chip(
  {
    children,
    tone = 'accent',
    selected = false,
    onClick,
    onRemove,
    removeLabel,
    disabled,
    className,
    title,
  },
  ref,
) {
  if (onClick) {
    return (
      <button
        ref={ref as React.Ref<HTMLButtonElement>}
        type="button"
        aria-pressed={selected}
        disabled={disabled}
        title={title}
        onClick={onClick}
        className={cn(
          CHIP,
          CHIP_INTERACTIVE,
          selected ? CHIP_SELECTED : CHIP_IDLE,
          className,
        )}
      >
        {children}
      </button>
    );
  }

  return (
    <span
      ref={ref as React.Ref<HTMLSpanElement>}
      title={title}
      className={cn(CHIP, CHIP_STATIC, TONE[tone], !onRemove && 'pr-2.5', className)}
    >
      {children}
      {onRemove && (
        <IconButton
          aria-label={removeLabel ?? 'Remove'}
          onClick={onRemove}
          disabled={disabled}
          className="-my-2 -mr-1 rounded-full text-current hover:text-current hover:bg-muted/50"
        >
          <X className="w-3 h-3" />
        </IconButton>
      )}
    </span>
  );
});

export default Chip;
