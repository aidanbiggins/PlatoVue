// Bottlenecks → req drill-down → "Candidates needing action".
//
// Regression cover. A dwell row carries only candidate ids: the name is not a
// field on it. At render the drawer resolves names for the rows on screen
// through the protected store, and only for an account that holds the View
// candidate names grant; the "Mask data" toggle then pseudonymises what that
// account may see. Every other account reads a truthful id-derived label
// ("Application 10000001"), never a title-cased id dressed up as a person,
// and one notice for the drawer rather than a line per row. When we hold the
// Greenhouse person id the row links to the record, name or no name, so an
// operator can see the real name in the ATS.

import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';

import { ReqDrilldownDrawerV2 } from '../bottlenecks/ReqDrilldownDrawerV2';
import type { StageDwellMetric } from '../../../types/slaTypes';

const mockUseAuth = jest.fn();
const mockResolve = jest.fn();
const mockOrgHasNames = jest.fn();
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../contexts/DataMaskingContext', () => ({ useMask: jest.fn() }));
jest.mock('../../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: (...a: unknown[]) => mockResolve(...a),
  organizationHasCandidateNames: (...a: unknown[]) => mockOrgHasNames(...a),
}));

const { useDashboard } = require('../../../hooks/useDashboardContext');
const { useMask } = require('../../../contexts/DataMaskingContext');

const ORG = '10000000-0000-0000-0000-000000000001';
/** A name only the protected store knows. It may appear masked, and never for an account without the grant. */
const CANARY = 'Zelda Fixture-Private';
const GH_PERSON_URL = 'https://app.greenhouse.io/people/123?application_id=10000001';

function makeMetric(overrides: Partial<StageDwellMetric> = {}): StageDwellMetric {
  return {
    req_id: 'gh-job-1',
    candidate_id: 'gh-app-10000001',
    stage_key: 'SCREEN',
    entered_at: new Date('2026-08-01T00:00:00Z'),
    exited_at: null,
    dwell_hours: 200,
    breached: true,
    breach_hours: 128,
    sla_policy: null,
    attribution_owner_type: 'RECRUITER',
    attribution_owner_id: 'rec-1',
    attribution_owner_name: 'Alex Recruiter',
    attribution_confidence: 'HIGH',
    attribution_reasons: [],
    enter_event_id: 'e1',
    exit_event_id: null,
    is_observed: true,
    is_reentry: false,
    visit_number: 1,
    has_regression: false,
    ...overrides,
  } as StageDwellMetric;
}

async function mountDrawer(
  metrics: StageDwellMetric[],
  candidates: Array<{ candidate_id: string; ats_candidate_id?: string | null }>
) {
  useDashboard.mockReturnValue({ state: { dataStore: { candidates } } });
  const view = render(
    <ReqDrilldownDrawerV2
      isOpen
      onClose={() => {}}
      reqId="gh-job-1"
      reqTitle="Lab Technician"
      recruiterName={null}
      hiringManagerName={null}
      daysOpen={42}
      dwellMetrics={metrics}
    />
  );
  // Let the name scope settle its one request for the page (or its denial).
  await act(async () => {});
  return view;
}

beforeEach(() => {
  useMask.mockReturnValue({ mask: (v: string) => `MASKED:${v}`, isMasked: true });
  useDashboard.mockReturnValue({ state: { dataStore: { candidates: [] } } });
  // Default: a permitted account whose organization holds no name for these rows.
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true });
  mockResolve.mockResolvedValue({ names: new Map(), status: 'ok' });
  mockOrgHasNames.mockResolvedValue(true);
});

