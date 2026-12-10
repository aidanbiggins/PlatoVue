/**
 * BusyBar — a 2px indeterminate bar across the top of the main content, over
 * it rather than in its flow, so it never moves the page.
 *
 * The only app-wide answer to "is it doing something, or is it stuck?". It is
 * deliberately the smallest mark that can carry that meaning: no percentage
 * (the durations are not predictable), no toast, no overlay. When nothing is
 * registered in hooks/useBusy it renders nothing at all.
 *
 * It waits a beat before it appears: work that finishes inside
 * BUSY_BAR_SHOW_DELAY_MS never flashes a sweep across the screen. It hides the
 * moment the last task ends.
 */

import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { getBusySnapshot, subscribeBusy } from '../../hooks/useBusy';

export const BUSY_BAR_SHOW_DELAY_MS = 400;

export function BusyBar() {
  const tasks = useSyncExternalStore(subscribeBusy, getBusySnapshot, getBusySnapshot);
  const busy = tasks.length > 0;
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!busy) {
      setShown(false);
      return;
    }
    const timer = setTimeout(() => setShown(true), BUSY_BAR_SHOW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [busy]);

  if (!busy || !shown) return null;

  // One label is a fact; several at once is just "working".
  const label = tasks.length === 1 ? tasks[0].label : 'Working';

  // It lies over the top of the page rather than in its flow: a bar that took
  // its 2px would push every page down when work starts and pull it back up
  // when the work ends, under the pointer.
  return (
    <div className="relative h-0">
      <div
        className="busy-bar-track absolute inset-x-0 top-0 z-10 h-0.5 overflow-hidden bg-muted"
        role="progressbar"
        aria-label={label}
        aria-busy="true"
        data-testid="busy-bar"
      >
        <div className="busy-bar-fill h-full w-1/3 bg-primary" />
      </div>
    </div>
  );
}

export default BusyBar;
