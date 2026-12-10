// DataTableV2 — keyboard row activation and select-all labelling
//
// Rows are focusable (tabIndex 0) and respond to Enter / Space only when
// onRowClick is provided. The select-all checkbox carries an accessible name.

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { DataTableV2, DataTableColumn } from '../DataTableV2';

jest.mock('../../../common/LogoSpinner', () => ({
  LogoSpinner: () => <div data-testid="logo-spinner" />,
}));

interface Row {
  id: string;
  name: string;
}

const COLUMNS: DataTableColumn<Row>[] = [{ key: 'name', header: 'Name' }];

const DATA: Row[] = [
  { id: '1', name: 'Alice' },
  { id: '2', name: 'Bob' },
];

function renderTable(props: Partial<React.ComponentProps<typeof DataTableV2<Row>>> = {}) {
  return render(
    <DataTableV2<Row>
      columns={COLUMNS}
      data={DATA}
      keyExtractor={(r) => r.id}
      {...props}
    />,
  );
}

/** Body rows only (skip the header row). */
function bodyRows(): HTMLTableRowElement[] {
  return Array.from(document.querySelectorAll<HTMLTableRowElement>('tbody tr'));
}

describe('DataTableV2 keyboard row activation', () => {
  it('gives rows tabIndex 0 when onRowClick is set', () => {
    renderTable({ onRowClick: jest.fn() });
    const rows = bodyRows();
    expect(rows).toHaveLength(2);
    rows.forEach((row) => {
      expect(row.getAttribute('tabindex')).toBe('0');
    });
  });

  it('gives rows no tabIndex when onRowClick is absent', () => {
    renderTable();
    const rows = bodyRows();
    expect(rows).toHaveLength(2);
    rows.forEach((row) => {
      expect(row.hasAttribute('tabindex')).toBe(false);
    });
  });

  it('calls onRowClick(item) on Enter', () => {
    const onRowClick = jest.fn();
    renderTable({ onRowClick });

    fireEvent.keyDown(bodyRows()[0], { key: 'Enter' });

    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick).toHaveBeenCalledWith(DATA[0]);
  });

  it('calls onRowClick(item) on Space', () => {
    const onRowClick = jest.fn();
    renderTable({ onRowClick });

    fireEvent.keyDown(bodyRows()[1], { key: ' ' });

    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick).toHaveBeenCalledWith(DATA[1]);
  });

  it('prevents default on Enter / Space so the page does not scroll', () => {
    renderTable({ onRowClick: jest.fn() });
    const row = bodyRows()[0];

    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    row.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);

    const space = new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true });
    row.dispatchEvent(space);
    expect(space.defaultPrevented).toBe(true);
  });

  it('ignores other keys', () => {
    const onRowClick = jest.fn();
    renderTable({ onRowClick });

    fireEvent.keyDown(bodyRows()[0], { key: 'Tab' });
    fireEvent.keyDown(bodyRows()[0], { key: 'ArrowDown' });
    fireEvent.keyDown(bodyRows()[0], { key: 'Escape' });

    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('ignores Enter / Space that originate from a child control (e.g. the row checkbox)', () => {
    const onRowClick = jest.fn();
    renderTable({ onRowClick, selectable: true, onSelectionChange: jest.fn() });

    const rowCheckbox = screen.getByRole('checkbox', { name: 'Select Alice' });
    fireEvent.keyDown(rowCheckbox, { key: ' ' });
    fireEvent.keyDown(rowCheckbox, { key: 'Enter' });

    expect(onRowClick).not.toHaveBeenCalled();

    // The row itself still activates
    fireEvent.keyDown(bodyRows()[0], { key: 'Enter' });
    expect(onRowClick).toHaveBeenCalledWith(DATA[0]);
  });

  it('names each activatable row from its primary column', () => {
    renderTable({ onRowClick: jest.fn() });
    const rows = bodyRows();
    expect(rows[0].getAttribute('aria-label')).toBe('Alice');
    expect(rows[1].getAttribute('aria-label')).toBe('Bob');
  });

  it('leaves non-activatable rows unnamed (they are not controls)', () => {
    renderTable();
    bodyRows().forEach((row) => {
      expect(row.hasAttribute('aria-label')).toBe(false);
    });
  });

  it('does not throw on Enter when onRowClick is absent', () => {
    renderTable();
    expect(() => fireEvent.keyDown(bodyRows()[0], { key: 'Enter' })).not.toThrow();
  });

  it('still calls onRowClick on mouse click', () => {
    const onRowClick = jest.fn();
    renderTable({ onRowClick });

    fireEvent.click(screen.getByText('Alice'));

    expect(onRowClick).toHaveBeenCalledWith(DATA[0]);
  });
});

describe('DataTableV2 select-all checkbox', () => {
  it('has aria-label "Select all rows" when selectable', () => {
    renderTable({ selectable: true, onSelectionChange: jest.fn() });
    const selectAll = screen.getByRole('checkbox', { name: 'Select all rows' });
    expect(selectAll).toBeTruthy();
    expect(selectAll.getAttribute('aria-label')).toBe('Select all rows');
  });

  it('labels each row checkbox with that row\'s primary cell text', () => {
    renderTable({ selectable: true, onSelectionChange: jest.fn() });
    expect(screen.getByLabelText('Select Alice')).toBeTruthy();
    expect(screen.getByLabelText('Select Bob')).toBeTruthy();
    // The old generic label is gone — every checkbox names its own row
    expect(screen.queryAllByLabelText('Select row')).toHaveLength(0);
  });

  it('falls back to the row key when the primary cell has no text value', () => {
    render(
      <DataTableV2<Row>
        columns={[{ key: 'name', header: 'Name', render: () => <em>rendered</em> }]}
        data={[{ id: 'req-9', name: '' }]}
        keyExtractor={(r) => r.id}
        selectable
        onSelectionChange={jest.fn()}
      />,
    );
    expect(screen.getByLabelText('Select req-9')).toBeTruthy();
  });

  it('uses rowLabel when supplied', () => {
    renderTable({
      selectable: true,
      onSelectionChange: jest.fn(),
      rowLabel: (r) => `${r.name} (${r.id})`,
    });
    expect(screen.getByLabelText('Select Alice (1)')).toBeTruthy();
  });

  it('marks selected rows with aria-selected', () => {
    renderTable({
      selectable: true,
      selectedKeys: new Set(['1']),
      onSelectionChange: jest.fn(),
    });
    const rows = bodyRows();
    expect(rows[0].getAttribute('aria-selected')).toBe('true');
    expect(rows[1].getAttribute('aria-selected')).toBe('false');
  });

  it('omits aria-selected entirely when the table is not selectable', () => {
    renderTable();
    bodyRows().forEach((row) => {
      expect(row.hasAttribute('aria-selected')).toBe(false);
    });
  });

  it('renders no select-all checkbox when not selectable', () => {
    renderTable();
    expect(screen.queryByLabelText('Select all rows')).toBeNull();
  });

  it('selects every row when select-all is toggled from empty', () => {
    const onSelectionChange = jest.fn();
    renderTable({ selectable: true, selectedKeys: new Set(), onSelectionChange });

    fireEvent.click(screen.getByLabelText('Select all rows'));

    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    const next: Set<string> = onSelectionChange.mock.calls[0][0];
    expect(Array.from(next).sort()).toEqual(['1', '2']);
  });
});
