/**
 * A funnel bar's length is its only encoding, so every bar must resolve its
 * width against the same box. Each bar used to share a flex row with its
 * conversion label, and flex-shrink cut every bar by its neighbour's length:
 * on a phone Hired (104) drew wider than Screen (722). jsdom has no layout,
 * so this pins the structure that makes the widths comparable: each bar owns
 * its track, and every row (the last one too) keeps the same columns.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { PipelineFunnelV2, countFitsInside } from '../PipelineFunnelV2';

const stages = [
  { name: 'Applied', count: 722, explicitCount: 722, avgDays: 0, conversionRate: 100 },
  { name: 'Screen', count: 722, explicitCount: 722, avgDays: 3, conversionRate: 100 },
  { name: 'Onsite', count: 609, explicitCount: 609, avgDays: 5, conversionRate: 67 },
  { name: 'Offer', count: 408, explicitCount: 408, avgDays: 4, conversionRate: 25 },
  { name: 'Hired', count: 104, explicitCount: 104, avgDays: 0, conversionRate: 0 },
];

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('platovue.funnelScale', 'linear');
});

it('gives every bar a track of its own, and nothing else shares it but its own count', () => {
  render(<PipelineFunnelV2 stages={stages} />);
  const tracks = screen.getAllByTestId('funnel-track');
  expect(tracks).toHaveLength(stages.length);
  for (const track of tracks) {
    const buttons = track.querySelectorAll('button');
    expect(buttons).toHaveLength(1);
    // The count drawn beside a short bar is positioned, so it takes no width from the bar.
    for (const child of Array.from(track.children)) {
      if (child.tagName !== 'BUTTON') expect(child.className).toContain('absolute');
    }
  }
});

it('keeps the same three columns on every row, the last one included', () => {
  render(<PipelineFunnelV2 stages={stages} />);
  const rows = screen.getAllByTestId('funnel-track').map(track => track.parentElement as HTMLElement);
  for (const row of rows) expect(row.children).toHaveLength(3);
  // Hired has no conversion, but its column is still there, so its track is no wider.
  const last = rows[rows.length - 1];
  expect(last.children[2].className).toContain('w-20');
  expect(last.children[2].textContent).toBe('');
});

it('sizes bars in proportion to their counts', () => {
  render(<PipelineFunnelV2 stages={stages} />);
  const width = (name: string) => parseFloat((screen.getByRole('button', { name: `View ${stages.find(s => s.name === name)!.count} candidates in ${name}` }) as HTMLElement).style.width);
  expect(width('Applied')).toBe(100);
  expect(width('Screen')).toBe(100);
  expect(width('Hired')).toBeCloseTo((104 / 722) * 100, 5);
  expect(width('Hired')).toBeLessThan(width('Offer'));
});

describe('the count goes inside its bar only when it fits', () => {
  // A share-of-track rule put "104" (about 60px in text-lg) inside a 37px
  // Hired bar on a 254px phone track, where it spilled past the bar's end.
  it('measures the bar in pixels once the track width is known', () => {
    expect(countFitsInside(14.4, 254, 104, { fontPx: 18, padPx: 28 })).toBe(false);
    expect(countFitsInside(14.4, 1000, 104, { fontPx: 18, padPx: 28 })).toBe(true);
    expect(countFitsInside(70, 254, 104, { fontPx: 18, padPx: 28 })).toBe(true);
    // Before measuring, the share rule stands.
    expect(countFitsInside(14.4, null, 104, { fontPx: 18, padPx: 28 })).toBe(true);
    expect(countFitsInside(10, null, 104, { fontPx: 18, padPx: 28 })).toBe(false);
  });

  it('draws Hired beside its bar on a phone-width track', () => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const originalRO = (window as unknown as { ResizeObserver?: unknown }).ResizeObserver;
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return 254; } });
    (window as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} disconnect() {} };
    try {
      render(<PipelineFunnelV2 stages={stages} />);
      const hired = screen.getByRole('button', { name: 'View 104 candidates in Hired' });
      expect(hired.textContent).toBe('');
      const track = hired.parentElement as HTMLElement;
      expect(track.textContent).toBe('104');
      // Applied's full-width bar still carries its count inside.
      expect(screen.getByRole('button', { name: 'View 722 candidates in Applied' }).textContent).toBe('722');
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, 'clientWidth', original);
      (window as unknown as { ResizeObserver?: unknown }).ResizeObserver = originalRO;
    }
  });
});
