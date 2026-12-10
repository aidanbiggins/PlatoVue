/**
 * PhoneStatStrip — a page's headline numbers on a phone, in one panel: a
 * number over its label, in rows of two or three, each a button that opens
 * what it counted (the tile's chevron, small). A number that is the list's
 * switch shows pressed, with an X to turn it off. What a tile's line said
 * goes in the button's name, and one fixed note under the strip carries the
 * fact that changes how the numbers read (the page draws it).
 *
 * Open req status (three totals), the role page (two) and Leader View (seven,
 * three across) use it below 768; wider screens keep their KPI tiles. A short
 * last row shares the full width, so no cell sits beside an empty one.
 */
import React from 'react';
import { ChevronRight, X } from 'lucide-react';

export interface PhoneStat {
  label: string;
  value: string;
  /** The button's name: the number, what it leaves out, and what a tap does. */
  name: string;
  onClick: () => void;
  /** The number's colour (status only). Default text-foreground. */
  tone?: string;
  /** The list's switch: on, the cell looks pressed and its chevron is an X. */
  pressed?: boolean;
}

interface PhoneStatStripProps {
  stats: PhoneStat[];
  /** Cells per row. Default 3. */
  columns?: 2 | 3;
  /** `md` for six numbers three across, where a five-digit count must fit a third of a 360px screen. */
  valueSize?: 'lg' | 'md';
  className?: string;
}

const GRID = { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3' } as const;

export function PhoneStatStrip({ stats, columns = 3, valueSize = 'lg', className = '' }: PhoneStatStripProps) {
  const rows: PhoneStat[][] = [];
  for (let index = 0; index < stats.length; index += columns) rows.push(stats.slice(index, index + columns));
  return (
    <div className={`glass-panel divide-y divide-border overflow-hidden ${className}`}>
      {rows.map((row, rowIndex) => (
        <div key={rowIndex} className={`grid ${GRID[Math.min(columns, row.length) as 1 | 2 | 3]} divide-x divide-border`}>
          {row.map(stat => (
            <button key={stat.label} type="button" aria-label={stat.name} aria-pressed={stat.pressed} onClick={stat.onClick} className={`group flex min-h-[4.5rem] min-w-0 flex-col items-start justify-start px-3 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50 ${stat.pressed ? 'bg-warning/10 ring-1 ring-inset ring-warning/40' : 'hover:bg-muted/30'}`}>
              {/* A word ("Unknown") is not a count: it takes the label's weight, not the number's. */}
              <span className={/^[\d,]+d?$/.test(stat.value) ? `font-mono ${valueSize === 'md' ? 'text-xl' : 'text-2xl'} font-semibold tabular-nums ${stat.tone ?? 'text-foreground'}` : 'py-1 text-sm font-medium text-muted-foreground'}>{stat.value}</span>
              <span className="mt-0.5 inline-flex items-start gap-0.5 text-xs leading-tight text-muted-foreground">{stat.label}{stat.pressed ? <X className="mt-px h-3 w-3 shrink-0 text-foreground" aria-hidden="true" /> : <ChevronRight className="mt-px h-3 w-3 shrink-0 transition-colors group-hover:text-foreground" aria-hidden="true" />}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

export default PhoneStatStrip;
