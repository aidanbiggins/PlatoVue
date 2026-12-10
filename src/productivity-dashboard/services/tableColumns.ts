/**
 * Explicit column lists for the bulk table reads in `dbService.fetchAllRows`.
 *
 * `candidates.raw_data` is a jsonb blob of the untouched ATS payload. Nothing
 * in the client reads it (the only reference in `src/` is the write path,
 * which sets it to null), but it is the single largest column on the widest
 * table: selecting it costs ~1.3 MB per 10,000 rows over the wire. Every
 * other column is listed explicitly so a new server-side column can never
 * silently re-inflate the payload, and so this file is the one place to
 * update when the schema changes.
 *
 * Verified against the live schema (information_schema.columns) on
 * 2026-09-15: this is every column of `public.candidates` except `raw_data`.
 * `planned_start_at` added with migration 079 (2026-09-21).
 * `offer_expires_at` added with migration 088 (2026-09-28).
 * `removed_in_ats_at` added with migration 097 (2026-10-04).
 */
export const CANDIDATE_COLUMNS: readonly string[] = [
    'applied_at',
    'ats_candidate_id',
    'candidate_id',
    'credited_to_id',
    'current_stage',
    'current_stage_entered_at',
    'disposition',
    'first_contacted_at',
    'has_erroneous_hire_date',
    'hire_type',
    'hired_at',
    'interview_completed_at',
    'interview_scheduled_at',
    'is_hire',
    'is_prospect',
    'normalized_source',
    'offer_accepted_at',
    'offer_base_salary',
    'offer_currency',
    'offer_equity_amount',
    'offer_equity_type',
    'offer_expires_at',
    'offer_extended_at',
    'offer_rejected_at',
    'offer_sign_on_bonus',
    'offer_sign_on_bonus_amount',
    'offer_sign_on_bonus_currency',
    'organization_id',
    'planned_start_at',
    'raw_source',
    'raw_status',
    'req_id',
    'rejected_at',
    'rejection_reason',
    'removed_in_ats_at',
    'screened_at',
    'source',
    'source_type',
    'sourced_by_id',
    'synced_at',
    'transferred_at',
    'updated_at',
    'withdrawn_at',
];

/** PostgREST `select` string for a bulk read of `table`. */
export function selectFor(table: string): string {
    return table === 'candidates' ? CANDIDATE_COLUMNS.join(',') : '*';
}

/**
 * Server-side projections (src/shared/orgRowsLoader.ts): what a job running
 * outside the browser is allowed to pull out of the database.
 *
 * `benchmark` feeds the nightly cross-company job, which needs ids and dates
 * and nothing else: no person's name or email, no requisition title or
 * number (titles identify companies), no compensation, no raw ATS payload.
 * `assistant` feeds the fact-pack builder, which may see employees' display
 * names and emails (recruiters and hiring managers are staff, and email
 * aliases are how the pipeline tells one person from two; owner decision D6,
 * 2026-10-08) and requisition titles (the pack redacts them itself) but never
 * a candidate's name, email or offer terms. The candidates table carries no
 * name column since Release A, and neither of those purposes selects the offer amounts.
 *
 * Every list is explicit so a new column never silently joins a server read
 * (Codex adversarial review, 2026-10-08: `selectFor('users')` was `*`).
 */
export type ServerPurpose = 'benchmark' | 'assistant' | 'connector';

const CANDIDATE_OFFER_TERMS: readonly string[] = [
    'offer_base_salary',
    'offer_currency',
    'offer_equity_amount',
    'offer_equity_type',
    'offer_sign_on_bonus',
    'offer_sign_on_bonus_amount',
    'offer_sign_on_bonus_currency',
];

/** Candidate columns for either server purpose: the client's list without the offer terms. */
export const SERVER_CANDIDATE_COLUMNS: readonly string[] = CANDIDATE_COLUMNS.filter(c => !CANDIDATE_OFFER_TERMS.includes(c));

