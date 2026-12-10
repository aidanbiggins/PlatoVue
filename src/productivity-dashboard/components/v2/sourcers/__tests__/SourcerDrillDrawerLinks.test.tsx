/**
 * The rows behind a Sourcers number: the role and the recruiter on each row
 * open their pages, and the drawer closes as they do. A row with no recruiter
 * says so, unlinked; the sourcer's name stays text (there is no sourcer page:
 * the Sourcers table's row opens their Sourcer view).
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { SourcerDrillDrawer } from '../SourcerDrillDrawer';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { recruiterPath, rolePath } from '../../../../routes/entityPaths';
import type { SourcedApplicationRow } from '../../../../services/sourcerReportService';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false, default: () => false }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, canViewCandidateNames: false }) }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: () => Promise.resolve({ names: new Map(), status: 'ok' }),
  organizationHasCandidateNames: () => Promise.resolve(false),
}));

const row = (o: Partial<SourcedApplicationRow> = {}): SourcedApplicationRow => ({
  candidateId: 'gh-app-1', atsCandidateId: null, reqId: 'gh-job-1', reqTitle: 'Platform Engineer', fn: 'Engineering',
  recruiterId: 'gh-recruiter-7', recruiterName: 'Rita Recruiter', sourcerId: 'gh-sourcer-3', sourcerName: 'Sam Sourcer',
  addedAt: new Date(2026, 8, 1), prospect: false, source: 'LinkedIn', furthestStage: null, outcome: 'active',
  hiredAt: null, firstScreenAt: null, daysToScreen: null, ...o,
} as SourcedApplicationRow);

function Where() {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}

it('the role and the recruiter close the drawer and open their pages; the sourcer stays text', () => {
  const onClose = jest.fn();
  render(
    <DataMaskingProvider>
      <MemoryRouter initialEntries={['/diagnose/sourcers']}>
        <SourcerDrillDrawer drill={{ title: 'Sourced candidates', rows: [row(), row({ candidateId: 'gh-app-2', recruiterId: null, recruiterName: null })] }} mask={v => v} onClose={onClose} />
        <Where />
      </MemoryRouter>
    </DataMaskingProvider>,
  );
  const table = screen.getByRole('table');
  expect(within(table).queryByRole('button', { name: 'Sam Sourcer' })).toBeNull();
  expect(within(table).getByText(/^no recruiter/)).toBeTruthy();
  fireEvent.click(within(table).getByRole('button', { name: 'Rita Recruiter' }));
  expect(screen.getByTestId('where').textContent).toBe(recruiterPath('gh-recruiter-7'));
  fireEvent.click(within(table).getAllByRole('button', { name: 'Platform Engineer' })[0]);
  expect(screen.getByTestId('where').textContent).toBe(rolePath('gh-job-1'));
  expect(onClose).toHaveBeenCalledTimes(2);
});

it('without a router the drawer prints the names as text', () => {
  render(<DataMaskingProvider><SourcerDrillDrawer drill={{ title: 'Sourced candidates', rows: [row()] }} mask={v => v} onClose={() => {}} /></DataMaskingProvider>);
  expect(screen.queryByRole('button', { name: 'Rita Recruiter' })).toBeNull();
  expect(screen.getByText('Rita Recruiter')).toBeTruthy();
});
