/**
 * DataTableV2
 *
 * Single source of truth for all V2 data tables.
 *
 * Standards enforced:
 *   - Sort icons: none (inactive), ChevronUp/ChevronDown (active)
 *   - Header: text-xs font-medium text-muted-foreground, sentence case, on a faint band (Untitled UI)
 *   - Active sort column: text-accent highlight
 *   - Row hover: hover:bg-muted/30 transition-colors
 *   - Wrapper: overflow-x-auto
 *   - Empty state: EmptyStateTitle + one sentence, or custom content
 *   - Loading state: LogoSpinner
 *   - Optional toolbar: search + export
 *   - Optional pagination
 *   - Placement: a page-level table always sits in a titled panel
 *     (glass-panel + SectionHeaderV2 with a count badge), never bare on the
 *     page background; default density on pages, compact in drawers and
 *     sub-panels
 *
 * This replaces every inline table implementation. `common/BespokeTable` is
 * the one other table that stays: it row-virtualises (`@tanstack/react-virtual`)
 * and is the only thing that keeps a several-thousand-row leaderboard on a
 * budget. Both hand their rows to the same `MobileCardList` below `md`, so the
 * phone layout cannot drift between them.
 */

import React, { useMemo, useCallback, useEffect, useRef, useState } from 'react';
import { Download, Search, ChevronLeft, ChevronRight } from 'lucide-react';
import { Checkbox } from '../../../../components/ui/toggles';
import { cn } from '../../../../lib/utils';
import { LogoSpinner } from '../../common/LogoSpinner';
import { Button } from '../../common/controls/Button';
import { INPUT } from '../../common/controls/controlStyles';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { EmptyStateV2 } from '../EmptyStateV2';
import { MobileCardList } from './MobileCardList';
import type { MobileCardsConfig } from './MobileCardList';
import { SortableHeaderV2, SortDirection } from './SortableHeaderV2';

/**
 * Which edges a horizontally scrollable element can still scroll toward.
 * Re-measured on scroll, on resize, and whenever the content changes.
 */
function useScrollEdges<T extends HTMLElement>(ref: React.RefObject<T>, deps: unknown[]) {
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const left = el.scrollLeft > 2;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      setEdges(prev => (prev.left === left && prev.right === right ? prev : { left, right }));
    };
    measure();
    el.addEventListener('scroll', measure, { passive: true });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => { el.removeEventListener('scroll', measure); ro?.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, ...deps]);
  return edges;
}

/**
 * A pinned cell must be opaque (rows would show through it), yet read as the
 * surface it sits on. So it paints that surface over the page colour: the
 * overlay glass inside a drawer or modal, else the panel glass. On a light
 * theme both are white; on dark, plain card colour read as a darker slab.
 */
const OPAQUE_SURFACE = 'bg-background bg-[linear-gradient(hsl(var(--overlay-surface,var(--glass-bg))),hsl(var(--overlay-surface,var(--glass-bg)))),linear-gradient(hsl(var(--glass-bg)),hsl(var(--glass-bg)))]';
/** The same, with the header band's muted wash on top (the band is translucent today). */
const OPAQUE_HEADER_BAND = 'bg-background bg-[linear-gradient(hsl(var(--muted)/0.25),hsl(var(--muted)/0.25)),linear-gradient(hsl(var(--overlay-surface,var(--glass-bg))),hsl(var(--overlay-surface,var(--glass-bg)))),linear-gradient(hsl(var(--glass-bg)),hsl(var(--glass-bg)))]';
/**
 * A stuck column header inside a drawer or modal. The real surface there is
 * the overlay glass over the dimmed (35% black) page, so the band paints that
 * stack instead of glass over white, which read as a white strip. Painted only
 * while rows are actually sliding under it; at rest the header is the plain
 * translucent band it always was.
 */
