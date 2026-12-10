/**
 * Screen yield: of the screens a recruiter ran that are old enough to judge,
 * how many moved the candidate to HM Screen or beyond. Younger screens are
 * pending, never misses. The maturity window is the org's own median
 * screen→submittal time, doubled — not a constant.
 */
import {
  buildEventIndex,
  calculateExecutionVolumeMetrics,
  screenMaturityHoursFor,
} from '../metricsEngine';
import { DEFAULT_CONFIG } from '../../types/config';
import {
  CanonicalStage,
  Event,
  EventType,
  HeadcountType,
  LocationRegion,
  LocationType,
  MetricFilters,
  Requisition,
  RequisitionStatus,
} from '../../types';

function makeReq(overrides: Partial<Requisition> = {}): Requisition {
  return {
    req_id: 'REQ-1',
    req_title: 'Test',
    function: 'Engineering',
    job_family: 'Software',
    level: 'IC3',
    location_type: LocationType.Remote,
    location_region: LocationRegion.AMER,
    location_city: null,
    comp_band_min: null,
    comp_band_max: null,
    opened_at: new Date('2024-01-01T00:00:00Z'),
    closed_at: null,
    status: RequisitionStatus.Open,
    hiring_manager_id: 'HM-1',
    recruiter_id: 'REC-1',
    business_unit: null,
    headcount_type: HeadcountType.New,
    priority: null,
    target_start_date: null,
    candidate_slate_required: false,
    search_firm_used: false,
    ...overrides,
  };
}

let seq = 0;
function makeEvent(type: EventType, candidateId: string, at: string | Date, toStage: string | null, overrides: Partial<Event> = {}): Event {
  seq += 1;
  return {
    event_id: `E-${seq}`,
    candidate_id: candidateId,
    req_id: 'REQ-1',
    event_type: type,
    from_stage: null,
    to_stage: toStage,
    actor_user_id: 'REC-1',
    event_at: new Date(at),
    metadata_json: null,
    ...overrides,
  };
}

const screen = (candidateId: string, at: string | Date, durationMin?: number) =>
  makeEvent(EventType.SCREEN_COMPLETED, candidateId, at, CanonicalStage.SCREEN, {
    metadata_json: durationMin === undefined ? null : JSON.stringify({ duration_min: durationMin }),
  });

const FILTER: MetricFilters = {
  dateRange: {
    startDate: new Date('2024-02-01T00:00:00Z'),
    endDate: new Date('2999-12-31T23:59:59Z'),
  },
  useWeighted: false,
  normalizeByLoad: false,
};

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const MATURITY_20_DAYS = 20 * 24;

function yieldFor(events: Event[], maturityHours: number | null) {
  return calculateExecutionVolumeMetrics(
    events, [makeReq()], 'REC-1', FILTER, DEFAULT_CONFIG, buildEventIndex(events), undefined, undefined, maturityHours
  ).screenYield!;
}

describe('screen yield', () => {
  test('judges only matured screens; a later HM Screen entry counts as advanced', () => {
    const events = [
      screen('C-1', '2024-02-05T00:00:00Z', 30),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2024-02-12T00:00:00Z', CanonicalStage.HM_SCREEN),
      screen('C-2', '2024-02-06T00:00:00Z', 30),
      makeEvent(EventType.REJECTION_SENT, 'C-2', '2024-02-08T00:00:00Z', CanonicalStage.REJECTED),
      screen('C-3', '2024-02-07T00:00:00Z', 30),
      // C-3: nothing after the screen at all
    ];
    const y = yieldFor(events, MATURITY_20_DAYS);
    expect(y.screens).toBe(3);
    expect(y.matured).toBe(3);
    expect(y.advanced).toBe(1);
    expect(y.pending).toBe(0);
    expect(y.advanceRate).toBeCloseTo(1 / 3, 5);
    expect(y.maturityDays).toBe(20);
  });

  test('a screen younger than the maturity window is pending, not a miss', () => {
    const recent = new Date(Date.now() - 2 * DAY);
    const events = [
      screen('C-1', '2024-02-05T00:00:00Z', 30),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2024-02-12T00:00:00Z', CanonicalStage.HM_SCREEN),
      screen('C-9', recent, 30),
    ];
    const y = yieldFor(events, MATURITY_20_DAYS);
    expect(y.screens).toBe(2);
    expect(y.matured).toBe(1);
    expect(y.advanced).toBe(1);
    expect(y.pending).toBe(1);
    expect(y.advanceRate).toBe(1);
  });

  test('advancement must come AFTER the screen; a stage entered before it does not count', () => {
    const events = [
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2024-02-01T00:00:00Z', CanonicalStage.HM_SCREEN),
      screen('C-1', '2024-02-05T00:00:00Z', 30),
    ];
    const y = yieldFor(events, MATURITY_20_DAYS);
    expect(y.matured).toBe(1);
    expect(y.advanced).toBe(0);
    expect(y.advanceRate).toBe(0);
  });

  test('any stage past HM Screen counts as advanced, a move to Screen itself does not', () => {
    const events = [
      screen('C-1', '2024-02-05T00:00:00Z'),
      makeEvent(EventType.OFFER_EXTENDED, 'C-1', '2024-02-20T00:00:00Z', CanonicalStage.OFFER),
      screen('C-2', '2024-02-05T00:00:00Z'),
      makeEvent(EventType.STAGE_CHANGE, 'C-2', '2024-02-06T00:00:00Z', CanonicalStage.SCREEN),
    ];
    const y = yieldFor(events, MATURITY_20_DAYS);
    expect(y.advanced).toBe(1);
    expect(y.matured).toBe(2);
  });

  test('with no org maturity window every screen is pending and the rate is null', () => {
    const events = [
      screen('C-1', '2024-02-05T00:00:00Z', 30),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2024-02-12T00:00:00Z', CanonicalStage.HM_SCREEN),
    ];
    const y = yieldFor(events, null);
    expect(y.pending).toBe(1);
    expect(y.matured).toBe(0);
    expect(y.advanceRate).toBeNull();
    expect(y.maturityDays).toBeNull();
  });

  test('hours per advance uses recorded call lengths only, and is null without them', () => {
    const withLengths = yieldFor([
      screen('C-1', '2024-02-05T00:00:00Z', 30),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2024-02-12T00:00:00Z', CanonicalStage.HM_SCREEN),
      screen('C-2', '2024-02-05T00:00:00Z', 50),
      screen('C-3', '2024-02-05T00:00:00Z', 40),
    ], MATURITY_20_DAYS);
    expect(withLengths.medianScreenMinutes).toBe(40);
    // 3 matured × 40 min = 2 h of screening for 1 advance
    expect(withLengths.hoursPerAdvance).toBe(2);

    const withoutLengths = yieldFor([
      screen('C-1', '2024-02-05T00:00:00Z'),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2024-02-12T00:00:00Z', CanonicalStage.HM_SCREEN),
    ], MATURITY_20_DAYS);
    expect(withoutLengths.medianScreenMinutes).toBeNull();
    expect(withoutLengths.hoursPerAdvance).toBeNull();
  });

  test('screens by another recruiter are not this recruiter\'s yield', () => {
    const events = [
      screen('C-1', '2024-02-05T00:00:00Z', 30),
      makeEvent(EventType.SCREEN_COMPLETED, 'C-2', '2024-02-05T00:00:00Z', CanonicalStage.SCREEN, { actor_user_id: 'REC-2' }),
    ];
    const y = yieldFor(events, MATURITY_20_DAYS);
    expect(y.screens).toBe(1);
  });
});

