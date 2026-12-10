/**
 * Open req status has one help source. The header's "?" and Tools › How to
 * read this view used to open two drawers that stated the pass-through rule
 * in opposite ways; both now open the same content, which carries the live
 * rule (a skipped stage counts as progress) and this scope's numbers. The
 * no-scope label is "Whole workspace", as on Leader View and Ask PlatoVue.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OpenReqStatus from '../OpenReqStatus';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Requisition } from '../../../types/entities';

jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../hooks/useOrgStructure', () => ({ useOrgStructure: jest.fn() }));
jest.mock('../../../hooks/useOpenReqTargets', () => ({ useOpenReqTargets: () => ({ ready: true, values: new Map(), error: null, reload: jest.fn(), save: jest.fn() }) }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useDataMasking: () => ({ mask: (value: string) => value }) }));
jest.mock('../OpenReqHistory', () => ({ OpenReqHistory: () => null }));
jest.mock('../OpenReqDetail', () => ({ OpenReqDetail: () => null }));
jest.mock('../OpenReqPortfolio', () => ({ OpenReqPortfolio: () => null }));

const requisitions = [
  { req_id: 'alpha', req_number: 'REQ-1', req_title: 'Alpha Engineer', status: RequisitionStatus.Open, hiring_manager_id: 'manager-1', opened_at: new Date('2026-07-01T00:00:00Z'), raw_data: { openings: [{ id: 'a1', status: 'open', opened_at: '2026-07-01', application_id: null }] } },
  { req_id: 'beta', req_number: 'REQ-2', req_title: 'Beta Engineer', status: RequisitionStatus.Open, hiring_manager_id: 'manager-1', opened_at: new Date('2026-07-01T00:00:00Z') },
] as unknown as Requisition[];
const candidates = [
  { candidate_id: 'gh-app-1', ats_candidate_id: '1', name: null, req_id: 'alpha', disposition: CandidateDisposition.Active, current_stage: 'SCREEN', applied_at: new Date('2026-09-01T12:00:00') },
] as unknown as Candidate[];

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useDashboard).mockReturnValue({ state: {
    isLoading: false,
    freshness: { state: 'fresh', checkedAt: new Date() },
    filters: {},
    dataStore: { requisitions, candidates, events: [], users: [{ user_id: 'manager-1', name: 'Manager One' }], config: DEFAULT_CONFIG, lastImportAt: new Date('2026-09-12T12:00:00Z') },
  } } as unknown as ReturnType<typeof useDashboard>);
  jest.mocked(useOrgStructure).mockReturnValue({ orgId: 'org-1', loading: false, error: null, version: null } as ReturnType<typeof useOrgStructure>);
});

const View = () => <MemoryRouter initialEntries={['/open-req-status']}><OpenReqStatus /></MemoryRouter>;

describe('Open req status help', () => {
  it('opens the same help from How to read this view as from the header, with the live pass-through rule', () => {
    render(<View />);
    fireEvent.click(screen.getByRole('button', { name: 'How to read this view' }));
    const drawer = screen.getByRole('dialog');
    expect(within(drawer).getByText(/a skipped stage counts as progress/)).toBeTruthy();
    expect(within(drawer).getByText(/even when no exit date was recorded/)).toBeTruthy();
    expect(within(drawer).queryByText(/an actual visit to the next stage/)).toBeNull();
    // The old notes drawer's scope numbers ride along, under the rules.
    expect(within(drawer).getByText(/Opening states are resolved for 1 of 2 open roles/)).toBeTruthy();
    expect(within(drawer).getByText(/Tools › Data gaps/)).toBeTruthy();
    expect(within(drawer).getByText("What you're looking at")).toBeTruthy();
    // The old notes drawer's general guidance is carried over, not dropped.
    expect(within(drawer).getByText(/not a diagnosis or an assigned task/)).toBeTruthy();
    expect(within(drawer).getByText(/not a forecast-risk filter/)).toBeTruthy();
    expect(within(drawer).getByText(/Select a count to inspect current or historical applications/)).toBeTruthy();
    expect(within(drawer).getByText(/Target-start dates and detailed evidence are available inside each role/)).toBeTruthy();
  });

  it('calls the no-scope case Whole workspace, as Leader View does', () => {
    render(<View />);
    expect(screen.getByText('Scope: Whole workspace')).toBeTruthy();
    expect(screen.queryByText('Across your authorized organization')).toBeNull();
  });
});
