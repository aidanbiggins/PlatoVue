import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { Odometer } from '../DataLoadingScreen';

// The wheels must look like counting up: 9 to 10 rolls the ones wheel on to
// the next 0 below it, never back up its strip to the 0 above.
const strips = (container: HTMLElement) => Array.from(container.querySelectorAll<HTMLElement>('.pv-odo-strip'));
const offset = (el: HTMLElement) => Number(/translateY\(-(\d+)em\)/.exec(el.style.transform)?.[1]);

describe('Odometer', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('rolls forward from 9 to 10, then settles back on the first turn unseen', () => {
    const { container, rerender } = render(<Odometer value={9} />);
    expect(offset(strips(container)[0])).toBe(9);
    rerender(<Odometer value={10} />);
    const [tens, ones] = strips(container);
    expect(offset(tens)).toBe(1);
    expect(offset(ones)).toBe(10); // the 0 after 9, further down the strip
    expect(ones.style.transition).toBe('');
    fireEvent.transitionEnd(ones);
    expect(offset(ones)).toBe(0);
    expect(ones.style.transition).toBe('none');
    act(() => { jest.runOnlyPendingTimers(); });
    expect(ones.style.transition).toBe('');
  });

  it('keeps rolling forward when the count wraps again before a roll settles', () => {
    const { container, rerender } = render(<Odometer value={18} />);
    rerender(<Odometer value={23} />); // ones 8 -> 3: one turn on
    expect(offset(strips(container)[1])).toBe(13);
    rerender(<Odometer value={31} />); // 3 -> 1: another turn on
    expect(offset(strips(container)[1])).toBe(21);
    rerender(<Odometer value={40} />); // 1 -> 0: past the strip, so an unseen snap first
    const ones = strips(container)[1];
    expect(offset(ones)).toBe(1);
    expect(ones.style.transition).toBe('none');
    act(() => { jest.runOnlyPendingTimers(); });
    expect(offset(ones)).toBe(10); // then on to the next 0, forward
    expect(ones.style.transition).toBe('');
  });

  it('shows a smaller number when a new load starts over (rolling forward to it)', () => {
    const { container, rerender } = render(<Odometer value={57} />);
    rerender(<Odometer value={3} />);
    expect(strips(container)).toHaveLength(1);
    expect(offset(strips(container)[0]) % 10).toBe(3);
  });
});
