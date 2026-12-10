/**
 * Links to one role, person, candidate, team or department go to the page
 * that owns them, carry ids only, and never link a placeholder or an id that
 * holds a person.
 */
import {
  calendarInterviewerPath,
  candidateIdFromPath,
  candidatePath,
  departmentPath,
  hiringManagerIdFromPath,
  hiringManagerPath,
  interviewerPath,
  linkablePersonId,
  recruiterPath,
  roleIdFromPath,
  rolePath,
  teamPath,
} from '../entityPaths';
import { getTabFromPath, parseUrl } from '../routes';

describe('entity paths', () => {
  it('puts a role page under Open Req Status and reads its id back', () => {
    expect(rolePath('gh-job-4021')).toBe('/open-req-status/gh-job-4021');
    expect(getTabFromPath(rolePath('gh-job-4021'))).toBe('open-req-status');
    expect(roleIdFromPath('/open-req-status/gh-job-4021')).toBe('gh-job-4021');
    expect(roleIdFromPath('/open-req-status/gh-job-4021/')).toBe('gh-job-4021');
  });

  it('round-trips ids that need escaping', () => {
    expect(rolePath('REQ 1/2')).toBe('/open-req-status/REQ%201%2F2');
    expect(roleIdFromPath(rolePath('REQ 1/2'))).toBe('REQ 1/2');
  });

  it('is not a role page for Open Req Status itself or a deeper address', () => {
    expect(roleIdFromPath('/open-req-status')).toBeNull();
    expect(roleIdFromPath('/open-req-status/')).toBeNull();
    expect(roleIdFromPath('/open-req-status/a/b')).toBeNull();
    expect(roleIdFromPath('/leader')).toBeNull();
  });

  it('sends a hiring manager to their own page under Hiring managers, and reads the id back', () => {
    expect(hiringManagerPath('gh-hm-8')).toBe('/diagnose/hiring-managers/gh-hm-8');
    expect(getTabFromPath(hiringManagerPath('gh-hm-8'))).toBe('hiring-managers');
    expect(hiringManagerIdFromPath('/diagnose/hiring-managers/gh-hm-8')).toBe('gh-hm-8');
    expect(hiringManagerIdFromPath(hiringManagerPath('HM 1/2'))).toBe('HM 1/2');
    expect(parseUrl(hiringManagerPath('gh-hm-8'), '')).toMatchObject({ tab: 'hiring-managers', hiringManagerId: 'gh-hm-8' });
  });

  it('is not a hiring manager page for the Hiring managers page itself, a view or a deeper address', () => {
    expect(hiringManagerIdFromPath('/diagnose/hiring-managers')).toBeNull();
    expect(hiringManagerIdFromPath('/diagnose/hiring-managers/')).toBeNull();
    expect(hiringManagerIdFromPath('/diagnose/hiring-managers/a/b')).toBeNull();
    expect(hiringManagerIdFromPath('/diagnose/hm-friction')).toBeNull();
  });

  it('sends a candidate to one application\'s page and reads the id back', () => {
    expect(candidatePath('gh-app-10000001')).toBe('/candidates/gh-app-10000001');
    expect(getTabFromPath(candidatePath('gh-app-10000001')!)).toBe('candidate');
    expect(candidateIdFromPath('/candidates/gh-app-10000001')).toBe('gh-app-10000001');
    // A CSV import's namespaced id travels whole, escaped.
    const namespaced = '0f8fad5b-d9cb-469f-a165-70867728950e:4021';
    expect(candidateIdFromPath(candidatePath(namespaced)!)).toBe(namespaced);
  });

  it('gives no address to a candidate id that holds a person (the import\'s own rule), or none at all', () => {
    for (const id of ['ada@example.com', 'Ada Lovelace', ' gh-app-1', 'gh-app-1 ', '', null, undefined]) expect(candidatePath(id)).toBeNull();
    expect(candidateIdFromPath(`/candidates/${encodeURIComponent('ada@example.com')}`)).toBeNull();
    expect(candidateIdFromPath(`/candidates/${encodeURIComponent('Ada Lovelace')}`)).toBeNull();
    expect(candidateIdFromPath('/candidates')).toBeNull();
    expect(candidateIdFromPath('/candidates/a/b')).toBeNull();
  });

  it('scopes Leader View to a department or a team in the org chart, escaped', () => {
    expect(departmentPath('R&D / Labs')).toBe('/leader?dept=R%26D%20%2F%20Labs');
    expect(new URLSearchParams(departmentPath('R&D / Labs').split('?')[1]).get('dept')).toBe('R&D / Labs');
    expect(getTabFromPath(departmentPath('Sales'))).toBe('leader-view');
    expect(teamPath('12_Odile')).toBe('/leader?orgRoot=12_Odile');
    expect(new URLSearchParams(teamPath('a&b').split('?')[1]).get('orgRoot')).toBe('a&b');
  });

  it('keeps the leader and grouping of a department link made on Leader View, and nothing from any other page', () => {
    const onLeader = departmentPath('R&D', { pathname: '/leader', search: '?orgRoot=7_A%26B&orgDepth=own&group=team&dept=Sales&range=90' });
    expect(onLeader.split('?')[0]).toBe('/leader');
    expect(Object.fromEntries(new URLSearchParams(onLeader.split('?')[1]))).toEqual({ dept: 'R&D', orgRoot: '7_A&B', orgDepth: 'own', group: 'team' });
    expect(departmentPath('Sales', { pathname: '/leader', search: '' })).toBe('/leader?dept=Sales');
    expect(departmentPath('Sales', { pathname: '/diagnose/hiring-managers/gh-hm-8', search: '?orgRoot=7&group=team' })).toBe('/leader?dept=Sales');
  });

  it('sends a recruiter to their recruiter page, which the shell already parses', () => {
    expect(recruiterPath('gh-recruiter-5')).toBe('/diagnose/recruiter/gh-recruiter-5');
    expect(parseUrl(recruiterPath('gh-recruiter-5'), '')).toMatchObject({ tab: 'recruiter', recruiterId: 'gh-recruiter-5' });
  });

  it('sends an interviewer to the Interviewers single-person view, and the calendar filter to its own param', () => {
    expect(interviewerPath('gh-hm-1')).toBe('/diagnose/interviewers?view=self&person=gh-hm-1');
    expect(calendarInterviewerPath('gh-hm-1')).toBe('/diagnose/interview-calendar?interviewer=gh-hm-1');
    expect(calendarInterviewerPath('gh-hm-1', new Date(2026, 8, 28))).toBe('/diagnose/interview-calendar?week=2026-09-28&interviewer=gh-hm-1');
  });

  it('never links a placeholder or a missing id', () => {
    expect(linkablePersonId('gh-hm-8')).toBe(true);
    for (const id of ['gh-hm-unknown', 'gh-recruiter-unknown', 'rec-unassigned', '', null, undefined]) expect(linkablePersonId(id)).toBe(false);
  });
});
