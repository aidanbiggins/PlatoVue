/**
 * Export canary for the weekly hiring update (candidate names design, D10).
 *
 * A permitted account sees the new hire's name on screen because the panel
 * resolves the hire ids through the protected name store. That name must
 * stop at the screen: the .xlsx report pack, the copied text and the
 * downloaded .txt never carry it, and the text ends with the one line that
 * says so. An account the store refuses gets no "New hire" column at all.
 *
 * The name store is mocked at the hook (`useCandidateNames`), so the canary
 * is on screen before any export button is pressed. Every export is read
 * back the way a recipient would read it (the workbook is parsed from the
 * saved Blob), not inferred from the code path.
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { saveAs } from 'file-saver';
import * as XLSX from 'xlsx';
import { WeeklyHiringUpdate } from '../WeeklyHiringUpdate';
import type { WeeklyReportPackSources } from '../WeeklyHiringUpdate';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { buildWeeklyHiringUpdate, NAMES_NOT_IN_TEXT } from '../../../../services/weeklyHiringUpdateService';
import type { WeeklyHiringUpdatePack } from '../../../../services/weeklyHiringUpdateService';
import { SHEET_ALL_OFFERS } from '../../../../services/weeklyReportPackService';
import { DEFAULT_CONFIG } from '../../../../types/config';
import {
  CandidateDisposition,
  CandidateSource,
  HeadcountType,
  LocationRegion,
  LocationType,
  RequisitionStatus,
  UserRole,
} from '../../../../types/entities';
import type { Candidate, Requisition, User } from '../../../../types/entities';
import type { MetricFilters } from '../../../../types/metrics';

jest.mock('file-saver', () => ({ saveAs: jest.fn() }));

const mockUseAuth = jest.fn();
const mockUseCandidateNames = jest.fn();
jest.mock('../../../../../contexts/AuthContext', () => ({ useAuth: () => mockUseAuth() }));
jest.mock('../../../../hooks/useCandidateNames', () => ({
  useCandidateNames: (...a: unknown[]) => mockUseCandidateNames(...a),
}));

const ORG = '10000000-0000-0000-0000-000000000001';
const AS_OF = new Date(2026, 8, 8, 9, 0, 0); // Tue 8 Sep 2026

/** Synthetic people only. Each fragment is a canary on its own. */
const CANARY_NEW = 'Zelda Fixture-Private';
const CANARY_BACKFILL = 'Quentin Fixture-Secret';
const CANARY_FRAGMENTS = ['Zelda', 'Fixture-Private', 'Quentin', 'Fixture-Secret'];

const HIRE_NEW = 'gh-app-10000001';
const HIRE_BACKFILL = 'gh-app-10000002';

/** What the protected store answers for the two hires on screen. */
const STORED_NAMES = new Map<string, string>([
  [HIRE_NEW, CANARY_NEW],
  [HIRE_BACKFILL, CANARY_BACKFILL],
]);

function d(y: number, m: number, day: number): Date {
  return new Date(y, m - 1, day, 12, 0, 0);
}

