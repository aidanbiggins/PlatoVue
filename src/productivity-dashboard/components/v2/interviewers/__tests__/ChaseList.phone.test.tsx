/**
 * Scorecards to chase on a phone: two toolbar rows. The search has a row of
 * its own; Escalate only shares the next with Expand all. There is no
 * recruiter picker: the master Recruiters filter scopes the list.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { ChaseList } from '../ChaseList';
import { DEFAULT_INTERVIEWER_LOAD_CONFIG, type ChaseItem } from '../../../../services/interviewerLoadService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, canViewCandidateNames: false }) }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: () => Promise.resolve({ names: new Map(), status: 'ok' }),
  organizationHasCandidateNames: () => Promise.resolve(false),
}));

const item = (o: Partial<ChaseItem>): ChaseItem => ({
  interviewerId: 'i1', interviewerName: 'Interviewer One', candidateId: 'gh-app-1', atsCandidateId: '9',
  reqId: 'R1', reqTitle: 'Engineer', recruiterId: 'rec1', recruiterName: 'Recruiter One',
  kit: 'Onsite Panel', endedAt: new Date('2026-09-01T10:00:00Z'), hoursOverdue: 30, escalate: false, ...o,
});
const CHASE: ChaseItem[] = [
  item({ candidateId: 'gh-app-1', hoursOverdue: 100, escalate: true }),
  item({ interviewerId: 'i2', interviewerName: 'Interviewer Two', candidateId: 'gh-app-2', hoursOverdue: 5 }),
];

beforeEach(() => localStorage.clear());

it('gives the search its own row, puts Escalate only beside Expand all, and has no recruiter picker', () => {
  render(<DataMaskingProvider><ChaseList chase={CHASE} config={DEFAULT_INTERVIEWER_LOAD_CONFIG} mask={v => v} /></DataMaskingProvider>);
  const search = screen.getByRole('textbox', { name: 'Filter scorecards to chase' });
  const escalate = screen.getByRole('button', { name: 'Escalate only' });
  const expand = screen.getByRole('button', { name: 'Expand all' });
  expect(screen.queryByRole('combobox', { name: 'Recruiter' })).toBeNull();
  const rowOf = (el: HTMLElement) => el.closest('[class="flex items-center gap-2"]');
  expect(rowOf(search)).toBeNull();
  expect(rowOf(escalate)).toBeTruthy();
  expect(rowOf(escalate)).toBe(rowOf(expand));

  fireEvent.click(expand);
  expect(screen.getByRole('button', { name: 'Collapse all' })).toBeTruthy();
  expect(screen.getAllByRole('button', { expanded: true })).toHaveLength(2);
});
