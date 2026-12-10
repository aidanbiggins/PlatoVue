// Phase 5 integration-shape tests.
//
// We don't have a live Greenhouse sandbox in this session (blocker B-1), so
// these tests pin the *invariants* the connector must hold against fixture
// payloads — the same scenarios listed in /goal Phase 5 item 2. They run
// against pure Node code (the mappers), no Deno or Edge Function.

import {
  mapApplicationToCandidate,
  mapActivityFeed,
  clusterStage,
  ghCandidateId,
  ghEventId,
  ghReqId,
  CandidateDisposition,
  CanonicalStage,
  EventType,
  GhApplication,
} from '../greenhouseMapping';

describe('Phase 5 integration invariants', () => {
  describe('Stage history reconstruction from activity feed + application', () => {
    it('produces a chronologically ordered event stream when combining app-level + activity-feed events', () => {
      const app: GhApplication = {
        id: 200,
        candidate_id: 999,
        applied_at: '2026-01-15T00:00:00Z',
        last_activity_at: '2026-02-20T00:00:00Z',
        status: 'active',
        current_stage: { id: 5, name: 'Onsite' },
        jobs: [{ id: 100, name: 'Senior Recruiter' }],
        source: { public_name: 'LinkedIn' },
      };
      const r = mapApplicationToCandidate(app)!;
      const feedEvents = mapActivityFeed(200, 'gh-job-100', [
        { id: 1, subject: 'Interview Scheduled', created_at: '2026-01-25T00:00:00Z' },
        { id: 2, subject: 'Interview Completed', created_at: '2026-02-01T00:00:00Z' },
        { id: 3, subject: 'Scorecard Submitted', created_at: '2026-02-03T00:00:00Z' },
      ]);

      const allEvents = [...r.events, ...feedEvents].sort(
        (a, b) => a.event_at.getTime() - b.event_at.getTime(),
      );

      // First event is APPLIED, then the feed events.
      expect(allEvents[0].to_stage).toBe(CanonicalStage.APPLIED);
      expect(allEvents.map((e) => e.event_type)).toEqual([
        EventType.STAGE_CHANGE,
        EventType.INTERVIEW_SCHEDULED,
        EventType.INTERVIEW_COMPLETED,
        EventType.FEEDBACK_SUBMITTED,
      ]);
    });
  });

  describe('Idempotent re-sync', () => {
    it('mapping the same application twice yields byte-identical event IDs', () => {
      const app: GhApplication = {
        id: 42,
        candidate_id: 1,
        applied_at: '2026-01-01T00:00:00Z',
        rejected_at: '2026-01-20T00:00:00Z',
        status: 'rejected',
        jobs: [{ id: 7 }],
      };
      const r1 = mapApplicationToCandidate(app)!;
      const r2 = mapApplicationToCandidate(app)!;
      expect(r1.events.map((e) => e.event_id)).toEqual(r2.events.map((e) => e.event_id));
      expect(r1.candidate.candidate_id).toBe(r2.candidate.candidate_id);
    });

    it('all synthesized IDs follow the gh-* deterministic naming so ON CONFLICT can dedupe', () => {
      expect(ghReqId(42)).toMatch(/^gh-job-42$/);
      expect(ghCandidateId(42)).toMatch(/^gh-app-42$/);
      expect(ghEventId(42, 'applied', '2026-01-01T00:00:00Z')).toMatch(/^gh-evt-42-applied-\d+$/);
    });
  });

  describe('Custom field promotion threshold', () => {
    it('a population calculator above 50% promotes; below 50% stays JSONB', () => {
      // This is the rule the Phase 4 follow-on promotion job will enforce.
      // We pin the threshold here so it doesn't drift.
      const POPULATION_THRESHOLD = 0.5;
      const totalCandidates = 100;
      function shouldPromote(populatedCount: number): boolean {
        return populatedCount / totalCandidates > POPULATION_THRESHOLD;
      }
      expect(shouldPromote(51)).toBe(true);
      expect(shouldPromote(50)).toBe(false);
      expect(shouldPromote(0)).toBe(false);
      expect(shouldPromote(100)).toBe(true);
    });
  });

  describe('Stage clustering covers the spec funnel paths', () => {
    const fullFunnel: Array<[string, CanonicalStage]> = [
      ['Lead', CanonicalStage.LEAD],
      ['Application Review', CanonicalStage.APPLIED],
      ['Recruiter Phone Screen', CanonicalStage.SCREEN],
      ['Hiring Manager Screen', CanonicalStage.HM_SCREEN],
      ['Onsite Interview', CanonicalStage.ONSITE],
      ['Final Panel Interview', CanonicalStage.FINAL],
      ['Offer', CanonicalStage.OFFER],
      ['Hired', CanonicalStage.HIRED],
      ['Rejected', CanonicalStage.REJECTED],
      ['Withdrew', CanonicalStage.WITHDREW],
    ];
    for (const [raw, expected] of fullFunnel) {
      it(`maps "${raw}" → ${expected}`, () => {
        expect(clusterStage(raw).canonical).toBe(expected);
      });
    }
  });

  describe('Multi-job candidate handling (Greenhouse semantics)', () => {
    it('two applications of the same candidate yield two distinct rows (one per application)', () => {
      const c1: GhApplication = {
        id: 100,
        candidate_id: 999,
        status: 'rejected',
        rejected_at: '2026-02-01T00:00:00Z',
        jobs: [{ id: 7 }],
      };
      const c2: GhApplication = {
        id: 101,
        candidate_id: 999, // same person, different job
        status: 'active',
        jobs: [{ id: 8 }],
      };
      const r1 = mapApplicationToCandidate(c1)!;
      const r2 = mapApplicationToCandidate(c2)!;
      expect(r1.candidate.candidate_id).not.toBe(r2.candidate.candidate_id);
      expect(r1.candidate.req_id).toBe('gh-job-7');
      expect(r2.candidate.req_id).toBe('gh-job-8');
      expect(r1.candidate.disposition).toBe(CandidateDisposition.Rejected);
      expect(r2.candidate.disposition).toBe(CandidateDisposition.Active);
    });
  });

  describe('Offer decline path (candidate declined the offer)', () => {
    it('an offer with resolved_at but application status still active does not become Hired', () => {
      const app: GhApplication = {
        id: 300,
        candidate_id: 1,
        status: 'active',
        applied_at: '2026-01-01T00:00:00Z',
        jobs: [{ id: 9 }],
        offers: [{
          id: 1,
          status: 'declined',
          sent_at: '2026-02-01T00:00:00Z',
          resolved_at: '2026-02-10T00:00:00Z',
        }],
      };
      const r = mapApplicationToCandidate(app)!;
      expect(r.candidate.disposition).toBe(CandidateDisposition.Active);
      expect(r.candidate.hired_at).toBeNull();
      // Offer was extended, so the event should still be present.
      expect(r.events.find((e) => e.event_type === EventType.OFFER_EXTENDED)).toBeTruthy();
      // But no OFFER_ACCEPTED.
      expect(r.events.find((e) => e.event_type === EventType.OFFER_ACCEPTED)).toBeUndefined();
    });
  });
});
