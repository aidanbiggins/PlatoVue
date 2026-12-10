/**
 * DataTableV2 `mobileCards` — rows become cards below `md`.
 *
 * The contract these lock down:
 *   - desktop is untouched (a real <table>, every column, no cards)
 *   - a phone gets one card per row with the face columns and a "More"
 *     disclosure for the rest
 *   - row click, selection, pagination and the empty/loading states survive
 *   - nothing in the card layout is wider than a 360px viewport
 */

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { DataTableV2, DataTableColumn, DataTableMobileCards } from '../DataTableV2';

jest.mock('../../../common/LogoSpinner', () => ({
  LogoSpinner: ({ size }: { size?: number }) => (
    <div data-testid="logo-spinner" data-size={size}>Loading...</div>
  ),
}));

interface Row {
  id: string;
  name: string;
  team: string;
  status: string;
  open: number;
  hires: number;
  ttf: number;
  aging: number;
}

const COLUMNS: DataTableColumn<Row>[] = [
  { key: 'name', header: 'Recruiter', sortable: true },
  { key: 'team', header: 'Team' },
  { key: 'status', header: 'Status' },
  { key: 'open', header: 'Open reqs', sortable: true, align: 'right' },
  { key: 'hires', header: 'Hires', sortable: true, align: 'right' },
  { key: 'ttf', header: 'Time to fill', align: 'right' },
  { key: 'aging', header: 'Aging reqs', align: 'right' },
];

const DATA: Row[] = [
  { id: '1', name: 'Alice', team: 'EMEA', status: 'Over capacity', open: 12, hires: 3, ttf: 41, aging: 2 },
  { id: '2', name: 'Bob', team: 'AMER', status: 'Healthy', open: 7, hires: 5, ttf: 33, aging: 0 },
];

const MOBILE_CARDS: DataTableMobileCards = {
  titleKey: 'name',
  subtitleKey: 'team',
  badgeKey: 'status',
  primaryKeys: ['open', 'hires'],
};

const ORIGINAL_WIDTH = window.innerWidth;

function setViewport(width: number) {
  (window as any).innerWidth = width;
}

function renderTable(
  props: Partial<React.ComponentProps<typeof DataTableV2<Row>>> = {}
) {
  return render(
    <DataTableV2
      columns={COLUMNS}
      data={DATA}
      keyExtractor={(r) => r.id}
      mobileCards={MOBILE_CARDS}
      {...props}
    />
  );
}

afterEach(() => setViewport(ORIGINAL_WIDTH));

// ── Desktop must not change ──────────────────────────────────────────

describe('DataTableV2 mobileCards — desktop', () => {
  beforeEach(() => setViewport(1280));

  it('still renders a table with every column', () => {
    const { container } = renderTable();
    expect(container.querySelector('table')).not.toBeNull();
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
    for (const col of COLUMNS) {
      expect(screen.getByText(col.header)).toBeTruthy();
    }
  });

  it('renders no cards and no "Sort by" picker', () => {
    const { container } = renderTable({ sortColumn: 'open', onSort: jest.fn() });
    expect(container.querySelector('ul')).toBeNull();
    expect(screen.queryByText('Sort by')).toBeNull();
    expect(screen.queryByText('More')).toBeNull();
  });

  it('keeps the headers sortable with sortControl none', () => {
    const onSort = jest.fn();
    renderTable({ sortColumn: 'open', sortDirection: 'desc', onSort, mobileCards: { ...MOBILE_CARDS, sortControl: 'none' } });
    fireEvent.click(screen.getByRole('columnheader', { name: 'Hires, sortable' }));
    expect(onSort).toHaveBeenCalledWith('hires', 'desc');
  });
});

// ── Phone ────────────────────────────────────────────────────────────

