/**
 * Outstanding offers in the shared drawer: each offer with its role and
 * owners, when the role opened, the proposed start, the expiry (soonest to
 * lapse first), who is behind on the role and what an acceptance does to
 * its openings.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EvidenceProvider, useEvidence } from '../EvidenceProvider';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import type { EvidenceRow } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org' }, canViewCandidateNames: false }) }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: async () => ({ names: new Map(), status: 'denied' }),
  organizationHasCandidateNames: async () => false,
}));

const today = new Date();
const inDays = (days: number) => { const d = new Date(today); d.setDate(d.getDate() + days); d.setHours(12, 0, 0, 0); return d; };

const row = (id: string, expires: Date | null, extra: Partial<EvidenceRow['outstanding']> = {}): EvidenceRow => ({
  candidateId: `gh-app-${id}`, atsCandidateId: id, reqId: 'gh-job-1', reqNumber: 'JR1', reqTitle: 'Platform Software Engineer',
  currentStage: 'OFFER', reason: null, at: inDays(-20), recruiterName: 'Ezra', hiringManagerName: 'Odile', offerOutcome: 'pending',
  outstanding: { roleOpenedAt: new Date(2026, 5, 3, 12), proposedStart: inDays(14), expiresAt: expires, finalBackups: 1, otherOffers: 0, openings: 1, ...extra },
});

function Tile({ rows }: { rows: EvidenceRow[] }) {
  const { openEvidence } = useEvidence();
  return <button type="button" onClick={() => openEvidence({ title: 'Outstanding offers', sections: [{ key: 'o', label: 'Outstanding offers', shape: 'outstandingOffer', dateHeader: 'Offer out', rows }] })}>Pending 3</button>;
}

beforeEach(() => { (useIsMobile as jest.Mock).mockReturnValue(false); localStorage.setItem('dataMaskingEnabled', 'false'); });

it('lists outstanding offers soonest to lapse first, with the facts to chase them', () => {
  render(<DataMaskingProvider><EvidenceProvider><Tile rows={[row('300', inDays(10)), row('100', inDays(-3)), row('200', null, { proposedStart: null, roleOpenedAt: null })]} /></EvidenceProvider></DataMaskingProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Pending 3' }));
  const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
  expect(rows.map(r => within(r).getAllByRole('link')[0].textContent)).toEqual(expect.arrayContaining([expect.any(String)]));
  const text = rows.map(r => r.textContent ?? '');
  // lapsed first, then in 10 days, then the one with no expiry recorded
  expect(text[0]).toMatch(/lapsed 3 days ago/);
  expect(text[1]).toMatch(/in 10 days/);
  expect(text[2]).toMatch(/Expires not recorded/);
  expect(text[2]).toMatch(/Start not on the offer/);
  expect(text[2]).toMatch(/Opened date not recorded/);
  expect(text[0]).toMatch(/Opened Jun 3, 2026/);
  expect(text[0]).toMatch(/Hiring manager: Odile/);
  expect(text[0]).toMatch(/20 days waiting/);
  expect(text[0]).toMatch(/1 at Final/);
  expect(text[0]).toMatch(/Fills the last opening/);
});

it('says a future-dated offer is dated ahead, in warning text, not "today"', () => {
  const future = { ...row('400', inDays(10)), at: inDays(3) };
  render(<DataMaskingProvider><EvidenceProvider><Tile rows={[future]} /></EvidenceProvider></DataMaskingProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Pending 3' }));
  const line = screen.getByText('dated in 3 days');
  expect(line.className).toContain('text-warning');
  expect(screen.queryByText('today')).toBeNull();
});
