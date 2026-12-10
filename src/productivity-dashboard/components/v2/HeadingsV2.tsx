/**
 * V2 Heading Components
 *
 * Standardized heading components for the V2 design system.
 * These wrap raw h1/h2/h3 tags with consistent Tailwind styling.
 *
 * ── The type ladder ──────────────────────────────────────────────────────
 * Five steps, one step per level, each one size smaller than the level above
 * it. Never override the size on a heading component: if the size is wrong,
 * the level is wrong.
 *
 *   Level    Component       Size                     Element  Used for
 *   ───────  ──────────────  ───────────────────────  ───────  ────────────────
 *   Page     PageTitle       text-xl md:text-2xl      h1       one per screen
 *   Section  SectionTitle    text-lg                  h2       major page sections
 *   Panel    PanelTitle      text-base                h3       panel / card / overlay titles
 *   Label    LabelTitle      text-sm                  h3       section headers inside a panel
 *   Tiny     TinyLabel       text-xs medium muted     h3       stat labels, sentence case
 *
 * `PanelTitle` sits one step above `LabelTitle` on purpose: an overlay's title
 * (`GlassModal` / `GlassDrawer` header) has to read above the `LabelTitle`
 * section headers in its own body.
 *
 * Section-header convention inside a panel or overlay:
 *   <LabelTitle className="mb-3 pb-2 border-b border-border/50">…</LabelTitle>
 *
 * Off-ladder state headings (not part of the hierarchy — they title a whole
 * empty region, so they are sized for the void they fill, not for their depth):
 *   EmptyStateTitle  text-lg  h3   "nothing here yet" inside a panel or table
 *   NoDataTitle      text-xl  h2   whole screen has no data at all
 *
 * Do not rebuild the empty-state block around `EmptyStateTitle` by hand:
 * `EmptyStateV2` (./EmptyStateV2) owns the icon roundel, the sentence and the
 * actions. Reach for `EmptyStateTitle` directly only inside `EmptyStateV2`.
 *
 * Usage:
 *   <PageTitle>Command Center</PageTitle>
 *   <SectionTitle>Health metrics</SectionTitle>
 *   <PanelTitle>Pipeline funnel</PanelTitle>
 */

import React from 'react';
import { cn } from '../../../lib/utils';

type HeadingProps = React.HTMLAttributes<HTMLHeadingElement> & {
  children: React.ReactNode;
};

/**
 * Page-level title (h1) — ladder step 1.
 * Used for main page headers, typically at the top of a tab/view.
 */
export function PageTitle({ children, className, ...rest }: HeadingProps) {
  return (
    <h1
      className={cn(
        'text-xl md:text-2xl font-semibold text-foreground tracking-tight',
        className
      )}
      {...rest}
    >
      {children}
    </h1>
  );
}

/**
 * Section-level title (h2) — ladder step 2.
 * Used for major sections within a page.
 */
export function SectionTitle({ children, className, ...rest }: HeadingProps) {
  return (
    <h2
      className={cn(
        'text-lg font-semibold text-foreground tracking-tight',
        className
      )}
      {...rest}
    >
      {children}
    </h2>
  );
}

/**
 * Panel/card/overlay title (h3) — ladder step 3.
 * Used for panel headers, card titles, and the title of a modal or drawer.
 */
export function PanelTitle({ children, className, ...rest }: HeadingProps) {
  return (
    <h3
      className={cn(
        'text-base font-semibold text-foreground tracking-tight',
        className
      )}
      {...rest}
    >
      {children}
    </h3>
  );
}

/**
 * Section header inside a panel or overlay (h3) — ladder step 4.
 * Pair with `mb-3 pb-2 border-b border-border/50` for the divider convention.
 */
export function LabelTitle({ children, className, ...rest }: HeadingProps) {
  return (
    <h3
      className={cn(
        'text-sm font-semibold text-foreground tracking-wide',
        className
      )}
      {...rest}
    >
      {children}
    </h3>
  );
}

/**
 * Tiny label (h3) — ladder step 5. Sentence case in muted ink, as Untitled UI
 * labels a stat: never forced capitals or letter-spacing.
 * Used for KPI labels, stat categories, overlay eyebrows.
 */
export function TinyLabel({ children, className, ...rest }: HeadingProps) {
  return (
    <h3
      className={cn(
        'text-xs font-medium text-muted-foreground',
        className
      )}
      {...rest}
    >
      {children}
    </h3>
  );
}

/**
 * Empty state heading (h3) — off-ladder.
 * Used in empty/loading states inside a panel, table or region.
 */
export function EmptyStateTitle({ children, className, ...rest }: HeadingProps) {
  return (
    <h3
      className={cn(
        'text-lg font-semibold text-foreground mb-2',
        className
      )}
      {...rest}
    >
      {children}
    </h3>
  );
}

/**
 * NoData state heading (h2) — off-ladder.
 * Used when a whole screen has no data available.
 */
export function NoDataTitle({ children, className, ...rest }: HeadingProps) {
  return (
    <h2
      className={cn(
        'text-xl font-semibold text-foreground mb-2',
        className
      )}
      {...rest}
    >
      {children}
    </h2>
  );
}
