/**
 * The folded rail's section flyout, opened by the mouse (ia-04): hovering the
 * icon opens the list without taking focus, leaving both the icon and the list
 * closes it after a short grace, and a click on a hover-opened flyout pins it
 * open rather than toggling it shut. Click and keyboard are in AppSidebar.test.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { SidebarSectionFlyout } from '../SidebarSectionFlyout';

// jsdom has no PointerEvent, so fireEvent would drop pointerType; a MouseEvent
// that carries it is enough for React's pointer handlers.
class TestPointerEvent extends MouseEvent {
  pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? '';
  }
}
const original = (window as unknown as { PointerEvent?: unknown }).PointerEvent;
beforeAll(() => { (window as unknown as { PointerEvent: unknown }).PointerEvent = TestPointerEvent; });
afterAll(() => { (window as unknown as { PointerEvent?: unknown }).PointerEvent = original; });

beforeEach(() => jest.useFakeTimers());
afterEach(() => { jest.runOnlyPendingTimers(); jest.useRealTimers(); });

const pages = [
  { id: 'overview', label: 'Overview', active: true },
  { id: 'offers', label: 'Offers', active: false },
];

function renderFlyout() {
  const onSelect = jest.fn();
  render(
    <SidebarSectionFlyout
      label="Command Center"
      question="How is hiring going?"
      trigger={<button type="button" aria-label="Command Center">CC</button>}
      pages={pages}
      onSelect={onSelect}
    />
  );
  return { trigger: screen.getByRole('button', { name: 'Command Center' }), onSelect };
}

const flyout = () => screen.queryByRole('dialog', { name: 'Command Center pages' });

it('opens on mouse hover without taking focus from the icon', () => {
  const { trigger } = renderFlyout();
  trigger.focus();
  fireEvent.pointerEnter(trigger, { pointerType: 'mouse' });
  act(() => { jest.runOnlyPendingTimers(); });
  expect(flyout()).toBeTruthy();
  expect(document.activeElement).toBe(trigger);
});

it('ignores a touch pointer entering the icon', () => {
  const { trigger } = renderFlyout();
  fireEvent.pointerEnter(trigger, { pointerType: 'touch' });
  expect(flyout()).toBeNull();
});

it('closes 150 ms after the pointer leaves, and stays open while it moves onto the list', () => {
  const { trigger } = renderFlyout();
  fireEvent.pointerEnter(trigger, { pointerType: 'mouse' });
  expect(flyout()).toBeTruthy();

  // Leaving the icon for the list: the list's pointer-enter cancels the close.
  fireEvent.pointerLeave(trigger, { pointerType: 'mouse' });
  fireEvent.pointerEnter(flyout() as HTMLElement, { pointerType: 'mouse' });
  act(() => { jest.advanceTimersByTime(200); });
  expect(flyout()).toBeTruthy();

  // Leaving the list: still open just short of the grace, closed after it.
  fireEvent.pointerLeave(flyout() as HTMLElement, { pointerType: 'mouse' });
  act(() => { jest.advanceTimersByTime(149); });
  expect(flyout()).toBeTruthy();
  act(() => { jest.advanceTimersByTime(1); });
  expect(flyout()).toBeNull();
});

it('pins a hover-opened flyout on click instead of toggling it shut', () => {
  const { trigger, onSelect } = renderFlyout();
  fireEvent.pointerEnter(trigger, { pointerType: 'mouse' });
  expect(flyout()).toBeTruthy();
  fireEvent.click(trigger);
  expect(flyout()).toBeTruthy();
  // Pinned: the pointer leaving no longer closes it.
  fireEvent.pointerLeave(trigger, { pointerType: 'mouse' });
  act(() => { jest.advanceTimersByTime(500); });
  expect(flyout()).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Offers' }));
  expect(onSelect).toHaveBeenCalledWith('offers');
  expect(flyout()).toBeNull();
});
