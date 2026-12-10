import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { DataTableV2, DataTableColumn } from '../DataTableV2';

// ── Test Data ────────────────────────────────────────────

interface Row {
  id: string;
  name: string;
  age: number;
  score: number | null;
}

const COLUMNS: DataTableColumn<Row>[] = [
  { key: 'name', header: 'Name', sortable: true },
  { key: 'age', header: 'Age', sortable: true, align: 'right' },
  { key: 'score', header: 'Score', align: 'right' },
];

const DATA: Row[] = [
  { id: '1', name: 'Alice', age: 30, score: 95 },
  { id: '2', name: 'Bob', age: 25, score: 88 },
  { id: '3', name: 'Charlie', age: 35, score: null },
];

function renderTable(props: Partial<React.ComponentProps<typeof DataTableV2<Row>>> = {}) {
  const defaults: React.ComponentProps<typeof DataTableV2<Row>> = {
    columns: COLUMNS,
    data: DATA,
    keyExtractor: (r) => r.id,
    ...props,
  };
  return render(<DataTableV2 {...defaults} />);
}

// ── Mock LogoSpinner ─────────────────────────────────────

jest.mock('../../../common/LogoSpinner', () => ({
  LogoSpinner: ({ size }: { size?: number }) => (
    <div data-testid="logo-spinner" data-size={size}>Loading...</div>
  ),
}));

