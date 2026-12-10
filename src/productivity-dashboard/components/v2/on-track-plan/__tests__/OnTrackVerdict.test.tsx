// The On-track plan's answer card: the plan kernel's verdict (P75 ETA vs
// target) mapped onto the shared Plan status words, and the recruiter picker's
// people rule (masked names, departed and placeholder users out).

import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { buildOnTrackVerdict, KERNEL_STATUS_TO_PLAN } from '../onTrackVerdict';
import { PlanControlsPanel } from '../PlanControlsPanel';
import type { PlanOutputs, Recommendation } from '../../../../types/onTrackPlanTypes';
import { UserRole, type User } from '../../../../types/entities';

jest.mock('../../../../contexts/DataMaskingContext', () => ({
  useMask: () => ({ mask: (value: string) => `masked(${value})`, isMasked: true }),
}));

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

const rec = (o: Partial<Recommendation> = {}): Recommendation => ({
  constraintType: 'pipeline-volume',
  action: 'Add 12 qualified applicants by Nov 2',
  why: 'Pipeline is thin',
  etaDeltaDaysP50: -9,
  etaDeltaDaysP75: -14,
  cost: 'low',
  timeToEffect: '1-2 weeks',
  confidence: 'medium',
  feasibilityImpact: null,
  ...o,
});

type VerdictPlan = Parameters<typeof buildOnTrackVerdict>[0]['plan'];
const plan = (o: Partial<PlanOutputs> = {}): VerdictPlan => ({
  status: 'at-risk',
  etaP50: d('2026-12-01'),
  etaP75: d('2026-12-20'),
  confidence: 'medium',
  primaryConstraint: null,
  primaryRecommendation: null,
  showYourWork: {
    segment: 'global', sampleSizes: {}, priorsUsed: [], priorContribution: 0,
    conversionRates: {}, stageDurations: {}, formulas: [], notes: [],
  },
  ...o,
});

const base = { recruiterId: 'rec-1', recruiterName: 'Ana', recruiterIsActionable: true };

describe('buildOnTrackVerdict', () => {
  test('maps every kernel status; the kernel has no off-track state', () => {
    expect(KERNEL_STATUS_TO_PLAN).toEqual({
      'on-track': 'on-track',
      'at-risk': 'at-risk',
      'no-target-date': 'unknown',
    });
  });

  test('with a target: P50, P75 and target in one sentence', () => {
    const v = buildOnTrackVerdict({ ...base, plan: plan({ status: 'on-track' }), targetDate: d('2027-01-15') });
    expect(v.status).toBe('on-track');
    expect(v.statusLabel).toBeUndefined();
    expect(v.headline).toBe('Likely hire Dec 1, 2026; 75% chance by Dec 20, 2026. Target Jan 15, 2027.');
  });

  test('without a target: unknown, labelled "No target date", ETA still stated', () => {
    const v = buildOnTrackVerdict({ ...base, plan: plan({ status: 'no-target-date' }), targetDate: null });
    expect(v.status).toBe('unknown');
    expect(v.statusLabel).toBe('No target date');
    expect(v.headline).toBe('Likely hire Dec 1, 2026; 75% chance by Dec 20, 2026.');
  });

  test('no projection: says so and shows no dates', () => {
    const v = buildOnTrackVerdict({
      ...base, plan: plan({ status: 'no-target-date', etaP50: null, etaP75: null }), targetDate: d('2027-01-15'),
    });
    expect(v.status).toBe('unknown');
    expect(v.statusLabel).toBeUndefined();
    expect(v.headline).toBe('Not enough data to project a hire date. Target Jan 15, 2027.');
  });

  test('detail names the first change and how far it moves the 75% date', () => {
    const v = buildOnTrackVerdict({ ...base, plan: plan({ primaryRecommendation: rec() }), targetDate: d('2026-12-10') });
    expect(v.detail).toBe('Change first: Add 12 qualified applicants by Nov 2 (14 days sooner)');
    expect(buildOnTrackVerdict({ ...base, plan: plan(), targetDate: null }).detail).toBeUndefined();
  });

  test('trust: confidence, plus the calibration line when the backtest ran', () => {
    expect(buildOnTrackVerdict({ ...base, plan: plan(), targetDate: null }).trust).toBe('Medium confidence');
    const p = plan({ confidence: 'high' });
    p.showYourWork = { ...p.showYourWork, calibration: { p75Coverage: 0.734, etaMAE: 9, sampleSize: 41, lookbackDays: 365, calibrationConfidence: 'high' } };
    expect(buildOnTrackVerdict({ ...base, plan: p, targetDate: null }).trust)
      .toBe('High confidence. Our 75% date held on 73% of 41 closed reqs');
  });

  test('recruiter capacity: Capacity moves and the departure scenario for this recruiter', () => {
    const v = buildOnTrackVerdict({ ...base, plan: plan({ primaryConstraint: 'recruiter-capacity' }), targetDate: null });
    expect(v.next).toEqual([
      { label: 'Review moves in Capacity', to: '/plan/capacity' },
      { label: 'What if Ana leaves?', to: '/plan/scenarios?scenario=recruiter_leaves&recruiter_id=rec-1' },
      { label: 'Compare with all open reqs', to: '/plan/forecast' },
    ]);
  });

  test('no departure scenario for a placeholder or departed recruiter', () => {
    const v = buildOnTrackVerdict({
      ...base, recruiterIsActionable: false, plan: plan({ primaryConstraint: 'recruiter-capacity' }), targetDate: null,
    });
    expect(v.next.map(n => n.to)).toEqual(['/plan/capacity', '/plan/forecast']);
  });

  test('pipeline volume: Hiring blueprint, then all open reqs', () => {
    const v = buildOnTrackVerdict({ ...base, plan: plan({ primaryConstraint: 'pipeline-volume' }), targetDate: null });
    expect(v.next.map(n => n.to)).toEqual(['/plan/hiring-blueprint', '/plan/forecast']);
  });

  test('other constraints: only the comparison link', () => {
    const v = buildOnTrackVerdict({ ...base, plan: plan({ primaryConstraint: 'hm-responsiveness' }), targetDate: null });
    expect(v.next).toEqual([{ label: 'Compare with all open reqs', to: '/plan/forecast' }]);
  });
});

