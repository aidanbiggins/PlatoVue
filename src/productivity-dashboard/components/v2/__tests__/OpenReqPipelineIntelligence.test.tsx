import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { PipelineCells, PipelineCoverageBadge, PipelineEvidencePanel, defaultPipelineStage } from '../OpenReqPipelineIntelligence';
import { buildOpenReqPipelineEvidence } from '../../../services/openReqPipelineEvidence';
import { buildOpenReqInventory } from '../../../services/openReqStatusService';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CandidateDisposition, CanonicalStage, EventType, RequisitionStatus } from '../../../types/entities';
import type { Candidate, Event, Requisition } from '../../../types/entities';
import type { EvidenceRequest } from '../../../types/evidence';
import type { PipelineHealth } from '../../../services/openReqPipelineHealth';
import { CompactPresentationContext } from '../../../contexts/CompactPresentationContext';

const originalResizeObserver = global.ResizeObserver;
beforeAll(() => { global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver; });
afterAll(() => { global.ResizeObserver = originalResizeObserver; });

const cutoff = new Date('2026-09-12');
const req = { req_id: 'one', req_number: 'JR-1', req_title: 'Engineer', recruiter_id: 'rec-1', hiring_manager_id: 'hm-1', status: RequisitionStatus.Open } as Requisition;
const candidate = { candidate_id: 'gh-app-123', ats_candidate_id: '456', name: 'Private candidate', req_id: 'one', disposition: CandidateDisposition.Active, current_stage: 'OFFER', offer_extended_at: new Date('2026-09-01'), current_stage_entered_at: new Date('2026-09-01') } as Candidate;
const make = (people: Candidate[], events: Event[] = []) => buildOpenReqPipelineEvidence([req], people, events, DEFAULT_CONFIG, cutoff)(buildOpenReqInventory([req], people, events, DEFAULT_CONFIG, cutoff)[0]);

// The store the drawers read: names, and the interview records behind "N upcoming".
let mockEvents: Event[] = [];
// The shared name label (its own tests cover names, masking and the notice):
// here a card shows the id-derived label it falls back to without a name.
jest.mock('../common/CandidateLabel', () => ({
  CandidateLabel: ({ candidateId }: { candidateId: string }) => `Application ${candidateId.replace(/^gh-app-/, '')}`,
  CandidateNamesScope: ({ children }: { children: unknown }) => children,
}));

jest.mock('../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({
    state: {
      dataStore: {
        requisitions: [{ req_id: 'one', req_number: 'JR-1', req_title: 'Engineer', recruiter_id: 'rec-1', hiring_manager_id: 'hm-1' }],
        users: [{ user_id: 'rec-1', name: 'Rec One' }, { user_id: 'hm-1', name: 'HM One' }, { user_id: 'u1', name: 'Ana Lee' }, { user_id: 'u2', name: 'J. Taylor' }],
        events: mockEvents,
      },
    },
  }),
}));
// useDashboard lives beside the context object; these screens import it from there.
jest.mock('../../../hooks/dashboardContextObject', () => ({
  ...jest.requireActual('../../../hooks/dashboardContextObject'),
  useDashboard: (...args: unknown[]) => jest.requireMock('../../../hooks/useDashboardContext').useDashboard(...args),
}));

const mockOpenEvidence = jest.fn();
jest.mock('../evidence', () => ({
  useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }),
}));

const lastRequest = (index = 0) => mockOpenEvidence.mock.calls[index][0] as EvidenceRequest;
const sectionCounts = (request: EvidenceRequest) => request.sections.map(section => [section.label, section.rows.length] as const);
const totalRows = (request: EvidenceRequest) => request.sections.reduce((count, section) => count + section.rows.length, 0);

beforeEach(() => { mockOpenEvidence.mockClear(); mockEvents = []; });

it('hides the Unmapped column while keeping its exact cohort in the shared drawer', () => {
  const people = [{ ...candidate, current_stage: 'Custom', source: 'Referral', offer_extended_at: null }];
  const config = { ...DEFAULT_CONFIG, openReqStageVisibility: { Other: 'hide' as const } };
  const row = buildOpenReqInventory([req], people, [], config, cutoff)[0];
  const evidence = buildOpenReqPipelineEvidence([req], people, [], config, cutoff)(row);
  const onSelect = jest.fn();
  const { rerender } = render(<PipelineCells evidence={evidence} metric="current" onSelect={onSelect} />);
  expect(screen.queryByRole('button', { name: /^Unmapped:/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '1 unmapped application · review' }));
  const request = lastRequest();
  expect(request.title).toBe('Unmapped · 1 current');
  expect(request.subtitle).toBe('Open req status');
  expect(request.description).toBe('Applications currently in Unmapped, grouped by recorded source.');
  expect(sectionCounts(request)).toEqual([['Referral', 1]]);
  expect(onSelect).not.toHaveBeenCalled();
  request.actions?.[0].onSelect();
  expect(onSelect).toHaveBeenCalledWith('Other');
  rerender(<PipelineCells evidence={make([candidate])} metric="current" onSelect={onSelect} />);
  expect(screen.queryByRole('button', { name: /unmapped application/ })).toBeNull();
});

it('opens the shared evidence drawer from a stage cell before offering the full stage details', () => {
  const onSelect = jest.fn();
  render(<PipelineCells evidence={make([candidate])} metric="current" onSelect={onSelect} roleTitle="Engineer" />);
  fireEvent.click(screen.getByRole('button', { name: 'Offer: 1 current / 1 ever reached. View applications' }));
  expect(onSelect).not.toHaveBeenCalled();
  const request = lastRequest();
  expect(request.title).toBe('Offer · 1 current');
  expect(request.subtitle).toBe('Engineer');
  expect(request.description).toBe('Offer volume not judged: not enough evidence to assess the full pipeline. Unknown is not a shortfall. Applications currently in Offer for Engineer, grouped by recorded source.');
  expect(request.note).toBe('Stage age is shown in the full stage details. Names stay in Greenhouse unless the ATS supplied them.');
  expect(request.actions?.map(action => action.label)).toEqual(['View full stage details']);
  request.actions?.[0].onSelect();
  expect(onSelect).toHaveBeenCalledWith(CanonicalStage.OFFER);
});

