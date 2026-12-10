import { calendarDate, resolveReqTarget, validTargetDate } from '../openReqTargets';
import { DEFAULT_CONFIG } from '../../types/config';
import { DEFAULT_PIPELINE_BENCHMARKS } from '../../types/pipelineTypes';
import type { Requisition } from '../../types/entities';
import type { ReqTargetVersion } from '../openReqTargets';

const req = { opened_at: new Date('2026-09-12T12:00:00'), target_start_date: null } as Requisition;
it('uses calendar-day TTF SLA without mutating the opening date', () => {
  expect(resolveReqTarget(req, DEFAULT_CONFIG)).toMatchObject({ date: '2026-10-27', source: 'TTF SLA', days: 45 });
  expect(calendarDate(req.opened_at!)).toBe('2026-09-12');
});
it('preserves shared overrides across SLA and source updates, and permits a versioned reset', () => {
  const config = { ...DEFAULT_CONFIG, pipelineBenchmarks: { ...DEFAULT_PIPELINE_BENCHMARKS, targetTotalTTF: 60 } };
  const source = { ...req, target_start_date: new Date('2026-11-01T12:00:00') };
  expect(resolveReqTarget(source, config, { target_date: '2026-10-01' } as ReqTargetVersion)).toEqual({ date: '2026-10-01', source: 'Shared override' });
  expect(resolveReqTarget(source, config, { target_date: null } as ReqTargetVersion).source).toBe('Source target');
  expect(resolveReqTarget(req, config).date).toBe('2026-11-11');
});
it('rejects impossible, ambiguous and out-of-range dates', () => {
  for (const value of ['2026-02-30', '09/12/2026', '', '2026-13-01', '1999-01-01']) expect(validTargetDate(value)).toBe(false);
  expect(validTargetDate('2028-02-29')).toBe(true);
  expect(resolveReqTarget({} as Requisition, DEFAULT_CONFIG).date).toBeNull();
});
