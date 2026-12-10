/**
 * Character sheets on a phone (below 768px): the header is the question, the
 * help and the menu; the like-for-like line is in the help and the range in
 * the master filter.
 */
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
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));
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

/** A phone opens on the table; the View sheet switches to the sheets. */
async function showSheets() {
  fireEvent.click(screen.getByRole('button', { name: /^View options: / }));
  fireEvent.click(within(await screen.findByRole('dialog', { name: 'View options' })).getByRole('button', { name: 'Sheets' }));
}

describe('Character sheets view on a phone', () => {
  it('opens on the table, and sets Sheets or Table and the order from one View sheet, with a line that says how they are set', async () => {
    renderTab();
    // No pill and no Sort by row above the list; the cards' stat key sits with them.
    expect(screen.queryByRole('group', { name: 'Character sheets view' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: /Sort by/ })).toBeNull();
    expect(screen.getByText(/^STR volume · DEX tempo/)).toBeTruthy();
    expect(screen.queryAllByTestId('character-sheet')).toHaveLength(0);
    const state = 'Table · by recruiter · scored 1–20 against the 2 recruiters in view';
    expect(screen.getByText(state, { selector: 'p' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: `View options: ${state}` }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Sheets' }));
    expect(screen.getByText('Sheets · by name · scored 1–20 against the 2 recruiters in view', { selector: 'p' })).toBeTruthy();
    expect(screen.queryByText(/^STR volume · DEX tempo/)).toBeNull();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Table' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Sort descending' }));
    expect(screen.getByText('Table · by recruiter, Z to A · scored 1–20 against the 2 recruiters in view', { selector: 'p' })).toBeTruthy();
  });

  it('opens a recruiter\'s sheet from their row in the table', () => {
    renderTab();
    fireEvent.click(screen.getAllByRole('button', { name: /Ada/ })[0]);
    expect(screen.getByText(/^Sheets · /, { selector: 'p' })).toBeTruthy();
    expect(screen.getAllByTestId('character-sheet')).toHaveLength(2);
  });

  it('puts View at the right end of its row and the line under it at full width', () => {
    renderTab();
    const view = screen.getByRole('button', { name: /^View options: / });
    const line = screen.getByText('Table · by recruiter · scored 1–20 against the 2 recruiters in view', { selector: 'p' });
    const row = view.parentElement as HTMLElement;
    expect(row.className).toContain('justify-end');
    expect(row.contains(line)).toBe(false);
    expect(row.nextElementSibling).toBe(line);
    expect(line.className).not.toContain('flex-1');
  });

  it('starts a picked column in its natural order, and picking it again changes nothing', async () => {
    renderTab();
    fireEvent.click(screen.getByRole('button', { name: /^View options: / }));
    const sheet = await screen.findByRole('dialog', { name: 'View options' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Table' }));
    const pick = (label: string) => {
      fireEvent.click(within(sheet).getByRole('combobox', { name: /Sort by/ }));
      fireEvent.click(screen.getByRole('option', { name: label }));
    };
    const line = (words: string) => screen.getByText(`Table · ${words} · scored 1–20 against the 2 recruiters in view`, { selector: 'p' });
    // A count starts highest first, the order its line leaves unsaid.
    pick('Open reqs');
    expect(line('by open reqs')).toBeTruthy();
    pick('Open reqs');
    expect(line('by open reqs')).toBeTruthy();
    // Only the direction button flips it.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Sort ascending' }));
    expect(line('by open reqs, lowest first')).toBeTruthy();
    // A name starts A to Z, whatever the last column's direction.
    pick('Recruiter');
    expect(line('by recruiter')).toBeTruthy();
    pick('Recruiter');
    expect(line('by recruiter')).toBeTruthy();
    // An acronym keeps its capitals.
    pick('STR');
    expect(line('by STR')).toBeTruthy();
  });

  it('says the score is against the whole team when fewer recruiters are shown than ranked', () => {
    renderTab({ recruiterSummaries: [ADA], recruiterSummariesUnfiltered: [ADA, GRACE] }, ['r1'], { pages: null, lockedFilters: { recruiterIds: ['r1'] }, hideOfferPay: false });
    expect(screen.getByText(/scored 1–20 against the 2 recruiters on the team$/, { selector: 'p' })).toBeTruthy();
  });
});

describe('Character sheet cards on a phone', () => {
  it('keep each card inside the screen: the card cannot be widened, and the Luck chip wraps under the name', async () => {
    renderTab();
    await showSheets();
    for (const card of screen.getAllByTestId('character-sheet')) {
      expect(card.className).toContain('max-md:grid-cols-[minmax(0,1fr)]');
      expect(card.className).toContain('max-md:min-w-0');
      const header = card.querySelector('header') as HTMLElement;
      expect(header.className).toContain('max-md:flex-wrap');
      expect((header.lastElementChild as HTMLElement).className).toContain('max-md:whitespace-normal');
    }
  });
});

describe('Character sheets header on a phone', () => {
  it('leaves the like-for-like line to the help', async () => {
    renderTab();
    await showSheets();
    expect(screen.queryByText(/Each recruiter against what other recruiters got/)).toBeNull();
    expect(screen.getAllByTestId('character-sheet')).toHaveLength(2);
  });
});
