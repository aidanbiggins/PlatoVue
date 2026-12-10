/**
 * Headcount kind: is a requisition a new position, a backfill, or
 * unbudgeted? One mapping for every screen and file that says so (the
 * weekly hiring update, the Leader view's open roles and their downloads).
 *
 * `headcount_type` wins when the source set it (a CSV import; saved in
 * raw_data.headcount_type because requisitions has no such column). Only
 * its known values count: an import alias can put "Regular" or "Full Time"
 * there, which is a different field. Greenhouse never sets it: it carries
 * the answer on the job custom field `additional_headcount_or_replacement`,
 * whose values are mapped below.
 * "Unapproved Position" is an unbudgeted role. Anything else, including
 * Intern and Contractor headcount, which is none of the three, stays
 * Unspecified rather than being guessed, and screens show what the source
 * wrote.
 */
import type { Requisition } from '../types/entities';
import { HeadcountType } from '../types/entities';

/** New headcount, a backfill, an unbudgeted role, or the source did not say. */
export type HeadcountKind = 'New' | 'Backfill' | 'Unbudgeted' | 'Unspecified';

export const HEADCOUNT_KIND_ORDER: HeadcountKind[] = ['New', 'Backfill', 'Unbudgeted', 'Unspecified'];

export const HEADCOUNT_GROUP_LABEL: Record<HeadcountKind, string> = {
  New: 'New positions',
  Backfill: 'Backfills',
  Unbudgeted: 'Unbudgeted positions',
  Unspecified: 'Unspecified',
};

type HeadcountSource = Pick<Requisition, 'headcount_type' | 'raw_data'>;

const HEADCOUNT_TYPES = new Set<string>(Object.values(HeadcountType));

/** The source's headcount type when it is one this app knows; null otherwise. */
function typedHeadcount(req: HeadcountSource): HeadcountType | null {
  const saved = (req.raw_data as { headcount_type?: unknown } | null | undefined)?.headcount_type;
  const value = req.headcount_type ?? (typeof saved === 'string' ? saved : null);
  return value && HEADCOUNT_TYPES.has(value) ? (value as HeadcountType) : null;
}

export function headcountKindOf(req: HeadcountSource | undefined): HeadcountKind {
  if (!req) return 'Unspecified';

  const typed = typedHeadcount(req);
  if (typed === HeadcountType.New) return 'New';
  if (typed === HeadcountType.Backfill) return 'Backfill';
  if (typed) return 'Unspecified';

  const raw = readHeadcountCustomField(req.raw_data);
  if (!raw) return 'Unspecified';
  switch (raw.trim().toLowerCase()) {
    case 'new headcount':
    case 'addition':
    case 'new':
      return 'New';
    case 'backfill':
    case 'post for competitive fill':
      return 'Backfill';
    case 'unapproved position':
      return 'Unbudgeted';
    default:
      return 'Unspecified';
  }
}

/** What the source wrote for new-or-backfill, as written; null when it wrote nothing. */
export function headcountRecordedOf(req: HeadcountSource | undefined): string | null {
  if (!req) return null;
  return typedHeadcount(req) ?? readHeadcountCustomField(req.raw_data)?.trim() ?? null;
}

/** One role's kind as a screen or a file names it: the category, else what the source wrote, else "Not recorded". */
export function headcountLabel(kind: HeadcountKind, recorded: string | null): string {
  switch (kind) {
    case 'New': return 'New position';
    case 'Backfill': return 'Backfill';
    case 'Unbudgeted': return 'Unbudgeted';
    default: return recorded ?? 'Not recorded';
  }
}

function readHeadcountCustomField(rawData: Record<string, unknown> | null | undefined): string | null {
  if (!rawData || typeof rawData !== 'object') return null;
  const custom = (rawData as { custom_fields?: unknown }).custom_fields;
  if (!custom || typeof custom !== 'object') return null;
  const value = (custom as Record<string, unknown>).additional_headcount_or_replacement;
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}
