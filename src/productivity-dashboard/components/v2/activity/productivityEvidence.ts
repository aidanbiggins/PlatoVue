/**
 * productivityEvidence — the rows behind every number on the Productivity
 * page, for the shared evidence drawer.
 *
 * A cell carries the ids it counted (indexes into the report's visits or item
 * lists), so a drawer is built on click from exactly those ids: one row per
 * visit or application, and the section's row count is the cell's count. In
 * Weighted mode each row says what it weighs and why ("weight 1.3 = level 1.2
 * × market 1.0 × niche 1.1 × HM 0.98"), from getComplexityBreakdown, built
 * for the rows in the drawer only.
 *
 * Outreach has no candidate rows: its drawer lists the Juicebox weekly rows
 * behind the count (the 'outreach' shape), complete weeks only.
 */

import { format } from 'date-fns';
import type { Candidate, Requisition } from '../../../types/entities';
import type { DashboardConfig } from '../../../types/config';
import type { EvidenceAction, EvidenceRef, EvidenceRequest, EvidenceRow, EvidenceSectionSpec, EvidenceShape } from '../../../types/evidence';
import type { OutreachMeasure, OutreachSummary } from '../../../types/outreach';
import type {
  AtsMeasure,
  PassThrough,
  ProductivityCell,
  ProductivityMode,
  ProductivityRef,
  ProductivityVisit,
  RecruiterProductivityReport,
} from '../../../types/recruiterProductivityTypes';
import { evidenceRowOf, evidenceRowsForRefs, evidenceSection, outreachEvidenceSection, requisitionEvidenceSection, type EvidenceLookup } from '../../../services/evidenceRows';
import { getComplexityBreakdown } from '../../../services/complexityScoring';
import { offerOutcomeOf } from '../../../services/offerAnalysisService';
import { SCREEN_CREDIT_REASON } from '../../../services/enrichment/screenCredit';
import { visitEvidenceRow, type CalendarVisit, type EvidenceVisitInterview } from '../../../services/interviewCalendarService';
import { weeksSpanLabel } from '../../../services/outreachService';
import { activeCandidateRowsOnReqs, daysOpenMeasure } from '../../../services/outcomeEvidence';

export interface ProductivityEvidenceContext {
  report: RecruiterProductivityReport;
  candidateById: Map<string, Candidate>;
  /** Requisitions and user names (unmasked; the drawer masks). */
  lookup: EvidenceLookup;
  config: DashboardConfig;
  /** Hiring manager id → the HM weight the metrics run scored with. */
  hmWeights: Map<string, number>;
}

export const MEASURE_LABEL: Record<AtsMeasure, string> = {
  sourced: 'Sourced',
  screens: 'Screens',
  hm_screens: 'HM screens',
  full_loops: 'Full loops',
  offers: 'Offers',
  hires: 'Hires',
};

/** What a measure counts, inside a sentence ("held screens"). */
export const MEASURE_PHRASE: Record<AtsMeasure, string> = {
  sourced: 'sourced applications added (a source credit on a sourcing channel)',
  screens: 'held recruiter screens',
  hm_screens: 'held hiring manager screens',
  full_loops: 'held full loops (onsites and finals)',
  offers: 'offers extended',
  hires: 'hires',
};

/** MEASURE_PHRASE for a count of one ("1 held recruiter screen"). */
export const MEASURE_PHRASE_ONE: Record<AtsMeasure, string> = {
  sourced: 'sourced application added (a source credit on a sourcing channel)',
  screens: 'held recruiter screen',
  hm_screens: 'held hiring manager screen',
  full_loops: 'held full loop (an onsite or final)',
  offers: 'offer extended',
  hires: 'hire',
};

export const DATE_HEADER: Record<AtsMeasure, string> = {
  sourced: 'Added on',
  screens: 'Held on',
  hm_screens: 'Held on',
  full_loops: 'Held on',
  offers: 'Extended on',
  hires: 'Hired on',
};

export const WEIGHTED_NOTE = 'Weighted: each row carries its role’s complexity score (level × market × niche × hiring-manager pace). A role missing from the scoring counts as 1.0.';

