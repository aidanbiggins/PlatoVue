/**
 * MobileKpiGrid — two-up KPI tiles on a phone, the caller's grid on desktop.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MobileKpiGrid } from '../MobileKpiGrid';

const ORIGINAL_WIDTH = window.innerWidth;

function setViewport(width: number) {
  (window as any).innerWidth = width;
}

function tiles(n: number) {
  return Array.from({ length: n }, (_, i) => (
    <div key={i} data-testid="tile">{`Tile ${i + 1}`}</div>
  ));
}

function grid(container: HTMLElement) {
  return container.querySelector('.grid') as HTMLElement;
}

afterEach(() => setViewport(ORIGINAL_WIDTH));

describe('MobileKpiGrid — phone', () => {
  beforeEach(() => setViewport(390));

  it('is two columns', () => {
    const { container } = render(<MobileKpiGrid>{tiles(4)}</MobileKpiGrid>);
    expect(grid(container).className).toContain('grid-cols-2');
  });

  it('shows only the first four tiles by default', () => {
    render(<MobileKpiGrid>{tiles(7)}</MobileKpiGrid>);
    expect(screen.getAllByTestId('tile')).toHaveLength(4);
    expect(screen.getByText('Tile 4')).toBeTruthy();
    expect(screen.queryByText('Tile 5')).toBeNull();
  });

  it('honours mobileVisible', () => {
    render(<MobileKpiGrid mobileVisible={2}>{tiles(7)}</MobileKpiGrid>);
    expect(screen.getAllByTestId('tile')).toHaveLength(2);
  });

  it('reveals the rest behind a 44px "Show all N metrics" toggle', () => {
    render(<MobileKpiGrid>{tiles(7)}</MobileKpiGrid>);
    const toggle = screen.getByRole('button', { name: /show all 7 metrics/i });
    expect(toggle.className).toContain('min-h-[44px]');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(toggle);

    expect(screen.getAllByTestId('tile')).toHaveLength(7);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('button', { name: /show fewer metrics/i })).toBeTruthy();
  });

  it('has no toggle when everything already fits', () => {
    render(<MobileKpiGrid>{tiles(4)}</MobileKpiGrid>);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('gives an odd last tile the full width', () => {
    const { container } = render(<MobileKpiGrid mobileVisible={3}>{tiles(3)}</MobileKpiGrid>);
    const cells = grid(container).children;
    expect(cells).toHaveLength(3);
    expect((cells[0] as HTMLElement).className).not.toContain('col-span-2');
    expect((cells[2] as HTMLElement).className).toContain('col-span-2');
    expect((cells[2] as HTMLElement).className).toContain('md:col-span-1');
  });

  it('leaves an even tile count alone', () => {
    const { container } = render(<MobileKpiGrid>{tiles(4)}</MobileKpiGrid>);
    for (const cell of Array.from(grid(container).children)) {
      expect((cell as HTMLElement).className || '').not.toContain('col-span-2');
    }
  });

  it('re-checks the odd tile after the rest are revealed', () => {
    const { container } = render(<MobileKpiGrid>{tiles(5)}</MobileKpiGrid>);
    // 4 visible = even, no full-width tile
    expect(grid(container).querySelector('.col-span-2')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /show all 5 metrics/i }));
    // 5 visible = odd, the last one spans
    expect(grid(container).querySelector('.col-span-2')).not.toBeNull();
  });

  it('declares no width wider than a 360px viewport', () => {
    const { container } = render(<MobileKpiGrid>{tiles(7)}</MobileKpiGrid>);
    expect(container.innerHTML).not.toMatch(/min-w-\[(\d{3,})px\]/);
    expect(container.innerHTML).not.toMatch(/\bw-\[(\d{3,})px\]/);
  });
});

describe('MobileKpiGrid — desktop', () => {
  beforeEach(() => setViewport(1280));

  it('renders every tile with no toggle', () => {
    render(<MobileKpiGrid desktopCols="md:grid-cols-4 xl:grid-cols-7">{tiles(7)}</MobileKpiGrid>);
    expect(screen.getAllByTestId('tile')).toHaveLength(7);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('passes the caller\'s column template through', () => {
    const { container } = render(
      <MobileKpiGrid desktopCols="md:grid-cols-4 xl:grid-cols-7">{tiles(7)}</MobileKpiGrid>
    );
    expect(grid(container).className).toContain('md:grid-cols-4');
    expect(grid(container).className).toContain('xl:grid-cols-7');
  });

  it('never spans a tile on desktop', () => {
    const { container } = render(<MobileKpiGrid>{tiles(5)}</MobileKpiGrid>);
    expect(grid(container).querySelector('.col-span-2')).toBeNull();
  });
});
