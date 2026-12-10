/**
 * A picture of a drawer section's own rows: the same rows the table lists,
 * counted by one thing they record (recruiter, stage, source, when). Nothing
 * is computed beyond counting rows, and every row lands in exactly one group
 * ("Not recorded" and "Not dated" are groups of their own), so the groups
 * always add up to the section's count, the number on the screen.
 *
 * Names arrive masked: the drawer builds these from its display rows.
 * Candidates are never a grouping.
 */
import { addDays, addMonths, addQuarters, addWeeks, format, startOfDay, startOfMonth, startOfQuarter, startOfWeek } from 'date-fns';
import { NA } from '../format';
import { SOURCE_COLORS, STAGE_COLORS } from '../../../chartColors';
import type { EvidenceShape } from '../../../types/evidence';
import { PIPELINE_STAGES } from '../../../services/openReqStageVisibility';

/** What a glance row needs: the drawer's display row satisfies it. */
export interface GlanceRow {
  stage: string;
  reason: string;
  source: string;
  recruiter: string;
  hiringManager: string;
  reqLabel: string;
  at: Date | null;
  offerOutcome?: 'accepted' | 'declined' | 'closed' | 'pending';
  journeyOutcome?: { label: string; kind?: string };
  interview?: { stage: string; status: string };
  scorecard?: { vote: string | null };
}

export type GlanceDimension = 'when' | 'reason' | 'outcome' | 'source' | 'stage' | 'status' | 'vote' | 'recruiter' | 'hm' | 'req';

export const GLANCE_LABEL: Record<GlanceDimension, string> = {
  when: 'When',
  reason: 'Reason',
  outcome: 'Outcome',
  source: 'Source',
  stage: 'Stage',
  status: 'Status',
  vote: 'Vote',
  recruiter: 'Recruiter',
  hm: 'Hiring manager',
  req: 'Requisition',
};

/** Which grouping a section opens on: the first in its shape's order that splits the rows. */
const SHAPE_ORDER: Partial<Record<EvidenceShape, GlanceDimension[]>> = {
  reason: ['reason', 'stage', 'recruiter', 'hm', 'req', 'source', 'when'],
  rule: ['reason', 'stage', 'recruiter', 'hm', 'req', 'source', 'when'],
  source: ['source', 'outcome', 'stage', 'recruiter', 'hm', 'req', 'when'],
  hire: ['when', 'source', 'recruiter', 'hm', 'req'],
  offer: ['outcome', 'when', 'recruiter', 'hm', 'req', 'source'],
  outstandingOffer: ['recruiter', 'hm', 'req', 'when'],
  interview: ['stage', 'status', 'when', 'recruiter', 'hm', 'req'],
  upcomingInterview: ['stage', 'when', 'recruiter', 'hm', 'req'],
  scorecard: ['vote', 'stage', 'when', 'req'],
  stageScorecards: ['outcome', 'source', 'req', 'when'],
  people: ['stage', 'when', 'recruiter', 'hm', 'source', 'req'],
  // The table already counts by requisition, so the picture counts the same candidate rows another way.
  reqSummary: ['stage', 'recruiter', 'hm', 'source', 'when'],
};

/** Outreach rows are a connected tool's weekly totals, not people, so they get no picture. A 'reqSummary' section that lists requisitions of its own (its number counts those, not the rows) gets none either: the drawer leaves it out. */
export const glanceShape = (shape: EvidenceShape): boolean => shape !== 'outreach';

export const NOT_RECORDED = 'Not recorded';
export const NOT_DATED = 'Not dated';

const OFFER_LABEL: Record<NonNullable<GlanceRow['offerOutcome']>, string> = {
  accepted: 'Accepted', declined: 'Declined', closed: 'Closed, no decision', pending: 'Pending',
};

const recorded = (value: string | null | undefined): string => {
  const text = (value ?? '').trim();
  return !text || text === NA ? NOT_RECORDED : text;
};

/** A row's group under a grouping other than 'when'. */
function groupOf(row: GlanceRow, dimension: Exclude<GlanceDimension, 'when'>, shape: EvidenceShape): string {
  switch (dimension) {
    case 'reason': return recorded(row.reason);
    case 'outcome': return recorded(row.journeyOutcome?.label ?? (row.offerOutcome ? OFFER_LABEL[row.offerOutcome] : null));
    case 'source': return recorded(row.source);
    case 'stage': return recorded(shape === 'interview' || shape === 'upcomingInterview' || shape === 'scorecard' ? row.interview?.stage ?? row.stage : row.stage);
    case 'status': return recorded(row.interview?.status);
    case 'vote': return recorded(row.scorecard?.vote);
    case 'recruiter': return recorded(row.recruiter);
    case 'hm': return recorded(row.hiringManager);
    case 'req': return recorded(row.reqLabel);
  }
}

