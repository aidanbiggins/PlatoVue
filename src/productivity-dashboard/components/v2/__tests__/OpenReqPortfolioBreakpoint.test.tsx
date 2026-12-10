/**
 * Where the role cards switch: the app's phone is below 768 (an iPad mini
 * held upright gets the phone card), while the public landing's example keeps
 * its own 640 line and is unchanged.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { OpenReqPortfolio } from '../OpenReqPortfolio';
import type { OpenReqRow } from '../../../services/openReqStatusService';
import { CompactPresentationContext } from '../../../contexts/CompactPresentationContext';

// A 700px-wide screen: under the app's 768, over the landing's 640.
jest.mock('../../../hooks/useIsMobile', () => {
  const below = (breakpoint = 768) => 700 < breakpoint;
  return { useIsMobile: below, default: below };
});
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));

const row = {
  req: { req_id: 'req-1', req_number: 'JR101', req_title: 'Platform Engineer', function: 'Engineering', recruiter_id: 'recruiter-1', opened_at: new Date('2026-09-01') },
  managerIds: ['manager-1'], remaining: 2, applications: [],
  stages: [], signals: [], condition: 'Unable to assess', lastActivity: null,
} as unknown as OpenReqRow;
const users = new Map([['manager-1', 'Ana Lee'], ['recruiter-1', 'Cy Diaz']]);
const portfolio = <OpenReqPortfolio rows={[row]} cutoff={new Date('2026-10-23')} users={users} mask={name => name} onSelect={jest.fn()} onOpenRole={jest.fn()} />;

it('draws the phone card below 768 in the app', () => {
  render(portfolio);
  expect(screen.getByRole('button', { name: 'More for Platform Engineer' })).toBeTruthy();
  expect(screen.getByText(/^HM /).closest('p')?.textContent).toBe('HM Ana Lee · Rec Cy Diaz');
});

it('keeps the landing example on its own 640 line', () => {
  render(<CompactPresentationContext.Provider value>{portfolio}</CompactPresentationContext.Provider>);
  expect(screen.queryByRole('button', { name: 'More for Platform Engineer' })).toBeNull();
  // The tablet card's two-column people list, as before.
  expect(screen.getByText('Recruiter').tagName).toBe('DT');
});
