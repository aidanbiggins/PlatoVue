// The line under Recruiter performance's Screen yield tile.
//
// Regression: with no rate the tile showed a bare dash and nothing under it,
// so "nothing was screened" and "nothing is old enough to judge yet" read the
// same. The subtitle says which, and with a rate, what it was taken over.
//
// Regression 2: a missing yield (no recruiter to credit, an older cached
// payload, a team none of whose rows carries one) read "No screens in this
// window" while the page had counted screens: unknown shown as zero. And with
// no screen-to-submittal time in the org, "none old enough to judge yet" said
// waiting would bring a rate when no screen can ever mature.

import { acceptDecidedSubtitle, screenHoursNote, screenYieldSubtitle } from '../RecruiterDetailTabV2';
import type { ScreenYield } from '../../../types';

// The services barrel and the dashboard context pull in worker loaders Jest
// cannot parse; the helper under test uses none of them.
jest.mock('../../../services', () => ({ exportReqListCSV: jest.fn() }));
jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));

function yieldOf(overrides: Partial<ScreenYield>): ScreenYield {
  return {
    screens: 0,
    matured: 0,
    advanced: 0,
    pending: 0,
    advanceRate: null,
    maturityDays: 12,
    medianScreenMinutes: null,
    hoursPerAdvance: null,
    ...overrides,
  };
}

describe('screenYieldSubtitle', () => {
  it('says the yield is not measured, not that nothing was screened, when there is no yield', () => {
    expect(screenYieldSubtitle(null)).toBe('Not measured for this view');
    expect(screenYieldSubtitle(undefined)).toBe('Not measured for this view');
  });

  it('says there were no screens only when the yield counted none', () => {
    expect(screenYieldSubtitle(yieldOf({}))).toBe('No screens held in this window');
    expect(screenYieldSubtitle(yieldOf({ maturityDays: null }))).toBe('No screens held in this window');
  });

  it('names what the rate was taken over when there is one', () => {
    expect(screenYieldSubtitle(yieldOf({ screens: 14, matured: 10, advanced: 4, pending: 4, advanceRate: 0.4 })))
      .toBe('4 of 10 judged screens advanced');
  });

  it('says the screens are too young to judge when none has matured yet', () => {
    expect(screenYieldSubtitle(yieldOf({ screens: 5, pending: 5 }))).toBe('5 screens, none old enough to judge yet');
    expect(screenYieldSubtitle(yieldOf({ screens: 1, pending: 1 }))).toBe('1 screen, none old enough to judge yet');
  });

  it('says there is no screen-to-submittal time to judge by, not that waiting will help, when the org has none', () => {
    expect(screenYieldSubtitle(yieldOf({ screens: 5, pending: 5, maturityDays: null })))
      .toBe('5 screens; no screen-to-submittal time to judge them by');
    expect(screenYieldSubtitle(yieldOf({ screens: 1, pending: 1, maturityDays: null })))
      .toBe('1 screen; no screen-to-submittal time to judge it by');
  });
});

