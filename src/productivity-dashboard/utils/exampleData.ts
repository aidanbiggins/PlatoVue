/**
 * The first-run "See it with example data" button's data: Tallowbrook, the
 * landing's fictional company (buildDemoRows with DEMO_SEED), as of the
 * visitor's clock, written as the four CSV files the import already reads.
 * The landing, the first-visit proof and the Ask eval use the same company.
 *
 * What the CSV import changes about it:
 * - Ids. Requisition, candidate, user and event ids are global keys in the
 *   database and the save is an upsert, so two organizations loading the
 *   same ids would overwrite each other. Every load gets its own session
 *   (as generateSampleData's does) and every id, and every reference to one,
 *   is rewritten with it. Candidates are numbered `cand_<session>_<n>`, the
 *   shape the app prints as "Candidate n"; the landing's `gh-app-` hires
 *   would read as Greenhouse applications here.
 * - Stage names. Each stage is written as the canonical stage
 *   DEMO_STAGE_MAPPINGS maps it to (SCREEN, HM_SCREEN...), as the full demo
 *   writes its stages. normalizeStage reads those names with no mapping, and
 *   the mapping the import suggests is not saved with the organization (for
 *   any CSV import), so this is what keeps every stage read on the next
 *   visit. The screens label canonical stages the way Tallowbrook names them.
 * - Fields. Only what the import reads and the save keeps: the openings are
 *   carried as the count still open (open_openings), and the columns the
 *   save drops (posting dates, offer expiry, opening records, source
 *   category, credit) are left out, so a reload has the same rows.
 * - Names. Candidates carry no name, email or phone, as the generator's do:
 *   nothing for the privacy prompt to ask about and nothing to send anywhere.
 *   Staff names are on the user rows, as with any import.
 *
 * Every timestamp is one of Tallowbrook's own; none is added here.
 */
import Papa from 'papaparse';
import { buildDemoRows, DEMO_SEED, DEMO_STAGE_MAPPINGS } from '../../components/landing/demo/demoDataset';

export interface ExampleDataCsv {
  requisitions: string;
  candidates: string;
  events: string;
  users: string;
}

type Row = Record<string, unknown>;

/**
 * Tallowbrook's stage name → the canonical stage it maps to, written in its
 * place (see above). Its interview and scorecard events already carry the
 * canonical stage, which stays as it is.
 */
const STAGE_NAMES = new Map<string, string>(DEMO_STAGE_MAPPINGS.flatMap(m => [[m.atsStage, m.canonicalStage], [m.canonicalStage, m.canonicalStage]]));

const USER_COLUMNS = ['user_id', 'name', 'role', 'team', 'manager_user_id', 'email'];
const REQ_COLUMNS = [
  'req_id', 'req_number', 'req_title', 'function', 'job_family', 'level', 'location_type', 'location_region', 'location_city',
  'comp_band_min', 'comp_band_max', 'opened_at', 'closed_at', 'status', 'hiring_manager_id', 'recruiter_id', 'business_unit',
  'headcount_type', 'priority', 'target_start_date', 'candidate_slate_required', 'search_firm_used', 'open_openings',
];
const CANDIDATE_COLUMNS = [
  'candidate_id', 'req_id', 'source', 'applied_at', 'first_contacted_at', 'current_stage', 'current_stage_entered_at',
  'disposition', 'hired_at', 'rejected_at', 'withdrawn_at', 'offer_extended_at', 'offer_accepted_at', 'offer_declined_at',
  'planned_start_at', 'rejection_reason', 'sourced_by_id',
];
// metadata_json last: the demo snapshot reader (parseDemoDataForSnapshots)
// splits event lines on commas, so the quoted JSON must come after event_at.
const EVENT_COLUMNS = ['event_id', 'candidate_id', 'req_id', 'event_type', 'from_stage', 'to_stage', 'actor_user_id', 'event_at', 'metadata_json'];

const SESSION_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** Six lowercase letters and digits, new for each load. */
export function newExampleSessionId(): string {
  const bytes = new Uint8Array(6);
  const crypto = (globalThis as { crypto?: Crypto }).crypto;
  if (crypto?.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, b => SESSION_ALPHABET[b % SESSION_ALPHABET.length]).join('');
}

