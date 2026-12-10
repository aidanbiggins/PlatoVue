// The Pipeline health pass-rate drawer dates its rows by the move the rate is
// about: entering the stage, and entering the next one. It used to date both
// sections by the applied date, which says nothing about offer timing.

import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { EvidenceProvider } from '../evidence';
import { stageEntryDates, usePipelineHealthEvidence } from '../pipelineHealthEvidence';
import { DEFAULT_CONFIG } from '../../../types/config';
import { CanonicalStage, EventType } from '../../../types/entities';
import type { Candidate, Event, Requisition } from '../../../types/entities';
import type { StagePerformance } from '../../../types/pipelineTypes';

jest.mock('../../../hooks/useDashboardContext', () => ({ useDashboard: jest.fn() }));
jest.mock('../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => value, isMasked: false }),
  useDataMasking: () => ({ isMasked: false, toggleMasking: () => {}, mask: (value: string) => value }),
}));
const { useDashboard } = require('../../../hooks/useDashboardContext');

const DAY = 24 * 60 * 60 * 1000;
const APPLIED = new Date(2026, 8, 1);
const ENTERED_OFFER = new Date(2026, 9, 9);
const HIRED = new Date(2026, 9, 20);
const ENTERED_SCREEN = new Date(2026, 8, 5);
const ENTERED_HM = new Date(2026, 8, 12);

const reqs = [
  { req_id: 'r1', req_number: 'JR1', req_title: 'Staff Engineer', recruiter_id: 'u1', hiring_manager_id: 'u2', status: 'Open', opened_at: APPLIED, closed_at: null },
] as unknown as Requisition[];

const candidates = [
  { candidate_id: 'c1', req_id: 'r1', current_stage: 'OFFER', disposition: 'Active', applied_at: APPLIED, offer_extended_at: ENTERED_OFFER },
  { candidate_id: 'c2', req_id: 'r1', current_stage: 'HIRED', disposition: 'Hired', applied_at: APPLIED, offer_extended_at: new Date(ENTERED_OFFER.getTime() - 3 * DAY), hired_at: HIRED },
  { candidate_id: 'c3', req_id: 'r1', current_stage: 'HM_SCREEN', disposition: 'Active', applied_at: APPLIED },
] as unknown as Candidate[];

const event = (id: string, candidate_id: string, to_stage: string, at: Date): Event => ({
  event_id: id, candidate_id, req_id: 'r1', event_type: EventType.STAGE_CHANGE, from_stage: null, to_stage, actor_user_id: 'u1', event_at: at, metadata_json: null,
});
const events = [
  event('e1', 'c3', 'SCREEN', ENTERED_SCREEN),
  event('e2', 'c3', 'HM_SCREEN', ENTERED_HM),
];

const candidateById = new Map(candidates.map(c => [c.candidate_id, c]));

describe('stageEntryDates', () => {
  it('dates Offer by the offer date and Hired by the hire date, never by the applied date', () => {
    const offerAt = stageEntryDates(['c1', 'c2'], CanonicalStage.OFFER, candidateById, events, DEFAULT_CONFIG.stageMapping);
    expect(offerAt(candidateById.get('c1')!)).toEqual(ENTERED_OFFER);
    const hiredAt = stageEntryDates(['c2'], CanonicalStage.HIRED, candidateById, events, DEFAULT_CONFIG.stageMapping);
    expect(hiredAt(candidateById.get('c2')!)).toEqual(HIRED);
  });

  it('dates an interview stage by the first event into it, and unknown when there is none', () => {
    const screenAt = stageEntryDates(['c3', 'c1'], CanonicalStage.SCREEN, candidateById, events, DEFAULT_CONFIG.stageMapping);
    expect(screenAt(candidateById.get('c3')!)).toEqual(ENTERED_SCREEN);
    expect(screenAt(candidateById.get('c1')!)).toBeNull();
    const hmAt = stageEntryDates(['c3'], CanonicalStage.HM_SCREEN, candidateById, events, DEFAULT_CONFIG.stageMapping);
    expect(hmAt(candidateById.get('c3')!)).toEqual(ENTERED_HM);
  });
});

function Harness({ stage }: { stage: StagePerformance }) {
  const { openPassRate } = usePipelineHealthEvidence(null);
  return <button type="button" onClick={() => openPassRate(stage)}>open</button>;
}

const offerStage: StagePerformance = {
  stage: CanonicalStage.OFFER,
  stageName: 'Offer',
  targetDays: 5,
  maxDays: 10,
  actualMedianDays: 3,
  actualP25Days: null,
  actualP75Days: null,
  durationVariance: null,
  durationStatus: 'ahead',
  durationSampleSize: 2,
  targetPassRate: 0.8,
  minPassRate: 0.6,
  actualPassRate: 0.5,
  passRateVariance: null,
  passRateStatus: 'critical',
  passRateSampleSize: 2,
  candidatesEntered: 2,
  candidatesPassed: 1,
  candidatesRejected: 0,
  candidatesWithdrawn: 0,
  insights: [],
  primaryBlocker: null,
  enteredIds: ['c1', 'c2'],
  passedIds: ['c2'],
  // c1's offer is still out; nobody declined or closed.
  pendingOfferIds: ['c1'],
  declinedOfferIds: [],
  closedOfferIds: [],
  candidatesDecided: 1,
};

describe('Offer · pass rate drawer', () => {
  it('opens the rows the accept rate was counted from: accepted and declined, with pending and closed offers apart', () => {
    useDashboard.mockReturnValue({
      state: { dataStore: { requisitions: reqs, candidates, events, users: [], config: DEFAULT_CONFIG }, filters: { dateRange: { startDate: APPLIED, endDate: HIRED } } },
    });
    render(<EvidenceProvider><Harness stage={offerStage} /></EvidenceProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    const drawer = screen.getByRole('dialog', { name: 'Offer · pass rate' });
    // Accepted over decided: 1 of 1. The pending offer is listed apart, not in the rate.
    expect(within(drawer).getByText('Accepted (1)')).toBeTruthy();
    expect(within(drawer).getByText('Declined (0)')).toBeTruthy();
    expect(within(drawer).getByText('Pending, not in the rate (1)')).toBeTruthy();
    expect(within(drawer).queryByText(/Entered Offer/)).toBeNull();
    // Every offer row is dated by the offer.
    expect(within(drawer).getAllByText('Offer extended on').length).toBeGreaterThan(0);
  });
});
