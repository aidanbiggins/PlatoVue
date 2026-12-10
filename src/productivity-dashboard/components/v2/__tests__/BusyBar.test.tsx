// The app-wide "something is running" signal.
//
// The user report this exists for: "the app feels like it's hanging. I assume
// it's doing some calculation in the background, but I have no idea as the user
// that is happening." The bar is the answer, so it has to appear once a task
// has been running long enough to be worth saying so, and disappear the moment
// the last one ends — never linger.
//
// The second report: "PlatoVue is CONSTANTLY running this white line across the
// screen." Work that finishes inside the show delay must never flash it.

import React from 'react';
import { act, render, screen } from '@testing-library/react';

import { BusyBar, BUSY_BAR_SHOW_DELAY_MS } from '../BusyBar';
import { __resetBusy, beginBusy, useBusyWhen } from '../../../hooks/useBusy';

/** Let the show delay elapse. */
function pastShowDelay() {
  act(() => { jest.advanceTimersByTime(BUSY_BAR_SHOW_DELAY_MS); });
}

describe('BusyBar', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    act(() => { __resetBusy(); });
  });
  afterEach(() => {
    act(() => { __resetBusy(); });
    jest.useRealTimers();
  });

  it('renders nothing while no task is registered', () => {
    render(<BusyBar />);
    pastShowDelay();
    expect(screen.queryByTestId('busy-bar')).toBeNull();
  });

  it('shows once a task has run past the delay and hides when it ends', () => {
    render(<BusyBar />);

    let end: () => void = () => {};
    act(() => { end = beginBusy('Updating metrics'); });
    expect(screen.queryByTestId('busy-bar')).toBeNull();

    pastShowDelay();
    const bar = screen.getByTestId('busy-bar');
    expect(bar.getAttribute('role')).toBe('progressbar');
    expect(bar.getAttribute('aria-label')).toBe('Updating metrics');

    act(() => { end(); });
    expect(screen.queryByTestId('busy-bar')).toBeNull();
  });

  it('never flashes for work that ends inside the delay', () => {
    render(<BusyBar />);

    let end: () => void = () => {};
    act(() => { end = beginBusy('Updating metrics'); });
    act(() => { jest.advanceTimersByTime(BUSY_BAR_SHOW_DELAY_MS - 50); });
    act(() => { end(); });
    pastShowDelay();
    expect(screen.queryByTestId('busy-bar')).toBeNull();

    // The next task waits out its own delay, not the remainder of the last one.
    act(() => { end = beginBusy('Updating metrics'); });
    act(() => { jest.advanceTimersByTime(BUSY_BAR_SHOW_DELAY_MS - 50); });
    expect(screen.queryByTestId('busy-bar')).toBeNull();
    act(() => { jest.advanceTimersByTime(50); });
    expect(screen.getByTestId('busy-bar')).toBeTruthy();
    act(() => { end(); });
  });

  it('stays up until the LAST task ends', () => {
    render(<BusyBar />);

    let endA: () => void = () => {};
    let endB: () => void = () => {};
    act(() => { endA = beginBusy('Updating metrics'); });
    act(() => { endB = beginBusy('Building hiring benchmarks'); });
    pastShowDelay();

    // Two labels at once is not a fact about either one — just "working".
    expect(screen.getByTestId('busy-bar').getAttribute('aria-label')).toBe('Working');

    act(() => { endA(); });
    expect(screen.getByTestId('busy-bar').getAttribute('aria-label'))
      .toBe('Building hiring benchmarks');

    act(() => { endB(); });
    expect(screen.queryByTestId('busy-bar')).toBeNull();
  });

  it('ending the same task twice does not unregister someone else', () => {
    render(<BusyBar />);
    let endA: () => void = () => {};
    act(() => { endA = beginBusy('A'); });
    act(() => { beginBusy('B'); });
    pastShowDelay();
    act(() => { endA(); endA(); });
    expect(screen.getByTestId('busy-bar').getAttribute('aria-label')).toBe('B');
  });
});

describe('useBusyWhen', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    act(() => { __resetBusy(); });
  });
  afterEach(() => { jest.useRealTimers(); });

  function Harness({ active }: { active: boolean }) {
    useBusyWhen(active, 'Updating metrics');
    return <BusyBar />;
  }

  it('tracks the flag and releases the task on unmount', () => {
    const { rerender, unmount } = render(<Harness active={false} />);
    expect(screen.queryByTestId('busy-bar')).toBeNull();

    rerender(<Harness active />);
    pastShowDelay();
    expect(screen.getByTestId('busy-bar')).toBeTruthy();

    rerender(<Harness active={false} />);
    expect(screen.queryByTestId('busy-bar')).toBeNull();

    rerender(<Harness active />);
    pastShowDelay();
    expect(screen.getByTestId('busy-bar')).toBeTruthy();
    unmount();

    // Nothing left registered — a remounted bar stays hidden.
    render(<BusyBar />);
    pastShowDelay();
    expect(screen.queryByTestId('busy-bar')).toBeNull();
  });
});
