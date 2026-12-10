// useFocusTrap — Escape handling
//
// Escape pressed on the document calls onEscape only while the trap is
// active; the document listener is removed on deactivation and on unmount.

import { renderHook } from '@testing-library/react';
import { fireEvent } from '@testing-library/react';
import { useFocusTrap } from '../useFocusTrap';

const pressEscape = () => fireEvent.keyDown(document, { key: 'Escape' });

describe('useFocusTrap — Escape', () => {
  it('calls onEscape on Escape keydown while active', () => {
    const onEscape = jest.fn();
    renderHook(() => useFocusTrap(true, { onEscape }));

    pressEscape();

    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it('ignores other keys', () => {
    const onEscape = jest.fn();
    renderHook(() => useFocusTrap(true, { onEscape }));

    fireEvent.keyDown(document, { key: 'Enter' });
    fireEvent.keyDown(document, { key: 'a' });

    expect(onEscape).not.toHaveBeenCalled();
  });

  it('does not call onEscape while inactive', () => {
    const onEscape = jest.fn();
    renderHook(() => useFocusTrap(false, { onEscape }));

    pressEscape();

    expect(onEscape).not.toHaveBeenCalled();
  });

  it('does nothing without an onEscape option', () => {
    renderHook(() => useFocusTrap(true));
    expect(() => pressEscape()).not.toThrow();
  });

  it('removes the listener when the trap deactivates', () => {
    const onEscape = jest.fn();
    const { rerender } = renderHook(
      ({ active }) => useFocusTrap(active, { onEscape }),
      { initialProps: { active: true } },
    );

    pressEscape();
    expect(onEscape).toHaveBeenCalledTimes(1);

    rerender({ active: false });
    pressEscape();
    expect(onEscape).toHaveBeenCalledTimes(1);

    // Re-activating re-attaches the listener
    rerender({ active: true });
    pressEscape();
    expect(onEscape).toHaveBeenCalledTimes(2);
  });

  it('removes the listener on unmount', () => {
    const onEscape = jest.fn();
    const { unmount } = renderHook(() => useFocusTrap(true, { onEscape }));

    unmount();
    pressEscape();

    expect(onEscape).not.toHaveBeenCalled();
  });

  it('registers and unregisters a keydown listener on document', () => {
    const addSpy = jest.spyOn(document, 'addEventListener');
    const removeSpy = jest.spyOn(document, 'removeEventListener');
    const onEscape = jest.fn();

    const { unmount } = renderHook(() => useFocusTrap(true, { onEscape }));
    const added = addSpy.mock.calls.filter(([type]) => type === 'keydown').map(([, fn]) => fn);
    expect(added.length).toBeGreaterThanOrEqual(1);

    unmount();
    const removed = removeSpy.mock.calls.filter(([type]) => type === 'keydown').map(([, fn]) => fn);
    for (const fn of added) {
      expect(removed).toContain(fn);
    }

    addSpy.mockRestore();
    removeSpy.mockRestore();
  });

  it('uses the latest onEscape callback without re-registering', () => {
    const first = jest.fn();
    const second = jest.fn();
    const { rerender } = renderHook(
      ({ cb }) => useFocusTrap(true, { onEscape: cb }),
      { initialProps: { cb: first } },
    );

    rerender({ cb: second });
    pressEscape();

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});

// Layered dialogs: a modal opened over a drawer is the top layer, and one
// Escape closes only that layer. The next Escape reaches the layer below.
describe('useFocusTrap — Escape stack (layered dialogs)', () => {
  it('only the top-most active trap handles Escape', () => {
    const drawer = jest.fn();
    const modal = jest.fn();
    renderHook(() => useFocusTrap(true, { onEscape: drawer }));
    renderHook(() => useFocusTrap(true, { onEscape: modal }));

    pressEscape();

    expect(modal).toHaveBeenCalledTimes(1);
    expect(drawer).not.toHaveBeenCalled();
  });

  it('falls through to the layer below once the top layer closes', () => {
    const drawer = jest.fn();
    const modal = jest.fn();
    renderHook(() => useFocusTrap(true, { onEscape: drawer }));
    const top = renderHook(
      ({ active }) => useFocusTrap(active, { onEscape: modal }),
      { initialProps: { active: true } },
    );

    pressEscape();
    expect(modal).toHaveBeenCalledTimes(1);
    expect(drawer).not.toHaveBeenCalled();

    top.rerender({ active: false });
    pressEscape();
    expect(modal).toHaveBeenCalledTimes(1);
    expect(drawer).toHaveBeenCalledTimes(1);
  });

  it('falls through when the top layer unmounts', () => {
    const drawer = jest.fn();
    const modal = jest.fn();
    renderHook(() => useFocusTrap(true, { onEscape: drawer }));
    const top = renderHook(() => useFocusTrap(true, { onEscape: modal }));

    top.unmount();
    pressEscape();

    expect(modal).not.toHaveBeenCalled();
    expect(drawer).toHaveBeenCalledTimes(1);
  });

  it('removing a lower layer does not disturb the top layer', () => {
    const drawer = jest.fn();
    const modal = jest.fn();
    const bottom = renderHook(() => useFocusTrap(true, { onEscape: drawer }));
    renderHook(() => useFocusTrap(true, { onEscape: modal }));

    bottom.unmount();
    pressEscape();

    expect(modal).toHaveBeenCalledTimes(1);
    expect(drawer).not.toHaveBeenCalled();
  });

  it('an inactive trap never joins the stack', () => {
    const drawer = jest.fn();
    const inactive = jest.fn();
    renderHook(() => useFocusTrap(true, { onEscape: drawer }));
    renderHook(() => useFocusTrap(false, { onEscape: inactive }));

    pressEscape();

    expect(drawer).toHaveBeenCalledTimes(1);
    expect(inactive).not.toHaveBeenCalled();
  });

  it('installs a single shared document listener for all layers', () => {
    const addSpy = jest.spyOn(document, 'addEventListener');
    renderHook(() => useFocusTrap(true, { onEscape: jest.fn() }));
    renderHook(() => useFocusTrap(true, { onEscape: jest.fn() }));
    renderHook(() => useFocusTrap(true, { onEscape: jest.fn() }));

    // Bubble-phase keydown listeners (the Escape listener); the Tab trap is capture-phase
    const bubbleKeydown = addSpy.mock.calls.filter(
      ([type, , opts]) => type === 'keydown' && opts !== true,
    );
    expect(bubbleKeydown).toHaveLength(1);
    addSpy.mockRestore();
  });
});

// A Radix layer (Popover / DropdownMenu — e.g. the FilterBar dropdowns) opened
// over a useFocusTrap layer (SoWhatPanel) used to eat one Escape AND close the
// panel underneath it, because Radix's DismissableLayer listens on `document`
// in the capture phase while the Escape stack listens in the bubble phase.
// Radix calls preventDefault() on the key it consumes, so defaultPrevented is
// the signal that the top layer already handled it.
describe('useFocusTrap — Escape under an open Radix layer', () => {
  /** Mirrors @radix-ui/react-dismissable-layer: document capture + preventDefault. */
  function openRadixLayer() {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') e.preventDefault();
    };
    document.addEventListener('keydown', handler, { capture: true });
    return () => document.removeEventListener('keydown', handler, { capture: true });
  }

  it('does not pop the stack while a Radix layer consumes the Escape', () => {
    const panel = jest.fn();
    renderHook(() => useFocusTrap(true, { onEscape: panel }));
    const closeRadix = openRadixLayer();

    pressEscape();
    expect(panel).not.toHaveBeenCalled();

    // Second Escape, with the popover now closed, reaches the panel.
    closeRadix();
    pressEscape();
    expect(panel).toHaveBeenCalledTimes(1);
  });

  it('only the Radix layer closes when it sits over stacked traps', () => {
    const drawer = jest.fn();
    const modal = jest.fn();
    renderHook(() => useFocusTrap(true, { onEscape: drawer }));
    renderHook(() => useFocusTrap(true, { onEscape: modal }));
    const closeRadix = openRadixLayer();

    pressEscape();

    expect(modal).not.toHaveBeenCalled();
    expect(drawer).not.toHaveBeenCalled();
    closeRadix();
  });

  it('still handles an Escape that nothing else consumed', () => {
    const panel = jest.fn();
    renderHook(() => useFocusTrap(true, { onEscape: panel }));

    // Capture-phase listener that does NOT preventDefault (a passive observer).
    const observer = jest.fn();
    document.addEventListener('keydown', observer, { capture: true });

    pressEscape();

    expect(observer).toHaveBeenCalled();
    expect(panel).toHaveBeenCalledTimes(1);
    document.removeEventListener('keydown', observer, { capture: true });
  });
});
