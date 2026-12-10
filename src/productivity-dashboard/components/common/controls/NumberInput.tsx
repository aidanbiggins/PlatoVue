/**
 * NumberInput — a number field that always holds a number.
 *
 * The pattern it replaces, `onChange={e => set(parseInt(e.target.value) || 0)}`,
 * put a 0 back the moment the user cleared the field, so typing 36 gave "036"
 * (and on a phone, where select-all is awkward, the user fought the zero).
 * Here the field keeps the user's own text while they type:
 *
 * - each keystroke that reads as a number inside `min`..`max` is passed on at
 *   once, so a live preview still follows the typing;
 * - an empty or out-of-range entry is left alone until the field loses focus;
 * - on blur an empty or unreadable entry goes back to the last value, and an
 *   out-of-range one is pulled to the nearest limit.
 *
 * A form that explains its own limits (an inline error, a save-time check)
 * passes `clamp={false}`: every number typed is passed on, in range or not,
 * and only an empty entry goes back on blur.
 *
 *   <NumberInput id="sla" min={1} max={720} value={hours} onValueChange={setHours} />
 *
 * Whole numbers unless `step` is fractional (or "any"). The keypad and the
 * "Done" key come from `Input`.
 */

import React, { useEffect, useState } from 'react';
import { Input, type InputProps } from './Input';

export interface NumberInputProps
  extends Omit<InputProps, 'type' | 'value' | 'defaultValue' | 'onChange' | 'min' | 'max' | 'step'> {
  value: number;
  onValueChange: (next: number) => void;
  min?: number;
  max?: number;
  step?: number | 'any';
  /** Pull an out-of-range entry to the nearest limit on blur. Default true. */
  clamp?: boolean;
}

function clamp(value: number, min?: number, max?: number) {
  let next = value;
  if (min !== undefined) next = Math.max(min, next);
  if (max !== undefined) next = Math.min(max, next);
  return next;
}

export const NumberInput = React.forwardRef<HTMLInputElement, NumberInputProps>(function NumberInput(
  { value, onValueChange, min, max, step, clamp: clampOnBlur = true, onBlur, ...rest },
  ref,
) {
  const [draft, setDraft] = useState(() => String(value));
  const wholeNumbers = step === undefined || (step !== 'any' && Number.isInteger(step));

  // A new value from outside (a reset, a loaded default) replaces the draft;
  // the echo of the user's own keystroke does not, so "1.50" stays "1.50".
  useEffect(() => {
    setDraft(current => (current.trim() !== '' && Number(current) === value ? current : String(value)));
  }, [value]);

  const read = (text: string): number | null => {
    if (text.trim() === '') return null;
    const parsed = Number(text);
    if (!Number.isFinite(parsed)) return null;
    return wholeNumbers ? Math.round(parsed) : parsed;
  };

  return (
    <Input
      ref={ref}
      type="number"
      min={min}
      max={max}
      step={step}
      value={draft}
      onChange={event => {
        const text = event.target.value;
        setDraft(text);
        const parsed = read(text);
        const passOn = parsed !== null && (!clampOnBlur || parsed === clamp(parsed, min, max));
        if (passOn && parsed !== value) onValueChange(parsed);
      }}
      onBlur={event => {
        const parsed = read(draft);
        const settled = parsed === null ? value : clampOnBlur ? clamp(parsed, min, max) : parsed;
        if (settled !== value) onValueChange(settled);
        setDraft(String(settled));
        onBlur?.(event);
      }}
      {...rest}
    />
  );
});

export default NumberInput;
