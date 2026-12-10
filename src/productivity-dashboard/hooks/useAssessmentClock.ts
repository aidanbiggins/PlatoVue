import { useMemo } from 'react';

/**
 * The moment a page assesses its data at: when the page opens, and again
 * each time new data loads (`loadedAt` is the store's lastImportAt).
 *
 * Open Req Status and Leader View used to start a clock in state and reset
 * it from an effect keyed on the load stamp. The effect also ran on mount,
 * so every visit built the whole inventory once with the first clock and
 * again with the second. A clock derived from the load stamp is right on the
 * first render.
 */
export function useAssessmentClock(loadedAt: Date | null | undefined): Date {
  // The load stamp is the reason for a new clock, not an input to it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => new Date(), [loadedAt]);
}
