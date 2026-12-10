/**
 * Where the pipeline stands: one row per stage split by time in stage, a
 * line saying how much has stopped moving, every band opening its rows; a
 * link made before time in stage was measured still shows its counts.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { LeaderPipelineStands } from '../LeaderPipelineStands';
import type { LeaderPipelineStage } from '../../../../services/leaderViewService';

const stage = (label: string, wait: number[] | undefined, count = wait ? wait.reduce((a, b) => a + b, 0) : 0): LeaderPipelineStage => ({ label, count, candidateIds: [], wait });

it('leads with what has stopped moving, and splits each stage by how long it has waited', () => {
  const onBand = jest.fn();
  const onStage = jest.fn();
  render(<LeaderPipelineStands stages={[stage('Review', [10, 20, 60, 10]), stage('Offer', [1, 0, 2, 0]), stage('Other', [0, 0, 0, 0])]} onStage={onStage} onBand={onBand} />);
  // Measured against the applications with a verified date; the unverified are named, never counted as moving.
  expect(document.body.textContent).toContain('62 of the 93 active applications with a verified stage date have waited 30+ days in their stage, and 20 more 10–30 days. 10 more have no verified stage date, so how long they have waited is unknown.');
  // Other is left out while nothing sits there.
  expect(screen.queryByText('Other')).toBeNull();
  const review = screen.getByRole('group', { name: 'Review: time in stage' });
  expect(within(review).getAllByRole('button')).toHaveLength(4);
  fireEvent.click(within(review).getByRole('button', { name: 'Review: 60 waiting 30+ days, 60% of the stage. Show them.' }));
  expect(onBand).toHaveBeenLastCalledWith('Review', 2);
  // A band with nothing in it draws nothing.
  expect(within(screen.getByRole('group', { name: 'Offer: time in stage' })).getAllByRole('button')).toHaveLength(2);
  fireEvent.click(screen.getAllByRole('button', { name: 'Offer: 2 waiting 30+ days. Show them.' })[0]);
  expect(onBand).toHaveBeenLastCalledWith('Offer', 2);
  fireEvent.click(screen.getByRole('button', { name: /^Offer: 3 active applications, 3% of the pipeline/ }));
  expect(onStage).toHaveBeenCalledWith('Offer');
});

it('does not say "0 … and 47 more" when nothing is stuck: the waiting count stands on its own', () => {
  render(<LeaderPipelineStands stages={[stage('Review', [142, 47, 0, 0])]} onStage={jest.fn()} onBand={jest.fn()} />);
  expect(document.body.textContent).toContain('None of the 189 active applications with a verified stage date has waited 30+ days in its stage; 47 have waited 10–30 days.');
  expect(document.body.textContent).not.toContain('more 10–30 days');
});

it('takes the thin bar segments out of the tab order below xl, where every band has a 44px chip', () => {
  // jsdom's window is narrower than xl.
  render(<LeaderPipelineStands stages={[stage('Review', [10, 20, 60, 10])]} onStage={jest.fn()} onBand={jest.fn()} />);
  const bar = screen.getByRole('group', { name: 'Review: time in stage' });
  for (const segment of within(bar).getAllByRole('button')) expect(segment.getAttribute('tabindex')).toBe('-1');
  const chips = screen.getByRole('group', { name: 'Review: bands' });
  for (const chip of within(chips).getAllByRole('button')) expect(chip.getAttribute('tabindex')).toBeNull();
});

it('says a stage with no verified dates is unknown, never fresh, and leads with that', () => {
  render(<LeaderPipelineStands stages={[stage('Screen', [0, 0, 0, 5])]} onStage={jest.fn()} onBand={jest.fn()} />);
  expect(screen.getByText('None has a verified stage date')).toBeTruthy();
  expect(document.body.textContent).toContain('None of the 5 active applications has a verified stage date');
  expect(screen.queryByText(/All in the stage/)).toBeNull();
});

it('never says "All … under 10 days" when some of the stage is unverified', () => {
  render(<LeaderPipelineStands stages={[stage('Offer', [3, 0, 0, 1])]} onStage={jest.fn()} onBand={jest.fn()} />);
  expect(screen.queryByText(/^All/)).toBeNull();
  expect(screen.getByRole('button', { name: 'Offer: 3 in the stage under 10 days, 1 unverified. Show them.' })).toBeTruthy();
  // Every band has a full-size way in, whatever the width of its sliver.
  expect(within(screen.getByRole('group', { name: 'Offer: bands' })).getAllByRole('button')).toHaveLength(2);
});

it('draws counts only for a shared link made before time in stage was measured', () => {
  render(<LeaderPipelineStands stages={[stage('Review', undefined, 4963), stage('Offer', undefined, 26)]} onStage={jest.fn()} onBand={jest.fn()} />);
  expect(screen.queryByRole('group')).toBeNull();
  expect(document.body.textContent).toContain('4,963');
  expect(document.body.textContent).toContain('<1% of pipeline');
});
