import { calendarWindowLabel, parseCalendarView, writeCalendarView } from '../calendarView';

const NOW = new Date(2026, 8, 30, 12); // Wed Sep 30 2026

describe('interview calendar URL state', () => {
  it('defaults to this week, every stage and no view (the page picks by screen)', () => {
    const view = parseCalendarView(new URLSearchParams(''), NOW);
    expect(view.week).toEqual(new Date(2026, 8, 28));
    expect(view).toMatchObject({ day: null, view: null, stages: [], interviewer: null });
  });

  it('snaps any date to its Monday and keeps a day only inside that week', () => {
    const view = parseCalendarView(new URLSearchParams('week=2026-10-08&day=2026-10-09'), NOW);
    expect(view.week).toEqual(new Date(2026, 9, 5));
    expect(view.day).toEqual(new Date(2026, 9, 9));
    expect(parseCalendarView(new URLSearchParams('week=2026-10-08&day=2026-09-29'), NOW).day).toBeNull();
  });

  it('ignores values it does not know', () => {
    const view = parseCalendarView(new URLSearchParams('week=soon&view=month&stages=ONSITE,OFFER'), NOW);
    expect(view.week).toEqual(new Date(2026, 8, 28));
    expect(view.view).toBeNull();
    expect(view.stages).toEqual(['ONSITE']);
  });

  it('writes a plain link for the defaults and keeps other params', () => {
    const next = writeCalendarView(new URLSearchParams('orgRoot=abc&week=2026-10-05'), { week: new Date(2026, 8, 28), stages: ['FINAL', 'SCREEN'] }, NOW);
    expect(next.toString()).toBe('orgRoot=abc&stages=SCREEN%2CFINAL');
  });

  it('never keeps a search in the URL: it can hold a candidate name', () => {
    const next = writeCalendarView(new URLSearchParams('q=jane+doe&view=list'), { view: 'week' }, NOW);
    expect(next.has('q')).toBe(false);
  });

  it('round-trips a full view', () => {
    const next = writeCalendarView(new URLSearchParams(''), { week: new Date(2026, 9, 5), day: new Date(2026, 9, 7), view: 'day', interviewer: 'gh-hm-1' }, NOW);
    expect(parseCalendarView(next, NOW)).toMatchObject({ view: 'day', interviewer: 'gh-hm-1', day: new Date(2026, 9, 7), week: new Date(2026, 9, 5) });
  });
});

describe('calendarWindowLabel', () => {
  it('states the calendar week on screen, Monday to Sunday, in the app\'s date-range style', () => {
    expect(calendarWindowLabel('?week=2026-10-05&view=day', NOW)).toBe('Calendar week · Oct 5 – Oct 11, 2026');
    expect(calendarWindowLabel('', NOW)).toBe('Calendar week · Sep 28 – Oct 4, 2026');
  });
});
