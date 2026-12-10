import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { OffersOutPanelV2 } from '../offers-out/OffersOutPanelV2';
import type { Candidate } from '../../../types/entities';

// The list is OffersOutTable's own test's business.
jest.mock('../offers-out/OffersOutTable', () => ({ OffersOutTable: () => <div data-testid="offers-out-table" /> }));

// Expected hires opens the weighted offers (the Forecast evidence rows, whose
// Accept probability column adds up to it); Pending offers opens every offer
// still out. The offers themselves sit under the two tiles.
describe('OffersOutPanelV2', () => {
  const evidence = { pending: 3, scored: 2, specific: 1, general: 1, unestimated: 1, overallSampleSize: 40 };
  const pending = ['c1', 'c2', 'c3'].map(id => ({ candidate_id: id, req_id: 'r1' })) as unknown as Candidate[];

  function setup(list: Candidate[] = pending, preparing: Candidate[] = []) {
    const open = jest.fn();
    const openPreparing = jest.fn();
    const onEvidenceClick = jest.fn();
    const onViewOffers = jest.fn();
    render(
      <OffersOutPanelV2
        offers={{ pending: list, rows: [], odds: new Map(), open, preparing, openPreparing }}
        expectedHires={1.4}
        evidence={evidence}
        onEvidenceClick={onEvidenceClick}
        onViewOffers={onViewOffers}
      />
    );
    return { open, openPreparing, onEvidenceClick, onViewOffers };
  }

  it('Expected from offers opens the forecast evidence, not the outstanding offers list', () => {
    const { open, onEvidenceClick } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Expected from offers: 1.4' }));
    expect(onEvidenceClick).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  });

  it('Pending offers opens every offer still out', () => {
    const { open, onEvidenceClick } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Pending offers: 3' }));
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]).toHaveLength(0);
    expect(onEvidenceClick).not.toHaveBeenCalled();
  });

  it('lists the offers under the tiles, and links to the Offers page', () => {
    const { onViewOffers } = setup();
    expect(screen.getByTestId('offers-out-table')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^offers$/i }));
    expect(onViewOffers).toHaveBeenCalledTimes(1);
  });

  it('draws no empty list when nothing is out', () => {
    setup([]);
    expect(screen.queryByTestId('offers-out-table')).toBeNull();
    expect(screen.getByRole('button', { name: 'Pending offers: 0' })).toBeTruthy();
  });

  // An offer drafted or in approval has no sent date, so Greenhouse reports
  // nothing; the candidate at Offer is named on its own line, never in the figures.
  it('names the candidates at Offer with nothing sent on their own line, outside the figures', () => {
    const atOffer = ['p1', 'p2'].map(id => ({ candidate_id: id, req_id: 'r2' })) as unknown as Candidate[];
    const { open, openPreparing } = setup([], atOffer);
    expect(screen.getByRole('button', { name: 'Pending offers: 0' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /2 candidates at Offer, nothing sent yet/i }));
    expect(openPreparing).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  });

  it('draws no line when no one is at Offer with nothing sent', () => {
    setup();
    expect(screen.queryByTestId('offers-preparing')).toBeNull();
  });
});
