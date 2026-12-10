/**
 * What kind of role a hire filled, read from its requisition: exempt status
 * and the level ladder (owner, 2026-10-11: "a switch for showing exempt vs
 * non-exempt", "a switch for seniority: S, P, and M").
 *
 *   Exempt status  the Greenhouse job custom field `exempt_status`
 *                  ("Exempt" / "Non-Exempt"), carried in raw_data.custom_fields
 *                  as the headcount field is (headcountKind.ts).
 *   Level ladder   the first letter of the job level when it is S, P or M
 *                  followed by a number ("S1", "P3", "M5").
 *
 * Anything else is "not recorded", never guessed.
 */
import type { Requisition } from '../types/entities';

export type ExemptStatus = 'exempt' | 'non-exempt' | 'unknown';
export type LevelLadder = 'S' | 'P' | 'M' | 'unknown';

export const EXEMPT_ORDER: ExemptStatus[] = ['non-exempt', 'exempt', 'unknown'];
export const LADDER_ORDER: LevelLadder[] = ['S', 'P', 'M', 'unknown'];

export const EXEMPT_LABEL: Record<ExemptStatus, string> = { exempt: 'Exempt', 'non-exempt': 'Non-exempt', unknown: 'Not recorded' };
export const LADDER_LABEL: Record<LevelLadder, string> = { S: 'S levels', P: 'P levels', M: 'M levels', unknown: 'No level' };

/** The requisition's exempt status from Greenhouse's custom field. */
export function exemptStatusOf(req: Pick<Requisition, 'raw_data'> | undefined): ExemptStatus {
  const custom = (req?.raw_data as { custom_fields?: unknown } | null | undefined)?.custom_fields;
  if (!custom || typeof custom !== 'object') return 'unknown';
  const value = (custom as Record<string, unknown>).exempt_status;
  if (typeof value !== 'string') return 'unknown';
  const v = value.trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (v === 'exempt') return 'exempt';
  if (v === 'non-exempt' || v === 'nonexempt') return 'non-exempt';
  return 'unknown';
}

const LADDER_RE = /^\s*([SPM])\s*\d/i;

/** The requisition's level ladder: S, P or M from a level such as "P3". */
export function levelLadderOf(req: Pick<Requisition, 'level'> | undefined): LevelLadder {
  const match = req?.level ? LADDER_RE.exec(req.level) : null;
  return match ? (match[1].toUpperCase() as LevelLadder) : 'unknown';
}
