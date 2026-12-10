/**
 * MobileKpiGrid — the one KPI tile grid.
 *
 * Seven tiles in a row is a laptop layout. On a 390px phone the same seven
 * either shrink to unreadable or stack into seven screens of scrolling before
 * the reader reaches the panel that matters. This lays them out two-up on a
 * phone, shows only the first `mobileVisible` (the ones the screen leads
 * with), and puts the rest behind one 44px toggle. From `md` up it is the
 * caller's own grid — pass the same column classes the screen used before.
 *
 *   <MobileKpiGrid desktopCols="md:grid-cols-4 xl:grid-cols-7">
 *     <KPICardV2 … />   // tiles in priority order
 *     …
 *   </MobileKpiGrid>
 *
 * Tiles are rendered in the order given, so the order IS the priority.
 */

import React, { Children, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { useIsMobile } from '../../hooks/useIsMobile';

export interface MobileKpiGridProps {
  /** KPI tiles, most important first. */
  children: React.ReactNode;
  /** How many tiles stay visible below `md`. Default 4. */
  mobileVisible?: number;
  /**
   * Grid template from `md` up, e.g. "md:grid-cols-4 xl:grid-cols-7".
   * Below `md` the grid is always 2 columns.
   */
  desktopCols?: string;
  /** Extra classes on the grid element. */
  className?: string;
}

export function MobileKpiGrid({
  children,
  mobileVisible = 4,
  desktopCols = 'md:grid-cols-4',
  className,
}: MobileKpiGridProps) {
  const isMobile = useIsMobile();
  const [showAll, setShowAll] = useState(false);

  const tiles = Children.toArray(children).filter(Boolean);
  const hidden = isMobile && !showAll ? Math.max(0, tiles.length - mobileVisible) : 0;
  const shown = hidden > 0 ? tiles.slice(0, mobileVisible) : tiles;

  return (
    <div className={cn('space-y-2', className)}>
      <div className={cn('kpi-grid grid grid-cols-2 gap-2 md:gap-3', desktopCols)}>
        {shown.map((tile, i) => (
          <div
            key={i}
            // An odd tile count leaves a hole in a 2-column grid; the last one
            // takes the full width instead. Only below md — the desktop
            // template decides everything from there up.
            className={cn(
              'kpi-cell',
              isMobile && shown.length % 2 === 1 && i === shown.length - 1 && 'col-span-2 md:col-span-1',
            )}
          >
            {tile}
          </div>
        ))}
      </div>

      {isMobile && tiles.length > mobileVisible && (
        <button
          type="button"
          onClick={() => setShowAll((prev) => !prev)}
          aria-expanded={showAll}
          className="flex min-h-[44px] w-full items-center justify-center gap-1 rounded-lg border border-border/50 bg-muted/30 text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {showAll ? 'Show fewer metrics' : `Show all ${tiles.length} metrics`}
          <ChevronDown
            aria-hidden="true"
            className={cn(
              'h-3.5 w-3.5 transition-transform motion-reduce:transition-none',
              showAll && 'rotate-180'
            )}
          />
        </button>
      )}
    </div>
  );
}

export default MobileKpiGrid;