/** "Sep 1 – Sep 28, 2026", "Dec 29, 2025 – Jan 4, 2026". */
export function rangeLabel(start: number, end: number): string {
  const s = new Date(start);
  const e = new Date(end);
  return s.getFullYear() === e.getFullYear()
    ? `${format(s, 'MMM d')} – ${format(e, 'MMM d, yyyy')}`
    : `${format(s, 'MMM d, yyyy')} – ${format(e, 'MMM d, yyyy')}`;
}

/** "1.25" → "1.25", "1.20" → "1.2", "1" → "1.0". */
export function formatWeight(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? rounded.toFixed(1) : String(rounded);
}

/** One decimal, for a weighted count. */
export const formatWeighted = (value: number) => value.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Why a row weighs what it does. */
export function weightReason(ctx: ProductivityEvidenceContext, reqId: string, weight: number): string {
  const req = ctx.lookup.reqById.get(reqId);
  const w = formatWeight(weight);
  if (!req) return `weight ${w}`;
  const b = getComplexityBreakdown(req, ctx.hmWeights.get(req.hiring_manager_id) ?? 1, '', ctx.config);
  if (Math.abs(b.totalScore - weight) > 0.005) return weight === 1 ? 'weight 1.0 (role not scored)' : `weight ${w}`;
  return `weight ${w} = level ${formatWeight(b.levelWeight)} × market ${formatWeight(b.marketWeight)} × niche ${formatWeight(b.nicheWeight)} × HM ${formatWeight(b.hmWeight)}`;
}

function asCalendarVisit(ctx: ProductivityEvidenceContext, v: ProductivityVisit): CalendarVisit<EvidenceVisitInterview> {
  const c = ctx.candidateById.get(v.candidateId);
  const req = ctx.lookup.reqById.get(v.reqId);
  const recruiterRow = c ? evidenceRowOf(c, ctx.lookup) : null;
  const interviews: EvidenceVisitInterview[] = v.interviews.map(iv => ({
    candidateId: v.candidateId,
    stage: v.stage,
    startedAt: new Date(iv.startedAt),
    endedAt: iv.endedAt === null ? null : new Date(iv.endedAt),
    kit: iv.kit,
    status: iv.status,
    closedBefore: null,
    atsCandidateId: c?.ats_candidate_id ?? null,
    reqId: v.reqId,
    reqNumber: req?.req_number ?? null,
    reqTitle: req?.req_title ?? null,
    recruiterName: recruiterRow?.recruiterName ?? null,
    hiringManagerName: req ? (ctx.lookup.userNameById.get(req.hiring_manager_id) ?? null) : null,
    interviewers: iv.interviewerIds.map(id => ({ id, name: ctx.lookup.userNameById.get(id) ?? null })),
  }));
  const startedAt = new Date(v.startedAt);
  const ends = interviews.map(iv => iv.endedAt).filter((d): d is Date => !!d);
  const first = interviews[0] ?? ({
    candidateId: v.candidateId, stage: v.stage, startedAt, endedAt: null, kit: null, status: 'completed', closedBefore: null,
    atsCandidateId: c?.ats_candidate_id ?? null, reqId: v.reqId, reqNumber: req?.req_number ?? null, reqTitle: req?.req_title ?? null,
    recruiterName: recruiterRow?.recruiterName ?? null, hiringManagerName: null, interviewers: [],
  } as EvidenceVisitInterview);
  return {
    key: v.key,
    day: new Date(startedAt.getFullYear(), startedAt.getMonth(), startedAt.getDate()),
    stage: v.stage,
    startedAt,
    endedAt: ends.length ? new Date(Math.max(...ends.map(d => d.getTime()))) : null,
    interviews: interviews.length ? interviews : [first],
    first,
  };
}

