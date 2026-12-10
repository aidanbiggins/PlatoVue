/**
 * Raw or Weighted on the Productivity page, remembered per browser.
 *
 * A display switch only: the report carries both numbers for every cell, so
 * switching counts nothing. It is deliberately not the master
 * `filters.useWeighted`, which would re-run the whole metrics pipeline for a
 * change of display. Storage is best-effort: a private window or blocked site
 * data falls back to Raw.
 */

import { useCallback, useState } from 'react';
import type { ProductivityMode } from '../../../types/recruiterProductivityTypes';

export const WEIGHTED_PREFERENCE_KEY = 'platovue.productivity.weighted';

function read(): ProductivityMode {
  try {
    return window.localStorage.getItem(WEIGHTED_PREFERENCE_KEY) === '1' ? 'weighted' : 'raw';
  } catch {
    return 'raw';
  }
}

export function useWeightedPreference(): [ProductivityMode, (mode: ProductivityMode) => void] {
  const [mode, setModeState] = useState<ProductivityMode>(read);
  const setMode = useCallback((next: ProductivityMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem(WEIGHTED_PREFERENCE_KEY, next === 'weighted' ? '1' : '0');
    } catch {
      /* best-effort */
    }
  }, []);
  return [mode, setMode];
}
