import { buildOpenReqStatusReport } from '../openReqStatusReport';
import type { OpenReqStatusReportInputs } from '../openReqStatusReport';
import { buildWeeklyReportPack } from '../weeklyReportPackService';
import { DEFAULT_CONFIG } from '../../types/config';
import { CandidateDisposition, LocationType, RequisitionStatus } from '../../types/entities';
import type { Candidate, Requisition, User } from '../../types/entities';
import type { MetricFilters } from '../../types/metrics';

const asOf = new Date('2026-09-12T12:00:00Z');
const filters: MetricFilters = {
  dateRange: { startDate: new Date('2026-09-11'), endDate: asOf },
  useWeighted: false,
  normalizeByLoad: false,
};
const requisition = {
  req_id: 'gh-job-1', req_title: 'Example role', status: RequisitionStatus.Open,
  hiring_manager_id: 'gh-hm-1', location_type: LocationType.Onsite,
  opened_at: new Date('2025-01-01'), openings_count: 3,
  raw_data: {
    hiring_manager_ids: ['gh-hm-1', 'gh-hm-2'], openings_observed: true,
    openings: [
      { id: 1, status: 'open', application_id: null },
      { id: 2, status: 'open', application_id: null },
      { id: 3, status: 'closed', application_id: 123 },
    ],
  },
} as unknown as Requisition;
const application = {
  candidate_id: 'private-application-id', req_id: requisition.req_id,
  name: 'Private candidate name', disposition: CandidateDisposition.Active,
  current_stage: 'SCREEN', applied_at: new Date('2026-09-01'),
} as Candidate;
const inputs: OpenReqStatusReportInputs = {
  requisitions: [requisition], candidates: [application], events: [],
  users: [{ user_id: 'gh-hm-1', name: 'Primary manager' }, { user_id: 'gh-hm-2', name: 'Secondary manager' }] as User[],
  config: DEFAULT_CONFIG, filters, asOf, loadedAt: null,
};

function records(overrides: Partial<typeof inputs> = {}) {
  const sheet = buildOpenReqStatusReport({ ...inputs, ...overrides });
  return sheet.rows.map(row => Object.fromEntries(sheet.columns.map((column, index) => [column, row[index]])));
}

describe('operational inventory workbook sheet', () => {
  it('uses current multi-account scope rather than report-period or primary-manager scope', () => {
    const rows = records({ filters: { ...filters, hiringManagerIds: ['gh-hm-2'] } });
    expect(rows).toHaveLength(1);
    expect(rows[0]['Remaining openings to fill']).toBe(2);
    expect(rows[0]['ATS opening records']).toBe(3);
    expect(rows[0]['Hiring managers']).toBe('Primary manager; Secondary manager');
    expect(records({ filters: { ...filters, hiringManagerIds: ['unselected'] } })).toEqual([]);
    expect(records({ filters: { ...filters, locationTypes: [LocationType.Remote] } })).toEqual([]);
  });

  it('deduplicates requisitions and applications and excludes accepted or terminal applications', () => {
    const rows = records({
      requisitions: [requisition, requisition],
      candidates: [application, application,
        { ...application, candidate_id: 'accepted', offer_accepted_at: new Date('2026-09-01') },
        { ...application, candidate_id: 'rejected', disposition: CandidateDisposition.Rejected }],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]['Active unaccepted applications']).toBe(1);
    expect(JSON.stringify(rows)).not.toContain(application.name);
    expect(JSON.stringify(rows)).not.toContain(application.candidate_id);
  });

  it('leaves unknown demand blank, without hiding a confirmed zero', () => {
    const unknown = records({ requisitions: [{ ...requisition, raw_data: undefined }] })[0];
    expect(unknown['Remaining openings to fill']).toBeNull();
    expect(unknown['Opening evidence']).toBe('Unknown');
    expect(unknown['Ownership evidence']).toContain('unavailable');
    const zero = records({ requisitions: [{ ...requisition, openings_count: 0, raw_data: { openings: [], openings_observed: true } }] })[0];
    expect(zero['Remaining openings to fill']).toBe(0);
    expect(zero['Opening evidence']).toBe('Resolved');
  });

  it('excludes paused and closed roles and preserves an empty scope', () => {
    expect(records({ requisitions: [
      { ...requisition, status: RequisitionStatus.OnHold },
      { ...requisition, req_id: 'closed', status: RequisitionStatus.Closed },
    ] })).toEqual([]);
    expect(records({ requisitions: [] })).toEqual([]);
  });

  it('masks every manager account and records assessment provenance without inventing a load date', () => {
    const sheet = buildOpenReqStatusReport({ ...inputs, maskName: () => 'Masked manager' });
    expect(JSON.stringify(sheet)).not.toContain('Primary manager');
    expect(JSON.stringify(sheet)).not.toContain('Secondary manager');
    expect(records()[0]['Assessed at']).toBe(asOf.toISOString());
    expect(records({ loadedAt: asOf })[0]['Loaded at']).toBe(asOf.toISOString());
    expect(sheet.columnWidths).toHaveLength(sheet.columns.length);
    expect(records()[0]['Loaded at']).toBeNull();
    expect(records({ loadedAt: new Date('invalid') })[0]['Loaded at']).toBeNull();
    expect(records()[0]['Counting rule']).toBe('open-req-inventory-v2');
    expect(() => records({ asOf: new Date('invalid') })).toThrow('valid assessment date');
  });

  it('adds an explicit operational supplement without changing legacy workbook sheets', () => {
    const legacy = buildWeeklyReportPack(inputs);
    const extended = buildWeeklyReportPack({ ...inputs, operationalInventory: { events: [], config: DEFAULT_CONFIG, loadedAt: null } });
    expect(extended.sheets.map(sheet => sheet.name)).toEqual(['All Offers', 'Number of Hires', 'Open Reqs', 'Open Req Status', 'Notes']);
    expect(extended.sheets.slice(0, 3)).toEqual(legacy.sheets.slice(0, 3));
    expect(extended.openReqStatus).toEqual(buildOpenReqStatusReport(inputs));
    expect(JSON.stringify(extended.notes.rows)).toContain('not a reconstruction of last week');
    expect(JSON.stringify(extended.notes.rows)).toContain('counts can differ');
  });
});
