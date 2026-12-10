/**
 * The evidence drawer and the protected name store (candidate names design,
 * D7 and section 5).
 *
 * Rows carry ids. The drawer asks the store for the ids on the visible page
 * and nothing more; a page turn asks for the next page. The candidate column
 * sorts on the truthful id-derived label ("Application 101"), never on a
 * resolved name, so two accounts with different grants see the same order.
 * An account without the grant never calls the store, reads the id labels,
 * and is told once per table, not once per row.
 */

import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { EvidenceProvider, useEvidence } from '../EvidenceProvider';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import type { EvidenceRow, EvidenceSectionSpec } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const mockUseAuth = jest.fn();
const mockResolve = jest.fn();
const mockOrgHasNames = jest.fn();
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../../../services/candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: (...a: unknown[]) => mockResolve(...a),
  organizationHasCandidateNames: (...a: unknown[]) => mockOrgHasNames(...a),
}));

const ORG = '10000000-0000-0000-0000-000000000001';
const PAGE_SIZE = 25;
const ROW_COUNT = 30;

/**
 * Thirty applications, ids 101..130 (three digits each, so the id-derived
 * labels sort the same way lexically and numerically). The date that put
 * each row in the count runs with the id: 130 is the newest.
 */
const IDS = Array.from({ length: ROW_COUNT }, (_, i) => `gh-app-${101 + i}`);
const NEWEST_PAGE = IDS.slice(ROW_COUNT - PAGE_SIZE).reverse(); // 130..106, the default (date desc) first page
const OLDEST_PAGE = IDS.slice(0, ROW_COUNT - PAGE_SIZE);        // 101..105, the second page

/**
 * Synthetic names whose alphabetical order is the reverse of the label
 * order: 101 sorts first by label and last by name, 130 the other way round.
 * Sorting by name would put "Abe" ahead of "Application 102".
 */
const CANARY_FIRST = 'Zed Fixture-Private';
const CANARY_LAST = 'Abe Fixture-Private';
const STORED_NAMES = new Map<string, string>([
  ['gh-app-101', CANARY_FIRST],
  ['gh-app-130', CANARY_LAST],
]);

const rows: EvidenceRow[] = IDS.map((id, i) => ({
  candidateId: id,
  atsCandidateId: String(101 + i),
  reqId: 'REQ-1', reqNumber: null, reqTitle: 'Staff Engineer',
  currentStage: 'ONSITE', reason: null,
  at: new Date(2026, 8, 1 + i),
  recruiterName: 'Rita Recruiter', hiringManagerName: 'Hal Manager',
}));

const section: EvidenceSectionSpec = { key: 'onsite', label: 'Onsite', shape: 'people', dateHeader: 'Entered on', rows };

/** The number the user clicked: a tile that opens the shared drawer. */
function Tile() {
  const { openEvidence } = useEvidence();
  return (
    <button type="button" onClick={() => openEvidence({ title: 'Onsite', sections: [section] })}>
      Onsite 30
    </button>
  );
}

function renderAndOpen() {
  localStorage.setItem('dataMaskingEnabled', 'false');
  const result = render(
    <DataMaskingProvider>
      <EvidenceProvider>
        <Tile />
      </EvidenceProvider>
    </DataMaskingProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Onsite 30' }));
  return result;
}

/** Application id of a row, from its Greenhouse link (the req has none, so the row has exactly one link). */
function applicationIdOf(row: HTMLElement): string {
  const link = within(row).getByRole('link') as HTMLAnchorElement;
  const match = /application_id=(\d+)/.exec(link.getAttribute('href') ?? '');
  if (!match) throw new Error(`no application link on row: ${row.textContent}`);
  return match[1];
}

function dataRows(): HTMLElement[] {
  const table = screen.getByRole('table');
  return within(table).getAllByRole('row').slice(1);
}

beforeEach(() => {
  localStorage.clear();
  (useIsMobile as jest.Mock).mockReturnValue(false);
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: true });
  // Like the real service: answers only for the ids it was asked about.
  mockResolve.mockImplementation(async (_orgId: string, ids: string[]) => ({
    names: new Map(ids.filter((id) => STORED_NAMES.has(id)).map((id) => [id, STORED_NAMES.get(id) as string])),
    status: 'ok',
  }));
  mockOrgHasNames.mockResolvedValue(true);
});

