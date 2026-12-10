/**
 * A hiring manager or recruiter name on an Open Req Status row narrows the
 * MASTER filter to that person (state.filters via updateFilters), so the
 * filter bar shows it and clears it as usual. No tab-local picker.
 */
import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OpenReqStatus from '../OpenReqStatus';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Requisition } from '../../../types/entities';

const mockPortfolioProps: Array<Record<string, unknown>> = [];
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../hooks/useOrgStructure', () => ({ useOrgStructure: jest.fn() }));
jest.mock('../../../hooks/useOpenReqTargets', () => ({ useOpenReqTargets: () => ({ ready: true, values: new Map(), error: null, reload: jest.fn(), save: jest.fn() }) }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useDataMasking: () => ({ mask: (value: string) => value }) }));
jest.mock('../OpenReqHistory', () => ({ OpenReqHistory: () => null }));
jest.mock('../OpenReqDetail', () => ({ OpenReqDetail: () => null }));
jest.mock('../OpenReqPortfolio', () => ({ OpenReqPortfolio: (props: Record<string, unknown>) => { mockPortfolioProps.push(props); return null; } }));

const requisitions = [
  { req_id: 'alpha', req_number: 'REQ-1', req_title: 'Alpha Engineer', status: RequisitionStatus.Open, hiring_manager_id: 'manager-1', recruiter_id: 'recruiter-1', raw_data: {} },
] as unknown as Requisition[];
const candidates = [
  { candidate_id: 'gh-app-1', ats_candidate_id: '1', name: null, req_id: 'alpha', disposition: CandidateDisposition.Active, current_stage: 'SCREEN', applied_at: new Date('2026-09-01T12:00:00') },
] as unknown as Candidate[];

it('sets the master hiring-manager or recruiter filter to the person whose name was chosen', () => {
  const updateFilters = jest.fn();
  jest.mocked(useDashboard).mockReturnValue({
    state: {
      isLoading: false,
      freshness: { state: 'fresh', checkedAt: new Date() },
      filters: {},
      dataStore: { requisitions, candidates, events: [], users: [{ user_id: 'manager-1', name: 'Manager One' }], config: DEFAULT_CONFIG, lastImportAt: new Date('2026-09-12T12:00:00Z') },
    },
    updateFilters,
  } as unknown as ReturnType<typeof useDashboard>);
  jest.mocked(useOrgStructure).mockReturnValue({ orgId: 'org-1', loading: false, error: null, version: null } as ReturnType<typeof useOrgStructure>);
  render(<MemoryRouter initialEntries={['/open-req-status']}><OpenReqStatus /></MemoryRouter>);
  const props = mockPortfolioProps[mockPortfolioProps.length - 1];
  const onPerson = props.onPerson as (kind: 'hiringManager' | 'recruiter', id: string) => void;
  onPerson('hiringManager', 'manager-1');
  expect(updateFilters).toHaveBeenLastCalledWith({ hiringManagerIds: ['manager-1'] });
  onPerson('recruiter', 'recruiter-1');
  expect(updateFilters).toHaveBeenLastCalledWith({ recruiterIds: ['recruiter-1'] });
});