describe('screen yield evidence refs', () => {
  test('every screen is named once, in the bucket its count put it in, dated by the screen', () => {
    const recent = new Date(Date.now() - 2 * DAY);
    const events = [
      screen('C-1', '2024-02-05T00:00:00Z', 30),
      makeEvent(EventType.INTERVIEW_COMPLETED, 'C-1', '2024-02-12T00:00:00Z', CanonicalStage.HM_SCREEN),
      screen('C-2', '2024-02-06T00:00:00Z', 30),
      screen('C-2', '2024-02-20T00:00:00Z', 30), // re-screened: two screens, one candidate
      screen('C-9', recent, 30),
    ];
    const y = yieldFor(events, MATURITY_20_DAYS);
    expect(y.advancedScreens!.map(r => r.candidateId)).toEqual(['C-1']);
    expect(y.advancedScreens![0].at).toEqual(new Date('2024-02-05T00:00:00Z'));
    expect(y.missedScreens!.map(r => r.candidateId)).toEqual(['C-2', 'C-2']);
    expect(y.pendingScreens!.map(r => r.candidateId)).toEqual(['C-9']);
    expect(y.advancedScreens!.length + y.missedScreens!.length).toBe(y.matured);
    expect(y.pendingScreens!.length).toBe(y.pending);
  });
});

describe('screenMaturityHoursFor', () => {
  test('is twice the org median screen→submittal time, in hours', () => {
    const events = [
      makeEvent(EventType.STAGE_CHANGE, 'C-1', '2024-02-01T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.STAGE_CHANGE, 'C-1', '2024-02-11T00:00:00Z', CanonicalStage.HM_SCREEN),   // 10 d
      makeEvent(EventType.STAGE_CHANGE, 'C-2', '2024-02-01T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.STAGE_CHANGE, 'C-2', '2024-02-21T00:00:00Z', CanonicalStage.HM_SCREEN),   // 20 d
      makeEvent(EventType.STAGE_CHANGE, 'C-3', '2024-02-01T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.STAGE_CHANGE, 'C-3', '2024-03-02T00:00:00Z', CanonicalStage.HM_SCREEN),   // 30 d
      makeEvent(EventType.STAGE_CHANGE, 'C-4', '2024-02-01T00:00:00Z', CanonicalStage.SCREEN),      // never submitted
    ];
    expect(screenMaturityHoursFor(events, DEFAULT_CONFIG, new Date('2024-06-01T00:00:00Z'), new Set())).toBe(2 * 20 * 24);
  });

  test('is null when no candidate has both a screen and a later submittal', () => {
    const events = [
      makeEvent(EventType.STAGE_CHANGE, 'C-1', '2024-02-01T00:00:00Z', CanonicalStage.SCREEN),
      makeEvent(EventType.STAGE_CHANGE, 'C-2', '2024-02-11T00:00:00Z', CanonicalStage.HM_SCREEN),
    ];
    expect(screenMaturityHoursFor(events, DEFAULT_CONFIG, new Date('2024-06-01T00:00:00Z'), new Set())).toBeNull();
  });
});
