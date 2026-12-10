/**
 * Show your work reads as a report, not a log file.
 *
 * Sample sizes name the cohort's two counts apart (closed requisitions vs the
 * hires the fill clock measured) and label stage durations by the reader's
 * stage name. The prior's share is a sentence. Formulas, priors and notes fold
 * under "Technical details".
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';

import { ShowYourWorkDrawer, priorShareText, sampleSizeLabel } from '../ShowYourWorkDrawer';
import type { ShowYourWork } from '../../../../types/onTrackPlanTypes';

jest.mock('../../../common/GlassDrawer', () => ({
  GlassDrawer: ({ children, title }: any) => (
    <div data-testid="glass-drawer">
      <div>{title}</div>
      {children}
    </div>
  ),
}));

function makeWork(overrides: Partial<ShowYourWork> = {}): ShowYourWork {
  return {
    segment: 'all roles (global average)',
    sampleSizes: {
      'Closed requisitions in cohort': 8,
      'Measured hires (fill time)': 69,
      'Screen duration': 40,
      'HM_SCREEN duration': 35,
    },
    priorsUsed: ['Global prior (no specific cohort match)'],
    priorContribution: 1,
    conversionRates: { SCREEN: 0.5 },
    stageDurations: { SCREEN: { p50: 7, p75: 14 } },
    formulas: ['Prior contribution = prior_weight / (sample_size + prior_weight), prior_weight = 5'],
    notes: ['Intervention: Adding screen capacity (a recruiter) is modelled as ×2 throughput at that stage'],
    ...overrides,
  };
}

describe('ShowYourWorkDrawer', () => {
  it('names the two cohort counts apart and labels stage durations by stage name', () => {
    render(<ShowYourWorkDrawer showYourWork={makeWork()} onClose={() => undefined} />);

    expect(screen.getByText('Closed requisitions in cohort')).toBeTruthy();
    expect(screen.getByText('Measured hires (fill time)')).toBeTruthy();
    expect(screen.getByText('69')).toBeTruthy();
    expect(screen.queryByText('Cohort hires')).toBeNull();
    // A key still carrying the enum is mapped, never printed.
    expect(screen.getByText('HM Screen duration')).toBeTruthy();
    expect(screen.queryByText(/HM_SCREEN/)).toBeNull();
  });

  it('says the prior share in words', () => {
    render(<ShowYourWorkDrawer showYourWork={makeWork()} onClose={() => undefined} />);

    expect(screen.getByText('Share of the estimate from the global prior: 100%')).toBeTruthy();
    expect(screen.getByText(/No cohort of similar roles matched/)).toBeTruthy();
    expect(screen.queryByText('100.0%')).toBeNull();
  });

  it('folds formulas, priors and notes under Technical details', () => {
    render(<ShowYourWorkDrawer showYourWork={makeWork()} onClose={() => undefined} />);

    expect(screen.queryByText('Formulas used')).toBeNull();
    expect(screen.queryByText(/prior_weight/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Technical details/ }));

    expect(screen.getByText('Formulas used')).toBeTruthy();
    expect(screen.getByText('Priors used')).toBeTruthy();
    expect(screen.getByText('Notes')).toBeTruthy();
    expect(screen.getByText(/prior_weight/)).toBeTruthy();
  });
});

describe('sampleSizeLabel', () => {
  it('maps a stage enum in a duration key and leaves other keys alone', () => {
    expect(sampleSizeLabel('HM_SCREEN duration')).toBe('HM Screen duration');
    expect(sampleSizeLabel('ONSITE duration')).toBe('Onsite duration');
    expect(sampleSizeLabel('Screen duration')).toBe('Screen duration');
    expect(sampleSizeLabel('Measured hires (fill time)')).toBe('Measured hires (fill time)');
  });
});

describe('priorShareText', () => {
  it('names the cohort count that carries the rest when the prior is partial', () => {
    const t = priorShareText(0.2, 20);
    expect(t.headline).toBe('Share of the estimate from the global prior: 20%');
    expect(t.detail).toContain('The other 80% comes from the 20 closed requisitions in this cohort');
  });

  it('explains a 100% share as no matching cohort', () => {
    expect(priorShareText(1, 0).detail).toMatch(/No cohort of similar roles matched/);
  });
});
