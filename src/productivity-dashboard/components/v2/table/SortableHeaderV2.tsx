/**
 * SortableHeaderV2
 *
 * Single source of truth for sortable table column headers.
 *
 * Sort icon pattern (standardized):
 *   - Inactive sortable column: No icon (clean)
 *   - Active column (desc):     ChevronDown
 *   - Active column (asc):      ChevronUp
 *   - Non-sortable column:      No icon
 *
 * Active column header text gets `text-accent` highlight.
 */

import React from 'react';
import { ChevronUp, ChevronDown } from 'lucide-react';
import { InfoTip } from '../../common/controls/InfoTip';

export type SortDirection = 'asc' | 'desc';

/**
 * Row density, matching `DataTableV2`'s `density` prop.
 *
 * `default` is the full-page table spacing and gives the header a 44px hit
 * area. `compact` is the spacing overlays use so a table inside a drawer does
 * not dwarf the prose around it; its hit area is 36px, which is below the
 * 44px touch rule and is deliberate: compact tables only ever render inside a
 * drawer or modal body on a pointer-driven screen, and the whole header cell
 * (padding included) is the target, not just the label.
 */
export type SortableHeaderDensity = 'default' | 'compact';

const DENSITY_PAD: Record<SortableHeaderDensity, string> = {
  default: 'px-4 py-3 text-xs',
  compact: 'px-2 py-1.5 text-caption',
};

const DENSITY_HIT_AREA: Record<SortableHeaderDensity, string> = {
  default: 'min-h-[44px]',
  compact: 'min-h-[36px]',
};

export interface SortableHeaderV2Props {
  /** Column key used for sort state */
  column: string;
  /** Header label text */
  label: string;
  /** Whether this column is sortable (default: true) */
  sortable?: boolean;
  /** Currently sorted column key */
  sortColumn: string;
  /** Current sort direction */
  sortDirection: SortDirection;
  /** Callback when header is clicked */
  onSort: (column: string) => void;
  /** Text alignment */
  align?: 'left' | 'right' | 'center';
  /** Row density — must match the table's. Defaults to `default`. */
  density?: SortableHeaderDensity;
  /** Additional className for the <th> */
  className?: string;
  /** Inline style for the <th> (e.g. a column width) */
  style?: React.CSSProperties;
  /** Accessible label for the sort action (auto-generated if omitted) */
  'aria-label'?: string;
  /** Tooltip text shown on hover */
  title?: string;
}

export function SortableHeaderV2({
  column,
  label,
  sortable = true,
  sortColumn,
  sortDirection,
  onSort,
  align = 'left',
  density = 'default',
  className = '',
  style,
  'aria-label': ariaLabel,
  title,
}: SortableHeaderV2Props) {
  const isActive = sortColumn === column;

  const handleClick = () => {
    if (!sortable) return;
    onSort(column);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!sortable) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSort(column);
    }
  };

  const alignClass =
    align === 'right' ? 'text-right' : align === 'center' ? 'text-center' : 'text-left';

  const flexJustify =
    align === 'right'
      ? 'justify-end'
      : align === 'center'
        ? 'justify-center'
        : 'justify-start';

  const computedAriaLabel =
    ariaLabel ??
    (sortable
      ? isActive
        ? `${label}, sorted ${sortDirection === 'asc' ? 'ascending' : 'descending'}`
        : `${label}, sortable`
      : label);

  const header = (
    <th
      scope="col"
      style={style}
      className={`${DENSITY_PAD[density]} font-medium select-none whitespace-nowrap ${
        sortable
          ? `${DENSITY_HIT_AREA[density]} cursor-pointer hover:text-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset`
          : ''
      } ${isActive ? 'text-foreground' : 'text-muted-foreground'} ${alignClass} ${className}`}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      tabIndex={sortable || title ? 0 : undefined}
      role={sortable ? 'columnheader' : undefined}
      aria-sort={
        sortable
          ? isActive
            ? sortDirection === 'asc'
              ? 'ascending'
              : 'descending'
            : 'none'
          : undefined
      }
      aria-label={computedAriaLabel}
    >
      <span className={`inline-flex items-center gap-1 ${flexJustify}`}>
        {label}
        {sortable && (
          <SortIcon isActive={isActive} direction={sortDirection} />
        )}
      </span>
    </th>
  );
  return title ? <InfoTip content={title}>{header}</InfoTip> : header;
}

/** Sort icon sub-component — only renders on the active column */
function SortIcon({
  isActive,
  direction,
}: {
  isActive: boolean;
  direction: SortDirection;
}) {
  if (!isActive) return null;
  return direction === 'asc' ? (
    <ChevronUp className="w-3 h-3" aria-hidden="true" />
  ) : (
    <ChevronDown className="w-3 h-3" aria-hidden="true" />
  );
}

export default SortableHeaderV2;
