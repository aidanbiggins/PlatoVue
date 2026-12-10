// Forward plan (no target date).
// The page has to be useful for a req that has no deadline: it still has a
// projected hire date, a constraint that sets it, and a pipeline to compare
// against what one hire needs.

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { ForwardPlanCard, constraintSentence } from '../ForwardPlanCard';
import type { ConstraintAnalysis } from '../../../../types/onTrackPlanTypes';

const hmConstraint: ConstraintAnalysis = {
  constraintType: 'hm-responsiveness',
  gapRatio: 0.6,
  required: 5,
  available: 2,
  stage: 'HM_SCREEN',
};

const durations = { HM_SCREEN: { p50: 7, p75: 14 } };

describe('ForwardPlanCard', () => {
  test('leads with the projected date and the confidence date', () => {
    render(
      <ForwardPlanCard
        etaP50={new Date(Date.UTC(2026, 9, 21))}
        etaP75={new Date(Date.UTC(2026, 10, 3))}
        suggestedTarget={new Date(Date.UTC(2026, 10, 3))}
        constraint={hmConstraint}
        stageDurations={durations}
        cohortLabel="Engineering"
        onUseTargetDate={jest.fn()}
      />,
    );

    const card = screen.getByTestId('forward-plan-card');
    expect(card.textContent).toContain('Oct 21, 2026');
    expect(card.textContent).toContain('75% confidence by Nov 3, 2026 at the current pace');
  });

  test('names the constraint with its numbers', () => {
    expect(constraintSentence(hmConstraint, durations, 'Engineering')).toBe(
      'HM screen is the constraint: 2 in stage against 5 needed to yield one hire. ' +
      'The cohort spends a median 7 days there; one in four takes 14 or more.',
    );
  });

  test('states the cohort pace when no stage gap is measurable', () => {
    expect(constraintSentence(null, durations, 'Engineering')).toBe(
      'No stage gap is measurable, so the projection is the Engineering benchmark pace.',
    );
  });

  test('adopting the projection hands back the P75 date when that is the date offered', () => {
    const onUseTargetDate = jest.fn();
    render(
      <ForwardPlanCard
        etaP50={new Date(Date.UTC(2026, 9, 21))}
        etaP75={new Date(Date.UTC(2026, 10, 3))}
        suggestedTarget={new Date(Date.UTC(2026, 10, 3))}
        constraint={hmConstraint}
        stageDurations={durations}
        cohortLabel="Engineering"
        onUseTargetDate={onUseTargetDate}
      />,
    );

    const button = screen.getByRole('button', { name: /Use Nov 3, 2026 as the target/ });
    // Touch target: 44px minimum.
    expect(button.className).toContain('min-h-[44px]');
    fireEvent.click(button);
    expect(onUseTargetDate.mock.calls[0][0].getTime()).toBe(new Date(Date.UTC(2026, 10, 3)).getTime());
  });

  test('offers the target the slider marks, not a second date of its own', () => {
    // The slider's earliest achievable target (Nov 13) is later than the P75
    // date: offering Nov 3 would set a target the slider then calls behind.
    const onUseTargetDate = jest.fn();
    render(
      <ForwardPlanCard
        etaP50={new Date(Date.UTC(2026, 9, 21))}
        etaP75={new Date(Date.UTC(2026, 10, 3))}
        suggestedTarget={new Date(Date.UTC(2026, 10, 13))}
        constraint={hmConstraint}
        stageDurations={durations}
        cohortLabel="Engineering"
        onUseTargetDate={onUseTargetDate}
      />,
    );

    expect(screen.queryByRole('button', { name: /Use Nov 3, 2026 as the target/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Use Nov 13, 2026 as the target/ }));
    expect(onUseTargetDate.mock.calls[0][0].getTime()).toBe(new Date(Date.UTC(2026, 10, 13)).getTime());
  });

  test('an unknown projection shows the dash and offers no target to adopt', () => {
    render(
      <ForwardPlanCard
        etaP50={null}
        etaP75={null}
        suggestedTarget={null}
        constraint={null}
        stageDurations={{}}
        cohortLabel="Engineering"
        onUseTargetDate={jest.fn()}
      />,
    );

    expect(screen.getByTestId('forward-plan-card').textContent).toContain('—');
    expect(screen.queryByRole('button', { name: /as the target/ })).toBeNull();
  });
});
