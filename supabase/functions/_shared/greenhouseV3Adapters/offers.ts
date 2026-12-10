// Harvest v3 → v1-shaped offers, for persistOffers
// (greenhouse-backfill/index.ts). Pure mapper + GET-only fetcher. Wired into
// greenhouse-backfill through activityPages.ts (step 3).
//
// persistOffers is the only source of hired_at, offer_accepted_at,
// planned_start_at and offer declines, and it compares status in lower case
// ('accepted', 'rejected', 'declined'). v3 says 'Accepted': without this
// adapter every hire disappears.
//
// ┌─────────────────────────┬────────────────────────────────────┬─────────────────────────────────────────────────────┐
// │ v1 field read by persist│ v3 source                          │ Difference / risk                                   │
// ├─────────────────────────┼────────────────────────────────────┼─────────────────────────────────────────────────────┤
// │ id, application_id      │ id, application_id                 │ Same ids assumed (verify).                          │
// │ status                  │ status via V3_TO_V1_OFFER_STATUS:  │ Created → 'unresolved' (v1's word); unknown values  │
// │                         │ Created/Accepted/Rejected/         │ are lower-cased and counted.                        │
// │                         │ Deprecated → lower-case v1 words   │                                                     │
// │ sent_at                 │ sent_on → YYYY-MM-DD               │ The v1 docs show sent_at as a DATE ("2018-06-07"),  │
// │                         │                                    │ so OFFER_EXTENDED ids (gh-evt-<app>-offer_extended- │
// │                         │                                    │ <ms of the date>) stay identical when the dates     │
// │                         │                                    │ agree. If Contoso's stored v1 sent_at carried a     │
// │                         │                                    │ time of day, every OFFER_EXTENDED id changes: check │
// │                         │                                    │ before cutover. A v3 value with a non-midnight time │
// │                         │                                    │ is truncated to its date and counted.               │
// │ starts_at               │ starts_on → YYYY-MM-DD             │ v1 was a date too.                                  │
// │ resolved_at             │ resolved_at (verbatim)             │ Same. OFFER_ACCEPTED / OFFER_DECLINED ids embed it. │
// │ custom_fields{key: v}   │ custom_fields{name_key: {name,     │ Flattened to value AND re-keyed by the v1 slug of   │
// │   (flat values,         │   type, value}} → slug(name) →     │ the display name (common.ts customFieldsToV1), the  │
// │   keyed by a slug of    │   value                            │ same rule jobs use. Without the value unwrap,       │
// │   the display name)     │                                    │ persist's customFieldValue returns the field LABEL  │
// │                         │                                    │ when value is null. Without the re-key, every       │
// │                         │                                    │ default/rule key misses: a tenant's v3 name_keys are │
// │                         │                                    │ "annual_salary", "expire_date_offer_1700000003…"    │
// │                         │                                    │ where v1 said "compensation", "expire_date" (in a   │
// │                         │                                    │ shadow run, salaries, expiries, sign-on flags and   │
// │                         │                                    │ equity amounts all came out null).                  │
// │                         │                                    │ Currency → {value, unit}.                           │
// │ start_date              │ (not sent)                         │ Webhook-only spelling; persist prefers starts_at.   │
// └─────────────────────────┴────────────────────────────────────┴─────────────────────────────────────────────────────┘
//
// All versions are fetched (no current_only), like v1 /offers, because
// persist takes the EARLIEST sent date across versions.
// Delta: v1 `updated_after=<iso>` → v3 `updated_at=gte|<iso>`.
// Private data: with a `sub` user lacking the private-data permission, v3
// returns an EMPTY list, not 403. The caller must treat "zero offers on a
// full pass" as an error, never as "no hires".

import type { HarvestV3Page, V3Session } from '../greenhouseV3.ts';
import { customFieldsToV1 } from './common.ts';
import { bump, dateOnly, fetchV3ByIds, paginateV3List, type V3PassStart } from './v3Fetch.ts';

export interface V3CustomFieldValue {
  name?: string | null;
  type?: string | null;
  value?: unknown;
}

export interface V3Offer {
  id: number;
  application_id: number | null;
  version?: number | null;
  status?: string | null;
  sent_on?: string | null;
  starts_on?: string | null;
  resolved_at?: string | null;
  custom_fields?: Record<string, V3CustomFieldValue | null> | null;
}

/** Exactly what persistOffers reads. */
export interface V1Offer {
  id: number;
  application_id?: number;
  sent_at?: string | null;
  resolved_at?: string | null;
  starts_at?: string | null;
  status?: string;
  custom_fields?: Record<string, unknown> | null;
}

