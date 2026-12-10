/**
 * useOverlayTransition
 *
 * The single enter/exit state machine behind every overlay shell.
 *
 *   const { mounted, visible } = useOverlayTransition(open);
 *   if (!mounted) return null;
 *   <div className={visible ? 'opacity-100' : 'opacity-0'} />
 *
 * - `mounted` turns true immediately when `open` becomes true and stays true
 *   for one exit duration after `open` turns false, so the exit animation has
 *   time to play before the node leaves the DOM.
 * - `visible` flips on the next animation frames after mount so the browser
 *   paints the "closed" state once and the enter transition actually runs.
 * - Under `prefers-reduced-motion: reduce` both flags track `open` instantly.
 */

import { useEffect, useRef, useState } from 'react';
import { OVERLAY_EXIT_MS } from './overlayConstants';

export interface OverlayTransitionOptions {
  /** How long the exit animation is given before unmounting. */
  durationMs?: number;
  onExited?: () => void;
}

export interface OverlayTransitionState {
  /** Render the overlay at all. */
  mounted: boolean;
  /** Apply the "open" (transitioned-in) classes. */
  visible: boolean;
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function readReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia(REDUCED_MOTION_QUERY).matches;
  } catch {
    return false;
  }
}

/** Subscribes to the OS "reduce motion" setting. */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(readReducedMotion);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    let mql: MediaQueryList;
    try {
      mql = window.matchMedia(REDUCED_MOTION_QUERY);
    } catch {
      return;
    }
    const onChange = () => setReduced(mql.matches);
    setReduced(mql.matches);
    // Safari < 14 only has the deprecated listener API.
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', onChange);
      return () => mql.removeEventListener('change', onChange);
    }
    if (typeof mql.addListener === 'function') {
      mql.addListener(onChange);
      return () => mql.removeListener(onChange);
    }
    return undefined;
  }, []);

  return reduced;
}

export function useOverlayTransition(
  open: boolean,
  options: OverlayTransitionOptions = {},
): OverlayTransitionState {
  const { durationMs = OVERLAY_EXIT_MS } = options;
  const reduced = usePrefersReducedMotion();

  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  const wasMounted = useRef(mounted);
  const onExited = useRef(options.onExited);
  onExited.current = options.onExited;

  useEffect(() => {
    if (!mounted && wasMounted.current) onExited.current?.();
    wasMounted.current = mounted;
  }, [mounted]);

  useEffect(() => {
    if (open) {
      setMounted(true);
      if (reduced) {
        setVisible(true);
        return undefined;
      }
      // Two frames: the first guarantees the closed state has been painted,
      // the second flips the class so the transition has something to run from.
      let second = 0;
      const first = requestAnimationFrame(() => {
        second = requestAnimationFrame(() => setVisible(true));
      });
      return () => {
        cancelAnimationFrame(first);
        cancelAnimationFrame(second);
      };
    }

    setVisible(false);
    if (reduced) {
      setMounted(false);
      return undefined;
    }
    const timer = setTimeout(() => setMounted(false), durationMs);
    return () => clearTimeout(timer);
  }, [open, reduced, durationMs]);

  return { mounted, visible };
}

export default useOverlayTransition;
