// BespokeTable — the row-virtualised table.
//
// `v2/table/DataTableV2` is the default for a V2 table. This one stays for the
// long lists: it windows rows through `@tanstack/react-virtual`, which is what
// keeps a several-thousand-row leaderboard from painting every row. Headers
// are the same `SortableHeaderV2`, and below `md` it hands its rows to the
// same `MobileCardList`, so the two tables cannot drift apart visually.

import React, { useMemo, useCallback, useRef, useLayoutEffect, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Checkbox } from '../../../components/ui/toggles';
import { SortableHeaderV2 } from '../v2/table';
import { MobileCardList, type MobileCardsConfig } from '../v2/table/MobileCardList';
import { EmptyStateTitle } from '../v2/HeadingsV2';
import { useIsMobile } from '../../hooks/useIsMobile';

// ============================================
// TYPES
// ============================================

export interface BespokeTableColumn<T> {
    /** Unique key for this column (used for sorting) */
    key: string;
    /** Header label text */
    header: string;
    /** Column width (CSS value, e.g., '120px', '20%') */
    width?: string;
    /** Text alignment */
    align?: 'left' | 'center' | 'right';
    /** Whether this column is sortable */
    sortable?: boolean;
    /** Custom render function for cell content */
    render?: (item: T, index: number) => React.ReactNode;
    /** Cell CSS class (e.g., 'cell-numeric', 'cell-truncate') */
    cellClass?: string;
    /** Header CSS class */
    headerClass?: string;
    /** Whether to hide this column conditionally */
    hidden?: boolean;
}

export interface BespokeTableProps<T> {
    /** Column definitions */
    columns: BespokeTableColumn<T>[];
    /** Data array */
    data: T[];
    /** Extract unique key from each item */
    keyExtractor: (item: T) => string;
    /** Current sort column key */
    sortColumn?: string;
    /** Current sort direction */
    sortDirection?: 'asc' | 'desc';
    /** Called when user clicks a sortable header */
    onSort?: (key: string, direction: 'asc' | 'desc') => void;
    /** Called when user clicks a row */
    onRowClick?: (item: T) => void;
    /** When given, rows for which it returns false get no pointer cursor and no click */
    isRowClickable?: (item: T) => boolean;
    /** Enable row selection with checkboxes */
    selectable?: boolean;
    /** Currently selected keys */
    selectedKeys?: Set<string>;
    /** Called when selection changes */
    onSelectionChange?: (keys: Set<string>) => void;
    /** Custom empty state content */
    emptyState?: React.ReactNode;
    /** Minimum table width for horizontal scroll */
    minWidth?: string;
    /** Additional table class names */
    className?: string;
    /**
     * Render rows as cards below `md` instead of as table rows. The same card
     * layout `DataTableV2` uses — both call `MobileCardList`. Above `md` the
     * table renders exactly as it does without this prop, virtualization
     * included; virtualization is desktop-only, since a phone card list is
     * short enough to render whole and an inner scroller steals the page.
     */
    mobileCards?: MobileCardsConfig;
    /**
     * Page controls under the rows, the same footer `DataTableV2` draws. The
     * caller sorts, then passes only the current page's rows as `data`, so a
     * long list is one page scroll instead of a scroller inside the page.
     */
    pagination?: BespokeTablePagination;
    /** Enable virtual scrolling for large datasets. Only renders visible rows. */
    virtualize?: {
        /** Max height of the scrollable body (e.g., '500px', '60vh') */
        maxHeight: string;
        /** Estimated row height in px (default: 44) */
        rowHeight?: number;
        /** Number of rows to render beyond visible area (default: 5) */
        overscan?: number;
    };
}

export interface BespokeTablePagination {
    /** Current page, 0-indexed */
    page: number;
    pageSize: number;
    /** Rows across every page */
    totalItems: number;
    onPageChange: (page: number) => void;
}

// ============================================
// COMPONENT
// ============================================

