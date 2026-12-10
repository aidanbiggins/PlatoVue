import type { Requisition } from '../types/entities';

/**
 * What to call a req in the UI: the company's own number ("JR12345") when the
 * ATS supplied one, otherwise the internal key. Never use this for joins.
 */
export function reqDisplayId(req: Pick<Requisition, 'req_id' | 'req_number'>): string {
  const n = req.req_number?.trim();
  return n && n.length > 0 ? n : req.req_id;
}

/** Said where a req has no number of its own; its internal id goes in the tooltip. */
export const NO_REQ_NUMBER = 'No req number';

/**
 * The req's own number, or null when the ATS or CSV supplied none. A blank
 * number reads 'No req number' (muted, the id in its title), never the id.
 */
export function ownReqNumber(req: Pick<Requisition, 'req_number'>): string | null {
  const n = req.req_number?.trim();
  return n ? n : null;
}

/**
 * For a row that already carries its display id (reqDisplayId, as Leader View
 * rows and snapshots do): its own number, or null when that id fell back to
 * the internal key.
 */
export function rowReqNumber(row: { reqId: string; reqNumber: string | null }): string | null {
  const n = row.reqNumber?.trim();
  return n && n !== row.reqId ? n : null;
}

/** A heading for a req: "JR123 — Title", or the title alone when it has no number (never the internal id). */
export function reqHeading(req: Pick<Requisition, 'req_number' | 'req_title'>): string {
  const n = ownReqNumber(req);
  return n ? `${n} \u2014 ${req.req_title}` : req.req_title;
}

/** A row's req number as a string label: its own, else 'No req number'. */
export function rowReqLabel(row: { reqId: string; reqNumber: string | null }): string {
  return rowReqNumber(row) ?? NO_REQ_NUMBER;
}