const STUCK_HEADER_BAND = `${OPAQUE_HEADER_BAND} [.glass-drawer_&]:bg-[linear-gradient(hsl(var(--muted)/0.25),hsl(var(--muted)/0.25)),linear-gradient(hsl(var(--overlay-surface)),hsl(var(--overlay-surface))),linear-gradient(hsl(0_0%_0%/0.35),hsl(0_0%_0%/0.35))] [.glass-modal_&]:bg-[linear-gradient(hsl(var(--muted)/0.25),hsl(var(--muted)/0.25)),linear-gradient(hsl(var(--overlay-surface)),hsl(var(--overlay-surface))),linear-gradient(hsl(0_0%_0%/0.35),hsl(0_0%_0%/0.35))]`;
/** The pinned first column. */
const STICKY_LEFT = 'sticky left-0 z-10';
/** A hair of separation, only while cells are sliding under the pinned column; at rest it looks as before. */
const PIN_SEPARATOR = 'border-r border-border/50';
/**
 * A pinned body cell is opaque, so the row's hover and selected tints are
 * repainted on it as an overlay under its text (the row carries `group`).
 */
const STICKY_LEFT_CELL = `${STICKY_LEFT} ${OPAQUE_SURFACE} after:pointer-events-none after:absolute after:inset-0 after:-z-10 after:content-[''] group-hover:after:bg-muted/30`;
const STICKY_LEFT_CELL_SELECTED = `${STICKY_LEFT} ${OPAQUE_SURFACE} after:pointer-events-none after:absolute after:inset-0 after:-z-10 after:content-[''] after:bg-accent/10`;

/**
 * Whether a sticky header has left its resting place, i.e. rows are scrolling
 * under it. Scroll events do not bubble, so one capture listener on the
 * document hears whichever ancestor scrolls (a drawer body, the page).
 */
function useHeaderStuck(tableRef: React.RefObject<HTMLTableElement>, headRef: React.RefObject<HTMLTableSectionElement>, enabled: boolean) {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!enabled) { setStuck(false); return; }
    const measure = () => {
      const table = tableRef.current;
      // The header cells are what stick; the <thead> box itself stays put.
      const cell = headRef.current?.querySelector('th');
      if (!table || !cell) return;
      const next = cell.getBoundingClientRect().top - table.getBoundingClientRect().top > 0.5;
      setStuck(prev => (prev === next ? prev : next));
    };
    measure();
    document.addEventListener('scroll', measure, { capture: true, passive: true });
    window.addEventListener('resize', measure);
    return () => {
      document.removeEventListener('scroll', measure, { capture: true } as EventListenerOptions);
      window.removeEventListener('resize', measure);
    };
  }, [tableRef, headRef, enabled]);
  return stuck;
}

/** A mask that fades the content toward each edge it can still scroll to. */
function scrollEdgeMask(edges: { left: boolean; right: boolean }): React.CSSProperties {
  const gradient = `linear-gradient(to right, ${edges.left ? 'transparent 0, #000 32px' : '#000 0'}, ${edges.right ? '#000 calc(100% - 32px), transparent 100%' : '#000 100%'})`;
  return { maskImage: gradient, WebkitMaskImage: gradient };
}

// ============================================
// TYPES
// ============================================

export interface DataTableColumn<T> {
  /** Unique key for this column (used for sorting) */
  key: string;
  /** Header label text */
  header: string;
  /** Column width (CSS value, e.g., '120px', '20%') */
  width?: string;
  /** Text alignment */
  align?: 'left' | 'center' | 'right';
  /** Whether this column is sortable (default: false) */
  sortable?: boolean;
  /** Custom render function for cell content */
  render?: (item: T, index: number) => React.ReactNode;
  /** Cell CSS class */
  cellClass?: string;
  /** Header CSS class (appended to standard classes) */
  headerClass?: string;
  /** Whether to hide this column conditionally */
  hidden?: boolean;
  /**
   * Themed tooltip on the header cell. Use it only for a definition the label
   * cannot carry on its own ("Median hours from interview completion to
   * feedback submitted"), never to repeat the label.
   */
  title?: string;
}

