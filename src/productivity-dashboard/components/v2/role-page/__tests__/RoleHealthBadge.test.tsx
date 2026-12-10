/**
 * The role's health badge: nothing for a healthy role; stalled, zombie or at
 * risk by reqHealthService's rules, opening the role's rows with the day
 * counts beside their dates.
 */
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { format, subDays } from 'date-fns';
import { RoleHealthBadge, roleHealthRequest } from '../RoleHealthBadge';
import { assessReqHealth } from '../../../../services/reqHealthService';
import { evidenceLookup } from '../../../../services/evidenceRows';
import { reqHealthSettingsFor } from '../../../../types/dataHygieneTypes';
import { CandidateDisposition, EventType, RequisitionStatus, type Candidate, type Event, type Requisition } from '../../../../types/entities';

const mockOpenEvidence = jest.fn();
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: mockOpenEvidence, closeEvidence: jest.fn() }) }));

const today = new Date(2026, 10, 2, 12);
const role = (opened: Date): Requisition => ({
  req_id: 'gh-job-1', req_number: 'JR1', req_title: 'Field Technician', status: RequisitionStatus.Open, opened_at: opened,
  recruiter_id: 'gh-recruiter-1', hiring_manager_id: 'gh-hm-1', raw_data: {},
} as unknown as Requisition);
const person = (id: string, extra: Partial<Candidate> = {}): Candidate => ({
  candidate_id: id, req_id: 'gh-job-1', disposition: CandidateDisposition.Active, current_stage: 'SCREEN',
  applied_at: subDays(today, 60), current_stage_entered_at: subDays(today, 40), ...extra,
} as unknown as Candidate);
const moved = (at: Date): Event => ({
  event_id: `e-${at.getTime()}`, candidate_id: 'gh-app-1', req_id: 'gh-job-1', event_type: EventType.STAGE_CHANGE,
  from_stage: 'APPLIED', to_stage: 'SCREEN', actor_user_id: null, event_at: at, metadata_json: null,
} as unknown as Event);

function setup(req: Requisition, candidates: Candidate[], events: Event[]) {
  const settings = reqHealthSettingsFor(14);
  const assessment = assessReqHealth(req, candidates, events, settings, today);
  const lookup = evidenceLookup([req], []);
  return { assessment, props: { req, assessment, candidates, lookup, settings } };
}

beforeEach(() => { mockOpenEvidence.mockReset(); });

it('shows nothing for an active role', () => {
  const { props } = setup(role(subDays(today, 30)), [person('gh-app-1')], [moved(subDays(today, 2))]);
  expect(props.assessment.status).toBe('ACTIVE');
  const { container } = render(<RoleHealthBadge {...props} />);
  expect(container.textContent).toBe('');
  expect(roleHealthRequest(props)).toBeNull();
});

it('calls a role with no candidate activity for 20 days stalled, and opens the candidates still in play with the dates', () => {
  const last = subDays(today, 20);
  const opened = subDays(today, 70);
  const { props } = setup(role(opened), [person('gh-app-1', { current_stage_entered_at: last }), person('gh-app-2', { disposition: CandidateDisposition.Rejected, current_stage_entered_at: last })], [moved(last)]);
  render(<RoleHealthBadge {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Health: Stalled. See why' }));
  const request = mockOpenEvidence.mock.calls[0][0];
  expect(request.title).toBe('Field Technician · Stalled');
  expect(request.description).toBe(`Stalled: no candidate activity for 14–29 days. Open 70 days, since ${format(opened, 'MMM d, yyyy')}. Last candidate activity ${format(last, 'MMM d, yyyy')}, 20 days ago.`);
  // The rejected candidate is out of play.
  expect(request.sections.map((s: { key: string; rows: unknown[] }) => [s.key, s.rows.length])).toEqual([['active', 1]]);
  expect(request.sections[0].dateHeader).toBe('In stage since');
});

it('calls a role quiet for 30 days or more a zombie', () => {
  const last = subDays(today, 45);
  const { props } = setup(role(subDays(today, 90)), [person('gh-app-1', { current_stage_entered_at: last })], [moved(last)]);
  render(<RoleHealthBadge {...props} />);
  expect(screen.getByRole('button', { name: 'Health: Zombie. See why' })).toBeTruthy();
});

it('calls a role open 120 days or more with fewer than 5 candidates at risk, and lists every candidate the rule counted', () => {
  const recent = subDays(today, 3);
  const { props } = setup(role(subDays(today, 130)), [
    person('gh-app-1', { current_stage_entered_at: recent }),
    person('gh-app-2', { disposition: CandidateDisposition.Withdrawn, current_stage_entered_at: recent }),
  ], [moved(recent)]);
  render(<RoleHealthBadge {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'Health: At risk. See why' }));
  const request = mockOpenEvidence.mock.calls[0][0];
  expect(request.description).toMatch(/^At risk: open 120 days or more with fewer than 5 candidates ever on the role\. Open 130 days, since /);
  expect(request.sections.map((s: { key: string; rows: unknown[] }) => [s.key, s.rows.length])).toEqual([['active', 1], ['ever', 2]]);
});

it('says when the role has no recorded candidate activity rather than inventing a day count', () => {
  const { props } = setup(role(subDays(today, 130)), [person('gh-app-1', { current_stage_entered_at: null as unknown as Date })], []);
  expect(props.assessment.status).toBe('AT_RISK');
  expect(roleHealthRequest(props)?.description).toMatch(/No candidate activity recorded\.$/);
});