/** Drawer rows for visits (held or booked), by their index in report.visits. */
export function visitRows(ctx: ProductivityEvidenceContext, ids: number[], mode: ProductivityMode, now: Date = new Date(ctx.report.asOf)): EvidenceRow[] {
  const rows: EvidenceRow[] = [];
  for (const i of ids) {
    const v = ctx.report.visits[i];
    if (!v) continue;
    const row = visitEvidenceRow(asCalendarVisit(ctx, v), now);
    const reason = mode === 'weighted'
      ? weightReason(ctx, v.reqId, v.weight)
      : v.stage === 'SCREEN' && v.creditBasis !== 'credited_recruiter' ? SCREEN_CREDIT_REASON[v.creditBasis] : null;
    rows.push({ ...row, reason });
  }
  return rows;
}

export type ItemListKey = keyof RecruiterProductivityReport['items'];

/** Drawer rows for applications, by their index in report.items[list]. */
export function itemRows(ctx: ProductivityEvidenceContext, list: ItemListKey, ids: number[], mode: ProductivityMode): EvidenceRow[] {
  const rows: EvidenceRow[] = [];
  for (const i of ids) {
    const item = ctx.report.items[list][i];
    if (!item) continue;
    const c = ctx.candidateById.get(item.candidateId);
    if (!c) continue;
    const at = item.at === null ? null : new Date(item.at);
    const reason = mode === 'weighted' ? weightReason(ctx, item.reqId, item.weight) : undefined;
    const row = evidenceRowOf(c, ctx.lookup, { at, ...(reason !== undefined ? { reason } : {}) });
    rows.push(list === 'offers' ? { ...row, offerOutcome: offerOutcomeOf(c).outcome } : row);
  }
  return rows;
}

const LIST_OF: Record<Exclude<AtsMeasure, 'screens' | 'hm_screens' | 'full_loops'>, ItemListKey> = {
  sourced: 'sourced',
  offers: 'offers',
  hires: 'hires',
};

const isHeld = (m: AtsMeasure): m is 'screens' | 'hm_screens' | 'full_loops' => m === 'screens' || m === 'hm_screens' || m === 'full_loops';

/** One measure's section: its rows, in the shape the mode reads best in. */
export function measureSection(
  ctx: ProductivityEvidenceContext,
  measure: AtsMeasure,
  cell: ProductivityCell,
  mode: ProductivityMode,
  label: string = MEASURE_LABEL[measure],
  key: string = measure,
): EvidenceSectionSpec {
  if (isHeld(measure)) {
    return { key, label, dateHeader: DATE_HEADER[measure], shape: mode === 'weighted' ? 'reason' : 'interview', rows: visitRows(ctx, cell.ids, mode) };
  }
  const rows = itemRows(ctx, LIST_OF[measure], cell.ids, mode);
  const shape = mode === 'weighted' ? 'reason' : measure === 'offers' ? 'offer' : measure === 'hires' ? 'hire' : 'source';
  return { key, label, dateHeader: DATE_HEADER[measure], shape, rows };
}

const countText = (cell: ProductivityCell, mode: ProductivityMode) =>
  mode === 'weighted' ? `${cell.count.toLocaleString()} (weighted ${formatWeighted(cell.weighted)})` : cell.count.toLocaleString();

export interface CellEvidenceOptions {
  measure: AtsMeasure;
  cell: ProductivityCell;
  mode: ProductivityMode;
  /** The number's name as it reads on screen. */
  title: string;
  /** Whose number it is, masked ("Ana Ruiz", "the team"). */
  subject: string;
  /** "Sep 1 – Sep 28, 2026", or "the week of Sep 22". */
  spanLabel: string;
  note?: string;
  actions?: EvidenceAction[];
}

/** A tile, a table cell, a week cell: that subject × that measure. */
export function cellEvidence(ctx: ProductivityEvidenceContext, o: CellEvidenceOptions): EvidenceRequest {
  const notes = [o.note, o.mode === 'weighted' ? WEIGHTED_NOTE : null].filter(Boolean);
  return {
    title: o.title,
    subtitle: 'Productivity',
    description: `${countText(o.cell, o.mode)} ${(o.cell.count === 1 ? MEASURE_PHRASE_ONE : MEASURE_PHRASE)[o.measure]} credited to ${o.subject}, ${o.spanLabel}.`,
    sections: [measureSection(ctx, o.measure, o.cell, o.mode, o.title)],
    note: notes.length ? notes.join(' ') : undefined,
    actions: o.actions,
  };
}