it('breaks the cohort into one section per recorded source whose counts add up to the cell', () => {
  const people = [
    { ...candidate, source: 'Sourced' },
    { ...candidate, candidate_id: 'gh-app-124', ats_candidate_id: '457', source: 'Referral' },
    { ...candidate, candidate_id: 'gh-app-126', ats_candidate_id: '459', source: 'Referral' },
    { ...candidate, candidate_id: 'gh-app-125', source: 'Applied (Career Site)', disposition: CandidateDisposition.Rejected },
  ];
  const { unmount } = render(<PipelineCells evidence={make(people)} metric="current" onSelect={jest.fn()} roleTitle="Engineer" />);
  fireEvent.click(screen.getByRole('button', { name: 'Offer: 3 current / 4 ever reached. View applications' }));
  const current = lastRequest();
  // Biggest source first, then alphabetical; every row lands in exactly one section.
  expect(sectionCounts(current)).toEqual([['Referral', 2], ['Sourced', 1]]);
  expect(totalRows(current)).toBe(3);
  expect(current.sections.every(section => section.shape === 'source' && section.dateHeader === 'Entered')).toBe(true);
  const row = current.sections[0].rows[0];
  expect(row.currentStage).toBe('Offer');
  expect(row.source).toBe('Referral');
  expect(row.reqTitle).toBe('Engineer');
  expect(row.recruiterName).toBe('Rec One');
  expect(row.hiringManagerName).toBe('HM One');
  unmount();
  mockOpenEvidence.mockClear();
  render(<PipelineCells evidence={make(people)} metric="ever" onSelect={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Offer: 4 Ever reached. View applications' }));
  const ever = lastRequest();
  expect(ever.title).toBe('Offer · 4 ever reached');
  expect(ever.description).toBe('Applications ever recorded in Offer, grouped by recorded source.');
  expect(sectionCounts(ever)).toEqual([['Referral', 2], ['Applied (Career Site)', 1], ['Sourced', 1]]);
  expect(totalRows(ever)).toBe(4);
});

it('says what became of everyone who ever reached the stage, with the ATS reason or that none was recorded', () => {
  const people = [
    { ...candidate, candidate_id: 'declined', disposition: CandidateDisposition.Withdrawn, offer_declined_at: new Date('2026-09-05'), withdrawn_at: new Date('2026-09-05'), rejection_reason: 'Accepted another offer' },
    { ...candidate, candidate_id: 'rejected', disposition: CandidateDisposition.Rejected, rejected_at: new Date('2026-09-06') },
    { ...candidate, candidate_id: 'here' },
  ];
  render(<PipelineCells evidence={make(people)} metric="ever" onSelect={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Offer: 3 Ever reached. View applications' }));
  const request = lastRequest();
  const outcomes = new Map(request.sections.flatMap(section => section.rows).map(row => [row.candidateId, row.journeyOutcome]));
  expect(outcomes.get('declined')).toEqual({ kind: 'declined', label: 'Declined the offer', at: new Date('2026-09-05'), reason: 'Accepted another offer', detail: null });
  // A rejection with no reason recorded keeps null, never a guess; it says where it happened.
  expect(outcomes.get('rejected')).toEqual({ kind: 'rejected', label: 'Rejected', at: new Date('2026-09-06'), reason: null, detail: 'at Offer' });
  expect(outcomes.get('here')?.kind).toBe('here');
  // The drawer's opening line tallies them.
  render(<>{request.summary}</>);
  expect(document.querySelector('[data-outcome-tally]')?.textContent).toBe('Of 3 who reached Offer: 1 declined the offer · 1 rejected · 1 still at Offer · none hired');
});

it('lets the final disposition win over a past acceptance: accepted then withdrew or rejected is not a hire', () => {
  const people = [
    { ...candidate, candidate_id: 'took-back', disposition: CandidateDisposition.Withdrawn, offer_accepted_at: new Date('2026-09-03'), withdrawn_at: new Date('2026-09-08'), planned_start_at: new Date('2026-10-01') },
    { ...candidate, candidate_id: 'let-go', disposition: CandidateDisposition.Rejected, offer_accepted_at: new Date('2026-09-03'), rejected_at: new Date('2026-09-09') },
    // Accepted and waiting to start: still the hire.
    { ...candidate, candidate_id: 'starting', disposition: CandidateDisposition.Active, offer_accepted_at: new Date('2026-09-04'), planned_start_at: new Date('2026-10-05') },
  ];
  const evidence = make(people);
  expect(evidence.accepted.map(journey => journey.candidate.candidate_id)).toEqual(['starting']);
  expect(evidence.upcomingStarts.map(journey => journey.candidate.candidate_id)).toEqual(['starting']);
  render(<PipelineCells evidence={evidence} metric="ever" onSelect={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /^Offer: 3 Ever reached/ }));
  const request = lastRequest();
  const outcomes = new Map(request.sections.flatMap(section => section.rows).map(row => [row.candidateId, row.journeyOutcome]));
  expect(outcomes.get('took-back')).toMatchObject({ kind: 'withdrew', label: 'Withdrew', at: new Date('2026-09-08') });
  expect(outcomes.get('let-go')).toMatchObject({ kind: 'rejected', label: 'Rejected', at: new Date('2026-09-09') });
  expect(outcomes.get('starting')?.kind).toBe('hired');
});

it('offers no invented rows for an empty cohort', () => {
  render(<PipelineCells evidence={make([candidate])} metric="current" onSelect={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Review: 0 current / 0 ever reached. View applications' }));
  expect(lastRequest().sections).toEqual([]);
});

it('marks stale candidates with both color and text on Current and shows adjacent-stage evidence', () => {
  const evidence = make([candidate]);
  evidence.stages[5].stale = evidence.stages[5].current;
  evidence.stages[5].transition = { destination: 'Accepted', observed: 3, resolved: 4, expected: null };
  render(<PipelineCells evidence={evidence} metric="current" onSelect={jest.fn()} />);
  expect(screen.getByRole('button', { name: /Offer: 1 current \/ 1 ever reached, 1 stale/ })).not.toBeNull();
  expect(screen.getByText('1 stale')).not.toBeNull();
  expect(screen.getByText('75%')).not.toBeNull();
});

it('words the stale and recent cohorts the way the metric switch does', () => {
  const evidence = make([candidate]);
  evidence.stages[5].stale = evidence.stages[5].current;
  const { unmount } = render(<PipelineCells evidence={evidence} metric="stale" onSelect={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /^Offer: 1\+ Stale\./ }));
  expect(lastRequest().title).toBe('Offer · 1 stale');
  expect(lastRequest().description).toBe('Applications in Offer with verified stale wait times, grouped by recorded source. Stage-entry timing is not verified yet for 1 of 1 current applications, so they cannot be flagged stale; that is not missing activity.');
  unmount();
  mockOpenEvidence.mockClear();
  render(<PipelineCells evidence={evidence} metric="recent" onSelect={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /^Offer: \d+ Added in 7 days\./ }));
  expect(lastRequest().title).toMatch(/^Offer · \d+ added in 7 days$/);
  expect(lastRequest().description).toBe('Applications added to Offer in the last 7 days, grouped by recorded source.');
});

it('explains the stale dash on the cell itself instead of leaving it to a legend', () => {
  // Nothing here has a verified stage-entry date yet, so the cell can only
  // render a dash. Hover and screen reader must say that is a timing gap.
  const evidence = make([candidate]);
  expect(evidence.stages[5].assessed).toBe(0);
  expect(evidence.stages[5].current).toHaveLength(1);
  render(<PipelineCells evidence={evidence} metric="stale" onSelect={jest.fn()} />);
  const cell = screen.getByRole('button', { name: /^Offer: — Stale\./ });
  const explanation = 'Timing not yet verified for 1 of 1 current applications, so they cannot be flagged stale; that is not missing activity.';
  expect(cell.getAttribute('aria-label')).toBe(`Offer: — Stale. ${explanation} View applications`);
  expect(cell.getAttribute('title')).toContain(explanation);
  // The cell still opens its rows; the empty drawer says why it is empty.
  fireEvent.click(cell);
  expect(lastRequest().title).toBe('Offer · timing unverified for 1 of 1');
  expect(lastRequest().description).toContain('Stage-entry timing is not verified yet for 1 of 1 current applications');
  expect(lastRequest().sections).toEqual([]);
});

it('leaves a fully verified stale cell unqualified', () => {
  const evidence = make([candidate]);
  evidence.stages[5].assessed = evidence.stages[5].current.length;
  render(<PipelineCells evidence={evidence} metric="stale" onSelect={jest.fn()} />);
  const cell = screen.getByRole('button', { name: /^Offer: 0 Stale\./ });
  expect(cell.getAttribute('aria-label')).toBe('Offer: 0 Stale. View applications');
  expect(cell.getAttribute('title')).not.toContain('Timing not yet verified');
  fireEvent.click(cell);
  expect(lastRequest().title).toBe('Offer · 0 stale');
  expect(lastRequest().description).toBe('Applications in Offer with verified stale wait times, grouped by recorded source.');
});

it('shows offer timing without retrieving or displaying a candidate name', () => {
  render(<PipelineEvidencePanel evidence={make([candidate])} initialStage={CanonicalStage.OFFER} />);
  expect(screen.queryByText('Private candidate')).toBeNull();
  expect(screen.getByText('Application 123')).not.toBeNull();
  // Entry date unknown: the wait reads as a floor, first observed 11 days ago.
  expect(screen.getByTitle(/First seen in this stage 11 days ago/).textContent).toBe('≥11');
  expect(screen.getByText(/Offer first extended/)).not.toBeNull();
  expect(screen.getByRole('cell', { name: 'Application 123' })).not.toBeNull();
  // The stage's timing coverage is a figure on the stage line, the same on every cohort.
  expect(screen.getByRole('button', { name: /^Timing known for 0 of 1/ }).textContent).toBe('timing known for 0 of 1');
  // It opens the one it counts as not judged, under the figure's own words.
  fireEvent.click(screen.getByRole('button', { name: /^Timing known for 0 of 1/ }));
  expect(lastRequest().title).toBe('Offer · timing known for 0 of 1');
  expect(totalRows(lastRequest())).toBe(1);
  fireEvent.click(screen.getByRole('button', { name: 'Stale · —' }));
  expect(screen.getByRole('button', { name: 'Stale · —', pressed: true })).not.toBeNull();
  expect(screen.getByText('Entry dates in Offer are not verified yet, so no one can be judged stale.')).not.toBeNull();
  // The empty cohort offers the way back to the people in the stage.
  fireEvent.click(screen.getByRole('button', { name: 'Show current · 1' }));
  expect(screen.getByRole('cell', { name: 'Application 123' })).not.toBeNull();
});

it('titles the panel, keeps the method behind its ?, and picks a stage from the same boxes as Pipeline at a glance', () => {
  const people = [candidate, { ...candidate, candidate_id: 'screen-1', current_stage: 'SCREEN', offer_extended_at: null }];
  render(<PipelineEvidencePanel evidence={make(people)} initialStage={CanonicalStage.OFFER} />);
  expect(screen.getByRole('heading', { level: 3, name: 'Pipeline by stage' })).not.toBeNull();
  // The method is one ? on the header, not sentences on the panel.
  expect(screen.getByRole('button', { name: 'How the pipeline section counts' })).not.toBeNull();
  expect(screen.queryByText(/in a stage now and how many ever reached it/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'How this view is calculated' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'What upcoming interviews means' })).toBeNull();
  // No dropdown: the boxes are the stage picker, the picked one pressed.
  expect(screen.queryByRole('combobox')).toBeNull();
  const offer = screen.getByRole('button', { name: /^Offer: 1 current \/ 1 ever reached\..* List these applications$/ });
  expect(offer.getAttribute('aria-pressed')).toBe('true');
  const screenBox = screen.getByRole('button', { name: /^Recruiter screen: 1 current/ });
  expect(screenBox.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(screenBox);
  // In place: no drawer, the table now lists the stage picked.
  expect(mockOpenEvidence).not.toHaveBeenCalled();
  expect(screenBox.getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('cell', { name: 'Application screen-1' })).not.toBeNull();
  expect(screen.queryByRole('cell', { name: 'Application 123' })).toBeNull();
  // The cohort switch counts in its labels.
  expect(screen.getByRole('group', { name: 'Applications shown' }).textContent).toBe('Current · 1Stale · —Added in 7 days · 0Ever reached · 1');
});

it('does not mistake a historical hired_at value for an upcoming or actual start', () => {
  const accepted = { ...candidate, offer_accepted_at: new Date('2026-09-10'), hired_at: new Date('2026-10-01') };
  // The Openings & postings seat table reads Planned start from this evidence.
  const evidence = make([accepted]);
  expect(evidence.accepted).toHaveLength(1);
  expect(evidence.accepted[0].plannedStart).toBeNull();
  expect(evidence.upcomingStarts).toHaveLength(0);
});

it('uses the same next-stage PTR in Current and its drawer, including old conversion links', () => {
  const evidence = make([candidate]);
  evidence.stages[5].resolved = evidence.stages[5].current;
  evidence.stages[5].passed = 1;
  evidence.stages[5].transition = { destination: 'Accepted', observed: 0, resolved: 1, expected: null };
  const { unmount } = render(<PipelineCells evidence={evidence} metric="conversion" onSelect={jest.fn()} />);
  expect(screen.getByText('0%')).not.toBeNull();
  unmount();
  render(<PipelineEvidencePanel evidence={evidence} initialStage={CanonicalStage.OFFER} initialMetric="conversion" />);
  // The picked box shows the rate; the line adds who moved on.
  const line = screen.getByRole('button', { name: /^To Accepted: 0 of 1 moved on\. How this is worked out$/ });
  expect(line.textContent).toBe('To an accepted offer·0 of 1 moved on');
  expect(screen.queryByRole('button', { name: 'Pass-through' })).toBeNull();
  fireEvent.click(line);
  expect(lastRequest().title).toBe('Offer → Accepted · 0%');
});

it('shows current versus all observed applications without confusing that ratio with PTR', () => {
  const evidence = make([candidate, { ...candidate, candidate_id: 'past', disposition: CandidateDisposition.Rejected }]);
  render(<PipelineCells evidence={evidence} metric="current" onSelect={jest.fn()} />);
  expect(screen.getByRole('button', { name: 'Offer: 1 current / 2 ever reached. View applications' }).textContent).toContain('1/2');
});

it('colours each box by its own stage and keeps role coverage on the badge', () => {
  const health: PipelineHealth = { tone: 'danger', label: 'More pipeline needed', detail: 'Modelled' };
  const { container } = render(<PipelineCells evidence={make([candidate, { ...candidate, candidate_id: 'unmapped', current_stage: 'Custom', offer_extended_at: null }])} metric="current" onSelect={jest.fn()} health={health} />);
  const boxes = [...container.querySelectorAll('[data-pipeline-signal]')];
  expect(boxes).toHaveLength(7);
  // An empty Review is the break itself (owner report 2026-10-05: an empty
  // role showed Recruiter screen as its red box): it is judged by volume, and
  // the empty stages after it are not gaps. Here its rates cannot be judged,
  // so it is grey, and nothing after it is red. Offer holds someone whose
  // chance is not known; Unmapped is never judged.
  expect(boxes.map(box => box.getAttribute('data-pipeline-signal'))).toEqual(['neutral', 'neutral', 'neutral', 'neutral', 'neutral', 'neutral', 'neutral']);
  expect(screen.queryAllByRole('button', { name: /is a gap:/ })).toHaveLength(0);
  expect(boxes[5].className).toContain('bg-muted/50');
  // The role's red lives on the badge only.
  expect(screen.getByText('Role coverage · More pipeline needed').className).toContain('text-destructive');
});

it('colours a short stage orange by its volume, and its stale chip says who and why', () => {
  const evidence = make([candidate]);
  const offer = evidence.stages[5];
  offer.stale = offer.current;
  offer.volume = { projection: { active: 1, modeled: 1, feedbackModeled: 0, expectedAcceptances: 0.6, fillProbability: 0.6, arrivals: [] }, health: { tone: 'warning', label: 'Pipeline at risk', detail: '' }, needed: 1, perPerson: 0.6, greenAt: 3 };
  Object.assign(offer.current[0], { ageDays: 34, stageEnteredAt: new Date('2026-08-09T12:00:00Z'), stageBaseline: { medianDays: 6.3, sampleSize: 142, cohort: 'Operations & Logistics · S1 - I' } });
  evidence.staleRatio = 1.5;
  const onSelect = jest.fn();
  const { container } = render(<PipelineCells evidence={evidence} metric="current" onSelect={onSelect} roleTitle="Engineer" />);
  expect(container.querySelectorAll('[data-pipeline-signal]')[5].getAttribute('data-pipeline-signal')).toBe('warning');
  const chip = screen.getByRole('button', { name: '1 stale in Offer: see who and why' });
  expect(chip.textContent).toBe('1 stale');
  fireEvent.click(chip);
  const request = lastRequest();
  expect(request.title).toBe('Offer · 1 stale');
  expect(request.subtitle).toBe('Engineer');
  expect(request.sections[0]).toMatchObject({ label: 'Stale', shape: 'rule', measureHeader: 'Days in stage' });
  expect(request.sections[0].rows[0].reason).toBe('In Offer 34 days; usual 6.3 days (Operations & Logistics · S1 - I, 142 completed stays); flagged past 1.5× = 9.5 days');
  request.actions?.[0].onSelect();
  expect(onSelect).toHaveBeenCalledWith(CanonicalStage.OFFER);
});

it('opens exactly the stale applications from "N stale": one past the line with an interview booked is in the words, not the rows', () => {
  const evidence = make([candidate, { ...candidate, candidate_id: 'gh-app-124' }]);
  const offer = evidence.stages[5];
  const [stale, booked] = offer.current;
  for (const journey of [stale, booked]) Object.assign(journey, { ageDays: 34, stageEnteredAt: new Date('2026-08-09T12:00:00Z'), stageBaseline: { medianDays: 6.3, sampleSize: 142, cohort: 'Operations & Logistics · S1 - I' } });
  Object.assign(booked, { nextInterview: { at: new Date('2026-09-20T15:00:00Z'), stage: 'OFFER' } });
  offer.stale = [stale];
  evidence.staleRatio = 1.5;
  render(<PipelineCells evidence={evidence} metric="current" onSelect={jest.fn()} roleTitle="Engineer" />);
  fireEvent.click(screen.getByRole('button', { name: '1 stale in Offer: see who and why' }));
  const request = lastRequest();
  expect(request.title).toBe('Offer · 1 stale');
  expect(totalRows(request)).toBe(1);
  expect(request.sections[0].rows[0].candidateId).toBe(stale.candidate.candidate_id);
  expect(request.description).toContain('1 more is past that line but has an interview booked');
});

describe('the stage gap rule (owner decision 2026-10-05)', () => {
  const screenPeople = [{ ...candidate, current_stage: 'SCREEN', offer_extended_at: null }, { ...candidate, candidate_id: 'gh-app-200', current_stage: 'SCREEN', offer_extended_at: null }];
  const withExpected = (expected: number | null) => {
    const evidence = make(screenPeople);
    evidence.stages[1].transition!.projection = { expected, modeled: 2, total: 2, sourceModeled: 0, feedbackModeled: 0, estimates: [null, null] };
    return evidence;
  };

  it('marks an empty stage red with "gap · ≈x due" when fewer than 1 is expected from the stage before, and explains it', () => {
    const { container } = render(<PipelineCells evidence={withExpected(0.4)} metric="current" onSelect={jest.fn()} roleTitle="Engineer" />);
    expect(container.querySelectorAll('[data-pipeline-signal]')[2].getAttribute('data-pipeline-signal')).toBe('danger');
    const marker = screen.getByRole('button', { name: 'HM screen is a gap: empty, and about 0.4 expected from Recruiter screen. See why' });
    expect(marker.textContent).toBe('gap≈0.4 due');
    fireEvent.click(marker);
    const request = lastRequest();
    expect(request.title).toBe('HM screen · gap');
    expect(request.description).toBe('HM screen for Engineer is empty, and about 0.4 of the 2 people in Recruiter screen are expected to reach it. Fewer than 1 expected arrival makes an empty stage a gap.');
    expect(request.sections.map(section => [section.label, section.rows.length])).toEqual([['In Recruiter screen now', 2]]);
  });

  it('leaves the stage neutral when 1 or more is expected, or the expected figure is unknown', () => {
    const { container, unmount } = render(<PipelineCells evidence={withExpected(1.2)} metric="current" onSelect={jest.fn()} />);
    expect(container.querySelectorAll('[data-pipeline-signal]')[2].getAttribute('data-pipeline-signal')).toBe('neutral');
    unmount();
    const unknown = render(<PipelineCells evidence={withExpected(null)} metric="current" onSelect={jest.fn()} />);
    expect(unknown.container.querySelectorAll('[data-pipeline-signal]')[2].getAttribute('data-pipeline-signal')).toBe('neutral');
    expect(screen.queryByRole('button', { name: /^HM screen is a gap/ })).toBeNull();
  });

  it('marks no gaps on a role the pipeline is not assessed for (paused, nothing to fill)', () => {
    const { container } = render(<PipelineCells evidence={withExpected(0.4)} metric="current" onSelect={jest.fn()} assessGaps={false} />);
    expect([...container.querySelectorAll('[data-pipeline-signal]')].map(box => box.getAttribute('data-pipeline-signal'))).not.toContain('danger');
    expect(screen.queryByRole('button', { name: /is a gap:/ })).toBeNull();
  });
});

it('opens the upcoming interviews: who, when, which interview and how earlier interviews went', () => {
  const person = { ...candidate, candidate_id: 'gh-app-300', current_stage: 'SCREEN', offer_extended_at: null };
  mockEvents = [
    { event_id: 'slot', candidate_id: 'gh-app-300', req_id: 'one', event_type: EventType.INTERVIEW_SCHEDULED, to_stage: 'HM_SCREEN', event_at: new Date('2026-09-15T16:00:00Z'), metadata_json: JSON.stringify({ interview_name: 'Hiring manager chat', interviewer_ids: ['u1'] }) },
    { event_id: 'screened', candidate_id: 'gh-app-300', req_id: 'one', event_type: EventType.SCREEN_COMPLETED, to_stage: 'SCREEN', event_at: new Date('2026-09-03T15:00:00Z'), metadata_json: JSON.stringify({ interview_name: 'Recruiter screen', interviewer_ids: ['u2'] }) },
    { event_id: 'card', candidate_id: 'gh-app-300', req_id: 'one', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'SCREEN', event_at: new Date('2026-09-03T17:00:00Z'), metadata_json: JSON.stringify({ interviewer_id: 'u2', overall_recommendation: 'yes' }) },
  ] as Event[];
  const evidence = make([person], mockEvents);
  expect(evidence.stages[1].scheduled).toBe(1);
  render(<PipelineCells evidence={evidence} metric="current" onSelect={jest.fn()} roleTitle="Engineer" />);
  fireEvent.click(screen.getByRole('button', { name: '1 upcoming interview in Recruiter screen: see who, when and earlier scorecards' }));
  const request = lastRequest();
  expect(request.title).toBe('Recruiter screen · 1 upcoming interview');
  expect(request.sections).toHaveLength(1);
  const [row] = request.sections[0].rows;
  expect(request.sections[0].shape).toBe('upcomingInterview');
  expect(row.interview).toMatchObject({ stage: 'HM screen', kits: ['Hiring manager chat'], interviewers: ['Ana Lee'], status: 'Booked' });
  expect(row.earlierInterviews?.[0]).toMatchObject({ name: 'Recruiter screen', scorecards: [{ interviewer: 'J. Taylor', filed: true, recommendation: 'yes' }] });
});

it('shows how each application\'s interview rounds went, by the calendar\'s panel rule, in every source section', () => {
  const interviewed = { ...candidate, candidate_id: 'gh-app-400', current_stage: 'ONSITE', source: 'Referral', offer_extended_at: null };
  const waiting = { ...candidate, candidate_id: 'gh-app-401', current_stage: 'ONSITE', source: 'Agency', offer_extended_at: null };
  mockEvents = [
    { event_id: 'screened', candidate_id: 'gh-app-400', req_id: 'one', event_type: EventType.SCREEN_COMPLETED, to_stage: 'SCREEN', event_at: new Date('2026-09-03T15:00:00Z'), metadata_json: JSON.stringify({ interview_name: 'Recruiter screen', interviewer_ids: ['u2'] }) },
    { event_id: 'screen-card', candidate_id: 'gh-app-400', req_id: 'one', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'SCREEN', event_at: new Date('2026-09-03T17:00:00Z'), metadata_json: JSON.stringify({ interviewer_id: 'u2', overall_recommendation: 'yes' }) },
    { event_id: 'onsite', candidate_id: 'gh-app-400', req_id: 'one', event_type: EventType.INTERVIEW_COMPLETED, to_stage: 'ONSITE', event_at: new Date('2026-09-08T15:00:00Z'), metadata_json: JSON.stringify({ interview_name: 'Panel', interviewer_ids: ['u1', 'u2', 'rec-1'] }) },
    { event_id: 'card-1', candidate_id: 'gh-app-400', req_id: 'one', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'ONSITE', event_at: new Date('2026-09-08T18:00:00Z'), metadata_json: JSON.stringify({ interviewer_id: 'u2', overall_recommendation: 'no' }) },
    { event_id: 'card-2', candidate_id: 'gh-app-400', req_id: 'one', event_type: EventType.FEEDBACK_SUBMITTED, to_stage: 'ONSITE', event_at: new Date('2026-09-08T19:00:00Z'), metadata_json: JSON.stringify({ interviewer_id: 'u1', overall_recommendation: 'strong_yes' }) },
  ] as Event[];
  const evidence = make([interviewed, waiting], mockEvents);
  const { unmount } = render(<PipelineCells evidence={evidence} metric="current" onSelect={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'Onsite: 2 current / 2 ever reached. View applications' }));
  const request = lastRequest();
  // One column set for the whole drawer: the section with nobody interviewed yet shows it too.
  expect(request.sections.map(section => section.shape)).toEqual(['stageScorecards', 'stageScorecards']);
  const rows = request.sections.flatMap(section => section.rows);
  const rounds = rows.find(row => row.candidateId === 'gh-app-400')?.interviewRounds;
  // Rounds up to this stage, latest first; the panel in its own order, the card not in still owed.
  expect(rounds?.map(round => round.stage)).toEqual(['Onsite', 'Recruiter screen']);
  expect(rounds?.[0].panel.map(seat => `${seat.interviewer}:${seat.state}:${seat.recommendation ?? ''}`)).toEqual(['Ana Lee:vote:strong_yes', 'J. Taylor:vote:no', 'Rec One:owed:']);
  expect(rows.find(row => row.candidateId === 'gh-app-401')?.interviewRounds).toEqual([]);
  expect(request.note).toContain('one dot per scorecard due on each interview');
  unmount();
  // The landing's example keeps its plainer rows.
  mockOpenEvidence.mockClear();
  render(<CompactPresentationContext.Provider value><PipelineCells evidence={evidence} metric="current" onSelect={jest.fn()} /></CompactPresentationContext.Provider>);
  fireEvent.click(screen.getByRole('button', { name: /^Onsite: 2 current/ }));
  expect(lastRequest().sections.map(section => section.shape)).toEqual(['source', 'source']);
});

it('opens how the pass-through line was worked out, with every count opening its applications', () => {
  const at = (day: string) => new Date(`2026-09-${day}T12:00:00Z`);
  const person = (id: string, overrides: Partial<Candidate>) => ({ ...candidate, candidate_id: id, current_stage: 'SCREEN', offer_extended_at: null, ...overrides }) as Candidate;
  const people = [
    person('waiting', {}),
    person('passed', { current_stage: 'HM_SCREEN', stage_timestamps: { hm_screen_at: at('05') } }),
    person('rejected', { disposition: CandidateDisposition.Rejected, rejected_at: at('09') }),
  ];
  const events = people.map(item => ({ event_id: `screen-${item.candidate_id}`, candidate_id: item.candidate_id, req_id: 'one', event_type: EventType.STAGE_CHANGE, from_stage: 'APPLIED', to_stage: 'SCREEN', event_at: at('01'), metadata_json: null }) as Event);
  const evidence = make(people, events);
  render(<PipelineCells evidence={evidence} metric="current" onSelect={jest.fn()} roleTitle="Engineer" />);
  fireEvent.click(screen.getByRole('button', { name: /^Recruiter screen to HM screen: 50% observed\./ }));
  const request = lastRequest();
  expect(request.title).toBe('Recruiter screen → HM screen · 50%');
  expect(request.sections.map(section => [section.label, section.rows.length])).toEqual([
    ['Reached HM screen', 1], ['Exited before HM screen', 1], ['Still in Recruiter screen, not counted', 1], ['Chance of reaching HM screen', 1],
  ]);
  const summary = render(<>{request.summary}</>);
  expect(summary.getByText('1 of 2 resolved applications that entered Recruiter screen reached HM screen or a later stage = 50%. This role\'s own history.')).not.toBeNull();
});

it('explains that two scheduled candidates out of six does not establish four completed interviews', () => {
  const people = Array.from({ length: 6 }, (_, index) => ({ ...candidate, candidate_id: `active-${index}`, current_stage: 'SCREEN' }));
  const evidence = make(people);
  evidence.stages[1].scheduled = 2;
  evidence.stages[1].current.slice(0, 2).forEach(journey => { journey.nextInterview = { stage: CanonicalStage.HM_SCREEN, at: new Date('2026-09-15T12:00:00') }; });
  const { unmount } = render(<PipelineCells evidence={evidence} metric="current" onSelect={jest.fn()} />);
  expect(screen.getByText('2 upcoming')).not.toBeNull();
  expect(screen.queryByText('2 booked')).toBeNull();
  unmount();
  render(<PipelineEvidencePanel evidence={evidence} initialStage={CanonicalStage.SCREEN} />);
  // The picked box's upcoming mark opens who: 2 of the 6, and the others are not said to be ready. The line below does not repeat it.
  expect(screen.queryByText(/with an upcoming interview/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^2 upcoming interviews in Recruiter screen: see who/ }));
  const request = lastRequest();
  expect(request.description).toMatch(/^2 of 6 applications in Recruiter screen have a future interview recorded/);
  expect(request.note).toMatch(/The others in this stage have no future interview recorded, which does not mean they are ready to move on/);
  expect(request.sections[0].rows).toHaveLength(2);
});

it('shows fractional next-stage yield, colors actual PTRs and avoids repeating the model caveat', () => {
  const people = Array.from({ length: 7 }, (_, index) => ({ ...candidate, candidate_id: `final-${index}`, current_stage: 'FINAL' }));
  const evidence = make(people);
  evidence.stages[4].transition = { destination: 'Offer', observed: 1, resolved: 4, expected: { rate: 0.4, passed: 39, total: 98, cohort: 'company', feedback: false, key: '["company"]' }, benchmark: { target: 0.5, minimum: 0.3 } };
  const { container, unmount } = render(<PipelineCells evidence={evidence} metric="current" health={{ tone: 'warning', label: 'Pipeline at risk', detail: 'Model assumptions' }} onSelect={jest.fn()} />);
  expect(screen.getByText('≈1.75')).not.toBeNull();
  expect(container.querySelectorAll('[data-ptr-health]')[4].getAttribute('data-ptr-health')).toBe('danger');
  expect(screen.queryByText(/model estimate, not validated/i)).toBeNull();
  unmount();
  render(<PipelineEvidencePanel evidence={evidence} initialStage={CanonicalStage.FINAL} />);
  // One line for the next stage, with only what the picked box does not show: who moved on and other roles. The coloured rate and ≈ figure stay in the box.
  const line = screen.getByRole('button', { name: /^To Offer: 1 of 4 moved on, other roles 40%\./ });
  expect(line.textContent).toBe('To Offer·1 of 4 moved on·other roles 40%');
  expect(line.querySelector('[data-ptr-health]')).toBeNull();
  fireEvent.click(line);
  const summary = render(<>{lastRequest().summary}</>);
  // The per-role facts the old disclosure printed live in the drawer the line opens.
  expect(summary.getByText(/^≈1\.75 expected at Offer: 7 here × 25%\.$/)).not.toBeNull();
  expect(summary.getByText(/^Red: 25% is below the 30% minimum/)).not.toBeNull();
  expect(summary.getByText(/^Other roles: 40%\. All other roles in the workspace, 39 of 98 completed applications reached Offer or a later stage/)).not.toBeNull();
});

it('puts the source-mix chart and the cohort switch at the top of the stage drawer', () => {
  const people = [
    { ...candidate, source: 'Sourced' },
    { ...candidate, candidate_id: 'gh-app-124', ats_candidate_id: '457', source: 'Referral' },
    { ...candidate, candidate_id: 'gh-app-126', ats_candidate_id: '459', source: 'Referral' },
  ];
  render(<PipelineCells evidence={make(people)} metric="current" onSelect={jest.fn()} roleTitle="Engineer" />);
  fireEvent.click(screen.getByRole('button', { name: 'Offer: 3 current / 3 ever reached. View applications' }));
  const request = lastRequest();
  expect(request.summary).toBeTruthy();
  const { getByRole, getAllByRole } = render(<>{request.summary}</>);
  // The same bars the old popover drew, one per recorded source, biggest first.
  const bars = getAllByRole('button', { name: /applications, \d+%\. View Greenhouse links$/ });
  expect(bars.map(bar => bar.getAttribute('aria-label'))).toEqual([
    'Referral: 2 applications, 67%. View Greenhouse links',
    'Sourced: 1 applications, 33%. View Greenhouse links',
  ]);
  // Switching the cohort re-opens the drawer over the other rows.
  mockOpenEvidence.mockClear();
  fireEvent.click(getByRole('button', { name: 'Ever reached · 3' }));
  expect(lastRequest().title).toBe('Offer · 3 ever reached');
});

it('titles the landing\'s rate drawer with what the line shows: no rate when only other roles\' history has one', () => {
  const evidence = make([candidate]);
  const estimate = { passed: 48, total: 49, rate: 0.98, cohort: 'Org', feedback: false, key: 'org' };
  // Final → Offer: nobody on this role has left Final, so the only rate is another roles' estimate.
  evidence.stages[4].transition = { destination: 'Offer', observed: 0, resolved: 0, expected: estimate };
  // Offer → accepted: this role's own history.
  evidence.stages[5].transition = { destination: 'Accepted', observed: 1, resolved: 2, expected: null };
  render(<CompactPresentationContext.Provider value><PipelineCells evidence={evidence} metric="current" onSelect={jest.fn()} roleTitle="Engineer" /></CompactPresentationContext.Provider>);
  const final = screen.getByRole('button', { name: /^Final to Offer: no rate on this role yet/ });
  expect(final.textContent).not.toContain('98%');
  fireEvent.click(final);
  expect(lastRequest().title).toBe('Final → Offer · no rate on this role yet');
  fireEvent.click(screen.getByRole('button', { name: /^Offer to Accepted: 50% moved on/ }));
  expect(lastRequest(1).title).toBe('Offer → Accepted · 50%');
});

it('labels an estimated rate as expected in the app\'s drawer title', () => {
  const evidence = make([candidate]);
  evidence.stages[4].transition = { destination: 'Offer', observed: 0, resolved: 0, expected: { passed: 48, total: 49, rate: 0.98, cohort: 'Org', feedback: false, key: 'org' } };
  render(<PipelineCells evidence={evidence} metric="current" onSelect={jest.fn()} roleTitle="Engineer" />);
  fireEvent.click(screen.getByRole('button', { name: /^Final to Offer: 98% expected/ }));
  expect(lastRequest().title).toBe('Final → Offer · 98% expected');
});

it('draws a stage with no rate as a bare connector, and names the hand-over to an accepted offer once', () => {
  const evidence = make([candidate]);
  evidence.stages[0].transition = { destination: 'Recruiter screen', observed: 0, resolved: 0, expected: null };
  const { container } = render(<PipelineCells evidence={evidence} metric="current" onSelect={jest.fn()} />);
  const review = container.querySelectorAll('[data-ptr-health]')[0];
  // No rate: no dash printed on the line, but the reader still hears why.
  expect(review.textContent).not.toContain('—');
  expect(review.textContent).toContain('No pass-through rate yet.');
  // The Offer box is labelled with where it leads; no row repeats "Accepted" under it.
  expect(screen.getByText('Offer → accepted')).not.toBeNull();
  expect(screen.queryByText('Accepted', { exact: true })).toBeNull();
});

it('keeps unassessed coverage out of the row and badges an assessed one', () => {
  const { unmount } = render(<PipelineCells evidence={make([candidate])} metric="current" onSelect={jest.fn()} health={{ tone: 'neutral', label: 'Needs evidence', detail: 'Not enough evidence' }} />);
  expect(screen.getByText(/Role coverage · Needs evidence/).className).toContain('sr-only');
  unmount();
  render(<PipelineCells evidence={make([candidate])} metric="current" onSelect={jest.fn()} health={{ tone: 'danger', label: 'More pipeline needed', detail: 'Modelled' }} />);
  expect(screen.getByText('Role coverage · More pipeline needed').className).toContain('text-destructive');
});

it('lists every stage at once from All stages: each application once, with its stage, and counts that match the rows', () => {
  const screened = { ...candidate, candidate_id: 'gh-app-200', current_stage: 'SCREEN', offer_extended_at: null };
  // One application reached Screen and then Offer: it is one application ever reached, not two.
  const moved = { ...candidate, candidate_id: 'gh-app-300', current_stage: 'OFFER' };
  const events = [{ event_id: 'e1', candidate_id: 'gh-app-300', req_id: 'one', event_type: EventType.STAGE_CHANGE, from_stage: 'APPLIED', to_stage: 'SCREEN', event_at: new Date('2026-08-20') }] as Event[];
  // An application in a stage no mapping covers: listed as Unmapped, as its box names it.
  const unmapped = { ...candidate, candidate_id: 'gh-app-400', current_stage: 'Custom', offer_extended_at: null };
  render(<PipelineEvidencePanel evidence={make([candidate, screened, moved, unmapped], events)} initialStage="all" />);
  expect(screen.getByRole('button', { name: /^All stages: 4 current/, pressed: true })).not.toBeNull();
  expect(within(screen.getByRole('row', { name: /400/ })).getByText('Unmapped')).not.toBeNull();
  // No single box is picked while every stage is listed.
  expect(screen.queryAllByRole('button', { pressed: true }).filter(button => button.closest('[data-stage-picker]'))).toHaveLength(1);
  const table = screen.getByRole('table', { name: 'Applications on this role' });
  expect(within(table).getByRole('columnheader', { name: /^Stage/ })).not.toBeNull();
  expect(within(table).getAllByRole('row').slice(1)).toHaveLength(4);
  // Ever reached counts each application once, whichever stages it reached: the count is the table's rows.
  fireEvent.click(screen.getByRole('button', { name: /^Ever reached · / }));
  const ever = screen.getByRole('button', { name: /^Ever reached · /, pressed: true }).textContent?.replace('Ever reached · ', '');
  expect(within(screen.getByRole('table', { name: 'Applications on this role' })).getAllByRole('row').slice(1)).toHaveLength(Number(ever));
  // A box picks its stage again.
  fireEvent.click(screen.getByRole('button', { name: /^Recruiter screen: 1 current/ }));
  expect(screen.getByRole('button', { name: /^All stages:/, pressed: false })).not.toBeNull();
  expect(screen.getByRole('table', { name: 'Applications in this stage' })).not.toBeNull();
});

it('puts each row\'s stage under its application in a side panel too narrow for a Stage column, and sorts by it there', () => {
  const width = jest.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(640);
  const screened = { ...candidate, candidate_id: 'gh-app-200', current_stage: 'SCREEN', offer_extended_at: null };
  render(<PipelineEvidencePanel evidence={make([candidate, screened])} initialStage="all" />);
  const table = screen.getByRole('table', { name: 'Applications on this role' });
  expect(within(table).queryByRole('columnheader', { name: /^Stage/ })).toBeNull();
  expect(within(table).getByRole('columnheader', { name: /^Candidate · stage/ })).not.toBeNull();
  expect(within(screen.getByRole('row', { name: /200/ })).getByText('Recruiter screen')).not.toBeNull();
  expect(within(screen.getByRole('row', { name: /123/ })).getByText(/^Offer · first extended \d+ days ago$/)).not.toBeNull();
  width.mockRestore();
});

it('reads All stages\' stale as "—" when no timing is known, "0+" when some is, and opens who cannot be judged from "timing known for N of M"', () => {
  // Neither application has a verified stage-entry date: none of the role's timing can be judged.
  const people = [candidate, { ...candidate, candidate_id: 'gh-app-200' }];
  const { unmount } = render(<PipelineEvidencePanel evidence={make(people)} initialStage="all" />);
  fireEvent.click(screen.getByRole('button', { name: 'Stale · —' }));
  expect(screen.getByText('Entry dates on this role are not verified yet, so no one can be judged stale.')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Timing known for 0 of 2/ }));
  expect(lastRequest().title).toBe('Timing known for 0 of 2');
  expect(totalRows(lastRequest())).toBe(2);
  expect(lastRequest().sections.map(section => section.label)).toEqual(['Offer · entry date not verified']);
  unmount();
  // One of the two judged and not stale: at least none, so "0+", and the empty table says how much is known.
  const evidence = make(people);
  evidence.stages[5].assessed = 1;
  render(<PipelineEvidencePanel evidence={evidence} initialStage="all" />);
  fireEvent.click(screen.getByRole('button', { name: 'Stale · 0+' }));
  expect(screen.getByText('No one is waiting longer than usual among the 1 of 2 whose timing is known.')).not.toBeNull();
});

