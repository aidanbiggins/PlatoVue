import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { OffersOutTable } from '../offers-out/OffersOutTable';
import type { EvidenceRow } from '../../../types/evidence';
import type { PerOfferPrediction } from '../../../services/expectedHiresService';

jest.mock('../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (value: string) => value }) }));
jest.mock('../common/CandidateLabel', () => ({
  CandidateLabel: ({ candidateId }: { candidateId: string }) => <span>{candidateId}</span>,
  CandidateNamesScope: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

const today = new Date();
const at = (days: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, 12);

function row(id: string, outDaysAgo: number, expiresIn: number | null, extra: Partial<EvidenceRow['outstanding']> = {}): EvidenceRow {
  return {
    candidateId: id, atsCandidateId: null, reqId: `req-${id}`, reqNumber: `R-${id}`, reqTitle: `Role ${id}`,
    currentStage: 'OFFER', reason: null, at: at(-outDaysAgo), recruiterName: 'Rae', hiringManagerName: 'Hal',
    offerOutcome: 'pending',
    outstanding: { roleOpenedAt: at(-60), proposedStart: null, expiresAt: expiresIn === null ? null : at(expiresIn), finalBackups: 0, otherOffers: 0, openings: null, ...extra },
  } as EvidenceRow;
}

const rows = [row('a', 2, 5), row('b', 9, -3), row('c', 4, null, { finalBackups: 2 }), row('d', 1, 1), row('e', 6, 10), row('f', 3, 2)];
const odds = new Map<string, PerOfferPrediction>([
  ['a', { candidateId: 'a', reqId: 'req-a', rate: 0.9, dimension: 'hm', sampleSize: 12 }],
  ['b', { candidateId: 'b', reqId: 'req-b', rate: 0.4, dimension: 'overall', sampleSize: 80 }],
  ['c', { candidateId: 'c', reqId: 'req-c', rate: 0, dimension: 'none', sampleSize: 0 }],
]);

const bodyIds = () => within(screen.getByRole('table')).getAllByRole('row').slice(1).map(r => within(r).getAllByRole('cell')[0].textContent);

describe('OffersOutTable', () => {
  test('soonest to lapse first, the lapsed one on top and the one with no expiry last', () => {
    render(<OffersOutTable rows={rows} odds={odds} onOpenOffer={jest.fn()} />);
    expect(bodyIds()).toEqual(['b', 'd', 'f', 'a', 'e', 'c']);
    expect(screen.getByText('Lapsed 3 days ago').className).toContain('text-destructive');
    // The drawer's own line: three days or less to go is a warning.
    expect(screen.getByText('In 1 day').className).toContain('text-warning');
    expect(screen.getByText('Not recorded').className).toContain('text-muted-foreground');
    expect(screen.getByText('9 days')).toBeTruthy();
  });

  test('a cut list sorts all the offers first, says how many it shows, and opens the rest', () => {
    const onSeeAll = jest.fn();
    render(<OffersOutTable rows={rows} odds={odds} onOpenOffer={jest.fn()} limit={3} onSeeAll={onSeeAll} />);
    expect(bodyIds()).toEqual(['b', 'd', 'f']);
    expect(screen.getByText('Showing 3 of 6')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /see all 6 offers out/i }));
    expect(onSeeAll).toHaveBeenCalledTimes(1);
  });

  test('the chance to accept says whose history it came from, and an offer with none is unestimated, sorted last', () => {
    render(<OffersOutTable rows={rows} odds={odds} onOpenOffer={jest.fn()} />);
    expect(screen.getByText('90%')).toBeTruthy();
    expect(screen.getByText('this HM · 12 decided')).toBeTruthy();
    expect(screen.getAllByText('Unestimated').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('columnheader', { name: /likely to accept/i }));
    // Highest first on the first click; the offers with no estimate stay last either way.
    expect(bodyIds().slice(0, 2)).toEqual(['a', 'b']);
    fireEvent.click(screen.getByRole('columnheader', { name: /likely to accept/i }));
    expect(bodyIds().slice(0, 2)).toEqual(['b', 'a']);
  });

  test('a row opens that offer', () => {
    const onOpenOffer = jest.fn();
    render(<OffersOutTable rows={rows} odds={odds} onOpenOffer={onOpenOffer} />);
    fireEvent.click(screen.getByText('Role c'));
    expect(onOpenOffer).toHaveBeenCalledWith('c');
  });

  test('nothing out says so', () => {
    render(<OffersOutTable rows={[]} odds={new Map()} onOpenOffer={jest.fn()} />);
    expect(screen.getByText('No offers out')).toBeTruthy();
  });
});
