import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { CharacterSheetsTabV2 } from '../CharacterSheetsTabV2';
import { EvidenceProvider } from '../../evidence';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { DEFAULT_CONFIG } from '../../../../types/config';
import { CanonicalStage, type Candidate, type Requisition } from '../../../../types/entities';
import type { RecruiterSummary, StageConversion } from '../../../../types/metrics';

let mockRole = 'admin';
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => ({ currentOrg: { id: 'org-1' }, userRole: mockRole, canViewCandidateNames: false }) }));
jest.mock('../../../../../lib/supabase', () => ({ supabase: {} }));
jest.mock('../../../../services/candidateNamesService', () => ({
  ...jest.requireActual('../../../../services/candidateNamesService'),
  organizationHasCandidateNames: () => new Promise(() => {}),
}));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));
jest.mock('../../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { useDashboard } = require('../../../../hooks/useDashboardContext');

const conv = (entered: number, converted: number, p = 'c'): StageConversion => ({
  fromStage: CanonicalStage.SCREEN, toStage: CanonicalStage.HM_SCREEN, entered, converted, rate: entered ? converted / entered : null,
  enteredRefs: Array.from({ length: entered }, (_, i) => ({ candidateId: `${p}${i}`, at: new Date(2026, 8, 1) })),
  convertedRefs: Array.from({ length: converted }, (_, i) => ({ candidateId: `${p}${i}`, at: new Date(2026, 8, 5) })),
});

function summary(id: string, name: string, accepted: string[], declined: string[], screened: StageConversion): RecruiterSummary {
  return {
    recruiterId: id, recruiterName: name, team: null,
    outcomes: { hires: 0, offersExtended: 0, offersAccepted: 0, offerAcceptanceRate: null, timeToFillMedian: null, timeToFillSample: 0, timeToFillExcluded: 0, timeToFillStartedAfterApplied: 0, timeToHireMedian: null, timeToHireSample: 0,
      ids: { hireIds: [], offerIds: [...accepted, ...declined], acceptedOfferIds: accepted, declinedOfferIds: declined, timeToFillMeasuredIds: [], timeToFillExcludedIds: [] } },
    executionVolume: { screenYield: { screens: screened.entered, missedScreens: screened.enteredRefs } },
    funnelConversion: { screenToHmScreen: screened, hmScreenToOnsite: conv(0, 0), onsiteToOffer: conv(0, 0), offerToHired: conv(0, 0) },
    aging: { openReqCount: 1, openReqIds: ['req-1'], agingBuckets: [], stalledReqs: { count: 0, threshold: 14, reqIds: [] } },
  } as unknown as RecruiterSummary;
}

const REQ = { req_id: 'req-1', req_title: 'Build Engineer', function: 'Engineering', recruiter_id: 'r1', hiring_manager_id: 'hm-1', level: 'P3' } as unknown as Requisition;
const ids = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`);
const candidates = [...ids('a', 8), ...ids('d', 2), ...ids('b', 3), ...ids('e', 7), ...ids('c', 40), ...ids('g', 10)].map(id => ({
  candidate_id: id, req_id: 'req-1', offer_accepted_at: new Date(2026, 8, 10), offer_extended_at: new Date(2026, 8, 1),
})) as unknown as Candidate[];
const users = [{ user_id: 'r1', name: 'Ada Lovelace', recruiter_status: 'active' }, { user_id: 'r2', name: 'Grace Hopper', recruiter_status: 'active' }];

const ADA = summary('r1', 'Ada Lovelace', ids('a', 8), ids('d', 2), conv(40, 20));
const GRACE = summary('r2', 'Grace Hopper', ids('b', 3), ids('e', 7), conv(10, 2, 'g'));

const mockSelectRecruiter = jest.fn();
function LocationProbe() { return <span data-testid="location">{useLocation().pathname}</span>; }

function renderTab(overview: Record<string, unknown> = { recruiterSummaries: [ADA, GRACE] }, recruiterIds?: string[], memberAccess: unknown = null) {
  useDashboard.mockReturnValue({
    state: {
      dataStore: { requisitions: [REQ], candidates, events: [], users, config: DEFAULT_CONFIG },
      filters: { dateRange: { startDate: new Date(2026, 6, 1), endDate: new Date(2026, 9, 1) }, recruiterIds },
      overview,
      hmFriction: [], isLoading: false, workerCCDone: true, memberAccess,
    },
    selectRecruiter: mockSelectRecruiter,
  });
  return render(
    <MemoryRouter>
      <DataMaskingProvider><EvidenceProvider><CharacterSheetsTabV2 /></EvidenceProvider></DataMaskingProvider>
      <LocationProbe />
    </MemoryRouter>,
  );
}

beforeEach(() => { mockRole = 'admin'; });

it('shows one sheet per recruiter, each stat beside what was expected on the same kinds of reqs', () => {
  renderTab();
  const sheets = screen.getAllByTestId('character-sheet');
  expect(sheets).toHaveLength(2);
  const ada = sheets.find(s => within(s).queryByText('Ada Lovelace'))!;
  // Ada 8 of 10 against Grace's 3 of 10 on the same req.
  expect(within(ada).getByRole('button', { name: /^CHA Closing: score 20 of 20\. 80% · 8 of 10 decided offers accepted · 30% expected/ })).toBeTruthy();
  expect(within(ada).getByRole('button', { name: /^INT Slate: score 20 of 20/ })).toBeTruthy();
  // Tempo is measured, in three parts.
  expect(within(ada).getByRole('button', { name: /^DEX Tempo/ })).toBeTruthy();
});

it('opens the offers behind Closing in the shared drawer', () => {
  renderTab();
  const ada = screen.getAllByTestId('character-sheet').find(s => within(s).queryByText('Ada Lovelace'))!;
  fireEvent.click(within(ada).getByRole('button', { name: /^CHA Closing/ }));
  const drawer = screen.getByRole('dialog');
  expect(within(drawer).getByText('Ada Lovelace · CHA Closing')).toBeTruthy();
  expect(within(drawer).getAllByText(/Accepted/).length).toBeGreaterThan(0);
  expect(within(drawer).getAllByText(/Declined by the candidate/).length).toBeGreaterThan(0);
});

it('offers a sortable table whose rows open the sheet', () => {
  renderTab();
  fireEvent.click(screen.getByRole('button', { name: 'Table' }));
  const table = screen.getByRole('table');
  const headers = within(table).getAllByRole('columnheader').map(h => h.textContent ?? '');
  expect(headers.join(' ')).toMatch(/Recruiter.*STR.*DEX.*CON.*INT.*WIS.*CHA.*Open reqs.*Difficulty/);
  fireEvent.click(within(table).getAllByRole('row')[1]);
  expect(screen.getAllByTestId('character-sheet')).toHaveLength(2);
});

it('shows every member the sheets, not only admins', () => {
  mockRole = 'member';
  renderTab();
  expect(screen.getAllByTestId('character-sheet')).toHaveLength(2);
});

it('opens Tempo as its three parts', () => {
  renderTab();
  const ada = screen.getAllByTestId('character-sheet').find(s => within(s).queryByText('Ada Lovelace'))!;
  fireEvent.click(within(ada).getByRole('button', { name: /^DEX Tempo/ }));
  const drawer = screen.getByRole('dialog');
  expect(within(drawer).getByText('Ada Lovelace · DEX Tempo')).toBeTruthy();
  expect(within(drawer).getAllByText(/Application to HM screen/).length).toBeGreaterThan(0);
  expect(within(drawer).getAllByText(/Time to fill/).length).toBeGreaterThan(0);
});

it('reads a selected recruiter from their whole row, not the one the Recruiters filter narrowed', () => {
  // Filtered to Ada, the worker's row lost two offers credited to her on another owner's req.
  const narrowed = summary('r1', 'Ada Lovelace', ids('a', 6), ids('d', 2), conv(40, 20));
  renderTab({ recruiterSummaries: [narrowed], recruiterSummariesUnfiltered: [ADA, GRACE] }, ['r1']);
  const sheets = screen.getAllByTestId('character-sheet');
  expect(sheets).toHaveLength(1);
  expect(within(sheets[0]).getByRole('button', { name: /^CHA Closing: .*8 of 10 decided offers accepted · 30% expected/ })).toBeTruthy();
});

it('shows a member locked to their own reqs only their card, scored against the whole team', () => {
  renderTab({ recruiterSummaries: [ADA], recruiterSummariesUnfiltered: [ADA, GRACE] }, ['r1'], { pages: null, lockedFilters: { recruiterIds: ['r1'] }, hideOfferPay: false });
  const sheets = screen.getAllByTestId('character-sheet');
  expect(sheets).toHaveLength(1);
  expect(within(sheets[0]).getByRole('button', { name: /^CHA Closing: score 20 of 20/ })).toBeTruthy();
  expect(screen.getByText(/against the 2 recruiters on the team/)).toBeTruthy();
});

it('opens the recruiter detail for a sheet\'s recruiter, and prints the stat legend in the code\'s own words with the table only', () => {
  renderTab();
  // Each sheet names its own stats, so the legend keys only the table's short headers.
  expect(screen.queryByText('STR volume · DEX tempo · CON endurance · INT slate · WIS judgment · CHA closing')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Table' }));
  expect(screen.getByText('STR volume · DEX tempo · CON endurance · INT slate · WIS judgment · CHA closing')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Sheets' }));
  const ada = screen.getAllByTestId('character-sheet').find(s => within(s).queryByText('Ada Lovelace'))!;
  fireEvent.click(within(ada).getByRole('button', { name: 'Open recruiter detail' }));
  expect(mockSelectRecruiter).toHaveBeenCalledWith('r1');
  // Their own address, the id in it, so the page can be shared.
  expect(screen.getByTestId('location').textContent).toBe('/diagnose/recruiter/r1');
});