/** Blanks and the folded rest are muted, the same grey on every picture. */
export const MUTED_TONE = 'hsl(var(--muted-foreground))';
/** An outcome's colour, the drawer's own rule (JOURNEY_TONE): green hired or accepted, amber the candidate's no, red the company's, grey closed. */
const OUTCOME_TONE: Record<string, string> = {
  hired: 'hsl(var(--success))', accepted: 'hsl(var(--success))',
  declined: 'hsl(var(--warning))', withdrew: 'hsl(var(--warning))',
  rejected: 'hsl(var(--destructive))', closed: MUTED_TONE,
};
const sourceTone = (name: string): string | undefined => {
  const key = Object.keys(SOURCE_COLORS).find(k => k.toLowerCase() === name.toLowerCase());
  return key ? SOURCE_COLORS[key] : undefined;
};
// A role-pipeline label ('Review', 'Recruiter screen') reads as its canonical stage first.
const stageTone = (label: string): string | undefined =>
  STAGE_COLORS[PIPELINE_STAGES.find(stage => stage.label === label)?.key ?? label.toUpperCase().replace(/[^A-Z]+/g, '_')];

/** The colour a row's group carries: only where the app already fixes one (sources, canonical stages, outcomes). People, requisitions and dates stay plain. */
function toneOf(row: GlanceRow, dimension: GlanceDimension, shape: EvidenceShape, key: string): string | undefined {
  if (key === NOT_RECORDED || key === NOT_DATED) return MUTED_TONE;
  switch (dimension) {
    case 'source': return sourceTone(key);
    // An interview's stage is the ATS's interview name, not a canonical stage: plain.
    case 'stage': return shape === 'interview' || shape === 'upcomingInterview' || shape === 'scorecard' ? undefined : stageTone(key);
    case 'outcome': {
      const kind = row.journeyOutcome ? row.journeyOutcome.kind : row.offerOutcome;
      return kind ? OUTCOME_TONE[kind] : undefined;
    }
    default: return undefined;
  }
}

export type GlanceGrain = 'day' | 'week' | 'month' | 'quarter';

/** The bucket size that keeps a date picture to a readable number of columns. */
export function glanceGrain(first: Date, last: Date): GlanceGrain {
  const days = (startOfDay(last).getTime() - startOfDay(first).getTime()) / 86_400_000;
  if (days <= 14) return 'day';
  if (days <= 26 * 7) return 'week';
  if (days <= 730) return 'month';
  return 'quarter';
}

const START: Record<GlanceGrain, (d: Date) => Date> = { day: startOfDay, week: d => startOfWeek(d), month: startOfMonth, quarter: startOfQuarter };
const STEP: Record<GlanceGrain, (d: Date, n: number) => Date> = { day: addDays, week: addWeeks, month: addMonths, quarter: addQuarters };

/** A bucket's name as a column label: "Sep 8" for a day or a week, "Sep '26" for a month, "Q3 '26" for a quarter. */
export function bucketLabel(start: Date, grain: GlanceGrain): string {
  if (grain === 'month') return format(start, "MMM ''yy");
  if (grain === 'quarter') return format(start, "QQQ ''yy");
  return format(start, 'MMM d');
}

export interface GlanceGroup {
  /** What filters the table: the group's name, or a bucket's start time. */
  key: string;
  label: string;
  count: number;
  /** A date bucket's start; absent for named groups and "Not dated". */
  start?: Date;
  /** Stands for several smaller groups ("Other"). */
  members?: string[];
  /** The colour this group carries everywhere in the app (a source, a canonical stage, an outcome), or the muted one for a blank; absent: the plain bar colour. */
  tone?: string;
}

export interface Glance {
  dimension: GlanceDimension;
  groups: GlanceGroup[];
  /** 'when' only: the bucket size. */
  grain?: GlanceGrain;
  /** Rows with no date ('when' only), shown beside the columns. */
  undated?: GlanceGroup;
  total: number;
}

