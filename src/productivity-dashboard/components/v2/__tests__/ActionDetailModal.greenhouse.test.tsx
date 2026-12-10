// Command Center → action queue → action detail.
//
// The action row carries the application id, not a name. The modal prints the
// candidate for what the row is ("Application N"), or the name when the
// signed-in account holds the View candidate names grant (masked on this
// device when the toggle is on), and offers the one Greenhouse link the parent
// built from the row's ids.
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ActionDetailModal } from '../ActionDetailModal';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';

const mockUseAuth = jest.fn();
const mockResolve = jest.fn();
const mockOrgHasNames = jest.fn();
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: (...a: unknown[]) => mockResolve(...a),
  organizationHasCandidateNames: (...a: unknown[]) => mockOrgHasNames(...a),
}));

const ORG = '10000000-0000-0000-0000-000000000001';
/** A name only the protected store knows. */
const CANARY = 'Zelda Fixture-Private';
const GH_URL = 'https://app.greenhouse.io/people/900000115004?application_id=900000116004';

const action: any = {
  action_id: 'a1', title: 'Interview feedback needed', owner_type: 'hiring_manager', owner_id: 'hm-1', owner_name: 'Hiring Manager Beta',
  req_id: 'r1', req_title: 'Senior Reliability Engineer', application_id: 'gh-app-900000116004',
  priority: 'P0', recommended_steps: ['Submit interview feedback for this candidate.'], days_waiting: 372, days_overdue: 370,
};

async function mountModal(greenhouseUrl: string | null, masked = false) {
  localStorage.setItem('dataMaskingEnabled', String(masked));
  const view = render(
    <DataMaskingProvider>
      <ActionDetailModal action={action} greenhouseUrl={greenhouseUrl} onClose={jest.fn()} onMarkDone={jest.fn()} />
    </DataMaskingProvider>
  );
  // Let the name scope settle its one request (or its denial).
  await act(async () => {});
  return view;
}

beforeEach(() => {
  localStorage.clear();
  // Default: an account without the grant; the organization holds no names.
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: false });
  mockResolve.mockResolvedValue({ names: new Map(), status: 'ok' });
  mockOrgHasNames.mockResolvedValue(false);
});

describe('ActionDetailModal Greenhouse link', () => {
  it('offers the Greenhouse link when the row carries one', async () => {
    await mountModal(GH_URL);

    const link = screen.getByText('Open in Greenhouse').closest('a')!;
    expect(link.getAttribute('href')).toBe(GH_URL);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    // The parent's link is the only one: the label itself does not add a second.
    expect(screen.getAllByRole('link')).toHaveLength(1);
    // Without the grant the candidate is printed for what the row is.
    expect(screen.getByText('Application 900000116004')).toBeTruthy();
    expect(screen.queryByText(/gh-app/i)).toBeNull();
    expect(mockResolve).not.toHaveBeenCalled();
  });

  it('shows no link for rows without the ids', async () => {
    await mountModal(null);

    expect(screen.queryByText('Open in Greenhouse')).toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Application 900000116004')).toBeTruthy();
  });

  it('shows the resolved name to a permitted account beside the link', async () => {
    mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true });
    mockResolve.mockResolvedValue({ names: new Map([['gh-app-900000116004', CANARY]]), status: 'ok' });
    await mountModal(GH_URL);

    await waitFor(() => expect(screen.getByText(CANARY)).toBeTruthy());
    expect(mockResolve).toHaveBeenCalledWith(ORG, ['gh-app-900000116004'], expect.anything());
    expect(screen.queryByText('Application 900000116004')).toBeNull();
    expect(screen.getByText('Open in Greenhouse').closest('a')!.getAttribute('href')).toBe(GH_URL);
  });

  it('masks the resolved name on this device when the toggle is on', async () => {
    mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true });
    mockResolve.mockResolvedValue({ names: new Map([['gh-app-900000116004', CANARY]]), status: 'ok' });
    const { container } = await mountModal(GH_URL, true);

    // The candidate and the action's owner, both masked.
    await waitFor(() => expect(screen.getAllByText(/^Person_/)).toHaveLength(2));
    expect(container.innerHTML).not.toContain(CANARY);
    expect(screen.queryByText('Application 900000116004')).toBeNull();
  });
});

describe('ActionDetailModal links', () => {
  function Where() {
    const location = useLocation();
    return <p data-testid="where">{location.pathname}|{JSON.stringify(location.state)}</p>;
  }

  it('links the candidate to the Greenhouse record when both ids are known', async () => {
    render(
      <DataMaskingProvider>
        <ActionDetailModal action={action} greenhouseUrl={GH_URL} atsCandidateId="900000115004" onClose={jest.fn()} onMarkDone={jest.fn()} />
      </DataMaskingProvider>
    );
    await act(async () => {});
    const label = screen.getByRole('link', { name: 'Open Application 900000116004 in Greenhouse' });
    expect(label.getAttribute('href')).toBe(GH_URL);
    // The parent's own link stays beside it.
    expect(screen.getByText('Open in Greenhouse').closest('a')!.getAttribute('href')).toBe(GH_URL);
  });

  it('opens the role page from the requisition, closing what is open first', async () => {
    const onLeave = jest.fn();
    render(
      <MemoryRouter initialEntries={['/']}>
        <DataMaskingProvider>
          <ActionDetailModal action={action} onClose={jest.fn()} onLeave={onLeave} onMarkDone={jest.fn()} />
        </DataMaskingProvider>
        <Routes><Route path="*" element={<Where />} /></Routes>
      </MemoryRouter>
    );
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Senior Reliability Engineer' }));
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('where').textContent).toBe('/open-req-status/r1|{"from":"/","fromLabel":"Command Center"}');
  });

  it('prints the requisition as text outside a router', async () => {
    await mountModal(null);
    expect(screen.getByText('Senior Reliability Engineer').tagName).toBe('SPAN');
  });
});