/** Held or booked visits behind a tile line ("This week: 24 held · 37 booked"). */
export function visitsEvidence(
  ctx: ProductivityEvidenceContext,
  o: { ids: number[]; mode: ProductivityMode; title: string; description: string; dateHeader?: string; note?: string; actions?: EvidenceAction[] },
): EvidenceRequest {
  return {
    title: o.title,
    subtitle: 'Productivity',
    description: o.description,
    sections: [{ key: 'visits', label: o.title, dateHeader: o.dateHeader ?? 'When', shape: o.mode === 'weighted' ? 'reason' : 'interview', rows: visitRows(ctx, o.ids, o.mode) }],
    note: [o.note, o.mode === 'weighted' ? WEIGHTED_NOTE : null].filter(Boolean).join(' ') || undefined,
    actions: o.actions,
  };
}

/** Applications behind an "as of today" offer line. */
export function itemsEvidence(
  ctx: ProductivityEvidenceContext,
  o: { list: ItemListKey; ids: number[]; mode: ProductivityMode; title: string; description: string; dateHeader: string; note?: string },
): EvidenceRequest {
  const rows = itemRows(ctx, o.list, o.ids, o.mode);
  return {
    title: o.title,
    subtitle: 'Productivity',
    description: o.description,
    sections: [{ key: o.list, label: o.title, dateHeader: o.dateHeader, shape: o.mode === 'weighted' ? 'reason' : 'people', rows }],
    note: [o.note, o.mode === 'weighted' ? WEIGHTED_NOTE : null].filter(Boolean).join(' ') || undefined,
  };
}

/** Screen pass-through: advanced, not advanced, and pending (too recent to judge). */
export function passThroughEvidence(
  ctx: ProductivityEvidenceContext,
  pt: PassThrough,
  o: { title: string; subject: string; spanLabel: string },
): EvidenceRequest {
  const days = ctx.report.maturityDays;
  const judged = days === null ? 'once old enough to judge' : `${days} days after the screen`;
  return {
    title: o.title,
    subtitle: 'Productivity',
    description: `Of ${pt.matured.toLocaleString()} held screens credited to ${o.subject} that are old enough to judge (${judged}), ${pt.advanced.toLocaleString()} reached the HM screen or later; ${pt.pending.toLocaleString()} are too recent to judge. ${o.spanLabel}.`,
    sections: [
      { key: 'advanced', label: 'Advanced', dateHeader: 'Held on', shape: 'interview', rows: visitRows(ctx, pt.advancedIds, 'raw') },
      { key: 'missed', label: 'Not advanced', dateHeader: 'Held on', shape: 'interview', rows: visitRows(ctx, pt.missedIds, 'raw') },
      { key: 'pending', label: 'Pending', dateHeader: 'Held on', shape: 'interview', rows: visitRows(ctx, pt.pendingIds, 'raw') },
    ],
    note: 'A screen that is still too recent to judge is pending, never a miss.',
  };
}

/** The Juicebox weekly rows behind an outreach number (complete weeks only, unless the rows are the running week's). */
export function outreachRowsEvidence(
  summary: OutreachSummary,
  o: { rowIds: string[]; measure: OutreachMeasure; title: string; weeks: string[]; personKey?: string | null; soFar?: boolean; actions?: EvidenceAction[] },
): EvidenceRequest {
  const section = outreachEvidenceSection('outreach', o.title, o.rowIds, summary, o.measure, o.personKey ? { personKey: o.personKey } : {});
  const total = section.outreach?.total ?? 0;
  const span = weeksSpanLabel(o.weeks) ?? 'no complete week';
  const measure = o.measure === 'interested' ? 'positive replies so far' : 'put into outreach';
  return {
    title: o.title,
    subtitle: 'Juicebox',
    description: o.soFar
      ? `Juicebox weekly rows that add up to ${total.toLocaleString()} ${measure} this week so far (UTC).`
      : `Juicebox weekly rows that add up to ${total.toLocaleString()} ${measure}, ${span}. Only complete, synced weeks are counted.`,
    sections: [section],
    note: 'Each row is one person’s Juicebox week as Juicebox counted it at that week’s last read. The people behind these counts stay in Juicebox.',
    actions: o.actions,
  };
}

