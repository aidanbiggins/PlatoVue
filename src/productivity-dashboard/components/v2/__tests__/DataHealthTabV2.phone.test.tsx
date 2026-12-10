/**
 * Data health on a phone. The Requisition health status switch (a track of
 * statuses that hid most counts past the edge) is one "Show" picker with the
 * same counts; the card lists name their default order instead of "Choose a
 * column"; the folded lists are bare rows that open their card; and the
 * how-to-read text over Stage history coverage and Date sequence issues
 * shrinks to one line, the rest under each list.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DataHealthTabV2 } from '../DataHealthTabV2';
import { CandidateDisposition, EventType, RequisitionStatus, UserRole } from '../../../types';
import { DEFAULT_CONFIG } from '../../../types/config';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
jest.mock('../../../hooks/useSoWhat', () => ({ useSoWhatRegister: () => {} }));
jest.mock('../../../hooks/useJuiceboxDataHealth', () => ({
  useJuiceboxDataHealth: () => {
    const { buildOutreachSummary } = jest.requireActual('../../../services/outreachService');
    const { juiceboxHealthFacts, juiceboxHeldWindow } = jest.requireActual('../../../services/juiceboxDataHealth');
    const now = new Date('2026-09-30T15:00:00Z');
    const snapshot = { orgId: null, available: false, connection: null, connectionError: null, rows: null, weeks: null, rowsError: null, checkedAt: null, loadedAt: null, rowsSyncedAt: null };
    const summary = buildOutreachSummary({ snapshot, window: juiceboxHeldWindow(snapshot, now), filters: null, users: [], now });
    return { summary, facts: juiceboxHealthFacts(summary) };
  },
}));
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => ({ canManageMembers: false, currentOrg: null }) }));
jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ state: { dataStore: { requisitions: [], candidates: [], users: [], config: {} }, isLoading: false, workerCCDone: true } }),
}));

class MockIntersectionObserver { observe() {} unobserve() {} disconnect() {} }
Object.defineProperty(window, 'IntersectionObserver', { writable: true, value: MockIntersectionObserver });

beforeAll(() => {
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
});

const makeReq = (o: Record<string, unknown> = {}) => ({
  req_id: 'REQ-1', req_title: 'Service Role', recruiter_id: 'rec-1', hiring_manager_id: 'hm-1', status: RequisitionStatus.Open,
  function: 'Support', job_family: 'Support', level: 'IC2', location_region: 'NA', opened_at: new Date('2026-01-10T00:00:00.000Z'), closed_at: null, ...o,
});
const makeCandidate = (o: Record<string, unknown> = {}) => ({
  candidate_id: 'cand-1', req_id: 'REQ-1', current_stage: 'ONSITE', current_stage_entered_at: new Date('2026-02-20T00:00:00.000Z'),
  applied_at: new Date('2026-02-01T00:00:00.000Z'), hired_at: null, offer_extended_at: null, offer_accepted_at: null, first_contacted_at: null,
  source: 'Referral', disposition: CandidateDisposition.Active, ...o,
});
const entry = (id: string, candidate: string, stage: string, at: string) => ({
  event_id: id, candidate_id: candidate, req_id: 'REQ-1', event_type: EventType.STAGE_CHANGE, from_stage: null, to_stage: stage, actor_user_id: 'rec-1', event_at: new Date(at), metadata_json: null,
});
const candidates = ['cand-1', 'cand-2'].map(id => makeCandidate({ candidate_id: id }));
const events = candidates.flatMap(c => [entry(`${c.candidate_id}-s`, c.candidate_id, 'SCREEN', '2026-02-10T00:00:00.000Z'), entry(`${c.candidate_id}-o`, c.candidate_id, 'ONSITE', '2026-02-20T00:00:00.000Z')]);
const users = [
  { user_id: 'rec-1', name: 'Recruiter One', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
  { user_id: 'hm-1', name: 'Manager One', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
];

function renderTab() {
  const { EvidenceProvider } = jest.requireActual('../evidence');
  return render(
    <MemoryRouter>
      <EvidenceProvider>
        <DataHealthTabV2
          requisitions={[makeReq(), makeReq({ req_id: 'REQ-2', req_title: 'Second Role', opened_at: new Date(Date.now() - 30 * 86400000) })] as never}
          candidates={candidates as never}
          events={events as never}
          users={users as never}
          filters={{ dateRange: { startDate: new Date('2025-12-01T00:00:00.000Z'), endDate: new Date('2026-03-08T23:59:59.999Z') }, useWeighted: false, normalizeByLoad: false }}
          stageMapping={DEFAULT_CONFIG.stageMapping}
          excludedReqIds={new Set()}
          onToggleExclusion={jest.fn()}
        />
      </EvidenceProvider>
    </MemoryRouter>,
  );
}

describe('Data health on a phone', () => {
  it('shows the requisition statuses as one Show picker with the counts, and names the list order', () => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: /^Requisition health/ }));
    expect(screen.queryByRole('group', { name: 'Requisition health filter' })).toBeNull();
    const show = screen.getByRole('combobox', { name: 'Show' });
    expect(show.textContent).toMatch(/^All open \(\d+\)/);
    fireEvent.click(show);
    const options = screen.getAllByRole('option').map(option => option.textContent);
    expect(options[0]).toMatch(/^All open \(\d+\)$/);
    expect(options.every(label => /\(\d+\)$/.test(label ?? ''))).toBe(true);
    fireEvent.click(screen.getAllByRole('option')[1]);
    expect(screen.queryByText('Choose a column')).toBeNull();
    expect(screen.getAllByText('Worst first').length).toBeGreaterThan(0);
  });

  it('folds Requisition health and Ghost candidates as bare rows, as most pages do, with the body as the card', () => {
    renderTab();
    for (const id of ['data-health-req-status', 'data-health-ghosts']) {
      const fold = document.getElementById(`${id}-header`) as HTMLElement;
      expect(fold.getAttribute('aria-expanded')).toBe('false');
      expect(fold.closest('.glass-panel')).toBeNull();
      fireEvent.click(fold);
      const body = document.getElementById(id) as HTMLElement;
      expect(body.firstElementChild?.classList.contains('glass-panel')).toBe(true);
    }
    // The Show picker opens inside the card, over the list it narrows.
    expect(screen.getByRole('combobox', { name: 'Show' }).closest('.glass-panel')).not.toBeNull();
  });

  it('gives Stage history coverage its title and list only, with the order named on the list', () => {
    renderTab();
    expect(screen.queryByText(/^Recorded vs inferred stage entries/)).toBeNull();
    expect(screen.queryByText(/^Of the candidates who reached each stage/)).toBeNull();
    expect(screen.getAllByText('Gaps first').length).toBeGreaterThan(0);
  });

  it('gives Date sequence issues no how-to lines, above or under the rules', () => {
    renderTab();
    expect(screen.queryByText('Records whose source timestamps contradict each other.')).toBeNull();
    expect(screen.queryByText(/(Tap|Select) a rule to list/)).toBeNull();
  });
});
