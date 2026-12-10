import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { BespokeTable } from '../BespokeTable';
import { DataTableV2 } from '../../v2/table/DataTableV2';
import { MobileCardList } from '../../v2/table/MobileCardList';

it('keeps interactive card content separate from the row-details action', () => {
  const onRowClick = jest.fn();
  const onInlineAction = jest.fn();
  const data = [{ id: 'person-1', name: 'Hiring Manager' }];
  const { container } = render(<MobileCardList
    columns={[{ key: 'name', header: 'Name', render: row => <a href="https://example.test/person">{row.name}</a> }, { key: 'action', header: 'Action', render: () => <button onClick={onInlineAction}>Copy name</button> }]}
    data={data} keyExtractor={row => row.id} config={{ titleKey: 'name', primaryKeys: ['action'] }}
    rowLabel={row => row.name} onRowClick={onRowClick} />);
  expect(container.querySelector('button a, button button')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Copy name' }));
  expect(onInlineAction).toHaveBeenCalledTimes(1);
  expect(onRowClick).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Hiring Manager' }));
  expect(onRowClick).toHaveBeenCalledWith(data[0]);
});

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: (options: { count: number; scrollMargin: number }) => ({
    getTotalSize: () => options.count * 44,
    getVirtualItems: () => Array.from({ length: options.count }, (_, index) => ({
      index, start: options.scrollMargin + index * 44, end: options.scrollMargin + (index + 1) * 44,
    })),
    measureElement: () => {},
  }),
}));

const rows = [{ id: 'first', name: 'First recruiter' }, { id: 'second', name: 'Second recruiter' }];
const columns = [{ key: 'name', header: 'Name', sortable: true }];
const keyExtractor = (item: typeof rows[number]) => item.id;

it('keeps virtual rows and headers in one table and preserves CSS viewport units', () => {
  render(<BespokeTable columns={columns} data={rows} keyExtractor={keyExtractor} virtualize={{ maxHeight: '60vh' }} />);
  expect(screen.getAllByRole('table')).toHaveLength(1);
  expect(screen.getByRole('table').contains(screen.getByRole('columnheader', { name: 'Name' }))).toBe(true);
  expect(screen.getByRole('region', { name: 'Scrollable table rows' }).style.maxHeight).toBe('60vh');
  expect(screen.getByRole('region').tabIndex).toBe(0);
  expect(screen.getByText('First recruiter')).toBeTruthy();
});

it('allows keyboard row activation without treating nested controls as row activation', () => {
  const onRowClick = jest.fn();
  render(<BespokeTable columns={columns} data={rows} keyExtractor={keyExtractor} onRowClick={onRowClick} selectable />);
  const row = screen.getByRole('row', { name: 'First recruiter' });
  fireEvent.keyDown(row, { key: 'Enter' });
  fireEvent.keyDown(row, { key: ' ' });
  fireEvent.keyDown(screen.getByRole('checkbox', { name: 'Select First recruiter' }), { key: ' ' });
  expect(onRowClick).toHaveBeenCalledTimes(2);
  expect(row.tabIndex).toBe(0);
});

describe.each([['standard', DataTableV2], ['virtual', BespokeTable]] as const)('%s visible row selection', (_name, Table) => {
  it('does not confuse equally sized off-page selections with visible selections', () => {
    const onSelectionChange = jest.fn();
    render(<Table columns={columns} data={rows} keyExtractor={keyExtractor} selectable selectedKeys={new Set(['other-first', 'other-second'])} onSelectionChange={onSelectionChange} />);
    const selectAll = screen.getAllByRole('checkbox')[0];
    expect(selectAll.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(selectAll);
    expect(onSelectionChange).toHaveBeenCalledWith(new Set(['other-first', 'other-second', 'first', 'second']));
  });

  it('deselects only the visible rows and keeps other pages selected', () => {
    const onSelectionChange = jest.fn();
    render(<Table columns={columns} data={rows} keyExtractor={keyExtractor} selectable selectedKeys={new Set(['other', 'first', 'second'])} onSelectionChange={onSelectionChange} />);
    const selectAll = screen.getAllByRole('checkbox')[0];
    expect(selectAll.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(selectAll);
    expect(onSelectionChange).toHaveBeenCalledWith(new Set(['other']));
  });
});

it('offers an explicit mobile sort-direction control', () => {
  const onSort = jest.fn();
  render(<MobileCardList columns={columns} data={rows} keyExtractor={keyExtractor} config={{ titleKey: 'name', primaryKeys: [] }} sortColumn="name" sortDirection="desc" onSort={onSort} />);
  fireEvent.click(screen.getByRole('button', { name: 'Sort ascending' }));
  expect(onSort).toHaveBeenCalledWith('name');
  expect(screen.getByText('First recruiter').className).toContain('break-words');
});
