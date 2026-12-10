import { priorPeriodUnavailableNote } from '../priorPeriodNote';

const range = (start: string, end: string) => ({ startDate: new Date(start), endDate: new Date(end) });

describe('priorPeriodUnavailableNote', () => {
  it('names the data start when the prior period begins before the first hire or offer', () => {
    const note = priorPeriodUnavailableNote(range('2026-07-12T00:00:00Z', '2026-10-10T00:00:00Z'), null, new Date('2026-08-03T12:00:00Z').getTime());
    expect(note).toMatch(/^No prior period to compare: the first offer or hire on record is Aug 3, 2026\.$/);
  });

  it('names the admin data window when that is the bound', () => {
    const note = priorPeriodUnavailableNote(range('2026-07-12T00:00:00Z', '2026-10-10T00:00:00Z'), new Date('2026-06-01T12:00:00Z'), null);
    expect(note).toContain('falls before the data window, which starts Jun 1, 2026');
  });

  it('says the range is too long when it runs past a year', () => {
    expect(priorPeriodUnavailableNote(range('2024-01-01T00:00:00Z', '2026-01-01T00:00:00Z'), null, null)).toContain('longer than a year');
  });

  it('returns null when a prior period exists', () => {
    expect(priorPeriodUnavailableNote(range('2026-09-01T00:00:00Z', '2026-09-30T00:00:00Z'), null, new Date('2026-01-01T00:00:00Z').getTime())).toBeNull();
  });
});
