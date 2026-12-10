/**
 * Export canary for the weekly report pack (candidate names design, D10).
 *
 * The pack has no name input: `WeeklyReportPackInputs` carries rows, users,
 * filters, a clock and a display mask, nothing that could hand it a
 * candidate's name, and it never asks the protected store. This file pins
 * that, then goes one step further: a candidate row smuggling name-shaped
 * fields (a widened select, a legacy cache) is built into a real .xlsx and
 * read back, and the file carries neither a name column nor a name cell.
 */

import * as XLSX from 'xlsx';
import {
  ALL_OFFERS_COLUMNS,
  SHEET_ALL_OFFERS,
  buildWeeklyReportPack,
} from '../weeklyReportPackService';
import type { WeeklyReportPack, WeeklyReportPackInputs } from '../weeklyReportPackService';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  CandidateDisposition,
  CandidateSource,
  LocationRegion,
  LocationType,
  RequisitionStatus,
  UserRole,
} from '../../types/entities';
import type { Candidate, Requisition, User } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';

jest.mock('../candidateNamesService', () => ({
  peekCandidateNames: () => new Map(),
  prefetchCandidateNames: () => undefined,
  resolveCandidateNames: jest.fn(),
  organizationHasCandidateNames: jest.fn(),
}));
const { resolveCandidateNames } = require('../candidateNamesService');

/** Synthetic people only. Each fragment is a canary on its own. */
const CANARY = 'Zelda Fixture-Private';
const CANARY_FRAGMENTS = [CANARY, 'Zelda', 'Fixture-Private'];

const AS_OF = new Date(2026, 8, 8, 9, 0, 0); // Tue 8 Sep 2026

function d(y: number, m: number, day: number): Date {
  return new Date(y, m - 1, day, 12, 0, 0);
}

const FILTERS: MetricFilters = {
  dateRange: { startDate: d(2026, 9, 8), endDate: d(2026, 9, 8) },
  useWeighted: false,
  normalizeByLoad: false,
};

const REQ: Requisition = {
  req_id: 'gh-job-1',
  req_number: 'JR900014',
  req_title: 'Field Service Electrician',
  function: 'Operations & Logistics',
  job_family: null,
  level: null,
  location_type: LocationType.Onsite,
  location_region: LocationRegion.AMER,
  location_city: 'Eugene',
  comp_band_min: null,
  comp_band_max: null,
  opened_at: d(2025, 9, 4),
  closed_at: null,
  status: RequisitionStatus.Open,
  hiring_manager_id: 'u-hm1',
  recruiter_id: 'u-rec1',
  business_unit: 'ALPHA',
  headcount_type: null,
  priority: null,
  target_start_date: null,
  candidate_slate_required: false,
  search_firm_used: false,
  raw_data: { custom_fields: { cost_center: 'Field', exempt_status: 'Non-Exempt' } },
};

/**
 * A hire whose row smuggles a name under every key a stray spread or a
 * widened select could put it. None is part of `Candidate`; the cast is the
 * point of the test.
 */
const SMUGGLED_HIRE = {
  candidate_id: 'gh-app-10000001',
  req_id: REQ.req_id,
  ats_candidate_id: '77',
  source: CandidateSource.Inbound,
  applied_at: d(2026, 7, 1),
  first_contacted_at: null,
  current_stage: 'HIRED',
  current_stage_entered_at: null,
  disposition: CandidateDisposition.Hired,
  is_hire: true,
  hired_at: d(2026, 8, 31),
  offer_extended_at: d(2026, 8, 10),
  offer_accepted_at: d(2026, 8, 14),
  offer_base_salary: 95000,
  offer_currency: 'USD',
  name: CANARY,
  candidate_name: CANARY,
  candidateName: CANARY,
  first_name: 'Zelda',
  last_name: 'Fixture-Private',
  raw_data: { name: CANARY, candidate: { first_name: 'Zelda', last_name: 'Fixture-Private' } },
} as unknown as Candidate;

