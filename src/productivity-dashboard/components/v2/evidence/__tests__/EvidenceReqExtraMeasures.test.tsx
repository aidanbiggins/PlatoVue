// The shared drawer's requisition counts with more than one figure per req.
//
// The Productivity page's Open reqs drawer sets the owner's work beside each
// req (their screens there, the latest one, the days open) and opens on the
// least worked. The extra figures are opt-in: a requisition section that does
// not name them shows as it always has.

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EvidenceDrawer } from '../EvidenceDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import type { EvidenceSectionSpec } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const req = (n: number, screens: number, last: string | null, days: number) => ({
  reqId: `req-${n}`, reqNumber: `JR10${n}`, reqTitle: `Role ${n}`,
  measure: { value: screens, text: String(screens) },
  extra: {
    last: last === null ? { value: null, text: 'None' } : { value: n, text: last },
    open: { value: days, text: `${days} days` },
  },
});

const worked: EvidenceSectionSpec = {
  key: 'reqs', label: 'Open reqs', shape: 'reqSummary', dateHeader: 'Date', countHeader: 'Candidate records',
  measureHeader: 'Screens by owner, last 8 wks',
  extraMeasures: [{ key: 'last', header: 'Latest by owner' }, { key: 'open', header: 'Days open' }],
  initialSort: { column: 'measure', direction: 'asc' },
  rows: [],
  requisitions: [req(1, 6, 'Oct 13', 40), req(2, 0, null, 69), req(3, 3, 'Oct 7', 120)],
};

const panel = (sections: EvidenceSectionSpec[]) => (
  <DataMaskingProvider>
    <EvidenceDrawer open title="Open reqs · Ana" sections={sections} onClose={() => {}} links={false} />
  </DataMaskingProvider>
);

const order = () => screen.getAllByRole('row').slice(1).map(r => r.textContent?.match(/JR10\d/)?.[0]);

beforeEach(() => { (useIsMobile as jest.Mock).mockReturnValue(false); });

it('shows each extra figure as its own sortable column, after the measure', () => {
  render(panel([worked]));
  const headers = screen.getAllByRole('columnheader').map(h => h.textContent?.trim());
  expect(headers).toEqual(['Requisition', 'Screens by owner, last 8 wks', 'Latest by owner', 'Days open', 'Candidate records']);
  const row2 = screen.getByText(/JR102/).closest('tr') as HTMLElement;
  expect(within(row2).getByText('None')).toBeTruthy();
  expect(within(row2).getByText('69 days')).toBeTruthy();
});

it('opens on the order the section names (the least worked first), then sorts by an extra figure', () => {
  render(panel([worked]));
  expect(order()).toEqual(['JR102', 'JR103', 'JR101']);
  // Days open, largest first: a req's age is an extra figure like any other.
  fireEvent.click(screen.getByRole('columnheader', { name: /^Days open/ }));
  expect(order()).toEqual(['JR103', 'JR102', 'JR101']);
  // The latest one with none recorded sorts last, both ways.
  fireEvent.click(screen.getByRole('columnheader', { name: /^Latest by owner/ }));
  expect(order()[2]).toBe('JR102');
  fireEvent.click(screen.getByRole('columnheader', { name: /^Latest by owner/ }));
  expect(order()[2]).toBe('JR102');
});

it('leaves a requisition section without extra figures as it was', () => {
  const plain: EvidenceSectionSpec = {
    ...worked, measureHeader: 'Days open', extraMeasures: undefined, initialSort: undefined,
    requisitions: worked.requisitions!.map(({ extra, ...r }) => ({ ...r, measure: extra!.open })),
  };
  render(panel([plain]));
  expect(screen.getAllByRole('columnheader').map(h => h.textContent?.trim())).toEqual(['Requisition', 'Days open', 'Candidate records']);
  // The measure, largest first, as before.
  expect(order()).toEqual(['JR103', 'JR102', 'JR101']);
});

it('breaks a tie on the sorted column by the section\'s tie-break before the name', () => {
  const tied: EvidenceSectionSpec = {
    ...worked,
    tieBreak: { column: 'open', direction: 'desc' },
    requisitions: [req(1, 0, null, 12), req(2, 0, null, 69), req(3, 3, 'Oct 7', 120)],
  };
  render(panel([tied]));
  // Both unworked, the one open longer first; by name it would be JR101 first.
  expect(order()).toEqual(['JR102', 'JR101', 'JR103']);
});

it('puts the extra figures on the phone card face', () => {
  (useIsMobile as jest.Mock).mockReturnValue(true);
  render(panel([worked]));
  // A card's "More details" renders nothing while closed: a figure found is on the face.
  expect(screen.getAllByText('Oct 13').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Latest by owner').length).toBeGreaterThan(0);
});

it('lets the request say how its sections add up, in place of the drawer\'s own line', () => {
  render(
    <DataMaskingProvider>
      <EvidenceDrawer open title="Open reqs · Ana" links={false} onClose={() => {}} sectionsNote="Screens on these reqs and on other reqs add up to the 9 counted on the row."
        sections={[worked, { key: 'on', label: 'Screens on these reqs', shape: 'people', dateHeader: 'Held on', rows: [] }]} />
    </DataMaskingProvider>,
  );
  expect(screen.getByText('Screens on these reqs and on other reqs add up to the 9 counted on the row.')).toBeTruthy();
  expect(screen.queryByText(/Totals match the numbers on the screen/)).toBeNull();
});

it('lists a requisition the section names twice as two rows, so its count stays the number', () => {
  // Capacity's follow-through: one req can be moved twice in a week, each move counted.
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const twice: EvidenceSectionSpec = { ...worked, requisitions: [req(1, 6, 'Oct 13', 40), req(1, 2, 'Oct 9', 40), req(2, 0, null, 69)] };
    render(panel([twice]));
    expect(screen.getByRole('heading', { name: 'Open reqs (3)' })).toBeTruthy();
    expect(order()).toEqual(['JR102', 'JR101', 'JR101']);
    expect(error.mock.calls.some(call => String(call[0]).includes('same key'))).toBe(false);
  } finally {
    error.mockRestore();
  }
});
