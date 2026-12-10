/**
 * dataWindow — the advice an admin sees is counted from their rows and the
 * recommendation follows stated rules: every report complete, phone
 * comfortable, and "Everything" when a window would change nothing.
 */
import { assessDataWindows, estimateMb, dataWindowCutoff, dataWindowStart, parseProfileRows, DATA_WINDOW_OPTIONS, DEVICE_BANDS } from '../dataWindowService';

const NOW = new Date('2026-09-10T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86400000);

/** A tenant the size of the one this was calibrated on. */
const LARGE = parseProfileRows([
  { window_days: 180, events: 87515, candidates: 59324, oldest_event: null, oldest_application: null },
  { window_days: 400, events: 160000, candidates: 90000, oldest_event: null, oldest_application: null },
  { window_days: 548, events: 264394, candidates: 135626, oldest_event: null, oldest_application: null },
  { window_days: 730, events: 303290, candidates: 148868, oldest_event: null, oldest_application: null },
  { window_days: null, events: 500000, candidates: 200000, oldest_event: '2021-04-09', oldest_application: '2021-04-23' },
]);

describe('parseProfileRows', () => {
  it('keeps when the nightly job counted, and null when counted live', () => {
    const rows = parseProfileRows([
      { window_days: 400, events: '1', candidates: '2', oldest_event: null, oldest_application: null, computed_at: '2026-09-11T03:50:00+00:00' },
      { window_days: null, events: 3, candidates: 4, oldest_event: '2021-04-09', oldest_application: null },
    ]);
    expect(rows[0].computedAt?.toISOString()).toBe('2026-09-11T03:50:00.000Z');
    expect(rows[1].computedAt).toBeNull();
    expect(rows[0]).toMatchObject({ events: 1, candidates: 2 });
  });
});

describe('estimateMb', () => {
  it('stays within a few percent of a measured load', () => {
    // a measured size for one copy; the estimate is for page + worker.
    expect(estimateMb(500000, 200000)).toBeGreaterThan(640);
    expect(estimateMb(500000, 200000)).toBeLessThan(720);
  });
});

describe('assessDataWindows', () => {
  it('counts what each option keeps and its share of the whole', () => {
    const a = assessDataWindows(LARGE, NOW);
    const m13 = a.assessments.find(x => x.option.days === 400)!;
    expect(m13.events).toBe(160000);
    expect(m13.eventsShare).toBeCloseTo(160000 / 500000, 5);
    expect(m13.candidatesShare).toBeCloseTo(90000 / 200000, 5);
    expect(m13.since?.toISOString().slice(0, 10)).toBe(daysAgo(400).toISOString().slice(0, 10));
    expect(a.facts).toMatchObject({ events: 500000, candidates: 200000 });
    expect(a.facts.historyDays).toBe(Math.round((NOW.getTime() - new Date('2021-04-09').getTime()) / 86400000));
  });

  it('says which reports each option keeps complete', () => {
    const a = assessDataWindows(LARGE, NOW);
    const everything = a.assessments.find(x => x.option.days === null)!;
    const m13 = a.assessments.find(x => x.option.days === 400)!;
    const m6 = a.assessments.find(x => x.option.days === 180)!;
    expect(everything.notCovered).toEqual([]);
    expect(m13.notCovered.map(r => r.report)).toEqual(['Prior-period comparisons']);
    expect(m13.givesUp.some(g => g.startsWith('Forecasting benchmarks'))).toBe(true);
    expect(m6.notCovered.map(r => r.report)).toEqual(expect.arrayContaining(['Date picker: YTD', 'Interviewers: active on a kit', 'Hiring runway']));
    expect(m6.givesUp.some(g => g.includes('YTD'))).toBe(true);
    expect(everything.givesUp).toEqual([]);
  });

  it('recommends the smallest window that keeps every report and fits a phone', () => {
    const a = assessDataWindows(LARGE, NOW);
    const rec = a.assessments.find(x => x.recommended)!;
    expect(rec.option.days).toBe(400);
    expect(rec.phone).toBe('comfortable');
    expect(a.recommendation.days).toBe(400);
    expect(a.recommendation.reason).toContain('13 months');
    // Everything is over on a phone and should say so.
    expect(a.assessments.find(x => x.option.days === null)!.phone).toBe('over');
  });

  it('recommends Everything when the tenant has less history than any window', () => {
    const small = parseProfileRows([
      { window_days: 180, events: 900, candidates: 400, oldest_event: null, oldest_application: null },
      { window_days: 400, events: 1200, candidates: 500, oldest_event: null, oldest_application: null },
      { window_days: 548, events: 1200, candidates: 500, oldest_event: null, oldest_application: null },
      { window_days: 730, events: 1200, candidates: 500, oldest_event: null, oldest_application: null },
      { window_days: null, events: 1200, candidates: 500, oldest_event: daysAgo(300).toISOString(), oldest_application: daysAgo(290).toISOString() },
    ]);
    const a = assessDataWindows(small, NOW);
    expect(a.recommendation.days).toBeNull();
    expect(a.recommendation.reason).toContain('would change nothing');
  });

  it('says when no window fits a phone, rather than pretending one does', () => {
    const huge = LARGE.map(r => ({ ...r, events: r.events * 6, candidates: r.candidates * 6 }));
    const a = assessDataWindows(huge, NOW);
    expect(a.recommendation.days).toBe(400);
    expect(a.recommendation.reason).toContain('no option fits a phone');
    expect(a.assessments.find(x => x.option.days === 400)!.phone).not.toBe('comfortable');
  });

  it('exposes the device bands it judged against and every option', () => {
    expect(DEVICE_BANDS.phone.comfortableMb).toBeLessThan(DEVICE_BANDS.laptop.comfortableMb);
    expect(DATA_WINDOW_OPTIONS.map(o => o.days)).toEqual([null, 730, 548, 400, 180]);
  });
});

describe('dataWindowCutoff', () => {
  it('is null for everything and the cutoff otherwise', () => {
    expect(dataWindowCutoff(null, NOW)).toBeNull();
    expect(dataWindowCutoff(0, NOW)).toBeNull();
    expect(dataWindowCutoff(400, NOW)?.getTime()).toBe(daysAgo(400).getTime());
  });
});

describe('dataWindowStart', () => {
  it('is null with no window (CSV, demo, or Everything)', () => {
    expect(dataWindowStart(undefined, NOW)).toBeNull();
    expect(dataWindowStart(null, NOW)).toBeNull();
    expect(dataWindowStart(0, NOW)).toBeNull();
  });

  it('is the first whole local day after the cutoff', () => {
    // Local noon: the cutoff falls mid-day, so its day is only partly loaded.
    const now = new Date(2026, 8, 29, 12, 30);
    const start = dataWindowStart(400, now)!;
    const cutoff = dataWindowCutoff(400, now)!;
    expect(start.getHours()).toBe(0);
    expect(start.getMinutes()).toBe(0);
    expect(start.getTime()).toBeGreaterThan(cutoff.getTime());
    expect(start.getTime() - cutoff.getTime()).toBeLessThan(86400000);
  });

  it('is the cutoff itself when the cutoff falls exactly at midnight', () => {
    const cutoff = new Date(2025, 7, 25);
    const now = new Date(cutoff.getTime() + 400 * 86400000);
    expect(dataWindowStart(400, now)!.getTime()).toBe(cutoff.getTime());
  });

  it('stays the same day all day', () => {
    const early = dataWindowStart(180, new Date(2026, 8, 29, 6))!;
    const late = dataWindowStart(180, new Date(2026, 8, 29, 18))!;
    expect(late.getTime()).toBe(early.getTime());
  });
});
