import React, { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { HiringManagerPicker } from '../HiringManagerPicker';
import { buildHiringManagerTree, NO_HIRING_MANAGERS } from '../../../services/hiringManagerTree';
import type { OrgStructurePayload } from '../../../types/orgStructure';
import { useIsMobile } from '../../../hooks/useIsMobile';

jest.mock('../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (value: string) => value }) }));
jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn(() => false) }));

const payload = { nodes: [{ id: 'odile', parentId: null, name: 'Odile' }, { id: 'tilda', parentId: 'odile', name: 'Tilda' }, { id: 'otto', parentId: 'odile', name: 'Otto' }], matches: { odile: ['n1'], tilda: ['z1', 'z2'], otto: ['g1'] } } as unknown as OrgStructurePayload;
const tree = buildHiringManagerTree(payload, []);
function Harness() {
  const [selected, setSelected] = useState<string[] | undefined>();
  return <><HiringManagerPicker tree={tree} selected={selected} onChange={setSelected} summary="Manager selection" /><output data-testid="selected">{JSON.stringify(selected || [])}</output></>;
}

it('expands a selected leader, shows mixed selection, and groups duplicate manager accounts', () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Choose hiring managers' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Odile and reporting team' }));
  expect(JSON.parse(screen.getByTestId('selected').textContent!)).toEqual(['n1', 'g1', 'z1', 'z2']);
  fireEvent.click(screen.getByRole('checkbox', { name: 'Tilda' }));
  expect(JSON.parse(screen.getByTestId('selected').textContent!)).toEqual(['n1', 'g1']);
  expect(screen.getByRole('checkbox', { name: 'Odile and reporting team' }).getAttribute('aria-checked')).toBe('mixed');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Otto' }));
  fireEvent.click(screen.getByRole('checkbox', { name: "Only Odile's own requisitions" }));
  expect(JSON.parse(screen.getByTestId('selected').textContent!)).toEqual([NO_HIRING_MANAGERS]);
  fireEvent.click(screen.getByRole('button', { name: 'Clear selection' }));
  expect(JSON.parse(screen.getByTestId('selected').textContent!)).toEqual([]);
});

it('finds descendants inside collapsed branches with reporting context', () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Choose hiring managers' }));
  expect(screen.queryByRole('checkbox', { name: 'Tilda' })).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: 'Find a hiring manager or leader' }), { target: { value: 'tilda' } });
  expect(screen.getByText('Reports to Odile')).toBeTruthy();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Tilda' }));
  expect(JSON.parse(screen.getByTestId('selected').textContent!)).toEqual(['z1', 'z2']);
});

it('keeps an open picker mounted when scroll locking changes the breakpoint match', () => {
  jest.mocked(useIsMobile).mockReturnValue(true);
  const { rerender } = render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Choose hiring managers' }));
  const checkbox = screen.getByRole('checkbox', { name: 'Odile and reporting team' });
  jest.mocked(useIsMobile).mockReturnValue(false);
  rerender(<Harness />);
  expect(screen.getByRole('checkbox', { name: 'Odile and reporting team' })).toBe(checkbox);
  expect(screen.getByRole('dialog', { name: 'Hiring managers & teams' })).toBeTruthy();
});

it('pins the search above the list in the drawer, where the list scrolls with the sheet', () => {
  jest.mocked(useIsMobile).mockReturnValue(true);
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Choose hiring managers' }));
  const search = screen.getByRole('textbox', { name: 'Find a hiring manager or leader' });
  const pinned = search.closest('.sticky');
  expect(pinned).not.toBeNull();
  expect(pinned?.textContent).toContain('Clear selection');
  // The list follows the pinned search and keeps no scroller of its own in a sheet.
  const list = screen.getByLabelText('Hiring manager selections');
  expect(pinned?.nextElementSibling).toBe(list);
  expect(list.hasAttribute('data-own-scroll')).toBe(false);
  jest.mocked(useIsMobile).mockReturnValue(false);
});
