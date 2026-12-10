// One unit for a wait, wherever it is shown: hours under two days, days from
// 48 hours up, one decimal only under ten days. HM Friction used to print the
// same median as "960 hrs" in its table and "40d" on the next page.

import { NA, formatLatency, formatTarget, formatWaitDays, formatWaitHours, latencyParts } from '../format';

describe('formatWaitDays (a days column never mixes hours)', () => {
  it('reads <1d under a day, one decimal under ten days, whole days from ten', () => {
    expect(formatWaitDays(0)).toBe('<1d');
    expect(formatWaitDays(0.99)).toBe('<1d');
    expect(formatWaitDays(1)).toBe('1.0d');
    expect(formatWaitDays(3.46)).toBe('3.5d');
    expect(formatWaitDays(9.96)).toBe('10d');
    expect(formatWaitDays(12.4)).toBe('12d');
  });

  it('takes hours through formatWaitHours, and unknown is the dash, never 0', () => {
    expect(formatWaitHours(36)).toBe('1.5d');
    expect(formatWaitHours(5)).toBe('<1d');
    expect(formatWaitDays(null)).toBe(NA);
    expect(formatWaitHours(undefined)).toBe(NA);
    expect(formatWaitDays(NaN)).toBe(NA);
  });
});

describe('formatLatency', () => {
  it('keeps waits under two days in whole hours', () => {
    expect(formatLatency(0)).toBe('0h');
    expect(formatLatency(5.4)).toBe('5h');
    expect(formatLatency(47.4)).toBe('47h');
    // Rounds to 48 hours: two days, not "48h" beside a "2.0d".
    expect(formatLatency(47.6)).toBe('2.0d');
  });

  it('switches to days at 48 hours, one decimal under ten days', () => {
    expect(formatLatency(48)).toBe('2.0d');
    expect(formatLatency(60)).toBe('2.5d');
    expect(formatLatency(239)).toBe('10d');
    expect(formatLatency(960)).toBe('40d');
    expect(formatLatency(48000)).toBe('2,000d');
  });

  it('renders unknown as the em dash, never 0', () => {
    expect(formatLatency(null)).toBe(NA);
    expect(formatLatency(undefined)).toBe(NA);
    expect(formatLatency(Number.NaN)).toBe(NA);
  });

  it('splits value and unit for a stat that sets the unit smaller', () => {
    expect(latencyParts(36)).toEqual({ value: '36', unit: 'hrs' });
    expect(latencyParts(576)).toEqual({ value: '24', unit: 'days' });
    expect(latencyParts(100)).toEqual({ value: '4.2', unit: 'days' });
  });
});

describe('formatTarget', () => {
  it('writes one target grammar: glyph, value as given, compact unit, no colon', () => {
    expect(formatTarget('≤', 45, 'd')).toBe('target ≤45d');
    expect(formatTarget('≥', 80, '%', { leading: true })).toBe('Target ≥80%');
    expect(formatTarget('≤', 2, 'd')).toBe('target ≤2d');
    // The value is never re-rounded: the number on the page stays the number.
    expect(formatTarget('≥', '62', '%')).toBe('target ≥62%');
    expect(formatTarget('≤', 2.5, 'd')).toBe('target ≤2.5d');
  });
});
