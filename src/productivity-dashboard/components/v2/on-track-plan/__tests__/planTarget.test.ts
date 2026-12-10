import { resolvePlanTarget } from '../planTarget';

const config = { pipelineBenchmarks: { targetTotalTTF: 45 } } as any;
const req = (over: any = {}) => ({
  req_id: 'r1', opened_at: new Date(2026, 2, 1, 12), target_start_date: null, ...over,
}) as any;
const none = { enabled: false, ready: false, error: null };
const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;
const override = { req_id: 'r1', revision: 1, target_date: '2026-08-01', updated_at: '2026-05-01T00:00:00Z', updated_by: 'u' };

describe('resolvePlanTarget', () => {
  test('team override wins, labelled set by your team', () => {
    const t = resolvePlanTarget(req({ target_start_date: new Date(Date.UTC(2026, 5, 1)) }), config, { enabled: true, ready: true, error: null, override });
    expect(t).toMatchObject({ state: 'ready', sourceLabel: 'set by your team' });
    expect(day(t.date)).toBe('2026-08-01');
  });

  test('ATS target next, read as the UTC day it was stored as', () => {
    const t = resolvePlanTarget(req({ target_start_date: new Date(Date.UTC(2026, 5, 1)) }), config, none);
    expect(t.sourceLabel).toBe('from ATS');
    expect(day(t.date)).toBe('2026-06-01');
  });

  test('then the time-to-fill goal: opened date plus the configured goal', () => {
    const t = resolvePlanTarget(req(), config, none);
    expect(t.sourceLabel).toBe('time-to-fill goal');
    expect(day(t.date)).toBe('2026-04-15');
  });

  test('no opened date and no other target: null, no label, nothing invented', () => {
    expect(resolvePlanTarget(req({ opened_at: null }), config, none)).toEqual({ state: 'ready', date: null, sourceLabel: null });
  });

  test('loading: no target yet, so no verdict can be built', () => {
    expect(resolvePlanTarget(req(), config, { enabled: true, ready: false, error: null })).toEqual({ state: 'loading', date: null, sourceLabel: null });
  });

  test('load error: falls back to the ATS / goal target and ignores any override', () => {
    const t = resolvePlanTarget(req(), config, { enabled: true, ready: false, error: 'boom', override });
    expect(t.state).toBe('load-error');
    expect(t.sourceLabel).toBe('time-to-fill goal');
  });
});
