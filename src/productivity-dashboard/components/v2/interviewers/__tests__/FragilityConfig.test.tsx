/**
 * Fragile panels read the kit threshold from the report's config
 * (kitActiveMinInterviews), the same one that marked the req fragile, never
 * a fixed three.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { FragilitySection } from '../sections';
import type { PanelFragility } from '../../../../services/interviewerLoadService';

const mask = (v: string) => v;
const panel: PanelFragility = {
  reqId: 'R1',
  reqTitle: 'Engineer',
  fragile: true,
  kits: [
    { kit: 'Onsite Panel', activeInterviewers: 1, names: ['Ada'] },
    { kit: 'System Design', activeInterviewers: 3, names: ['Bo', 'Cy', 'Di'] },
  ],
} as PanelFragility;

it('lists the kits under the configured threshold', () => {
  render(<FragilitySection fragile={[panel]} measured={1} config={{ kitActiveMinInterviews: 4 }} mask={mask} />);
  expect(screen.getByText(/Onsite Panel: 1 active \(Ada\)/)).toBeTruthy();
  expect(screen.getByText(/System Design: 3 active/)).toBeTruthy();
});

it('leaves out kits at or over the configured threshold', () => {
  render(<FragilitySection fragile={[panel]} measured={1} config={{ kitActiveMinInterviews: 3 }} mask={mask} />);
  expect(screen.getByText(/Onsite Panel: 1 active/)).toBeTruthy();
  expect(screen.queryByText(/System Design/)).toBeNull();
});

it('names the configured threshold when kits were judged and none is fragile', () => {
  render(<FragilitySection fragile={[]} measured={3} config={{ kitActiveMinInterviews: 2 }} mask={mask} />);
  expect(screen.getByText('No open req has a kit with fewer than 2 active interviewers.')).toBeTruthy();
});

// A reassurance needs a measurement behind it: with no kit judged, the line
// says why panels cannot be judged instead of "every kit has 2 or more".
it('says panels cannot be judged when no kit was measured', () => {
  render(<FragilitySection fragile={[]} measured={0} unnamed={434} config={{ kitActiveMinInterviews: 2 }} mask={mask} />);
  expect(screen.getByText('No interviewer is named on any kit, so panels cannot be judged.')).toBeTruthy();
  expect(screen.queryByText(/2 or more active interviewers/)).toBeNull();
});

it('says no kit is on record when none was measured and every interview names someone', () => {
  render(<FragilitySection fragile={[]} measured={0} config={{ kitActiveMinInterviews: 2 }} mask={mask} />);
  expect(screen.getByText('No open req has an interview kit on record in the range, so panels cannot be judged.')).toBeTruthy();
});
