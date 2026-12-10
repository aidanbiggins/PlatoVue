/**
 * payRows — pay for the Claude connector, kept apart from every other row.
 *
 * Owner decision 2026-10-18: the connector may return each req's pay band and
 * each offer's pay, but only to a caller who may see pay in the app (an admin,
 * or a member whose access row does not hide offer pay; server/mcpAccess.mjs
 * maySeePay). So pay is never a column of the rows the packs, the snapshot's
 * requisitions/candidates streams, `ask` or the name overlay read. The
 * snapshot builder loads the `connector` projection once, calls splitPay to
 * lift the pay out of the raw rows (and off them), and stores it as its own
 * `pay` stream, whose chunks migration 128 shows only to someone who may see
 * pay. Tools join it back in by id, only behind the gate.
 *
 * A value the database holds as null stays null. Nothing is derived: the band
 * midpoint is the one the req publishes, never (min + max) / 2.
 */

import { CANDIDATE_PAY_COLUMNS, REQUISITION_PAY_COLUMNS } from '../productivity-dashboard/services/tableColumns';
import type { RawOrgRows, Row } from './orgRowsLoader';

export interface ReqBand {
  min: number | null;
  mid: number | null;
  max: number | null;
  currency: string | null;
}

export interface OfferPay {
  base_salary: number | null;
  /** Currency of the base salary. */
  currency: string | null;
  sign_on_bonus: boolean | null;
  sign_on_bonus_amount: number | null;
  sign_on_bonus_currency: string | null;
  equity_amount: number | null;
  equity_type: string | null;
}

/** One line of the snapshot's `pay` stream. */
export type PayLine =
  | ({ kind: 'band'; req_id: string } & ReqBand)
  | ({ kind: 'offer'; candidate_id: string } & OfferPay);

export interface PayLookup {
  bands: ReadonlyMap<string, ReqBand>;
  offers: ReadonlyMap<string, OfferPay>;
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null);

/**
 * Lifts the pay out of the raw rows: returns the pay lines and deletes every
 * pay column from the rows, so nothing downstream can carry it. Rows with no
 * pay value at all add no line.
 */
export function splitPay(raw: RawOrgRows): PayLine[] {
  const lines: PayLine[] = [];
  for (const r of raw.requisitions) {
    const band: ReqBand = { min: num(r.comp_band_min), mid: num(r.comp_band_mid), max: num(r.comp_band_max), currency: str(r.comp_currency) };
    for (const column of REQUISITION_PAY_COLUMNS) delete (r as Row)[column];
    if (band.min !== null || band.mid !== null || band.max !== null || band.currency !== null) lines.push({ kind: 'band', req_id: String(r.req_id), ...band });
  }
  for (const c of raw.candidates) {
    const pay: OfferPay = {
      base_salary: num(c.offer_base_salary),
      currency: str(c.offer_currency),
      sign_on_bonus: bool(c.offer_sign_on_bonus),
      sign_on_bonus_amount: num(c.offer_sign_on_bonus_amount),
      sign_on_bonus_currency: str(c.offer_sign_on_bonus_currency),
      equity_amount: num(c.offer_equity_amount),
      equity_type: str(c.offer_equity_type),
    };
    for (const column of CANDIDATE_PAY_COLUMNS) delete (c as Row)[column];
    if (Object.values(pay).some(v => v !== null)) lines.push({ kind: 'offer', candidate_id: String(c.candidate_id), ...pay });
  }
  return lines;
}

export function payLookup(lines: readonly PayLine[]): PayLookup {
  const bands = new Map<string, ReqBand>();
  const offers = new Map<string, OfferPay>();
  for (const line of lines) {
    if (line.kind === 'band') {
      const { kind: _kind, req_id: reqId, ...band } = line;
      bands.set(reqId, band);
    } else if (line.kind === 'offer') {
      const { kind: _kind, candidate_id: candidateId, ...pay } = line;
      offers.set(candidateId, pay);
    }
  }
  return { bands, offers };
}
