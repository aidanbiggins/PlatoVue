// Starts: by the start date on the accepted offer, weeks Monday to Sunday,
// compared by calendar day. These pin the week edges, the today boundary,
// a start before the hire date, hires with no start date, and which starts
// the date range limits (past weeks) and which it does not (anything ahead).

import { buildStarts, startDayOf } from '../startsService';
import { buildHiringOutcomes } from '../hiringOutcomesService';
import type { Candidate } from '../../types/entities';
import { CandidateDisposition, CanonicalStage } from '../../types/entities';

const at = (y: number, m: number, day: number, h = 0, mi = 0) => new Date(y, m - 1, day, h, mi);
function cand(o: Partial<Candidate> & { candidate_id: string }): Candidate {
  return { req_id: 'R1', name: null, source: 'Other', applied_at: at(2026, 1, 1), first_contacted_at: null, current_stage: CanonicalStage.APPLIED, current_stage_entered_at: null,
    disposition: CandidateDisposition.Active, hired_at: null, rejected_at: null, withdrawn_at: null, offer_extended_at: null, offer_accepted_at: null, ...o } as Candidate;
}
const hire = (id: string, hiredOn: Date, start: Date | null) => cand({
  candidate_id: id, hired_at: hiredOn, offer_accepted_at: hiredOn, planned_start_at: start, is_hire: true, disposition: CandidateDisposition.Hired, current_stage: CanonicalStage.HIRED,
});
// Wednesday Oct 7, 2026, mid-morning. Its week is Mon Oct 5 – Sun Oct 11.
const today = at(2026, 10, 7, 9, 30);
const sept1ToToday = { startDate: at(2026, 9, 1), endDate: at(2026, 10, 7, 23, 59) };
const build = (candidates: Candidate[], range = sept1ToToday, now = today) => buildStarts({ candidates, dateRange: range, today: now });

describe('startDayOf', () => {
  it('reads a bare date stored as UTC midnight as that calendar day, in any time zone', () => {
    const d = startDayOf(new Date('2026-10-12T00:00:00Z'))!;
    expect([d.getFullYear(), d.getMonth() + 1, d.getDate()]).toEqual([2026, 10, 12]);
  });
  it('reads a local-noon or local-midnight value as its local day', () => {
    const noon = startDayOf(at(2026, 10, 12, 12))!;
    const midnight = startDayOf(at(2026, 10, 12))!;
    expect(noon.getDate()).toBe(12);
    expect(midnight.getDate()).toBe(12);
  });
  it('is null for a missing or invalid date', () => {
    expect(startDayOf(null)).toBeNull();
    expect(startDayOf(undefined)).toBeNull();
    expect(startDayOf(new Date('nope'))).toBeNull();
  });
});