describe('screenHoursNote', () => {
  it('says how much of the screening hours is estimated, and from whose median', () => {
    const y = yieldOf({
      screens: 12, matured: 10, advanced: 4, pending: 2, advanceRate: 0.4,
      hoursPerAdvance: 1.3, screeningHours: 5, estimatedHours: 1.5,
      // Two pending screens had no booked time either; they are not in the hours.
      lengthBasis: { slot: 6, ownMedian: 4, orgMedian: 2, unknown: 0 },
      judgedLengthBasis: { slot: 6, ownMedian: 3, orgMedian: 1, unknown: 0 },
    });
    expect(screenHoursNote(y)).toBe(
      "1.3 recruiter-hours of screening per advance (1.5 of 5 h estimated: 4 of 10 judged screens had an estimated length, timed 3 at the recruiter's median booked screen, 1 at the org's)"
    );
  });

  it('says nothing about estimates when every screen had a booked slot', () => {
    const y = yieldOf({ screens: 3, matured: 3, advanced: 1, advanceRate: 1 / 3, hoursPerAdvance: 1.5, screeningHours: 1.5, estimatedHours: 0, judgedLengthBasis: { slot: 3, ownMedian: 0, orgMedian: 0, unknown: 0 } });
    expect(screenHoursNote(y)).toBe('1.5 recruiter-hours of screening per advance');
  });

  it('says why there are no hours when a judged screen has no length to go by, never 0 h', () => {
    const y = yieldOf({ screens: 3, matured: 2, advanced: 1, pending: 1, advanceRate: 0.5, lengthBasis: { slot: 0, ownMedian: 0, orgMedian: 0, unknown: 3 }, judgedLengthBasis: { slot: 0, ownMedian: 0, orgMedian: 0, unknown: 2 } });
    expect(screenHoursNote(y)).toBe('hours per advance unknown: 2 judged screens have no booked time and no booked screen to estimate from');
  });

  // A screen with a booked sitting and an estimated one is estimated in part,
  // not a screen with no booked time.
  it('counts screens with an estimated length, not screens with no booked time', () => {
    const y = yieldOf({ screens: 1, matured: 1, advanced: 1, advanceRate: 1, hoursPerAdvance: 0.8, screeningHours: 0.8, estimatedHours: 0.3, judgedLengthBasis: { slot: 0, ownMedian: 1, orgMedian: 0, unknown: 0 } });
    expect(screenHoursNote(y)).toBe("0.8 recruiter-hours of screening per advance (0.3 of 0.8 h estimated: 1 of 1 judged screen had an estimated length, timed 1 at the recruiter's median booked screen)");
  });

  // The run had no medians (a filtered slice of the data): the org may have
  // plenty of booked screens, so the line must not say it has none.
  it('says this filtered view cannot estimate, not that the org has no booked screen, when the run had no medians', () => {
    const y = yieldOf({ screens: 2, matured: 2, advanced: 1, advanceRate: 0.5, lengthEstimatesUnavailable: true, judgedLengthBasis: { slot: 0, ownMedian: 0, orgMedian: 0, unknown: 2 } });
    expect(screenHoursNote(y)).toBe('hours per advance unknown: 2 judged screens have no booked time, and this filtered view cannot estimate screen length');
  });

  it('says screens were not recorded, not that none were held, when the data records none', () => {
    expect(screenYieldSubtitle(yieldOf({ screens: 0 }), false)).toBe('Screens not recorded');
    expect(screenYieldSubtitle(yieldOf({ screens: 0 }), true)).toBe('No screens held in this window');
  });
});

describe('acceptDecidedSubtitle', () => {
  const offers = (n: number) => Array.from({ length: n }, (_, i) => `o${i}`);
  const cand = (id: string, extra: object) => ({ candidate_id: id, offer_extended_at: new Date('2026-01-01'), ...extra }) as any;

  it('names the decided offers and, with the candidates, the pending and the closed ones apart', () => {
    const ids = { offerIds: offers(5), acceptedOfferIds: ['o0', 'o1'], declinedOfferIds: ['o2'] };
    const byId = new Map([
      ['o3', cand('o3', {})],
      // The company rejected them after the offer: closed, not waiting on anyone.
      ['o4', cand('o4', { disposition: 'Rejected', rejected_at: new Date('2026-01-05') })],
    ]);
    expect(acceptDecidedSubtitle(ids, byId)).toBe('2 of 3 decided · 1 pending · 1 closed');
  });
  it('says "not decided", never "pending", without the candidates to tell the states apart', () => {
    const ids = { offerIds: offers(96), acceptedOfferIds: offers(69), declinedOfferIds: [] };
    expect(acceptDecidedSubtitle(ids)).toBe('69 of 69 decided · 27 not decided');
  });
  it('is absent without ids', () => {
    expect(acceptDecidedSubtitle(undefined)).toBeUndefined();
  });
});
