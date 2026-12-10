// Tests for the Greenhouse Harvest → PlatoVue mapping module.
//
// Pins three things: (a) deterministic ID synthesis so backfill re-runs are
// idempotent; (b) strict-null handling on missing timestamps per the data
// truth policy; (c) the disposition cascade for hired / rejected /
// converted applications.

import {
  clusterStage,
  ghReqId,
  ghEventId,
  mapJobToRequisition,
  mapApplicationToCandidate,
  mapActivityFeed,
  mapGhSource,
  CanonicalStage,
  CandidateDisposition,
  CandidateSource,
  EventType,
  RequisitionStatus,
  GhApplication,
  GhJob,
} from '../greenhouseMapping';

describe('clusterStage', () => {
  it('maps the standard Greenhouse vocabulary to canonical stages', () => {
    expect(clusterStage('Application Review').canonical).toBe(CanonicalStage.APPLIED);
    expect(clusterStage('Phone Screen').canonical).toBe(CanonicalStage.SCREEN);
    expect(clusterStage('Recruiter Phone Screen').canonical).toBe(CanonicalStage.SCREEN);
    expect(clusterStage('Hiring Manager Screen').canonical).toBe(CanonicalStage.HM_SCREEN);
    // The hiring manager's résumé review is their first look: HM screen (owner decision 2026-10-05).
    expect(clusterStage('Hiring Manager Review').canonical).toBe(CanonicalStage.HM_SCREEN);
    expect(clusterStage('HM Resume Review').canonical).toBe(CanonicalStage.HM_SCREEN);
    expect(clusterStage('Hiring Manager Interview').canonical).toBe(CanonicalStage.HM_SCREEN);
    expect(clusterStage('Hiring Manager Phone Screen').canonical).toBe(CanonicalStage.HM_SCREEN);
    expect(clusterStage('Executive Approval (Comp Review)').canonical).not.toBe(CanonicalStage.APPLIED);
    expect(clusterStage('Onsite').canonical).toBe(CanonicalStage.ONSITE);
    expect(clusterStage('Technical Interview').canonical).toBe(CanonicalStage.ONSITE);
    expect(clusterStage('Final Panel Interview').canonical).toBe(CanonicalStage.FINAL);
    expect(clusterStage('Offer').canonical).toBe(CanonicalStage.OFFER);
    expect(clusterStage('Hired').canonical).toBe(CanonicalStage.HIRED);
    expect(clusterStage('Rejected').canonical).toBe(CanonicalStage.REJECTED);
    expect(clusterStage('Withdrew').canonical).toBe(CanonicalStage.WITHDREW);
    expect(clusterStage('Prospect').canonical).toBe(CanonicalStage.LEAD);
  });

  it('flags unmapped stages as unmapped (not silent fallback)', () => {
    expect(clusterStage('Comp Approval (Salary)').canonical).toBeNull();
    expect(clusterStage('Comp Approval (Salary)').confidence).toBe('unmapped');
  });

  it('rates terminal + offer stages high confidence, looser matches medium', () => {
    expect(clusterStage('Rejected').confidence).toBe('high');
    expect(clusterStage('Offer').confidence).toBe('high');
    expect(clusterStage('Onsite').confidence).toBe('high');
    expect(clusterStage('Application Review').confidence).toBe('medium');
    expect(clusterStage('Lead').confidence).toBe('medium');
  });
});

describe('ID synthesis is deterministic', () => {
  it('ghReqId is stable across runs', () => {
    expect(ghReqId(123)).toBe('gh-job-123');
    expect(ghReqId('abc')).toBe('gh-job-abc');
  });

  it('ghEventId is stable for the same application + kind + timestamp', () => {
    const a = ghEventId(42, 'applied', '2026-01-15T00:00:00Z');
    const b = ghEventId(42, 'applied', '2026-01-15T00:00:00Z');
    expect(a).toBe(b);
  });

  it('ghEventId differs across different event kinds for the same app', () => {
    expect(ghEventId(42, 'applied', '2026-01-15T00:00:00Z')).not.toBe(
      ghEventId(42, 'rejected', '2026-01-15T00:00:00Z'),
    );
  });
});

describe('mapGhSource', () => {
  it('normalizes well-known channels', () => {
    expect(mapGhSource('LinkedIn Jobs')).toBe(CandidateSource.Inbound);
    expect(mapGhSource('Referral - Pat Kelly')).toBe(CandidateSource.Referral);
    expect(mapGhSource('Internal Applicant')).toBe(CandidateSource.Internal);
    expect(mapGhSource('Recruiter Outreach')).toBe(CandidateSource.Agency);
    expect(mapGhSource('Sourced via LinkedIn Recruiter')).toBe(CandidateSource.Sourced);
  });

  it('falls through unknown sources as free text', () => {
    expect(mapGhSource('Conference Booth at SHRM 2026')).toBe('Conference Booth at SHRM 2026');
  });

  it('returns Other on null/empty input', () => {
    expect(mapGhSource(null)).toBe(CandidateSource.Other);
    expect(mapGhSource('')).toBe(CandidateSource.Other);
  });
});