it('holds the roster\'s height across a switch only when scrolled with too little below, so a shorter list never pulls the controls from under the pointer', () => {
  const height = jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(480);
  const { container } = render(<PipelineEvidencePanel evidence={make([candidate])} initialStage={CanonicalStage.OFFER} />);
  const roster = () => container.querySelector('[data-roster-top]') as HTMLElement;
  // Not scrolled: nothing to clamp, nothing held.
  fireEvent.click(screen.getByRole('button', { name: /^Stale/ }));
  expect(roster().style.minHeight).toBe('');
  // Scrolled to the end of the page: the roster keeps its height through a cohort or a stage change.
  const scrollY = window.scrollY;
  Object.defineProperty(window, 'scrollY', { value: 200, configurable: true, writable: true });
  fireEvent.click(screen.getByRole('button', { name: /^Current/ }));
  expect(roster().style.minHeight).toBe('480px');
  fireEvent.click(screen.getByRole('button', { name: /^All stages:/ }));
  expect(roster().style.minHeight).toBe('480px');
  Object.defineProperty(window, 'scrollY', { value: scrollY, configurable: true, writable: true });
  height.mockRestore();
});

it('leaves the Role coverage badge to the page header when it carries the On-track status', () => {
  const { rerender } = render(<PipelineEvidencePanel evidence={make([candidate])} initialStage={CanonicalStage.OFFER} health={{ tone: 'danger', label: 'More pipeline needed', detail: '' } as PipelineHealth} />);
  const shown = () => screen.queryAllByText(/^Role coverage · /).filter(element => !element.closest('.sr-only'));
  expect(shown()).toHaveLength(1);
  rerender(<PipelineEvidencePanel evidence={make([candidate])} initialStage={CanonicalStage.OFFER} health={{ tone: 'danger', label: 'More pipeline needed', detail: '' } as PipelineHealth} coverageInHeader />);
  expect(shown()).toHaveLength(0);
});

