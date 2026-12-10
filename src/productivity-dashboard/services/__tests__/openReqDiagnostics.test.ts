import { activeSourceMix, addStageAgeSignals, buildOpenReqNextSteps, operationalSignalSummary, reportedRequisitionAge, splitSignalAction, summarizeReportedAge } from '../openReqDiagnostics';
import { buildOpenReqInventory } from '../openReqStatusService';
import type { OpenReqRow, OperationalSignal } from '../openReqStatusService';
import type { OperationalStageBaseline } from '../openReqStageBaselines';
import { hasOpenReqDataGaps } from '../openReqPresentation';
import { openReqStageLabel } from '../openReqScan';
import { openReqThresholds, validOpenReqThresholds } from '../openReqThresholds';
import { DEFAULT_CONFIG } from '../../types/config';
import { CandidateDisposition, CanonicalStage, RequisitionStatus } from '../../types/entities';
import type { Candidate, Requisition } from '../../types/entities';

const cutoff = new Date('2026-09-12T12:00:00Z');
const row = (id = 'role', overrides: Partial<OpenReqRow> = {}): OpenReqRow => ({
  ...buildOpenReqInventory([{ req_id: id, req_title: id, status: RequisitionStatus.Open } as Requisition], [], [], DEFAULT_CONFIG, cutoff)[0],
  condition: 'No detected issues', signals: [], ...overrides,
});
const signal = (id: string): OperationalSignal => ({ id, title: id, detail: 'Supported evidence', action: 'Review the evidence', count: 3 });
const stage = { name: 'Screen', canonical: CanonicalStage.SCREEN, count: 3, knownAgeCount: 3, medianAge: 14, oldestAge: 20 };
const baseline: OperationalStageBaseline = { medianDays: 6, sampleSize: 30, cohort: 'Engineering', periodStart: '2025-09-12', periodEnd: '2026-09-12', basis: 'Completed intervals' };

describe('reported role age', () => {
  it('counts calendar dates, not partial 24-hour periods', () => {
    expect(reportedRequisitionAge({ opened_at: new Date('2026-09-11T23:59:00') } as Requisition, cutoff)).toBe(1);
  });
  it('keeps missing, invalid and future dates unknown', () => {
    for (const opened_at of [undefined, new Date('invalid'), new Date('2027-01-01')]) expect(reportedRequisitionAge({ opened_at } as Requisition, cutoff)).toBeNull();
  });
  it('excludes paused roles and duplicate joins from the median and coverage', () => {
    // Local midnights: ages count the dates on the host's clock.
    const first = row('one'); first.req.opened_at = new Date('2026-09-02T00:00:00');
    const second = row('two'); second.req.opened_at = new Date('2026-09-08T00:00:00');
    expect(summarizeReportedAge([first, first, second, row('unknown'), row('paused', { condition: 'Paused' })], cutoff)).toEqual({ median: 7, eligible: 2, total: 3 });
    expect(summarizeReportedAge([], cutoff)).toEqual({ median: null, eligible: 0, total: 0 });
  });
});

describe('active source composition', () => {
  it('deduplicates applications, not people across requisitions, and retains unknown sources', () => {
    const first = { candidate_id: 'application', req_id: 'one', source: ' Referral ' } as Candidate;
    expect(activeSourceMix([first, first, { ...first, req_id: 'two' }, { ...first, candidate_id: 'other', source: '' }])).toEqual([
      { source: 'Referral', count: 2, share: 2 / 3 }, { source: 'Unknown', count: 1, share: 1 / 3 },
    ]);
    expect(activeSourceMix([])).toEqual([]);
  });
});