describe('DataTableV2', () => {
  it('honors declared widths for sortable as well as plain columns', () => {
    render(<DataTableV2 columns={[
      { key: 'name', header: 'Name', sortable: true, width: '60%' },
      { key: 'age', header: 'Age', width: '40%' },
    ]} data={[]} keyExtractor={() => 'row'} onSort={() => {}} />);
    expect(screen.getByRole('columnheader', { name: /Name/ }).style.width).toBe('60%');
    expect(screen.getByRole('columnheader', { name: 'Age' }).style.width).toBe('40%');
  });
  // ── Basic Rendering ────────────────────────────────────

  it('renders column headers', () => {
    renderTable();
    expect(screen.getByText('Name')).toBeTruthy();
    expect(screen.getByText('Age')).toBeTruthy();
    expect(screen.getByText('Score')).toBeTruthy();
  });

  it('renders data rows', () => {
    renderTable();
    expect(screen.getByText('Alice')).toBeTruthy();
    expect(screen.getByText('Bob')).toBeTruthy();
    expect(screen.getByText('Charlie')).toBeTruthy();
  });

  it('renders numeric values', () => {
    renderTable();
    expect(screen.getByText('30')).toBeTruthy();
    expect(screen.getByText('25')).toBeTruthy();
  });

  it('renders null values as em-dash', () => {
    renderTable();
    const cells = screen.getAllByText('—');
    expect(cells.length).toBeGreaterThanOrEqual(1);
  });

  // ── Hidden Columns ────────────────────────────────────

  it('hides columns when hidden=true', () => {
    const columns: DataTableColumn<Row>[] = [
      { key: 'name', header: 'Name' },
      { key: 'age', header: 'Age', hidden: true },
    ];
    renderTable({ columns });
    expect(screen.getByText('Name')).toBeTruthy();
    expect(screen.queryByText('Age')).toBeNull();
  });

  // ── Empty State ────────────────────────────────────────

  it('shows default empty state when data is empty', () => {
    renderTable({ data: [] });
    expect(screen.getByText('No data available')).toBeTruthy();
  });

  it('renders the default empty state as a heading plus one sentence', () => {
    renderTable({ data: [] });
    const heading = screen.getByRole('heading', { name: 'No data available' });
    expect(heading.tagName).toBe('H3');
    expect(heading.className).toContain('text-sm');
    expect(
      screen.getByText('Nothing matches the current filters and date range.')
    ).toBeTruthy();
  });

  it('shows custom empty state', () => {
    renderTable({
      data: [],
      emptyState: <div>Nothing here</div>,
    });
    expect(screen.getByText('Nothing here')).toBeTruthy();
  });

  // ── Loading State ──────────────────────────────────────

  it('shows loading spinner when loading=true', () => {
    renderTable({ loading: true });
    expect(screen.getByTestId('logo-spinner')).toBeTruthy();
  });

  it('does not show data rows when loading', () => {
    renderTable({ loading: true });
    expect(screen.queryByText('Alice')).toBeNull();
  });

  // ── Sorting ────────────────────────────────────────────

  it('renders sort icon only on active sortable column', () => {
    const { container } = renderTable({
      sortColumn: 'name',
      sortDirection: 'desc',
      onSort: jest.fn(),
    });
    // Only the active column (Name) gets a chevron; inactive (Age) gets none
    const svgs = container.querySelectorAll('thead svg');
    expect(svgs.length).toBe(1);
  });

  it('does not render sort icons on non-sortable columns', () => {
    const { container } = renderTable({ onSort: jest.fn() });
    // Score column is not sortable — its <th> should have no SVG
    const ths = container.querySelectorAll('thead th');
    const scoreTh = Array.from(ths).find(th => th.textContent?.includes('Score'));
    expect(scoreTh?.querySelector('svg')).toBeNull();
  });

  it('calls onSort when sortable header is clicked', () => {
    const onSort = jest.fn();
    renderTable({
      sortColumn: '',
      sortDirection: 'desc',
      onSort,
    });
    fireEvent.click(screen.getByText('Name'));
    expect(onSort).toHaveBeenCalledWith('name', 'desc');
  });

  it('toggles sort direction when same column clicked', () => {
    const onSort = jest.fn();
    renderTable({
      sortColumn: 'name',
      sortDirection: 'desc',
      onSort,
    });
    fireEvent.click(screen.getByText('Name'));
    expect(onSort).toHaveBeenCalledWith('name', 'asc');
  });

  // ── Row Click ──────────────────────────────────────────

  it('calls onRowClick with item when row clicked', () => {
    const onRowClick = jest.fn();
    renderTable({ onRowClick });
    fireEvent.click(screen.getByText('Alice'));
    expect(onRowClick).toHaveBeenCalledWith(DATA[0]);
  });

  it('applies cursor-pointer to rows when onRowClick is set', () => {
    renderTable({ onRowClick: jest.fn() });
    const row = screen.getByText('Alice').closest('tr');
    expect(row?.className).toContain('cursor-pointer');
  });

  // ── Selection ──────────────────────────────────────────

  it('renders checkboxes when selectable', () => {
    renderTable({
      selectable: true,
      selectedKeys: new Set(),
      onSelectionChange: jest.fn(),
    });
    // Header checkbox + 3 row checkboxes = 4
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(4);
  });

  it('does not render checkboxes when not selectable', () => {
    renderTable();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });

  // ── Toolbar: Search ────────────────────────────────────

  it('renders search input when toolbar.search is provided', () => {
    renderTable({
      toolbar: {
        search: {
          value: '',
          onChange: jest.fn(),
          placeholder: 'Find a row...',
        },
      },
    });
    expect(screen.getByPlaceholderText('Find a row...')).toBeTruthy();
  });

  it('calls search onChange when typing', () => {
    const onChange = jest.fn();
    renderTable({
      toolbar: {
        search: { value: '', onChange, placeholder: 'Search' },
      },
    });
    fireEvent.change(screen.getByPlaceholderText('Search'), {
      target: { value: 'test' },
    });
    expect(onChange).toHaveBeenCalledWith('test');
  });

  // ── Toolbar: Export ────────────────────────────────────

  it('renders export button when toolbar.export is provided', () => {
    renderTable({
      toolbar: {
        export: { onExport: jest.fn() },
      },
    });
    expect(screen.getByText('Export CSV')).toBeTruthy();
  });

  it('calls onExport when export button clicked', () => {
    const onExport = jest.fn();
    renderTable({
      toolbar: { export: { onExport } },
    });
    fireEvent.click(screen.getByText('Export CSV'));
    expect(onExport).toHaveBeenCalledTimes(1);
  });

  it('renders custom export label', () => {
    renderTable({
      toolbar: { export: { onExport: jest.fn(), label: 'Download All' } },
    });
    expect(screen.getByText('Download All')).toBeTruthy();
  });

  // ── Toolbar: Extra ────────────────────────────────────

  it('renders extra toolbar content', () => {
    renderTable({
      toolbar: { extra: <button>Custom</button> },
    });
    expect(screen.getByText('Custom')).toBeTruthy();
  });

  // ── Pagination ─────────────────────────────────────────

  it('renders pagination when provided', () => {
    renderTable({
      pagination: {
        page: 0,
        pageSize: 2,
        totalItems: 5,
        onPageChange: jest.fn(),
      },
    });
    expect(screen.getByText(/1–2 of 5/)).toBeTruthy();
    expect(screen.getByText('1 / 3')).toBeTruthy();
  });

  it('disables previous button on first page', () => {
    renderTable({
      pagination: {
        page: 0,
        pageSize: 2,
        totalItems: 5,
        onPageChange: jest.fn(),
      },
    });
    const prevBtn = screen.getByLabelText('Previous page');
    expect(prevBtn.hasAttribute('disabled')).toBe(true);
  });

  it('disables next button on last page', () => {
    renderTable({
      pagination: {
        page: 2,
        pageSize: 2,
        totalItems: 5,
        onPageChange: jest.fn(),
      },
    });
    const nextBtn = screen.getByLabelText('Next page');
    expect(nextBtn.hasAttribute('disabled')).toBe(true);
  });

  it('calls onPageChange when next is clicked', () => {
    const onPageChange = jest.fn();
    renderTable({
      pagination: {
        page: 0,
        pageSize: 2,
        totalItems: 5,
        onPageChange,
      },
    });
    fireEvent.click(screen.getByLabelText('Next page'));
    expect(onPageChange).toHaveBeenCalledWith(1);
  });

  it('calls onPageChange when previous is clicked', () => {
    const onPageChange = jest.fn();
    renderTable({
      pagination: {
        page: 1,
        pageSize: 2,
        totalItems: 5,
        onPageChange,
      },
    });
    fireEvent.click(screen.getByLabelText('Previous page'));
    expect(onPageChange).toHaveBeenCalledWith(0);
  });

  it('hides pagination when totalPages <= 1', () => {
    renderTable({
      pagination: {
        page: 0,
        pageSize: 10,
        totalItems: 3,
        onPageChange: jest.fn(),
      },
    });
    expect(screen.queryByLabelText('Previous page')).toBeNull();
  });

  // ── Caption ────────────────────────────────────────────

  it('renders sr-only caption when provided', () => {
    const { container } = renderTable({ caption: 'Recruiter data' });
    const caption = container.querySelector('caption');
    expect(caption).toBeTruthy();
    expect(caption?.textContent).toBe('Recruiter data');
    expect(caption?.className).toContain('sr-only');
  });

  // ── Custom Render ──────────────────────────────────────

  it('uses custom render function for cells', () => {
    const columns: DataTableColumn<Row>[] = [
      {
        key: 'name',
        header: 'Name',
        render: (item) => <strong data-testid={`custom-${item.id}`}>{item.name}!</strong>,
      },
    ];
    renderTable({ columns });
    expect(screen.getByTestId('custom-1')).toBeTruthy();
    expect(screen.getByTestId('custom-1').textContent).toBe('Alice!');
  });

  // ── Density ────────────────────────────────────────────
  //
  // Overlays hold the same tables as a full page, in a fraction of the width.
  // `density="compact"` tightens the cells so a drawer's table does not dwarf
  // the prose around it; the default page spacing must stay exactly as it was.

  it('uses the full page spacing by default', () => {
    const { container } = renderTable({ onSort: jest.fn(), sortColumn: 'age' });

    const cell = container.querySelector('tbody td') as HTMLElement;
    expect(cell.className).toContain('px-4');
    expect(cell.className).toContain('py-3');
    expect(cell.className).not.toContain('text-xs');

    // Non-sortable header keeps the page header scale.
    const plainHeader = screen.getByText('Score').closest('th') as HTMLElement;
    expect(plainHeader.className).toContain('px-4');
    expect(plainHeader.className).toContain('py-3');
    expect(plainHeader.className).toContain('text-xs');

    // A sortable header gets the same spacing through its own density prop —
    // no `!` overrides anywhere.
    const sortableHeader = screen.getByText('Name').closest('th') as HTMLElement;
    expect(sortableHeader.className).not.toContain('!');
    expect(sortableHeader.className).toContain('px-4');
    expect(sortableHeader.className).toContain('py-3');
    expect(sortableHeader.className).toContain('text-xs');
    expect(sortableHeader.className).toContain('min-h-[44px]');
  });

  it('tightens cells and headers with density="compact"', () => {
    const { container } = renderTable({
      density: 'compact',
      onSort: jest.fn(),
      sortColumn: 'age',
    });

    const cell = container.querySelector('tbody td') as HTMLElement;
    expect(cell.className).toContain('px-2');
    expect(cell.className).toContain('py-1.5');
    expect(cell.className).toContain('text-xs');
    expect(cell.className).not.toContain('px-4');

    const plainHeader = screen.getByText('Score').closest('th') as HTMLElement;
    expect(plainHeader.className).toContain('px-2');
    expect(plainHeader.className).toContain('py-1.5');
    expect(plainHeader.className).toContain('text-caption');
    expect(plainHeader.className).not.toContain('text-xs');

    // The sortable header takes the same `density`, so it needs no `!` override.
    const sortableHeader = screen.getByText('Name').closest('th') as HTMLElement;
    expect(sortableHeader.className).not.toContain('!');
    expect(sortableHeader.className).toContain('px-2');
    expect(sortableHeader.className).toContain('py-1.5');
    expect(sortableHeader.className).toContain('text-caption');
    expect(sortableHeader.className).not.toContain('text-xs');
    expect(sortableHeader.className).toContain('min-h-[36px]');
  });

  it('tightens the selection column too', () => {
    const { container } = renderTable({ density: 'compact', selectable: true });

    const selectHeader = container.querySelector('thead th') as HTMLElement;
    expect(selectHeader.className).toContain('px-2');
    expect(selectHeader.className).toContain('py-1.5');

    const selectCell = container.querySelector('tbody td') as HTMLElement;
    expect(selectCell.className).toContain('px-2');
    expect(selectCell.className).toContain('py-1.5');
  });
});