describe('DataTableV2 mobileCards — phone', () => {
  beforeEach(() => setViewport(390));

  it('renders one card per row instead of a table', () => {
    const { container } = renderTable();
    expect(container.querySelector('table')).toBeNull();
    expect(container.querySelectorAll('li')).toHaveLength(2);
  });

  it('shows title, subtitle and badge on the card face', () => {
    const { container } = renderTable();
    const card = container.querySelectorAll('li')[0];
    expect(within(card as HTMLElement).getByText('Alice')).toBeTruthy();
    expect(within(card as HTMLElement).getByText('EMEA')).toBeTruthy();
    expect(within(card as HTMLElement).getByText('Over capacity')).toBeTruthy();
  });

  it('shows only the primary columns on the face, the rest behind More', () => {
    const { container } = renderTable();
    const card = container.querySelectorAll('li')[0] as HTMLElement;
    // primaryKeys
    expect(within(card).getByText('Open reqs')).toBeTruthy();
    expect(within(card).getByText('Hires')).toBeTruthy();
    // rest — present in the DOM but inside the hidden disclosure region
    expect(within(card).queryByText('Time to fill')).toBeNull();
    expect(within(card).getByRole('button', { name: /more/i })).toBeTruthy();
  });

  it('reveals the remaining columns when More is tapped', () => {
    const { container } = renderTable();
    const card = container.querySelectorAll('li')[0] as HTMLElement;
    const more = within(card).getByRole('button', { name: /more/i });
    expect(more.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(more);

    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(within(card).getByText('Time to fill')).toBeTruthy();
    expect(within(card).getByText('Aging reqs')).toBeTruthy();
  });

  it('opens one card without opening the others', () => {
    const { container } = renderTable();
    const cards = container.querySelectorAll('li');
    fireEvent.click(within(cards[0] as HTMLElement).getByRole('button', { name: /more/i }));
    expect(
      within(cards[1] as HTMLElement).getByRole('button', { name: /more/i })
        .getAttribute('aria-expanded')
    ).toBe('false');
  });

  it('uses the caller\'s disclosure label', () => {
    const { container } = renderTable({
      mobileCards: { ...MOBILE_CARDS, disclosureLabel: 'All metrics' },
    });
    const card = container.querySelectorAll('li')[0] as HTMLElement;
    expect(within(card).getByRole('button', { name: /all metrics/i })).toBeTruthy();
  });

  it('has no disclosure when every column is on the face', () => {
    const { container } = renderTable({
      columns: COLUMNS.slice(0, 4),
      mobileCards: { titleKey: 'name', subtitleKey: 'team', badgeKey: 'status', primaryKeys: ['open'] },
    });
    const card = container.querySelectorAll('li')[0] as HTMLElement;
    expect(within(card).queryByRole('button', { name: /more/i })).toBeNull();
  });

  it('keeps the row click, as a focusable button with the row name', () => {
    const onRowClick = jest.fn();
    const { container } = renderTable({ onRowClick });
    const card = container.querySelectorAll('li')[0] as HTMLElement;
    const face = within(card).getByRole('button', { name: 'Alice' });
    expect(face.className).toContain('focus-visible:ring-2');

    fireEvent.click(face);
    expect(onRowClick).toHaveBeenCalledWith(DATA[0]);
  });

  it('leaves the title as text unless titleOpensRow is on', () => {
    const onRowClick = jest.fn();
    const { container } = renderTable({ onRowClick });
    const card = container.querySelectorAll('li')[0] as HTMLElement;
    // Only the chevron opens the row: some titles hold links of their own.
    expect(within(card).getAllByRole('button', { name: 'Alice' })).toHaveLength(1);
  });

  it('makes the title open the row too with titleOpensRow, as a 44px button', () => {
    const onRowClick = jest.fn();
    const { container } = renderTable({ onRowClick, mobileCards: { ...MOBILE_CARDS, titleOpensRow: true } });
    const card = container.querySelectorAll('li')[0] as HTMLElement;
    const buttons = within(card).getAllByRole('button', { name: 'Alice' });
    expect(buttons).toHaveLength(2);
    const title = buttons.find(b => b.textContent === 'Alice') as HTMLElement;
    expect(title.className).toContain('min-h-[44px]');
    expect(title.className).toContain('text-left');
    fireEvent.click(title);
    expect(onRowClick).toHaveBeenCalledWith(DATA[0]);
  });

  it('keeps selection checkboxes', () => {
    const onSelectionChange = jest.fn();
    renderTable({ selectable: true, selectedKeys: new Set<string>(), onSelectionChange });
    fireEvent.click(screen.getByLabelText('Select Alice'));
    expect(onSelectionChange).toHaveBeenCalled();
    expect([...onSelectionChange.mock.calls[0][0]]).toEqual(['1']);
  });

  it('offers a "Sort by" picker listing only the sortable columns', () => {
    renderTable({ sortColumn: 'open', sortDirection: 'desc', onSort: jest.fn() });
    expect(screen.getByText('Sort by')).toBeTruthy();
    const trigger = screen.getByRole('combobox');
    expect(trigger.textContent).toContain('Open reqs');
  });

  it('leaves the "Sort by" row out with sortControl none (a View sheet owns the sort)', () => {
    const { container } = renderTable({
      sortColumn: 'open',
      sortDirection: 'desc',
      onSort: jest.fn(),
      mobileCards: { ...MOBILE_CARDS, sortControl: 'none' },
    });
    expect(screen.queryByText('Sort by')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(screen.queryByRole('button', { name: /sort (ascending|descending)/i })).toBeNull();
    expect(container.querySelectorAll('li')).toHaveLength(2);
  });

  it('keeps the "Sort by" row with sortControl inline, the default', () => {
    renderTable({
      sortColumn: 'open',
      sortDirection: 'desc',
      onSort: jest.fn(),
      mobileCards: { ...MOBILE_CARDS, sortControl: 'inline' },
    });
    expect(screen.getByText('Sort by')).toBeTruthy();
    expect(screen.getByRole('combobox').textContent).toContain('Open reqs');
  });

  it('does not offer a sort picker when nothing is sortable', () => {
    renderTable({
      columns: COLUMNS.map((c) => ({ ...c, sortable: false })),
      onSort: jest.fn(),
    });
    expect(screen.queryByText('Sort by')).toBeNull();
  });

  it('renders the empty state as prose, not a table row', () => {
    const { container } = renderTable({ data: [] });
    expect(container.querySelector('table')).toBeNull();
    expect(screen.getByText('No data available')).toBeTruthy();
  });

  it('renders the loading spinner', () => {
    renderTable({ loading: true });
    expect(screen.getByTestId('logo-spinner')).toBeTruthy();
  });

  it('still renders pagination', () => {
    renderTable({
      pagination: { page: 0, pageSize: 2, totalItems: 10, onPageChange: jest.fn() },
    });
    expect(screen.getByLabelText('Next page')).toBeTruthy();
  });

  it('ignores mobileCards keys that name a hidden or unknown column', () => {
    const { container } = renderTable({
      mobileCards: { titleKey: 'name', primaryKeys: ['open', 'nope'] },
    });
    const card = container.querySelectorAll('li')[0] as HTMLElement;
    expect(within(card).getByText('Open reqs')).toBeTruthy();
  });

  // ── Layout contract (jsdom has no layout — assert the classes) ──────

  it('lays cards out with no fixed width and no horizontal scroll', () => {
    const { container } = renderTable({ onRowClick: jest.fn() });
    const html = container.innerHTML;
    expect(html).not.toMatch(/min-w-\[(\d{3,})px\]/);
    expect(html).not.toMatch(/\bw-\[(\d{3,})px\]/);
    expect(container.querySelector('.overflow-x-auto')).toBeNull();
  });

  it('gives the disclosure a 44px touch target', () => {
    const { container } = renderTable();
    const card = container.querySelectorAll('li')[0] as HTMLElement;
    const more = within(card).getByRole('button', { name: /more/i });
    expect(more.className).toContain('min-h-[44px]');
  });

  it('lays rows out as a divided list, not a box per row', () => {
    const { container } = renderTable();
    const list = container.querySelector('ul') as HTMLElement;
    expect(list.className).toContain('divide-y');
    const row = container.querySelectorAll('li')[0] as HTMLElement;
    expect(row.className).not.toContain('rounded-lg');
    expect(row.className).not.toContain('border-border/50');
  });
});

// ── Footer rows ──────────────────────────────────────────────────────

describe('DataTableV2 mobileCards — footer rows', () => {
  const TOTAL: Row = { id: 'total', name: 'Team total', team: 'All', status: 'Healthy', open: 19, hires: 8, ttf: 37, aging: 2 };
  const LONG: Row[] = Array.from({ length: 12 }, (_, i) => ({
    id: `r${i}`, name: `Recruiter ${i}`, team: 'EMEA', status: 'Healthy', open: i, hires: i, ttf: i, aging: i,
  }));

  beforeEach(() => setViewport(390));

  it('pins footer rows as cards after the rows, never paged away or clickable', () => {
    const onRowClick = jest.fn();
    const { container } = renderTable({ data: LONG, footerRows: [TOTAL], onRowClick, sortColumn: 'open', onSort: jest.fn() });
    const cards = [...container.querySelectorAll('li')] as HTMLElement[];
    // First page of 10, then the pinned total.
    expect(cards).toHaveLength(11);
    const pinned = cards[cards.length - 1];
    expect(pinned.getAttribute('data-pinned')).toBe('true');
    expect(within(pinned).getByText('Team total')).toBeTruthy();
    expect(within(pinned).queryByRole('button', { name: 'Team total' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show more (2 remaining)' })).toBeTruthy();
  });

  it('draws no footer cards while there are no rows', () => {
    const { container } = renderTable({ data: [], footerRows: [TOTAL] });
    expect(container.querySelector('[data-pinned]')).toBeNull();
  });
});

// ── Paging ─────────────────────────────────────────────────────────

describe('DataTableV2 mobileCards — paging', () => {
  const LONG: Row[] = Array.from({ length: 39 }, (_, i) => ({
    id: `r${i}`,
    name: `Recruiter ${i}`,
    team: 'EMEA',
    status: 'Healthy',
    open: i,
    hires: i,
    ttf: i,
    aging: i,
  }));

  beforeEach(() => setViewport(390));

  it('paints only the first page and offers the rest', () => {
    const { container } = renderTable({ data: LONG });
    expect(container.querySelectorAll('li')).toHaveLength(10);
    const more = screen.getByRole('button', { name: 'Show more (29 remaining)' });
    expect(more.className).toContain('min-h-[44px]');
  });

  it('adds a page per press and drops the button at the end', () => {
    const { container } = renderTable({ data: LONG });

    fireEvent.click(screen.getByRole('button', { name: 'Show more (29 remaining)' }));
    expect(container.querySelectorAll('li')).toHaveLength(20);

    fireEvent.click(screen.getByRole('button', { name: 'Show more (19 remaining)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Show more (9 remaining)' }));

    expect(container.querySelectorAll('li')).toHaveLength(39);
    expect(screen.queryByText(/Show more/)).toBeNull();
  });

  it('writes a large remaining count with thousands separators', () => {
    const MANY: Row[] = Array.from({ length: 1210 }, (_, i) => ({ ...LONG[0], id: `m${i}`, name: `Recruiter ${i}` }));
    setViewport(390);
    render(<DataTableV2 columns={COLUMNS} data={MANY} keyExtractor={(r) => r.id} mobileCards={MOBILE_CARDS} />);
    expect(screen.getByRole('button', { name: 'Show more (1,200 remaining)' })).toBeTruthy();
  });

  it('honours a caller-supplied page size', () => {
    const { container } = renderTable({
      data: LONG,
      mobileCards: { ...MOBILE_CARDS, mobilePageSize: 5 },
    });
    expect(container.querySelectorAll('li')).toHaveLength(5);
    expect(screen.getByRole('button', { name: 'Show more (34 remaining)' })).toBeTruthy();
  });

  it('tells the caller how many cards are painted, page by page', () => {
    const onVisibleCountChange = jest.fn();
    renderTable({
      data: LONG,
      mobileCards: { ...MOBILE_CARDS, mobilePageSize: 5, onVisibleCountChange },
    });
    expect(onVisibleCountChange).toHaveBeenLastCalledWith(5);
    fireEvent.click(screen.getByRole('button', { name: 'Show more (34 remaining)' }));
    expect(onVisibleCountChange).toHaveBeenLastCalledWith(10);
  });

  it('paints every card when paging is switched off', () => {
    const { container } = renderTable({
      data: LONG,
      mobileCards: { ...MOBILE_CARDS, mobilePageSize: 0 },
    });
    expect(container.querySelectorAll('li')).toHaveLength(39);
    expect(screen.queryByText(/Show more/)).toBeNull();
  });

  it('leaves a list shorter than one page alone', () => {
    const { container } = renderTable();
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(screen.queryByText(/Show more/)).toBeNull();
  });

  it('keeps the expansion across a re-render of the same rows', () => {
    const { container, rerender } = render(
      <DataTableV2
        columns={COLUMNS}
        data={[...LONG]}
        keyExtractor={(r) => r.id}
        mobileCards={MOBILE_CARDS}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show more (29 remaining)' }));
    expect(container.querySelectorAll('li')).toHaveLength(20);

    // A fresh array with the same rows — the tables rebuild `data` on every
    // render, and that must not undo the reader's press.
    rerender(
      <DataTableV2
        columns={COLUMNS}
        data={[...LONG]}
        keyExtractor={(r) => r.id}
        mobileCards={MOBILE_CARDS}
      />
    );
    expect(container.querySelectorAll('li')).toHaveLength(20);
  });

  it('starts a fresh first page when the row count changes', () => {
    const { container, rerender } = render(
      <DataTableV2
        columns={COLUMNS}
        data={LONG}
        keyExtractor={(r) => r.id}
        mobileCards={MOBILE_CARDS}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show more (29 remaining)' }));
    expect(container.querySelectorAll('li')).toHaveLength(20);

    rerender(
      <DataTableV2
        columns={COLUMNS}
        data={LONG.slice(0, 25)}
        keyExtractor={(r) => r.id}
        mobileCards={MOBILE_CARDS}
      />
    );
    expect(container.querySelectorAll('li')).toHaveLength(10);
  });
});

// ── Opt-out ──────────────────────────────────────────────────────────

describe('DataTableV2 without mobileCards', () => {
  it('renders the table on a phone, as it always has', () => {
    setViewport(390);
    const { container } = render(
      <DataTableV2 columns={COLUMNS} data={DATA} keyExtractor={(r) => r.id} />
    );
    expect(container.querySelector('table')).not.toBeNull();
    expect(container.querySelector('.overflow-x-auto')).not.toBeNull();
  });
});