describe('buildStarts', () => {
  it('runs weeks Monday to Sunday: Monday and Sunday share a week, the Sunday before does not', () => {
    const s = build([
      hire('sun-before', at(2026, 9, 20), at(2026, 10, 4)),
      hire('mon', at(2026, 9, 20), at(2026, 10, 5)),
      hire('sun', at(2026, 9, 20), at(2026, 10, 11)),
    ]);
    expect(s.weeks.map(w => [w.key, w.ids])).toEqual([
      ['2026-09-28', ['sun-before']],
      ['2026-10-05', ['mon', 'sun']],
    ]);
    expect(s.weeks[1].weekStart.getDay()).toBe(1);
    expect(s.weeks[1].weekEnd.getDay()).toBe(0);
    expect(s.weeks[1].label).toBe('Oct 5 – 11, 2026');
    expect(s.weeks.map(w => w.state)).toEqual(['past', 'this-week']);
  });

  it('counts a start dated today as started, and tomorrow as pending', () => {
    const s = build([
      hire('today', at(2026, 9, 20), at(2026, 10, 7)),
      hire('tomorrow', at(2026, 9, 20), at(2026, 10, 8)),
      hire('monday', at(2026, 9, 20), at(2026, 10, 5)),
    ]);
    expect(s.thisWeek.count).toBe(3);
    expect(s.thisWeek.startedIds).toEqual(['monday', 'today']);
    expect(s.thisWeek.toStartIds).toEqual(['tomorrow']);
    expect(s.pending.ids).toEqual(['tomorrow']);
    expect(s.startedInRange.ids).toEqual(['monday', 'today']);
  });

  it('compares by calendar day: a start stored as UTC midnight today is started, whatever the hour', () => {
    // 11:59 PM local on Oct 7: a UTC-midnight Oct 8 instant may already have
    // passed west of UTC, yet Oct 8 is still tomorrow.
    const late = at(2026, 10, 7, 23, 59);
    const s = build([
      hire('utc-today', at(2026, 9, 20), new Date('2026-10-07T00:00:00Z')),
      hire('utc-tomorrow', at(2026, 9, 20), new Date('2026-10-08T00:00:00Z')),
    ], sept1ToToday, late);
    expect(s.thisWeek.startedIds).toEqual(['utc-today']);
    expect(s.pending.ids).toEqual(['utc-tomorrow']);
  });

  it('places a hire marked hired after starting by its start date', () => {
    // Started Sep 28, marked hired Oct 2: Starts counts it on Sep 28.
    const s = build([hire('late-mark', at(2026, 10, 2), at(2026, 9, 28))]);
    expect(s.weeks.map(w => [w.key, w.ids])).toEqual([['2026-09-28', ['late-mark']]]);
    expect(s.startedInRange.ids).toEqual(['late-mark']);
    expect(s.pending.count).toBe(0);
  });

  it('lists hires with no start date in the range, and never puts them in a week', () => {
    const s = build([
      hire('no-start', at(2026, 9, 15), null),
      hire('no-start-old', at(2026, 6, 1), null),
      hire('dated', at(2026, 9, 15), at(2026, 9, 21)),
    ]);
    expect(s.noStartDate).toEqual({ count: 1, ids: ['no-start'] });
    expect(s.weeks.flatMap(w => w.ids)).toEqual(['dated']);
    expect(s.recordsStartDates).toBe(true);
  });

  it('shows every start ahead whatever the range, and past weeks only inside it', () => {
    const s = build([
      hire('before-range', at(2026, 8, 1), at(2026, 8, 17)),
      hire('in-range', at(2026, 9, 1), at(2026, 9, 14)),
      hire('next-week', at(2026, 9, 25), at(2026, 10, 12)),
      hire('december', at(2026, 9, 30), at(2026, 12, 1)),
    ]);
    expect(s.weeks.map(w => [w.key, w.state, w.ids])).toEqual([
      ['2026-09-14', 'past', ['in-range']],
      ['2026-10-12', 'upcoming', ['next-week']],
      ['2026-11-30', 'upcoming', ['december']],
    ]);
    expect(s.pending).toEqual({ count: 2, ids: ['next-week', 'december'], lastDate: at(2026, 12, 1, 12) });
    expect(s.startedInRange.ids).toEqual(['in-range']);
    // A range that ended last month still shows what is ahead, and this week.
    const august = build([
      hire('before-range', at(2026, 8, 1), at(2026, 8, 17)),
      hire('this-week', at(2026, 9, 1), at(2026, 10, 6)),
      hire('next-week', at(2026, 9, 25), at(2026, 10, 12)),
    ], { startDate: at(2026, 8, 1), endDate: at(2026, 8, 31, 23, 59) });
    expect(august.weeks.map(w => [w.key, w.state])).toEqual([
      ['2026-08-17', 'past'], ['2026-10-05', 'this-week'], ['2026-10-12', 'upcoming'],
    ]);
    expect(august.startedInRange.ids).toEqual(['before-range']);
    expect(august.thisWeek.ids).toEqual(['this-week']);
  });

  it('counts effective hires only: a start date on a candidate who is not a hire is not a start', () => {
    const notHired = cand({ candidate_id: 'withdrew', disposition: CandidateDisposition.Withdrew, planned_start_at: at(2026, 10, 9) });
    const s = build([notHired]);
    expect(s.weeks).toEqual([]);
    expect(s.pending.count).toBe(0);
  });

  it('says the data records no start dates exactly when the Hires panel does', () => {
    const rows = [hire('a', at(2026, 9, 15), null)];
    const s = build(rows);
    const outcomes = buildHiringOutcomes({ candidates: rows, historicalCandidates: rows, perOffer: [], dateRange: sept1ToToday, requestedPeriod: 'week', basis: 'accepted', ledgerStatus: 'ready', today });
    expect(s.recordsStartDates).toBe(false);
    expect(outcomes.awaitingStart).toBeNull();
    expect(s.pending).toEqual({ count: 0, ids: [], lastDate: null });
  });

  it('has an empty this week, not a missing one, when nobody starts this week', () => {
    const s = build([hire('x', at(2026, 9, 1), at(2026, 9, 7))]);
    expect(s.thisWeek.count).toBe(0);
    expect(s.thisWeek.label).toBe('Oct 5 – 11, 2026');
  });
});