const USERS: User[] = [
  { user_id: 'u-rec1', name: 'Dana Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
  { user_id: 'u-hm1', name: 'Alex Manager', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
];

function build(extra: Partial<WeeklyReportPackInputs> = {}): WeeklyReportPack {
  return buildWeeklyReportPack({
    requisitions: [REQ],
    candidates: [SMUGGLED_HIRE],
    users: USERS,
    filters: FILTERS,
    asOf: AS_OF,
    operationalInventory: { events: [], config: DEFAULT_CONFIG, loadedAt: AS_OF },
    ...extra,
  });
}

/** The file the leader forwards: written, then parsed back from its bytes. */
function roundTrip(pack: WeeklyReportPack): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  for (const sheet of pack.sheets) {
    const ws = XLSX.utils.aoa_to_sheet([sheet.columns, ...sheet.rows], { cellDates: true, dateNF: 'yyyy-mm-dd' });
    XLSX.utils.book_append_sheet(wb, ws, sheet.name);
  }
  const bytes = XLSX.write(wb, { bookType: 'xlsx', type: 'array', cellDates: true }) as ArrayBuffer;
  return XLSX.read(new Uint8Array(bytes), { type: 'array', cellDates: true });
}

function expectNoCanary(text: string, where: string) {
  for (const fragment of CANARY_FRAGMENTS) {
    if (text.includes(fragment)) throw new Error(`${where} carries the candidate name fragment "${fragment}"`);
  }
}

const NAME_HEADER = /^(first|last|full|candidate|new hire) name$/i;

describe('weekly report pack: no name input, no name output', () => {
  it('takes no names: every input key is listed here, and none of them is one', () => {
    // Exhaustive by type: adding a key to WeeklyReportPackInputs fails this
    // object's type, so a `names` input cannot arrive unnoticed.
    const inputKeys: Record<keyof WeeklyReportPackInputs, true> = {
      operationalInventory: true,
      requisitions: true,
      candidates: true,
      users: true,
      filters: true,
      asOf: true,
      maskName: true,
    };
    for (const key of Object.keys(inputKeys)) {
      expect(key).not.toMatch(/^names?$|candidateNames|newHire/);
    }
    expect(ALL_OFFERS_COLUMNS).not.toContain('First Name');
    expect(ALL_OFFERS_COLUMNS).not.toContain('Last Name');
    expect(ALL_OFFERS_COLUMNS.filter((c) => NAME_HEADER.test(c))).toEqual([]);
  });

  it('never asks the protected name store', () => {
    build();
    expect(resolveCandidateNames).not.toHaveBeenCalled();
  });

  for (const masked of [false, true]) {
    it(`keeps a smuggled candidate name out of every sheet, on the model and in the file (masked=${masked})`, () => {
      const pack = build(masked ? { maskName: (v) => `Person_${v.length}` } : {});

      // The hire is in the workbook, as an application id, so the canary
      // check is looking at a row that exists.
      const allOffers = pack.sheets.find((s) => s.name === SHEET_ALL_OFFERS)!;
      expect(allOffers.rows).toHaveLength(1);
      expect(allOffers.rows[0][allOffers.columns.indexOf('Application ID')]).toBe(10000001);
      expect(allOffers.columns).not.toContain('First Name');
      expect(allOffers.columns).not.toContain('Last Name');
      for (const sheet of pack.sheets) {
        expect(sheet.columns.filter((c) => NAME_HEADER.test(c))).toEqual([]);
      }
      expectNoCanary(JSON.stringify(pack), 'the pack model');

      const workbook = roundTrip(pack);
      expect(workbook.SheetNames).toEqual(pack.sheets.map((s) => s.name));
      for (const name of workbook.SheetNames) {
        const cells = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], { header: 1, raw: true });
        expectNoCanary(JSON.stringify(cells), `sheet "${name}"`);
        const headers = (cells[0] ?? []).map(String);
        expect(headers.filter((h) => NAME_HEADER.test(h))).toEqual([]);
      }
      const allOffersCells = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[SHEET_ALL_OFFERS], { header: 1, raw: true });
      const headers = allOffersCells[0].map(String);
      expect(headers).not.toContain('First Name');
      expect(headers).not.toContain('Last Name');
      expect(allOffersCells[1][headers.indexOf('Application ID')]).toBe(10000001);
      expectNoCanary(JSON.stringify(workbook), 'the parsed workbook');
    });
  }
});
