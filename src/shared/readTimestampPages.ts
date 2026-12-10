export interface EventCursor { at: string; id: string; tie: boolean }

function timestampKey(value: string): string {
  const millis = Date.parse(value);
  if (!Number.isFinite(millis)) throw new Error('Event pagination requires a timestamp and ID');
  const fraction = value.match(/\.(\d+)(?:Z|[+-]\d{2}:?\d{2})$/)?.[1] ?? '';
  return `${new Date(millis).toISOString().slice(0, 19)}.${fraction.padEnd(6, '0')}`;
}

export async function readTimestampPages<Row extends { event_at: string; event_id: string }>(
  read: (cursor: EventCursor | null) => Promise<Row[]>,
  progress?: (count: number) => void,
): Promise<Row[]> {
  const rows: Row[] = [];
  let cursor: EventCursor | null = null;
  for (let page = 0; page < 100000; page++) {
    const previous: EventCursor | null = cursor;
    const batch = await read(previous);
    if (!batch.length) {
      if (!cursor || !cursor.tie) return rows;
      cursor = { at: (cursor as EventCursor).at, id: (cursor as EventCursor).id, tie: false };
      continue;
    }
    for (const item of batch) {
      const timestamp = timestampKey(item.event_at);
      if (typeof item.event_id !== 'string' || !item.event_id) throw new Error('Event pagination requires a timestamp and ID');
      if (cursor && (timestamp < timestampKey(cursor.at) || (timestamp === timestampKey(cursor.at) && item.event_id <= cursor.id))) throw new Error('Event cursor did not advance');
      rows.push(item);
      cursor = { at: item.event_at, id: item.event_id, tie: true };
    }
    progress?.(rows.length);
  }
  throw new Error('Event pagination exceeded safety limit');
}