/** Requisition columns the metrics read, without the title, number, raw payload or comp band. */
const REQUISITION_METRIC_COLUMNS: readonly string[] = [
    'req_id',
    'organization_id',
    'status',
    'raw_status',
    'inferred_status',
    'is_acquisition',
    'opened_at',
    'closed_at',
    'first_opening_opened_at',
    'target_start_date',
    'openings_count',
    'hiring_manager_id',
    'recruiter_id',
    'function',
    'job_family',
    'level',
    'business_unit',
    'cost_center',
    'location_type',
    'location_region',
    'location_city',
    'posted_external_at',
    'posted_internal_at',
    'posting_checked_at',
    'synced_at',
];

/** The assistant also sees the title and number (the pack redacts them) and the raw payload the openings and headcount readers need. */
const REQUISITION_ASSISTANT_COLUMNS: readonly string[] = [...REQUISITION_METRIC_COLUMNS, 'req_title', 'req_number', 'raw_data'];

/** Event columns, both purposes. The loader drops free-text keys from `metadata` for the benchmark purpose. */
const EVENT_COLUMNS: readonly string[] = [
    'event_id',
    'organization_id',
    'candidate_id',
    'req_id',
    'event_type',
    'from_stage',
    'to_stage',
    'actor_user_id',
    'event_at',
    'metadata',
];

/** Staff columns without the person: id, role, team, reporting line and activity. */
const USER_METRIC_COLUMNS: readonly string[] = [
    'user_id',
    'organization_id',
    'role',
    'team',
    'manager_user_id',
    'recruiter_status',
    'last_activity_at',
    'ats_created_at',
];

const USER_ASSISTANT_COLUMNS: readonly string[] = [...USER_METRIC_COLUMNS, 'name', 'email'];

/**
 * Pay (owner decision 2026-10-18): the Claude connector may return each req's
 * pay band and each offer's pay to a caller who may see pay in the app. The
 * `connector` purpose is the only server read that selects these columns: the
 * assistant's list above is untouched, so pay never reaches a fact pack. The
 * snapshot builder splits the pay out of the rows (src/shared/payRows.ts) before
 * anything else reads them.
 */
export const REQUISITION_PAY_COLUMNS: readonly string[] = ['comp_band_min', 'comp_band_mid', 'comp_band_max', 'comp_currency'];
export const CANDIDATE_PAY_COLUMNS: readonly string[] = CANDIDATE_OFFER_TERMS;

export const SERVER_COLUMNS: Record<ServerPurpose, Record<string, readonly string[]>> = {
    benchmark: {
        requisitions: REQUISITION_METRIC_COLUMNS,
        candidates: SERVER_CANDIDATE_COLUMNS,
        events: EVENT_COLUMNS,
        users: USER_METRIC_COLUMNS,
    },
    assistant: {
        requisitions: REQUISITION_ASSISTANT_COLUMNS,
        candidates: SERVER_CANDIDATE_COLUMNS,
        events: EVENT_COLUMNS,
        users: USER_ASSISTANT_COLUMNS,
    },
    connector: {
        requisitions: [...REQUISITION_ASSISTANT_COLUMNS, ...REQUISITION_PAY_COLUMNS],
        candidates: [...SERVER_CANDIDATE_COLUMNS, ...CANDIDATE_PAY_COLUMNS],
        events: EVENT_COLUMNS,
        users: USER_ASSISTANT_COLUMNS,
    },
};

/** The columns a server read of `table` selects for `purpose`; a table with no list is refused rather than widened. */
export function serverColumns(table: string, purpose: ServerPurpose): readonly string[] {
    const columns = SERVER_COLUMNS[purpose]?.[table];
    if (!columns) throw new Error(`no server projection for ${table} (${purpose})`);
    return columns;
}

/** PostgREST `select` string for a server read of `table`. Never `*`. */
export function serverSelectFor(table: string, purpose: ServerPurpose): string {
    return serverColumns(table, purpose).join(',');
}
