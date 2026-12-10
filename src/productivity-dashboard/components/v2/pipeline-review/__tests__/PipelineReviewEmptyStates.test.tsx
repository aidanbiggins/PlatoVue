/**
 * The funnel report before there is a report. Groups are leaders' reporting
 * chains, so without a published org structure the page offers one way out
 * (set one up) instead of telling the reader to add a group it cannot build;
 * with a structure and no group, it says what the builder above needs.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import PipelineReviewV2 from '../PipelineReviewV2';
import { useOrgStructure } from '../../../../hooks/useOrgStructure';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { PIPELINE_REVIEW_HELP } from '../../../../help/pageHelp';

const mockState = { isLoading: false, filters: { dateRange: { startDate: new Date('2026-06-01'), endDate: new Date('2026-09-29') } }, dataStore: { requisitions: [], candidates: [], events: [], users: [], config: DEFAULT_CONFIG, lastImportAt: null } };
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: mockState, interviewStages: null }),
}));
jest.mock('../../../../hooks/useOrgStructure', () => ({ useOrgStructure: jest.fn() }));
const mockAuth = { currentOrg: { id: 'org-1', name: 'Org' }, canManageMembers: true };
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (name: string) => name, isMasked: false }) }));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../../exec-brief/ShareReportButton', () => ({ ShareReportButton: () => null }));
jest.mock('../../../../services/reportShareService', () => ({ createPipelineReviewShare: jest.fn(), PIPELINE_REVIEW_KIND: 'pipeline-review' }));

const renderPage = () => render(
  <MemoryRouter initialEntries={['/pipeline-review']}>
    <Routes>
      <Route path="/pipeline-review" element={<PipelineReviewV2 />} />
      <Route path="/settings/org-structure" element={<p>Org structure settings</p>} />
    </Routes>
  </MemoryRouter>,
);

it('offers one way out, to the org structure, when none is published', () => {
  jest.mocked(useOrgStructure).mockReturnValue({ orgId: 'org-1', loading: false, error: null, version: null } as unknown as ReturnType<typeof useOrgStructure>);
  renderPage();
  expect(screen.getByRole('heading', { name: 'Publish your org structure to build a funnel report' })).not.toBeNull();
  // The empty state is its one sentence; what a group is lives in the page's help.
  expect(screen.queryByText(/Each group in a report is one or more leaders/)).toBeNull();
  expect(PIPELINE_REVIEW_HELP.howItWorks).toMatch(/Each group is one or more leaders in the published org structure/);
  // No builder and no "add a group" instruction the reader cannot follow.
  expect(screen.queryByRole('button', { name: 'Add a group' })).toBeNull();
  expect(screen.queryByText('No groups yet')).toBeNull();
  expect(screen.getByText(/Master filters don't apply to this report/)).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Set up org structure' }));
  expect(screen.getByText('Org structure settings')).not.toBeNull();
});

it('points at the builder when a structure is published but no group exists', () => {
  jest.mocked(useOrgStructure).mockReturnValue({ orgId: 'org-1', loading: false, error: null, version: { revision: 1, payload: { asOf: '2026-09-01', nodes: [{ id: 'n1', parentId: null, name: 'Lead', kind: 'person' }], matches: {} } } } as unknown as ReturnType<typeof useOrgStructure>);
  renderPage();
  expect(screen.getByRole('heading', { name: 'No groups yet' })).not.toBeNull();
  // The builder holds the one Add a group button.
  expect(screen.getAllByRole('button', { name: 'Add a group' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: 'Add a group' }));
  expect(screen.getByRole('heading', { name: 'Pick a leader to build the report' })).not.toBeNull();
});

it('tells a member who publishes the org structure instead of a button to an admin page', () => {
  jest.mocked(useOrgStructure).mockReturnValue({ orgId: 'org-1', loading: false, error: null, version: null } as unknown as ReturnType<typeof useOrgStructure>);
  mockAuth.canManageMembers = false;
  try {
    renderPage();
    expect(screen.queryByRole('button', { name: 'Set up org structure' })).toBeNull();
    expect(screen.getByText('An organization admin publishes the org structure in Settings › Org structure.')).not.toBeNull();
  } finally {
    mockAuth.canManageMembers = true;
  }
});
