/**
 * drill — the row subsets each tile opens, from the report's ledger.
 */
import { bookedRows, forInterviewer, ledgerTotals, periodRows, rowLength, trailingRows, cardFor } from '../drill';
import type { InterviewLedgerRow, InterviewerLength } from '../../../../services/interviewerLoadService';

const NOW = new Date('2026-09-09T15:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000);
const daysAhead = (n: number) => new Date(NOW.getTime() + n * 86400000);
/** Each panelist's length: the booked slot, or unknown when none was booked (pass `lengths` for an estimate). */
const slotLengths = (ids: string[], durationMin: number | null): InterviewerLength[] => ids.map(interviewerId => (durationMin
  ? { interviewerId, minutes: durationMin, basis: 'slot', n: 1, stage: 'ONSITE', basisText: `${durationMin} min booked slot` }
  : { interviewerId, minutes: null, basis: 'none', n: 0, stage: 'ONSITE', basisText: 'length unknown' }));
const row = (o: Partial<InterviewLedgerRow>): InterviewLedgerRow => {
  const base = {
    eventId: 'e', status: 'completed', candidateId: 'c', candidateLabel: 'Application 1', candidateHasName: false, atsUrl: null,
    reqId: 'R1', reqTitle: 'Engineer', fn: 'Engineering', recruiterId: null, recruiterName: null, kit: null,
    startedAt: daysAgo(1), endedAt: daysAgo(1), durationMin: 60, interviewerIds: ['a'], interviewerNames: ['A'], scorecards: [],
    recordedByScorecard: false, startDatedBySubmission: false, ...o,
  } as InterviewLedgerRow;
  return { ...base, lengths: o.lengths ?? slotLengths(base.interviewerIds, base.durationMin) };
};

const LEDGER: InterviewLedgerRow[] = [
  row({ eventId: 'in', startedAt: daysAgo(10), endedAt: daysAgo(10), interviewerIds: ['a', 'b'], interviewerNames: ['A', 'B'], scorecards: [
    { interviewerId: 'a', interviewerName: 'A', submittedAt: daysAgo(9), latencyHours: 24, recommendation: 'yes' },
    { interviewerId: 'b', interviewerName: 'B', submittedAt: null, latencyHours: null, recommendation: null },
  ] }),
  row({ eventId: 'old', startedAt: daysAgo(40), endedAt: daysAgo(40) }),
  row({ eventId: 'soon', status: 'upcoming', startedAt: daysAhead(3), endedAt: null, durationMin: 30 }),
  row({ eventId: 'later', status: 'upcoming', startedAt: daysAhead(20), endedAt: null }),
  row({ eventId: 'stale', status: 'stale', startedAt: daysAgo(2), endedAt: null }),
];

describe('drill subsets', () => {
  it('period rows are completed interviews ending in the range', () => {
    expect(periodRows(LEDGER, { start: daysAgo(30), end: NOW }).map(r => r.eventId)).toEqual(['in']);
  });
  it('trailing and booked windows count from now', () => {
    expect(trailingRows(LEDGER, 28, NOW).map(r => r.eventId)).toEqual(['in']);
    expect(trailingRows(LEDGER, 60, NOW).map(r => r.eventId)).toEqual(['in', 'old']);
    expect(bookedRows(LEDGER, 14, NOW).map(r => r.eventId)).toEqual(['soon']);
    expect(bookedRows(LEDGER, 28, NOW).map(r => r.eventId)).toEqual(['soon', 'later']);
  });
  it('filters to a person and finds their scorecard', () => {
    expect(forInterviewer(LEDGER, 'b').map(r => r.eventId)).toEqual(['in']);
    expect(cardFor(LEDGER[0], 'b')).toMatchObject({ submittedAt: null });
    expect(cardFor(LEDGER[0], 'a')).toMatchObject({ recommendation: 'yes' });
    expect(cardFor(LEDGER[0], undefined)).toBeNull();
  });
  it('totals interviewer-hours and scorecards', () => {
    expect(ledgerTotals(LEDGER.slice(0, 1))).toEqual({ interviews: 1, hours: 2, hoursEstimated: 0, hoursKnown: 2, hoursUnknown: 0, owed: 2, submitted: 1, panelHours: 2, panelKnown: 2, panelUnknown: 0 });
  });
  it('totals one person\'s hours and scorecards to match their tile', () => {
    const extra: InterviewLedgerRow[] = [
      // b sat this one and submitted.
      row({ eventId: 'b-done', durationMin: 90, interviewerIds: ['b', 'c'], interviewerNames: ['B', 'C'], scorecards: [
        { interviewerId: 'b', interviewerName: 'B', submittedAt: daysAgo(0), latencyHours: 20, recommendation: 'no' },
        { interviewerId: 'c', interviewerName: 'C', submittedAt: daysAgo(0), latencyHours: 20, recommendation: 'yes' },
      ] }),
      // Booked for b: hours count, no card owed yet.
      row({ eventId: 'b-soon', status: 'upcoming', startedAt: daysAhead(2), endedAt: null, durationMin: 30, interviewerIds: ['b'], interviewerNames: ['B'] }),
    ];
    const rows = forInterviewer([...LEDGER, ...extra], 'b');
    expect(rows.map(r => r.eventId)).toEqual(['in', 'b-done', 'b-soon']);
    // 60 + 90 + 30 min = 3h for b; the panel figure is 2 + 3 + 0.5 = 5.5h.
    expect(ledgerTotals(rows, 'b')).toEqual({ interviews: 3, hours: 3, hoursEstimated: 0, hoursKnown: 3, hoursUnknown: 0, owed: 2, submitted: 1, panelHours: 5.5, panelKnown: 5, panelUnknown: 0 });
    // Team mode on the same rows keeps panel math: every panel card counts.
    expect(ledgerTotals(rows)).toEqual({ interviews: 3, hours: 5.5, hoursEstimated: 0, hoursKnown: 5, hoursUnknown: 0, owed: 4, submitted: 3, panelHours: 5.5, panelKnown: 5, panelUnknown: 0 });
  });
  const recorded = (lengths?: InterviewLedgerRow['lengths']) => row({
    eventId: 'b-recorded', durationMin: null, endedAt: null, interviewerIds: ['b'], interviewerNames: ['B'], recordedByScorecard: true, startDatedBySubmission: true,
    scorecards: [{ interviewerId: 'b', interviewerName: 'B', submittedAt: daysAgo(1), latencyHours: null, recommendation: 'yes' }],
    lengths,
  });
  it('counts an interview recorded by scorecard only at its estimated length, with no card owed, in both modes', () => {
    const rows = [LEDGER[0], recorded([{ interviewerId: 'b', minutes: 30, basis: 'own-median', n: 4, stage: 'ONSITE', basisText: 'est. 30 min, own median of 4 booked onsites' }])];
    expect(ledgerTotals(rows, 'b')).toEqual({ interviews: 2, hours: 1.5, hoursEstimated: 0.5, hoursKnown: 2, hoursUnknown: 0, owed: 1, submitted: 0, panelHours: 2.5, panelKnown: 3, panelUnknown: 0 });
    expect(ledgerTotals(rows)).toEqual({ interviews: 2, hours: 2.5, hoursEstimated: 0.5, hoursKnown: 3, hoursUnknown: 0, owed: 2, submitted: 1, panelHours: 2.5, panelKnown: 3, panelUnknown: 0 });
    expect(rowLength(rows[1], 'b')).toEqual({ minutes: 30, estimated: true, unknown: 0 });
  });
  it('counts an unknown length apart, never as 0 h', () => {
    const rows = [LEDGER[0], recorded()];
    expect(ledgerTotals(rows, 'b')).toMatchObject({ interviews: 2, hours: 1, hoursEstimated: 0, hoursKnown: 1, hoursUnknown: 1 });
    expect(ledgerTotals([recorded()], 'b')).toMatchObject({ hours: 0, hoursKnown: 0, hoursUnknown: 1, panelHours: 0, panelKnown: 0, panelUnknown: 1 });
    expect(rowLength(recorded(), 'b')).toEqual({ minutes: null, estimated: false, unknown: 1 });
    expect(rowLength(LEDGER[0])).toEqual({ minutes: 120, estimated: false, unknown: 0 });
  });
});
