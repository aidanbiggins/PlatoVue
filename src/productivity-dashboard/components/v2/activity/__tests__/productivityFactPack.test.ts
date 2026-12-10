/**
 * The Productivity pack: numbers with citable key paths, people named as the
 * page names them, and nothing that identifies a candidate.
 */

import { buildProductivityFactPack, PACK_PEOPLE_LIMIT, PRODUCTIVITY_PAGE_ID } from '../productivityFactPack';
import { buildOutreachFacts, mergeProductivityRows, sortProductivityRows, type ProductivityTableRow } from '../productivityRows';
import type { MetricFilters } from '../../../../types/metrics';
import { CANDIDATES, OUTREACH_ROWS, RANGE_END, RANGE_START, SYNCED_AT, USERS, makeReport, makeSnapshot, makeSummary, outreachRow } from '../__fixtures__/productivityFixture';

const FILTERS: MetricFilters = { dateRange: { startDate: RANGE_START, endDate: RANGE_END }, useWeighted: false, normalizeByLoad: false };

function packFor(report = makeReport(), mode: 'raw' | 'weighted' = 'raw', options: {
  snapshot?: ReturnType<typeof makeSnapshot>;
  filters?: MetricFilters;
  people?: (people: ProductivityTableRow[]) => ProductivityTableRow[];
} = {}) {
  const snapshot = options.snapshot ?? makeSnapshot();
  const selection = report.selection ?? undefined;
  const outreach = buildOutreachFacts(makeSummary(snapshot, selection), snapshot, USERS, report.selection);
  const merged = mergeProductivityRows({ report, outreach, users: USERS });
  const sorted = sortProductivityRows(report, merged.people, 'hires', 'desc', mode, r => r.name);
  const rows = [...(options.people ? options.people(sorted) : sorted), ...merged.residual];
  return buildProductivityFactPack({
    report,
    outreach,
    mode,
    rows,
    nameOf: r => (r.nameIsPerson ? `Masked ${r.key}` : r.name),
    filters: options.filters ?? FILTERS,
    sampleSizes: { requisitions: 2, candidates: CANDIDATES.length },
  });
}

type PackData = {
  period: { outreach_weeks: Record<string, number | string | null>; outreach_not_narrowed_by: string[] };
  team: { outreach: unknown };
  people: Array<{ name: string; kind: string }>;
  quality: {
    positive_response_by_week: Array<{ week: string; rate: number | null; contacted: number | null; complete: boolean }>;
    positive_response_unknown_reason?: string;
  };
};

describe('buildProductivityFactPack', () => {
  it('keeps the page id and gives citable key paths', () => {
    const pack = packFor();
    expect(pack.page_id).toBe(PRODUCTIVITY_PAGE_ID);
    expect(pack.page_label).toBe('Productivity');
    expect(pack.valid_key_paths).toEqual(expect.arrayContaining([
      'team.screens.count',
      'team.hires.weighted',
      'team.outreach.count',
      'period.outreach_weeks.counted',
      'this_week.booked.screens.count',
      'offers_now.waiting_on_candidate',
      'people[0].name',
      'people[0].hires',
      'quality.maturity_days',
      'follow_ups.scorecards_owed',
    ]));
    const data = pack.data as { team: { screens: { count: number } }; people: Array<{ name: string }>; mode: string };
    expect(data.team.screens.count).toBe(2);
    expect(data.mode).toBe('raw');
  });

  it('names people as the page does and carries no candidate ids, names or emails', () => {
    const pack = packFor();
    const json = JSON.stringify(pack);
    const data = pack.data as { people: Array<{ name: string }> };
    expect(data.people[0].name).toBe('Masked rec-2');
    for (const c of CANDIDATES) {
      expect(json).not.toContain(`"${c.candidate_id}"`);
      expect(json).not.toContain(c.ats_candidate_id as string);
    }
    expect(json).not.toMatch(/@co\.test|@else\.test/);
  });

  it('leaves an unrecorded stage out and says why', () => {
    const pack = packFor(makeReport({ recorded: { screens: true, hm_screens: true, full_loops: false }, unknownNote: 'Onsites and finals have no interview records.' }));
    const data = pack.data as { team: Record<string, unknown> & { unknown: Array<{ measure: string; reason: string }> }; people: Array<Record<string, unknown>> };
    expect(data.team.full_loops).toBeUndefined();
    expect(data.team.unknown).toEqual([{ measure: 'full_loops', reason: 'Onsites and finals have no interview records.' }]);
    expect('full_loops' in data.people[0]).toBe(false);
    expect(pack.valid_key_paths).not.toContain('team.full_loops.count');
  });

  it('says which mode the reader is in', () => {
    expect((packFor(makeReport(), 'weighted').data as { mode: string }).mode).toBe('weighted');
  });
});

