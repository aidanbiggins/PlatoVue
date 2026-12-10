import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { SortableHeaderV2 } from '../SortableHeaderV2';

const originalResizeObserver = global.ResizeObserver;
beforeEach(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterEach(() => { global.ResizeObserver = originalResizeObserver; });

// Wrap <th> in required table structure for valid DOM
function renderHeader(props: Partial<React.ComponentProps<typeof SortableHeaderV2>> = {}) {
  const defaults: React.ComponentProps<typeof SortableHeaderV2> = {
    column: 'name',
    label: 'Name',
    sortColumn: '',
    sortDirection: 'desc',
    onSort: jest.fn(),
    ...props,
  };
  return render(
    <table>
      <thead>
        <tr>
          <SortableHeaderV2 {...defaults} />
        </tr>
      </thead>
    </table>
  );
}

describe('SortableHeaderV2', () => {
  it('uses the shared glass tooltip on focus instead of the browser title popup', async () => {
    renderHeader({ title: 'Full definition of this column' });
    const header = screen.getByRole('columnheader');
    expect(header.hasAttribute('title')).toBe(false);
    fireEvent.focus(header);
    expect((await screen.findByRole('tooltip')).textContent).toBe('Full definition of this column');
  });

  it('makes an unsortable column definition keyboard reachable without making it sortable', () => {
    const onSort = jest.fn();
    renderHeader({ sortable: false, title: 'Column definition', onSort });
    const header = screen.getByRole('columnheader');
    expect(header.getAttribute('tabindex')).toBe('0');
    fireEvent.keyDown(header, { key: 'Enter' });
    expect(onSort).not.toHaveBeenCalled();
  });

  // ── Rendering ──────────────────────────────────────────

  it('renders the label text', () => {
    renderHeader({ label: 'Age' });
    expect(screen.getByText('Age')).toBeTruthy();
  });

  it('renders as a <th> element', () => {
    const { container } = renderHeader({ label: 'Title' });
    expect(container.querySelector('th')).toBeTruthy();
  });

  // ── Sort Icons ─────────────────────────────────────────

  it('shows no icon when inactive and sortable', () => {
    const { container } = renderHeader({ column: 'name', sortColumn: 'other' });
    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(0);
  });

  it('shows chevron icon when active and desc', () => {
    const { container } = renderHeader({
      column: 'name',
      sortColumn: 'name',
      sortDirection: 'desc',
    });
    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(1);
  });

  it('shows chevron icon when active and asc', () => {
    const { container } = renderHeader({
      column: 'name',
      sortColumn: 'name',
      sortDirection: 'asc',
    });
    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(1);
  });

  it('shows no icon when sortable is false', () => {
    const { container } = renderHeader({ sortable: false });
    const svgs = container.querySelectorAll('svg');
    expect(svgs).toHaveLength(0);
  });

  // ── Active Highlight ───────────────────────────────────

  it('sets the active sort column in the foreground ink', () => {
    const { container } = renderHeader({ column: 'name', sortColumn: 'name' });
    const th = container.querySelector('th')!;
    expect(th.className).toContain('text-foreground');
  });

  it('applies text-muted-foreground class when column is not active sort', () => {
    const { container } = renderHeader({ column: 'name', sortColumn: 'other' });
    const th = container.querySelector('th')!;
    expect(th.className).toContain('text-muted-foreground');
  });

  // ── Click Behavior ─────────────────────────────────────

  it('calls onSort with column key when clicked', () => {
    const onSort = jest.fn();
    const { container } = renderHeader({ column: 'age', onSort });
    fireEvent.click(container.querySelector('th')!);
    expect(onSort).toHaveBeenCalledWith('age');
  });

  it('does not call onSort when sortable is false', () => {
    const onSort = jest.fn();
    const { container } = renderHeader({ column: 'age', sortable: false, onSort });
    fireEvent.click(container.querySelector('th')!);
    expect(onSort).not.toHaveBeenCalled();
  });

  // ── Keyboard ───────────────────────────────────────────

  it('calls onSort on Enter keypress', () => {
    const onSort = jest.fn();
    const { container } = renderHeader({ column: 'age', onSort });
    fireEvent.keyDown(container.querySelector('th')!, { key: 'Enter' });
    expect(onSort).toHaveBeenCalledWith('age');
  });

  it('calls onSort on Space keypress', () => {
    const onSort = jest.fn();
    const { container } = renderHeader({ column: 'age', onSort });
    fireEvent.keyDown(container.querySelector('th')!, { key: ' ' });
    expect(onSort).toHaveBeenCalledWith('age');
  });

  it('does not call onSort on other keys', () => {
    const onSort = jest.fn();
    const { container } = renderHeader({ column: 'age', onSort });
    fireEvent.keyDown(container.querySelector('th')!, { key: 'Tab' });
    expect(onSort).not.toHaveBeenCalled();
  });

  it('has tabIndex=0 when sortable', () => {
    const { container } = renderHeader({ sortable: true });
    const th = container.querySelector('th')!;
    expect(th.getAttribute('tabindex')).toBe('0');
  });

  it('has no tabIndex when not sortable', () => {
    const { container } = renderHeader({ sortable: false });
    const th = container.querySelector('th')!;
    expect(th.hasAttribute('tabindex')).toBe(false);
  });

  // ── Aria ───────────────────────────────────────────────

  it('sets aria-sort=descending on active desc column', () => {
    const { container } = renderHeader({ column: 'name', sortColumn: 'name', sortDirection: 'desc' });
    expect(container.querySelector('th')!.getAttribute('aria-sort')).toBe('descending');
  });

  it('sets aria-sort=ascending on active asc column', () => {
    const { container } = renderHeader({ column: 'name', sortColumn: 'name', sortDirection: 'asc' });
    expect(container.querySelector('th')!.getAttribute('aria-sort')).toBe('ascending');
  });

  it('sets aria-sort=none on inactive sortable column', () => {
    const { container } = renderHeader({ column: 'name', sortColumn: 'other' });
    expect(container.querySelector('th')!.getAttribute('aria-sort')).toBe('none');
  });

  it('generates appropriate aria-label for active column', () => {
    const { container } = renderHeader({ column: 'name', sortColumn: 'name', sortDirection: 'desc' });
    expect(container.querySelector('th')!.getAttribute('aria-label')).toBe('Name, sorted descending');
  });

  it('generates appropriate aria-label for inactive sortable column', () => {
    const { container } = renderHeader({ column: 'name', sortColumn: 'other' });
    expect(container.querySelector('th')!.getAttribute('aria-label')).toBe('Name, sortable');
  });

  it('uses custom aria-label when provided', () => {
    const { container } = renderHeader({ column: 'name', 'aria-label': 'Custom label' });
    expect(container.querySelector('th')!.getAttribute('aria-label')).toBe('Custom label');
  });

  // ── Alignment ──────────────────────────────────────────

  it('applies text-right for align="right"', () => {
    const { container } = renderHeader({ align: 'right' });
    expect(container.querySelector('th')!.className).toContain('text-right');
  });

  it('applies text-center for align="center"', () => {
    const { container } = renderHeader({ align: 'center' });
    expect(container.querySelector('th')!.className).toContain('text-center');
  });

  it('applies text-left by default', () => {
    const { container } = renderHeader();
    expect(container.querySelector('th')!.className).toContain('text-left');
  });

  // ── Standard Classes ───────────────────────────────────

  it('applies standard header classes', () => {
    const { container } = renderHeader();
    const cls = container.querySelector('th')!.className;
    expect(cls).toContain('px-4');
    expect(cls).toContain('py-3');
    expect(cls).toContain('text-xs');
    expect(cls).toContain('font-medium');
    // Sentence case, as Untitled UI sets headers: no forced capitals or tracking.
    expect(cls).not.toContain('uppercase');
    expect(cls).not.toContain('tracking-wider');
  });

  // ── Density ────────────────────────────────────────────

  it('uses the page spacing and a 44px hit area at the default density', () => {
    const { container } = renderHeader();
    const cls = container.querySelector('th')!.className;
    expect(cls).toContain('px-4');
    expect(cls).toContain('py-3');
    expect(cls).toContain('text-xs');
    expect(cls).toContain('min-h-[44px]');
  });

  it('tightens to the overlay spacing and a 36px hit area when density="compact"', () => {
    const { container } = renderHeader({ density: 'compact' });
    const cls = container.querySelector('th')!.className;
    expect(cls).toContain('px-2');
    expect(cls).toContain('py-1.5');
    expect(cls).toContain('text-caption');
    expect(cls).not.toContain('text-xs');
    expect(cls).toContain('min-h-[36px]');
  });

  it('gives a non-sortable header no hit area (it is not a target)', () => {
    const { container } = renderHeader({ sortable: false });
    expect(container.querySelector('th')!.className).not.toContain('min-h-[44px]');
  });

  // ── Focus ──────────────────────────────────────────────

  it('shows a focus-visible ring on a sortable header', () => {
    const { container } = renderHeader({ sortable: true });
    const cls = container.querySelector('th')!.className;
    expect(cls).toContain('focus-visible:ring-2');
    expect(cls).toContain('focus-visible:ring-ring/50');
    expect(cls).toContain('outline-none');
  });

  it('does not add a focus ring to a non-sortable header', () => {
    const { container } = renderHeader({ sortable: false });
    expect(container.querySelector('th')!.className).not.toContain('focus-visible:ring-2');
  });

  it('applies cursor-pointer when sortable', () => {
    const { container } = renderHeader({ sortable: true });
    expect(container.querySelector('th')!.className).toContain('cursor-pointer');
  });

  it('does not apply cursor-pointer when not sortable', () => {
    const { container } = renderHeader({ sortable: false });
    expect(container.querySelector('th')!.className).not.toContain('cursor-pointer');
  });
});
