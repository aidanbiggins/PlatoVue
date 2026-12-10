/**
 * The Productivity page's "So what?" / Ask pack (page id `diagnose-activity`).
 *
 * Pure. Numbers only, with key paths the assistant can cite: no candidate
 * names, ids or emails; people are named as the page names them (masked when
 * masking is on). A held stage the data does not record is left out of every
 * block and listed under `team.unknown` with the reason. Team goals are not
 * in the pack (v1).
 *
 * Outreach counts complete Juicebox weeks only: the weeks left out are
 * counted by why (not synced, capped, read while running), and a week that is
 * not complete has no rate. A Recruiters selection none of whom is in
 * Juicebox claims no counted week and no weekly rate: unknown, with why, as
 * `team.outreach` is. The residual rows (Unattributed, Juicebox with no
 * owner) are always in `people`, after the first PACK_PEOPLE_LIMIT people.
 *
 * The scope is the report's own run (its range, Recruiters selection and
 * narrowing filters), never the live filters, so the pack and the page always
 * describe the same run while a filter change is still being worked out.
 */

import { format } from 'date-fns';
import type { MetricFilters } from '../../../types/metrics';
import type { PageFactPack } from '../../../types/soWhatTypes';
import {
  ATS_MEASURES,
  HELD_MEASURES,
  scorecardsOwedKnown,
  type AtsMeasure,
  type HeldMeasure,
  type ProductivityCell,
  type ProductivityMode,
  type RecruiterProductivityReport,
} from '../../../types/recruiterProductivityTypes';
import { collectKeyPaths } from '../../../services/soWhatScrubber';
import { OUTREACH_NOT_NARROWED_FILTERS, outreachFilterScope } from '../../../services/outreachService';
import {
  measureKnown,
  measureUnknownReason,
  passThroughRate,
  positiveRate,
  type OutreachFacts,
  type ProductivityTableRow,
} from './productivityRows';

export const PRODUCTIVITY_PAGE_ID = 'diagnose-activity';
export const PRODUCTIVITY_PAGE_LABEL = 'Productivity';
export const PACK_PEOPLE_LIMIT = 25;

export interface ProductivityFactPackInput {
  report: RecruiterProductivityReport;
  outreach: OutreachFacts;
  mode: ProductivityMode;
  /** People rows in the current sort, then the residual rows (kept whatever the people limit). */
  rows: ProductivityTableRow[];
  /** The name as the page shows it (masked when masking is on). */
  nameOf: (row: ProductivityTableRow) => string;
  /**
   * The master filters, for the values of the dimensions the report says
   * narrowed its run (report.atsNarrowedBy); the range, the selection and
   * which dimensions narrowed it come from the report. A report stored
   * before it recorded atsNarrowedBy reads them from here.
   */
  filters: MetricFilters;
  sampleSizes: { requisitions: number; candidates: number };
}

const day = (ms: number) => format(new Date(ms), 'yyyy-MM-dd');
const one = (n: number) => Math.round(n * 10) / 10;
const rate = (n: number | null) => (n === null ? null : Math.round(n * 1000) / 1000);
const pair = (cell: ProductivityCell) => ({ count: cell.count, weighted: one(cell.weighted) });
const RESIDUAL_KINDS = new Set<ProductivityTableRow['kind']>(['unattributed', 'no_owner']);
const nonEmpty = (values: string[] | undefined) => (values && values.length > 0 ? values : undefined);

function heldBlock(report: RecruiterProductivityReport, cells: Record<HeldMeasure, ProductivityCell>) {
  const out: Record<string, { count: number; weighted: number }> = {};
  for (const m of HELD_MEASURES) if (report.recorded[m]) out[m] = pair(cells[m]);
  return out;
}