export function BespokeTable<T>({
    columns,
    data,
    keyExtractor,
    sortColumn,
    sortDirection = 'desc',
    onSort,
    onRowClick,
    isRowClickable,
    selectable = false,
    selectedKeys = new Set(),
    onSelectionChange,
    emptyState,
    minWidth,
    className = '',
    mobileCards,
    pagination,
    virtualize
}: BespokeTableProps<T>) {
    const isMobile = useIsMobile();
    // Filter out hidden columns
    const visibleColumns = useMemo(
        () => columns.filter(col => !col.hidden),
        [columns]
    );

    // Handle sort from SortableHeaderV2 (receives just the key string)
    const handleSortHeader = useCallback(
        (key: string) => {
            if (!onSort) return;
            const newDirection = sortColumn === key && sortDirection === 'desc' ? 'asc' : 'desc';
            onSort(key, newDirection);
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
    const renderCell = (column: BespokeTableColumn<T>, item: T, index: number): React.ReactNode => {
        if (column.render) {
            return column.render(item, index);
        }
        // Default: access item[key]
        const value = (item as Record<string, unknown>)[column.key];
        return value !== undefined && value !== null ? String(value) : '—';
    };

    // Build header class
    const getHeaderClass = (column: BespokeTableColumn<T>): string => {
        const classes: string[] = [];
        // A <th> centres by default; a left-aligned column says so.
        if (column.align === 'right') classes.push('text-right');
        else if (column.align === 'center') classes.push('text-center');
        else classes.push('text-left');
        if (column.sortable) classes.push('sortable');
        if (sortColumn === column.key) classes.push('sorted');
        if (column.headerClass) classes.push(column.headerClass);
        return classes.join(' ');
    };

    // Build cell class
    const getCellClass = (column: BespokeTableColumn<T>): string => {
        const classes: string[] = [];
        if (column.align === 'right') classes.push('text-right');
        if (column.align === 'center') classes.push('text-center');
        if (column.cellClass) classes.push(column.cellClass);
        return classes.join(' ');
    };

    const isAllSelected = data.length > 0 && data.every(item => selectedKeys.has(keyExtractor(item)));

    // Below `md`, the caller may ask for cards instead of a table row.
    const asCards = Boolean(mobileCards) && isMobile;

    const defaultEmptyState = (
        <div className="mx-auto max-w-sm">
            <EmptyStateTitle>No data available</EmptyStateTitle>
            <p className="text-sm text-muted-foreground">
                Nothing matches the current filters and date range.
            </p>
        </div>
    );

    // Build table style
    const tableStyle: React.CSSProperties = { tableLayout: 'fixed' };
    if (minWidth) tableStyle.minWidth = minWidth;

    // Virtualizer setup (only when virtualize prop is provided and data is non-empty)
    const scrollRef = useRef<HTMLDivElement>(null);
    const headerRef = useRef<HTMLTableSectionElement>(null);
    const [headerHeight, setHeaderHeight] = useState(44);
    useLayoutEffect(() => {
        if (!virtualize || asCards || !headerRef.current) return;
        const header = headerRef.current;
        const measure = () => setHeaderHeight(header.getBoundingClientRect().height || 44);
        measure();
        if (typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(measure);
        observer.observe(header);
        return () => observer.disconnect();
    }, [virtualize, asCards, data.length]);
    const rowHeight = virtualize?.rowHeight ?? 44;
    const rowVirtualizer = useVirtualizer({
        // Cards are never virtualized: a phone list is short enough to render
        // whole, and an inner scroller steals the page scroll on touch.
        count: virtualize && !asCards && data.length > 0 ? data.length : 0,
        getScrollElement: () => scrollRef.current,
        estimateSize: () => rowHeight,
        scrollMargin: headerHeight,
        overscan: virtualize?.overscan ?? 5,
    });

    // Shared row renderer
    const renderRow = (item: T, index: number) => {
        const key = keyExtractor(item);
        const isSelected = selectedKeys.has(key);
        const clickable = Boolean(onRowClick) && (isRowClickable?.(item) ?? true);
        const firstValue = (item as Record<string, unknown>)[visibleColumns[0]?.key];
        const label = typeof firstValue === 'string' || typeof firstValue === 'number' ? String(firstValue) : key;
        return (
            <tr
                key={key}
                data-index={index}
                ref={virtualize ? rowVirtualizer.measureElement : undefined}
                tabIndex={clickable ? 0 : undefined}
                aria-label={clickable ? label : undefined}
                aria-selected={selectable ? isSelected : undefined}
                onKeyDown={clickable ? event => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onRowClick?.(item);
                    }
                } : undefined}
                className={`${clickable ? 'cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring/50' : ''} ${
                    isSelected ? 'bg-accent/10' : 'hover:bg-muted/30'
                } transition-colors`}
                onClick={() => { if (isRowClickable?.(item) ?? true) onRowClick?.(item); }}
            >
                {selectable && (
                    <td className="px-4 py-3" onClick={e => e.stopPropagation()}>
                        <Checkbox
                            checked={isSelected}
                            aria-label={`Select ${label}`}
                            onChange={() => handleRowSelect(key)}
                        />
                    </td>
                )}
                {visibleColumns.map(column => (
                    <td key={column.key} className={`px-4 py-3 ${getCellClass(column)}`}>
                        {renderCell(column, item, index)}
                    </td>
                ))}
            </tr>
        );
    };

    // Shared column sizing for standard and virtualized tables.
    const renderColGroup = () => (
        <colgroup>
            {selectable && <col style={{ width: '40px' }} />}
            {visibleColumns.map(column => (
                <col key={column.key} style={column.width ? { width: column.width } : undefined} />
            ))}
        </colgroup>
    );

    const renderHeader = () => (
        <thead ref={headerRef} className={virtualize ? 'sticky top-0 z-10 bg-background' : undefined}>
            <tr className="border-b border-border">
                {selectable && (
                    <th className="px-4 py-3 text-left" style={{ width: '40px' }}>
                        <Checkbox
                            checked={isAllSelected}
                            aria-label="Select all visible rows"
                            onChange={handleSelectAll}
                        />
                    </th>
                )}
                {visibleColumns.map(column =>
                    column.sortable && onSort ? (
                        <SortableHeaderV2
                            key={column.key}
                            column={column.key}
                            label={column.header}
                            sortable
                            sortColumn={sortColumn || ''}
                            sortDirection={sortDirection || 'desc'}
                            onSort={handleSortHeader}
                            align={column.align}
                            className={column.headerClass || ''}
                            style={column.width ? { width: column.width } : undefined}
                        />
                    ) : (
                        <th
                            key={column.key}
                            className={`px-4 py-3 text-xs font-medium text-muted-foreground ${getHeaderClass(column)}`}
                            style={column.width ? { width: column.width } : undefined}
                        >
                            {column.header}
                        </th>
                    )
                )}
            </tr>
        </thead>
    );

    const renderEmptyBody = () => (
        <tbody className="divide-y divide-border/50">
            <tr>
                <td
                    colSpan={visibleColumns.length + (selectable ? 1 : 0)}
                    className="px-4 py-8 text-center text-muted-foreground"
                >
                    {emptyState || defaultEmptyState}
                </td>
            </tr>
        </tbody>
    );

    // Card rendering path (below `md`, opt-in)
    if (asCards && mobileCards) {
        return (
            <>
            <MobileCardList
                columns={visibleColumns}
                data={data}
                keyExtractor={keyExtractor}
                config={mobileCards}
                emptyState={emptyState || defaultEmptyState}
                selectable={selectable}
                selectedKeys={selectedKeys}
                onToggleSelect={handleRowSelect}
                onRowClick={onRowClick}
                isRowClickable={isRowClickable}
                sortColumn={sortColumn}
                sortDirection={sortDirection}
                onSort={onSort ? handleSortHeader : undefined}
            />
            {pagination && <TablePager pagination={pagination} />}
            </>
        );
    }

    // Virtualized rendering path
    if (virtualize && data.length > 0) {
        return (
            <div className="overflow-x-auto scroll-fade-x">
                {/* Scrollable body — use explicit height so the virtualizer can
                   bootstrap measurement. maxHeight alone collapses to 0 when
                   getVirtualItems() is empty on the first render. */}
                <div
                    ref={scrollRef}
                    tabIndex={0}
                    role="region"
                    aria-label="Scrollable table rows"
                    className="outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
                    style={{
                        height: rowVirtualizer.getTotalSize() + headerHeight,
                        maxHeight: virtualize.maxHeight,
                        overflow: 'auto',
                    }}
                >
                    <table
                        className={`w-full text-sm ${className}`}
                        style={tableStyle}
                    >
                        {renderColGroup()}
                        {renderHeader()}
                        <tbody className="divide-y divide-border/50">
                            {/* Spacer row for items above visible area */}
                            {rowVirtualizer.getVirtualItems().length > 0 && (
                                <tr aria-hidden="true" style={{ height: Math.max(0, (rowVirtualizer.getVirtualItems()[0]?.start ?? headerHeight) - headerHeight) }}>
                                    <td colSpan={visibleColumns.length + (selectable ? 1 : 0)} />
                                </tr>
                            )}
                            {rowVirtualizer.getVirtualItems().map(virtualRow => {
                                const item = data[virtualRow.index];
                                return renderRow(item, virtualRow.index);
                            })}
                            {/* Spacer row for items below visible area */}
                            {rowVirtualizer.getVirtualItems().length > 0 && (
                                <tr aria-hidden="true" style={{
                                    height: rowVirtualizer.getTotalSize() + headerHeight -
                                        (rowVirtualizer.getVirtualItems()[rowVirtualizer.getVirtualItems().length - 1]?.end ?? 0)
                                }}>
                                    <td colSpan={visibleColumns.length + (selectable ? 1 : 0)} />
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        );
    }

    // Standard rendering path (no virtualization)
    return (
        <>
        <div className="overflow-x-auto scroll-fade-x">
            <table
                className={`w-full text-sm ${className}`}
                style={tableStyle}
            >
                {renderHeader()}
                {data.length === 0 ? renderEmptyBody() : (
                    <tbody className="divide-y divide-border/50">
                        {data.map((item, index) => renderRow(item, index))}
                    </tbody>
                )}
            </table>
        </div>
        {pagination && <TablePager pagination={pagination} />}
        </>
    );
}

/** The page footer, drawn as `DataTableV2` draws its own: "1–25 of 60" and the two 44px steps. */
function TablePager({ pagination }: { pagination: BespokeTablePagination }) {
    const { page, pageSize, totalItems, onPageChange } = pagination;
    const totalPages = Math.ceil(totalItems / pageSize);
    if (totalPages <= 1) return null;
    const start = page * pageSize + 1;
    const end = Math.min((page + 1) * pageSize, totalItems);
    const step = 'inline-flex items-center justify-center w-11 h-11 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors';
    return (
        <div className="flex flex-wrap gap-3 items-center justify-between px-4 py-3 border-t border-border text-sm text-muted-foreground">
            <span>
                {start.toLocaleString()}–{end.toLocaleString()} of {totalItems.toLocaleString()}
            </span>
            <div className="flex items-center gap-1">
                <button type="button" className={step} onClick={() => onPageChange(page - 1)} disabled={page === 0} aria-label="Previous page">
                    <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                </button>
                <span className="px-2 text-sm text-foreground font-medium">
                    {(page + 1).toLocaleString()} / {totalPages.toLocaleString()}
                </span>
                <button type="button" className={step} onClick={() => onPageChange(page + 1)} disabled={page >= totalPages - 1} aria-label="Next page">
                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                </button>
            </div>
        </div>
    );
}

// ============================================
// HELPER FUNCTIONS FOR COMMON PATTERNS
// ============================================

/** Creates a badge cell renderer */
export function badgeCell<T>(
    getValue: (item: T) => string | number,
    getBadgeClass: (item: T) => string
): (item: T) => React.ReactNode {
    return (item: T) => (
        <span className={`inline-flex items-center justify-center min-w-[20px] px-1.5 py-0.5 rounded text-micro font-medium ${getBadgeClass(item)}`}>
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
            <div className="text-sm font-medium text-foreground truncate" title={getPrimary(item)}>
                {getPrimary(item)}
            </div>
            <small className="text-xs text-muted-foreground">{getSubtitle(item)}</small>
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
        if (value === null || value === undefined) return <span className="text-muted-foreground">—</span>;
        return (
            <span className="tabular-nums text-foreground">
                {value}{suffix || ''}
            </span>
        );
    };
}

export default BespokeTable;
