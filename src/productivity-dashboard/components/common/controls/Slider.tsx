/**
 * Slider — the one range slider.
 *
 * A native `<input type="range">`, so arrow keys, Home / End, Page Up / Down
 * and screen readers (role slider, value, `aria-valuetext`) come for free. The
 * `range-input` rules in `index.css` give it a 44px hit area under a finger
 * (24px under a mouse), a 6px track filled up to the value, and a 20px thumb
 * (28px on a touch screen): the old 2px hairline thumb on a 6px strip read as
 * a divider, and a tap had to land on the strip itself.
 *
 *   <Slider aria-label="Temperature" min={0} max={1} step={0.1}
 *           value={t} onChange={e => setT(Number(e.target.value))} />
 *
 * `origin` fills from a resting point instead of the left end, for a lever
 * that adjusts up or down from zero.
 */

import React from 'react';
import { cn } from '../../../../lib/utils';

export interface SliderProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'min' | 'max'> {
  value: number;
  min: number;
  max: number;
  /** Where the fill starts. Defaults to `min`; pass 0 for a lever centred on zero. */
  origin?: number;
}

const pct = (value: number, min: number, max: number) =>
  max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0;

export const Slider = React.forwardRef<HTMLInputElement, SliderProps>(function Slider(
  { value, min, max, origin, className, style, ...rest },
  ref,
) {
  const at = pct(value, min, max);
  const from = pct(origin ?? min, min, max);
  return (
    <input
      ref={ref}
      type="range"
      min={min}
      max={max}
      value={value}
      className={cn('range-input', className)}
      style={{
        ...style,
        ['--range-from' as string]: `${Math.min(at, from)}%`,
        ['--range-to' as string]: `${Math.max(at, from)}%`,
      }}
      {...rest}
    />
  );
});

export default Slider;
