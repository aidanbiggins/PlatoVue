/**
 * A collapsed Reveal never leaves keyboard focus on something hidden: focus
 * landing below the fade opens it.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { Reveal } from '../Reveal';

it('opens when focus moves into the part below the fade', () => {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 2000 });
  const rects = new Map<string, number>([['visible', 10], ['hidden', 900]]);
  const original = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
    const top = rects.get(this.dataset.at ?? '') ?? 0;
    return { top, bottom: top + 20, left: 0, right: 0, width: 0, height: 20, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  };
  render(<Reveal height={400} label="Show all"><button type="button" data-at="visible">first</button><button type="button" data-at="hidden">last</button></Reveal>);
  const toggle = screen.getByRole('button', { name: 'Show all' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.focus(screen.getByText('first'));
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  fireEvent.focus(screen.getByText('last'));
  expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true');
  HTMLElement.prototype.getBoundingClientRect = original;
  delete (HTMLElement.prototype as unknown as { scrollHeight?: number }).scrollHeight;
});

it('measures where focus landed in the list, not on screen, so a scrolled wrapper still opens, and goes back to its top', () => {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 2000 });
  // The browser has scrolled the clipped wrapper by 491px to show the focused row: on screen it sits at 120.
  const rects = new Map<string, number>([['hidden', 120]]);
  const original = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
    const top = rects.get(this.dataset.at ?? '') ?? 0;
    return { top, bottom: top + 20, left: 0, right: 0, width: 0, height: 20, x: 0, y: top, toJSON: () => ({}) } as DOMRect;
  };
  const scrollIntoView = jest.fn();
  HTMLElement.prototype.scrollIntoView = scrollIntoView;
  render(<Reveal height={400} label="Show all"><button type="button" data-at="hidden">last</button></Reveal>);
  const target = screen.getByText('last');
  const wrapper = target.parentElement as HTMLElement;
  wrapper.scrollTop = 491;
  fireEvent.focus(target);
  expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true');
  expect(wrapper.scrollTop).toBe(0);
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  HTMLElement.prototype.getBoundingClientRect = original;
  delete (HTMLElement.prototype as unknown as { scrollHeight?: number }).scrollHeight;
});

it('cuts below whole items, at least the minimum, with the next one peeking under the fade', () => {
  Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get: () => 2000 });
  // Three cards, 250px each: none ends within 300px, so the cut falls after the second card (500) plus the peek.
  const bottoms = new Map<string, number>([['a', 250], ['b', 500], ['c', 750]]);
  const original = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
    const bottom = bottoms.get(this.dataset.at ?? '') ?? 0;
    return { top: bottom ? bottom - 250 : 0, bottom, left: 0, right: 0, width: 0, height: 250, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
  };
  const { container } = render(<Reveal height={300} whole={{ selector: 'li', min: 2 }} label="Show all"><ul>{['a', 'b', 'c'].map(at => <li key={at} data-at={at}>{at}</li>)}</ul></Reveal>);
  const clip = container.querySelector('.lp-clip') as HTMLElement;
  expect(clip.style.maxHeight).toBe('556px');
  const fade = container.querySelector('[aria-hidden="true"]') as HTMLElement;
  expect(fade.style.height).toBe('56px');
  HTMLElement.prototype.getBoundingClientRect = original;
  delete (HTMLElement.prototype as unknown as { scrollHeight?: number }).scrollHeight;
});