export function buildProductivityFactPack(input: ProductivityFactPackInput): PageFactPack {
  const { report, outreach, mode, rows, nameOf, filters, sampleSizes } = input;
  const known = ATS_MEASURES.filter(m => measureKnown(report, m));
  const unknown = ATS_MEASURES.filter(m => !measureKnown(report, m));

  const team: Record<string, unknown> = {};
  for (const m of known) team[m] = pair(report.team[m]);
  team.outreach = outreach.team ? { count: outreach.team.contacted } : null;
  team.unknown = [
    ...unknown.map(m => ({ measure: m, reason: measureUnknownReason(report, m) as string })),
    // Outreach unknown ("None of the selected people is in Juicebox"), with why.
    ...(outreach.team ? [] : [{ measure: 'outreach', reason: outreach.unknownReason ?? 'Outreach is unknown' }]),
  ];

  const personOf = (row: ProductivityTableRow) => {
    const counts: Record<string, number | null> = {};
    const weighted: Record<string, number | null> = {};
    for (const m of known) {
      counts[m] = row.cells ? row.cells[m as AtsMeasure].count : null;
      weighted[m] = row.cells ? one(row.cells[m as AtsMeasure].weighted) : null;
    }
    return {
      name: nameOf(row),
      kind: row.kind,
      outreach: row.outreach.count,
      ...counts,
      weighted,
      positive_reply_rate: rate(positiveRate(row)),
      screen_pass_through: report.maturityDays === null ? null : rate(passThroughRate(row.passThrough)),
    };
  };

  const leftOut = (reason: OutreachFacts['leftOutWeeks'][number]['reason']) => outreach.leftOutWeeks.filter(w => w.reason === reason).length;
  // The run's own scope: what the report was narrowed by, not the live filters.
  const outreachNotNarrowedBy = report.atsNarrowedBy ?? outreachFilterScope(filters, { kind: 'range', dateRange: filters.dateRange }).notNarrowedBy;
  const narrowedBy = new Set(outreachNotNarrowedBy);
  /**
   * A dimension's values as the report's run used them; a report stored
   * before those were recorded falls back to the live values, only for
   * dimensions the run was narrowed by.
   */
  const dimension = (key: keyof MetricFilters): string[] | undefined => {
    if (report.atsNarrowedValues) return nonEmpty(report.atsNarrowedValues[key]);
    const label = OUTREACH_NOT_NARROWED_FILTERS.find(([k]) => k === key)?.[1];
    return label && narrowedBy.has(label) ? nonEmpty(filters[key] as string[] | undefined) : undefined;
  };
  // None of the selected people is in Juicebox: no week is counted for them, and no weekly rate is theirs.
  const outreachWeeksUnknown = outreach.selectionNotInJuicebox;
  const people = rows.filter(r => !RESIDUAL_KINDS.has(r.kind)).slice(0, PACK_PEOPLE_LIMIT);
  const residual = rows.filter(r => RESIDUAL_KINDS.has(r.kind));

  const cadence = report.cadence;
  const data = {
    period: {
      start: day(report.range.start),
      end: day(report.range.end),
      counted_through: day(report.range.countedThrough),
      outreach_weeks: {
        counted: outreachWeeksUnknown ? null : outreach.countedWeeks.length,
        not_synced: leftOut('not_synced'),
        capped: leftOut('truncated'),
        not_final: leftOut('not_final'),
        running_week_so_far: outreach.current ? outreach.current.contacted : null,
        ...(outreachWeeksUnknown ? { unknown_reason: outreach.unknownReason } : {}),
      },
      outreach_not_narrowed_by: outreachNotNarrowedBy,
    },
    mode,
    team,
    ...(cadence
      ? {
        this_week: {
          held: heldBlock(report, cadence.thisWeek.held),
          booked: heldBlock(report, cadence.thisWeek.bookedAhead),
          offers: pair(cadence.thisWeek.offers),
          hires: pair(cadence.thisWeek.hires),
        },
        next_week: { booked: heldBlock(report, cadence.nextWeek.booked) },
      }
      : {}),
    offers_now: {
      waiting_on_candidate: report.offersNow.waiting.count,
      in_offer_stage_nothing_sent: report.offersNow.notSent.count,
    },
    people: [...people, ...residual].map(personOf),
    quality: {
      // A week that is not complete is a gap, as on the chart: no rate. A
      // selection with no one in Juicebox has no weekly rows at all, and says why.
      positive_response_by_week: outreachWeeksUnknown ? [] : outreach.weeks
        .filter(w => !w.current && w.contacted !== null)
        .map(w => {
          const complete = w.completeness === 'complete';
          return {
            week: w.weekStart,
            rate: complete && w.contacted && w.interested !== null ? rate(w.interested / w.contacted) : null,
            contacted: w.contacted,
            complete,
          };
        }),
      ...(outreachWeeksUnknown ? { positive_response_unknown_reason: outreach.unknownReason } : {}),
      screen_pass_through_by_week: report.recorded.screens
        ? report.weeks.map(w => ({
          week: day(w.start),
          rate: rate(passThroughRate(w.screenPassThrough)),
          matured: w.screenPassThrough.matured,
          pending: w.screenPassThrough.pending,
        }))
        : [],
      maturity_days: report.maturityDays,
    },
    follow_ups: {
      scorecards_owed: scorecardsOwedKnown(report.followUps.scorecards) ? report.followUps.scorecards.owed : null,
      scorecards_late: report.followUps.scorecards.late,
      untouched_14d: report.followUps.untouched.count,
      applications_waiting_7d: report.followUps.backlog.count,
    },
  };

  return {
    page_id: PRODUCTIVITY_PAGE_ID,
    page_label: PRODUCTIVITY_PAGE_LABEL,
    generated_at: new Date(report.asOf).toISOString(),
    data,
    valid_key_paths: collectKeyPaths(data),
    filter_context: {
      date_range: { start: day(report.range.start), end: day(report.range.end) },
      recruiters: nonEmpty(report.selection ?? undefined),
      functions: dimension('functions'),
      business_units: dimension('businessUnits'),
      cost_centers: dimension('costCenters'),
      job_families: dimension('jobFamilies'),
      levels: dimension('levels'),
      regions: dimension('regions'),
      location_types: dimension('locationTypes'),
      hiring_managers: dimension('hiringManagerIds'),
      sources: dimension('sources'),
      outreach_not_narrowed_by: nonEmpty(outreachNotNarrowedBy),
    },
    data_quality: report.visits.length + report.team.offers.count + report.team.hires.count > 100 ? 'HIGH' : 'MEDIUM',
    sample_sizes: { requisitions: sampleSizes.requisitions, candidates: sampleSizes.candidates, visits: report.visits.length },
  };
}
