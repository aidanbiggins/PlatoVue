// Offer outcomes written from an application's COMPLETE offer list.
//
// A sync page lists only the offers that changed. persistOffers used to write
// only what a page showed (an acceptance, a first-sent date) and never clear
// anything, so:
//   * an offer accepted and later reopened in Greenhouse (status back to
//     Created, resolved_at null) kept its acceptance and its hire here, and
//   * an acceptance or first-sent date that moved left the old
//     OFFER_ACCEPTED / OFFER_EXTENDED event beside the new one (event ids
//     embed the timestamp), so one application carried two acceptances.
// With the application's full list in hand (greenhouse-backfill re-reads it
// for every application on a v3 page) the outcome is exact: what Greenhouse
// says now is written, a cleared acceptance included, and every offer event of
// that application the list no longer produces is removed.
//
// Pure: no Deno-only imports, so Jest runs it (src/lib/__tests__/greenhouseOfferExact.test.ts).

/** What an exact read writes for the acceptance (offer_accepted_at, hired_at). */
export type ExactAcceptance = 'write' | 'clear' | 'keep';

/**
 * 'write' when the list holds an accepted offer. With none: 'clear', except on
 * an application Greenhouse itself marks hired, which keeps what it has (a
 * hire is never taken away on the strength of an offer list alone).
 */
export function exactAcceptance(acceptedAt: string | null, disposition: string | null): ExactAcceptance {
  if (acceptedAt) return 'write';
  return disposition === 'Hired' ? 'keep' : 'clear';
}

/** Offer event ids of one application: gh-evt-<app>-offer_<kind>-<ms> (_shared/greenhouse.ts ghEventRow). */
export function offerEventPrefix(applicationId: number): string {
  return `gh-evt-${applicationId}-offer_`;
}

/**
 * The application's stored offer events the exact list no longer produces.
 * Only ids under the application's own offer prefix are ever returned, and an
 * acceptance the 'keep' rule holds on to is not removed.
 */
export function staleOfferEventIds(
  applicationId: number,
  storedIds: readonly string[],
  keepIds: ReadonlySet<string>,
  acceptance: ExactAcceptance,
): string[] {
  const prefix = offerEventPrefix(applicationId);
  return storedIds.filter((id) => {
    if (!id.startsWith(prefix) || keepIds.has(id)) return false;
    if (acceptance === 'keep' && id.startsWith(`${prefix}accepted-`)) return false;
    return true;
  });
}
