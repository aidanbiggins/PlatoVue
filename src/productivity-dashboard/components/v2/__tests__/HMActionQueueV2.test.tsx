import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HMActionQueueV2 } from '../HMActionQueueV2';
import { HMActionType, type HMPendingAction } from '../../../types/hmTypes';
import type { Candidate } from '../../../types/entities';
import { evidenceLookup } from '../../../services/evidenceRows';

let mockMasked = false;
const mockOpenEvidence = jest.fn();
const mockMask = (value: string) => mockMasked ? 'Private person' : value;
const mockUseAuth = jest.fn();
const mockResolve = jest.fn();
const mockOrgHasNames = jest.fn();

jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: mockMask }),
}));
jest.mock('../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence }) }));
jest.mock('../AnimatedEntry', () => ({
  AnimatedEntry: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
// Names are resolved at render only (candidate names design, D7): the queue
// row carries ids, and <CandidateLabel> asks the protected store for the
// visible page when the signed-in account holds the grant.
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: (...args: unknown[]) => mockResolve(...args),
  organizationHasCandidateNames: (...args: unknown[]) => mockOrgHasNames(...args),
}));

const ORG = '10000000-0000-0000-0000-000000000001';
const NAME = 'Alex Candidate';

/** Let the page's name request settle inside act. */
const settle = () => act(async () => {});

const action: HMPendingAction = {
  actionType: HMActionType.FEEDBACK_DUE,
  hmUserId: 'manager-1', hmName: 'Jordan Manager', reqId: 'req-1', reqNumber: 'JR100',
  reqTitle: 'Senior Embedded Software Engineer, Platform',
  candidateId: 'gh-app-12345',
  triggerDate: new Date('2026-08-01T12:00:00Z'), daysWaiting: 10, daysOverdue: 8,
  suggestedAction: 'Submit interview feedback for this candidate.',
};

/** Signed-in viewer with the grant; the store holds `names` for this org. */
function permitted(names: Record<string, string>) {
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true });
  mockResolve.mockResolvedValue({ names: new Map(Object.entries(names)), status: 'ok' });
}

function renderQueue(hasPersonId = true) {
  const candidate = {
    candidate_id: action.candidateId, req_id: action.reqId,
    ats_candidate_id: hasPersonId ? '98765' : null,
  } as Candidate;
  return render(<HMActionQueueV2 actions={[action]} selectedHmUserIds={new Set()}
    evidence={{ candidateById: new Map([[candidate.candidate_id, candidate]]), lookup: evidenceLookup([], []), rangeLabel: 'Selected period', asOfLabel: 'Sep 11, 2026' }} />);
}

beforeEach(() => {
  mockMasked = false;
  mockOpenEvidence.mockClear();
  mockOrgHasNames.mockResolvedValue(true);
  permitted({});
});

it('shows the resolved full candidate name and a direct application link', async () => {
  permitted({ [action.candidateId]: NAME });
  renderQueue();
  await waitFor(() => expect(screen.getByText(NAME)).toBeTruthy());
  expect(mockResolve).toHaveBeenCalledWith(ORG, [action.candidateId], expect.anything());
  expect(screen.getByText(NAME).className).not.toContain('truncate');
  const link = screen.getByRole('link', { name: `Open ${NAME} in Greenhouse` });
  expect(link.getAttribute('href')).toBe('https://app.greenhouse.io/people/98765?application_id=12345');
  expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  fireEvent.click(link);
  expect(mockOpenEvidence).not.toHaveBeenCalled();
  expect(screen.queryByRole('status')).toBeNull();
});

it('carries the next step into the row\'s drawer; the row shows only its badge', async () => {
  renderQueue();
  await settle();
  // What to do is in the drawer the row opens, not repeated under every row.
  expect(screen.queryByText(action.suggestedAction)).toBeNull();
  expect(screen.getAllByText('Feedback due').length).toBeGreaterThan(0);
  fireEvent.click(screen.getByText('8 days overdue'));
  expect(mockOpenEvidence).toHaveBeenCalledTimes(1);
  expect(mockOpenEvidence.mock.calls[0][0].note).toBe(action.suggestedAction);
  expect(mockOpenEvidence.mock.calls[0][0].title).toBe(`Feedback due · ${action.reqTitle}`);
});

it('labels a Greenhouse application with no name on record honestly instead of displaying an internal ID as a name', async () => {
  renderQueue();
  await settle();
  expect(mockResolve).toHaveBeenCalledWith(ORG, [action.candidateId], expect.anything());
  expect(screen.getByText('Application 12345')).not.toBeNull();
  expect(screen.queryByText('gh-app-12345', { exact: true })).toBeNull();
  // Nothing to explain: the account may see names and the store has none for this row.
  expect(screen.queryByRole('status')).toBeNull();
  expect(screen.getByText('8 days overdue')).not.toBeNull();
  expect(screen.getByText('Since Aug 1, 2026')).not.toBeNull();
  expect(screen.getAllByRole('columnheader')).toHaveLength(5);
});

