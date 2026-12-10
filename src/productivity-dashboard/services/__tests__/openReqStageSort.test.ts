import { openReqSort, selectOpenReqRows } from '../openReqPresentation';
import { openReqSortCount, type ReqPipelineEvidence } from '../openReqPipelineEvidence';
import type { OpenReqRow } from '../openReqStatusService';

const row = (id: string, title: string, condition: OpenReqRow['condition'] = 'No detected issues') =>
  ({ req: { req_id: id, req_title: title }, condition, signals: [], remaining: 1, lastActivity: null } as unknown as OpenReqRow);

const evidence = (offer: number, starts: number) => ({
  stages: [{ key: 'OFFER', current: Array(offer).fill({}) }, { key: 'SCREEN', current: [{}] }],
  upcomingStarts: Array(starts).fill({}),
} as unknown as ReqPipelineEvidence);

describe('stage and pending-start sorts', () => {
  const rows = [row('a', 'Alpha'), row('b', 'Bravo'), row('c', 'Charlie', 'Needs attention')];
  const byId: Record<string, ReqPipelineEvidence> = { a: evidence(0, 2), b: evidence(3, 0), c: evidence(1, 1) };
  const countFor = (item: OpenReqRow, sort: string) => openReqSortCount(byId[item.req.req_id], sort);

  it('parses stage and starts sorts from the link and rejects anything else', () => {
    expect(openReqSort('stage:OFFER')).toBe('stage:OFFER');
    expect(openReqSort('starts')).toBe('starts');
    expect(openReqSort('stage:<script>')).toBe('priority');
  });

  it('puts the roles with the most applications at a stage first', () => {
    expect(selectOpenReqRows(rows, 'all', true, 'stage:OFFER', countFor).map(item => item.req.req_id)).toEqual(['b', 'c', 'a']);
  });

  it('puts the roles with the most pending starts first', () => {
    expect(selectOpenReqRows(rows, 'all', true, 'starts', countFor).map(item => item.req.req_id)).toEqual(['a', 'c', 'b']);
  });

  it('counts zero for a stage the role does not show', () => {
    expect(openReqSortCount(byId.a, 'stage:FINAL')).toBe(0);
  });
});

describe('the stage sort follows the view on screen', () => {
  const stage = (current: number, stale: number, recent: number) => ({
    stages: [{ key: 'OFFER', current: Array(current).fill({}), stale: Array(stale).fill({}), recent: Array(recent).fill({}), ever: [] }],
    upcomingStarts: [],
  } as unknown as ReqPipelineEvidence);
  const rows = [row('a', 'Alpha'), row('b', 'Bravo')];
  const byId: Record<string, ReqPipelineEvidence> = { a: stage(3, 0, 0), b: stage(1, 1, 1) };

  it('orders by the counts the boxes show for that view', () => {
    const order = (metric: 'current' | 'stale' | 'recent') => selectOpenReqRows(rows, 'all', true, 'stage:OFFER', (item, sort) => openReqSortCount(byId[item.req.req_id], sort, metric)).map(item => item.req.req_id);
    expect(order('current')).toEqual(['a', 'b']);
    expect(order('recent')).toEqual(['b', 'a']);
    expect(order('stale')).toEqual(['b', 'a']);
  });
});
