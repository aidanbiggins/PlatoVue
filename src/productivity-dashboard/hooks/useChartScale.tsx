import React, { useState } from 'react';
import { SEGMENTED_OPTION_SELECTED, SEGMENTED_TRACK } from '../components/common/controls/controlStyles';

export type ChartScale = 'log' | 'linear';

/**
 * Log / linear preference for a chart, remembered per browser under `key`.
 * A per-viewer convenience only: reads and writes are best-effort.
 */
export function useChartScale(key: string, fallback: ChartScale = 'log'): [ChartScale, (next: ChartScale) => void] {
  const [scale, setScaleState] = useState<ChartScale>(() => {
    try {
      const v = window.localStorage.getItem(key);
      return v === 'linear' || v === 'log' ? v : fallback;
    } catch {
      return fallback;
    }
  });
  const setScale = (next: ChartScale) => {
    setScaleState(next);
    try { window.localStorage.setItem(key, next); } catch { /* ignore */ }
  };
  return [scale, setScale];
}

interface ScaleToggleProps {
  scale: ChartScale;
  onChange: (next: ChartScale) => void;
  /** Tooltip for the log option; describes what log does for this chart. */
  logHint?: string;
}

/**
 * Compact Log / Linear segmented control shared by charts. Caption-sized on
 * desktop; the hit area grows to 44px on touch screens.
 */
export function ScaleToggle({ scale, onChange, logHint }: ScaleToggleProps) {
  return (
    <div className={SEGMENTED_TRACK} role="group" aria-label="Axis scale">
      {(['log', 'linear'] as ChartScale[]).map((opt) => (
        <button
          key={opt}
          type="button"
          onClick={() => onChange(opt)}
          aria-pressed={scale === opt}
          title={opt === 'log' ? (logHint ?? 'Log scale') : 'Linear scale'}
          // 44px in BOTH axes on touch: a short label in px-2 is under 44px
          // wide however tall the button is. Sentence case, as every control.
          className={`min-h-[44px] min-w-[44px] md:min-h-0 md:min-w-0 md:h-6 px-2.5 rounded-full text-xs font-medium leading-none transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
            scale === opt ? SEGMENTED_OPTION_SELECTED : 'text-muted-foreground hover:text-foreground'
          }`}
        >
          {opt === 'log' ? 'Log' : 'Linear'}
        </button>
      ))}
    </div>
  );
}
