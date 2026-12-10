/**
 * Motion for the Hiring Blueprint: numbers that count to their value (from
 * the last value they showed, so a change reads as a change), and a flag for
 * "just mounted" so widths can grow from zero. Under reduced motion, or
 * where the browser cannot say (tests), values show at once.
 */

import React, { useEffect, useRef, useState } from 'react';

function prefersMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/** The value to draw this frame, easing from the last value shown to `target`. */
export function useCountUp(target: number, duration = 700): number {
  const [shown, setShown] = useState(() => (prefersMotion() ? 0 : target));
  const from = useRef(shown);
  useEffect(() => {
    if (!prefersMotion()) { setShown(target); from.current = target; return; }
    const start = performance.now();
    const origin = from.current;
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const value = origin + (target - origin) * easeOut(t);
      setShown(value);
      from.current = value;
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, duration]);
  return shown;
}

/** A whole number (or one decimal under 10 when `decimals`) that counts to its value. */
export function CountUp({ value, decimals = false, suffix = '' }: { value: number; decimals?: boolean; suffix?: string }) {
  const shown = useCountUp(value);
  const text = decimals && Math.abs(value) < 10 ? (Math.round(shown * 10) / 10).toLocaleString() : Math.round(shown).toLocaleString();
  return <>{text}{suffix}</>;
}

/** False on the first frame, true after: lets a width transition grow from zero. */
export function useMounted(): boolean {
  const [mounted, setMounted] = useState(() => !prefersMotion());
  useEffect(() => {
    if (mounted) return;
    const frame = requestAnimationFrame(() => requestAnimationFrame(() => setMounted(true)));
    return () => cancelAnimationFrame(frame);
  }, [mounted]);
  return mounted;
}
