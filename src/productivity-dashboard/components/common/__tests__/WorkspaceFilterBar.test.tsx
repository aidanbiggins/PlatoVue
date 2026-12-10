import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { WorkspaceFilterBar } from '../WorkspaceFilterBar';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import type { MetricFilters } from '../../../types';
import type { FilterBarProps } from '../FilterBar';

jest.mock('../../../hooks/useOrgStructure', () => ({ useOrgStructure: jest.fn() }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (value: string) => value }) }));
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../FilterBar', () => ({ FilterBar: (props: FilterBarProps) => <div>{props.hiringManagerControl}{props.reviewQueuesControl}<span data-testid="summary">{props.hiringManagerSummary}</span><button onClick={() => props.onClearAll ? props.onClearAll() : props.onChange({ hiringManagerIds: undefined, functions: undefined })}>Clear all</button></div> }));

function Harness() {
  const [filters, setFilters] = useState({ functions: ['Engineering'] } as MetricFilters);
  const location = useLocation();
  return <><WorkspaceFilterBar filters={filters} users={[]} requisitions={[]} currentInventory onChange={incoming => setFilters(current => ({ ...current, ...incoming }))} /><output data-testid="url">{location.search}</output><output data-testid="filters">{JSON.stringify(filters)}</output></>;
}

beforeEach(() => {
  jest.mocked(useOrgStructure).mockReturnValue({ orgId: 'workspace', loading: false, error: null, version: { revision: 1, payload: { nodes: [{ id: 'odile', parentId: null, name: 'Odile' }, { id: 'tilda', parentId: 'odile', name: 'Tilda' }, { id: 'otto', parentId: 'odile', name: 'Otto' }], matches: { odile: ['n1'], tilda: ['z1', 'z2'], otto: ['g1'] } } } } as ReturnType<typeof useOrgStructure>);
});

it('turns a legacy reporting branch into one editable master selection without losing dimension filters', () => {
  render(<MemoryRouter initialEntries={['/open-req-status?orgRoot=odile&orgDepth=all']}><Harness /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Choose hiring managers' }));
  fireEvent.click(screen.getByRole('button', { name: 'Expand Odile' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Tilda' }));
  expect(JSON.parse(screen.getByTestId('filters').textContent!)).toEqual({ functions: ['Engineering'], hiringManagerIds: ['n1', 'g1'] });
  const params = new URLSearchParams(screen.getByTestId('url').textContent!);
  expect(params.has('orgRoot')).toBe(false);
  expect(params.getAll('hms')).toEqual(['n1', 'g1']);
  expect(screen.getByTestId('summary').textContent).toBe('Odile · custom team');
});

it('clears legacy org scope along with the master filters', () => {
  render(<MemoryRouter initialEntries={['/open-req-status?orgRoot=odile&reqSearch=Engineer']}><Harness /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
  const params = new URLSearchParams(screen.getByTestId('url').textContent!);
  expect(params.has('orgRoot')).toBe(false);
  expect(params.get('reqSearch')).toBe('Engineer');
  expect(screen.getByTestId('summary').textContent).toBe('All');
});

it('does not silently substitute all managers when the legacy leader is unavailable', () => {
  render(<MemoryRouter initialEntries={['/open-req-status?orgRoot=deleted']}><Harness /></MemoryRouter>);
  expect(screen.getByTestId('summary').textContent).toContain('Unavailable leader');
  fireEvent.click(screen.getByRole('button', { name: 'Choose hiring managers' }));
  expect(screen.getByRole('checkbox', { name: 'Odile and reporting team' }).getAttribute('aria-checked')).toBe('false');
});

it('toggles review queues in the master bar and clears them with the rest of the scope', () => {
  render(<MemoryRouter initialEntries={['/open-req-status?orgRoot=odile&reqSearch=Engineer']}><Harness /></MemoryRouter>);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Include review queues' }));
  let params = new URLSearchParams(screen.getByTestId('url').textContent!);
  expect(params.get('reviewQueues')).toBe('1');
  expect(params.get('orgRoot')).toBe('odile');
  fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
  params = new URLSearchParams(screen.getByTestId('url').textContent!);
  expect(params.has('reviewQueues')).toBe(false);
  expect(params.has('orgRoot')).toBe(false);
  expect(params.get('reqSearch')).toBe('Engineer');
});
