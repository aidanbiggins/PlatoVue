/**
 * The phone's list parts: a list whose count opens every row (and a plain
 * header when there is nothing to open), "Show more" that says when it shows
 * the rest, and a candidate row that says "Offer not sent" as Needs a move
 * says it.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { PhoneCandidate } from '../../../../services/phoneBriefService';
import { CandidateRow, PhoneList, ShowMore } from '../phoneParts';

jest.mock('../../common/CandidateLabel', () => ({
  useCandidateLabel: (candidateId: string) => ({ label: `Application ${candidateId}`, hasName: false, pending: false }),
}));

const item = (extra: Partial<PhoneCandidate>): PhoneCandidate => ({
  candidate: { candidate_id: 'c1' },
  row: { req: { req_id: 'r1', req_title: 'Build Engineer' } },
  stage: 'OFFER',
  stageLabel: 'Offer',
  ageDays: 2,
  usualDays: 4,
  votes: { yes: 2, no: 0 },
  offerChance: null,
  offerNotSent: false,
  ...extra,
} as unknown as PhoneCandidate);

describe('ShowMore', () => {
  it('says how many of how many are left, and just how many when that is the rest', () => {
    const onMore = jest.fn();
    const { rerender } = render(<ShowMore shown={5} total={60} step={25} onMore={onMore} />);
    expect(screen.getByRole('button').textContent).toBe('Show 25 more of 55');
    rerender(<ShowMore shown={5} total={12} step={25} onMore={onMore} />);
    expect(screen.getByRole('button').textContent).toBe('Show 7 more');
    fireEvent.click(screen.getByRole('button'));
    expect(onMore).toHaveBeenCalledTimes(1);
    rerender(<ShowMore shown={12} total={12} step={25} onMore={onMore} />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('PhoneList', () => {
  it('makes the header the count\'s button only when the count opens something', () => {
    const onCount = jest.fn();
    const { rerender } = render(<PhoneList title="Needs a move" count={3} countLabel="Needs a move: 3. See every row" onCount={onCount}><li>row</li></PhoneList>);
    fireEvent.click(screen.getByRole('button', { name: 'Needs a move: 3. See every row' }));
    expect(onCount).toHaveBeenCalledTimes(1);
    rerender(<PhoneList title="Needs a move" count={0} countLabel="Needs a move: 0. See every row"><li>row</li></PhoneList>);
    expect(screen.queryByRole('button')).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Needs a move' })).getByText('0')).toBeTruthy();
  });
});

describe('CandidateRow', () => {
  it('says an offer not sent as Needs a move does, and leaves the role out when asked', () => {
    const { rerender } = render(<ul><CandidateRow item={item({ offerNotSent: true })} figure="chance" onOpen={jest.fn()} /></ul>);
    expect(screen.getByText('Offer not sent')).toBeTruthy();
    expect(screen.queryByText('not sent')).toBeNull();
    expect(screen.getByText('Build Engineer')).toBeTruthy();
    rerender(<ul><CandidateRow item={item({ offerChance: { rate: 0.62 } as PhoneCandidate['offerChance'] })} figure="chance" showRole={false} onOpen={jest.fn()} /></ul>);
    expect(screen.queryByText('Offer not sent')).toBeNull();
    expect(screen.getByText('62%')).toBeTruthy();
    expect(screen.queryByText('Build Engineer')).toBeNull();
  });
});
