/**
 * sharedOpenReqs — the Open Req Status rows a share link may carry.
 *
 * `OpenReqRow` holds the active applications on each requisition, and an
 * application is a person. A link with no login carries the row's numbers
 * and its requisition, with each application reduced to what the portfolio
 * table and the role detail read: how many there are, and the stage and
 * date each sits at. Names, ids and everything else stay in the workspace.
 */

import type { Candidate, Requisition } from '../types/entities';
import type { OpenReqRow } from './openReqStatusService';

/** A row as stored: Dates as ISO strings, applications reduced to stage and date. */
export type SharedOpenReqRow = Omit<OpenReqRow, 'req' | 'applications' | 'lastMovement' | 'lastActivity' | 'openings'> & {
  req: Omit<Requisition, 'opened_at' | 'closed_at' | 'first_opening_opened_at' | 'target_start_date' | 'posted_external_at' | 'posted_internal_at' | 'posting_checked_at' | 'raw_data'> & {
    opened_at: string | null; closed_at: string | null; first_opening_opened_at: string | null; target_start_date: string | null;
    posted_external_at: string | null; posted_internal_at: string | null; posting_checked_at: string | null;
    raw_data: { hiring_manager_ids: unknown } | null;
  };
  applications: Array<{ current_stage: string; applied_at: string | null }>;
  lastMovement: string | null;
  lastActivity: { at: string; label: string } | null;
  openings: Array<Omit<OpenReqRow['openings'][number], 'openedAt' | 'applicationId'> & { openedAt: string | null; applicationId: null }>;
};

const iso = (date: Date | null | undefined): string | null => (date ? date.toISOString() : null);
const date = (value: string | null | undefined): Date | null => (value ? new Date(value) : null);

export function serializeOpenReqRows(rows: OpenReqRow[]): SharedOpenReqRow[] {
  return rows.map(row => {
    const { raw_data, ...req } = row.req;
    return {
      ...row,
      req: {
        ...req,
        opened_at: iso(req.opened_at), closed_at: iso(req.closed_at), first_opening_opened_at: iso(req.first_opening_opened_at ?? null), target_start_date: iso(req.target_start_date ?? null),
        posted_external_at: iso(req.posted_external_at ?? null), posted_internal_at: iso(req.posted_internal_at ?? null), posting_checked_at: iso(req.posting_checked_at ?? null),
        raw_data: raw_data ? { hiring_manager_ids: raw_data.hiring_manager_ids ?? null } : null,
      },
      applications: row.applications.map(candidate => ({ current_stage: candidate.current_stage, applied_at: iso(candidate.applied_at) })),
      lastMovement: iso(row.lastMovement),
      lastActivity: row.lastActivity ? { at: row.lastActivity.at.toISOString(), label: row.lastActivity.label } : null,
      openings: row.openings.map(opening => ({ ...opening, openedAt: iso(opening.openedAt), applicationId: null })),
    };
  });
}

export function reviveOpenReqRows(rows: SharedOpenReqRow[]): OpenReqRow[] {
  return rows.map(row => ({
    ...row,
    req: {
      ...row.req,
      opened_at: date(row.req.opened_at), closed_at: date(row.req.closed_at), first_opening_opened_at: date(row.req.first_opening_opened_at), target_start_date: date(row.req.target_start_date),
      posted_external_at: date(row.req.posted_external_at), posted_internal_at: date(row.req.posted_internal_at), posting_checked_at: date(row.req.posting_checked_at),
    } as Requisition,
    // Enough of a candidate for the table to count and the detail to place by stage; never a person.
    applications: row.applications.map((application, index) => ({ candidate_id: `shared-${index + 1}`, req_id: row.req.req_id, name: null, current_stage: application.current_stage, applied_at: date(application.applied_at), disposition: 'Active' } as unknown as Candidate)),
    lastMovement: date(row.lastMovement),
    lastActivity: row.lastActivity ? { at: new Date(row.lastActivity.at), label: row.lastActivity.label } : null,
    openings: row.openings.map(opening => ({ ...opening, openedAt: date(opening.openedAt), applicationId: null })),
  }));
}
