/**
 * CSV-only organizations (owner 2026-10-25): the upload paths a customer
 * without API access takes.
 */
import { importCsvData, parseUsers, MISSING_APPLICATION_ID_MESSAGE } from '../csvParser';
import { namespaceImport } from '../csvImportNamespace';
import { openOpeningsOf } from '../hiringRunwayService';
import { isPlaceholderRecruiterId } from '../enrichment/selectors';
import { classifyFileName } from '../../utils/fileClassification';

const ORG = '00000000-0000-4000-8000-0000000000ab';

const jobs = 'req_id,req_title,status,opened_at\nR1,Engineer,Open,2026-01-05\nR2,Designer,Open,2026-01-06\n';

describe('CSV-only imports', () => {
  it('reads a separate candidates file under candidate names ("Status" is the stage, not the req status)', () => {
    const candidates = 'Candidate ID,Job ID,Status,Application Date\nC1,R1,Onsite,2026-02-01\n';
    const result = importCsvData(jobs, candidates);
    expect(result.candidates.data).toHaveLength(1);
    expect(result.candidates.data[0]).toMatchObject({ req_id: 'R1', current_stage: 'Onsite' });
  });

  it('keeps every application of a person who applied to two jobs in a candidates file', () => {
    const candidates = 'candidate_id,req_id,current_stage,applied_at\nP1,R1,Screen,2026-02-01\nP1,R2,Applied,2026-02-03\n';
    const result = importCsvData(jobs, candidates);
    expect(result.candidates.errors).toEqual([]);
    expect(result.candidates.data.map(c => c.candidate_id).sort()).toEqual(['P1:R1', 'P1:R2']);
  });

  it('names the missing column when an application export has no id, instead of importing only its jobs', () => {
    const essential = 'Applied for,Requisition ID,Stage,Status,Application date,Rejection date\nEngineer,R1,Phone Screen,Active,2026-02-01,\n';
    const result = importCsvData(essential);
    expect(result.isValid).toBe(false);
    expect(result.criticalErrors).toEqual([MISSING_APPLICATION_ID_MESSAGE]);
    expect(MISSING_APPLICATION_ID_MESSAGE).toMatch(/Application ID/);
  });

  it('still imports a jobs-only file', () => {
    const result = importCsvData(jobs);
    expect(result.isValid).toBe(true);
    expect(result.requisitions.data).toHaveLength(2);
  });

  it('reads Start Date as the first day: the hire is the hire date, else the acceptance, else the start date', () => {
    const candidates = [
      'candidate_id,req_id,disposition,Offer Accepted Date,Start Date,Hire Date',
      'C1,R1,Hired,2026-02-20,2026-03-16,',
      'C2,R1,Hired,,2026-03-23,',
      'C3,R2,Hired,2026-02-01,2026-03-02,2026-02-03',
    ].join('\n');
    const byId = new Map(importCsvData(jobs, candidates).candidates.data.map(c => [c.candidate_id, c]));
    const day = (d?: Date | null) => d?.toISOString().slice(0, 10);
    expect([day(byId.get('C1')!.hired_at), day(byId.get('C1')!.planned_start_at)]).toEqual(['2026-02-20', '2026-03-16']);
    expect([day(byId.get('C2')!.hired_at), day(byId.get('C2')!.planned_start_at)]).toEqual(['2026-03-23', '2026-03-23']);
    expect(day(byId.get('C3')!.hired_at)).toBe('2026-02-03');
  });

  it('reads a users file\'s account status and created date', () => {
    const users = parseUsers('user_id,name,Status,Created Date\nu1,Pat Lee,Disabled,2025-03-01\nu2,Sam Roe,Active,\nu3,Ann Poe,,\n').data;
    expect(users.map(u => u.recruiter_status)).toEqual(['disabled', 'active', undefined]);
    expect(users[0].ats_created_at?.toISOString().slice(0, 10)).toBe('2025-03-01');
  });

  it('reads openings still to fill as the runway\'s demand, and leaves a req without them assumed at one', () => {
    const reqs = importCsvData('req_id,req_title,status,Openings Remaining\nR1,Engineer,Open,3\nR2,Designer,Open,\n').requisitions.data;
    expect(openOpeningsOf(reqs[0])).toEqual({ count: 3, source: 'count' });
    expect(openOpeningsOf(reqs[1])).toEqual({ count: 1, source: 'assumed' });
  });

  it('reads Greenhouse\'s Stage as the stage and Status as the outcome, in one file or a candidates file', () => {
    const rows = 'Application ID,Job ID,Applied for,Stage,Status,Application date\nA1,J1,Engineer,Onsite,Active,2026-02-01\nA2,J1,Engineer,Offer,Hired,2026-01-20\n';
    for (const result of [importCsvData(rows), importCsvData('req_id,req_title\nJ1,Engineer\n', rows)]) {
      const byId = new Map(result.candidates.data.map(c => [c.candidate_id, c]));
      expect(byId.get('A1')).toMatchObject({ current_stage: 'Onsite', disposition: 'Active' });
      expect(byId.get('A2')).toMatchObject({ current_stage: 'Offer', disposition: 'Hired' });
      // The application's Status is not the job's.
      expect(result.requisitions.data[0].raw_status).toBeUndefined();
    }
  });

  it('keys rows by Job ID and keeps Requisition ID as the req number, in a jobs file and an applications file', () => {
    const jobsFile = 'Job ID,Job Name,Requisition ID,Status,Open Date\nJ1,Engineer,R-1,Open,2026-01-01\n';
    const apps = 'Application ID,Job ID,Applied for,Requisition ID,Stage,Status,Application date\nA1,J1,Engineer,R-1,Onsite,Active,2026-02-01\n';
    const two = importCsvData(jobsFile, apps);
    expect(two.requisitions.data[0]).toMatchObject({ req_id: 'J1', req_number: 'R-1' });
    expect(two.candidates.data[0]).toMatchObject({ candidate_id: 'A1', req_id: 'J1' });
    const one = importCsvData(apps);
    expect(one.requisitions.data[0]).toMatchObject({ req_id: 'J1', req_number: 'R-1' });
    expect(one.candidates.data[0].req_id).toBe('J1');
  });

  it('reads a rejection whose reason says the candidate declined as an offer decline, as the Greenhouse report parser does', () => {
    const candidates = [
      'candidate_id,req_id,disposition,offer_extended_at,rejected_at,Rejection Reason',
      'C1,R1,Rejected,2026-02-01,2026-02-05,Declined offer',
      'C2,R1,Rejected,,2026-02-06,Candidate withdrew',
      'C3,R1,Rejected,,2026-02-07,Not a fit',
    ].join('\n');
    const byId = new Map(importCsvData(jobs, candidates).candidates.data.map(c => [c.candidate_id, c]));
    expect(byId.get('C1')).toMatchObject({ disposition: 'Withdrawn', rejected_at: null });
    expect(byId.get('C1')!.offer_declined_at?.toISOString().slice(0, 10)).toBe('2026-02-05');
    expect(byId.get('C2')).toMatchObject({ disposition: 'Withdrawn', offer_declined_at: null });
    expect(byId.get('C3')!.disposition).toBe('Rejected');
  });

  it('reads a stage-history file (application, stage, date entered) as each application\'s stage changes', () => {
    const apps = 'Application ID,Job ID,Applied for,Stage,Status,Application date,Offer date,Start date\nA1,J1,Engineer,Offer,Hired,2026-01-05,2026-02-10,2026-03-02\nA2,J1,Engineer,Phone Screen,Active,2026-01-07,,\n';
    const stages = 'application_id,stage_name,entered_on,exited_on\nA1,Application Review,2026-01-05,2026-01-09\nA1,Phone Screen,2026-01-09,2026-01-20\nA1,Onsite,2026-01-20,2026-02-10\nA1,Offer,2026-02-10,\nA2,Application Review,2026-01-07,2026-01-12\nA2,Phone Screen,2026-01-12,\nZ9,Onsite,2026-01-01,\n';
    const result = importCsvData(apps, undefined, stages);
    const a1 = result.events.data.filter(e => e.candidate_id === 'A1' && e.event_type === 'STAGE_CHANGE').map(e => [e.from_stage, e.to_stage]);
    expect(a1).toEqual([[null, 'Application Review'], ['Application Review', 'Phone Screen'], ['Phone Screen', 'Onsite'], ['Onsite', 'Offer'], ['OFFER', 'HIRED']]);
    expect(result.events.data.some(e => e.candidate_id === 'A1' && e.event_type === 'OFFER_EXTENDED')).toBe(true);
    expect(result.events.warnings[0].message).toMatch(/1 stage rows name an application that is not in the applications file/);
  });

  it('reads warehouse timestamps in a stage history (space separator, fractions, zone)', () => {
    const apps = 'Application ID,Job ID,Stage,Status,Application date\nA1,J1,Onsite,Active,2026-01-05\n';
    const stages = 'application_id,stage_name,entered_on\nA1,Review,2026-01-05 09:30:00\nA1,Screen,2026-01-09 10:15:22.123\nA1,Onsite,2026-01-20T08:00:00Z\nA1,Final,2026-01-25T08:00:00.000+00:00\n';
    const result = importCsvData(apps, undefined, stages);
    expect(result.events.data.filter(e => e.event_type === 'STAGE_CHANGE')).toHaveLength(4);
    expect(result.events.warnings).toEqual([]);
  });

  it('routes a stage-history file by its name', () => {
    expect(classifyFileName('application_stages.csv')).toBe('events');
  });

  it('reads a rejection reason column', () => {
    const candidates = 'candidate_id,req_id,disposition,rejected_at,Rejection Reason\nC1,R1,Rejected,2026-02-01,Not a fit\n';
    expect(importCsvData(jobs, candidates).candidates.data[0].rejection_reason).toBe('Not a fit');
  });

  it('namespaces every id by organization and keeps the company\'s req id as its number', () => {
    const parsed = importCsvData(jobs, 'candidate_id,req_id,applied_at\nC1,R1,2026-02-01\n');
    const out = namespaceImport(parsed, ORG);
    expect(out.requisitions.data[0]).toMatchObject({ req_id: `${ORG}:R1`, req_number: 'R1' });
    expect(out.candidates.data[0]).toMatchObject({ candidate_id: `${ORG}:C1`, req_id: `${ORG}:R1` });
    // Applied twice it changes nothing.
    expect(namespaceImport(out, ORG).requisitions.data[0].req_id).toBe(`${ORG}:R1`);
  });

  it('keeps a namespaced placeholder a placeholder', () => {
    expect(isPlaceholderRecruiterId(`${ORG}:hm-unknown`)).toBe(true);
    expect(isPlaceholderRecruiterId(`${ORG}:rec-7`)).toBe(false);
  });

  it('reads a users file "Email" header as the user email', () => {
    const result = parseUsers('user_id,name,role,Email\nu1,Pat Lee,Recruiter,pat@example.com\n');
    expect(result.data[0].email).toBe('pat@example.com');
  });
});