describe('review fixes', () => {
  it('carries every active master filter, and names what outreach is not narrowed by', () => {
    const pack = packFor(makeReport(), 'raw', {
      filters: { ...FILTERS, functions: ['Engineering'], businessUnits: ['ALPHA'], levels: ['IC4'], regions: ['AMER'], hiringManagerIds: ['hm-1'], sources: ['Referral'], costCenters: [] },
    });
    expect(pack.filter_context).toEqual(expect.objectContaining({
      functions: ['Engineering'],
      business_units: ['ALPHA'],
      levels: ['IC4'],
      regions: ['AMER'],
      hiring_managers: ['hm-1'],
      sources: ['Referral'],
      outreach_not_narrowed_by: ['Hiring manager', 'Function', 'Business unit', 'Level', 'Region', 'Source'],
    }));
    expect(pack.filter_context.cost_centers).toBeUndefined();
    // The model reads `data`, so the scope is said there too.
    expect((pack.data as PackData).period.outreach_not_narrowed_by).toEqual(['Hiring manager', 'Function', 'Business unit', 'Level', 'Region', 'Source']);
    expect((packFor().data as PackData).period.outreach_not_narrowed_by).toEqual([]);
  });

  it('counts left-out outreach weeks by why, and gives an incomplete week no rate', () => {
    // Sep 14 was read but capped at the row limit: left out as capped, not as not synced.
    const snapshot = makeSnapshot([...OUTREACH_ROWS, outreachRow({ week_start: '2026-09-14', contacted: 100, interested: 10 })]);
    snapshot.weeks = [{ week_start: '2026-09-14', synced_at: SYNCED_AT, truncated: true }, ...(snapshot.weeks ?? [])];
    const data = packFor(makeReport(), 'raw', { snapshot }).data as PackData;
    const weeks = data.period.outreach_weeks;
    const capped = data.quality.positive_response_by_week.find(w => w.week === '2026-09-14')!;
    expect(capped).toEqual({ week: '2026-09-14', rate: null, contacted: 100, complete: false });
    const complete = data.quality.positive_response_by_week.find(w => w.week === '2026-09-21')!;
    expect(complete.complete).toBe(true);
    expect(complete.rate).not.toBeNull();
    // The not-synced count holds only its own two weeks, not the capped one.
    expect(weeks).toEqual({ counted: 1, not_synced: 2, capped: 1, not_final: 0, running_week_so_far: 5 });
  });

  it('reads scorecards owed as unknown when no sitting was checked, by the page\'s rule', () => {
    const base = makeReport();
    const none = makeReport({ followUps: { ...base.followUps, scorecards: { ...base.followUps.scorecards, owed: 0, sittingsHeld: 0, interviewerMetadataAvailable: true } } });
    expect((packFor(none).data as { follow_ups: { scorecards_owed: number | null } }).follow_ups.scorecards_owed).toBeNull();
    expect((packFor().data as { follow_ups: { scorecards_owed: number | null } }).follow_ups.scorecards_owed).toBe(1);
  });

  it('keeps the residual rows after slicing the people', () => {
    const many = (people: ProductivityTableRow[]) =>
      Array.from({ length: PACK_PEOPLE_LIMIT + 5 }, (_, i) => ({ ...people[0], key: `p-${i}` }));
    const data = packFor(makeReport(), 'raw', { people: many }).data as PackData;
    expect(data.people).toHaveLength(PACK_PEOPLE_LIMIT + 1);
    expect(data.people[data.people.length - 1]).toEqual(expect.objectContaining({ name: 'Unattributed', kind: 'unattributed' }));
  });
});

