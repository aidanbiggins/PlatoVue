/**
 * Raw Supabase rows to typed entities.
 *
 * Extracted from dbService so the ingest Worker can run it off the main
 * thread: rehydrating ~200k candidates Dates costs about a second, and it
 * used to cost it in the frame the user was waiting on.
 */

import { Requisition, Candidate, Event, User } from '../types';
import { currentOperationalStageEntry } from './openReqStatusService';

/** The four raw row sets exactly as they come back from Supabase (or the cache). */
export interface RawRowSet {
    requisitions: any[];
    candidates: any[];
    events: any[];
    users: any[];
}

/**
 * Transform raw Supabase rows into typed objects with Date rehydration.
 * CRITICAL: null must stay null - never convert to 1970 via new Date(null)
 */
function toNumberOrNull(v: unknown): number | null {
    if (v == null || v === '') return null;
    const n = typeof v === 'number' ? v : Number(v);
    return Number.isFinite(n) ? n : null;
}

function dedupeById<T extends Record<string, any>>(rows: T[], key: string): T[] {
    const seen = new Map<string, T>();
    for (const r of rows) {
        const k = r?.[key];
        if (k == null) { seen.set(`__${seen.size}`, r); continue; }
        seen.set(String(k), r); // last write wins: the freshest copy of a row
    }
    return seen.size === rows.length ? rows : Array.from(seen.values());
}

/** The earlier of the job's opened date and its first opening's, or whichever exists. */
export function firstOpenedAt(jobOpened: unknown, firstOpening: unknown): Date | null {
    const dates = [jobOpened, firstOpening]
        .map(v => (v ? new Date(v as string) : null))
        .filter((d): d is Date => !!d && Number.isFinite(d.getTime()));
    if (dates.length === 0) return null;
    return dates.reduce((a, b) => (b.getTime() < a.getTime() ? b : a));
}

export function transformRawData(reqsDataIn: any[], candsDataIn: any[], eventsDataIn: any[], usersDataIn: any[]) {
    // Belt and braces against unstable paging (see TABLE_ORDER_KEY).
    const reqsData = dedupeById(reqsDataIn, 'req_id');
    const candsData = dedupeById(candsDataIn, 'candidate_id');
    const eventsData = dedupeById(eventsDataIn, 'event_id');
    const usersData = dedupeById(usersDataIn, 'user_id');
    const requisitions: Requisition[] = reqsData.map((r: any) => ({
        ...r,
        // When the req first opened: the earlier of its first opening and the
        // job's own date. Greenhouse resets the job's opened_at when a req is
        // reopened (to fix an offer letter, say), so read raw it made a reopen
        // look like a new req and restarted its age. Every surface reads this
        // one date; the ATS value is kept beside it.
        opened_at: firstOpenedAt(r.opened_at, r.first_opening_opened_at),
        ats_opened_at: r.opened_at ? new Date(r.opened_at) : null,
        closed_at: r.closed_at ? new Date(r.closed_at) : null,
        first_opening_opened_at: r.first_opening_opened_at ? new Date(r.first_opening_opened_at) : null,
        target_start_date: r.target_start_date ? new Date(r.target_start_date) : null,
        posted_external_at: r.posted_external_at ? new Date(r.posted_external_at) : null,
        posted_internal_at: r.posted_internal_at ? new Date(r.posted_internal_at) : null,
        posting_checked_at: r.posting_checked_at ? new Date(r.posting_checked_at) : null,
        // Postgres NUMERIC arrives as a string
        comp_band_min: toNumberOrNull(r.comp_band_min),
        comp_band_mid: toNumberOrNull(r.comp_band_mid),
        comp_band_max: toNumberOrNull(r.comp_band_max),
    }));

    const candidates: Candidate[] = candsData.map(({ name: _legacyName, ...c }: any) => ({
        ...c,
        // A row never carries a name: the column is gone from the select list and
        // from the table, and a widened select=* on an older database must not
        // bring one back.
        // Read back explicitly: hire classification depends on it, and a null
        // column must stay undefined rather than become the string "null".
        raw_status: c.raw_status ?? undefined,
        applied_at: c.applied_at ? new Date(c.applied_at) : null,
        first_contacted_at: c.first_contacted_at ? new Date(c.first_contacted_at) : null,
        current_stage_entered_at: c.current_stage_entered_at ? new Date(c.current_stage_entered_at) : null,
        hired_at: c.hired_at ? new Date(c.hired_at) : null,
        offer_extended_at: c.offer_extended_at ? new Date(c.offer_extended_at) : null,
        offer_accepted_at: c.offer_accepted_at ? new Date(c.offer_accepted_at) : null,
        planned_start_at: c.planned_start_at ? new Date(c.planned_start_at) : null,
        // A calendar date: read at local noon so it never shows as the day before west of UTC.
        offer_expires_at: c.offer_expires_at ? new Date(`${String(c.offer_expires_at).slice(0, 10)}T12:00:00`) : null,
        offer_declined_at: c.offer_rejected_at ? new Date(c.offer_rejected_at) : null,
        rejected_at: c.rejected_at ? new Date(c.rejected_at) : null,
        withdrawn_at: c.withdrawn_at ? new Date(c.withdrawn_at) : null,
        transferred_at: c.transferred_at ? new Date(c.transferred_at) : null,
        removed_in_ats_at: c.removed_in_ats_at ? new Date(c.removed_in_ats_at) : null,
        offer_base_salary: toNumberOrNull(c.offer_base_salary),
        offer_equity_amount: toNumberOrNull(c.offer_equity_amount),
        offer_sign_on_bonus_amount: toNumberOrNull(c.offer_sign_on_bonus_amount),
        offer_sign_on_bonus_currency: c.offer_sign_on_bonus_currency ?? null,
    }));

    const eventList: Event[] = eventsData.map((e: any) => {
        // The DB column is jsonb `metadata`; every reader (and the CSV export)
        // uses `metadata_json`. Normalize to one field on the way in.
        const { metadata, ...rest } = e;
        return {
            ...rest,
            event_at: new Date(e.event_at),
            metadata_json: metadata == null
                ? (e.metadata_json ?? null)
                : (typeof metadata === 'string' ? metadata : JSON.stringify(metadata)),
        };
    });

    const userList: User[] = usersData.map((u: any) => ({
        ...u,
        last_activity_at: u.last_activity_at ? new Date(u.last_activity_at) : null,
        ats_created_at: u.ats_created_at ? new Date(u.ats_created_at) : null,
    }));

    const stageEvents = new Map<string, Event[]>();
    for (const event of eventList) {
        if (event.event_type !== 'STAGE_CHANGE' || !event.candidate_id.startsWith('gh-app-')) continue;
        const key = JSON.stringify([event.req_id, event.candidate_id]);
        const bucket = stageEvents.get(key) || [];
        bucket.push(event); stageEvents.set(key, bucket);
    }
    const cutoff = new Date();
    for (const candidate of candidates) {
        if (candidate.candidate_id.startsWith('gh-app-')) candidate.current_stage_entered_at = currentOperationalStageEntry(candidate, stageEvents.get(JSON.stringify([candidate.req_id, candidate.candidate_id])) || [], cutoff);
    }
    return { requisitions, candidates, events: eventList, users: userList };
}
