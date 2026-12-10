import { readTimestampPages, EventCursor } from '../readTimestampPages';

it('drains timestamp ties through server caps and advances to later timestamps', async () => {
  const input = Array.from({ length: 2500 }, (_, index) => ({ event_id: `id-${String(index).padStart(5, '0')}`, event_at: '2026-09-18T01:00:00.123456Z' }));
  input.push({ event_id: 'id-00000', event_at: '2026-09-18T01:00:00.123457Z' });
  const cursors: Array<EventCursor | null> = [];
  const result = await readTimestampPages(async cursor => {
    cursors.push(cursor);
    return input.filter(row => !cursor || (cursor.tie ? row.event_at === cursor.at && row.event_id > cursor.id : row.event_at > cursor.at)).slice(0, 1000);
  });
  expect(result).toEqual(input);
  expect(cursors.some(cursor => cursor?.tie === false)).toBe(true);
});

it('rejects repeated cursors instead of looping or claiming a complete load', async () => {
  await expect(readTimestampPages(async () => [{ event_id: 'same', event_at: '2026-09-18T00:00:00Z' }])).rejects.toThrow('did not advance');
});

it('does not return an apparently complete result after a later page fails', async () => {
  let calls = 0;
  await expect(readTimestampPages(async () => {
    if (calls++) throw new Error('statement timeout');
    return [{ event_id: 'one', event_at: '2026-09-18T00:00:00Z' }];
  })).rejects.toThrow('statement timeout');
});
