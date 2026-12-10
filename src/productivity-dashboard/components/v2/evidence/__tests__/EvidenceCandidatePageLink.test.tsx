/**
 * A row's candidate opens their page from the shared drawer, as the role
 * link beside it does: the drawer closes first, then the page opens, carrying
 * the page the reader came from. The Greenhouse record stays a separate mark,
 * and a drawer that does not link out (the public landing) links nowhere.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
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
let location: { pathname: string; state: unknown } = { pathname: '', state: null };
function Opener() {
  open = useEvidence().openEvidence;
  const here = useLocation();
  location = { pathname: here.pathname, state: here.state };
  return null;
}

function show(links = true) {
  render(
    <MemoryRouter initialEntries={['/open-req-status']}>
      <DataMaskingProvider>
        <EvidenceProvider links={links}><Opener /></EvidenceProvider>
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

it('opens the candidate page from the name, closing the drawer first', async () => {
  const line = show();
  expect(within(line).getByRole('link', { name: 'Open Application 1 in Greenhouse' })).toBeTruthy();
  fireEvent.click(within(line).getByRole('button', { name: 'Application 1' }));
  expect(location.pathname).toBe('/candidates/gh-app-1');
  expect(location.state).toEqual({ from: '/open-req-status', fromLabel: 'Open Req Status' });
  // The drawer was closed with the click: it leaves once its exit has played.
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('links the name nowhere in a drawer that does not link out', () => {
  const line = show(false);
  expect(within(line).queryByRole('button', { name: 'Application 1' })).toBeNull();
  expect(within(line).queryAllByRole('link')).toHaveLength(0);
});