export interface DataTableToolbar {
  /** Enable search input */
  search?: {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
  };
  /** Enable export CSV button */
  export?: {
    onExport: () => void;
    label?: string;
  };
  /** Extra toolbar content (rendered after search/export) */
  extra?: React.ReactNode;
}

export interface DataTablePagination {
  /** Current page (0-indexed) */
  page: number;
  /** Items per page */
  pageSize: number;
  /** Total items (before pagination) */
  totalItems: number;
  /** Called when page changes */
  onPageChange: (page: number) => void;
}

/**
 * Card layout for the same rows below `md`.
 *
 * A seven-column table on a 390px phone is either a horizontal scroll or a
 * wall of two-character cells. With this set, each row becomes a card: a
 * title, an optional subtitle and status badge, the two-to-four numbers that
 * matter on a phone, and the rest of the columns behind a "More" disclosure.
 * The table itself is untouched from `md` up.
 */
export type DataTableMobileCards = MobileCardsConfig;

export interface DataTableProps<T> {
  /** Column definitions */
  columns: DataTableColumn<T>[];
  /** Data array (already sorted/filtered/paginated by caller) */
  data: T[];
  /** Extract unique key from each item */
  keyExtractor: (item: T) => string;

  // --- Sorting (controlled) ---
  /** Current sort column key */
  sortColumn?: string;
  /** Current sort direction */
  sortDirection?: SortDirection;
  /** Called when user clicks a sortable header. Caller manages toggle logic. */
  onSort?: (column: string, direction: SortDirection) => void;

  // --- Row interaction ---
  /** Called when user clicks a row: opens the rows behind it (the shared evidence drawer). */
  onRowClick?: (item: T) => void;
  /**
   * Rows that unfold as they appear (a row opened under its parent): height,
   * padding and content grow in, each `step` a beat after the one above.
   * Null for a row that just appears. Reduced motion shows it at once.
   */
  unfoldRow?: (item: T) => { step: number } | null;
  /**
   * Why rows do not open anything, when they genuinely cannot: the table IS
   * the evidence (a drawer's own rows), or the rows are configuration. The
   * evidence audit (`npm run ui:evidence-audit`) fails a table with neither.
   */
  noEvidence?: string;

  // --- Selection ---
  /** Enable row selection with checkboxes */
  selectable?: boolean;
  /** Currently selected keys */
  selectedKeys?: Set<string>;
  /** Called when selection changes */
  onSelectionChange?: (keys: Set<string>) => void;

  // --- States ---
  /** Show loading spinner */
  loading?: boolean;
  /** Custom empty state content */
  emptyState?: React.ReactNode;

  // --- Toolbar ---
  /** Optional toolbar (search, export, extras) */
  toolbar?: DataTableToolbar;

  // --- Pagination ---
  /** Optional pagination controls */
  pagination?: DataTablePagination;