describe('ReqDrilldownDrawerV2 candidate rows', () => {
  it('masks a name resolved for a permitted account and keeps the Greenhouse link', async () => {
    mockResolve.mockResolvedValue({ names: new Map([['gh-app-10000001', CANARY]]), status: 'ok' });
    await mountDrawer([makeMetric()], [{ candidate_id: 'gh-app-10000001', ats_candidate_id: '123' }]);

    await waitFor(() => expect(screen.getByText(`MASKED:${CANARY}`)).toBeTruthy());
    // Only the rows on screen are asked about, once, for this organization.
    expect(mockResolve).toHaveBeenCalledTimes(1);
    expect(mockResolve).toHaveBeenCalledWith(ORG, ['gh-app-10000001'], expect.anything());
    // The unmasked name is not printed, and the id label gives way to the name.
    expect(screen.queryByText(CANARY)).toBeNull();
    expect(screen.queryByText('Application 10000001')).toBeNull();
    const link = screen.getByRole('link', { name: `Open MASKED:${CANARY} in Greenhouse` });
    expect(link.getAttribute('href')).toBe(GH_PERSON_URL);
  });

  it('prints the truthful label for an account without the grant and never asks for the name', async () => {
    mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: false });
    mockResolve.mockResolvedValue({ names: new Map([['gh-app-10000001', CANARY]]), status: 'ok' });
    const { container } = await mountDrawer(
      [makeMetric(), makeMetric({ candidate_id: 'gh-app-2', breach_hours: 24 })],
      [{ candidate_id: 'gh-app-10000001', ats_candidate_id: '123' }]
    );

    expect(mockResolve).not.toHaveBeenCalled();
    expect(container.innerHTML).not.toContain(CANARY);
    expect(screen.getByText('Application 10000001')).toBeTruthy();
    expect(screen.getByText('Application 2')).toBeTruthy();
    // One notice for the drawer, not a line per row.
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/hidden for your account/));
    expect(screen.getAllByRole('status')).toHaveLength(1);
    // The Greenhouse link needs no name: it is built from the ids.
    const link = screen.getByRole('link', { name: 'Open Application 10000001 in Greenhouse' });
    expect(link.getAttribute('href')).toBe(GH_PERSON_URL);
  });

  it('labels a nameless Greenhouse row by application number and does not mask it', async () => {
    await mountDrawer([makeMetric()], [{ candidate_id: 'gh-app-10000001', ats_candidate_id: null }]);

    expect(screen.getByText('Application 10000001')).toBeTruthy();
    expect(screen.queryByText('MASKED:Application 10000001')).toBeNull();
    expect(screen.queryByText(/Gh-app/i)).toBeNull();
    // No person id → no candidate link rather than a guessed one. The
    // requisition's own job link stays: that one needs no person id.
    expect(screen.queryByRole('link', { name: /Application 10000001/ })).toBeNull();
    // Holding no name for the row is not a denial: nothing to notify about.
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('prints a demo sequence number and never a name guessed from an id', async () => {
    await mountDrawer(
      [makeMetric({ candidate_id: 'cand_abc123_42' }), makeMetric({ candidate_id: 'cand_ada_lovelace', breach_hours: 24 })],
      []
    );

    expect(screen.getByText('Candidate 42')).toBeTruthy();
    // The old cand_first_last de-slug is gone on purpose: an id is not a person.
    expect(screen.getByText('cand_ada_lovelace')).toBeTruthy();
    expect(screen.queryByText(/Ada Lovelace/)).toBeNull();
  });

  it('links the requisition itself to its Greenhouse job', async () => {
    await mountDrawer([makeMetric()], []);

    const link = screen.getByRole('link', { name: 'Open gh-job-1 in Greenhouse' });
    expect(link.getAttribute('href')).toBe('https://app.greenhouse.io/sdash/1');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('links to the Greenhouse person record when the ATS person id is known', async () => {
    await mountDrawer([makeMetric()], [{ candidate_id: 'gh-app-10000001', ats_candidate_id: '123' }]);

    const link = screen.getByRole('link', { name: 'Open Application 10000001 in Greenhouse' });
    expect(link.getAttribute('href')).toBe(GH_PERSON_URL);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
  });
});

// A 723-candidate intern req reported "+4408.2d over" on the APPLIED row and
// "OVER SLA 4453.0d" in the header. Both were sums of every breached
// candidate's overage — a number nobody can act on. The row now reports the
// typical and the worst case per candidate.
describe('ReqDrilldownDrawerV2 breach magnitudes', () => {
  const THREE_BREACHES = [
    makeMetric({ candidate_id: 'gh-app-1', breach_hours: 24 }),
    makeMetric({ candidate_id: 'gh-app-2', breach_hours: 48 }),
    makeMetric({ candidate_id: 'gh-app-3', breach_hours: 240 }),
  ];

  it('reports the median and worst per candidate on the stage row, never the sum', async () => {
    await mountDrawer(THREE_BREACHES, []);

    // 24h / 48h / 240h → median 48h = 2.0d, worst 240h = 10.0d. The sum
    // (312h = 13.0d) must not appear anywhere.
    expect(screen.getByText(/\+2\.0d median over · worst \+10\.0d/)).toBeTruthy();
    expect(screen.queryByText(/13\.0d/)).toBeNull();
  });

  it('shows the median overage in the header, not the total', async () => {
    await mountDrawer(THREE_BREACHES, []);

    expect(screen.getByText('Median over SLA')).toBeTruthy();
    expect(screen.getByText('2.0d')).toBeTruthy();
    expect(screen.queryByText('Over SLA')).toBeNull();
  });

  it('shows no overage when nothing breached', async () => {
    await mountDrawer([makeMetric({ breached: false, breach_hours: 0, dwell_hours: 10 })], []);

    expect(screen.getByText('Median over SLA')).toBeTruthy();
    expect(screen.queryByText(/median over/)).toBeNull();
  });
});