it('says why the table is empty in a sentence per cohort, with the way back to who is in the stage', () => {
  render(<PipelineEvidencePanel evidence={make([candidate])} initialStage={CanonicalStage.OFFER} initialMetric="recent" />);
  expect(screen.getByText('No one added to Offer in the last 7 days.')).not.toBeNull();
  expect(screen.getByRole('button', { name: 'Show current · 1' })).not.toBeNull();
});

it('opens the Pipeline tab on the first stage with applications in it now, else Review', () => {
  expect(defaultPipelineStage(make([candidate]))).toBe(CanonicalStage.OFFER);
  expect(defaultPipelineStage(make([]))).toBe(CanonicalStage.APPLIED);
  render(<PipelineEvidencePanel evidence={make([candidate])} />);
  expect(screen.getByRole('button', { name: /^Offer: 1 current/, pressed: true })).not.toBeNull();
  expect(screen.getByRole('cell', { name: 'Application 123' })).not.toBeNull();
});

it('keeps the table still across the cohort switch: nothing between them depends on the cohort', () => {
  const people = [candidate, { ...candidate, candidate_id: 'gone', disposition: CandidateDisposition.Rejected }];
  const { container } = render(<PipelineEvidencePanel evidence={make(people)} initialStage={CanonicalStage.OFFER} />);
  const between = () => {
    const roster = container.querySelector('[data-roster-top]') as HTMLElement;
    const group = screen.getByRole('group', { name: 'Applications shown' });
    let text = '';
    for (let node = group.nextElementSibling; node && node !== roster; node = node.nextElementSibling) text += node.textContent;
    return text;
  };
  const first = between();
  for (const name of [/^Stale/, /^Added in 7 days/, /^Ever reached/, /^Current/]) {
    fireEvent.click(screen.getByRole('button', { name }));
    expect(between()).toBe(first);
  }
});