export interface PersonEvidenceOptions {
  mode: ProductivityMode;
  /** Masked name. */
  subject: string;
  spanLabel: string;
  cells: Record<AtsMeasure, ProductivityCell>;
  /** Measures shown on the page (unknown held stages are left out). */
  measures: AtsMeasure[];
  outreach?: { summary: OutreachSummary; rowIds: string[]; weeks: string[]; personKey: string | null } | null;
  note?: string;
  actions?: EvidenceAction[];
}

/** A row click: one section per measure, every row counted on the person's line. */
export function personEvidence(ctx: ProductivityEvidenceContext, o: PersonEvidenceOptions): EvidenceRequest {
  const sections: EvidenceSectionSpec[] = [];
  if (o.outreach && o.outreach.rowIds.length > 0) {
    sections.push(outreachEvidenceSection('outreach', 'Outreach', o.outreach.rowIds, o.outreach.summary, 'contacted', o.outreach.personKey ? { personKey: o.outreach.personKey } : {}));
  }
  for (const m of o.measures) sections.push(measureSection(ctx, m, o.cells[m], o.mode));
  return {
    title: o.subject,
    subtitle: 'Productivity',
    description: `Everything counted on ${o.subject}’s line, ${o.spanLabel}.`,
    sections,
    note: [o.note, o.mode === 'weighted' ? WEIGHTED_NOTE : null].filter(Boolean).join(' ') || undefined,
    actions: o.actions,
  };
}

/** A footnote's applications or interview records (its `notes.refs` list). */
export function noteRefsEvidence(
  ctx: ProductivityEvidenceContext,
  o: { refs: ProductivityRef[]; title: string; description: string; dateHeader: string; shape?: EvidenceShape; note?: string },
): EvidenceRequest {
  const rows = evidenceRowsForRefs(toEvidenceRefs(o.refs), ctx.candidateById, ctx.lookup);
  return {
    title: o.title,
    subtitle: 'Productivity',
    description: o.description,
    sections: [evidenceSection('rows', o.title, rows, o.dateHeader, o.shape ?? 'people')],
    note: o.note,
  };
}

/** The roles in scope that count as 1.0, with the rows the page counted on them. */
export function unscoredRolesEvidence(ctx: ProductivityEvidenceContext, reqIds: string[], mode: ProductivityMode): EvidenceRequest {
  const unscored = new Set(reqIds);
  const { team, visits, items } = ctx.report;
  const onUnscored = (reqId: string | undefined) => !!reqId && unscored.has(reqId);
  const rows: EvidenceRow[] = [
    ...visitRows(ctx, [...team.screens.ids, ...team.hm_screens.ids, ...team.full_loops.ids].filter(i => onUnscored(visits[i]?.reqId)), mode),
    ...(['sourced', 'offers', 'hires'] as const).flatMap(list => itemRows(ctx, list, team[list].ids.filter(i => onUnscored(items[list][i]?.reqId)), mode)),
  ];
  return {
    title: 'Roles not scored',
    subtitle: 'Productivity',
    description: `${reqIds.length.toLocaleString()} ${reqIds.length === 1 ? 'role' : 'roles'} in scope ${reqIds.length === 1 ? 'has' : 'have'} no complexity score. Everything counted on them weighs 1.0.`,
    sections: [requisitionEvidenceSection('unscored', 'Roles not scored', reqIds, ctx.lookup, rows)],
    note: 'Candidate records are the rows this page counted on these roles.',
  };
}

