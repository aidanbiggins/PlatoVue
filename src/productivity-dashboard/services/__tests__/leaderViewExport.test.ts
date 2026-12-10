// The open-roles list as a file: every column the screen shows and the ones
// it folds into a cell, in screen order, grouped when the screen is.

import { leaderRolesExport, leaderRolesCsv, leaderRolesWorkbook } from '../leaderViewExport';
import type { LeaderRoleRow, LeaderViewPack } from '../leaderViewService';
import * as XLSX from 'xlsx';

const role = (o: Partial<LeaderRoleRow> & { reqId: string }): LeaderRoleRow => ({
  reqNumber: o.reqId, title: 'Engineer', team: 'BETA', hiringManagerId: 'hm-a', hiringManagerName: 'Ada Manager', recruiterId: 'rec-1', recruiterName: 'Rae Recruiter',
  status: 'No detected issues', statusDetail: '', furthest: 'Screening', recentHires: 0, lastHiredAt: null, acceptedAwaitingStart: 0,
  posted: { careers: null, careersSince: null, linkedin: 0, indeed: 0 }, feederOf: null, feederReqIds: [], daysOpen: 10, remaining: 1, pipeline: [1, 1, 0, 0, 0], active: 2, lastActivity: null, nextAction: '', candidateIds: [],
  ...o,
} as LeaderRoleRow);
const pack = { asOf: new Date(2026, 8, 22, 12), scope: { leaderName: 'Leader Alpha' } } as unknown as LeaderViewPack;
const roles = [
  role({ reqId: 'JR1', title: 'Site Engineer, GAMMA', headcount: 'Backfill', headcountRecorded: 'Post for Competitive Fill', hiringManagerName: 'Hiring Manager Beta', status: 'Needs attention', statusDetail: 'SCREEN: 6d median wait', furthest: 'Screening', posted: { careers: true, careersSince: new Date(2026, 5, 1), linkedin: 3, indeed: 0 }, daysOpen: 370, remaining: 1, pipeline: [3, 2, 0, 0, 0], active: 5, lastActivity: { at: new Date(2026, 8, 19), label: 'Stage transition' }, nextAction: 'Review waiting candidates' }),
  role({ reqId: 'JR2', title: 'Design "Lead", GAMMA', hiringManagerId: 'hm-b', hiringManagerName: 'Bo Manager', status: 'Paused', furthest: 'No candidates', posted: { careers: false, careersSince: null, linkedin: 0, indeed: 0 }, daysOpen: null, remaining: null, pipeline: [0, 0, 0, 0, 0], active: 0, feederOf: { reqId: 'JR1', reqNumber: 'JR1' } }),
];

describe('leaderRolesExport', () => {
  it('writes one row per role, in order, with the folded cells opened out', () => {
    const data = leaderRolesExport(pack, roles, 'none');
    expect(data.filename).toBe('open-roles-leader-alpha-2026-09-22');
    expect(data.header.slice(0, 11)).toEqual(['Req', 'Title', 'Headcount', 'Headcount as recorded', 'Department', 'Hiring manager', 'Recruiter', 'Status', 'Where it stands', 'Status detail', 'Posted on careers page']);
    expect(data.rows).toHaveLength(2);
    const first = Object.fromEntries(data.header.map((h, i) => [h, data.rows[0][i]]));
    expect(first).toMatchObject({ Req: 'JR1', Headcount: 'Backfill', 'Headcount as recorded': 'Post for Competitive Fill', 'Hiring manager': 'Hiring Manager Beta', Status: 'Needs attention', 'Where it stands': 'Screening', 'Status detail': 'SCREEN: 6d median wait', 'Posted on careers page': 'Yes', 'LinkedIn applicants (last 30 days)': 3, 'Days open': 370, 'Openings to fill': 1, Review: 3, Screen: 2, Active: 5, 'Last activity type': 'Stage transition', 'Next step': 'Review waiting candidates' });
    expect(first['Last activity']).toEqual(new Date(2026, 8, 19));
    const second = Object.fromEntries(data.header.map((h, i) => [h, data.rows[1][i]]));
    // A role built before the field existed exports blanks, never a guess.
    expect(second).toMatchObject({ Headcount: null, 'Headcount as recorded': null, Status: 'On hold', 'Posted on careers page': 'No', 'Days open': null, 'Openings to fill': null, 'Possible feeder of': 'JR1' });
  });

  it('adds the group as the first column when grouped, in group order', () => {
    const data = leaderRolesExport(pack, roles, 'hiringManager');
    expect(data.header[0]).toBe('Hiring manager');
    expect(data.rows.map(r => r[0])).toEqual(['Bo Manager', 'Hiring Manager Beta']);
  });

  it('escapes the CSV and writes dates as days, never times', () => {
    const csv = leaderRolesCsv(leaderRolesExport(pack, roles, 'none'));
    const lines = csv.split('\n');
    expect(lines[0]).toContain('Req,Title,Headcount,Headcount as recorded,Department');
    expect(lines[1]).toContain('Backfill,Post for Competitive Fill');
    expect(lines[2]).toContain('"Design ""Lead"", GAMMA"');
    expect(lines[1]).toContain('2026-09-19');
    expect(csv).not.toMatch(/T\d\d:\d\d/);
  });

  it('builds one Excel sheet with the same cells and real dates', async () => {
    const wb = await leaderRolesWorkbook(leaderRolesExport(pack, roles, 'none'));
    expect(wb.SheetNames).toEqual(['Open roles']);
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Open roles'], { raw: true });
    expect(rows).toHaveLength(2);
    expect(rows[0]['Req']).toBe('JR1');
    expect(rows[0]['Last activity']).toBeInstanceOf(Date);
    expect(rows[1]['Openings to fill']).toBeUndefined();
  });
});
