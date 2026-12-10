/**
 * The loading stage shows only real counts: rows received, the database's own
 * estimate labelled "about", and each table's exact total when it finishes.
 */
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { DataLoadingScreen, Odometer } from '../DataLoadingScreen';
import type { LoadingProgress } from '../../../../types';

function progress(overrides: Partial<LoadingProgress> = {}): LoadingProgress {
  return {
    phase: 'fetching',
    startedAt: Date.now() - 12_000,
    tables: {
      requisitions: { rows: 1000, estimate: 990, done: true },
      users: { rows: 2000, estimate: null, done: true },
      candidates: { rows: 20_000, estimate: 65_000, done: false },
      events: { rows: 30_000, estimate: 200_000, done: false },
    },
    ...overrides,
  };
}

beforeAll(() => {
  // Reduced motion: counters show their targets at once, so assertions read exact values.
  window.matchMedia = ((query: string) => ({ matches: query.includes('reduce'), media: query, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, onchange: null, dispatchEvent: () => false })) as any;
});

describe('DataLoadingScreen', () => {
  it('announces the total rows received and names the phase', () => {
    render(<DataLoadingScreen progress={progress()} statusText="Loading candidates and events" />);
    expect(screen.getByText('53,000 rows received')).toBeTruthy();
    expect(document.getElementById('load-title')?.textContent).toBe('Pulling your hiring history');
    expect(screen.getByRole('status').textContent).toBe('Loading candidates and events');
  });

  it('shows each table with its count, a check when done, and "about" only for estimates', () => {
    render(<DataLoadingScreen progress={progress()} statusText={null} />);
    const lanes = screen.getAllByTestId('load-lane');
    expect(lanes).toHaveLength(4);
    expect(lanes[0].textContent).toContain('1,000');
    expect(lanes[0].querySelector('[aria-label="loaded"]')).toBeTruthy();
    expect(lanes[2].textContent).toContain('20,000');
    expect(lanes[2].textContent).toContain('of about 65,000');
    expect(lanes[2].querySelector('[aria-label="loaded"]')).toBeNull();
    expect(lanes[1].textContent).not.toContain('about');
  });

  it('gives an overall "about" total only when every table has a count or an estimate', () => {
    const { rerender } = render(<DataLoadingScreen progress={progress()} statusText={null} />);
    // 1,000 + 2,000 (exact) + 65,000 + 200,000 (estimates)
    expect(screen.getByText(/of about 268,000/)).toBeTruthy();
    rerender(<DataLoadingScreen progress={progress({ tables: { ...progress().tables, events: { rows: 30_000, estimate: null, done: false } } })} statusText={null} />);
    expect(screen.queryByText(/of about 2\d\d,\d{3} ·/)).toBeNull();
  });

  it('says what processing is doing, with the real counts', () => {
    jest.useFakeTimers();
    render(<DataLoadingScreen progress={progress({ phase: 'processing', tables: { ...progress().tables, events: { rows: 215_000, estimate: 200_000, done: true } } })} statusText={null} />);
    expect(document.getElementById('load-title')?.textContent).toBe('Assembling your Command Center');
    expect(screen.getByText('Stitching 215,000 pipeline events to their applications')).toBeTruthy();
    act(() => { jest.advanceTimersByTime(2600); });
    expect(screen.getByText('Mapping 20,000 candidates onto your funnel stages')).toBeTruthy();
    jest.useRealTimers();
  });

  it('drops an estimate the real count has already passed', () => {
    render(<DataLoadingScreen progress={progress({ tables: { ...progress().tables, events: { rows: 90_000, estimate: 63_000, done: false } } })} statusText={null} />);
    const events = screen.getAllByTestId('load-lane')[3];
    expect(events.textContent).toContain('90,000');
    expect(events.textContent).not.toContain('about');
    expect(screen.queryByText(/of about \d[\d,]* ·/)).toBeNull();
  });

  it('counts a saved copy as rows from last visit, opened from this browser', () => {
    const tables = {
      requisitions: { rows: 1000, estimate: null, done: true },
      users: { rows: 500, estimate: null, done: true },
      candidates: { rows: 50_000, estimate: null, done: true },
      events: { rows: 200_000, estimate: null, done: true },
    };
    render(<DataLoadingScreen progress={progress({ phase: 'cache', fromSaved: true, tables })} statusText={null} />);
    expect(screen.getByText('251,500 rows received')).toBeTruthy();
    expect(screen.getByText('rows from last visit')).toBeTruthy();
    expect(screen.getByText('Opened from this browser')).toBeTruthy();
    expect(screen.queryByText('rows pulled')).toBeNull();
  });

  it('renders before any progress arrives', () => {
    render(<DataLoadingScreen progress={null} statusText={null} />);
    expect(document.getElementById('load-title')?.textContent).toBe('Connecting to your workspace');
    expect(screen.getByText('0 rows received')).toBeTruthy();
  });
});

describe('Odometer', () => {
  it('rolls each digit column to its value and keeps separators', () => {
    const { container } = render(<Odometer value={1234.6} />);
    const strips = container.querySelectorAll('.pv-odo-strip');
    expect(strips).toHaveLength(4);
    expect((strips[0] as HTMLElement).style.transform).toBe('translateY(-1em)');
    expect((strips[3] as HTMLElement).style.transform).toBe('translateY(-5em)');
    expect(container.querySelector('.pv-odo-sep')?.textContent).toBe(',');
  });
});