describe('stage-aging investigations', () => {
  it('shows the requested 14-day versus 6-day example with cohort, coverage and excess days', () => {
    const input = row('one', { stages: [stage] });
    const result = addStageAgeSignals([input], () => () => baseline)[0];
    expect(result.condition).toBe('Needs attention');
    expect(result.signals[0]).toMatchObject({ count: 3, excessDays: 8 });
    expect(result.signals[0].detail).toContain('2.3×');
    expect(result.signals[0].detail).toContain('30 completed intervals');
    expect(result.signals[0].detail).toContain('oldest 20');
    expect(hasOpenReqDataGaps(result)).toBe(false);
    expect(input.signals).toEqual([]);
  });
  it('says the signal in one plain sentence; the threshold and caveats stay in the detail', () => {
    const result = addStageAgeSignals([row('one', { stages: [stage] })], () => () => baseline)[0];
    const summary = operationalSignalSummary(result, result.signals[0]);
    expect(summary).toBe(`Applications in ${openReqStageLabel('Screen')} have waited a median 14 days, about 2.3× the usual 6.0 days.`);
    expect(summary).not.toMatch(/threshold|forecast|fault/);
    expect(result.signals[0].detail).toContain('investigation threshold');
    expect(splitSignalAction(result.signals[0].action)).toEqual({ ask: 'Review the stage evidence with the hiring team and agree the next step.', caveat: 'No individual owner is inferred.' });
    expect(splitSignalAction('Check the source')).toEqual({ ask: 'Check the source', caveat: '' });
  });
  it.each([null, { ...baseline, sampleSize: 29 }, { ...baseline, medianDays: 0 }, { ...baseline, medianDays: NaN }])('does not invent an alert without a supported nonzero comparison', comparison => {
    const input = row('one', { stages: [stage] });
    expect(addStageAgeSignals([input], () => () => comparison)[0]).toBe(input);
  });
  it('uses a strict configurable ratio and does not construct history for ineligible stages', () => {
    const input = row('one', { stages: [stage] });
    expect(addStageAgeSignals([input], () => () => baseline, 3)[0]).toBe(input);
    const lookup = jest.fn(() => () => baseline);
    addStageAgeSignals([row('paused', { stages: [stage], condition: 'Paused' }), row('partial', { stages: [{ ...stage, knownAgeCount: 2 }] }), row('unmapped', { stages: [{ ...stage, canonical: 'Unmapped' }] })], lookup);
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe('next useful steps', () => {
  it('deduplicates shared coverage causes, but retains per-role operational evidence', () => {
    const first = row('one', { signals: [signal('coverage'), signal('coverage'), signal('no-movement')], movementBusinessDays: 12 });
    const second = row('two', { signals: [signal('coverage'), signal('no-movement')], movementBusinessDays: 30 });
    const result = buildOpenReqNextSteps([first, first, second]);
    expect(result).toHaveLength(3);
    expect(result[0].rows[0].req.req_id).toBe('two');
    expect(result[2].rows).toHaveLength(2);
    expect(result[2].affected).toBe(6);
  });
  it('does not mix calendar and business-day units, and removes resolved signals', () => {
    const calendar = row('calendar', { signals: [{ ...signal('stage-aging:Screen'), excessDays: 4 }] });
    const weekdays = row('weekdays', { signals: [signal('no-movement')], movementBusinessDays: 100 });
    expect(buildOpenReqNextSteps([weekdays, calendar])[0].rows[0]).toBe(calendar);
    expect(buildOpenReqNextSteps([{ ...calendar, signals: [] }])).toEqual([]);
    expect(buildOpenReqNextSteps([{ ...weekdays, condition: 'Paused' }])).toEqual([]);
  });
  it('groups 10,000 roles without dropping the evidence list', () => {
    const rows = Array.from({ length: 10000 }, (_, index) => row(`role-${index}`, { signals: [signal('coverage')] }));
    expect(buildOpenReqNextSteps(rows)[0].rows).toHaveLength(10000);
  });
});

describe('investigation threshold configuration', () => {
  it.each([undefined, null, {}, { movementBusinessDays: 0, stageAgeRatio: 1.5 }, { movementBusinessDays: 10, stageAgeRatio: 1 }, { movementBusinessDays: 10.1, stageAgeRatio: 2 }, { movementBusinessDays: 10, stageAgeRatio: Infinity }])('rejects invalid settings and falls back explicitly', value => {
    expect(validOpenReqThresholds(value)).toBe(false);
    expect(openReqThresholds(value)).toEqual({ movementBusinessDays: 10, stageAgeRatio: 1.5 });
  });
  it('uses workspace configuration in inventory rules', () => {
    const req = { req_id: 'csv-role', req_title: 'Role', status: RequisitionStatus.Open, raw_data: { openings: [{ id: 1, status: 'open', opened_at: '2026-08-01' }] } } as unknown as Requisition;
    const configured = { ...DEFAULT_CONFIG, openReqThresholds: { movementBusinessDays: 100, stageAgeRatio: 2 } };
    expect(buildOpenReqInventory([req], [], [], DEFAULT_CONFIG, cutoff)[0].signals.some(item => item.id === 'no-movement')).toBe(true);
    expect(buildOpenReqInventory([req], [], [], configured, cutoff)[0].signals.some(item => item.id === 'no-movement')).toBe(false);
  });
});

describe('stage-aging evidence beside the finding', () => {
  const req = { req_id: 'aging', req_title: 'Aging role', status: RequisitionStatus.Open } as Requisition;
  const application = (id: string, stage: string, entered: string | null) => ({
    candidate_id: id, req_id: 'aging', disposition: CandidateDisposition.Active, current_stage: stage,
    current_stage_entered_at: entered ? new Date(entered) : null,
  } as unknown as Candidate);
  // 14, 20 and 10 days in screen at the cutoff; one onsite application at 2 days.
  const applications = [
    application('csv-a', 'SCREEN', '2026-08-29T12:00:00Z'),
    application('csv-onsite', 'ONSITE', '2026-09-10T12:00:00Z'),
    application('csv-b', 'SCREEN', '2026-08-23T12:00:00Z'),
    application('csv-c', 'SCREEN', '2026-09-02T12:00:00Z'),
  ];
  const inventory = () => buildOpenReqInventory([req], applications, [], DEFAULT_CONFIG, cutoff);

  it('carries the comparison and each counted application, by position, with its age and entry', () => {
    const [result] = addStageAgeSignals(inventory(), () => () => baseline, 1.5, { events: [], cutoff });
    const finding = result.signals.find(item => item.id === 'stage-aging:SCREEN');
    expect(result.signals.filter(item => item.id.startsWith('stage-aging:'))).toHaveLength(1);
    expect(finding?.stageAging).toEqual({
      stage: 'SCREEN', medianAge: 14, oldestAge: 20, usualDays: 6, ratio: 1.5,
      cohort: 'Engineering', sampleSize: 30, periodStart: '2025-09-12', periodEnd: '2026-09-12',
      applications: [
        { index: 0, age: 14, enteredAt: '2026-08-29T12:00:00.000Z' },
        { index: 2, age: 20, enteredAt: '2026-08-23T12:00:00.000Z' },
        { index: 3, age: 10, enteredAt: '2026-09-02T12:00:00.000Z' },
      ],
    });
    // The ages are the ones the median was taken over, and the positions name the row's own applications.
    const ages = finding!.stageAging!.applications!.map(item => item.age as number).sort((first, second) => first - second);
    expect(ages[1]).toBe(finding!.stageAging!.medianAge);
    expect(finding!.stageAging!.applications!.map(item => result.applications[item.index].candidate_id)).toEqual(['csv-a', 'csv-b', 'csv-c']);
    // No application id travels with the finding (it is spread into shared payloads).
    expect(JSON.stringify(finding!.stageAging)).not.toMatch(/csv-/);
  });

  it('leaves the per-application ages absent, not empty, when the build has no history to read', () => {
    const [result] = addStageAgeSignals(inventory(), () => () => baseline, 1.5);
    const finding = result.signals.find(item => item.id === 'stage-aging:SCREEN');
    expect(finding?.stageAging?.medianAge).toBe(14);
    expect(finding?.stageAging?.applications).toBeUndefined();
  });

  it('keeps an unknown stage entry null, never zero days', () => {
    // A Greenhouse application with no verified entry has no age.
    const unknown = { ...applications[0], candidate_id: 'gh-app-9' } as Candidate;
    const rows = inventory();
    const [result] = addStageAgeSignals([{ ...rows[0], applications: [...rows[0].applications, unknown] }], () => () => baseline, 1.5, { events: [], cutoff });
    const entries = result.signals.find(item => item.id === 'stage-aging:SCREEN')!.stageAging!.applications!;
    expect(entries).toHaveLength(4);
    expect(entries[3]).toEqual({ index: 4, age: null, enteredAt: null });
  });
});
