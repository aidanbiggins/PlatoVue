/**
 * An initials-only reader (migration 110) sees "J…S": the initials the
 * function returned and nothing more (owner, 2026-10-08: the application
 * number beside them was noise). The scope says once that names show as
 * initials. A full-name reader and a denied reader are unchanged.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { CandidateLabel, CandidateNamesScope } from '../CandidateLabel';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';

const mockUseAuth = jest.fn();
const mockUseCandidateNames = jest.fn();
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../../../hooks/useCandidateNames', () => ({ useCandidateNames: (...a: unknown[]) => mockUseCandidateNames(...a) }));
jest.mock('../../../../services/candidateNamesService', () => ({
  organizationHasCandidateNames: () => Promise.resolve(true),
  prefetchCandidateNames: () => undefined,
}));

const ids = ['gh-app-48213', 'gh-app-48214'];
const auth = (candidateNameLevel: 'none' | 'initials' | 'full') => ({
  currentOrg: { id: 'org-1' }, userRole: 'member', candidateNameLevel, canViewCandidateNames: candidateNameLevel !== 'none',
});

function renderLabels() {
  localStorage.setItem('dataMaskingEnabled', 'false');
  render(
    <DataMaskingProvider>
      <CandidateNamesScope candidateIds={ids}>
        <CandidateLabel candidateId="gh-app-48213" link={false} />
        <CandidateLabel candidateId="gh-app-48214" link={false} />
      </CandidateNamesScope>
    </DataMaskingProvider>,
  );
}

beforeEach(() => {
  mockUseAuth.mockReset();
  mockUseCandidateNames.mockReset();
});

it('labels an initials-only reader\'s rows with the initials alone, and says so once', async () => {
  mockUseAuth.mockReturnValue(auth('initials'));
  mockUseCandidateNames.mockReturnValue({ names: new Map([['gh-app-48213', 'J…S'], ['gh-app-48214', 'J…S']]), status: 'ok', loading: false });
  renderLabels();
  expect(screen.getAllByText('J…S')).toHaveLength(2);
  expect(screen.queryByText(/48213/)).toBeNull();
  expect(await screen.findByText(/Candidate names show as initials for your account/)).toBeTruthy();
});

it('labels a full-name reader\'s rows with the name alone', () => {
  mockUseAuth.mockReturnValue(auth('full'));
  mockUseCandidateNames.mockReturnValue({ names: new Map([['gh-app-48213', 'Jane Smith']]), status: 'ok', loading: false });
  renderLabels();
  expect(screen.getByText('Jane Smith')).toBeTruthy();
  expect(screen.getByText('Application 48214')).toBeTruthy();
  expect(screen.queryByText(/show as initials/)).toBeNull();
});

it('keeps the hidden-names notice for a reader with no level', async () => {
  mockUseAuth.mockReturnValue(auth('none'));
  mockUseCandidateNames.mockReturnValue({ names: new Map(), status: 'denied', loading: false });
  renderLabels();
  expect(screen.getByText('Application 48213')).toBeTruthy();
  expect(await screen.findByText(/Candidate names are hidden for your account/)).toBeTruthy();
});
