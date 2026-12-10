/**
 * useOverlayTransition — the enter/exit state machine behind every overlay.
 *
 * Fake timers stand in for both setTimeout (exit hold) and requestAnimationFrame
 * (jest's modern fake timers drive rAF off the same clock).
 */

import { act, renderHook } from '@testing-library/react';
import { useOverlayTransition } from '../overlay/useOverlayTransition';

type MatchMediaImpl = (query: string) => MediaQueryList;

function mockReducedMotion(reduced: boolean) {
  const impl = ((query: string) =>
    ({
      matches: reduced && query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as unknown as MediaQueryList) as MatchMediaImpl;
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: impl,
  });
}

/** Flush the two animation frames the enter transition waits on. */
function flushFrames() {
  act(() => {
    jest.advanceTimersByTime(50);
  });
}

describe('useOverlayTransition', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockReducedMotion(false);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('notifies after exit completes, but not for an initially closed overlay', () => {
    const onExited = jest.fn();
    const { rerender } = renderHook(({ open }) => useOverlayTransition(open, { onExited }), { initialProps: { open: false } });
    expect(onExited).not.toHaveBeenCalled();
    rerender({ open: true });
    flushFrames();
    rerender({ open: false });
    expect(onExited).not.toHaveBeenCalled();
    act(() => { jest.advanceTimersByTime(180); });
    expect(onExited).toHaveBeenCalledTimes(1);
  });

  it('does not notify for an interrupted exit', () => {
    const onExited = jest.fn();
    const { rerender } = renderHook(({ open }) => useOverlayTransition(open, { onExited }), { initialProps: { open: true } });
    flushFrames();
    rerender({ open: false });
    act(() => { jest.advanceTimersByTime(80); });
    rerender({ open: true });
    act(() => { jest.advanceTimersByTime(250); });
    expect(onExited).not.toHaveBeenCalled();
  });

  it('notifies immediately after a reduced-motion close', () => {
    mockReducedMotion(true);
    const onExited = jest.fn();
    const { rerender } = renderHook(({ open }) => useOverlayTransition(open, { onExited }), { initialProps: { open: true } });
    rerender({ open: false });
    expect(onExited).toHaveBeenCalledTimes(1);
  });

  it('mounts immediately and flips visible on the next frames', () => {
    const { result } = renderHook(() => useOverlayTransition(true));

    expect(result.current.mounted).toBe(true);
    expect(result.current.visible).toBe(false);

    flushFrames();

    expect(result.current.visible).toBe(true);
  });

  it('stays mounted for one exit duration after open turns false', () => {
    const { result, rerender } = renderHook(
      ({ open }) => useOverlayTransition(open, { durationMs: 180 }),
      { initialProps: { open: true } },
    );
    flushFrames();
    expect(result.current.visible).toBe(true);

    rerender({ open: false });

    // Exit animation is playing: still in the DOM, but no longer "visible".
    expect(result.current.mounted).toBe(true);
    expect(result.current.visible).toBe(false);

    act(() => {
      jest.advanceTimersByTime(179);
    });
    expect(result.current.mounted).toBe(true);

    act(() => {
      jest.advanceTimersByTime(1);
    });
    expect(result.current.mounted).toBe(false);
  });

  it('does not mount at all while open is false', () => {
    const { result } = renderHook(() => useOverlayTransition(false));
    expect(result.current.mounted).toBe(false);
    expect(result.current.visible).toBe(false);
  });

  it('re-opening during the exit window cancels the unmount', () => {
    const { result, rerender } = renderHook(({ open }) => useOverlayTransition(open), {
      initialProps: { open: true },
    });
    flushFrames();

    rerender({ open: false });
    act(() => {
      jest.advanceTimersByTime(100);
    });
    rerender({ open: true });
    act(() => {
      jest.advanceTimersByTime(500);
    });

    expect(result.current.mounted).toBe(true);
    expect(result.current.visible).toBe(true);
  });

  it('skips the staged states under prefers-reduced-motion', () => {
    mockReducedMotion(true);
    const { result, rerender } = renderHook(({ open }) => useOverlayTransition(open), {
      initialProps: { open: true },
    });

    // Visible without waiting for any animation frame.
    act(() => {});
    expect(result.current.mounted).toBe(true);
    expect(result.current.visible).toBe(true);

    rerender({ open: false });
    // Unmounted immediately — no exit hold.
    expect(result.current.mounted).toBe(false);
  });
});