/** A follow-up's refs as the drawer's refs (epoch ms → Date). */
export function toEvidenceRefs(refs: ProductivityRef[]): EvidenceRef[] {
  return refs.map(r => ({
    candidateId: r.candidateId,
    at: r.at === null ? null : new Date(r.at),
    ...(r.stage !== undefined ? { stage: r.stage } : {}),
    ...(r.reason !== undefined ? { reason: r.reason } : {}),
    ...(r.eventId !== undefined ? { eventId: r.eventId } : {}),
  }));
}


/** The work a row counted for one measure, to set beside the reqs it owns. */
export interface OpenReqsWork {
  measure: AtsMeasure;
  /** The ids the row counted (into report.visits or report.items), every week of the window. */
  ids: number[];
  /** The window inside a sentence: "in the last 8 weeks", "in the date range (Oct 1 – Oct 26, 2026)". */
  windowLabel: string;
  /** The window in a column header: "last 8 wks", "in range". */
  windowShort: string;
}

/**
 * Where a row's counted ids fall: on each of the given reqs (how many, and the
 * latest date among them), and the ids on the reqs not given. The two id
 * lists add up to the ids passed, so a drawer built on them adds up to the
 * number on the row.
 */
export function workByReq(
  report: RecruiterProductivityReport,
  measure: AtsMeasure,
  ids: number[],
  reqIds: string[],
): { byReq: Map<string, { count: number; last: number | null }>; onIds: number[]; offIds: number[] } {
  const byReq = new Map<string, { count: number; last: number | null }>(reqIds.map(id => [id, { count: 0, last: null }]));
  const onIds: number[] = [];
  const offIds: number[] = [];
  for (const i of new Set(ids)) {
    const placed = isHeld(measure)
      ? (v => (v ? { reqId: v.reqId, at: v.startedAt } : null))(report.visits[i])
      : (item => (item ? { reqId: item.reqId, at: item.at } : null))(report.items[LIST_OF[measure]][i]);
    if (!placed) continue;
    const onReq = byReq.get(placed.reqId);
    if (!onReq) { offIds.push(i); continue; }
    onIds.push(i);
    onReq.count += 1;
    if (placed.at !== null && (onReq.last === null || placed.at > onReq.last)) onReq.last = placed.at;
  }
  return { byReq, onIds, offIds };
}

/** A sub-cell of ids, its weighted figure summed from the rows it holds. */
function cellOf(ctx: ProductivityEvidenceContext, measure: AtsMeasure, ids: number[]): ProductivityCell {
  const weightOf = (i: number) => (isHeld(measure) ? ctx.report.visits[i]?.weight : ctx.report.items[LIST_OF[measure]][i]?.weight) ?? 1;
  return { count: ids.length, weighted: ids.reduce((n, i) => n + weightOf(i), 0), ids };
}

/** A measure's label inside a sentence: "screens", "full loops", but "HM screens". */
export const inSentence = (label: string) => label.replace(/^[A-Z](?=[a-z])/, c => c.toLowerCase());

/**
 * The open reqs a row owns today, as the Overview counts them: each with its
 * days open and the candidates still in play. With the row's work beside
 * them, each req also shows what the row counted on it over the window (the
 * measure in view) and the latest one, opening on the least worked (the
 * oldest first among equals); and the rows behind those counts follow, on
 * these reqs and on others, so the two add up to the number on the row.
 *
 * `by` says whose work the columns hold ("by owner" on a person's row, "by
 * the selected people" on a selection's total); null when the counts are
 * everyone's (the team's total), so a 0 never reads as nothing done by
 * anyone when it is only nothing done by the owner.
 */
