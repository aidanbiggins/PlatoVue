/**
 * Command Center review fixes that live in the helpers: the funnel's median
 * stay (null stays null, measured from stage entries), the pending offers the
 * funnel names, the accept rate printed with acceptRatePoints and graded
 * unrounded, and the hiring-manager bottleneck row's signal line.
 */
import {
  HM_FEEDBACK_LISTED_DAYS,
  createBottlenecks,
  createPipelineStages,
  mapOverviewToKPIs,
} from '../commandCenterHelpers';
import { DEFAULT_CONFIG } from '../../../types/config';
import { Candidate, CandidateDisposition, CanonicalStage, Event, EventType } from '../../../types';

const stageMapping = DEFAULT_CONFIG.stageMapping;
const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date('2026-03-01T00:00:00Z').getTime();
const at = (days: number) => new Date(T0 + days * DAY);

function cand(overrides: Partial<Candidate> & { candidate_id: string }): Candidate {
  return {
    name: null, req_id: 'REQ-1', source: 'Referral', applied_at: at(0), first_contacted_at: null,
    current_stage: CanonicalStage.APPLIED, current_stage_entered_at: null, disposition: CandidateDisposition.Active,
    hired_at: null, offer_extended_at: null, offer_accepted_at: null, ...overrides,
  } as Candidate;
}

let seq = 0;
function evt(candidate_id: string, to_stage: CanonicalStage, days: number): Event {
  seq += 1;
  return {
    event_id: `E-${seq}`, candidate_id, req_id: 'REQ-1', event_type: EventType.STAGE_CHANGE, from_stage: null, to_stage,
    actor_user_id: 'rec-1', event_at: at(days), metadata_json: null,
  };
}

describe('createPipelineStages: the median stay in each stage', () => {
  it('is measured from stage entries, as Pipeline health measures it, and a true 0-day median stays 0', () => {
    const candidates = [
      cand({ candidate_id: 'a', current_stage: CanonicalStage.HM_SCREEN }),
      cand({ candidate_id: 'b', current_stage: CanonicalStage.HM_SCREEN }),
      cand({ candidate_id: 'c', current_stage: CanonicalStage.HM_SCREEN }),
    ];
    const events = [
      // Applied -> Screen takes 2, 4 and 6 days: a median of 4. Screen -> HM Screen the same day: 0.
      evt('a', CanonicalStage.APPLIED, 0), evt('a', CanonicalStage.SCREEN, 2), evt('a', CanonicalStage.HM_SCREEN, 2),
      evt('b', CanonicalStage.APPLIED, 0), evt('b', CanonicalStage.SCREEN, 4), evt('b', CanonicalStage.HM_SCREEN, 4),
      evt('c', CanonicalStage.APPLIED, 0), evt('c', CanonicalStage.SCREEN, 6), evt('c', CanonicalStage.HM_SCREEN, 6),
    ];
    const stages = createPipelineStages(candidates, stageMapping, events);
    expect(stages.find(s => s.name === 'Applied')!.avgDays).toBe(4);
    expect(stages.find(s => s.name === 'Screen')!.avgDays).toBe(0);
  });

  it('is null, never 0, where no stay was measured, and for the last stage', () => {
    const candidates = [cand({ candidate_id: 'a', current_stage: CanonicalStage.SCREEN })];
    const stages = createPipelineStages(candidates, stageMapping, [evt('a', CanonicalStage.APPLIED, 0)]);
    for (const stage of stages) expect(stage.avgDays).toBeNull();
    const hired = createPipelineStages([cand({ candidate_id: 'h', current_stage: CanonicalStage.HIRED, hired_at: at(10), is_hire: true } as Partial<Candidate> & { candidate_id: string })], stageMapping, []);
    expect(hired.find(s => s.name === 'Hired')!.avgDays).toBeNull();
  });

  it('reads another cohort\'s events as nothing', () => {
    const candidates = [cand({ candidate_id: 'a', current_stage: CanonicalStage.SCREEN })];
    const events = [evt('a', CanonicalStage.APPLIED, 0), evt('a', CanonicalStage.SCREEN, 3), evt('outsider', CanonicalStage.APPLIED, 0), evt('outsider', CanonicalStage.SCREEN, 50)];
    const stages = createPipelineStages(candidates, stageMapping, events);
    expect(stages.find(s => s.name === 'Applied')!.avgDays).toBe(3);
  });
});

describe('createPipelineStages: offers still waiting', () => {
  it('counts, on the Offer stage only, the offers in its count with no answer yet', () => {
    const candidates = [
      cand({ candidate_id: 'pending', current_stage: CanonicalStage.OFFER, offer_extended_at: at(5) }),
      cand({ candidate_id: 'hired', current_stage: CanonicalStage.HIRED, offer_extended_at: at(5), offer_accepted_at: at(8), hired_at: at(8), disposition: CandidateDisposition.Hired, is_hire: true } as Partial<Candidate> & { candidate_id: string }),
      cand({ candidate_id: 'applied' }),
    ];
    const stages = createPipelineStages(candidates, stageMapping, []);
    expect(stages.find(s => s.name === 'Offer')!.pendingCount).toBe(1);
    expect(stages.find(s => s.name === 'Screen')?.pendingCount).toBeUndefined();
  });
});

describe('mapOverviewToKPIs: the accept rate', () => {
  const overview = (rate: number) => ({ totalHires: 0, totalOffers: 10, medianTTF: null, totalOfferAcceptanceRate: rate } as never);
  const tile = (rate: number) => mapOverviewToKPIs(overview(rate), 10, [], 0, 0).find(t => t.id === 'accept-rate')!;

  it('never rounds a rate just under a cut up across it: 79.6% reads 79% and amber, not 80% and green', () => {
    expect(tile(0.796).value).toBe('79%');
    expect(tile(0.796).status).toBe('warn');
    expect(tile(0.8).value).toBe('80%');
    expect(tile(0.8).status).toBe('good');
  });

  it('is critical below 60% on the unrounded rate', () => {
    expect(tile(0.597).value).toBe('59%');
    expect(tile(0.597).status).toBe('bad');
  });
});

describe('createBottlenecks: a slow hiring manager row', () => {
  const hm = (extra: Record<string, unknown> = {}) => ({
    hmId: 'hm1', hmName: 'Dana Ruiz', feedbackLatencyMedian: 7 * 24, feedbackSampleSize: 12,
    missingFeedback: { count: 3, ofInterviews: 20, medianDaysOverdue: 2 }, ...extra,
  } as never);

  it('is titled for the problem and the person, and states the signal from its own numbers', () => {
    const row = createBottlenecks(null, [hm()], 0, 0).find(b => b.id === 'hm-slow-0')!;
    expect(row.name).toBe('Slow HM feedback · Dana Ruiz');
    expect(row.metric).toBe(`7d median wait on 12 scorecards, target ≤${HM_FEEDBACK_LISTED_DAYS}d`);
    expect(row.impact).toBe('3 interviews overdue for feedback now');
    expect(row.recommendation).toBe('');
    expect(row.severity).toBe('bad');
  });

  it('says nothing about overdue interviews when none are', () => {
    const row = createBottlenecks(null, [hm({ missingFeedback: { count: 0, ofInterviews: 20, medianDaysOverdue: null }, feedbackSampleSize: 1, feedbackLatencyMedian: 4 * 24 })], 0, 0).find(b => b.id === 'hm-slow-0')!;
    expect(row.metric).toBe('4d median wait on 1 scorecard, target ≤3d');
    expect(row.impact).toBe('');
    expect(row.severity).toBe('warn');
  });
});