export type OfferDifference =
  | 'skipped_no_application'
  | 'status_unknown_lowercased'
  | 'sent_on_had_time'
  | 'starts_on_had_time'
  | 'sent_on_unparseable'
  | 'starts_on_unparseable'
  | 'custom_field_not_keyed_shape';

export type OfferReport = Partial<Record<OfferDifference, number>>;

/**
 * v3 offer status → v1 status. persist checks 'accepted' (hire) and
 * 'rejected' / 'declined' (closed without acceptance). 'unresolved' and
 * 'deprecated' are v1's own words for the other two.
 */
export const V3_TO_V1_OFFER_STATUS: Readonly<Record<string, string>> = {
  created: 'unresolved',
  accepted: 'accepted',
  rejected: 'rejected',
  deprecated: 'deprecated',
};

/**
 * v3 keyed custom fields ({name_key: {name, type, value}}) → v1 flat
 * ({slug of display name: value}), exactly as jobs do (common.ts
 * customFieldsToV1). An entry not in the documented keyed shape keeps its
 * name_key and raw value, and is counted.
 */
export function flattenCustomFields(
  cf: Record<string, V3CustomFieldValue | null> | null | undefined,
  report: OfferReport = {},
): Record<string, unknown> | null {
  if (cf == null || typeof cf !== 'object') return null;
  for (const field of Object.values(cf)) {
    const keyed = field != null && typeof field === 'object' && !Array.isArray(field) && ('value' in field || 'type' in field);
    if (!keyed) bump(report, 'custom_field_not_keyed_shape');
  }
  return customFieldsToV1(cf);
}

export function offerToV1(o: V3Offer, report: OfferReport = {}): V1Offer | null {
  if (o.application_id == null) {
    bump(report, 'skipped_no_application');
    return null;
  }
  const raw = (o.status ?? '').trim();
  let status = V3_TO_V1_OFFER_STATUS[raw.toLowerCase()];
  if (status === undefined) {
    status = raw.toLowerCase();
    if (raw) bump(report, 'status_unknown_lowercased');
  }
  const sent = dateOnly(o.sent_on);
  if (sent.hadTime) bump(report, 'sent_on_had_time');
  if (o.sent_on && !sent.date) bump(report, 'sent_on_unparseable');
  const starts = dateOnly(o.starts_on);
  if (starts.hadTime) bump(report, 'starts_on_had_time');
  if (o.starts_on && !starts.date) bump(report, 'starts_on_unparseable');

  return {
    id: o.id,
    application_id: o.application_id,
    sent_at: sent.date,
    resolved_at: o.resolved_at ?? null,
    starts_at: starts.date,
    status,
    custom_fields: flattenCustomFields(o.custom_fields, report),
  };
}

/**
 * A page of offers in v1 order: oldest version first (version, then id).
 * persistOffers settles ties on sent date by row order (the later row wins
 * salary, terms, proposed start and expiry); v1 listed an application's
 * versions oldest first, v3 pages do not. Applications whose versions
 * share a sent date (or have none) took the superseded version's salary
 * until this sort.
 */
export function offersToV1(rows: V3Offer[]): { rows: V1Offer[]; report: OfferReport } {
  const report: OfferReport = {};
  const out: V1Offer[] = [];
  const ordered = [...rows].sort((a, b) => (a.version ?? 0) - (b.version ?? 0) || a.id - b.id);
  for (const o of ordered) {
    const v1 = offerToV1(o, report);
    if (v1) out.push(v1);
  }
  return { rows: out, report };
}

/** /v3/offers pages, every version; delta by updated_at. */
export function fetchV3Offers(session: V3Session, start: V3PassStart): AsyncGenerator<HarvestV3Page<V3Offer>> {
  return paginateV3List<V3Offer>(session, '/v3/offers', 'updated_at', start);
}

/**
 * Every offer (every version) of the given applications, in v1 shape and v1
 * order. A sync page lists only the offers that changed, so it cannot say an
 * application no longer has an accepted offer; its full list can
 * (greenhouseOfferExact.ts). Applications with no offer at all are simply
 * absent from the result.
 */
export async function fetchV3OffersForApplicationsV1(session: V3Session, applicationIds: Iterable<number>): Promise<V1Offer[]> {
  const rows = await fetchV3ByIds<V3Offer>(session, '/v3/offers', 'application_ids', applicationIds);
  return offersToV1(rows).rows;
}