  // --- Layout ---
  /**
   * Row density. `default` is the full-page table spacing; `compact` is the
   * tighter spacing overlays use, so a table inside a drawer does not dwarf
   * the prose around it.
   */
  density?: 'default' | 'compact';
  /**
   * Render rows as cards below `md` instead of as table rows. Above `md` the
   * table renders exactly as it does without this prop.
   */
  mobileCards?: DataTableMobileCards;
  /** Minimum table width for horizontal scroll */
  minWidth?: string;
  /** Additional className on the root wrapper */
  className?: string;
  /** Whether to use fixed table layout (default: true) */
  fixedLayout?: boolean;
  /** Caption for accessibility (visually hidden) */
  caption?: string;
  /**
   * Accessible name for a row, used for the row's aria-label (when clickable)
   * and its "Select <name>" checkbox label. Defaults to the first visible
   * column's raw value, falling back to keyExtractor(item).
   */
  rowLabel?: (item: T) => string;
  /**
   * A header row above the column headers, each cell spanning its columns
   * ("Northstar" over its five stage columns). Spans should add up to the
   * visible columns. Table layout only; mobile cards ignore it.
   */
  columnGroups?: Array<{ key: string; label: React.ReactNode; span: number; className?: string }>;
  /** Rows pinned under the body (totals, averages): rendered with the same columns, never sorted. As mobile cards, pinned cards after the rest. */
  footerRows?: T[];
  /**
   * Keep the column headers in view while the rows scroll under them (a long
   * table inside a drawer). The header band becomes opaque, and the table's
   * wrapper clips instead of scrolling sideways so the header sticks to the
   * scrolling ancestor (a drawer body), not to the wrapper. Only for tables
   * that fit their width (percent widths, no `minWidth`). Default off.
   */
  stickyHeader?: boolean;
  /**
   * Where the pinned header stops, as Tailwind `top-*` classes. Default
   * `top-0`; a scroller with top padding passes its negative padding (e.g.
   * `-top-5 md:-top-6`) so rows never peek above the header.
   */
  stickyHeaderTop?: string;
  /**
   * Pin the first visible column while a wide table scrolls sideways (a role
   * name that must stay beside its numbers). Its cells become opaque, keep the
   * row hover and selected tints as an overlay, and the scroll fade only
   * covers the right edge so the pinned column is never faded. Table layout
   * only; mobile cards are unchanged. Ignored on a selectable table (the
   * checkbox column comes first). Default off.
   */
  stickyFirstColumn?: boolean;
}

// ============================================
// COMPONENT
// ============================================