describe('EvidenceDrawer and the candidate name store', () => {
  it('asks for exactly the 25 visible ids, then for the 5 on the next page', async () => {
    renderAndOpen();
    expect(screen.getByRole('dialog', { name: 'Onsite' })).toBeTruthy();
    expect(dataRows()).toHaveLength(PAGE_SIZE);

    await waitFor(() => expect(mockResolve).toHaveBeenCalledTimes(1));
    const [orgId, askedIds] = mockResolve.mock.calls[0] as [string, string[]];
    expect(orgId).toBe(ORG);
    expect(askedIds).toHaveLength(PAGE_SIZE);
    expect(new Set(askedIds)).toEqual(new Set(NEWEST_PAGE));
    for (const id of OLDEST_PAGE) expect(askedIds).not.toContain(id);

    // The resolved name is on the page it belongs to, and the other one is not.
    await waitFor(() => expect(screen.getByText(CANARY_LAST)).toBeTruthy());
    expect(screen.queryByText(CANARY_FIRST)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(dataRows()).toHaveLength(ROW_COUNT - PAGE_SIZE);
    await waitFor(() => expect(mockResolve).toHaveBeenCalledTimes(2));
    const [, secondPageIds] = mockResolve.mock.calls[1] as [string, string[]];
    expect(new Set(secondPageIds)).toEqual(new Set(OLDEST_PAGE));
    await waitFor(() => expect(screen.getByText(CANARY_FIRST)).toBeTruthy());
    expect(screen.queryByText(CANARY_LAST)).toBeNull();
  });

  it('on a phone asks only for the 5 painted cards, then for the next 5 on Show more', async () => {
    (useIsMobile as jest.Mock).mockReturnValue(true);
    renderAndOpen();
    // phone-13: a lone section's count joins the title, and what the number
    // counts waits behind a closed disclosure, so the rows come first.
    expect(screen.getByRole('dialog', { name: 'Onsite · 30' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'What this counts' }).getAttribute('aria-expanded')).toBe('false');

    await waitFor(() => expect(mockResolve).toHaveBeenCalled());
    const [orgId, firstIds] = mockResolve.mock.calls[0] as [string, string[]];
    expect(orgId).toBe(ORG);
    // Newest first: 130..126 are painted; not all thirty rows.
    expect(new Set(firstIds)).toEqual(new Set(IDS.slice(ROW_COUNT - 5).reverse()));
    for (const call of mockResolve.mock.calls) expect((call[1] as string[]).length).toBeLessThanOrEqual(5);

    fireEvent.click(screen.getByRole('button', { name: /^Show more/ }));
    await waitFor(() => {
      const last = mockResolve.mock.calls[mockResolve.mock.calls.length - 1][1] as string[];
      expect(new Set(last)).toEqual(new Set(IDS.slice(ROW_COUNT - 10).reverse()));
    });
  });

  it('sorts the candidate column on the id-derived label, not on the resolved name', async () => {
    renderAndOpen();
    await waitFor(() => expect(screen.getByText(CANARY_LAST)).toBeTruthy());

    // A newly chosen column sorts descending first: "Application 130" leads
    // even though its name ("Abe") would sort last that way round.
    fireEvent.click(screen.getByRole('columnheader', { name: /^Candidate,/ }));
    expect(screen.getByRole('columnheader', { name: 'Candidate, sorted descending' })).toBeTruthy();
    let visible = dataRows();
    expect(visible).toHaveLength(PAGE_SIZE);
    expect(applicationIdOf(visible[0])).toBe('130');
    expect(applicationIdOf(visible[PAGE_SIZE - 1])).toBe('106');
    expect(visible.map(applicationIdOf)).toEqual(NEWEST_PAGE.map((id) => id.replace('gh-app-', '')));
    await waitFor(() => expect(within(dataRows()[0]).getByText(CANARY_LAST)).toBeTruthy());

    // Ascending: "Application 101" leads even though its name ("Zed") would sort last.
    fireEvent.click(screen.getByRole('columnheader', { name: 'Candidate, sorted descending' }));
    expect(screen.getByRole('columnheader', { name: 'Candidate, sorted ascending' })).toBeTruthy();
    visible = dataRows();
    expect(visible).toHaveLength(PAGE_SIZE);
    expect(applicationIdOf(visible[0])).toBe('101');
    expect(applicationIdOf(visible[PAGE_SIZE - 1])).toBe('125');
    expect(visible.map(applicationIdOf)).toEqual(IDS.slice(0, PAGE_SIZE).map((id) => id.replace('gh-app-', '')));
    await waitFor(() => expect(within(dataRows()[0]).getByText(CANARY_FIRST)).toBeTruthy());
    expect(screen.queryByText(CANARY_LAST)).toBeNull();
  });

  it('gives an account without the grant the id labels, one notice, and no call to the store', async () => {
    mockUseAuth.mockReturnValue({ currentOrg: { id: ORG }, canViewCandidateNames: false });
    renderAndOpen();

    await waitFor(() => expect(screen.getByRole('status')).toBeTruthy());
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(screen.getByRole('status').textContent).toMatch(/hidden for your account/);

    const visible = dataRows();
    expect(visible).toHaveLength(PAGE_SIZE);
    expect(within(visible[0]).getByText('Application 130')).toBeTruthy();
    expect(within(visible[PAGE_SIZE - 1]).getByText('Application 106')).toBeTruthy();
    // The Greenhouse link stays: an opaque id, not a name.
    expect(applicationIdOf(visible[0])).toBe('130');

    expect(mockResolve).not.toHaveBeenCalled();
    expect(mockOrgHasNames).toHaveBeenCalledWith(ORG);
    expect(document.body.innerHTML).not.toContain(CANARY_FIRST);
    expect(document.body.innerHTML).not.toContain(CANARY_LAST);
    expect(document.body.innerHTML).not.toContain('Fixture-Private');
  });
});