it('tells an account without the grant once that names are hidden, and never asks the store', async () => {
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: false });
  const { container } = renderQueue();
  await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
  expect(screen.getAllByRole('status')).toHaveLength(1);
  expect(screen.getByRole('status').textContent).toMatch(/hidden for your account/);
  expect(screen.getByText('Application 12345')).not.toBeNull();
  expect(container.innerHTML).not.toContain(NAME);
  expect(mockResolve).not.toHaveBeenCalled();
  // The Greenhouse link is an opaque id and stays for every member (D12).
  expect(screen.getByRole('link', { name: 'Open Application 12345 in Greenhouse' })).not.toBeNull();
});

it('does not guess an ATS destination when the person ID is absent', async () => {
  renderQueue(false);
  await settle();
  expect(screen.queryByRole('link', { name: /Greenhouse/ })).toBeNull();
});

it('keeps names private in labels and links when masking is enabled', async () => {
  mockMasked = true;
  permitted({ [action.candidateId]: NAME });
  const { container } = renderQueue();
  await waitFor(() => expect(screen.getByRole('link', { name: 'Open Private person in Greenhouse' })).not.toBeNull());
  expect(container.innerHTML).not.toContain(NAME);
  expect(container.textContent).not.toContain('Jordan Manager');
});

it('searches the candidate label, requisitions and application IDs', async () => {
  permitted({ [action.candidateId]: NAME });
  renderQueue();
  await waitFor(() => expect(screen.getByText(NAME)).toBeTruthy());
  const search = screen.getByRole('searchbox', { name: 'Search pending actions' });
  for (const query of ['Application 12345', 'JR100', 'gh-app-12345', 'Platform']) {
    fireEvent.change(search, { target: { value: query } });
    expect(screen.getByText('8 days overdue')).not.toBeNull();
  }
  fireEvent.change(search, { target: { value: 'unmatched' } });
  expect(screen.getByText('No actions match this filter')).not.toBeNull();
  fireEvent.change(search, { target: { value: '' } });
  await settle();
  expect(screen.getByText(NAME)).not.toBeNull();
});

it('bounds large queues without dropping actions or limiting search to the current page', async () => {
  // Demo-shaped ids print as "Candidate n" (D9); no name is derived from an id.
  const actions = Array.from({ length: 61 }, (_, index) => ({
    ...action, candidateId: `cand_demo_${index}`, daysOverdue: index,
  }));
  render(<HMActionQueueV2 actions={actions} selectedHmUserIds={new Set()} />);
  await settle();
  expect(screen.getAllByRole('row')).toHaveLength(26);
  expect(screen.getByText('1–25 of 61')).not.toBeNull();
  expect(screen.getByText('Candidate 60')).not.toBeNull();
  // Only the visible page is resolved, never the whole queue.
  expect(mockResolve).toHaveBeenCalledTimes(1);
  expect(mockResolve.mock.calls[0][1]).toHaveLength(25);
  fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
  await settle();
  expect(screen.getByText('26–50 of 61')).not.toBeNull();
  const search = screen.getByRole('searchbox', { name: 'Search pending actions' });
  fireEvent.change(search, { target: { value: 'Candidate 0' } });
  await settle();
  expect(screen.getAllByRole('row')).toHaveLength(2);
  expect(screen.getByText('Candidate 0')).not.toBeNull();
  fireEvent.change(search, { target: { value: '' } });
  await settle();
  expect(screen.getByText('1–25 of 61')).not.toBeNull();
});

it('keeps separate interview actions distinct through sorting and refreshes', async () => {
  const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
  const first = { ...action, sourceEventId: 'interview-1', daysWaiting: 10, daysOverdue: 8 };
  const second = { ...action, sourceEventId: 'interview-2', daysWaiting: 5, daysOverdue: 3 };
  try {
    const { rerender } = render(<HMActionQueueV2 actions={[first, second]} selectedHmUserIds={new Set()} />);
    await settle();
    expect(screen.getAllByRole('row')).toHaveLength(3);
    fireEvent.click(screen.getByRole('columnheader', { name: /^Overdue,/ }));
    expect(screen.getAllByRole('row')).toHaveLength(3);
    rerender(<HMActionQueueV2 actions={[second]} selectedHmUserIds={new Set()} />);
    await settle();
    expect(screen.getAllByRole('row')).toHaveLength(2);
    expect(screen.queryByText('8 days overdue')).toBeNull();
    expect(screen.getByText('3 days overdue')).not.toBeNull();
    expect(errors.mock.calls.filter(args => String(args[0]).includes('same key'))).toHaveLength(0);
  } finally { errors.mockRestore(); }
});
