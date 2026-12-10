import { groupOpenReqRows, openReqGroupSummary, openReqStageGroup } from '../openReqGrouping';
import type { OpenReqRow } from '../openReqStatusService';
import type { ReqPipelineEvidence } from '../openReqPipelineEvidence';

const row = (id: string, extra: { hm?: string; rec?: string; bu?: string; condition?: OpenReqRow['condition']; remaining?: number | null; active?: number }) => ({
  req: { req_id: id, req_title: id, hiring_manager_id: extra.hm ?? null, recruiter_id: extra.rec ?? null, business_unit: extra.bu ?? null },
  managerIds: extra.hm ? [extra.hm] : [],
  condition: extra.condition ?? 'No detected issues',
  remaining: extra.remaining === undefined ? 1 : extra.remaining,
  applications: Array(extra.active ?? 0).fill({}),
} as unknown as OpenReqRow);

const evidence = (counts: Record<string, number>, starts = 0) => ({
  stages: ['REVIEW', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL', 'OFFER', 'Other'].map(key => ({
    key, label: key === 'OFFER' ? 'Offer' : key === 'SCREEN' ? 'Recruiter screen' : key, current: Array(counts[key] ?? 0).fill({}),
  })),
  upcomingStarts: Array(starts).fill({}),
} as unknown as ReqPipelineEvidence);

const names: Record<string, string> = { hm1: 'Ada', hm2: 'Grace', r1: 'Linus' };
const nameOf = (id: string) => names[id] ?? null;

describe('groupOpenReqRows', () => {
  const rows = [
    row('a', { hm: 'hm1', rec: 'r1', bu: 'BETA', condition: 'Needs attention', active: 3 }),
    row('b', { hm: 'hm1', bu: 'BETA', remaining: null }),
    row('c', { hm: 'hm2', rec: 'r1', bu: 'GAMMA', active: 2 }),
    row('d', { condition: 'Paused' }),
  ];

  it('keeps one group, in order, when not grouping', () => {
    const [all] = groupOpenReqRows(rows, 'none', { nameOf });
    expect(all.rows.map(item => item.req.req_id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('groups people largest first with the unassigned last, keeping the caller order inside', () => {
    const groups = groupOpenReqRows(rows, 'hiringManager', { nameOf });
    expect(groups.map(group => [group.label, group.rows.map(item => item.req.req_id)])).toEqual([
      ['Ada', ['a', 'b']], ['Grace', ['c']], ['No hiring manager', ['d']],
    ]);
    expect(groupOpenReqRows(rows, 'recruiter', { nameOf }).map(group => group.label)).toEqual(['Linus', 'No recruiter']);
    expect(groupOpenReqRows(rows, 'department', { nameOf }).map(group => group.label)).toEqual(['BETA', 'GAMMA', 'No department recorded']);
  });

  it('orders status groups the Leader view way', () => {
    expect(groupOpenReqRows(rows, 'status', { nameOf }).map(group => group.label)).toEqual(['Needs attention', 'On hold', 'No detected issues']);
  });

  it('groups by the furthest occupied stage, closest to a hire first', () => {
    const byId: Record<string, ReqPipelineEvidence> = { a: evidence({ SCREEN: 2, OFFER: 1 }), b: evidence({}, 1), c: evidence({ SCREEN: 4 }), d: evidence({}) };
    const groups = groupOpenReqRows(rows, 'stage', { nameOf, evidenceFor: item => byId[item.req.req_id] });
    expect(groups.map(group => [group.label, group.rows.map(item => item.req.req_id)])).toEqual([
      ['At Offer', ['a']], ['At Recruiter screen', ['c']], ['Pending start only', ['b']], ['No candidates', ['d']],
    ]);
    expect(openReqStageGroup(rows[2], byId.c).label).toBe('At Recruiter screen');
  });

  it('rolls up each group and says when openings are not settled', () => {
    const [ada] = groupOpenReqRows(rows, 'hiringManager', { nameOf });
    expect(openReqGroupSummary(ada)).toBe('2 roles · 1 to fill (+1 unsettled) · 1 need attention · 3 active applications');
  });
});
