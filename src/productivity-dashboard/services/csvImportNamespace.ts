/**
 * csvImportNamespace — CSV ids made unique to the organization (owner 2026-10-25).
 *
 * requisitions, candidates and users are keyed by their id alone, across every
 * organization, and a CSV's ids are the ATS's own ("REQ-1", "4028212007",
 * "jane_doe", "hm-unknown"). A second company importing the same ids hit the
 * first company's rows, row-level security refused the chunk, and the import
 * failed. A new CSV import therefore stores every id as `<org uuid>:<id>`
 * (events were already prefixed on persist). Organizations whose earlier CSV
 * rows carry bare ids keep them, so adding to that data does not duplicate it.
 *
 * Applied to the parsed result before anything is persisted or dispatched, so
 * the rows in the session, in the database, and those written later (generated
 * activity, candidate names, iCIMS stage history) carry one id. The company's
 * own req id becomes the req number when the file had none, which is what the
 * UI shows (reqDisplayId), so the prefix is never what a person reads.
 */

import type { CsvImportResult } from './csvParser';
import type { Candidate, Event, Requisition, User } from '../types/entities';
import { importNamespaceOf } from './icimsCsvShared';

export function importNamespace(organizationId: string): string {
  return `${organizationId}:`;
}

/** Ids the namespace leaves alone: events' system actor. */
const SHARED_IDS = new Set(['system']);

export function namespaceImport(result: CsvImportResult, organizationId: string): CsvImportResult {
  const ns = importNamespace(organizationId);
  const id = (value: string): string => (!value || SHARED_IDS.has(value) || importNamespaceOf(value) ? value : `${ns}${value}`);
  const opt = (value: string | null | undefined): string | null | undefined => (value ? id(value) : value);

  const requisitions: Requisition[] = result.requisitions.data.map(r => ({
    ...r,
    req_id: id(r.req_id),
    // The company's own id is what people know the req by; a synthesized one is not.
    req_number: r.req_number ?? (r.req_id.startsWith('synth_') ? undefined : r.req_id),
    recruiter_id: id(r.recruiter_id),
    hiring_manager_id: id(r.hiring_manager_id),
  }));
  const candidates: Candidate[] = result.candidates.data.map(c => ({
    ...c,
    candidate_id: id(c.candidate_id),
    req_id: id(c.req_id),
    sourced_by_id: opt(c.sourced_by_id),
    credited_to_id: opt(c.credited_to_id),
  }));
  const events: Event[] = result.events.data.map(e => ({
    ...e,
    candidate_id: id(e.candidate_id),
    req_id: id(e.req_id),
    actor_user_id: id(e.actor_user_id),
  }));
  const users: User[] = result.users.data.map(u => ({
    ...u,
    user_id: id(u.user_id),
    manager_user_id: opt(u.manager_user_id) ?? null,
  }));
  const names = result.candidates.names
    ? Object.fromEntries(Object.entries(result.candidates.names).map(([key, name]) => [id(key), name]))
    : undefined;

  return {
    ...result,
    requisitions: { ...result.requisitions, data: requisitions },
    candidates: { ...result.candidates, data: candidates, ...(names ? { names } : {}) },
    events: { ...result.events, data: events },
    users: { ...result.users, data: users },
  };
}