describe('review fixes 3', () => {
  it('claims no counted outreach week and no weekly rate for a selection with nobody in Juicebox, and says why', () => {
    // Ben (rec-2) is in no Juicebox row: the synced weeks hold 0 for him, which is not his outreach.
    const data = packFor(makeReport({ selection: ['rec-2'] })).data as PackData;
    expect(data.team.outreach).toBeNull();
    expect(data.period.outreach_weeks.counted).toBeNull();
    expect(data.period.outreach_weeks.unknown_reason).toBe('None of the selected people is in Juicebox');
    expect(data.quality.positive_response_by_week).toEqual([]);
    expect(data.quality.positive_response_unknown_reason).toBe('None of the selected people is in Juicebox');
    // No row anywhere claims a counted zero.
    expect(JSON.stringify(data.quality)).not.toMatch(/"contacted":0/);
    // A selection in Juicebox still counts its weeks.
    const ana = packFor(makeReport({ selection: ['rec-1'] })).data as PackData;
    expect(ana.period.outreach_weeks.counted).toBe(1);
    expect(ana.period.outreach_weeks.unknown_reason).toBeUndefined();
  });

  it('describes the report\'s own run, not live filters that moved on while it is worked out', () => {
    // The filters moved on (October, one recruiter, a Function); the September team report is still on screen.
    const live: MetricFilters = { ...FILTERS, dateRange: { startDate: new Date(2026, 9, 1), endDate: new Date(2026, 9, 31) }, recruiterIds: ['rec-1'], functions: ['Engineering'] };
    const pack = packFor(makeReport({ atsNarrowedBy: [] }), 'raw', { filters: live });
    expect(pack.filter_context.date_range).toEqual({ start: '2026-09-01', end: '2026-09-30' });
    expect(pack.filter_context.recruiters).toBeUndefined();
    expect(pack.filter_context.functions).toBeUndefined();
    expect(pack.filter_context.outreach_not_narrowed_by).toBeUndefined();
    expect((pack.data as PackData).period.outreach_not_narrowed_by).toEqual([]);
    // A run narrowed by a Function and one recruiter says so, whatever the live filters say.
    const narrowed = packFor(makeReport({ atsNarrowedBy: ['Function'], selection: ['rec-1'] }), 'raw', { filters: { ...FILTERS, functions: ['Engineering'] } });
    expect(narrowed.filter_context).toEqual(expect.objectContaining({ recruiters: ['rec-1'], functions: ['Engineering'], outreach_not_narrowed_by: ['Function'] }));
    expect((narrowed.data as PackData).period.outreach_not_narrowed_by).toEqual(['Function']);
  });

  it('names the values the run was narrowed to, not the ones the live filters moved to', () => {
    // Built under Function = Engineering; the live filter has since moved to Sales.
    const report = makeReport({ atsNarrowedBy: ['Function'], atsNarrowedValues: { functions: ['Engineering'] } });
    const pack = packFor(report, 'raw', { filters: { ...FILTERS, functions: ['Sales'], levels: ['L5'] } });
    expect(pack.filter_context.functions).toEqual(['Engineering']);
    expect(pack.filter_context.levels).toBeUndefined();
    // A run with no narrowing names none, whatever the live filters hold.
    const plain = packFor(makeReport({ atsNarrowedBy: [], atsNarrowedValues: {} }), 'raw', { filters: { ...FILTERS, functions: ['Sales'] } });
    expect(plain.filter_context.functions).toBeUndefined();
  });
});
