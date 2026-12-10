/**
 * useSheetDrag — pull a bottom sheet down to dismiss it.
 *
 * A downward swipe that starts on the grabber or the header always drags the
 * sheet. One that starts in the body drags it only when the scroller under
 * the finger is already at its top, so a swipe still scrolls the content
 * first and hands over to the sheet at scrollTop 0, the way native sheets do.
 *
 * Released past about a third of the sheet (at most 160px), or flicked down
 * faster than 0.5px/ms, the sheet asks to close. The parent may refuse (an
 * unsaved-changes guard, a busy confirmation); the sheet then springs back.
 * With reduced motion the finger still moves the sheet, but the release
 * snaps instead of animating.
 *
 * Touch events, not pointer events: a pointer stream is cancelled the moment
 * the browser decides the gesture is a scroll, and only a non-passive
 * touchmove can stop the page from scrolling while the sheet follows.
 */

import { RefObject, useEffect, useRef } from 'react';

export const SHEET_DISMISS_DISTANCE = 160;
export const SHEET_DISMISS_FRACTION = 0.3;
export const SHEET_DISMISS_VELOCITY = 0.5;

interface SheetDragOptions {
  enabled: boolean;
  /** Whether the overlay is still open (read after a dismiss request). */
  isOpen: () => boolean;
  onDismiss: () => void;
  reducedMotion: boolean;
}

function scrollerUnder(target: Element | null, root: HTMLElement): HTMLElement | null {
  for (let node = target; node && node !== root; node = node.parentElement) {
    if (!(node instanceof HTMLElement)) continue;
    const overflowY = window.getComputedStyle(node).overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight + 1) return node;
  }
  return null;
}

export function useSheetDrag(sheetRef: RefObject<HTMLElement>, options: SheetDragOptions): void {
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    const sheet = sheetRef.current;
    if (!options.enabled || !sheet) return undefined;

    let gesture: { x: number; y: number; scroller: HTMLElement | null; dragging: boolean | null } | null = null;
    let samples: Array<{ y: number; t: number }> = [];
    let settleTimer: ReturnType<typeof setTimeout> | null = null;

    const settle = (transform: string, durationMs: number, easing: string) => {
      if (settleTimer) clearTimeout(settleTimer);
      if (latest.current.reducedMotion || durationMs === 0) {
        sheet.style.transition = 'none';
        sheet.style.transform = transform;
        settleTimer = setTimeout(() => { sheet.style.transition = ''; }, 0);
        return;
      }
      sheet.style.transition = `transform ${durationMs}ms ${easing}`;
      sheet.style.transform = transform;
      settleTimer = setTimeout(() => { sheet.style.transition = ''; }, durationMs + 20);
    };
    const springBack = () => settle('', 220, 'cubic-bezier(0.2, 0.8, 0.2, 1)');

    const onTouchStart = (event: TouchEvent) => {
      gesture = null;
      if (event.touches.length !== 1) return;
      const target = event.target as Element | null;
      // Sliders and anything that opts out keep their own vertical drags.
      if (target?.closest('input[type="range"], [data-sheet-no-drag]')) return;
      const touch = event.touches[0];
      gesture = { x: touch.clientX, y: touch.clientY, scroller: scrollerUnder(target, sheet), dragging: null };
      samples = [{ y: touch.clientY, t: event.timeStamp }];
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!gesture || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dy = touch.clientY - gesture.y;
      const dx = touch.clientX - gesture.x;
      if (gesture.dragging === null) {
        if (dy === 0 && dx === 0) return;
        // Decided on the first move: a later preventDefault is too late once
        // the browser has started scrolling.
        const atTop = !gesture.scroller || gesture.scroller.scrollTop <= 0;
        gesture.dragging = dy > 0 && Math.abs(dy) >= Math.abs(dx) && atTop;
        if (gesture.dragging) sheet.style.transition = 'none';
      }
      if (!gesture.dragging) return;
      if (event.cancelable) event.preventDefault();
      sheet.style.transform = `translate3d(0, ${Math.max(0, dy)}px, 0)`;
      samples.push({ y: touch.clientY, t: event.timeStamp });
      if (samples.length > 6) samples.shift();
    };

    const onTouchEnd = () => {
      const active = gesture;
      gesture = null;
      if (!active?.dragging) return;
      const last = samples[samples.length - 1];
      const first = samples.find(sample => last.t - sample.t <= 100) ?? samples[0];
      const distance = last.y - active.y;
      const velocity = last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
      const height = sheet.getBoundingClientRect().height;
      const far = distance > Math.min(height * SHEET_DISMISS_FRACTION, SHEET_DISMISS_DISTANCE);
      const flick = velocity > SHEET_DISMISS_VELOCITY && distance > 24;
      if (!far && !flick) {
        springBack();
        return;
      }
      latest.current.onDismiss();
      // The close lands on the next frame. A sheet still open was refused
      // (unsaved changes, busy) and goes back up; one that closed finishes
      // leaving from where the finger let go.
      requestAnimationFrame(() => {
        if (latest.current.isOpen()) springBack();
        else settle('translate3d(0, 100%, 0)', 180, 'ease-in');
      });
    };

    const onTouchCancel = () => {
      if (gesture?.dragging) springBack();
      gesture = null;
    };

    sheet.addEventListener('touchstart', onTouchStart, { passive: true });
    sheet.addEventListener('touchmove', onTouchMove, { passive: false });
    sheet.addEventListener('touchend', onTouchEnd);
    sheet.addEventListener('touchcancel', onTouchCancel);
    return () => {
      if (settleTimer) clearTimeout(settleTimer);
      sheet.removeEventListener('touchstart', onTouchStart);
      sheet.removeEventListener('touchmove', onTouchMove);
      sheet.removeEventListener('touchend', onTouchEnd);
      sheet.removeEventListener('touchcancel', onTouchCancel);
      sheet.style.transform = '';
      sheet.style.transition = '';
    };
    // The sheet element mounts with the overlay; `enabled` follows it.
  }, [sheetRef, options.enabled]);
}

export default useSheetDrag;