export function DataTableV2<T>({
  columns,
  data,
  keyExtractor,
  sortColumn,
  sortDirection = 'desc',
  onSort,
  onRowClick,
  unfoldRow,
  noEvidence: _noEvidence,
  selectable = false,
  selectedKeys = new Set(),
  onSelectionChange,
  loading = false,
  emptyState,
  toolbar,
  pagination,
  density = 'default',
  mobileCards,
  minWidth,
  className = '',
  fixedLayout = true,
  caption,
  rowLabel,
  columnGroups,
  footerRows,
  stickyHeader = false,
  stickyHeaderTop = 'top-0',
  stickyFirstColumn: stickyFirstColumnProp = false,
}: DataTableProps<T>) {
  const stickyFirstColumn = stickyFirstColumnProp && !selectable;
  // Filter out hidden columns
  const visibleColumns = useMemo(
    () => columns.filter((col) => !col.hidden),
    [columns]
  );

  const isMobile = useIsMobile();
  const scrollRef = useRef<HTMLDivElement>(null);
  const edges = useScrollEdges(scrollRef, [data.length, columns.length, isMobile]);
  const asCards = Boolean(mobileCards) && isMobile;
  const tableRef = useRef<HTMLTableElement>(null);
  const headRef = useRef<HTMLTableSectionElement>(null);
  const headerStuck = useHeaderStuck(tableRef, headRef, stickyHeader && !asCards);

  const isCompact = density === 'compact';
  // Cell/header spacing per density. `SortableHeaderV2` takes the same
  // `density` prop, so sortable headers stay in step with the plain ones
  // without any `!` overrides.
  const cellPad = isCompact ? 'py-1.5 px-2 text-xs' : 'px-4 py-3';
  const headerPad = isCompact ? 'py-1.5 px-2 text-caption' : 'px-4 py-3 text-xs';
  // Opt-in pinning. A header cell that is pinned in either direction needs the
  // opaque band; the first column's header is pinned both ways when both are on.
  const firstColumnKey = visibleColumns[0]?.key;
  const pinsHeader = stickyHeader || stickyFirstColumn;
  const pinSeparator = stickyFirstColumn && edges.left ? ` ${PIN_SEPARATOR}` : '';
  const headerCellPin = (columnKey: string | null): string => {
    if (!pinsHeader) return '';
    const pinLeft = stickyFirstColumn && columnKey !== null && columnKey === firstColumnKey;
    if (pinLeft) return `${OPAQUE_HEADER_BAND} sticky left-0${pinSeparator} ${stickyHeader ? `${stickyHeaderTop} z-20` : 'z-10'}`;
    if (stickyHeader) return `sticky ${stickyHeaderTop} z-10${headerStuck ? ` ${STUCK_HEADER_BAND}` : ''}`;
    return '';
  };
  // With a pinned first column, the left fade would wash over it: fade the right edge only.
  const maskEdges = stickyFirstColumn ? { left: false, right: edges.right } : edges;
  // A sticky header needs a wrapper that clips rather than scrolls (a scroller
  // would capture it). A table too wide for that wrapper keeps scrolling
  // sideways instead, as it always did, and its header simply does not stick.
  const clipX = stickyHeader && !edges.left && !edges.right;

  // Handle sort click — toggle direction if same column, else desc
  const handleSort = useCallback(
    (column: string) => {
      if (!onSort) return;
      performance.mark?.('platovue-sort-start');
      const newDirection: SortDirection =
        sortColumn === column && sortDirection === 'desc' ? 'asc' : 'desc';
      onSort(column, newDirection);
    },
    [sortColumn, sortDirection, onSort]
  );

  // Handle select all toggle
  const handleSelectAll = useCallback(() => {
    if (!onSelectionChange) return;
    const allVisibleSelected = data.every(item => selectedKeys.has(keyExtractor(item)));
    const next = new Set(selectedKeys);
    for (const item of data) {
      const key = keyExtractor(item);
      if (allVisibleSelected) next.delete(key);
      else next.add(key);
    }
    onSelectionChange(next);
  }, [data, keyExtractor, selectedKeys, onSelectionChange]);

  // Handle single row selection toggle
  const handleRowSelect = useCallback(
    (key: string) => {
      if (!onSelectionChange) return;
      const next = new Set(selectedKeys);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      onSelectionChange(next);
    },
    [selectedKeys, onSelectionChange]
  );

  // Render cell content
  const renderCell = (
    column: DataTableColumn<T>,
    item: T,
    index: number
  ): React.ReactNode => {
    if (column.render) {
      return column.render(item, index);
    }
    const value = (item as Record<string, unknown>)[column.key];
    return value !== undefined && value !== null ? String(value) : '—';
  };

  // Build cell class
  const getCellClass = (column: DataTableColumn<T>): string => {
    const classes: string[] = [];
    if (column.align === 'right') classes.push('text-right');
    if (column.align === 'center') classes.push('text-center');
    if (column.cellClass) classes.push(column.cellClass);
    return classes.join(' ');
  };

  // Accessible name for a row: caller-supplied, else the first visible column's
  // raw value, else the row key. Never empty — every row must be nameable.
  const getRowLabel = (item: T, key: string): string => {
    if (rowLabel) {
      const custom = rowLabel(item).trim();
      if (custom) return custom;
    }
    const primary = visibleColumns[0];
    if (primary) {
      const value = (item as Record<string, unknown>)[primary.key];
      if (typeof value === 'string' || typeof value === 'number') {
        const text = String(value).trim();
        if (text) return text;
      }
    }
    return key;
  };

  const isAllSelected =
    data.length > 0 && data.every(item => selectedKeys.has(keyExtractor(item)));
  const colCount = visibleColumns.length + (selectable ? 1 : 0);

  // Table style
  const tableStyle: React.CSSProperties = {};
  if (fixedLayout) tableStyle.tableLayout = 'fixed';
  if (minWidth) tableStyle.minWidth = minWidth;

  return (
    <div className={className}>
      {/* Toolbar */}
      {toolbar && (
        <TableToolbar toolbar={toolbar} />
      )}

      {/* Cards (below md, only when the caller opted in) */}
      {asCards && mobileCards ? (
        <MobileCardList
          columns={visibleColumns}
          data={data}
          keyExtractor={keyExtractor}
          config={mobileCards}
          loading={loading}
          emptyState={emptyState || <DataTableEmptyState />}
          selectable={selectable}
          selectedKeys={selectedKeys}
          onToggleSelect={handleRowSelect}
          onRowClick={onRowClick}
          sortColumn={sortColumn}
          sortDirection={sortDirection}
          onSort={onSort ? handleSort : undefined}
          rowLabel={rowLabel}
          footerRows={footerRows}
        />
      ) : (
      /* Table */
      <div className="relative">
      {/* The edge it can still scroll toward fades out: a mask on the content
          itself, so it matches whatever surface the table sits on (a gradient
          in the card colour painted a dark slab over glass panels). */}
      {/* relative: the scroller is the containing block for absolutely placed
          cells' content (sr-only labels), or they escape it and widen the page. */}
      <div
        ref={scrollRef}
        role="group"
        aria-label={caption || 'Scrollable table'}
        tabIndex={0}
        data-scroll-edge-left={edges.left || undefined}
        data-scroll-edge-right={edges.right || undefined}
        className={`relative ${clipX ? 'overflow-x-clip' : 'overflow-x-auto scroll-fade-x'} outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50`}
        style={maskEdges.left || maskEdges.right ? scrollEdgeMask(maskEdges) : undefined}
      >
        <table
          ref={tableRef}
          className="w-full text-sm"
          style={tableStyle}
        >
          {caption && (
            <caption className="sr-only">{caption}</caption>
          )}
          {/* With a group row on top, a fixed layout reads widths from that
              spanning row and ignores the per-column ones: <col> sets them. */}
          {fixedLayout && columnGroups && columnGroups.length > 0 && visibleColumns.some(column => column.width) && (
            <colgroup>
              {selectable && <col style={{ width: '40px' }} />}
              {visibleColumns.map(column => (
                <col key={column.key} style={column.width ? { width: column.width } : undefined} />
              ))}
            </colgroup>
          )}
          <thead ref={headRef}>
            {columnGroups && columnGroups.length > 0 && (
              <tr className="border-b border-border">
                {selectable && <th aria-hidden="true" />}
                {columnGroups.map(group => (
                  <th
                    key={group.key}
                    scope="colgroup"
                    colSpan={group.span}
                    className={`${headerPad} text-center font-semibold text-foreground ${group.className || ''}`}
                  >
                    {group.label}
                  </th>
                ))}
              </tr>
            )}
            <tr className="border-b border-border bg-muted/25">
              {selectable && (
                <th
                  scope="col" className={`${isCompact ? 'py-1.5 px-2' : 'px-4 py-3'} text-left ${headerCellPin(null)}`}
                  style={{ width: '40px' }}
                >
                  <Checkbox
                    checked={isAllSelected}
                    onChange={handleSelectAll}
                    aria-label="Select all rows"
                  />
                </th>
              )}
              {visibleColumns.map((column) =>
                column.sortable && onSort ? (
                  <SortableHeaderV2
                    key={column.key}
                    column={column.key}
                    label={column.header}
                    sortable
                    sortColumn={sortColumn || ''}
                    sortDirection={sortDirection}
                    onSort={handleSort}
                    align={column.align}
                    title={column.title}
                    density={density}
                    className={`${column.headerClass || ''} ${headerCellPin(column.key)}`.trim()}
                    style={column.width ? { width: column.width } : undefined}
                  />
                ) : (
                  <th
                    key={column.key}
                    scope="col"
                    title={column.title}
                    className={`${headerPad} font-medium text-muted-foreground whitespace-nowrap ${
                      column.align === 'right'
                        ? 'text-right'
                        : column.align === 'center'
                          ? 'text-center'
                          : 'text-left'
                    } ${column.headerClass || ''} ${headerCellPin(column.key)}`}
                    style={
                      column.width ? { width: column.width } : undefined
                    }
                  >
                    {column.header}
                  </th>
                )
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border/50">
            {loading ? (
              <tr>
                <td
                  colSpan={colCount}
                  className="px-4 py-12 text-center"
                >
                  <LogoSpinner size={32} />
                </td>
              </tr>
            ) : data.length === 0 ? (
              <tr>
                <td
                  colSpan={colCount}
                  className="px-4 py-8 text-center text-muted-foreground"
                >
                  {emptyState || <DataTableEmptyState />}
                </td>
              </tr>
            ) : (
              data.map((item, index) => {
                const key = keyExtractor(item);
                const isSelected = selectedKeys.has(key);
                const label = getRowLabel(item, key);
                const unfold = unfoldRow?.(item) ?? null;
                return (
                  <tr
                    key={key}
                    style={unfold ? ({ '--unfold-delay': `${Math.min(unfold.step, 8) * 35}ms` } as React.CSSProperties) : undefined}
                    className={`${unfold ? 'row-unfold ' : ''}${stickyFirstColumn ? 'group ' : ''}${
                      // A row draws its focus as an inset outline in the kit's ring colour: a
                      // ring (box-shadow) on a <tr> is not painted by every browser.
                      onRowClick ? 'cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring/50' : ''
                    } ${
                      isSelected
                        ? 'bg-accent/10'
                        : 'hover:bg-muted/30'
                    } transition-colors`}
                    onClick={() => onRowClick?.(item)}
                    tabIndex={onRowClick ? 0 : undefined}
                    aria-label={onRowClick ? label : undefined}
                    aria-selected={selectable ? isSelected : undefined}
                    onKeyDown={onRowClick ? (e) => { if (e.target !== e.currentTarget) return; if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRowClick(item); } } : undefined}
                  >
                    {selectable && (
                      <td
                        className={isCompact ? 'py-1.5 px-2' : 'px-4 py-3'}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Checkbox
                          checked={isSelected}
                          aria-label={`Select ${label}`}
                          onChange={() => handleRowSelect(key)}
                        />
                      </td>
                    )}
                    {visibleColumns.map((column) => (
                      <td
                        key={column.key}
                        className={`${cellPad} ${getCellClass(column)}${stickyFirstColumn && column.key === firstColumnKey ? ` ${isSelected ? STICKY_LEFT_CELL_SELECTED : STICKY_LEFT_CELL}${pinSeparator}` : ''}`}
                      >
                        {unfold ? <div className="row-unfold-inner">{renderCell(column, item, index)}</div> : renderCell(column, item, index)}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
          {footerRows && footerRows.length > 0 && !loading && data.length > 0 && (
            <tfoot className="border-t-2 border-border">
              {footerRows.map((item, index) => (
                <tr key={`footer-${keyExtractor(item)}`} className="font-semibold">
                  {selectable && <td />}
                  {visibleColumns.map(column => (
                    <td key={column.key} className={`${cellPad} ${getCellClass(column)}${stickyFirstColumn && column.key === firstColumnKey ? ` ${STICKY_LEFT} ${OPAQUE_SURFACE}${pinSeparator}` : ''}`}>
                      {renderCell(column, item, data.length + index)}
                    </td>
                  ))}
                </tr>
              ))}
            </tfoot>
          )}
        </table>
      </div>
      </div>
      )}

      {/* Pagination */}
      {pagination && <TablePagination pagination={pagination} />}
    </div>
  );
}

// ============================================
// EMPTY STATE SUB-COMPONENT
// ============================================

/**
 * The default empty state: a heading plus one sentence, per the V2 state
 * convention. Callers with something more specific to say (or an action to
 * offer) pass their own `emptyState`.
 */
function DataTableEmptyState() {
  return (
    <EmptyStateV2
      size="sm"
      className="py-0"
      title="No data available"
      description="Nothing matches the current filters and date range."
    />
  );
}

// ============================================
// TOOLBAR SUB-COMPONENT
// ============================================

function TableToolbar({ toolbar }: { toolbar: DataTableToolbar }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-border">
      {/* On a phone the search takes the whole row (a search box squeezed
          beside Export truncated its own placeholder); from sm it sits at
          its usual width with Export beside it. */}
      <div className={cn('flex flex-wrap min-w-0 items-center gap-3 flex-1', toolbar.search && 'basis-full sm:basis-0')}>
        {toolbar.search && (
          <div className="relative w-full sm:w-auto sm:max-w-xs sm:flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
            <input
              type="text"
              className={cn(INPUT, 'pl-9')}
              placeholder={toolbar.search.placeholder || 'Search...'}
              value={toolbar.search.value}
              onChange={(e) => { performance.mark?.('platovue-filter-start'); toolbar.search!.onChange(e.target.value); }}
              aria-label={toolbar.search.placeholder || 'Search table'}
            />
          </div>
        )}
        {toolbar.extra}
      </div>
      {toolbar.export && (
        <Button
          variant="ghost"
          icon={Download}
          onClick={toolbar.export.onExport}
          aria-label={toolbar.export.label || 'Export CSV'}
        >
          {toolbar.export.label || 'Export CSV'}
        </Button>
      )}
    </div>
  );
}

// ============================================
// PAGINATION SUB-COMPONENT
// ============================================

/** The table pager; exported so a list that is not a DataTableV2 pages the same way. */
export function TablePagination({
  pagination,
  itemLabel,
}: {
  pagination: DataTablePagination;
  /** What the range counts ("roles"); said after the total when given. */
  itemLabel?: string;
}) {
  const { page, pageSize, totalItems, onPageChange } = pagination;
  const totalPages = Math.ceil(totalItems / pageSize);
  const start = page * pageSize + 1;
  const end = Math.min((page + 1) * pageSize, totalItems);

  if (totalPages <= 1) return null;

  return (
    <div className="flex flex-wrap gap-3 items-center justify-between px-4 py-3 border-t border-border text-sm text-muted-foreground">
      <span>
        {start.toLocaleString()}–{end.toLocaleString()} of{' '}
        {totalItems.toLocaleString()}{itemLabel ? ` ${itemLabel}` : ''}
      </span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="inline-flex items-center justify-center w-11 h-11 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          onClick={() => onPageChange(page - 1)}
          disabled={page === 0}
          aria-label="Previous page"
        >
          <ChevronLeft className="w-4 h-4" aria-hidden="true" />
        </button>
        <span className="px-2 text-sm text-foreground font-medium">
          {(page + 1).toLocaleString()} / {totalPages.toLocaleString()}
        </span>
        <button
          type="button"
          className="inline-flex items-center justify-center w-11 h-11 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= totalPages - 1}
          aria-label="Next page"
        >
          <ChevronRight className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

// ============================================
// HELPER FUNCTIONS (carried over from BespokeTable)
// ============================================

/** Creates a badge cell renderer */
export function badgeCell<T>(
  getValue: (item: T) => string | number,
  getBadgeClass: (item: T) => string
): (item: T) => React.ReactNode {
  return (item: T) => (
    <span
      className={`inline-flex items-center justify-center min-w-[20px] px-1.5 py-0.5 rounded text-micro font-medium ${getBadgeClass(item)}`}
    >
      {getValue(item)}
    </span>
  );
}

/** Creates a primary text with subtitle renderer */
export function primaryWithSubtitle<T>(
  getPrimary: (item: T) => string,
  getSubtitle: (item: T) => string
): (item: T) => React.ReactNode {
  return (item: T) => (
    <div>
      <div
        className="text-sm font-medium text-foreground truncate"
        title={getPrimary(item)}
      >
        {getPrimary(item)}
      </div>
      <div className="text-xs text-muted-foreground">{getSubtitle(item)}</div>
    </div>
  );
}

/** Creates a numeric cell with optional suffix */
export function numericCell<T>(
  getValue: (item: T) => number | null,
  suffix?: string
): (item: T) => React.ReactNode {
  return (item: T) => {
    const value = getValue(item);
    if (value === null || value === undefined)
      return <span className="text-muted-foreground">—</span>;
    return (
      <span className="tabular-nums text-foreground">
        {value.toLocaleString()}
        {suffix || ''}
      </span>
    );
  };
}

export default DataTableV2;