it('opens Pipeline strength as a figure: the applications it is made from, with arrivals and the fill chance in its summary', () => {
  const evidence = make([candidate]);
  evidence.projection = { active: 1, modeled: 1, feedbackModeled: 0, sourceModeled: 1, expectedAcceptances: 1.06, fillProbability: 0.42, arrivals: [{ stage: CanonicalStage.OFFER, expected: 0.3, modeled: 1, eligible: 1 }] };
  render(<PipelineEvidencePanel evidence={evidence} initialStage={CanonicalStage.OFFER} roleTitle="Engineer" />);
  expect(screen.queryByText(/uncalibrated planning estimate/)).toBeNull();
  expect(screen.getByRole('button', { name: 'How pipeline strength is estimated' })).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Pipeline strength: about 1\.1 potential acceptances/ }));
  const request = lastRequest();
  expect(request.title).toBe('Pipeline strength · ≈1.1 potential acceptances');
  expect(request.description).toMatch(/^1 of 1 active application for Engineer modeled/);
  expect(totalRows(request)).toBe(1);
  const summary = render(<>{request.summary}</>);
  expect(summary.getByText(/Chance of enough accepted offers for the remaining openings: 42%, an uncalibrated planning estimate\./)).not.toBeNull();
  expect(summary.getByText(/^Offer: ≈0\.3 more expected to arrive/)).not.toBeNull();
});

