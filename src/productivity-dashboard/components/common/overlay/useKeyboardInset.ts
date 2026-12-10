/**
 * useKeyboardInset — how much of the bottom of the screen the on-screen
 * keyboard covers, and the height that is left.
 *
 * iOS Safari and Chrome on Android leave the layout viewport alone when the
 * keyboard opens and shrink only the visual viewport, so a sheet pinned to
 * `bottom: 0` ends up under the keyboard with its fields and buttons hidden.
 * Reading `visualViewport` lets the sheet sit on top of the keyboard and size
 * itself to what is still visible. Without the API (old browsers, tests) the
 * inset is 0 and nothing changes.
 */

import { useEffect, useState } from 'react';

export interface KeyboardInset {
  /** Pixels hidden at the bottom of the layout viewport. */
  bottom: number;
  /** Height of the visible area, in pixels. */
  height: number;
}

const NONE: KeyboardInset = { bottom: 0, height: 0 };

/** Below this the difference is browser chrome settling, not a keyboard. */
const KEYBOARD_MIN_PX = 80;

export function useKeyboardInset(enabled: boolean): KeyboardInset {
  const [inset, setInset] = useState<KeyboardInset>(NONE);

  useEffect(() => {
    const viewport = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!enabled || !viewport) {
      setInset(NONE);
      return undefined;
    }
    const measure = () => {
      const hidden = Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
      const next = hidden >= KEYBOARD_MIN_PX ? { bottom: hidden, height: Math.round(viewport.height) } : NONE;
      setInset(prev => (prev.bottom === next.bottom && prev.height === next.height ? prev : next));
    };
    measure();
    viewport.addEventListener('resize', measure);
    viewport.addEventListener('scroll', measure);
    return () => {
      viewport.removeEventListener('resize', measure);
      viewport.removeEventListener('scroll', measure);
    };
  }, [enabled]);

  return inset;
}

export default useKeyboardInset;
