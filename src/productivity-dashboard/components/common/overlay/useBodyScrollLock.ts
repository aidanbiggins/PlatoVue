/**
 * useBodyScrollLock — stops the page scrolling behind a modal.
 *
 * Refcounted: a modal opened from another modal (or from a drawer) increments
 * the count, and the original `overflow` is only restored when the last layer
 * unlocks. Without the refcount, closing the inner layer would let the page
 * scroll while the outer one is still open.
 *
 * Hiding the overflow also hides a classic scrollbar (Safari or Chrome with a
 * mouse attached), so the page would widen by its width, rewrap and jump; the
 * body is padded by that width while locked so nothing moves.
 */

import { useEffect } from 'react';

let lockCount = 0;
let previousOverflow = '';
let previousPaddingRight = '';

export function lockBodyScroll(): void {
  if (typeof document === 'undefined') return;
  if (lockCount === 0) {
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    previousOverflow = document.body.style.overflow;
    previousPaddingRight = document.body.style.paddingRight;
    document.body.style.overflow = 'hidden';
    if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`;
  }
  lockCount += 1;
}

export function unlockBodyScroll(): void {
  if (typeof document === 'undefined') return;
  if (lockCount === 0) return;
  lockCount -= 1;
  if (lockCount === 0) {
    document.body.style.overflow = previousOverflow;
    document.body.style.paddingRight = previousPaddingRight;
    previousOverflow = '';
    previousPaddingRight = '';
  }
}

/** Number of overlays currently holding the lock (exported for tests). */
export function getBodyScrollLockCount(): number {
  return lockCount;
}

export function useBodyScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    lockBodyScroll();
    return unlockBodyScroll;
  }, [active]);
}

export default useBodyScrollLock;
