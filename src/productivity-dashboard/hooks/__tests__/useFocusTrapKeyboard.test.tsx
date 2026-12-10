import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useFocusTrap } from '../useFocusTrap';

function Trap({ active = true, name, children }: { active?: boolean; name: string; children?: React.ReactNode }) {
  const ref = useFocusTrap(active);
  return <div ref={ref} role="dialog" aria-label={name} tabIndex={-1}>{children}</div>;
}

describe('focus trap keyboard behavior', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });
  const paint = () => act(() => { jest.advanceTimersByTime(50); });

  it('moves both directions between buttons and scroll regions without relying on browser tab preferences', () => {
    render(<Trap name="Scrollable"><button>Close</button><div tabIndex={0} role="group" aria-label="Content">Long content</div></Trap>);
    paint();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByRole('group'));
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(screen.getByText('Close'));
  });

  it('preserves focus deliberately placed inside before the first animation frame', () => {
    render(<Trap name="Chosen focus"><button>Close</button><input aria-label="Search" /></Trap>);
    screen.getByRole('textbox').focus();
    paint();
    expect(document.activeElement).toBe(screen.getByRole('textbox'));
  });

  it('allows Tab to scroll an offscreen control into view', () => {
    render(<Trap name="Long form"><button>Close</button><input aria-label="Last field" /></Trap>);
    paint();
    const focus = jest.spyOn(screen.getByRole('textbox'), 'focus');
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(focus).toHaveBeenCalledWith();
    expect(document.activeElement).toBe(screen.getByRole('textbox'));
  });

  it('skips hidden, disabled and negative-tabindex controls', () => {
    render(<Trap name="Visible targets">
      <button hidden>Hidden</button>
      <div style={{ display: 'none' }}><button>Hidden parent</button></div>
      <button disabled>Disabled</button>
      <button tabIndex={-1}>Programmatic only</button>
      <button>First</button><button>Last</button>
    </Trap>);
    paint();
    expect(document.activeElement).toBe(screen.getByText('First'));
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(screen.getByText('Last'));
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByText('First'));
  });

  it('focuses a busy dialog with no controls and keeps Tab there', () => {
    render(<Trap name="Working"><p>Saving</p></Trap>);
    paint();
    const dialog = screen.getByRole('dialog');
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(dialog);
  });

  it('only traps Tab in the top layer, even without Escape handlers', () => {
    render(<><Trap name="Bottom"><button>Bottom first</button><button>Bottom last</button></Trap>
      <Trap name="Top"><button>Top first</button><button>Top last</button></Trap></>);
    paint();
    expect(document.activeElement).toBe(screen.getByText('Top first'));
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(screen.getByText('Top last'));
    screen.getByText('Bottom first').focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByText('Top first'));
  });

  it('restores the trigger without scrolling when a layer closes', () => {
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    const focus = jest.spyOn(trigger, 'focus');
    const { unmount } = render(<Trap name="Detail"><button>Close</button></Trap>);
    paint();
    unmount();
    expect(document.activeElement).toBe(trigger);
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true });
    trigger.remove();
  });

  it('does not steal focus when a lower layer is removed', () => {
    const bottom = render(<Trap name="Bottom"><button>Lower</button></Trap>);
    render(<Trap name="Top"><button>Upper</button></Trap>);
    paint();
    bottom.unmount();
    expect(document.activeElement).toBe(screen.getByText('Upper'));
  });

  it('allows a controlled portalled search field to handle Tab', () => {
    render(<Trap name="Picker"><button aria-controls="options" aria-expanded="true">Pick</button></Trap>);
    paint();
    const portal = document.createElement('div');
    portal.dataset.overlayBranch = 'options';
    const search = document.createElement('input');
    portal.append(search);
    document.body.append(portal);
    search.focus();
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    search.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    portal.remove();
  });
});

describe('focus trap opening modality', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });
  const paint = () => act(() => { jest.advanceTimersByTime(50); });

  it('focuses the layer itself, not its Close button, when a tap opened it', () => {
    fireEvent.pointerDown(document.body);
    render(<Trap name="Tapped"><button>Close</button><button>Next</button></Trap>);
    paint();
    expect(document.activeElement).toBe(screen.getByRole('dialog'));
    // The layer is not a control: no outline ring around the whole sheet.
    expect(screen.getByRole('dialog').style.outline).toBe('none');
    // Tab still walks into the controls from there.
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(screen.getByText('Close'));
  });

  it('keeps focus on the first control when the keyboard opened it', () => {
    fireEvent.pointerDown(document.body);
    fireEvent.keyDown(document.body, { key: 'Enter' });
    render(<Trap name="Keyed"><button>Close</button></Trap>);
    paint();
    expect(document.activeElement).toBe(screen.getByText('Close'));
  });

  it('lands a keyboard open on the control the layer names, ahead of an earlier link', () => {
    fireEvent.keyDown(document.body, { key: 'Enter' });
    render(<Trap name="Named"><a href="#full">Open full page</a><button data-initial-focus="">Close</button></Trap>);
    paint();
    expect(document.activeElement).toBe(screen.getByText('Close'));
  });
});
