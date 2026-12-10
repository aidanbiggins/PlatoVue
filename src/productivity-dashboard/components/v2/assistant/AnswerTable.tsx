/**
 * The `table` block — the rows behind a claim.
 *
 * The model names a path to an array in the fact pack and the columns to show;
 * the validator resolved the rows before they arrived here. A row whose count
 * the app can open (a funnel stage, a source, a month's hires, a req's
 * candidates) opens the people it was counted from in the shared evidence
 * drawer (`onRowClick`); a list with no rows behind it says why (`noEvidence`).
 * Which is which comes from `services/assistantEvidence`.
 *
 * Sorting is the app's table standard (`DataTableV2`, controlled sort). Widths
 * are percentages summing to 100 and the column count is capped, because these
 * tables render inside a 420px drawer far more often than on a canvas.
 */

import React, { useMemo, useState } from 'react';
import type { ResolvedBlock, TableColumn } from '../../../types/assistantTypes';
import type { AssistantEvidence } from '../../../services/assistantEvidence';
import { DataTableV2, numericCell } from '../table';
import type { DataTableColumn, SortDirection } from '../table';
import { LabelTitle } from '../HeadingsV2';
import { NA } from '../format';
import { BLOCK_CARD, formatMetricValue, isNumericFormat, toNumber } from './answerFormat';
import { openResolution } from './answerEvidence';
import { useEvidence } from '../evidence';

export type ResolvedTableBlock = Extract<ResolvedBlock, { type: 'table' }>;

/** A drawer table stays readable to about seven wrapping columns. */
const MAX_COLUMNS = 7;
/** The model's default row cap, per `TableBlock.limit`. */
const DEFAULT_LIMIT = 10;

type Row = Record<string, unknown>;

const ROW_KEY = '__answerRowKey';

/** Percentage widths that sum to exactly 100, widest columns first. */
export function columnWidths(count: number): string[] {
  if (count <= 0) return [];
  const base = Math.floor(100 / count);
  const remainder = 100 - base * count;
  return Array.from({ length: count }, (_, index) => `${base + (index < remainder ? 1 : 0)}%`);
}

function cellRenderer(column: TableColumn): (row: Row) => React.ReactNode {
  if (column.format === 'number') {
    // The plain-number case numericCell was built for: mono, right-aligned,
    // an em dash for a missing value.
    return numericCell<Row>((row) => toNumber(row[column.field]));
  }
  if (isNumericFormat(column.format)) {
    return (row: Row) => {
      const value = formatMetricValue(row[column.field], column.format, column.field);
      return (
        <span className={value === NA ? 'text-muted-foreground' : 'tabular-nums text-foreground'}>{value}</span>
      );
    };
  }
  return (row: Row) => {
    const value = formatMetricValue(row[column.field], column.format, column.field);
    return <span className={value === NA ? 'text-muted-foreground' : 'text-foreground'}>{value}</span>;
  };
}

function isMissing(value: unknown): boolean {
  return value === null || value === undefined || value === '';
}

/**
 * The model often leaves `format` off a column. That used to read as numeric,
 * so names and job titles came out right-aligned in mono. A column without a
 * format is numeric only when every value it holds is a number.
 */
export function withInferredFormat(column: TableColumn, rows: Row[]): TableColumn {
  if (column.format !== undefined) return column;
  const present = rows.map((row) => row[column.field]).filter((value) => !isMissing(value));
  const numeric = present.length > 0 && present.every((value) => typeof value === 'number' && Number.isFinite(value));
  return numeric ? column : { ...column, format: 'text' };
}

/** Missing values sort last in both directions: an unknown is not a low score. */
function compare(a: unknown, b: unknown, direction: SortDirection): number {
  if (isMissing(a) || isMissing(b)) {
    if (isMissing(a) && isMissing(b)) return 0;
    return isMissing(a) ? 1 : -1;
  }
  const numericA = toNumber(a);
  const numericB = toNumber(b);
  const result =
    numericA !== null && numericB !== null
      ? numericA - numericB
      : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
  return direction === 'asc' ? result : -result;
}

