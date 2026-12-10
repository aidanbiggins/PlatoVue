import React from 'react';
import { render, screen } from '@testing-library/react';

import { DataDrillDownModal } from '../DataDrillDownModal';

describe('DataDrillDownModal accessible names', () => {
  const renderModal = () =>
    render(
      <DataDrillDownModal
        isOpen
        onClose={() => {}}
        title="Hires"
        type="hires"
        records={[
          {
            id: 'c1',
            candidateName: 'Candidate One',
            reqId: 'R1',
            reqTitle: 'Engineer',
          },
        ]}
      />
    );

  it('names the search input', () => {
    renderModal();
    const search = screen.getByLabelText('Search records');
    expect(search).toBeTruthy();
    expect(search.tagName).toBe('INPUT');
  });

  it('names the icon-only close button', () => {
    renderModal();
    // Header icon button plus the footer text button both expose the name.
    expect(screen.getAllByRole('button', { name: 'Close' }).length).toBeGreaterThanOrEqual(2);
  });

  it('names the icon-only pagination buttons when paginated', () => {
    render(
      <DataDrillDownModal
        isOpen
        onClose={() => {}}
        title="Hires"
        type="hires"
        records={Array.from({ length: 120 }, (_, i) => ({
          id: `c${i}`,
          reqId: `R${i}`,
          reqTitle: 'Engineer',
        }))}
      />
    );
    expect(screen.getByRole('button', { name: 'First page' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Last page' })).toBeTruthy();
  });

  it('exposes the dialog with its title', () => {
    renderModal();
    expect(screen.getByRole('dialog', { name: 'Hires' })).toBeTruthy();
  });
});