describe("a role's own labelled cells (the role page and the Open req status drawer)", () => {
  const sevenInFinal = () => {
    const evidence = make(Array.from({ length: 7 }, (_, index) => ({ ...candidate, candidate_id: `final-${index}`, current_stage: 'FINAL' })));
    evidence.stages[4].transition = { destination: 'Offer', observed: 0, resolved: 0, expected: { passed: 48, total: 192, rate: 0.25, cohort: 'Org', feedback: false, key: 'org' } };
    return evidence;
  };

  it('writes the ≈ figure at one decimal and a rate from other roles in words; unlabelled cells keep theirs', () => {
    const { unmount } = render(<PipelineCells evidence={sevenInFinal()} metric="current" onSelect={jest.fn()} labelled />);
    expect(screen.getByText('≈1.8')).not.toBeNull();
    expect(screen.queryByText('≈1.75')).toBeNull();
    expect(screen.getByText('other roles')).not.toBeNull();
    expect(screen.queryByText('Exp')).toBeNull();
    // The words a screen reader gets keep the outlook's own figure.
    expect(screen.getByRole('button', { name: /About 1\.75 expected to reach Offer/ })).not.toBeNull();
    unmount();
    render(<PipelineCells evidence={sevenInFinal()} metric="current" onSelect={jest.fn()} />);
    expect(screen.getByText('≈1.75')).not.toBeNull();
    expect(screen.getByText('Exp')).not.toBeNull();
  });

  const gapAfter = (expected: number) => {
    const evidence = make([{ ...candidate, current_stage: 'SCREEN', offer_extended_at: null }, { ...candidate, candidate_id: 'gh-app-200', current_stage: 'SCREEN', offer_extended_at: null }]);
    evidence.stages[1].transition!.projection = { expected, modeled: 2, total: 2, sourceModeled: 0, feedbackModeled: 0, estimates: [null, null] };
    return evidence;
  };

  it('reads a gap as one line at one decimal, and never rounds a figure under 1 up to 1', () => {
    const { unmount } = render(<PipelineCells evidence={gapAfter(0.18)} metric="current" onSelect={jest.fn()} labelled />);
    expect(screen.getByRole('button', { name: /^HM screen is a gap: empty, and about 0\.18 expected/ }).textContent).toBe('gap · ≈0.2 due');
    unmount();
    render(<PipelineCells evidence={gapAfter(0.97)} metric="current" onSelect={jest.fn()} labelled />);
    expect(screen.getByRole('button', { name: /^HM screen is a gap/ }).textContent).toBe('gap · <1 due');
  });

  it("keeps the landing's compact gap to the word alone, even when labelled", () => {
    render(<CompactPresentationContext.Provider value><PipelineCells evidence={gapAfter(0.18)} metric="current" onSelect={jest.fn()} labelled /></CompactPresentationContext.Provider>);
    expect(screen.getByRole('button', { name: /^HM screen is a gap/ }).textContent).toBe('gap');
  });

  it('keeps the coverage badge for screen readers only once the panel header shows it', () => {
    const health: PipelineHealth = { tone: 'danger', label: 'More pipeline needed', detail: 'Modelled' };
    const { unmount } = render(<PipelineCells evidence={make([candidate])} metric="current" onSelect={jest.fn()} health={health} labelled coverageShown />);
    expect(screen.getByText('Role coverage · More pipeline needed').closest('p')?.className).toContain('sr-only');
    unmount();
    // The header's badge is the same badge, with the same figure on hover.
    const { container } = render(<PipelineCoverageBadge health={health} />);
    expect(screen.getByText('Role coverage · More pipeline needed').className).toContain('text-destructive');
    expect(container.firstElementChild?.getAttribute('title')).toBe('Modelled');
  });

  it('draws no header badge for unassessed coverage or a role without one', () => {
    const { container, rerender } = render(<PipelineCoverageBadge health={{ tone: 'neutral', label: 'Needs evidence', detail: '' }} />);
    expect(container.textContent).toBe('');
    rerender(<PipelineCoverageBadge health={undefined} />);
    expect(container.textContent).toBe('');
  });
});
