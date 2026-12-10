// Shared Toggle Components
// Consistent, visible toggle controls used across the app

import React from 'react';
import { Check } from 'lucide-react';

// Toggle Switch - For on/off binary choices
export function ToggleSwitch({
  checked,
  onChange,
  size = 'md',
  disabled = false,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  size?: 'sm' | 'md' | 'lg';
  disabled?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}) {
  const sizes = {
    sm: { track: 'w-10 h-5', thumb: 'w-4 h-4', translate: 'translate-x-5' },
    md: { track: 'w-14 h-7', thumb: 'w-6 h-6', translate: 'translate-x-7' },
    lg: { track: 'w-16 h-8', thumb: 'w-7 h-7', translate: 'translate-x-8' },
  };
  const s = sizes[size];

  // The track is 28px tall — below the 44px a thumb needs on a phone. The
  // button carries the touch target and the inner span carries the track, so
  // the switch looks the same and the finger gets the room. From `md` up the
  // button shrinks back onto the track: the desktop layout is unchanged.
  //
  // Grey track off, brand track on (Untitled's switch). The bright amber
  // itself is too pale for a white thumb (1.7:1), so light mode takes the
  // deep amber of --brand-text under a white thumb, and dark mode keeps the
  // bright amber under an ink thumb: thumb against track, and track against
  // the card, both clear 3:1.
  return (
    <button
      type="button"
      role="switch"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`
        group inline-flex shrink-0 items-center justify-center
        min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 outline-none
        ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}
      `}
    >
      <span
        className={`
          ${s.track} relative inline-flex items-center rounded-full
          transition-colors duration-200 ease-in-out
          group-focus-visible:ring-2 group-focus-visible:ring-ring/50 group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background
          ${checked ? 'bg-[hsl(var(--brand-text))] dark:bg-brand' : 'bg-muted-foreground/30'}
          ${disabled ? 'opacity-50' : ''}
        `}
      >
        <span
          className={`
            ${s.thumb} inline-block rounded-full shadow-sm transform transition-transform duration-200 ease-in-out
            ${checked ? 'bg-white dark:bg-brand-foreground' : 'bg-white'}
            ${checked ? s.translate : 'translate-x-0.5'}
          `}
        />
      </span>
    </button>
  );
}

// Checkbox - For multi-select or boolean options
export function Checkbox({
  checked,
  onChange,
  id,
  disabled = false,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  id?: string;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}) {
  // Same split as ToggleSwitch: a 20px box is a fine mark and a poor target,
  // so below `md` the button is 44x44 around it and the box is a child.
  return (
    <button
      type="button"
      id={id}
      role="checkbox"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => !disabled && onChange(!checked)}
      className={`
        group inline-flex shrink-0 items-center justify-center outline-none
        w-11 h-11 md:w-5 md:h-5
        ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}
      `}
    >
      <span
        className={`
          w-5 h-5 rounded flex items-center justify-center transition-colors duration-150
          group-focus-visible:ring-2 group-focus-visible:ring-ring/50 group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background
          ${checked
            ? 'bg-primary border-primary'
            : 'bg-muted border-2 border-border group-hover:border-muted-foreground/50'}
          ${disabled ? 'opacity-50' : ''}
        `}
      >
        {checked && <Check className="w-3.5 h-3.5 text-primary-foreground stroke-[3]" />}
      </span>
    </button>
  );
}

// Radio - For single-select from multiple options
export function Radio({
  checked,
  onChange,
  name,
  id,
  disabled = false,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
}: {
  checked: boolean;
  onChange: () => void;
  name: string;
  id?: string;
  disabled?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
}) {
  return (
    <button
      type="button"
      id={id}
      role="radio"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => !disabled && onChange()}
      className={`
        group inline-flex shrink-0 items-center justify-center outline-none
        w-11 h-11 md:w-5 md:h-5
        ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}
      `}
    >
      <span
        className={`
          w-5 h-5 rounded-full flex items-center justify-center transition-colors duration-150
          group-focus-visible:ring-2 group-focus-visible:ring-ring/50 group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-background
          ${checked
            ? 'bg-primary border-primary'
            : 'bg-muted border-2 border-border group-hover:border-muted-foreground/50'}
          ${disabled ? 'opacity-50' : ''}
        `}
      >
        {checked && <div className="w-2 h-2 rounded-full bg-primary-foreground" />}
      </span>
    </button>
  );
}
