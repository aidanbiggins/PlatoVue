/**
 * Stage 2: Data Boundary Scanner
 *
 * Single-pass scan of all entities. For each date field, computes min/max/completeness%.
 * Flags likelyTruncated if totalRows >= 49,900 (iCIMS export cap).
 */
import { Requisition, Candidate, Event } from '../../types';
import type { DataBoundaryMeta, FieldBoundary } from '../../types/enrichmentTypes';

/** iCIMS exports cap at ~50K rows. Flag truncation near that threshold. */
const ICIMS_TRUNCATION_THRESHOLD = 49_900;

// ===== PUBLIC API =====

/**
 * Scan all entities and compute date field boundaries + completeness.
 *
 * Pure function — does not mutate inputs.
 */
export function scanDataBoundaries(
  requisitions: Requisition[],
  candidates: Candidate[],
  events: Event[]
): DataBoundaryMeta {
  const boundaries: FieldBoundary[] = [];

  // Requisition date fields
  boundaries.push(scanField('requisitions.opened_at', requisitions, r => r.opened_at));
  boundaries.push(scanField('requisitions.closed_at', requisitions, r => r.closed_at));

  // Candidate date fields
  boundaries.push(scanField('candidates.applied_at', candidates, c => c.applied_at));
  boundaries.push(scanField('candidates.hired_at', candidates, c => c.hired_at));
  boundaries.push(scanField('candidates.offer_extended_at', candidates, c => c.offer_extended_at));
  boundaries.push(scanField('candidates.offer_accepted_at', candidates, c => c.offer_accepted_at));
  boundaries.push(scanField('candidates.first_contacted_at', candidates, c => c.first_contacted_at));

  // Event date field
  boundaries.push(scanField('events.event_at', events, e => e.event_at));

  // Compute overall min/max across all fields
  let overallMin: Date | null = null;
  let overallMax: Date | null = null;
  for (const b of boundaries) {
    if (b.minDate && (!overallMin || b.minDate < overallMin)) overallMin = b.minDate;
    if (b.maxDate && (!overallMax || b.maxDate > overallMax)) overallMax = b.maxDate;
  }

  const totalRows = requisitions.length + candidates.length + events.length;
  const likelyTruncated =
    candidates.length >= ICIMS_TRUNCATION_THRESHOLD ||
    events.length >= ICIMS_TRUNCATION_THRESHOLD;

  return {
    overallMinDate: overallMin,
    overallMaxDate: overallMax,
    totalRows,
    likelyTruncated,
    fieldBoundaries: boundaries,
  };
}

// ===== INTERNAL =====

function scanField<T>(
  fieldName: string,
  items: T[],
  accessor: (item: T) => Date | null | undefined
): FieldBoundary {
  let min: Date | null = null;
  let max: Date | null = null;
  let nullCount = 0;
  const total = items.length;

  for (const item of items) {
    const val = accessor(item);
    if (val == null) {
      nullCount++;
      continue;
    }
    if (!min || val < min) min = val;
    if (!max || val > max) max = val;
  }

  const completeness = total === 0 ? 100 : ((total - nullCount) / total) * 100;

  return {
    field: fieldName,
    minDate: min,
    maxDate: max,
    completenessPercent: Math.round(completeness * 100) / 100,
    nullCount,
    totalCount: total,
  };
}
