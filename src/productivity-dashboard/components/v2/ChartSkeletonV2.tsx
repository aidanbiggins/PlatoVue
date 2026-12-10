import React from 'react';

/**
 * Loading skeleton for a chart panel body.
 *
 * A chart whose data has not landed yet must not render an empty state:
 * "No offers in range" is a claim about the data, and while a calculation is
 * still in flight it is a claim we cannot make. Peer surfaces render this
 * `animate-pulse` block instead, shaped like the chart it replaces.
 */
export function ChartSkeletonV2({ height = 240, bars = 5 }: { height?: number; bars?: number }) {
  const rows = Array.from({ length: bars }, (_, i) => i);
  return (
    <div
      className="animate-pulse space-y-3"
      style={{ minHeight: height }}
      role="status"
      aria-live="polite"
      aria-label="Loading chart"
    >
      {rows.map((i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="h-3 w-24 shrink-0 rounded bg-muted" />
          <div className="h-4 rounded bg-muted" style={{ width: `${90 - i * 13}%` }} />
        </div>
      ))}
    </div>
  );
}

/** Loading skeleton for a table body, shaped like `rows` table rows. */
export function TableSkeletonV2({ rows = 6 }: { rows?: number }) {
  return (
    <div
      className="animate-pulse space-y-2 p-4"
      role="status"
      aria-live="polite"
      aria-label="Loading table"
    >
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="h-8 rounded bg-muted" />
      ))}
    </div>
  );
}

export default ChartSkeletonV2;
