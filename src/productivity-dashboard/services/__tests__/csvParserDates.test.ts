import { parseRequisitions } from '../csvParser';

describe('CSV date parsing', () => {
  it.each([
    ['2026-09-10', '2026-09-10T00:00:00.000Z'],
    ['2026-09-10T12:30:45Z', '2026-09-10T12:30:45.000Z'],
    ['2026-09-10T12:30:45.123Z', '2026-09-10T12:30:45.123Z'],
    ['2026-09-10T12:30:45-07:00', '2026-09-10T19:30:45.000Z'],
    ['2026-09-10T12:30:45', '2026-09-10T12:30:45.000Z'],
    ['2026-09-10 12:30:45', '2026-09-10T12:30:45.000Z'],
    ['09/10/2026', '2026-09-10T00:00:00.000Z'],
    ['9/10/2026 12:30:45 PM', '2026-09-10T12:30:45.000Z'],
    ['2024-02-29', '2024-02-29T00:00:00.000Z'],
    [' 2026-09-10T00:00:00+05:30 ', '2026-09-09T18:30:00.000Z'],
  ])('preserves the meaning of %s', (value, expected) => {
    const result = parseRequisitions(`Requisition ID,Job Title,Status,Opened Date\nREQ-1,Engineer,Open,${value}`);
    expect(result.data[0].opened_at?.toISOString()).toBe(expected);
    expect(result.errors.filter(error => error.field === 'opened_at')).toEqual([]);
  });

  it.each(['2026-02-30', '2026-13-01', '2026-09-10T25:00:00Z', 'not a date', ''])('does not invent a timestamp for %s', value => {
    const result = parseRequisitions(`Requisition ID,Job Title,Status,Opened Date\nREQ-1,Engineer,Open,${value}`);
    expect(result.data[0].opened_at).toBeNull();
  });
});
