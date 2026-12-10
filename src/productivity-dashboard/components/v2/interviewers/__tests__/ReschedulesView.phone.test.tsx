/**
 * Reschedules on a phone: the tiles lead, and what the counts can see (since
 * when moves and rebookings are tracked, and what falls before that) is one
 * line directly under them, not a notice above. The five groupings are one
 * picker. The full tracking note still rides in every drawer.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ReschedulesView } from '../ReschedulesView';
import { computeInterviewerLoad } from '../../../../services/interviewerLoadService';
import { EventType, RequisitionStatus, type Event, type Requisition, type User } from '../../../../types';
import type { EvidenceRequest } from '../../../../types/evidence';

const opened: EvidenceRequest[] = [];
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: (r: EvidenceRequest) => opened.push(r) }) }));
jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: () => true, default: () => true }));

const NOW = new Date(2026, 9, 7, 12);
const at = (month: number, day: number, hour: number) => new Date(2026, month - 1, day, hour);
const REQS = [{ req_id: 'REQ-1', req_title: 'Platform Engineer', function: 'Engineering', status: RequisitionStatus.Open, hiring_manager_id: 'gh-hm-9', recruiter_id: 'gh-recruiter-7', opened_at: new Date('2026-01-01') } as unknown as Requisition];
const USERS = [
  { user_id: 'gh-recruiter-50', name: 'Coordinator One' },
  { user_id: 'gh-hm-1', name: 'Interviewer One' },
] as unknown as User[];

let n = 0;
const held = (start: Date, moves = 0): Event => {
  n += 1;
  return {
    event_id: `gh-evt-${n}-int-${n}`, candidate_id: `gh-app-${n}`, req_id: 'REQ-1', event_type: EventType.INTERVIEW_COMPLETED,
    from_stage: null, to_stage: 'ONSITE', actor_user_id: 'gh-recruiter-50', event_at: start,
    metadata_json: JSON.stringify({
      interview_name: 'Onsite Panel', gh_interview_id: 602, interviewer_ids: ['gh-hm-1'], started_at: start.toISOString(),
      ended_at: new Date(start.getTime() + 3600000).toISOString(), duration_min: 60, reschedule_count: moves,
    }),
  } as Event;
};
const report = () => computeInterviewerLoad({
  requisitions: REQS, candidates: [], users: USERS, now: NOW,
  events: [held(at(9, 2, 10)), held(at(9, 29, 10), 2), held(at(9, 29, 14)), held(at(10, 1, 9))],
  filters: { dateRange: { startDate: at(8, 25, 0), endDate: NOW } } as never,
});

beforeAll(() => {
  (Element.prototype as unknown as { scrollIntoView: () => void }).scrollIntoView = () => {};
});

it('puts the tracking line directly under the tiles, not a notice above them', () => {
  render(<ReschedulesView report={report()} mask={v => v} />);
  expect(screen.queryByText(/^Moves are tracked since/)).toBeNull();
  const line = screen.getByText(/^Moves tracked since Sep 10, 2026; rebookings/);
  const rate = screen.getByRole('button', { name: /^Reschedule rate:/ });
  // After the tiles.
  expect(rate.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // The full note still rides in the drawer the rate opens.
  fireEvent.click(rate);
  expect(opened.pop()!.note).toMatch(/^Moves are tracked since Sep 10, 2026/);
});

it('groups by one picker on a phone', () => {
  render(<ReschedulesView report={report()} mask={v => v} />);
  expect(screen.queryByRole('group', { name: 'Group reschedules by' })).toBeNull();
  fireEvent.click(screen.getByRole('combobox', { name: 'Group reschedules by' }));
  fireEvent.click(screen.getByRole('option', { name: 'Interview' }));
  expect(screen.getByRole('combobox', { name: 'Group reschedules by' }).textContent).toContain('Interview');
});
