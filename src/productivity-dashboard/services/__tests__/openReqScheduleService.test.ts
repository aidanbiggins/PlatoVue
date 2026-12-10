import { parseOpenReqSchedule } from '../openReqScheduleService';

jest.mock('../../../lib/supabase', () => ({ supabase: null }));
const settings = { enabled: false, timezone: 'UTC', weekday: 1, hour: 9, revision: 0, workerAvailable: true, nextRunAt: null, lastAttemptAt: null, lastSuccessAt: null, lastError: null };

it('keeps default-off scheduling and strips unrelated fields', () => {
  expect(parseOpenReqSchedule({ ...settings, unsupported: 'private' })).toEqual(settings);
});

it.each([null, {}, { ...settings, enabled: 'true' }, { ...settings, weekday: 7 }, { ...settings, hour: 24 }, { ...settings, revision: -1 }, { ...settings, nextRunAt: 'not-a-date' }, { ...settings, enabled: true, nextRunAt: null }, { ...settings, timezone: '' }])('rejects malformed scheduling state', value => {
  expect(() => parseOpenReqSchedule(value)).toThrow();
});
