/**
 * A recording tool's calls in the shared drawer: a matched call's application
 * opens the in-app candidate page like every other section (the drawer closes
 * first), and links nowhere where the drawer does not link out; the link into
 * the tool is a 44px target on every size; and on a phone a lone section whose
 * name is the drawer title keeps its header for screen readers only.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { EvidenceProvider, useEvidence } from '../EvidenceProvider';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import type { RecordingEvidenceRow } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const call: RecordingEvidenceRow = {
  id: 'brighthire:r1', startedAt: new Date(2026, 11, 2, 10, 3), durationSeconds: 42 * 60,
  bookedStartedAt: new Date(2026, 11, 2, 10), bookedEndedAt: new Date(2026, 11, 2, 10, 45),
  stage: 'Onsite', reqId: null, reqNumber: 'JR1', reqTitle: null, interviewers: [], unknownInterviewers: 0,
  match: 'Matched', candidateId: 'gh-app-1', url: 'https://app.brighthire.ai/calls/r1', tool: 'BrightHire',
};

let open: ReturnType<typeof useEvidence>['openEvidence'] = () => {};
let pathname = '';
function Opener() {
  open = useEvidence().openEvidence;
  pathname = useLocation().pathname;
  return null;
}

function show(links = true) {
  render(
    <MemoryRouter initialEntries={['/interviewers']}>
      <DataMaskingProvider>
        <EvidenceProvider links={links}><Opener /></EvidenceProvider>
      </DataMaskingProvider>
    </MemoryRouter>,
  );
  act(() => open({ title: 'Recordings', sections: [{ key: 'recordings', label: 'Recordings', dateHeader: 'Recorded', shape: 'recording', rows: [], recordings: [call] }] }));
}

beforeEach(() => {
  localStorage.setItem('dataMaskingEnabled', 'false');
  (useIsMobile as jest.Mock).mockReturnValue(false);
});

it('opens the matched application\'s page from the drawer, closing it first', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Application 1' }));
  expect(pathname).toBe('/candidates/gh-app-1');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('links the application nowhere in a drawer that does not link out', () => {
  show(false);
  expect(screen.queryByRole('button', { name: 'Application 1' })).toBeNull();
});

it('gives the link into the tool a 44px target on a desktop too', () => {
  show();
  expect(screen.getByRole('link', { name: /Open in BrightHire/ }).className).toContain('min-h-[44px]');
});

it('keeps a lone section\'s header for screen readers only on a phone, where the title carries its count', () => {
  (useIsMobile as jest.Mock).mockReturnValue(true);
  show();
  const header = screen.getByText('Recordings (1)');
  expect(header.className).toContain('sr-only');
});
