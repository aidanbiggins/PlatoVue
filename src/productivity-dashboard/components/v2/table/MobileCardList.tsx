/**
 * MobileCardList — one table row, one card.
 *
 * A seven-column table on a 390px phone is either a horizontal scroll or a
 * wall of two-character cells. Below `md` each row becomes a card instead: a
 * title, an optional subtitle and status badge, the two-to-four numbers that
 * matter on a phone, and the rest of the columns behind a "More" disclosure.
 *
 * Long lists paint one page at a time: `config.mobilePageSize` cards, then a
 * "Show more (n remaining)" button, so a 39-row leaderboard is not 39 cards on
 * first paint.
 *
 * This is the renderer only — the decision to use it (and the breakpoint that
 * gates it) belongs to the table that owns the rows. `DataTableV2` and
 * `BespokeTable` both hand it their own columns, so the card layout is defined
 * once and cannot drift between the two.
 */

import React, { useEffect, useId, useState } from 'react';
import { ChevronDown, ChevronRight, ArrowDownWideNarrow, ArrowUpWideNarrow } from 'lucide-react';
import { cn } from '../../../../lib/utils';
import { Checkbox } from '../../../../components/ui/toggles';
import { LogoSpinner } from '../../common/LogoSpinner';
import { Badge } from '../../common/controls/Badge';
import { Select } from '../../common/controls/Select';
import { IconButton } from '../../common/controls/IconButton';
import { TinyLabel } from '../HeadingsV2';

/**
 * The column shape a card needs. Both `DataTableColumn` and
 * `BespokeTableColumn` are supersets of this, so either passes as-is.
 */
export interface MobileCardColumn<T> {
  key: string;
  header: string;
  sortable?: boolean;
  render?: (item: T, index: number) => React.ReactNode;
}

/**
 * Which column plays which part on the card face. Everything the caller does
 * not name here falls behind the "More" disclosure.
 */
export interface MobileCardsConfig {
  /** Column key rendered as the card title. */
  titleKey: string;
  /** Column key rendered under the title. */
  subtitleKey?: string;
  /**
   * Column key rendered top-right. A column with its own `render` is used
   * as-is (it usually already returns a `Badge`); a plain value is wrapped.
   */
  badgeKey?: string;
  /** Column keys on the card face, as a 2-column label/value grid. 2–4. */
  primaryKeys: string[];
  /** Of `primaryKeys`, those that take the face's full width (a picture, a long line). */
  wideKeys?: string[];
  /** Label on the disclosure that reveals the remaining columns. */
  disclosureLabel?: string;
  /** What the sort picker says when the table's sort is not one of its columns (a default order such as "Open first"). */
  defaultSortLabel?: string;
  /**
   * Where a phone picks the order. `inline` (default) is the "Sort by" row
   * above the cards; `none` leaves it out, for a page whose View sheet owns
   * the sort. The desktop headers stay sortable either way.
   */
  sortControl?: 'inline' | 'none';
  /**
   * How many cards to paint before the "Show more" button. Default
   * `DEFAULT_MOBILE_PAGE_SIZE`. One row is one card, so a 39-row leaderboard
   * is 39 cards and several screens of scrolling on a phone before the reader
   * reaches anything below it. Set `0` to disable paging.
   */
  mobilePageSize?: number;
  /** Told how many cards are painted, so a caller can fetch only what is on screen. */
  onVisibleCountChange?: (count: number) => void;
  /**
   * The title is a button that opens the row, as the chevron does. Opt-in:
   * some titles elsewhere hold links of their own, and a button cannot hold one.
   */
  titleOpensRow?: boolean;
}

/** First-paint card count on a phone. Roughly two screens on a 390px device. */
export const DEFAULT_MOBILE_PAGE_SIZE = 10;

export interface MobileCardListProps<T> {
  /** Visible columns, in table order. Hidden ones must be filtered already. */
  columns: MobileCardColumn<T>[];
  data: T[];
  keyExtractor: (item: T) => string;
  config: MobileCardsConfig;
  /** Rendered in place of the cards while the rows are being computed. */
  loading?: boolean;
  /** Rendered when `data` is empty. The caller owns the wording. */
  emptyState?: React.ReactNode;
  selectable?: boolean;
  selectedKeys?: Set<string>;
  onToggleSelect?: (key: string) => void;
  onRowClick?: (item: T) => void;
  /** Rows for which this returns false get no button wrapper and no click. */
  isRowClickable?: (item: T) => boolean;
  /** Current sort column — drives the "Sort by" picker above the cards. */
  sortColumn?: string;
  sortDirection?: 'asc' | 'desc';
  /** Re-picking the current column flips the direction, as a header tap does. */
  onSort?: (key: string) => void;
  /** Accessible name for a row. Falls back to the first column's raw value. */
  rowLabel?: (item: T) => string;
  /**
   * Rows pinned after the cards (totals, residuals): the same card layout,
   * never sorted, never paged away, and not row-clickable (a number inside
   * one may still open its rows). Mirrors DataTableV2's `<tfoot>`.
   */
  footerRows?: T[];
}

