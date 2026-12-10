/**
 * useChartDefaults / getChartDefaults — the responsive chart geometry every
 * Recharts caller spreads. Desktop values must not move (they are today's
 * numbers); mobile values must fit a 390px phone.
 */

import { renderHook } from '@testing-library/react';
import { act } from 'react-dom/test-utils';
import { getChartDefaults, useChartDefaults } from '../chartTheme';

function setViewport(width: number) {
  (window as any).innerWidth = width;
}

describe('getChartDefaults', () => {
  describe('desktop', () => {
    it('keeps the standard 260px height and preserves the axis ends', () => {
      const d = getChartDefaults(12, false);
      expect(d.height).toBe(260);
      expect(d.xAxisProps.interval).toBe('preserveStartEnd');
      expect(d.isMobile).toBe(false);
    });

    it('does not cap series', () => {
      const d = getChartDefaults(12, false, { series: 8 });
      expect(d.maxSeries).toBe(Infinity);
      expect(d.visibleSeries).toBe(8);
    });

    it('sets no tickFormatter — desktop labels have room', () => {
      expect(getChartDefaults(12, false).xAxisProps.tickFormatter).toBeUndefined();
    });

    it('uses the tall height for tall charts', () => {
      expect(getChartDefaults(12, false, { tall: true }).height).toBe(380);
    });
  });

  describe('mobile', () => {
    it('is 208px tall', () => {
      expect(getChartDefaults(12, true).height).toBe(208);
      expect(getChartDefaults(12, true, { tall: true }).height).toBe(260);
    });

    it('never renders more than four x ticks', () => {
      for (const points of [1, 2, 3, 4, 5, 7, 8, 12, 13, 26, 52, 365]) {
        const interval = getChartDefaults(points, true).xAxisProps.interval as number;
        expect(typeof interval).toBe('number');
        const rendered = Math.ceil(points / (interval + 1));
        expect(rendered).toBeLessThanOrEqual(4);
      }
    });

    it('shows every tick when there are four or fewer points', () => {
      expect(getChartDefaults(4, true).xAxisProps.interval).toBe(0);
      expect(getChartDefaults(1, true).xAxisProps.interval).toBe(0);
    });

    it('survives a zero or negative point count', () => {
      expect(getChartDefaults(0, true).xAxisProps.interval).toBe(0);
      expect(getChartDefaults(-5, true).xAxisProps.interval).toBe(0);
      expect(getChartDefaults(NaN, true).xAxisProps.interval).toBe(0);
    });

    it('caps series at four and reports how many fit', () => {
      const d = getChartDefaults(12, true, { series: 8 });
      expect(d.maxSeries).toBe(4);
      expect(d.visibleSeries).toBe(4);
      expect(getChartDefaults(12, true, { series: 2 }).visibleSeries).toBe(2);
    });

    it('reports zero visible series when the caller passed no count', () => {
      expect(getChartDefaults(12, true).visibleSeries).toBe(0);
    });

    it('puts the legend under the plot', () => {
      const { legendProps } = getChartDefaults(12, true);
      expect(legendProps.verticalAlign).toBe('bottom');
      expect(legendProps.layout).toBe('horizontal');
    });

    it('truncates a long category tick and leaves a short one alone', () => {
      const fmt = getChartDefaults(12, true).xAxisProps.tickFormatter!;
      expect(fmt('Jan 12')).toBe('Jan 12');
      expect(fmt('Software Engineering')).toBe('Softwar…');
      expect(fmt(42)).toBe('42');
      expect(fmt(null)).toBe('');
    });
  });
});

describe('useChartDefaults', () => {
  const original = window.innerWidth;
  afterEach(() => setViewport(original));

  it('returns desktop geometry above the breakpoint', () => {
    setViewport(1280);
    const { result } = renderHook(() => useChartDefaults(12));
    expect(result.current.height).toBe(260);
    expect(result.current.maxSeries).toBe(Infinity);
  });

  it('returns phone geometry at 390px', () => {
    setViewport(390);
    const { result } = renderHook(() => useChartDefaults(12, { series: 9 }));
    expect(result.current.height).toBe(208);
    expect(result.current.visibleSeries).toBe(4);
  });

  it('follows the viewport across a resize', () => {
    setViewport(1280);
    const { result } = renderHook(() => useChartDefaults(12));
    expect(result.current.isMobile).toBe(false);

    act(() => {
      setViewport(390);
      window.dispatchEvent(new Event('resize'));
    });
    expect(result.current.isMobile).toBe(true);
    expect(result.current.height).toBe(208);
  });
});
