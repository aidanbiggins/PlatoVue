/**
 * FlashStatus: one polite live region that is always in the page, shows a
 * short message for a moment, and says it again when it is asked twice.
 */
import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { FLASH_MS, useFlashStatus } from '../FlashStatus';

function Page() {
  const flash = useFlashStatus();
  return <div>
    <button type="button" onClick={() => flash('Link copied')}>Copy</button>
    <button type="button" onClick={() => flash('Saved')}>Save</button>
    {flash.node}
  </div>;
}

beforeEach(() => { jest.useFakeTimers(); });
afterEach(() => { jest.useRealTimers(); });

const region = () => screen.getByTestId('flash-status');

describe('FlashStatus', () => {
  test('the live region is in the page before anything is said, and out of the flow', () => {
    render(<Page />);
    const live = region();
    expect(live.getAttribute('role')).toBe('status');
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.textContent).toBe('');
    expect(live.parentElement?.className).toMatch(/\bfixed\b/);
    expect(live.parentElement?.className).toMatch(/pointer-events-none/);
  });

  test('shows the message for a moment, then clears it', () => {
    render(<Page />);
    const live = region();
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    expect(live.textContent).toBe('Link copied');
    // The same element: only its words change.
    expect(region()).toBe(live);
    act(() => { jest.advanceTimersByTime(FLASH_MS - 1); });
    expect(live.textContent).toBe('Link copied');
    act(() => { jest.advanceTimersByTime(1); });
    expect(live.textContent).toBe('');
  });

  test('a new message replaces the last and restarts the clock; the same words twice are written again', () => {
    render(<Page />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    const first = screen.getByText('Link copied');
    act(() => { jest.advanceTimersByTime(FLASH_MS - 500); });
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    // A fresh node for the repeat, so a screen reader hears it again.
    expect(screen.getByText('Link copied')).not.toBe(first);
    act(() => { jest.advanceTimersByTime(FLASH_MS - 1); });
    expect(region().textContent).toBe('Link copied');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(region().textContent).toBe('Saved');
    act(() => { jest.advanceTimersByTime(FLASH_MS); });
    expect(region().textContent).toBe('');
  });

  test('waits while a closing menu still hides the page from screen readers', () => {
    const { container } = render(<Page />);
    container.setAttribute('aria-hidden', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Copy', hidden: true }));
    expect(region().textContent).toBe('');
    act(() => { jest.advanceTimersByTime(150); });
    expect(region().textContent).toBe('');
    container.removeAttribute('aria-hidden');
    act(() => { jest.advanceTimersByTime(50); });
    expect(region().textContent).toBe('Link copied');
    // The clock starts once it can be heard.
    act(() => { jest.advanceTimersByTime(FLASH_MS - 1); });
    expect(region().textContent).toBe('Link copied');
    act(() => { jest.advanceTimersByTime(1); });
    expect(region().textContent).toBe('');
  });

  test('never waits more than a second', () => {
    const { container } = render(<Page />);
    container.setAttribute('aria-hidden', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Copy', hidden: true }));
    act(() => { jest.advanceTimersByTime(1000); });
    expect(region().textContent).toBe('Link copied');
  });
});