/** Default cell rendering: the column's `render`, else the raw field. */
function renderCell<T>(
  column: MobileCardColumn<T>,
  item: T,
  index: number
): React.ReactNode {
  if (column.render) return column.render(item, index);
  const value = (item as Record<string, unknown>)[column.key];
  return value !== undefined && value !== null ? String(value) : '—';
}

export function MobileCardList<T>({
  columns,
  data,
  keyExtractor,
  config,
  loading = false,
  emptyState,
  selectable = false,
  selectedKeys,
  onToggleSelect,
  onRowClick,
  isRowClickable,
  sortColumn,
  sortDirection,
  onSort,
  rowLabel,
  footerRows,
}: MobileCardListProps<T>) {
  const sortSelectId = useId();
  const selected = selectedKeys ?? new Set<string>();

  // Re-sorting or re-filtering starts the reader on a fresh first page. Keyed
  // off `data.length` and the sort column, not the array identity — the tables
  // rebuild `data` on every render, and depending on the array itself would
  // undo a "Show more" press on the very next one.
  const pageSize = config.mobilePageSize ?? DEFAULT_MOBILE_PAGE_SIZE;
  const paged = pageSize > 0 && data.length > pageSize;
  const [shown, setShown] = useState(pageSize);
  useEffect(() => {
    setShown(pageSize);
  }, [pageSize, data.length, sortColumn, sortDirection]);
  const visible = paged ? data.slice(0, shown) : data;
  const remaining = data.length - visible.length;
  const onVisibleCountChange = config.onVisibleCountChange;
  useEffect(() => {
    onVisibleCountChange?.(visible.length);
  }, [visible.length, onVisibleCountChange]);

  const columnByKey = new Map<string, MobileCardColumn<T>>();
  for (const col of columns) columnByKey.set(col.key, col);

  const onFace = new Set<string>([
    config.titleKey,
    ...(config.subtitleKey ? [config.subtitleKey] : []),
    ...(config.badgeKey ? [config.badgeKey] : []),
    ...config.primaryKeys,
  ]);
  const pick = (key?: string) => (key ? columnByKey.get(key) ?? null : null);
  const cardColumns = {
    title: pick(config.titleKey),
    subtitle: pick(config.subtitleKey),
    badge: pick(config.badgeKey),
    face: config.primaryKeys
      .map((key) => columnByKey.get(key))
      .filter((col): col is MobileCardColumn<T> => Boolean(col)),
    // Everything the caller did not put on the face goes behind "More".
    rest: columns.filter((col) => !onFace.has(col.key)),
  };

  const sortOptions = columns
    .filter((col) => col.sortable)
    .map((col) => ({ value: col.key, label: col.header }));

  // Accessible name for a row: caller-supplied, else the first visible
  // column's raw value, else the row key. Never empty.
  const getRowLabel = (item: T, key: string): string => {
    if (rowLabel) {
      const custom = rowLabel(item).trim();
      if (custom) return custom;
    }
    const primary = columns[0];
    if (primary) {
      const value = (item as Record<string, unknown>)[primary.key];
      if (typeof value === 'string' || typeof value === 'number') {
        const text = String(value).trim();
        if (text) return text;
      }
    }
    return key;
  };

  /** A card's label/value pairs. Same `render` as the table cell. */
  const cardGrid = (
    cols: MobileCardColumn<T>[],
    item: T,
    index: number,
    extraClass = ''
  ) => (
    <div className={cn('grid gap-x-3 gap-y-2', cols.length === 1 ? 'grid-cols-1' : 'grid-cols-2', extraClass)}>
      {cols.map((col) => (
        <div key={col.key} className={cn('min-w-0', config.wideKeys?.includes(col.key) && 'col-span-2')}>
          {/* role=presentation: these repeat once per card and would otherwise
              flood the heading outline. */}
          <TinyLabel role="presentation" className="break-words">
            {col.header}
          </TinyLabel>
          <div className="mt-0.5 text-sm font-medium tabular-nums text-foreground break-words">
            {renderCell(col, item, index)}
          </div>
        </div>
      ))}
    </div>
  );

  /** One card: the table row's face, badge and "More" disclosure. A pinned (footer) card is never row-clickable or selectable. */
  const renderCard = (item: T, index: number, pinned: boolean) => {
    const key = keyExtractor(item);
    const isSelected = selected.has(key);
    const label = getRowLabel(item, key);
    const clickable = !pinned && Boolean(onRowClick) && (isRowClickable?.(item) ?? true);
    const face = (
      <>
        {/* The badge rides the title row, so a long one ("Closed, no
            decision") never narrows the numbers under it. */}
        <div className="flex items-start justify-between gap-2">
          {clickable && config.titleOpensRow ? (
            <button
              type="button"
              onClick={() => onRowClick?.(item)}
              className="min-h-[44px] min-w-0 break-words rounded-md text-left text-sm font-medium text-foreground outline-none transition-colors hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              {cardColumns.title
                ? renderCell(cardColumns.title, item, index)
                : label}
            </button>
          ) : (
            <div className="min-w-0 break-words text-sm font-medium text-foreground">
              {cardColumns.title
                ? renderCell(cardColumns.title, item, index)
                : label}
            </div>
          )}
          {cardColumns.badge && (
            <div className="shrink-0">
              {cardColumns.badge.render ? (
                cardColumns.badge.render(item, index)
              ) : (
                <Badge>{renderCell(cardColumns.badge, item, index)}</Badge>
              )}
            </div>
          )}
        </div>
        {cardColumns.subtitle && (
          <div className="break-words text-xs text-muted-foreground">
            {renderCell(cardColumns.subtitle, item, index)}
          </div>
        )}
        {cardColumns.face.length > 0 &&
          cardGrid(cardColumns.face, item, index, 'mt-2')}
      </>
    );
    return (
      <li
        key={pinned ? `footer-${key}` : key}
        className={cn(
          // A divided list, as Untitled UI sets a table on a phone: one
          // surface, a hairline between rows, no box around each.
          'py-3',
          isSelected && '-mx-3 bg-accent/5 px-3'
        )}
        data-pinned={pinned || undefined}
      >
        <div className="flex items-start gap-2">
          {selectable && !pinned && (
            <span className="pt-0.5">
              <Checkbox
                checked={isSelected}
                aria-label={`Select ${label}`}
                onChange={() => onToggleSelect?.(key)}
              />
            </span>
          )}
          <div className="min-w-0 flex-1">{face}</div>
          {clickable && (
            <button
              type="button"
              onClick={() => onRowClick?.(item)}
              aria-label={label}
              className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-md outline-none transition-colors hover:bg-muted/50 active:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50"
            >
              <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            </button>
          )}
        </div>
        {cardColumns.rest.length > 0 && (
          <MobileCardDisclosure label={config.disclosureLabel || 'More'}>
            {cardGrid(
              cardColumns.rest,
              item,
              index,
              'mt-2 border-t border-border/50 pt-2'
            )}
          </MobileCardDisclosure>
        )}
      </li>
    );
  };

  return (
    <div className="p-3">
      {onSort && sortOptions.length > 0 && config.sortControl !== 'none' && (
        <div className="mb-3 flex items-center gap-2">
          <TinyLabel id={`${sortSelectId}-label`} className="shrink-0">
            Sort by
          </TinyLabel>
          {/* Re-picking the current column flips the direction, the same
              way tapping its header does on desktop. */}
          <Select
            id={`${sortSelectId}-select`}
            labelledBy={`${sortSelectId}-label`}
            value={sortColumn || ''}
            onChange={onSort}
            options={sortOptions}
            placeholder={config.defaultSortLabel ?? 'Choose a column'}
            className="min-w-0 flex-1"
          />
          {sortColumn && sortDirection && (
            <IconButton
              aria-label={sortDirection === 'desc' ? 'Sort ascending' : 'Sort descending'}
              onClick={() => onSort(sortColumn)}
            >
              {sortDirection === 'desc' ? <ArrowDownWideNarrow className="h-4 w-4" /> : <ArrowUpWideNarrow className="h-4 w-4" />}
            </IconButton>
          )}
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center">
          <LogoSpinner size={32} />
        </div>
      ) : data.length === 0 ? (
        <div className="py-8 text-center text-muted-foreground">{emptyState}</div>
      ) : (
        <ul className="divide-y divide-border/60">
          {visible.map((item, index) => renderCard(item, index, false))}
        </ul>
      )}

      {!loading && remaining > 0 && (
        <button
          type="button"
          onClick={() => setShown((prev) => prev + pageSize)}
          className="mt-2 flex min-h-[44px] w-full items-center justify-center gap-1 rounded-lg border border-border/50 text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          Show more ({remaining.toLocaleString()} remaining)
        </button>
      )}

      {!loading && data.length > 0 && footerRows && footerRows.length > 0 && (
        <ul className="mt-1 divide-y divide-border/60 border-t-2 border-border">
          {footerRows.map((item, index) => renderCard(item, data.length + index, true))}
        </ul>
      )}
    </div>
  );
}

/**
 * The per-card "More" toggle. Its own component so each card keeps its own
 * open state and the rest of the table does not re-render when one is opened.
 */
function MobileCardDisclosure({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const regionId = useId();

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-controls={regionId}
        className="-mb-2 mt-1 inline-flex min-h-[44px] items-center gap-1 rounded-md text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        {open ? 'Less' : label}
        <ChevronDown
          aria-hidden="true"
          className={cn(
            'h-3.5 w-3.5 transition-transform motion-reduce:transition-none',
            open && 'rotate-180'
          )}
        />
      </button>
      <div id={regionId} hidden={!open}>
        {open ? children : null}
      </div>
    </>
  );
}

export default MobileCardList;
