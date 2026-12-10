/**
 * The brief and the hiring update on screen: a role's title opens its role
 * page, and the brief dialog closes first (Command Center stays mounted under
 * the page it opens). On the public link (EntityLinksOff) the titles are
 * text. The copied, downloaded and printed text is built from the pack, not
 * from these links, so it never changes.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ExecBriefModal } from '../ExecBriefModal';
import { WeeklyHiringUpdateView } from '../WeeklyHiringUpdateView';
import { EntityLinksOff } from '../../common/EntityLink';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { rolePath } from '../../../../routes/entityPaths';
import type { WeeklyHiringUpdatePack } from '../../../../services/weeklyHiringUpdateService';
import type { ExecReportFactPack } from '../../../../types/execReportTypes';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, userRole: 'member', canViewCandidateNames: false }) }));
jest.mock('recharts', () => {
  const R = jest.requireActual('react');
  const Pass = ({ children }: { children?: React.ReactNode }) => R.createElement('div', null, children);
  return { ResponsiveContainer: Pass, BarChart: Pass, LineChart: Pass, Bar: () => null, Line: () => null, Cell: () => null, CartesianGrid: () => null, XAxis: () => null, YAxis: () => null, Tooltip: () => null };
});

const briefPack = (): ExecReportFactPack => ({
  meta: { computed_at: new Date('2026-09-08T09:00:00Z'), confidence: 'HIGH', blocked_sections: [], scope: undefined },
  export_meta: {
    org_name: 'Test Org', org_id: 'org-1', generated_at: '2026-09-08T09:00:00.000Z', blocked_sections: [], limited_sections: [],
    data_window: { start_date: '2026-06-01', end_date: '2026-09-07', days: 98 }, sample_sizes: { total_reqs: 12, total_candidates: 90, total_hires: 3, total_offers: 4 },
    format_version: '1.0',
  },
  on_track: { verdict: 'ON_TRACK', kpis: [], verdict_reason: '' },
  attention: {
    p0_count: 0, p1_count: 1, stale_count: 0,
    items: [{ action_id: 'a1', priority: 'P1', title: 'Review the slate', action_type: 'PROCESS_OPTIMIZATION', owner_name: 'Dana Lee', owner_type: 'RECRUITER', due_in_days: 2, recommended_action: '', confidence: 'HIGH', req_id: 'REQ-2', req_number: 'JR22', req_title: 'Data Analyst', candidate_count: 2, stale: false }],
  },
  risk: {
    total_at_risk: 1, by_failure_mode: {},
    items: [{ req_id: 'REQ-1', req_title: 'Platform Engineer', days_open: 40, failure_mode: 'STALLED', failure_mode_label: 'Stalled', severity: 'high', why: '', so_what: '', next_move: 'Restart sourcing', action_type: 'SOURCING_PUSH' }],
  },
  changes: { available: true, deltas: [] },
  whatif: { scenario_previews: [] },
  bottleneck: { diagnosis: 'HEALTHY', recommendation: '', evidence: [] },
} as unknown as ExecReportFactPack);

const updatePack = (): WeeklyHiringUpdatePack => ({
  generatedAt: new Date(2026, 8, 8, 9),
  window: { asOf: new Date(2026, 8, 8, 9), lastWeekStart: new Date(2026, 7, 31), lastWeekEnd: new Date(2026, 8, 6, 23, 59, 59), thisWeekStart: new Date(2026, 8, 7), lastWeekLabel: 'Aug 31 – Sep 6' },
  hires: { monthly: [], lastClosedMonth: null, sinceAnchor: null, weekly: [], recordWeek: null, lastWeek: 1, thisWeekToDate: 0 },
  activity: { recruiterScreens: 4, teamScreens: 3, interviews: 2, applicationsReceived: 9 },
  rolesFilled: {
    total: 1,
    rows: [{ candidateId: 'gh-app-1', atsCandidateId: null, reqId: 'REQ-3', reqNumber: 'JR33', reqTitle: 'Staff Designer', hiringManagerName: 'Hal Manager', recruiterName: 'Rita Recruiter', kind: 'New', hiredAt: new Date(2026, 8, 2) }],
    groups: [{ kind: 'New', label: 'New', count: 1, rows: [] }],
  },
  offers: { liveNow: 3, weeksCompared: 26, maxPriorWeeks: 5, maxPriorWeekStart: null, isHighestInWindow: false, unplaceableOffers: 0 },
  pipelinePushes: [],
  narrative: { month: null, sinceAnchor: null, recordWeek: null, week: 'Last week closed at 1 hire.', activity: 'Last week: 4 recruiter screens.', offers: 'Offers out: 3 live now.' },
} as unknown as WeeklyHiringUpdatePack);

function Where() {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}
const where = () => screen.getByTestId('where').textContent;

beforeEach(() => localStorage.setItem('dataMaskingEnabled', 'false'));

it('the brief\'s at-risk and action roles close the dialog and open the role page', () => {
  const onClose = jest.fn();
  render(
    <DataMaskingProvider>
      <MemoryRouter initialEntries={['/']}>
        <ExecBriefModal isOpen onClose={onClose} factPack={briefPack()} />
        <Where />
      </MemoryRouter>
    </DataMaskingProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Platform Engineer' }));
  expect(where()).toBe(rolePath('REQ-1'));
  fireEvent.click(screen.getByRole('button', { name: 'JR22' }));
  expect(where()).toBe(rolePath('REQ-2'));
  expect(onClose).toHaveBeenCalledTimes(2);
  // The owner of an action carries no id here, so the name stays text.
  expect(screen.queryByRole('button', { name: 'Dana Lee' })).toBeNull();
});

it('a role filled last week opens its role page; the brief dialog closes first', () => {
  const onLeave = jest.fn();
  render(
    <MemoryRouter initialEntries={['/']}>
      <WeeklyHiringUpdateView pack={updatePack()} onLeave={onLeave} />
      <Where />
    </MemoryRouter>,
  );
  const table = screen.getByRole('table');
  fireEvent.click(within(table).getByRole('button', { name: 'Staff Designer' }));
  expect(where()).toBe(rolePath('REQ-3'));
  expect(onLeave).toHaveBeenCalledTimes(1);
  // No id travels with the hiring manager or the recruiter in the pack: text.
  expect(within(table).queryByRole('button', { name: 'Hal Manager' })).toBeNull();
});

it('the public link prints the titles as text', () => {
  render(
    <MemoryRouter initialEntries={['/share/abc']}>
      <EntityLinksOff><WeeklyHiringUpdateView pack={updatePack()} /></EntityLinksOff>
    </MemoryRouter>,
  );
  expect(within(screen.getByRole('table')).queryByRole('button', { name: 'Staff Designer' })).toBeNull();
  expect(screen.getByText('Staff Designer')).toBeTruthy();
});