export function AnswerTable({ block, evidence }: {
  block: ResolvedTableBlock;
  /** What opens each row's people. Absent: the rows are plain and the table says no rows are available here. */
  evidence?: AssistantEvidence;
}) {
  const { openEvidence } = useEvidence();
  const [blocked, setBlocked] = useState<string | null>(null);
  const columns = useMemo(
    () => block.columns.slice(0, MAX_COLUMNS).map((column) => withInferredFormat(column, block.rows as Row[])),
    [block.columns, block.rows],
  );
  const [sortColumn, setSortColumn] = useState(block.sort_field ?? '');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  const rows = useMemo<Row[]>(
    () =>
      block.rows
        .slice(0, block.limit ?? DEFAULT_LIMIT)
        .map((row, index) => ({ ...row, [ROW_KEY]: String(index) })),
    [block.rows, block.limit],
  );

  const sorted = useMemo(() => {
    if (!sortColumn) return rows;
    return [...rows].sort((a, b) => compare(a[sortColumn], b[sortColumn], sortDirection));
  }, [rows, sortColumn, sortDirection]);

  const widths = columnWidths(columns.length);

  // Does any shown row open its people? One row's answer decides the table's
  // face; a row that cannot open says why when it is tapped.
  const rowResolutions = useMemo(
    () => (evidence ? rows.map((row) => evidence.forRow(block.rows_key_path, row)) : []),
    [evidence, rows, block.rows_key_path],
  );
  const anyRows = rowResolutions.some((resolution) => resolution.kind === 'rows');
  const noRowsReason = anyRows
    ? undefined
    : (rowResolutions.find((resolution) => resolution.kind === 'none') as { reason: string } | undefined)?.reason
      ?? 'The people behind these rows are not available here.';
  const handleRowClick = (row: Row) => {
    const resolution = evidence?.forRow(block.rows_key_path, row);
    setBlocked(resolution ? openResolution(resolution, openEvidence) : null);
  };

  const tableColumns = useMemo<DataTableColumn<Row>[]>(
    () =>
      columns.map((column, index) => ({
        key: column.field,
        header: column.label,
        width: widths[index],
        align: column.align ?? (isNumericFormat(column.format) ? 'right' : 'left'),
        sortable: true,
        render: cellRenderer(column),
        cellClass: 'align-top [overflow-wrap:anywhere]',
        headerClass: '!whitespace-normal [&>span]:flex-wrap',
      })),
    // `widths` is derived from `columns`, so one dependency covers both.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [columns],
  );

  // On a phone each row becomes a card: the first column titles it, and the
  // numbers the answer was making a point about sit on the card face.
  const faceColumns = columns.slice(1).filter((column) => isNumericFormat(column.format)).slice(0, 2);
  const mobileCards =
    columns.length > 0
      ? {
          titleKey: columns[0].field,
          primaryKeys: (faceColumns.length > 0 ? faceColumns : columns.slice(1, 3)).map((column) => column.field),
          disclosureLabel: 'More columns',
          mobilePageSize: 5,
          // With no sort field the rows keep the answer's order.
          defaultSortLabel: 'As answered',
        }
      : undefined;

  return (
    <section className={BLOCK_CARD} aria-label={block.title}>
      <LabelTitle className="mb-3 pb-2 border-b border-border/50">{block.title}</LabelTitle>
      <div className="overflow-x-auto scroll-fade-x">
        <DataTableV2<Row>
          columns={tableColumns}
          data={sorted}
          keyExtractor={(row) => String(row[ROW_KEY])}
          sortColumn={sortColumn}
          sortDirection={sortDirection}
          onSort={(column, direction) => {
            setSortColumn(column);
            setSortDirection(direction);
          }}
          density="compact"
          minWidth="480px"
          caption={block.title}
          mobileCards={mobileCards}
          onRowClick={anyRows ? handleRowClick : undefined}
          noEvidence={noRowsReason}
        />
      </div>
      {!anyRows && noRowsReason && <p className="mt-2 text-xs text-muted-foreground">{noRowsReason}</p>}
      {blocked && <p role="status" className="mt-2 text-xs text-muted-foreground">{blocked}</p>}
    </section>
  );
}

export default AnswerTable;
