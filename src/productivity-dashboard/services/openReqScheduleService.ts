import { supabase } from '../../lib/supabase';
import { boundedQuery } from './boundedQuery';

export interface OpenReqSchedule {
  enabled: boolean;
  timezone: string;
  weekday: number;
  hour: number;
  revision: number;
  workerAvailable: boolean;
  nextRunAt: string | null;
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
}

export function parseOpenReqSchedule(value: unknown): OpenReqSchedule {
  if (!value || typeof value !== 'object') throw new Error('The weekly schedule response is unavailable. Reload before making changes.');
  const settings = value as OpenReqSchedule;
  const validDate = (date: unknown) => date === null || (typeof date === 'string' && Number.isFinite(Date.parse(date)));
  const validError = settings.lastError === null || (typeof settings.lastError === 'string' && settings.lastError.length <= 2000);
  const validTimes = validDate(settings.nextRunAt) && validDate(settings.lastAttemptAt) && validDate(settings.lastSuccessAt) && (!settings.enabled || settings.nextRunAt !== null);
  if (typeof settings.enabled !== 'boolean' || typeof settings.workerAvailable !== 'boolean' || typeof settings.timezone !== 'string' || !settings.timezone.trim() || settings.timezone.length > 120 || !Number.isInteger(settings.weekday) || settings.weekday < 0 || settings.weekday > 6 || !Number.isInteger(settings.hour) || settings.hour < 0 || settings.hour > 23 || !Number.isSafeInteger(settings.revision) || settings.revision < 0 || !validTimes || !validError) throw new Error('The weekly schedule has invalid fields. Reload before making changes.');
  return { enabled: settings.enabled, timezone: settings.timezone, weekday: settings.weekday, hour: settings.hour, revision: settings.revision, workerAvailable: settings.workerAvailable, nextRunAt: settings.nextRunAt, lastAttemptAt: settings.lastAttemptAt, lastSuccessAt: settings.lastSuccessAt, lastError: settings.lastError };
}

export async function loadOpenReqSchedule(orgId: string): Promise<OpenReqSchedule> {
  if (!supabase) throw new Error('Connect a workspace to manage weekly captures.');
  const { data, error } = await boundedQuery(supabase.rpc('read_open_req_schedule', { p_org: orgId }), 'Load weekly capture schedule');
  if (error) throw new Error('Weekly scheduling could not be loaded. Check the connection and the Open Req schedule database update.');
  return parseOpenReqSchedule(data);
}

export async function saveOpenReqSchedule(orgId: string, settings: Pick<OpenReqSchedule, 'enabled' | 'timezone' | 'weekday' | 'hour' | 'revision'>): Promise<OpenReqSchedule> {
  if (!supabase) throw new Error('Connect a workspace to manage weekly captures.');
  const { data, error } = await boundedQuery(supabase.rpc('save_open_req_schedule', { p_org: orgId, p_expected_revision: settings.revision, p_enabled: settings.enabled, p_timezone: settings.timezone.trim(), p_weekday: settings.weekday, p_hour: settings.hour }), 'Save weekly capture schedule');
  if (error) throw new Error(error.code === '40001' ? 'Someone changed this schedule. Reload it before saving your changes.' : error.code === '22023' ? 'Check the timezone name, day and hour. Use a timezone such as America/Los_Angeles or UTC.' : error.code === '55000' ? 'The weekly capture worker is not installed or enabled. Ask an administrator to complete the database rollout.' : 'The schedule change was not confirmed. Reload before retrying.');
  return parseOpenReqSchedule(data);
}