/** Named groups shown before the rest fold into "Other". */
export const GLANCE_MAX_GROUPS = 8;

/** The key a row carries under a grouping, so a picked group filters the table to exactly its count. */
export function glanceKey(row: GlanceRow, dimension: GlanceDimension, shape: EvidenceShape, grain?: GlanceGrain): string {
  if (dimension === 'when') return row.at && grain ? String(START[grain](row.at).getTime()) : NOT_DATED;
  return groupOf(row, dimension, shape);
}

/** The rows counted by one grouping. Null when the grouping does not split them (one group, or nothing dated twice apart). */
export function glanceOf(rows: readonly GlanceRow[], dimension: GlanceDimension, shape: EvidenceShape): Glance | null {
  if (rows.length < 2) return null;
  if (dimension === 'when') {
    const dated = rows.filter(row => row.at).map(row => row.at as Date);
    if (dated.length === 0) return null;
    // A loop, not Math.min(...times): a large drawer's rows would overflow the argument list.
    let first = Infinity; let lastAt = -Infinity;
    for (const d of dated) { const t = d.getTime(); if (t < first) first = t; if (t > lastAt) lastAt = t; }
    const grain = glanceGrain(new Date(first), new Date(lastAt));
    const counts = new Map<number, number>();
    for (const d of dated) {
      const key = START[grain](d).getTime();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    if (counts.size < 2) return null;
    const groups: GlanceGroup[] = [];
    const keys = [...counts.keys()].sort((a, b) => a - b);
    const last = keys[keys.length - 1];
    // Every bucket between the first and the last, empty ones included: a gap is part of the picture.
    for (let start = new Date(keys[0]); start.getTime() <= last; start = START[grain](STEP[grain](start, 1))) {
      groups.push({ key: String(start.getTime()), label: bucketLabel(start, grain), count: counts.get(start.getTime()) ?? 0, start });
    }
    const undatedCount = rows.length - dated.length;
    return { dimension, groups, grain, undated: undatedCount ? { key: NOT_DATED, label: NOT_DATED, count: undatedCount, tone: MUTED_TONE } : undefined, total: rows.length };
  }
  const counts = new Map<string, number>();
  const tones = new Map<string, string | undefined>();
  for (const row of rows) {
    const key = groupOf(row, dimension, shape);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!tones.has(key)) tones.set(key, toneOf(row, dimension, shape, key));
  }
  if (counts.size < 2) return null;
  // Largest first; "Not recorded" goes last among equals so a recorded value leads.
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] === NOT_RECORDED ? 1 : b[0] === NOT_RECORDED ? -1 : a[0].localeCompare(b[0])));
  if (sorted.length <= GLANCE_MAX_GROUPS) {
    return { dimension, groups: sorted.map(([key, count]) => ({ key, label: key, count, tone: tones.get(key) })), total: rows.length };
  }
  const shown = sorted.slice(0, GLANCE_MAX_GROUPS - 1);
  const rest = sorted.slice(GLANCE_MAX_GROUPS - 1);
  return {
    dimension,
    groups: [
      ...shown.map(([key, count]) => ({ key, label: key, count, tone: tones.get(key) })),
      { key: OTHER_KEY, label: `${rest.length.toLocaleString()} others`, count: rest.reduce((sum, [, n]) => sum + n, 0), members: rest.map(([key]) => key), tone: MUTED_TONE },
    ],
    total: rows.length,
  };
}

/** The key of the folded "others" group; a name can never equal it. */
export const OTHER_KEY = '\u0000other';

/** The groupings that split this section's rows, in the order its shape reads them; the first is where it opens. */
export function glanceDimensions(rows: readonly GlanceRow[], shape: EvidenceShape): Glance[] {
  if (!glanceShape(shape)) return [];
  const order = SHAPE_ORDER[shape] ?? SHAPE_ORDER.people!;
  return order.map(dimension => glanceOf(rows, dimension, shape)).filter((g): g is Glance => g !== null);
}

/** Whether a row belongs to the picked group of a glance. */
export function inGlanceGroup(row: GlanceRow, glance: Glance, key: string, shape: EvidenceShape): boolean {
  const own = glanceKey(row, glance.dimension, shape, glance.grain);
  if (key === OTHER_KEY) return glance.groups.find(g => g.key === OTHER_KEY)?.members?.includes(own) ?? false;
  return own === key;
}
