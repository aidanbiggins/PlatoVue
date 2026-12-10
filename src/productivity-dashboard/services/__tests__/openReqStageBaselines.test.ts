import { buildOperationalStageBaselines } from '../openReqStageBaselines';
import { EventType } from '../../types/entities';
import type { Event, Requisition } from '../../types/entities';

const cutoff = new Date('2026-09-12T12:00:00Z');
const req = { req_id: 'req-1', function: 'Engineering', level: 'Senior' } as Requisition;
const transition = (candidateId: string, sequence: number, from: string | null, to: string | null, date: string, eventType = EventType.STAGE_CHANGE): Event => ({ event_id: `${candidateId}-${sequence}`, candidate_id: candidateId, req_id: req.req_id, from_stage: from, to_stage: to, event_at: new Date(date), event_type: eventType }) as Event;
const histories = (count = 30): Event[] => Array.from({ length: count }, (unused, index) => [
  transition(`app-${index}`, 1, 'APPLIED', 'Technical screen', '2026-08-01'),
  transition(`app-${index}`, 2, 'Technical screen', 'Onsite', '2026-08-11'),
]).flat();

it('uses genuine Greenhouse exit-minus-entry intervals, not interview observation dates', () => {
  const greenhouseReq = { ...req, req_id: 'gh-job-1' };
  const events = Array.from({ length: 30 }, (_, index) => ({ event_id: `gh-history-${index}`, req_id: greenhouseReq.req_id, candidate_id: `gh-app-${index}`, event_type: EventType.STAGE_CHANGE, to_stage: 'SCREEN', from_stage: null, event_at: new Date('2026-08-01'), metadata_json: JSON.stringify({ source: 'greenhouse_application_stages', entered_at: '2026-08-01', exited_at: '2026-08-05', current: false }) } as Event));
  const lookup = buildOperationalStageBaselines([greenhouseReq], [...events, ...events], cutoff);
  expect(lookup(greenhouseReq, 'SCREEN')).toMatchObject({ sampleSize: 30, medianDays: 4 });
  expect(buildOperationalStageBaselines([greenhouseReq], events.map(event => ({ ...event, metadata_json: null })), cutoff)(greenhouseReq, 'SCREEN')).toBeNull();
});

it('uses exact recorded stages and discloses the comparable sample', () => {
  const lookup = buildOperationalStageBaselines([req], histories(), cutoff);
  expect(lookup(req, 'Technical screen')).toMatchObject({ medianDays: 10, sampleSize: 30, cohort: 'Engineering · Senior' });
  expect(lookup(req, 'SCREEN')).toBeNull();
  expect(lookup(req, 'Technical screen')).toBe(lookup(req, 'Technical screen'));
});

it('requires 30 completed intervals rather than supplying a default', () => {
  expect(buildOperationalStageBaselines([req], histories(29), cutoff)(req, 'Technical screen')).toBeNull();
});

it('does not reset stage entry on same-stage activity', () => {
  const events = histories().concat(Array.from({ length: 30 }, (unused, index) => transition(`app-${index}`, 3, 'Technical screen', 'Technical screen', '2026-08-08')));
  expect(buildOperationalStageBaselines([req], events, cutoff)(req, 'Technical screen')?.medianDays).toBe(10);
});

it('counts completed repeat visits separately without spanning an intervening stage', () => {
  const events = histories(15).concat(Array.from({ length: 15 }, (unused, index) => [
    transition(`app-${index}`, 3, 'Onsite', 'Technical screen', '2026-08-20'),
    transition(`app-${index}`, 4, 'Technical screen', 'Offer', '2026-08-24'),
  ]).flat());
  expect(buildOperationalStageBaselines([req], events, cutoff)(req, 'Technical screen')).toMatchObject({ medianDays: 7, sampleSize: 30 });
});

it('includes rejection and withdrawal exits even without a destination stage', () => {
  const events = histories().map(event => event.from_stage === 'Technical screen' ? { ...event, to_stage: null, event_type: Number(event.candidate_id.split('-')[1]) % 2 ? EventType.REJECTION_SENT : EventType.CANDIDATE_WITHDREW } : event);
  expect(buildOperationalStageBaselines([req], events, cutoff)(req, 'Technical screen')?.sampleSize).toBe(30);
});

it('excludes Greenhouse first-observation histories and duplicate joins', () => {
  expect(buildOperationalStageBaselines([req], histories().map(event => ({ ...event, candidate_id: `gh-app-${event.candidate_id}` })), cutoff)(req, 'Technical screen')).toBeNull();
  const events = histories(20);
  expect(buildOperationalStageBaselines([req], [...events, ...events], cutoff)(req, 'Technical screen')).toBeNull();
});

it('excludes intervals without a consistent entry and exit', () => {
  const events = histories().map(event => event.from_stage === 'Technical screen' ? { ...event, from_stage: 'Different stage' } : event);
  expect(buildOperationalStageBaselines([req], events, cutoff)(req, 'Technical screen')).toBeNull();
});

it('does not learn from future exits or completions outside the trailing year', () => {
  const events = histories().map(event => ({ ...event, event_at: new Date(event.from_stage === 'Technical screen' ? '2027-08-11' : '2026-08-01') }));
  expect(buildOperationalStageBaselines([req], events, cutoff)(req, 'Technical screen')).toBeNull();
  expect(buildOperationalStageBaselines([req], histories().map(event => ({ ...event, event_at: new Date('2024-01-01') })), cutoff)(req, 'Technical screen')).toBeNull();
});

it('labels fallback cohorts instead of claiming role-specific evidence', () => {
  const lookup = buildOperationalStageBaselines([req], histories(), cutoff);
  expect(lookup({ ...req, level: 'Director' }, 'Technical screen')?.cohort).toBe('Engineering');
  expect(lookup({ ...req, function: 'Finance' }, 'Technical screen')?.cohort).toBe('Company · exact recorded stage');
});
