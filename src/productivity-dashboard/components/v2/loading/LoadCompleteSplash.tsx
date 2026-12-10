/**
 * The landing moment after a first load: a burst, the real total and the time
 * it took, then the splash clears onto the Command Center. Shown once per page
 * load, only after the loading stage was actually on screen. A click skips it.
 *
 * It mounts opaque, so it covers the heavy first render behind it. The burst
 * starts only once frames are painting again (two animation frames after
 * mount), then it holds, then it fades: a busy main thread delays the show
 * instead of eating it.
 */
import React, { useEffect, useState } from 'react';
import { prefersReducedMotion } from './DataLoadingScreen';
import './loading.css';

export const SPLASH_HOLD_MS = 1500;
export const SPLASH_REDUCED_HOLD_MS = 700;
export const SPLASH_EXIT_MS = 700;

function duration(seconds: number): string {
  if (seconds < 10) return `${seconds.toFixed(1)} seconds`;
  if (seconds < 90) return `${Math.round(seconds)} seconds`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return s ? `${m} min ${s} s` : `${m} min`;
}

export function LoadCompleteSplash({ rows, seconds, onDone }: { rows: number; seconds: number; onDone: () => void }) {
  const [phase, setPhase] = useState<'mount' | 'play' | 'exit'>('mount');

  useEffect(() => {
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const hold = prefersReducedMotion() ? SPLASH_REDUCED_HOLD_MS : SPLASH_HOLD_MS;
    const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (cb: FrameRequestCallback) => setTimeout(() => cb(0), 16) as unknown as number;
    raf(() => raf(() => {
      if (cancelled) return;
      setPhase('play');
      timers.push(setTimeout(() => {
        if (cancelled) return;
        setPhase('exit');
        timers.push(setTimeout(() => { if (!cancelled) onDone(); }, SPLASH_EXIT_MS));
      }, hold));
    }));
    return () => { cancelled = true; timers.forEach(clearTimeout); };
  }, [onDone]);

  const skip = () => {
    if (phase === 'exit') return;
    setPhase('exit');
    setTimeout(onDone, SPLASH_EXIT_MS);
  };

  return (
    <div
      className={`pv-splash pv-stage ${phase === 'play' ? 'pv-splash--play' : ''} ${phase === 'exit' ? 'pv-splash--play pv-splash--exit' : ''}`}
      role="status"
      aria-live="polite"
      onClick={skip}
      data-testid="load-splash"
      data-phase={phase}
    >
      <div className="pv-flash" aria-hidden="true" />
      <div className="pv-burst" aria-hidden="true" />
      <div className="pv-burst pv-burst--late" aria-hidden="true" />
      <div className="pv-halo" aria-hidden="true" />
      <div className="pv-splash-text px-4">
        <p className="text-micro font-semibold uppercase tracking-[0.3em] text-muted-foreground mb-3">Loaded</p>
        <p className="pv-counter font-bold text-5xl sm:text-7xl tabular-nums">{rows.toLocaleString('en-US')}</p>
        <p className="mt-3 text-sm text-muted-foreground">rows in {duration(seconds)}</p>
      </div>
    </div>
  );
}

export default LoadCompleteSplash;