describe('DataTableV2 opt-in pinning', () => {
  it('leaves every header, cell and the wrapper as before when neither prop is set', () => {
    const { container } = renderTable({ onSort: () => {} });
    for (const th of Array.from(container.querySelectorAll('th'))) expect(th.className).not.toMatch(/sticky/);
    for (const td of Array.from(container.querySelectorAll('td'))) expect(td.className).not.toMatch(/sticky/);
    expect(container.querySelector('[role="group"]')!.className).toContain('overflow-x-auto');
    expect(container.querySelector('tbody tr')!.className).not.toMatch(/\bgroup\b/);
  });

  it('stickyHeader pins every header cell and clips instead of scrolling sideways', () => {
    const { container } = renderTable({ stickyHeader: true, onSort: () => {} });
    const headers = Array.from(container.querySelectorAll('thead th'));
    expect(headers).toHaveLength(3);
    for (const th of headers) {
      expect(th.className).toMatch(/\bsticky\b/);
      expect(th.className).toMatch(/\btop-0\b/);
      // At rest nothing slides under it, so it keeps today's translucent band.
      expect(th.className).not.toMatch(/\bbg-background\b/);
    }
    const wrapper = container.querySelector('[role="group"]')!;
    expect(wrapper.className).toContain('overflow-x-clip');
    expect(wrapper.className).not.toContain('overflow-x-auto');
    // Body cells do not move.
    for (const td of Array.from(container.querySelectorAll('td'))) expect(td.className).not.toMatch(/sticky/);
  });

  it('stickyHeader turns the band opaque only while rows scroll under it', () => {
    const { container } = renderTable({ stickyHeader: true, onSort: () => {} });
    const table = container.querySelector('table')!;
    const th = container.querySelector('thead th')!;
    const rect = (top: number) => ({ top, bottom: top + 10, left: 0, right: 0, width: 0, height: 10, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
    jest.spyOn(table, 'getBoundingClientRect').mockReturnValue(rect(-200));
    jest.spyOn(th, 'getBoundingClientRect').mockReturnValue(rect(0));
    act(() => { document.dispatchEvent(new Event('scroll')); });
    for (const th of Array.from(container.querySelectorAll('thead th'))) expect(th.className).toMatch(/\bbg-background\b/);
    // Back at rest, the band is translucent again.
    jest.spyOn(table, 'getBoundingClientRect').mockReturnValue(rect(0));
    act(() => { document.dispatchEvent(new Event('scroll')); });
    for (const th of Array.from(container.querySelectorAll('thead th'))) expect(th.className).not.toMatch(/\bbg-background\b/);
  });

  it('stickyHeader keeps a too-wide table scrolling sideways', () => {
    const scrollWidth = jest.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(800);
    const clientWidth = jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600);
    try {
      const { container } = renderTable({ stickyHeader: true, onSort: () => {} });
      const wrapper = container.querySelector('[role="group"]')!;
      expect(wrapper.className).toContain('overflow-x-auto');
      expect(wrapper.className).not.toContain('overflow-x-clip');
    } finally {
      scrollWidth.mockRestore();
      clientWidth.mockRestore();
    }
  });

  it('stickyHeaderTop moves where the pinned header stops', () => {
    const { container } = renderTable({ stickyHeader: true, stickyHeaderTop: '-top-5 md:-top-6', onSort: () => {} });
    for (const th of Array.from(container.querySelectorAll('thead th'))) {
      expect(th.className).toContain('-top-5 md:-top-6');
      expect(th.className).not.toMatch(/(^|\s)top-0\b/);
    }
  });

  it('stickyHeader pins the select-all header too', () => {
    const { container } = renderTable({ stickyHeader: true, selectable: true, onSelectionChange: () => {} });
    expect(container.querySelector('thead th')!.className).toMatch(/sticky top-0/);
  });

  it('stickyFirstColumn pins only the first visible column, keeps the row tints and the scroll wrapper', () => {
    const { container } = renderTable({
      stickyFirstColumn: true,
      columns: [{ key: 'hidden', header: 'Hidden', hidden: true }, ...COLUMNS],
      onSort: () => {},
      selectedKeys: new Set(['2']),
    });
    const headers = Array.from(container.querySelectorAll('thead th'));
    expect(headers[0].textContent).toContain('Name');
    expect(headers[0].className).toMatch(/sticky left-0/);
    expect(headers[0].className).toMatch(/\bbg-background\b/);
    expect(headers[1].className).not.toMatch(/sticky/);
    // At rest (nothing scrolled under it) the pinned column draws no separator.
    expect(headers[0].className).not.toContain('border-r');

    const rows = Array.from(container.querySelectorAll('tbody tr'));
    for (const row of rows) {
      expect(row.className).toMatch(/\bgroup\b/);
      const [first, second] = Array.from(row.querySelectorAll('td'));
      expect(first.className).toMatch(/sticky left-0/);
      expect(first.className).toMatch(/\bbg-background\b/);
      expect(second.className).not.toMatch(/sticky/);
    }
    // Hover tint is repainted over the opaque pinned cell; a selected row's tint is too.
    expect(rows[0].querySelector('td')!.className).toContain('group-hover:after:bg-muted/30');
    expect(rows[1].querySelector('td')!.className).toContain('after:bg-accent/10');
    // Sideways scrolling still works.
    expect(container.querySelector('[role="group"]')!.className).toContain('overflow-x-auto');
  });

  it('stickyFirstColumn is ignored on a selectable table', () => {
    const { container } = renderTable({ stickyFirstColumn: true, selectable: true, onSelectionChange: () => {} });
    for (const td of Array.from(container.querySelectorAll('td'))) expect(td.className).not.toMatch(/sticky/);
  });
});
