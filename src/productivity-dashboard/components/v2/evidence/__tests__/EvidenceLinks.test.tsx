/**
 * The shared drawer links its rows out (the role page, Greenhouse) unless the
 * provider says not to. The default is unchanged: links on. The public
 * landing turns them off, where those pages sit behind sign-in.
 */
import React from 'react';
import { act, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { EvidenceProvider, useEvidence } from '../EvidenceProvider';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import { configureAtsLinks } from '../../../../services/atsLinks';
import type { EvidenceRow } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const row: EvidenceRow = {
  candidateId: 'gh-app-1', atsCandidateId: '1',
  reqId: 'gh-job-4000001', reqNumber: 'JR900005', reqTitle: 'Help Desk Analyst I',
  currentStage: 'SCREEN', reason: null, at: new Date(2026, 8, 2),
  recruiterName: 'Rita Recruiter', hiringManagerName: 'Hal Manager',
};

let open: ReturnType<typeof useEvidence>['openEvidence'] = () => {};
function Opener() {
  open = useEvidence().openEvidence;
  return null;
}

function show(links?: boolean) {
  render(
    <MemoryRouter initialEntries={['/command-center']}>
      <DataMaskingProvider>
        {links === undefined
          ? <EvidenceProvider><Opener /></EvidenceProvider>
          : <EvidenceProvider links={links}><Opener /></EvidenceProvider>}
      </DataMaskingProvider>
    </MemoryRouter>,
  );
  act(() => open({ title: 'Hires', sections: [{ key: 'hires', label: 'Hires', dateHeader: 'Hired on', shape: 'people', rows: [row] }] }));
  return screen.getByText('Application 1').closest('tr') as HTMLElement;
}

beforeEach(() => {
  (useIsMobile as jest.Mock).mockReturnValue(false);
  configureAtsLinks({ greenhouseAppHost: 'app2.greenhouse.io' });
});
afterEach(() => configureAtsLinks({ greenhouseAppHost: null }));

it('links rows to Greenhouse and the role page by default', () => {
  const line = show();
  expect(within(line).getByRole('link', { name: 'Open JR900005 in Greenhouse' })).toBeTruthy();
  expect(within(line).getByRole('link', { name: 'Open Application 1 in Greenhouse' })).toBeTruthy();
  expect(within(line).getByRole('button', { name: 'Open the role page' })).toBeTruthy();
});

it('links={false} prints the same row with no way out', () => {
  const line = show(false);
  expect(within(line).queryAllByRole('link')).toHaveLength(0);
  expect(within(line).queryByRole('button', { name: 'Open the role page' })).toBeNull();
  expect(within(line).getByText(/JR900005/)).toBeTruthy();
});
