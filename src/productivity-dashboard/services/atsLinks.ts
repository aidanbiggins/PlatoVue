/**
 * atsLinks.ts
 *
 * Deep links back into the source ATS, and the label a candidate row shows
 * when the ATS gave us no name.
 *
 * Greenhouse tenants deliberately store `name: null` (PII is not persisted),
 * so a candidate row can only be identified by its ids. Rendering the id as
 * if it were a name produced rows like "Gh-app-10000001". Instead we label
 * the row for what it is ("Application 10000001") and, when we also hold the
 * Greenhouse person id, offer a link to the record itself so an operator can
 * see the name in the ATS and fix the data there.
 */

import { Candidate, Requisition } from '../types/entities';

/** `gh-app-<applicationId>` — the candidate_id shape the Greenhouse sync writes. */
const GH_APPLICATION_ID = /^gh-app-(\d+)$/;

/** The row came from the Greenhouse sync (a CSV import or demo data never writes this id shape). */
export function isGreenhouseApplicationId(candidateId: string | null | undefined): boolean {
  return GH_APPLICATION_ID.test(candidateId ?? '');
}

/** `gh-job-<jobId>` — the req_id shape the Greenhouse sync writes. */
const GH_JOB_ID = /^gh-job-(\d+)$/;

/** Greenhouse person ids are numeric. */
const NUMERIC_ID = /^\d+$/;

/**
 * Greenhouse shards tenants across hosts: app.greenhouse.io, app2, app3,
 * app4… A link built for the wrong host fails, so the host is a per-tenant
 * setting (config.greenhouseAppHost). Accepts "app2", "app2.greenhouse.io"
 * or a pasted URL; anything else is refused rather than guessed.
 */
export const DEFAULT_GREENHOUSE_HOST = 'app.greenhouse.io';
const GREENHOUSE_HOST = /^app\d*\.greenhouse\.io$/;

export function normalizeGreenhouseHost(value: string | null | undefined): string | null {
  const raw = (value ?? '').trim().toLowerCase();
  if (!raw) return null;
  let host = raw.replace(/^https?:\/\//, '').split('/')[0];
  if (/^app\d*$/.test(host)) host = `${host}.greenhouse.io`;
  return GREENHOUSE_HOST.test(host) ? host : null;
}

let currentGreenhouseHost = DEFAULT_GREENHOUSE_HOST;

/** Set once per org load, from config. Workers receive the host in their input instead. */
export function configureAtsLinks(options: { greenhouseAppHost?: string | null }): void {
  currentGreenhouseHost = normalizeGreenhouseHost(options.greenhouseAppHost) ?? DEFAULT_GREENHOUSE_HOST;
}

export function greenhouseHost(): string {
  return currentGreenhouseHost;
}

/**
 * Deep link to the Greenhouse person record for a candidate row, focused on
 * the application the row represents.
 *
 * Returns null unless both ids are present and well formed: CSV tenants and
 * rows synced before `ats_candidate_id` existed get no link rather than a
 * guessed one.
 */
export function greenhouseApplicationUrl(
  c: Pick<Candidate, 'candidate_id' | 'ats_candidate_id'>,
  host?: string | null
): string | null {
  const match = GH_APPLICATION_ID.exec(c.candidate_id ?? '');
  if (!match) return null;

  const personId = (c.ats_candidate_id ?? '').trim();
  if (!personId || !NUMERIC_ID.test(personId)) return null;

  const h = normalizeGreenhouseHost(host) ?? currentGreenhouseHost;
  return `https://${h}/people/${personId}?application_id=${match[1]}`;
}

/**
 * Deep link to the Greenhouse job dashboard for a requisition row.
 *
 * The internal key carries the job id (`gh-job-<jobId>`); the company's own
 * number ("JR900005") is what the row prints. CSV tenants and demo data get
 * no link rather than a guessed one.
 */
export function greenhouseJobUrl(
  req: Pick<Requisition, 'req_id'>,
  host?: string | null
): string | null {
  const match = GH_JOB_ID.exec(req.req_id ?? '');
  if (!match) return null;

  const h = normalizeGreenhouseHost(host) ?? currentGreenhouseHost;
  return `https://${h}/sdash/${match[1]}`;
}

/**
 * What to print for a candidate row.
 *
 * The name when the viewer's account resolved one (CandidateLabel applies the
 * mask). Otherwise a truthful label derived from the id — never a title-cased
 * id dressed up as a person.
 */
export function candidateRowLabel(
  resolvedName: string | null | undefined,
  candidateId: string
): string {
  const name = (resolvedName ?? '').trim();
  if (name) return name;

  const id = candidateId ?? '';

  const gh = GH_APPLICATION_ID.exec(id);
  if (gh) return `Application ${gh[1]}`;

  // Demo ids are `cand_<session>_<n>`: print the sequence number, never a name.
  const demo = /^cand_[a-z0-9]+_(\d+)$/i.exec(id);
  if (demo) return `Candidate ${Number(demo[1])}`;

  return id;
}
