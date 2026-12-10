import { resolveCanonicalStage } from './greenhouse.ts';
import { harvestV3Fetch, type V3Session } from './greenhouseV3.ts';

export interface GhApplicationStage {
  id: number; application_id: number; job_interview_stage_id: number;
  entered_at: string | null; exited_at: string | null; current: boolean; updated_at: string;
}
export interface GhInterviewStage { id: number; job_id: number; name: string }

/**
 * Reads the two v3 stage-history resources with the org's Harvest v3 OAuth
 * session (greenhouseV3: token from auth.greenhouse.io, cached and re-minted
 * on 401, rate limits honoured).
 */
export function createStageHistoryClient(session: V3Session) {
  const allowed = new Set(['/v3/application_stages', '/v3/job_interview_stages']);
  const readUrl = (path: string) => {
    const url = new URL(path, 'https://harvest.greenhouse.io');
    if (url.origin !== 'https://harvest.greenhouse.io' || !allowed.has(url.pathname) || url.username || url.password || url.hash) throw new Error('Invalid stage-history pagination URL');
    return url;
  };
  return async <Row>(path: string): Promise<{ rows: Row[]; nextUrl: string | null }> => {
    const url = readUrl(path);
    const page = await harvestV3Fetch<Row>(session, { pathOrUrl: url.toString() });
    if (page.nextUrl && readUrl(page.nextUrl).pathname !== url.pathname) throw new Error('Stage-history pagination changed resource');
    return { rows: page.rows, nextUrl: page.nextUrl };
  };
}

export function stageHistoryEvent(organizationId: string, row: GhApplicationStage, definition: GhInterviewStage, reqId: string, stageMap: Map<string, string>, stageNameMap: Map<string, string>, now = new Date()) {
  if (![row.id, row.application_id, row.job_interview_stage_id, definition.id, definition.job_id].every(value => Number.isSafeInteger(value) && value > 0)) return null;
  if (row.job_interview_stage_id !== definition.id || reqId !== `gh-job-${definition.job_id}`) return null;
  const entered = row.entered_at ? new Date(row.entered_at) : null;
  const exited = row.exited_at ? new Date(row.exited_at) : null;
  if (!entered || !Number.isFinite(entered.getTime()) || entered > now || typeof row.current !== 'boolean') return null;
  if (row.exited_at !== null && (!exited || !Number.isFinite(exited.getTime()) || exited < entered || exited > now)) return null;
  // A current row with an exit time is the stage an application ended in:
  // Greenhouse keeps the final stage current and stamps it when the
  // application is rejected, withdrawn or hired. It is the only record that
  // the application reached that stage, so it is kept.
  const canonical = resolveCanonicalStage({ stageId: definition.id, stageName: definition.name, appliedAt: null, stageMap, stageNameMap });
  if (!canonical) return null;
  // Except at application review: the applications pass already writes every
  // application's APPLIED entry from applied_at, so a closed application that
  // never left review adds a row and no fact.
  if (row.current && exited && canonical === 'APPLIED') return null;
  return {
    organization_id: organizationId, event_id: `gh-history-${row.id}`, candidate_id: `gh-app-${row.application_id}`, req_id: reqId,
    event_type: 'STAGE_CHANGE', from_stage: null, to_stage: canonical, event_at: entered.toISOString(), actor_user_id: 'gh-recruiter-unknown',
    metadata: { source: 'greenhouse_application_stages', application_stage_id: row.id, job_interview_stage_id: definition.id,
      entered_at: entered.toISOString(), exited_at: exited?.toISOString() ?? null, current: row.current,
      source_updated_at: typeof row.updated_at === 'string' && Number.isFinite(Date.parse(row.updated_at)) ? new Date(row.updated_at).toISOString() : null },
  };
}