function makeReq(overrides: Partial<Requisition> & { req_id: string }): Requisition {
  return {
    req_title: 'Senior Project Engineer',
    function: 'Engineering',
    job_family: null,
    level: null,
    location_type: LocationType.Onsite,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: d(2025, 1, 1),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'u-hm1',
    recruiter_id: 'u-rec1',
    business_unit: null,
    headcount_type: null,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

/** A hire with an offer on record, so it reaches All Offers as well as Number of Hires. */
function hire(id: string, when: Date, reqId: string, atsCandidateId: string | null): Candidate {
  return {
    candidate_id: id,
    req_id: reqId,
    ats_candidate_id: atsCandidateId,
    source: CandidateSource.Inbound,
    applied_at: d(2026, 7, 1),
    first_contacted_at: null,
    current_stage: 'HIRED',
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Hired,
    is_hire: true,
    hired_at: when,
    offer_extended_at: d(2026, 8, 10),
    offer_accepted_at: d(2026, 8, 14),
  };
}

const REQS: Requisition[] = [
  makeReq({ req_id: 'R-NEW', req_number: 'JR100', req_title: 'Director, Direct Procurement', raw_data: { custom_fields: { additional_headcount_or_replacement: 'New Headcount' } } }),
  makeReq({ req_id: 'R-BF', req_number: 'JR200', req_title: 'Senior Project Engineer', hiring_manager_id: 'u-hm2', headcount_type: HeadcountType.Backfill }),
];

const USERS: User[] = [
  { user_id: 'u-rec1', name: 'Dana Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
  { user_id: 'u-hm1', name: 'Hiring Manager Beta', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
  { user_id: 'u-hm2', name: 'Hiring Manager Delta', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
];

const FILTERS: MetricFilters = {
  dateRange: { startDate: d(2026, 9, 7), endDate: d(2026, 9, 8) },
  useWeighted: false,
  normalizeByLoad: false,
};

// Last complete week is Mon 31 Aug – Sun 6 Sep: both hires land in it.
const CANDIDATES: Candidate[] = [
  hire(HIRE_NEW, d(2026, 8, 31), 'R-NEW', '77'),
  hire(HIRE_BACKFILL, d(2026, 9, 2), 'R-BF', '78'),
];

const SOURCES: WeeklyReportPackSources = {
  requisitions: REQS,
  candidates: CANDIDATES,
  users: USERS,
  filters: FILTERS,
  asOf: AS_OF,
};

function makePack(): WeeklyHiringUpdatePack {
  return buildWeeklyHiringUpdate({
    requisitions: REQS,
    candidates: CANDIDATES,
    events: [],
    users: USERS,
    config: DEFAULT_CONFIG,
    filters: FILTERS,
    asOf: AS_OF,
  });
}

function renderPanel() {
  window.localStorage.setItem('dataMaskingEnabled', 'false');
  return render(
    <DataMaskingProvider>
      <WeeklyHiringUpdate pack={makePack()} orgName="Contoso Ltd" reportSources={SOURCES} />
    </DataMaskingProvider>,
  );
}

/** Read a saved Blob the way a recipient's spreadsheet would: bytes, then parse. */
function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
}

function readBlobAsText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

function expectNoCanary(text: string, where: string) {
  for (const fragment of [CANARY_NEW, CANARY_BACKFILL, ...CANARY_FRAGMENTS]) {
    if (text.includes(fragment)) throw new Error(`${where} carries the candidate name fragment "${fragment}"`);
  }
}

const PERMITTED = { names: STORED_NAMES, status: 'ok' as const, loading: false };
const DENIED = { names: new Map<string, string>(), status: 'denied' as const, loading: false };

beforeEach(() => {
  window.localStorage.clear();
  (saveAs as jest.Mock).mockReset();
  mockUseAuth.mockReturnValue({ currentOrg: { id: ORG, name: 'Contoso Ltd' }, canViewCandidateNames: true });
  mockUseCandidateNames.mockReturnValue(PERMITTED);
});

describe('WeeklyHiringUpdate export canary', () => {
  it('asks the store for exactly the hires on screen and shows their names to a permitted viewer', async () => {
    renderPanel();
    await waitFor(() => expect(screen.getByText('New hire')).toBeTruthy());
    expect(mockUseCandidateNames).toHaveBeenCalled();
    const askedIds = mockUseCandidateNames.mock.calls[0][0] as string[];
    expect(askedIds).toHaveLength(2);
    expect(new Set(askedIds)).toEqual(new Set([HIRE_NEW, HIRE_BACKFILL]));

    const newRow = screen.getByText('Director, Direct Procurement').closest('tr') as HTMLElement;
    expect(within(newRow).getByText(CANARY_NEW)).toBeTruthy();
    const backfillRow = screen.getByText('Senior Project Engineer').closest('tr') as HTMLElement;
    expect(within(backfillRow).getByText(CANARY_BACKFILL)).toBeTruthy();
  });

  it('renders no New hire column, and no name anywhere, when the store refuses the account', () => {
    mockUseCandidateNames.mockReturnValue(DENIED);
    const { container } = renderPanel();
    expect(screen.queryByText('New hire')).toBeNull();
    // The rest of the row is intact: the hiring manager still reads.
    expect(screen.getByText('Hiring Manager Beta')).toBeTruthy();
    expectNoCanary(container.innerHTML, 'the denied screen');
    expectNoCanary(document.body.innerHTML, 'the denied document');
  });

  it('writes a workbook with no name column and no name cell while the name is on screen', async () => {
    renderPanel();
    await waitFor(() => expect(screen.getByText(CANARY_NEW)).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: /download report pack \(\.xlsx\)/i }));
    expect(saveAs).toHaveBeenCalledTimes(1);
    const [blob] = (saveAs as jest.Mock).mock.calls[0] as [Blob, string];
    expect(blob).toBeInstanceOf(Blob);

    const bytes = await readBlobAsArrayBuffer(blob);
    const workbook = XLSX.read(new Uint8Array(bytes), { type: 'array', cellDates: true });
    expect(workbook.SheetNames).toContain(SHEET_ALL_OFFERS);

    // The hire made it into the file as an application id, so the canary
    // check below is looking at a row that exists.
    const allOffers = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[SHEET_ALL_OFFERS], { header: 1, raw: true });
    const headers = allOffers[0] as string[];
    expect(headers).toContain('Application ID');
    expect(headers).not.toContain('First Name');
    expect(headers).not.toContain('Last Name');
    expect(headers.filter((h) => /^(first|last|full|candidate|new hire) name$/i.test(String(h)))).toEqual([]);
    const applicationIds = allOffers.slice(1).map((row) => String(row[headers.indexOf('Application ID')]));
    expect(applicationIds).toEqual(expect.arrayContaining(['10000001', '10000002']));

    for (const sheetName of workbook.SheetNames) {
      const cells = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName], { header: 1, raw: true });
      expectNoCanary(JSON.stringify(cells), `sheet "${sheetName}"`);
      const sheetHeaders = (cells[0] ?? []) as unknown[];
      expect(sheetHeaders.filter((h) => /^(first|last|full|candidate|new hire) name$/i.test(String(h)))).toEqual([]);
    }
    // The whole parsed workbook, properties included, not just the cells.
    expectNoCanary(JSON.stringify(workbook), 'the parsed workbook');
  });

  it('copies text with no name, the role beside its hiring manager, and the footer as the last line', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    renderPanel();
    await waitFor(() => expect(screen.getByText(CANARY_NEW)).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: /copy as text/i }));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const text = writeText.mock.calls[0][0] as string;
    expectNoCanary(text, 'the copied text');
    expect(text).not.toContain(HIRE_NEW);
    expect(text).not.toContain('10000001');
    expect(text).toContain('Roles filled last week (2)');
    expect(text).toContain('• Director, Direct Procurement - Hiring Manager Beta\n');
    expect(text).toContain('• Senior Project Engineer - Hiring Manager Delta\n');
    expect(text.trimEnd().endsWith(NAMES_NOT_IN_TEXT)).toBe(true);
    await screen.findByText('Copied');
  });

  it('downloads the same text as a .txt with no name and the footer as the last line', async () => {
    const created: Blob[] = [];
    const createObjectURL = jest.fn((blob: Blob) => { created.push(blob); return 'blob:platovue/hiring-update'; });
    const revokeObjectURL = jest.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL });
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      renderPanel();
      await waitFor(() => expect(screen.getByText(CANARY_NEW)).toBeTruthy());
      fireEvent.click(screen.getByRole('button', { name: /^download$/i }));

      expect(click).toHaveBeenCalledTimes(1);
      expect(created).toHaveLength(1);
      const text = await readBlobAsText(created[0]);
      expectNoCanary(text, 'the downloaded text');
      expect(text).not.toContain(HIRE_NEW);
      expect(text).toContain('• Director, Direct Procurement - Hiring Manager Beta\n');
      expect(text.trimEnd().endsWith(NAMES_NOT_IN_TEXT)).toBe(true);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:platovue/hiring-update');
    } finally {
      click.mockRestore();
    }
  });
});
