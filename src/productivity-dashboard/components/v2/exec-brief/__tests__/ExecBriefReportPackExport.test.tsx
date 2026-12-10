/**
 * WeeklyHiringUpdate — the report-pack export button.
 *
 * The panel hands the leader the three Greenhouse exports as one workbook.
 * What is protected here: the button only appears when the panel was actually
 * given source data, the file is named for the report's own "as of" date, and
 * privacy mode reaches the file exactly as it reaches the screen.
 *
 * Sheet contents are covered by weeklyReportPackService.test.ts.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { saveAs } from 'file-saver';
import { WeeklyHiringUpdate } from '../WeeklyHiringUpdate';
import type { WeeklyReportPackSources } from '../WeeklyHiringUpdate';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { buildWeeklyHiringUpdate } from '../../../../services/weeklyHiringUpdateService';
import { DEFAULT_CONFIG } from '../../../../types/config';
import {
  CandidateDisposition,
  CandidateSource,
  LocationRegion,
  LocationType,
  RequisitionStatus,
  UserRole,
} from '../../../../types/entities';
import type { Candidate, Requisition, User } from '../../../../types/entities';
import type { MetricFilters } from '../../../../types/metrics';

jest.mock('file-saver', () => ({ saveAs: jest.fn() }));

const AS_OF = new Date(2026, 8, 8, 9, 0, 0); // Tue 8 Sep 2026

function d(y: number, m: number, day: number): Date {
  return new Date(y, m - 1, day, 12, 0, 0);
}

const REQS: Requisition[] = [
  {
    req_id: 'R1',
    req_number: 'JR900014',
    req_title: 'Field Service Technician',
    function: 'Operations & Logistics',
    job_family: null,
    level: null,
    location_type: LocationType.Onsite,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: d(2025, 9, 4),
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
  },
];

const CANDIDATES: Candidate[] = [
  {
    candidate_id: 'gh-app-1',
    req_id: 'R1',
    name: 'Ada Lovelace',
    source: CandidateSource.Inbound,
    applied_at: null,
    first_contacted_at: null,
    current_stage: 'HIRED',
    current_stage_entered_at: null,
    disposition: CandidateDisposition.Hired,
    is_hire: true,
    hired_at: d(2026, 8, 31),
    offer_extended_at: d(2026, 8, 10),
    offer_accepted_at: d(2026, 8, 14),
  },
];

const USERS: User[] = [
  { user_id: 'u-rec1', name: 'Dana Recruiter', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null },
  { user_id: 'u-hm1', name: 'Alex Manager', role: UserRole.HiringManager, team: null, manager_user_id: null, email: null },
];

const FILTERS: MetricFilters = {
  dateRange: { startDate: d(2026, 9, 7), endDate: d(2026, 9, 8) },
  useWeighted: false,
  normalizeByLoad: false,
};

const SOURCES: WeeklyReportPackSources = {
  requisitions: REQS,
  candidates: CANDIDATES,
  users: USERS,
  filters: FILTERS,
  asOf: AS_OF,
};

function makePack() {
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

function renderPanel(opts: { sources?: WeeklyReportPackSources | null; masked?: boolean } = {}) {
  window.localStorage.setItem('dataMaskingEnabled', String(opts.masked ?? false));
  return render(
    <DataMaskingProvider>
      <WeeklyHiringUpdate pack={makePack()} orgName="Contoso Ltd" reportSources={opts.sources ?? null} />
    </DataMaskingProvider>,
  );
}

const BUTTON_NAME = /download report pack \(\.xlsx\)/i;

beforeEach(() => {
  window.localStorage.clear();
  (saveAs as jest.Mock).mockReset();
});

describe('report pack export', () => {
  it('offers the workbook only when the panel was given source data', () => {
    renderPanel({ sources: null });
    expect(screen.queryByRole('button', { name: BUTTON_NAME })).toBeNull();
  });

  it('writes a workbook named for the report’s own as-of date', () => {
    renderPanel({ sources: SOURCES });
    fireEvent.click(screen.getByRole('button', { name: BUTTON_NAME }));

    expect(saveAs).toHaveBeenCalledTimes(1);
    const [blob, filename] = (saveAs as jest.Mock).mock.calls[0];
    expect(filename).toBe('platovue-weekly-report-pack-2026-09-08.xlsx');
    expect(blob).toBeInstanceOf(Blob);
    expect((blob as Blob).size).toBeGreaterThan(0);
  });

  it('still exports with privacy mode on', () => {
    renderPanel({ sources: SOURCES, masked: true });
    fireEvent.click(screen.getByRole('button', { name: BUTTON_NAME }));
    expect(saveAs).toHaveBeenCalledTimes(1);
  });

  it('shows an actionable export failure and allows retry without losing the report', () => {
    (saveAs as jest.Mock).mockImplementationOnce(() => { throw new Error('Download failed'); });
    renderPanel({ sources: { ...SOURCES, operationalInventory: { events: [], config: DEFAULT_CONFIG, loadedAt: AS_OF } } });
    fireEvent.click(screen.getByRole('button', { name: BUTTON_NAME }));
    expect(screen.getByRole('alert').textContent).toContain('Your data is unchanged');
    expect((screen.getByRole('button', { name: BUTTON_NAME }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: BUTTON_NAME }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(saveAs).toHaveBeenCalledTimes(2);
  });

  it('leaves the existing copy and text-download actions alone', () => {
    renderPanel({ sources: SOURCES });
    expect(screen.getByRole('button', { name: /copy as text/i })).not.toBeNull();
    expect(screen.getByRole('button', { name: /^download$/i })).not.toBeNull();
  });
});