export function openReqsEvidence(
  ctx: ProductivityEvidenceContext,
  o: { reqIds: string[]; title: string; owner: string; work?: OpenReqsWork | null; by?: string | null; mode?: ProductivityMode },
): EvidenceRequest {
  const rows = activeCandidateRowsOnReqs(o.reqIds, [...ctx.candidateById.values()], ctx.lookup);
  const daysOpen = { key: 'open', header: 'Days open', of: (req: Requisition | undefined) => daysOpenMeasure(req) };
  const reqs = o.reqIds.length;
  const owned = reqs === 0
    ? `${o.owner} owns no open reqs in your filters.`
    : `The ${reqs.toLocaleString()} ${reqs === 1 ? 'requisition' : 'requisitions'} open today owned by ${o.owner}, in your filters.`;
  const inPlayNote = 'A requisition with no candidate in play still counts; it shows 0 candidate records.';
  if (!o.work) {
    return {
      title: o.title,
      subtitle: 'Productivity',
      description: reqs === 0 ? owned : `${owned.slice(0, -1)}, with the days each has been open and the candidates still in play on it.`,
      sections: [requisitionEvidenceSection('reqs', 'Open reqs', o.reqIds, ctx.lookup, rows, { measureHeader: daysOpen.header, measureOf: daysOpen.of })],
      note: inPlayNote,
    };
  }
  const { measure, ids, windowLabel, windowShort } = o.work;
  const mode = o.mode ?? 'raw';
  const label = MEASURE_LABEL[measure];
  const by = o.by ? ` ${o.by}` : '';
  const { byReq, onIds, offIds } = workByReq(ctx.report, measure, ids, o.reqIds);
  const on = cellOf(ctx, measure, onIds);
  const off = cellOf(ctx, measure, offIds);
  const total = on.count + off.count;
  const phrase = (n: number) => (n === 1 ? MEASURE_PHRASE_ONE : MEASURE_PHRASE)[measure];
  // Weighted, each part carries its weight too, so the two add up to the row's weighted figure.
  const part = (c: ProductivityCell) => (mode === 'weighted' && c.count > 0 ? `${c.count.toLocaleString()} (weighted ${formatWeighted(c.weighted)})` : c.count.toLocaleString());
  const elsewhere = 'other reqs (closed, or owned by someone else)';
  const split = total === 0
    ? `No ${MEASURE_PHRASE[measure]} are credited to ${o.owner} ${windowLabel}.`
    : reqs === 0
      ? `All ${part(off)} ${phrase(total)} credited to ${o.owner} ${windowLabel} were on ${elsewhere}.`
      : `Of the ${total.toLocaleString()} ${phrase(total)} credited to ${o.owner} ${windowLabel}, ${part(on)} ${on.count === 1 ? 'was' : 'were'} on these reqs${off.count > 0 ? ` and ${part(off)} on ${elsewhere}` : ''}.`;
  const lastOf = (reqId: string) => {
    const last = byReq.get(reqId)?.last ?? null;
    return last === null ? { value: null, text: 'None' } : { value: last, text: format(new Date(last), 'MMM d, yyyy') };
  };
  const sections: EvidenceSectionSpec[] = [
    requisitionEvidenceSection('reqs', 'Open reqs', o.reqIds, ctx.lookup, rows, {
      measureHeader: `${label}${by}, ${windowShort}`,
      measureOf: (_req, reqId) => {
        const n = byReq.get(reqId)?.count ?? 0;
        return { value: n, text: n.toLocaleString() };
      },
      extraMeasures: [{ key: 'last', header: `Latest${by}, ${windowShort}`, of: (_req, reqId) => lastOf(reqId) }, daysOpen],
      // The least worked first, the longest open first among equals: the req to ask about.
      initialSort: { column: 'measure', direction: 'asc' },
      tieBreak: { column: 'open', direction: 'desc' },
    }),
  ];
  if (reqs > 0) sections.push(measureSection(ctx, measure, on, mode, `${label} on these reqs`, 'on-these-reqs'));
  if (off.count > 0) sections.push(measureSection(ctx, measure, off, mode, `${label} on other reqs`, 'on-other-reqs'));
  const notes = [
    inPlayNote,
    mode === 'weighted' ? `The ${inSentence(label)} beside each req are counts; the table's weighted figure weighs each by its role.` : null,
  ].filter(Boolean);
  return {
    title: o.title,
    subtitle: 'Productivity',
    description: `${owned} ${split}`,
    sections,
    ...(reqs > 0 ? { sectionsNote: `Open reqs counts requisitions. The ${inSentence(label)} on these reqs and on other reqs add up to the ${total.toLocaleString()} counted on the row.` } : {}),
    note: notes.join(' '),
  };
}
