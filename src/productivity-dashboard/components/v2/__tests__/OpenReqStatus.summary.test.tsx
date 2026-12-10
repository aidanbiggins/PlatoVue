/**
 * The portfolio summary strip and the empty portfolio.
 *
 * The open-role count opens the requisitions it counted in the shared evidence
 * drawer, with the active applications recorded on each. The openings number
 * beside it counts requisition records, so its drawer has no rows and says why. The
 * empty portfolio uses the V2 empty-state heading, not a raw h3.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import OpenReqStatus from '../OpenReqStatus';
import { OPEN_REQ_STATUS_TILE_HELP } from '../kpiTileHelp';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Requisition } from '../../../types/entities';
import type { EvidenceRequest } from '../../../types/evidence';

const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../hooks/useOrgStructure', () => ({ useOrgStructure: jest.fn() }));
jest.mock('../../../hooks/useOpenReqTargets', () => ({ useOpenReqTargets: () => ({ ready: true, values: new Map(), error: null, reload: jest.fn(), save: jest.fn() }) }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useDataMasking: () => ({ mask: (value: string) => value }) }));
jest.mock('../OpenReqHistory', () => ({ OpenReqHistory: () => null }));
jest.mock('../OpenReqDetail', () => ({ OpenReqDetail: () => null }));
jest.mock('../OpenReqPortfolio', () => ({ OpenReqPortfolio: () => null }));

const requisitions = [
  { req_id: 'alpha', req_number: 'REQ-1', req_title: 'Alpha Engineer', status: RequisitionStatus.Open, hiring_manager_id: 'manager-1', raw_data: { openings: [{ id: 'a1', status: 'open', opened_at: '2026-07-01', application_id: null }] } },
  { req_id: 'beta', req_number: 'REQ-2', req_title: 'Beta Engineer', status: RequisitionStatus.Open, hiring_manager_id: 'manager-1', raw_data: { openings: [{ id: 'b1', status: 'open', opened_at: '2026-07-01', application_id: null }] } },
] as unknown as Requisition[];
const candidates = [
  { candidate_id: 'gh-app-1', ats_candidate_id: '1', name: null, req_id: 'alpha', disposition: CandidateDisposition.Active, current_stage: 'SCREEN', applied_at: new Date('2026-09-01T12:00:00') },
  { candidate_id: 'gh-app-2', ats_candidate_id: '2', name: null, req_id: 'alpha', disposition: CandidateDisposition.Active, current_stage: 'SCREEN', applied_at: new Date('2026-09-02T12:00:00') },
] as unknown as Candidate[];

const initialState = (rows = requisitions, people = candidates) => ({
  isLoading: false,
  freshness: { state: 'fresh', checkedAt: new Date() },
  filters: {},
  dataStore: { requisitions: rows, candidates: people, events: [], users: [{ user_id: 'manager-1', name: 'Manager One' }], config: DEFAULT_CONFIG, lastImportAt: new Date('2026-09-12T12:00:00Z') },
} as unknown as ReturnType<typeof useDashboard>['state']);
const setState = (state = initialState()) => jest.mocked(useDashboard).mockReturnValue({ state } as ReturnType<typeof useDashboard>);
const View = ({ search = '' }: { search?: string }) => <MemoryRouter initialEntries={[`/open-req-status${search}`]}><OpenReqStatus /></MemoryRouter>;
const lastRequest = (): EvidenceRequest => mockOpenEvidence.mock.calls[mockOpenEvidence.mock.calls.length - 1][0];

beforeEach(() => {
  jest.clearAllMocks();
  setState();
  jest.mocked(useOrgStructure).mockReturnValue({ orgId: 'org-1', loading: false, error: null, version: null } as ReturnType<typeof useOrgStructure>);
});

describe('portfolio summary strip', () => {
  it('opens the open requisitions it counted, one row per active application', () => {
    render(<View />);
    fireEvent.click(screen.getByRole('button', { name: 'Open roles: 2' }));
    const request = lastRequest();
    expect(request.title).toBe('Open roles');
    expect(request.sections).toHaveLength(1);
    const [section] = request.sections;
    expect(section.shape).toBe('reqSummary');
    expect(section.dateHeader).toBe('Applied');
    expect(section.countHeader).toBe('Active applications');
    // The drawer counts the requisitions, so the tile's number is the number of
    // requisitions — including the one with no recorded application.
    expect(section.requisitions?.map(requisition => requisition.reqId)).toEqual(['alpha', 'beta']);
    expect(section.rows.map(row => [row.reqId, row.candidateId])).toEqual([['alpha', 'gh-app-1'], ['alpha', 'gh-app-2']]);
    expect(section.rows[0].at?.toISOString()).toBe(new Date('2026-09-01T12:00:00').toISOString());
  });

  it('never invents rows for openings, and says why on the number and in the drawer', () => {
    render(<View />);
    const openings = screen.getByRole('button', { name: 'Openings to fill: 2' });
    // The tile's help says it, as the hover title used to.
    expect(screen.getByRole('button', { name: 'More info about Openings to fill' })).toBeTruthy();
    fireEvent.click(openings);
    const request = lastRequest();
    expect(request.title).toBe('Openings to fill');
    expect(request.sections).toHaveLength(0);
    expect(request.description).toContain('Openings are requisition records, not people');
  });

  it('says Unknown, never a bare dash or 0, when no opening count is settled', () => {
    setState(initialState(requisitions.map(req => ({ ...req, raw_data: {} }) as Requisition)));
    render(<View />);
    expect(screen.getByRole('button', { name: 'Openings to fill: Unknown' })).toBeTruthy();
    // pipeline-14: the tile has room to say why it is unknown.
    expect(screen.getByText('Known for 0 of 2 roles')).toBeTruthy();
  });

  it('keeps the attention count switching the portfolio view, in the same words as the tab', () => {
    render(<View />);
    const attention = screen.getByRole('button', { name: 'Need attention: 2' });
    fireEvent.click(attention);
    expect((screen.getByRole('button', { name: 'Needs attention' }) as HTMLButtonElement).getAttribute('aria-pressed')).toBe('true');
  });

  it('shows the three totals as KPI tiles; a tile line is a scope, and what Need attention counts is in its "?" (pipeline-14)', () => {
    const { container } = render(<View />);
    expect(within(container.querySelector('[aria-label="Portfolio summary"]') as HTMLElement).getAllByText((_, el) => !!el?.hasAttribute('data-kpi-card'))).toHaveLength(3);
    expect(screen.getByText('Paused roles and review queues not counted')).toBeTruthy();
    // Screens say less: the explanation left the tile for its help.
    expect(screen.queryByText('Waiting longer than usual, or not moving')).toBeNull();
    expect(OPEN_REQ_STATUS_TILE_HELP.needAttention).toMatch(/waiting longer than usual in a stage, or with no recent movement/);
    // The KPI subgrid Leader View uses: one kpi-grid, a kpi-cell per tile.
    const grid = container.querySelector('[aria-label="Portfolio summary"] .kpi-grid') as HTMLElement;
    expect(grid).toBeTruthy();
    expect(grid.querySelectorAll(':scope > .kpi-cell')).toHaveLength(3);
  });

  it('does not repeat "N of M roles" under a partly known openings label', () => {
    setState(initialState([requisitions[0], { ...requisitions[1], raw_data: {} } as Requisition]));
    render(<View />);
    expect(screen.getByRole('button', { name: 'Known openings · 1 of 2 roles: 1' })).toBeTruthy();
    expect(screen.queryByText(/Known for \d+ of/)).toBeNull();
  });

  it('names the paused roles the totals leave out, and shows them on request', () => {
    setState(initialState([...requisitions, { ...requisitions[0], req_id: 'gamma', req_number: 'REQ-3', req_title: 'Gamma Engineer', status: RequisitionStatus.OnHold } as Requisition]));
    render(<View />);
    fireEvent.click(screen.getByRole('button', { name: '1 paused (on-hold) role not counted' }));
    expect((screen.getByRole('button', { name: 'Paused' }) as HTMLButtonElement).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('empty portfolio', () => {
  it('uses the shared empty-state heading and keeps the Show all roles action', () => {
    render(<View search="?view=paused" />);
    const heading = screen.getByRole('heading', { name: 'No paused requisitions in this scope' });
    expect(heading.tagName).toBe('H3');
    expect(heading.className).toContain('text-lg');
    // The delay caveat belongs to the attention view only.
    expect(screen.queryByText(/No flagged delay does not guarantee/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all roles' }));
  });

  it('names the search that matched nothing and offers Clear search as the main action', () => {
    render(<View search="?reqSearch=nothing-matches-this" />);
    const heading = screen.getByRole('heading', { name: 'No roles match "nothing-matches-this"' });
    expect(heading.tagName).toBe('H3');
    expect(screen.getByRole('button', { name: 'Clear search' })).not.toBeNull();
    // Already on All roles: nothing to widen to, and no delay caveat outside the attention view.
    expect(screen.queryByRole('button', { name: 'Show all roles' })).toBeNull();
    expect(screen.queryByText(/No flagged delay does not guarantee/)).toBeNull();
  });
});