/** Old id → new id for one table; an id the table does not hold is a bug, not data. */
function idMap(rows: Row[], key: string, newId: (index: number) => string) {
  const map = new Map<string, string>();
  rows.forEach((row, index) => map.set(String(row[key]), newId(index + 1)));
  const to = (id: unknown): string => {
    const mapped = map.get(String(id));
    if (mapped === undefined) throw new Error(`Example data: no ${key} ${String(id)}`);
    return mapped;
  };
  return { to, orNull: (id: unknown): string | null => (id == null || id === '' ? null : to(id)) };
}

const stageName = (stage: unknown): unknown => {
  if (stage == null || stage === '') return null;
  const canonical = STAGE_NAMES.get(String(stage));
  if (canonical === undefined) throw new Error(`Example data: no stage mapping for ${String(stage)}`);
  return canonical;
};

const toCsv = (rows: Row[], columns: string[]) =>
  Papa.unparse({ fields: columns, data: rows.map(row => columns.map(column => (row[column] == null ? '' : row[column]))) }, { newline: '\n' });

/**
 * Tallowbrook as of `now`, as the four CSV files the import reads, with
 * every id carrying `sessionId` (letters and digits only).
 */
export function buildExampleDataCsv(now: Date, sessionId: string = newExampleSessionId()): ExampleDataCsv {
  if (!/^[a-z0-9]+$/.test(sessionId)) throw new Error('Example data: the session id must be lowercase letters and digits');
  const rows = buildDemoRows(now, DEMO_SEED);
  const user = idMap(rows.users, 'user_id', n => `user_${sessionId}_${n}`);
  const req = idMap(rows.requisitions, 'req_id', n => `req_${sessionId}_${n}`);
  const candidate = idMap(rows.candidates, 'candidate_id', n => `cand_${sessionId}_${n}`);
  const event = idMap(rows.events, 'event_id', n => `ev_${sessionId}_${n}`);

  const users = rows.users.map(u => ({ ...u, user_id: user.to(u.user_id), manager_user_id: user.orNull(u.manager_user_id) }));

  const requisitions = rows.requisitions.map(r => {
    const openings = (r.raw_data as { openings?: Array<{ status?: string }> } | null)?.openings;
    return {
      ...r,
      req_id: req.to(r.req_id),
      hiring_manager_id: user.orNull(r.hiring_manager_id),
      recruiter_id: user.orNull(r.recruiter_id),
      open_openings: Array.isArray(openings) ? openings.filter(o => o.status === 'open').length : null,
    };
  });

  const candidates = rows.candidates.map(c => ({
    ...c,
    candidate_id: candidate.to(c.candidate_id),
    req_id: req.to(c.req_id),
    current_stage: stageName(c.current_stage),
    // The candidates file names a declined offer's date offer_declined_at.
    offer_declined_at: c.offer_rejected_at,
    sourced_by_id: user.orNull(c.sourced_by_id),
  }));

  const events = rows.events.map(e => {
    const metadata = e.metadata as Row | null;
    let metadataJson: string | null = null;
    if (metadata) {
      const m: Row = { ...metadata };
      if (Array.isArray(m.interviewer_ids)) m.interviewer_ids = m.interviewer_ids.map(id => user.to(id));
      if (m.interviewer_id != null) m.interviewer_id = user.to(m.interviewer_id);
      if (m.responses && typeof m.responses === 'object') {
        m.responses = Object.fromEntries(Object.entries(m.responses as Row).map(([id, answer]) => [user.to(id), answer]));
      }
      if ('rebooked_from' in m) m.rebooked_from = event.orNull(m.rebooked_from);
      metadataJson = JSON.stringify(m);
    }
    return {
      ...e,
      event_id: event.to(e.event_id),
      candidate_id: candidate.to(e.candidate_id),
      req_id: req.to(e.req_id),
      actor_user_id: user.orNull(e.actor_user_id),
      from_stage: stageName(e.from_stage),
      to_stage: stageName(e.to_stage),
      metadata_json: metadataJson,
    };
  });

  return {
    requisitions: toCsv(requisitions, REQ_COLUMNS),
    candidates: toCsv(candidates, CANDIDATE_COLUMNS),
    events: toCsv(events, EVENT_COLUMNS),
    users: toCsv(users, USER_COLUMNS),
  };
}
