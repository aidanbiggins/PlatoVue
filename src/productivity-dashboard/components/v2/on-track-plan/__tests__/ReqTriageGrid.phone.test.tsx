/**
 * On-track's list on a phone: one control row (search and a View button that
 * holds the sort), then a line saying what the list holds and in what order,
 * with two lines' room so a search or a sort never moves the cards. The cards
 * have no Sort by row of their own; the default is needing attention first.
 */
import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReqTriageGrid } from '../ReqTriageGrid';
import { ReqHealthStatus } from '../../../../types/dataHygieneTypes';
import type { ReqHealthAssessment } from '../../../../types/dataHygieneTypes';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../../contexts/DataMaskingContext', () => ({ useMask: () => ({ mask: (value: string) => value, isMasked: false }) }));
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], candidates: [], users: [] } } }),
}));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn() }) }));

const req = (id: string, title: string) => ({
  req_id: id, req_title: title, status: 'Open', function: 'Engineering', level: 'IC3', location_type: 'Remote',
  location_region: 'US', job_family: 'Backend', hiring_manager_id: 'hm1', recruiter_id: 'rec1',
  target_start_date: null, opened_at: new Date(Date.UTC(2026, 2, 1)),
}) as any;
const REQS = [req('A', 'Alpha engineer'), req('B', 'Beta designer'), req('C', 'Gamma analyst')];
const status: Record<string, ReqHealthStatus> = { A: ReqHealthStatus.ACTIVE, B: ReqHealthStatus.ZOMBIE, C: ReqHealthStatus.STALLED };
const health = new Map<string, ReqHealthAssessment>(REQS.map(r => [r.req_id, {
  reqId: r.req_id, status: status[r.req_id], daysSinceLastActivity: 2, daysOpen: r.req_id === 'A' ? 30 : 10,
  activeCandidateCount: 5, lastActivityDate: new Date(), reasons: [], excludedFromMetrics: false,
}]));

function renderGrid() {
  render(
    <ReqTriageGrid
      reqs={REQS}
      healthMap={health}
      candidateCountMap={new Map(REQS.map(r => [r.req_id, 5]))}
      users={[]}
      targetTotalTTF={45}
      onSelect={jest.fn()}
    />,
  );
}
const cardTitles = () => screen.getAllByRole('listitem').map(li => li.textContent ?? '').map(t => ['Alpha', 'Beta', 'Gamma'].find(n => t.includes(n)));
const stateLine = () => screen.getByText(/open reqs ·|match/);

describe('On-track list on a phone', () => {
  it('has one control row and a state line, and no Sort by row on the cards', () => {
    renderGrid();
    expect(screen.getByRole('textbox', { name: 'Search open requisitions' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View options: 3 open reqs · needing attention first' })).toBeTruthy();
    expect(stateLine().textContent).toBe('3 open reqs · needing attention first');
    expect(screen.queryByText('Sort by')).toBeNull();
    expect(screen.queryByText(/Pick one to see its plan/)).toBeNull();
    expect(cardTitles()).toEqual(['Beta', 'Gamma', 'Alpha']);
    // What est. means is in the page's help, not under the list.
    expect(screen.queryByText(/Dates marked est\. are benchmarks/)).toBeNull();
  });

  it('a search says how many match, in the same line', () => {
    renderGrid();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search open requisitions' }), { target: { value: 'beta' } });
    expect(stateLine().textContent).toBe('1 of 3 match “beta” · needing attention first');
  });

  it('the View sheet sorts, and the default maps back to needing attention first', async () => {
    renderGrid();
    fireEvent.click(screen.getByRole('button', { name: /^View options:/ }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Days open' }));
    await waitFor(() => expect(stateLine().textContent).toBe('3 open reqs · by days open, high to low'));
    expect(cardTitles()).toEqual(['Alpha', 'Beta', 'Gamma']);
    fireEvent.click(within(sheet).getByRole('button', { name: 'Low to high' }));
    await waitFor(() => expect(stateLine().textContent).toBe('3 open reqs · by days open, low to high'));

    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Needing attention first' }));
    await waitFor(() => expect(stateLine().textContent).toBe('3 open reqs · needing attention first'));
    expect(cardTitles()).toEqual(['Beta', 'Gamma', 'Alpha']);
    expect(within(sheet).queryByRole('button', { name: 'Low to high' })).toBeNull();
  });

  it('a name sort starts A to Z and says it as written; picking it again keeps the order the Order switch set', async () => {
    renderGrid();
    fireEvent.click(screen.getByRole('button', { name: /^View options:/ }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Requisition' }));
    await waitFor(() => expect(stateLine().textContent).toBe('3 open reqs · by requisition, A to Z'));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Z to A' }));
    await waitFor(() => expect(stateLine().textContent).toBe('3 open reqs · by requisition, Z to A'));
    fireEvent.click(within(sheet).getByRole('combobox', { name: 'Sort by' }));
    fireEvent.click(await screen.findByRole('option', { name: 'Requisition' }));
    expect(stateLine().textContent).toBe('3 open reqs · by requisition, Z to A');
  });
});