describe('PlanControlsPanel recruiter picker', () => {
  const user = (o: Partial<User>): User =>
    ({ user_id: 'u', name: 'Someone', role: UserRole.Recruiter, team: null, manager_user_id: null, email: null, ...o } as User);
  const users: User[] = [
    user({ user_id: 'rec-1', name: 'Ana Active', recruiter_status: 'active' }),
    user({ user_id: 'rec-quiet', name: 'Quinn Quiet', recruiter_status: 'inactive' }),
    user({ user_id: 'rec-gone', name: 'Gary Gone', recruiter_status: 'disabled' }),
    user({ user_id: 'rec-unknown', name: 'Unknown Recruiter' }),
    user({ user_id: 'src-1', name: 'Sara Sourcer', role: UserRole.Sourcer }),
    user({ user_id: 'hm-1', name: 'Hank Manager', role: UserRole.HiringManager }),
  ];

  test('lists masked names and drops departed and placeholder users', () => {
    render(
      <PlanControlsPanel
        overrides={{}}
        onOverridesChange={() => {}}
        currentTargetDate={null}
        currentRecruiterId="rec-1"
        users={users}
        computedBenchmark={null}
      />,
    );
    fireEvent.click(screen.getByText('Adjust assumptions'));
    const picker = screen.getByRole('combobox', { name: 'Assigned Recruiter' });
    expect(within(picker).getByText('masked(Ana Active)')).toBeTruthy();
    fireEvent.click(picker);
    const labels = screen.getAllByRole('option').map(o => o.textContent);
    expect(labels).toEqual(expect.arrayContaining(['masked(Ana Active)', 'masked(Quinn Quiet)', 'masked(Sara Sourcer)']));
    expect(labels.join('|')).not.toMatch(/Gary Gone|Unknown Recruiter|Hank Manager/);
    expect(labels.join('|')).not.toMatch(/(^|\|)Ana Active/);
  });

  test("keeps the req's own departed recruiter so the field is not blank", () => {
    render(
      <PlanControlsPanel
        overrides={{}}
        onOverridesChange={() => {}}
        currentTargetDate={null}
        currentRecruiterId="rec-gone"
        users={users}
        computedBenchmark={null}
      />,
    );
    fireEvent.click(screen.getByText('Adjust assumptions'));
    expect(within(screen.getByRole('combobox', { name: 'Assigned Recruiter' })).getByText('masked(Gary Gone)')).toBeTruthy();
  });
});

describe('buildOnTrackVerdict target source', () => {
  const plan = {
    status: 'on-track', etaP50: new Date(Date.UTC(2026, 3, 20)), etaP75: new Date(Date.UTC(2026, 4, 4)),
    confidence: 'medium', primaryConstraint: null, primaryRecommendation: null, showYourWork: {},
  } as any;
  const base = { plan, targetDate: new Date(Date.UTC(2026, 10, 12)), recruiterId: null, recruiterName: null, recruiterIsActionable: false };

  test('states where the target comes from beside it', () => {
    expect(buildOnTrackVerdict({ ...base, targetSource: 'time-to-fill goal' }).headline)
      .toContain('Target Nov 12, 2026 · time-to-fill goal.');
  });

  test('says nothing about a source it was not given', () => {
    expect(buildOnTrackVerdict(base).headline).toContain('Target Nov 12, 2026.');
  });
});
