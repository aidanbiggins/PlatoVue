// restoreFocusTo — handing the keyboard back to a remembered trigger.
//
// An overlay that opens another overlay has to put focus back on the element
// the drill-down started from before the next layer mounts, because that
// layer's trap remembers whatever holds focus at that moment.

import { restoreFocusTo } from '../useFocusTrap';

let trigger: HTMLButtonElement;

beforeEach(() => {
  document.body.innerHTML = '';
  trigger = document.createElement('button');
  trigger.textContent = 'Onsite 4';
  document.body.appendChild(trigger);
});

it('focuses a connected, visible trigger', () => {
  expect(restoreFocusTo(trigger)).toBe(true);
  expect(document.activeElement).toBe(trigger);
});

it('does nothing for a trigger that has left the DOM', () => {
  trigger.remove();
  expect(restoreFocusTo(trigger)).toBe(false);
  expect(document.activeElement).toBe(document.body);
});

it('does nothing for a hidden trigger', () => {
  trigger.style.display = 'none';
  expect(restoreFocusTo(trigger)).toBe(false);
  expect(document.activeElement).toBe(document.body);
});

it('does nothing without a trigger', () => {
  expect(restoreFocusTo(null)).toBe(false);
  expect(restoreFocusTo(undefined)).toBe(false);
});
