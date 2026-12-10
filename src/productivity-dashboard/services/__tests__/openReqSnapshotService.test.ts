import { compareOpenReqSnapshots, findWeekEarlierCapture, parseOpenReqSnapshotRecords, parseOpenReqSnapshotSummaries } from '../openReqSnapshotService';

jest.mock('../../../lib/supabase', () => ({ supabase: null }));

const record = { reqId: 'req-1', title: 'Engineer', status: 'Open', remaining: 2, activeApplications: 12 };
const summary = { id: 'snapshot-1', captured_at: '2026-09-12T12:00:00Z', structure_revision: 2, rule_version: 'open-req-inventory-v1', record_count: 1 };

describe('snapshot evidence contracts', () => {
  it('selects an actual comparable capture before the seven-day boundary without interpolation', () => {
    const old = { ...summary, id: 'old', captured_at: '2026-09-04T12:00:00Z' };
    const newer = { ...summary, id: 'newer', captured_at: '2026-09-06T12:00:00Z' };
    const incompatible = { ...summary, id: 'incompatible', rule_version: 'other', captured_at: '2026-09-05T12:00:00Z' };
    const input = [newer, old, incompatible, summary];
    expect(findWeekEarlierCapture(input, summary)).toBe(old);
    expect(input[0]).toBe(newer);
    expect(findWeekEarlierCapture([summary, newer, incompatible], summary)).toBeUndefined();
    expect(findWeekEarlierCapture(input, undefined)).toBeUndefined();
  });
  it('preserves unknown capacity and strips unsupported record fields', () => {
    expect(parseOpenReqSnapshotRecords([{ ...record, remaining: null, privateField: 'not retained' }])).toEqual([{ ...record, remaining: null }]);
  });
  it.each([null, {}, [null], [{ ...record, remaining: -1 }], [{ ...record, activeApplications: '12' }], [record, record]].map(input => [input]))('rejects invalid records instead of showing misleading counts: %p', input => {
    expect(() => parseOpenReqSnapshotRecords(input)).toThrow();
  });
  it('bounds evidence and summary arrays', () => {
    expect(() => parseOpenReqSnapshotRecords(Array(10001).fill(record))).toThrow();
    expect(() => parseOpenReqSnapshotSummaries(Array(366).fill(summary))).toThrow();
  });
  it('sorts captures newest first without mutating responses', () => {
    const earlier = { ...summary, id: 'earlier', captured_at: '2026-09-01T12:00:00Z', structure_revision: null };
    const input = [earlier, summary];
    expect(parseOpenReqSnapshotSummaries(input)).toEqual([summary, earlier]);
    expect(input[0]).toBe(earlier);
  });
  it.each([[summary, summary], [{ ...summary, captured_at: 'invalid' }], [{ ...summary, record_count: -1 }], [{ ...summary, structure_revision: '2' }]].map(input => [input]))('rejects malformed or duplicate captures: %p', input => {
    expect(() => parseOpenReqSnapshotSummaries(input)).toThrow();
  });
  it('separates entered, left and changed inventory without calling removals hires', () => {
    const removed = { ...record, reqId: 'removed' };
    const added = { ...record, reqId: 'added' };
    const changed = { ...record, remaining: 1 };
    expect(compareOpenReqSnapshots([record, removed], [changed, added])).toEqual({ added: [added], removed: [removed], changed: [changed] });
  });
  it('treats unknown-to-zero capacity and status changes as real state differences', () => {
    const previous = { ...record, remaining: null };
    expect(compareOpenReqSnapshots([previous], [{ ...record, remaining: 0 }]).changed).toHaveLength(1);
    expect(compareOpenReqSnapshots([record], [{ ...record, status: 'On Hold' }]).changed).toHaveLength(1);
    expect(compareOpenReqSnapshots([record], [{ ...record, title: 'Renamed' }]).changed).toHaveLength(0);
  });
});
