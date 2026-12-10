import { openReqNextAction, openReqPipelineCounts, openReqStageLabel } from '../openReqScan';
import type { OpenReqRow } from '../openReqStatusService';

const base = { remaining: 1, condition: 'Unable to assess', signals: [], applications: [], stages: [] } as unknown as OpenReqRow;

describe('scannable requisition evidence', () => {
  it('uses the same pipeline columns and retains every unmapped or unexpected stage', () => {
    const row = { ...base, stages: ['LEAD', 'APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'FINAL', 'OFFER', 'Unmapped', 'HIRED'].map(canonical => ({ name: canonical, canonical, count: 2, knownAgeCount: 0, medianAge: null, oldestAge: null })) };
    const counts = openReqPipelineCounts(row);
    expect(counts).toEqual([4, 2, 6, 2, 4]);
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(18);
    expect(openReqPipelineCounts(base)).toEqual([0, 0, 0, 0, 0]);
  });

  it('distinguishes missing demand from known zero, and both from an empty pipeline', () => {
    expect(openReqNextAction({ ...base, remaining: null })).toMatchObject({ label: 'Confirm opening count', section: 'openings', attention: false });
    expect(openReqNextAction({ ...base, remaining: 0 })).toMatchObject({ label: 'Review opening status', section: 'openings', attention: false });
    expect(openReqNextAction(base)).toMatchObject({ label: 'Review pipeline coverage', section: 'pipeline', attention: false });
  });

  it('reserves amber actions for supported delays, not absent data or paused work', () => {
    const signals = [{ id: 'no-movement', title: 'No movement', detail: '', count: 4, action: 'Review movement' }];
    expect(openReqNextAction({ ...base, signals, movementBusinessDays: 12 })).toMatchObject({ section: 'overview', attention: true, evidence: '12 business days without movement' });
    expect(openReqNextAction({ ...base, signals, condition: 'Paused' })).toMatchObject({ label: 'Confirm reopening plan', attention: false });
    expect(openReqNextAction({ ...base, signals: [{ ...signals[0], id: 'stage-age-unavailable' }] }).attention).toBe(false);
  });

  it('does not replace incomplete timing checks with an on-track claim', () => {
    const row = { ...base, applications: [{}] } as OpenReqRow;
    expect(openReqNextAction(row).evidence).toBe('No verified date to measure pipeline inactivity');
    expect(openReqNextAction({ ...row, condition: 'No detected issues' }).evidence).toBe('No delay flagged by available checks');
  });

  it('names missing wait-time evidence and opens the candidate pipeline', () => {
    const row = { ...base, applications: [{}], signals: [{ id: 'stage-age-missing', title: 'Some stage ages are unknown', count: 6 }] } as OpenReqRow;
    expect(openReqNextAction(row)).toMatchObject({ label: 'Review candidate wait times', evidence: 'Wait time unknown for 6 candidates', section: 'pipeline', attention: false });
    row.signals[0].count = 1;
    expect(openReqNextAction(row).evidence).toBe('Wait time unknown for 1 candidate');
  });

  it('distinguishes incomplete stage history from a non-timing data gap', () => {
    const row = { ...base, applications: [{}], signals: [{ id: 'movement-history-partial', title: 'Partial history' }] } as OpenReqRow;
    expect(openReqNextAction(row)).toMatchObject({ evidence: 'Stage-change history is incomplete—not proof of a delay', section: 'data', attention: false });
    row.signals = [{ id: 'ownership-unverified', title: 'Hiring-manager assignment needs verification', detail: '', action: '' }];
    expect(openReqNextAction(row)).toMatchObject({ evidence: 'Hiring-manager assignment needs verification', section: 'data', attention: false });
  });
  it('names a canonical stage key the way the columns do, and leaves a native ATS name alone', () => {
    expect(openReqStageLabel('SCREEN')).toBe('Recruiter screen');
    expect(openReqStageLabel('APPLIED')).toBe('Review');
    expect(openReqStageLabel('LEAD')).toBe('Lead');
    expect(openReqStageLabel('HM_SCREEN')).toBe('HM screen');
    expect(openReqStageLabel('Phone Screen')).toBe('Phone Screen');
    const row = { ...base, remaining: 2, applications: [{}], stages: [{ name: 'HM_SCREEN', canonical: 'HM_SCREEN', count: 1, knownAgeCount: 1, medianAge: 12, oldestAge: 12 }], signals: [{ id: 'stage-aging:HM_SCREEN', title: 'HM screen: longer than the historical comparison', detail: '', action: '', count: 1, excessDays: 5 }] } as unknown as OpenReqRow;
    expect(openReqNextAction(row).evidence).toBe('HM screen: 12d median wait · +5d vs history');
  });
  it('states waits in whole days, however the median was computed', () => {
    const stage = { name: 'HM_SCREEN', canonical: 'HM_SCREEN', count: 2, knownAgeCount: 2, medianAge: 13.5, oldestAge: 20 };
    const row = { ...base, remaining: 2, applications: [{}], stages: [stage], signals: [{ id: 'stage-aging:HM_SCREEN', title: 'HM screen: longer than the historical comparison', detail: '', action: '', count: 2, excessDays: 9.6 }] } as unknown as OpenReqRow;
    expect(openReqNextAction(row).evidence).toBe('HM screen: 14d median wait · +10d vs history');
  });
});
