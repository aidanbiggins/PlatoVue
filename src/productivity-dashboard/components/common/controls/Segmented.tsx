/**
 * Segmented — the one segmented control (a small set of mutually exclusive
 * values, 2–4 options, shown side by side inside a pill).
 *
 * The look is the chart `ScaleToggle` (`hooks/useChartScale.tsx`) generalised:
 * a `bg-muted/50` track, the active option lifted onto `bg-background`. Used
 * for the exec brief's report/format pickers and the So What panel's mode tabs.
 *
 *   <Segmented
 *     ariaLabel="Format"
 *     value={format}
 *     onChange={setFormat}
 *     options={[{ value: 'markdown', label: 'Markdown' }, …]}
 *   />
 *
 * Use it for a value the user switches between, and for the sub-tab pills that
 * pick a view inside a screen — `MobileNavV2`, `ForecastingTabV2` and
 * `DataHealthTabV2` all do that, and it is the standard. Top-level navigation
 * between screens belongs to `AppSidebar` / `MobileNavV2`'s tab bar, not here.
 *
 * Size: `sm` for a control sitting in a chart panel's header (it shares that
 * row with a title and must not out-weigh it); the default `md` everywhere
 * else, where the 44px target is the only correct one. *
 * It never wraps. Two rows broke the sliding pill into a tall oval over the
 * options, so the track stays one row at any width a caller gives it: when the
 * options are wider than the room, the track scrolls sideways, fades the edge
 * that has more options behind it (`scroll-fade-x`), and keeps the selected
 * option in view. A caller's `flex-wrap` is overridden.
 */

import React, { useLayoutEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '../../../../lib/utils';
import {
  SEGMENTED_TRACK,
  SEGMENTED_OPTION,
  SEGMENTED_OPTION_IDLE,
  SEGMENTED_OPTION_SELECTED,
  SEGMENTED_PILL,
} from './controlStyles';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  /** Lucide icon before the label, rendered at 16px. */
  icon?: LucideIcon;
  disabled?: boolean;
  /** Native tooltip for the option. */
  title?: string;
}

export interface SegmentedProps<T extends string> {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  /** Accessible name for the group. */
  ariaLabel: string;
  /** Stretch the options to fill the track (tab-style). */
  fill?: boolean;
  /** `md` (default) or `sm`, the denser chart-header height. */
  size?: 'md' | 'sm';
  className?: string;
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  fill = false,
  size = 'md',
  className,
}: SegmentedProps<T>) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);

  // The highlight is one pill that slides to the active option, measured from
  // the option's box so it follows any label width. Re-measured when the
  // value or the option set changes, and when the track resizes (fill mode,
  // font load, breakpoint).
  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const measure = () => {
      const active = track.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
      if (!active) { setPill(null); return; }
      const next = { left: active.offsetLeft, width: active.offsetWidth };
      setPill(prev => (prev && prev.left === next.left && prev.width === next.width ? prev : next));
      // Bring the selected option into view when the track scrolls, with a
      // little of its neighbour showing so the edge still reads as more.
      if (track.scrollWidth > track.clientWidth) {
        const peek = 24;
        if (next.left < track.scrollLeft) track.scrollLeft = Math.max(0, next.left - peek);
        else if (next.left + next.width > track.scrollLeft + track.clientWidth) {
          track.scrollLeft = next.left + next.width - track.clientWidth + peek;
        }
      }
    };
    measure();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    ro?.observe(track);
    return () => ro?.disconnect();
  }, [value, options, fill, size]);

  return (
    <div
      ref={trackRef}
      role="group"
      aria-label={ariaLabel}
      className={cn(
        SEGMENTED_TRACK,
        'relative max-w-full overflow-x-auto overscroll-x-contain scroll-fade-x',
        '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        fill && 'flex w-full',
        className,
        'flex-nowrap',
      )}
    >
      {pill && (
        <span
          aria-hidden="true"
          className={cn('pointer-events-none absolute top-0.5 bottom-0.5 left-0 rounded-full transition-[transform,width] duration-200 ease-out motion-reduce:transition-none', SEGMENTED_PILL)}
          style={{ width: pill.width, transform: `translateX(${pill.left}px)` }}
        />
      )}
      {options.map((opt) => {
        const active = opt.value === value;
        const Icon = opt.icon;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            aria-pressed={active}
            disabled={opt.disabled}
            title={opt.title}
            className={cn(
              SEGMENTED_OPTION,
              'relative z-10',
              size === 'sm' && 'md:h-6 px-2 text-caption',
              // An option never shrinks below its label (a crowded track
              // scrolls instead), and on a phone it is at least 44px wide, so
              // "4" and "8" are a thumb's width rather than 32px. The 44px is a
              // flex basis, not a min-width: a min-width would replace the
              // label's own minimum and let a filled track squeeze the text.
              // A filled track below 360px (iPhone SE) gives its options a
              // little less side padding, so three labels fit inside the pill.
              fill ? 'flex-1 max-[359px]:px-2.5' : 'shrink-0 basis-11 md:basis-auto',
              // The sliding pill carries the background; a selected option
              // that has not been measured yet still paints its own.
              active ? (pill ? 'text-foreground' : SEGMENTED_OPTION_SELECTED) : SEGMENTED_OPTION_IDLE,
            )}
          >
            {Icon && <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export default Segmented;
