/**
 * The splash holds opaque from mount, plays only once frames are painting,
 * then fades and hands back. A click skips it.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { LoadCompleteSplash, SPLASH_EXIT_MS, SPLASH_HOLD_MS } from '../LoadCompleteSplash';

beforeEach(() => {
  jest.useFakeTimers();
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, onchange: null, dispatchEvent: () => false })) as any;
});
afterEach(() => jest.useRealTimers());

it('shows the total and duration, plays after painted frames, then hands back', () => {
  const done = jest.fn();
  render(<LoadCompleteSplash rows={250000} seconds={297} onDone={done} />);
  const splash = screen.getByTestId('load-splash');
  expect(splash.textContent).toContain('250,000');
  expect(splash.textContent).toContain('rows in 4 min 57 s');
  expect(splash.getAttribute('data-phase')).toBe('mount');
  act(() => { jest.advanceTimersByTime(40); });
  expect(splash.getAttribute('data-phase')).toBe('play');
  act(() => { jest.advanceTimersByTime(SPLASH_HOLD_MS); });
  expect(splash.getAttribute('data-phase')).toBe('exit');
  expect(done).not.toHaveBeenCalled();
  act(() => { jest.advanceTimersByTime(SPLASH_EXIT_MS); });
  expect(done).toHaveBeenCalledTimes(1);
});

it('formats short loads in seconds', () => {
  render(<LoadCompleteSplash rows={1200} seconds={4.23} onDone={() => {}} />);
  expect(screen.getByTestId('load-splash').textContent).toContain('rows in 4.2 seconds');
});

it('skips on click', () => {
  const done = jest.fn();
  render(<LoadCompleteSplash rows={10} seconds={1} onDone={done} />);
  fireEvent.click(screen.getByTestId('load-splash'));
  expect(screen.getByTestId('load-splash').getAttribute('data-phase')).toBe('exit');
  act(() => { jest.advanceTimersByTime(SPLASH_EXIT_MS); });
  expect(done).toHaveBeenCalled();
});