describe('mapJobToRequisition', () => {
  const baseJob: GhJob = {
    id: 100,
    name: 'Senior Recruiter',
    status: 'open',
    opened_at: '2026-01-01T00:00:00Z',
    closed_at: null,
    hiring_team: {
      hiring_managers: [{ id: 11, name: 'HM Holly' }],
      recruiters: [{ id: 22, name: 'Recruiter Riley' }],
    },
    offices: [{ id: 1, name: 'San Francisco' }],
    departments: [{ id: 1, name: 'People' }],
  };

  it('maps the dashboard-critical fields', () => {
    const r = mapJobToRequisition(baseJob);
    expect(r.req_id).toBe('gh-job-100');
    expect(r.req_title).toBe('Senior Recruiter');
    expect(r.hiring_manager_id).toBe('gh-hm-11');
    expect(r.recruiter_id).toBe('gh-recruiter-22');
    expect(r.opened_at?.toISOString().startsWith('2026-01-01')).toBe(true);
    expect(r.closed_at).toBeNull();
    expect(r.status).toBe(RequisitionStatus.Open);
    expect(r.business_unit).toBe('People');
    expect(r.location_city).toBe('San Francisco');
  });

  it('leaves location_type unknown (null), not a guessed Onsite', () => {
    expect(mapJobToRequisition(baseJob).location_type).toBeNull();
  });

  it('strictly nulls opened_at when missing (no fabrication)', () => {
    const r = mapJobToRequisition({ ...baseJob, opened_at: null });
    expect(r.opened_at).toBeNull();
  });

  it('falls back HM to recruiter when hiring_managers is empty', () => {
    const r = mapJobToRequisition({
      ...baseJob,
      hiring_team: { hiring_managers: [], recruiters: [{ id: 22, name: 'Riley' }] },
    });
    expect(r.hiring_manager_id).toBe('gh-recruiter-22');
  });

  it('marks the req Closed only when status=closed', () => {
    expect(mapJobToRequisition({ ...baseJob, status: 'closed', closed_at: '2026-03-01T00:00:00Z' }).status).toBe(
      RequisitionStatus.Closed,
    );
    expect(mapJobToRequisition({ ...baseJob, status: 'draft' }).status).toBe(RequisitionStatus.OnHold);
  });
});

