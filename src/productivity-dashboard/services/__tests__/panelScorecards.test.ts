import { heldLoopPanel, heldLoopRound, heldScorecardsOf, heldVerdictOf, panelScorecards as fromService, type HeldPanelSitting } from '../panelScorecards';
import { panelScorecards as fromCalendar } from '../../components/v2/interview-calendar/calendarFormat';
import type { InterviewScorecard } from '../interviewCalendarService';
import type { InterviewSeatFacts } from '../../types/evidence';

const NOW = new Date(2026, 10, 11, 12);
const day = (d: number, h: number) => new Date(2026, 10, d, h);
const cardOf = (interviewerId: string, recommendation: string | null, submittedAt: Date): InterviewScorecard => ({
  eventId: `e-${interviewerId}-${submittedAt.getTime()}`, interviewerId, stepId: '7', recommendation, submittedAt, interviewedAt: null, kit: null, stage: 'ONSITE',
});
const seat = (state: InterviewSeatFacts['state'], recommendation: string | null = null): InterviewSeatFacts => ({ interviewer: null, state, recommendation, owedHours: null });

describe('heldScorecardsOf', () => {
  it("turns the classifier's Map into plain arrays, null meaning owed, in panel order", () => {
    const held = heldScorecardsOf(new Map([['p1', cardOf('p1', 'yes', day(3, 15))], ['p2', null], ['p3', cardOf('p3', null, day(3, 16))]]));
    expect(held).toEqual({
      filedScorecards: [
        { interviewerId: 'p1', recommendation: 'yes', submittedAt: day(3, 15) },
        { interviewerId: 'p3', recommendation: null, submittedAt: day(3, 16) },
      ],
      owedInterviewerIds: ['p2'],
    });
    expect(heldScorecardsOf(null)).toEqual({ filedScorecards: [], owedInterviewerIds: [] });
  });

  it('survives JSON (plain arrays, no Map)', () => {
    const held = heldScorecardsOf(new Map([['p1', cardOf('p1', 'no', day(3, 15))], ['p2', null]]));
    const viaJson = JSON.parse(JSON.stringify(held));
    expect(viaJson.owedInterviewerIds).toEqual(['p2']);
    expect(viaJson.filedScorecards[0]).toMatchObject({ interviewerId: 'p1', recommendation: 'no' });
    expect(Object.values(held).every(Array.isArray)).toBe(true);
  });
});

describe('panelScorecards', () => {
  it('is the same function from the service and from calendarFormat', () => {
    expect(fromCalendar).toBe(fromService);
  });
});

describe('heldLoopPanel', () => {
  const sit = (o: Partial<HeldPanelSitting> & Pick<HeldPanelSitting, 'interviewerIds'>): HeldPanelSitting => ({
    status: 'completed', startedAt: day(3, 10), endedAt: day(3, 11), filedScorecards: [], owedInterviewerIds: [], ...o,
  });

  it("takes each interviewer's latest card across the loop's sittings, owed until filed", () => {
    const panel = heldLoopPanel([
      sit({ interviewerIds: ['p1', 'p2'], filedScorecards: [{ interviewerId: 'p1', recommendation: 'no', submittedAt: day(3, 15) }], owedInterviewerIds: ['p2'] }),
      sit({ interviewerIds: ['p1'], startedAt: day(4, 10), endedAt: day(4, 11), filedScorecards: [{ interviewerId: 'p1', recommendation: 'strong_yes', submittedAt: day(4, 15) }] }),
    ], false, NOW, id => (id === 'p1' ? 'Pat One' : null));
    expect(panel.people).toEqual([
      { id: 'p1', name: 'Pat One', state: 'vote', recommendation: 'strong_yes', owedHours: null },
      { id: 'p2', name: null, state: 'owed', recommendation: null, owedHours: Math.floor((NOW.getTime() - day(3, 11).getTime()) / 3_600_000) },
    ]);
    expect(panel).toMatchObject({ due: 2, filed: 1, yes: 1, owed: 1 });
  });

  it('reads an unfiled card as not coming once the application has closed', () => {
    const panel = heldLoopPanel([sit({ interviewerIds: ['p1'], owedInterviewerIds: ['p1'] })], true, NOW);
    expect(panel.people[0].state).toBe('closed');
    expect(heldVerdictOf(panel.people)).toMatchObject({ kind: 'none', complete: true, closed: 1, owed: 0 });
  });

  it('seats only the interviewers the classifier settled (filed or owed)', () => {
    const panel = heldLoopPanel([sit({ interviewerIds: ['p1', 'p-host'], owedInterviewerIds: ['p1'] })], false, NOW);
    expect(panel.people.map(p => p.id)).toEqual(['p1']);
  });

  it('reads one loop as one round with one interview, dated by its first and last sitting', () => {
    const round = heldLoopRound('ONSITE', [
      sit({ interviewerIds: ['p1'], filedScorecards: [{ interviewerId: 'p1', recommendation: 'yes', submittedAt: day(3, 15) }] }),
      sit({ interviewerIds: ['p2'], startedAt: day(4, 10), endedAt: day(4, 11), owedInterviewerIds: ['p2'] }),
    ], false, NOW);
    expect(round.stage).toBe('Onsite');
    expect(round.heldAt).toEqual(day(4, 10));
    expect(round.loops).toHaveLength(1);
    expect(round.loops[0].firstHeldAt).toEqual(day(3, 10));
    expect(round.loops[0].panel).toBe(round.panel);
    expect(round.panel.map(s => s.state)).toEqual(['vote', 'owed']);
  });
});

describe('heldVerdictOf (the calendar card agreement rule, no threshold)', () => {
  it('all yes-kind is yes; all no-kind is no', () => {
    expect(heldVerdictOf([seat('vote', 'strong_yes'), seat('vote', 'yes')])).toMatchObject({ kind: 'yes', complete: true, yes: 2, seats: 2 });
    expect(heldVerdictOf([seat('vote', 'no'), seat('vote', 'definitely_not')])).toMatchObject({ kind: 'no', no: 2 });
  });

  it('a split is mixed, a no decision beside a yes included', () => {
    expect(heldVerdictOf([seat('vote', 'yes'), seat('vote', 'no')]).kind).toBe('mixed');
    expect(heldVerdictOf([seat('vote', 'yes'), seat('vote', 'no_decision')]).kind).toBe('mixed');
  });

  it('all no decision is its own kind', () => {
    expect(heldVerdictOf([seat('vote', 'no_decision')])).toMatchObject({ kind: 'noDecision', noDecision: 1 });
  });

  it('a vote so far keeps its side, with the owed cards making it incomplete', () => {
    expect(heldVerdictOf([seat('vote', 'yes'), seat('owed')])).toMatchObject({ kind: 'yes', complete: false, yes: 1, owed: 1 });
  });

  it('no vote yet: waiting while a card is owed, none when nothing is coming', () => {
    expect(heldVerdictOf([seat('owed'), seat('no-vote')])).toMatchObject({ kind: 'waiting', complete: false, unrecorded: 1, owed: 1 });
    expect(heldVerdictOf([seat('no-vote')])).toMatchObject({ kind: 'none', complete: true, unrecorded: 1 });
    expect(heldVerdictOf([seat('closed')])).toMatchObject({ kind: 'none', complete: true, closed: 1 });
    expect(heldVerdictOf([])).toMatchObject({ kind: 'none', complete: true, seats: 0 });
  });
});