describe('mapApplicationToCandidate', () => {
  const baseApp: GhApplication = {
    id: 200,
    candidate_id: 999,
    applied_at: '2026-01-15T00:00:00Z',
    last_activity_at: '2026-02-01T00:00:00Z',
    status: 'active',
    current_stage: { id: 9, name: 'Phone Screen' },
    jobs: [{ id: 100, name: 'Senior Recruiter' }],
    source: { public_name: 'LinkedIn Jobs' },
  };

  it('emits a candidate + a single STAGE_CHANGE-to-APPLIED event for an active applicant', () => {
    const r = mapApplicationToCandidate(baseApp)!;
    expect(r.candidate.candidate_id).toBe('gh-app-200');
    expect(r.candidate.req_id).toBe('gh-job-100');
    expect(r.candidate.disposition).toBe(CandidateDisposition.Active);
    expect(r.candidate.current_stage).toBe(CanonicalStage.SCREEN);
    expect(r.candidate.applied_at?.toISOString().startsWith('2026-01-15')).toBe(true);
    expect(r.events.length).toBe(1);
    expect(r.events[0].event_type).toBe(EventType.STAGE_CHANGE);
    expect(r.events[0].to_stage).toBe(CanonicalStage.APPLIED);
  });

  it('emits no name, email or phone field, even when the payload carries a person block', () => {
    // No row shape the browser loads has a name field: names live only in
    // the protected store, fed per person by the scheduled sync. Feed a
    // person block the mapper must ignore and prove nothing from it reaches
    // the candidate row, the events, or any key on the row.
    const withPerson = {
      ...baseApp,
      candidate: {
        first_name: 'Wren',
        last_name: 'Ashgrove',
        email_addresses: [{ value: 'wren@example.test' }],
        phone_numbers: [{ value: '555-0100' }],
      },
    } as GhApplication;
    const r = mapApplicationToCandidate(withPerson)!;
    expect(r.candidate).not.toHaveProperty('name');
    expect(Object.keys(r.candidate).filter((k) => /name|email|phone/i.test(k))).toEqual([]);
    expect(JSON.stringify(r)).not.toMatch(/Wren|Ashgrove|example\.test|555-0100/);
  });

  it('hire cascade: status=hired + hired_at → HIRED with offer_accepted_at from offer', () => {
    const r = mapApplicationToCandidate({
      ...baseApp,
      status: 'hired',
      hired_at: '2026-03-10T00:00:00Z',
      offers: [
        {
          id: 1,
          status: 'accepted',
          sent_at: '2026-03-01T00:00:00Z',
          resolved_at: '2026-03-05T00:00:00Z',
        },
      ],
    })!;
    expect(r.candidate.disposition).toBe(CandidateDisposition.Hired);
    expect(r.candidate.hired_at?.toISOString().startsWith('2026-03-10')).toBe(true);
    expect(r.candidate.offer_extended_at?.toISOString().startsWith('2026-03-01')).toBe(true);
    expect(r.candidate.offer_accepted_at?.toISOString().startsWith('2026-03-05')).toBe(true);

    const types = r.events.map((e) => e.event_type);
    expect(types).toContain(EventType.STAGE_CHANGE);
    expect(types).toContain(EventType.OFFER_EXTENDED);
    expect(types).toContain(EventType.OFFER_ACCEPTED);
  });

  it('reject cascade: status=rejected with rejected_at → REJECTED + REJECTION_SENT event', () => {
    const r = mapApplicationToCandidate({
      ...baseApp,
      status: 'rejected',
      rejected_at: '2026-02-10T00:00:00Z',
    })!;
    expect(r.candidate.disposition).toBe(CandidateDisposition.Rejected);
    expect(r.events.find((e) => e.event_type === EventType.REJECTION_SENT)?.event_at.toISOString().startsWith('2026-02-10')).toBe(true);
  });

  it('strict null: missing hired_at on a hired application stays null (not fabricated from offer)', () => {
    const r = mapApplicationToCandidate({
      ...baseApp,
      status: 'hired',
      hired_at: null,
      start_date: null,
      offers: [{ id: 1, status: 'accepted', resolved_at: '2026-03-05T00:00:00Z' }],
    })!;
    expect(r.candidate.disposition).toBe(CandidateDisposition.Hired);
    expect(r.candidate.hired_at).toBeNull();
  });

  it('falls back start_date → hired_at when hired_at is missing', () => {
    const r = mapApplicationToCandidate({
      ...baseApp,
      status: 'hired',
      hired_at: null,
      start_date: '2026-04-01T00:00:00Z',
    })!;
    expect(r.candidate.hired_at?.toISOString().startsWith('2026-04-01')).toBe(true);
  });

  it('returns null when no job is associated (no anchor for req_id)', () => {
    expect(mapApplicationToCandidate({ ...baseApp, jobs: [] })).toBeNull();
  });

  it('preserves raw_source even when normalized', () => {
    const r = mapApplicationToCandidate(baseApp)!;
    expect(r.candidate.raw_source).toBe('LinkedIn Jobs');
  });
});

describe('mapActivityFeed', () => {
  it('emits FEEDBACK_SUBMITTED on scorecard subjects', () => {
    const evs = mapActivityFeed(200, 'gh-job-100', [
      {
        id: 1,
        subject: 'Scorecard Submitted',
        created_at: '2026-02-05T12:00:00Z',
        user: { id: 22, name: 'Riley' },
      },
    ]);
    expect(evs.length).toBe(1);
    expect(evs[0].event_type).toBe(EventType.FEEDBACK_SUBMITTED);
    expect(evs[0].actor_user_id).toBe('gh-recruiter-22');
  });

  it('emits INTERVIEW_SCHEDULED for the matching subject', () => {
    const evs = mapActivityFeed(200, 'gh-job-100', [
      { id: 2, subject: 'Interview Scheduled', created_at: '2026-02-03T00:00:00Z' },
    ]);
    expect(evs.length).toBe(1);
    expect(evs[0].event_type).toBe(EventType.INTERVIEW_SCHEDULED);
  });

  it('skips activity items without a created_at (data truth)', () => {
    const evs = mapActivityFeed(200, 'gh-job-100', [
      { id: 3, subject: 'Scorecard Submitted', created_at: null },
    ]);
    expect(evs.length).toBe(0);
  });

  it('produces deterministic event_ids for the same input', () => {
    const items = [
      { id: 7, subject: 'Scorecard Submitted', created_at: '2026-02-05T12:00:00Z' },
    ];
    const a = mapActivityFeed(200, 'gh-job-100', items);
    const b = mapActivityFeed(200, 'gh-job-100', items);
    expect(a[0].event_id).toBe(b[0].event_id);
  });
});
