/**
 * assistantEvidence — the rows behind a number in an assistant answer.
 *
 * Everywhere else in PlatoVue a number opens the rows it was counted from in
 * the shared evidence drawer (docs/evidence-drill-down.md). An answer block
 * names a fact-pack key path and the app plots its value, so the same rule
 * lives here: a key path maps to the drawer request the page would open for
 * that number, or to a plain sentence saying why no rows exist.
 *
 * Nothing here computes a metric and nothing here is sent to a model. The
 * ids come from a ledger built beside the pack by the same predicates that
 * produced the counts (askFactPackService.buildAskEvidenceLedger), and the
 * drawer requests come from the builders the pages already use
 * (outcomeEvidence, evidenceRows).
 *
 * Two steps, so a render stays cheap. `forValue` / `forRow` decide from the
 * key path alone whether a number has rows (`rows`, with an `open` function)
 * or why it has none (`none`). Only `open()` touches data: it builds the
 * ledger on first use and checks that the rows add up to the number the
 * answer printed. When the data moved since the answer was written they do
 * not, and `open()` refuses (`none`) rather than show rows that disagree with
 * the number.
 */

import type { AskFactPack } from '../types/askTypes';
import type { Candidate, Requisition, User } from '../types/entities';
import type { EvidenceRequest } from '../types/evidence';
import type { OutreachMeasure, OutreachSummary } from '../types/outreach';
import type { AskEvidenceLedger } from './askFactPackService';
import { evidenceLookup, evidenceRowsForIds, evidenceSection, outreachEvidence } from './evidenceRows';
import {
  acceptRateEvidence,
  hiresEvidence,
  offersEvidence,
  requisitionEvidence,
  timeToFillEvidence,
  type OutcomeEvidenceContext,
} from './outcomeEvidence';
import { formatDateRange } from '../components/v2/format';
import { attentionRoles, type PhoneBrief } from './phoneBriefService';
import { openReqStageLabel } from './openReqScan';
import type { OpenReqRow, OperationalSignal } from './openReqStatusService';

// ── Contract ──────────────────────────────────────────────────────────

/** What opening a number produced: the drawer request, or why it cannot open now. */
export type OpenedEvidence =
  | { kind: 'opened'; request: EvidenceRequest; count: number }
  | { kind: 'none'; reason: string };

export type EvidenceResolution =
  | { kind: 'rows'; open: () => OpenedEvidence }
  | { kind: 'none'; reason: string };

export interface AssistantEvidence {
  /** Does the number a metric block names (a key path into the pack) have rows? */
  forValue: (keyPath: string) => EvidenceResolution;
  /** Does one row of a table block (the row object the pack held) have rows? */
  forRow: (rowsKeyPath: string, row: Record<string, unknown>) => EvidenceResolution;
}

export const STALE_REASON = 'The data changed after this answer was written, so its rows no longer match its numbers. Ask again to open them.';
export const NO_SCOPE_REASON = 'No rows are kept for the numbers on this page. Open the number on the page itself.';

export const none = (reason: string): { kind: 'none'; reason: string } => ({ kind: 'none', reason });

/** Every number in a stale answer says why it will not open. */
export const STALE_EVIDENCE: AssistantEvidence = {
  forValue: () => none(STALE_REASON),
  forRow: () => none(STALE_REASON),
};

/** Pages with no mapping: plain numbers, with the reason. */
export const NO_EVIDENCE: AssistantEvidence = {
  forValue: () => none(NO_SCOPE_REASON),
  forRow: () => none(NO_SCOPE_REASON),
};

// ── Key paths ─────────────────────────────────────────────────────────

/** "velocity.funnel[2].candidate_count" and "velocity.funnel.2.candidate_count" are the same path. */
export function pathSegments(keyPath: string): string[] {
  return keyPath
    .replace(/\[(\d+)\]/g, '.$1')
    .split('.')
    .filter(part => part !== '');
}

export function readPath(root: unknown, keyPath: string): unknown {
  let current: any = root;
  for (const part of pathSegments(keyPath)) {
    if (current === null || current === undefined) return undefined;
    current = current[part];
  }
  return current;
}

/**
 * A metric may name a KPI object instead of its scalar (`control_tower.kpis.offer_count`):
 * the validator reads such an object as its `.value` (assistantBlocks.readScalar),
 * so the mapping does too.
 */
export function withValueSuffix(root: unknown, keyPath: string): string {
  const hit = readPath(root, keyPath);
  return hit && typeof hit === 'object' && !Array.isArray(hit) && 'value' in (hit as object) ? `${keyPath}.value` : keyPath;
}

export const isIndex = (segment: string | undefined) => segment !== undefined && /^\d+$/.test(segment);

/** The path with each index replaced by "#": "sources.top_by_volume.#.candidate_count". */
function shapeOf(segments: string[]): string {
  return segments.map(segment => (isIndex(segment) ? '#' : segment)).join('.');
}

// ── The workspace pack ────────────────────────────────────────────────

export interface WorkspaceEvidenceInput {
  pack: AskFactPack;
  /** Called once, on first open: it runs the pack's cohort again. */
  getLedger: () => AskEvidenceLedger;
  candidates: Candidate[];
  requisitions: Requisition[];
  users: User[];
  /** The Juicebox summary the pack's outreach section was read from. */
  outreach?: OutreachSummary | null;
  /**
   * The brief the pack's attention_roles section was read from (the /ask
   * canvas, useEntityBrief): its roles open the rows behind that section's
   * counts. Absent, those counts say where the rows are instead.
   */
  attentionBrief?: Pick<PhoneBrief, 'roles'> | null;
}

const NOT_A_COUNT = {
  hmLatency: 'This is a median of each hiring manager\'s own median wait, not a count of candidates. Open Hiring Managers for each manager\'s waits.',
  forecast: 'This is an estimate from stage odds, not a count of anyone. The estimate has no rows.',
  capacity: 'This is a recruiter workload figure. It has no candidate rows. Open Capacity for the recruiters behind it.',
  recruiters: 'The pack names recruiters as Recruiter N, so the people behind this figure are not kept with it. Open Recruiters for the rows.',
  managers: 'The pack names hiring managers as Manager N, so the requisitions behind this figure are not kept with it. Open Hiring Managers for the rows.',
  actions: 'Actions are tasks in the action queue, not candidates. Open Command Center for the actions.',
  rate: 'A rate or an average has no rows of its own. Open the counts it is made of to see the people.',
  setup: 'This describes the window or the data, not a count of people. There are no rows behind it.',
  wholeDataset: 'This is the size of the whole filtered dataset, not a finding. Open Data Health to see what is loaded.',
  bottleneck: 'This comes from comparing snapshots of the pipeline, not from candidate rows. Open Bottlenecks for the stages.',
  estimate: 'This is a score or a summary over many records, so it has no single list of rows. Open the counts beside it to see the people.',
  preMortem: 'This comes from the pre-mortem risk score, which has no candidate rows. Open Command Center for the risks.',
  writtenTable: 'This table is part of the answer\'s text, not a list in the data, so no rows are kept for it. Open the page it comes from for the rows.',
  atRiskTotal: 'This adds up several kinds of at-risk requisition. Open each kind (stalled, zombie, at risk) to see its requisitions.',
  attentionRoles: 'The roles needing attention are worked out on Open Req Status. Open it (Needs attention) for each role and its applications.',
  unknown: 'The pack keeps no rows for this figure.',
} as const;

/** Why a path with no rows has none, in words a reader could be shown. */
function reasonFor(shape: string): string {
  if (shape === '') return NOT_A_COUNT.writtenTable;
  if (shape === 'control_tower.risk_summary.total_at_risk') return NOT_A_COUNT.atRiskTotal;
  if (shape.startsWith('control_tower.kpis.hm_latency')) return NOT_A_COUNT.hmLatency;
  if (shape.startsWith('control_tower.action_summary') || shape.startsWith('actions')) return NOT_A_COUNT.actions;
  if (shape.startsWith('forecast')) return NOT_A_COUNT.forecast;
  if (shape.startsWith('capacity')) return NOT_A_COUNT.capacity;
  if (shape.startsWith('recruiter_performance')) return NOT_A_COUNT.recruiters;
  if (shape.startsWith('hiring_manager_ownership')) return NOT_A_COUNT.managers;
  if (shape.startsWith('bottlenecks')) return NOT_A_COUNT.bottleneck;
  if (shape.startsWith('attention_roles')) return NOT_A_COUNT.attentionRoles;
  if (shape.startsWith('explain')) return NOT_A_COUNT.estimate;
  if (shape.startsWith('meta.sample_sizes')) return NOT_A_COUNT.wholeDataset;
  if (shape.startsWith('meta.')) return NOT_A_COUNT.setup;
  if (/(rate|pct|share|conversion|score|avg|average|median|days|hours)/.test(shape)) return NOT_A_COUNT.rate;
  if (shape.startsWith('control_tower.risk_summary') || shape.startsWith('risks')) return NOT_A_COUNT.preMortem;
  return NOT_A_COUNT.unknown;
}

const OUTREACH_MEASURES: Record<string, OutreachMeasure> = {
  contacted: 'contacted',
  replied_so_far: 'replied',
  positive_so_far: 'interested',
  scheduling_so_far: 'scheduling',
  still_in_sequences: 'stillRunning',
};
const OUTREACH_TITLES: Record<OutreachMeasure, string> = {
  contacted: 'Put into outreach',
  replied: 'Replied so far',
  interested: 'Positive replies so far',
  scheduling: 'Scheduling',
  stillRunning: 'Still in sequences',
};

type Builder = () => OpenedEvidence;

/**
 * The applications an Open Req finding counted on its role: no recorded
 * movement counts every active application on it; a stage running long
 * counts the ones in that stage (the stage bucket the inventory grouped).
 */
function signalApplications(row: OpenReqRow, signal: OperationalSignal): { ids: string[]; description: string } {
  const title = row.req.req_title || row.req.req_id;
  if (signal.stageAging) {
    const stage = signal.stageAging.stage;
    return {
      ids: row.applications.filter(candidate => (candidate.current_stage || 'Unknown stage') === stage).map(candidate => candidate.candidate_id),
      description: `Active applications at ${openReqStageLabel(stage)} on ${title}, the stage running longer than its historical comparison on Open Req Status.`,
    };
  }
  return {
    ids: row.applications.map(candidate => candidate.candidate_id),
    description: `Active applications on ${title}, which has had no recorded stage movement past the Open Req Status threshold.`,
  };
}

export function createWorkspaceEvidence(input: WorkspaceEvidenceInput): AssistantEvidence {
  const { pack, getLedger, candidates, requisitions, users, outreach, attentionBrief } = input;

  let cached: { ledger: AskEvidenceLedger; ctx: OutcomeEvidenceContext } | null = null;
  const prepared = () => {
    if (cached) return cached;
    const ledger = getLedger();
    const ctx: OutcomeEvidenceContext = {
      candidateById: new Map(candidates.map(c => [c.candidate_id, c])),
      lookup: evidenceLookup(requisitions, users),
      rangeLabel: formatDateRange(ledger.window.start, ledger.window.end),
      scope: 'the current filters',
      subtitle: 'Ask PlatoVue',
    };
    cached = { ledger, ctx };
    return cached;
  };

  /** Rows must add up to the number the answer printed; if not, the data moved. */
  const checked = (request: EvidenceRequest, count: number, expected: unknown): OpenedEvidence => {
    if (typeof expected === 'number' && expected !== count) return none(STALE_REASON);
    return { kind: 'opened', request, count };
  };

  const people = (title: string, description: string, label: string, ids: string[], expected: unknown, stage?: string): OpenedEvidence => {
    const { ctx } = prepared();
    const rows = evidenceRowsForIds(ids, ctx.candidateById, ctx.lookup, undefined, stage ? { stage } : {});
    return checked({ title, subtitle: ctx.subtitle, description, sections: [evidenceSection('people', label, rows)] }, rows.length, expected);
  };

  const reqs = (title: string, description: string, label: string, reqIds: string[], withQuiet: boolean, expected: unknown): OpenedEvidence => {
    const { ledger, ctx } = prepared();
    const request = requisitionEvidence({
      title,
      subtitle: ctx.subtitle,
      description,
      label,
      reqIds,
      candidates,
      lookup: ctx.lookup,
      ...(withQuiet ? {
        measureHeader: 'Days since activity',
        measureOf: (_req, reqId) => {
          const days = ledger.daysQuietByReq.get(reqId) ?? null;
          return days === null ? { value: null, text: 'None recorded' } : { value: days, text: `${days.toLocaleString()} ${days === 1 ? 'day' : 'days'}` };
        },
      } : {}),
    });
    return checked(request, reqIds.length, expected);
  };

  /** An outreach request: its rows are the weekly rows, and they add up to the number. */
  const outreachRows = (request: EvidenceRequest, expected: unknown): OpenedEvidence => {
    // A week never synced opens nothing and says its count is unknown (the request's description).
    if (request.sections.length === 0) return { kind: 'opened', request, count: 0 };
    return checked(request, request.sections[0]?.outreach?.total ?? 0, expected);
  };

  const outreachBuilder = (segments: string[], expected: unknown): Builder | { kind: 'none'; reason: string } => {
    if (!outreach) return none('The Juicebox weekly rows are not loaded here, so this number has no rows to open.');
    const tail = segments.slice(1);
    if (tail[0] === 'totals' && tail.length === 2 && OUTREACH_MEASURES[tail[1]]) {
      const measure = OUTREACH_MEASURES[tail[1]];
      return () => outreachRows(outreachEvidence(outreach, { measure, title: OUTREACH_TITLES[measure] }), expected);
    }
    if (tail[0] === 'totals' && tail[1] === 'by_enrolled_by' && tail[2] === 'by_an_agent_no_one_approving') {
      return () => outreachRows(outreachEvidence(outreach, { measure: 'contacted', enrolledBy: 'agent_auto', title: 'Put into outreach by agents, no one approving' }), expected);
    }
    const weekPath = tail[0] === 'weekly' && isIndex(tail[1]) ? ['weekly', tail[1]] : tail[0] === 'last_complete_week' || tail[0] === 'this_week_so_far' ? [tail[0]] : null;
    if (weekPath) {
      const week = readPath(pack.outreach, weekPath.join('.')) as { week_start?: string } | undefined;
      const measureKey = tail[weekPath.length];
      const measure = measureKey ? OUTREACH_MEASURES[measureKey] : undefined;
      if (week?.week_start && measure) {
        const weekStart = week.week_start;
        return () => outreachRows(outreachEvidence(outreach, { measure, weekStart, title: OUTREACH_TITLES[measure] }), expected);
      }
    }
    return none('This outreach figure is a share, a comparison or a label. Open the counts it is made of to see the weekly rows.');
  };

  /** One row of a list the pack carries, and the field of it being opened (null: the row's own count). */
  const rowBuilder = (listShape: string, row: Record<string, unknown>, field: string | null): Builder | { kind: 'none'; reason: string } | null => {
    const countField = (name: string) => field === null || field === name;
    switch (listShape) {
      case 'velocity.funnel': {
        if (!countField('candidate_count')) return none(NOT_A_COUNT.rate);
        const stage = String(row.stage ?? '');
        const name = stage.replace(/_/g, ' ').toLowerCase();
        return () => people(
          `Reached ${name}`,
          `Candidates in the current filters who reached ${name} in the window, counted from their recorded stage entries.`,
          'Candidates', prepared().ledger.funnelReached.get(stage) ?? [], row.candidate_count, stage,
        );
      }
      case 'velocity.hires_by_month': {
        if (!countField('hires')) return null;
        const month = String(row.month ?? '');
        return () => people(`Hires in ${month}`, `Hires with a hire date in ${month}, in the current filters.`, 'Hires', prepared().ledger.hiresByMonth.get(month) ?? [], row.hires);
      }
      case 'sources.top_by_volume':
      case 'sources.top_by_conversion': {
        const name = String(row.source_name ?? '');
        if (field === 'hire_count') {
          return () => people(`${name} hires`, `Recruited hires from ${name} among candidates who entered the pipeline in the window.`, 'Hires', prepared().ledger.sourceHires.get(name) ?? [], row.hire_count);
        }
        if (field === null || field === 'candidate_count') {
          return () => people(`${name} candidates`, `Candidates from ${name} who entered the pipeline in the window.`, 'Candidates', prepared().ledger.sourceCandidates.get(name) ?? [], row.candidate_count);
        }
        return none(NOT_A_COUNT.rate);
      }
      case 'risks.top_risks':
      case 'risks.by_failure_mode.zombie':
      case 'risks.by_failure_mode.stalled':
      case 'risks.by_failure_mode.at_risk':
      case 'risks.by_failure_mode.pipeline_gap':
      case 'risks.by_failure_mode.hm_delay':
      case 'risks.by_failure_mode.offer_risk': {
        if (!countField('candidate_count')) return null;
        const reqId = String(row.req_id ?? '');
        return () => people(
          'Candidates on this req',
          `Candidate records on this requisition in the current filters, in the window ${prepared().ctx.rangeLabel}.`,
          'Candidates', prepared().ledger.candidateIdsByReq.get(reqId) ?? [], row.candidate_count,
        );
      }
      default:
        return null;
    }
  };

  const toResolution = (built: Builder | { kind: 'none'; reason: string }): EvidenceResolution =>
    typeof built === 'function' ? { kind: 'rows', open: built } : built;

  /** "sources.top_by_volume.#.hire_count" → the row path and the field read from it. */
  const rowPathOf = (segments: string[]): { rowPath: string; listShape: string; field: string } | null => {
    for (let i = segments.length - 2; i >= 1; i--) {
      if (isIndex(segments[i])) {
        return { rowPath: segments.slice(0, i + 1).join('.'), listShape: shapeOf(segments.slice(0, i)), field: segments.slice(i + 1).join('.') };
      }
    }
    return null;
  };

  const valueBuilder = (segments: string[]): Builder | { kind: 'none'; reason: string } | null => {
    const shape = shapeOf(segments);
    const kpis = pack.control_tower.kpis;
    switch (shape) {
      case 'control_tower.kpis.median_ttf.value':
      case 'control_tower.kpis.median_ttf.n':
        return () => {
          const { ledger, ctx } = prepared();
          return checked(timeToFillEvidence(ledger.outcomeIds, ctx, 'Median time to fill'), ledger.outcomeIds.timeToFillMeasuredIds.length, kpis.median_ttf.n);
        };
      case 'control_tower.kpis.offer_count.value':
      case 'control_tower.kpis.offer_count.n':
        return () => {
          const { ledger, ctx } = prepared();
          return checked(offersEvidence(ledger.outcomeIds, ctx, 'Offers extended'), ledger.outcomeIds.offerIds.length, kpis.offer_count.value);
        };
      case 'control_tower.kpis.accept_rate.value':
      case 'control_tower.kpis.accept_rate.n':
        return () => {
          const { ledger, ctx } = prepared();
          const decided = ledger.outcomeIds.acceptedOfferIds.length + ledger.outcomeIds.declinedOfferIds.length;
          return checked(acceptRateEvidence(ledger.outcomeIds, ctx, 'Offer accept rate'), decided, kpis.accept_rate.n);
        };
      case 'control_tower.kpis.accept_rate.pending':
        return () => {
          const { ledger, ctx } = prepared();
          const request = offersEvidence({ ...ledger.outcomeIds, offerIds: ledger.pendingOfferIds }, ctx, 'Offers with no decision');
          return checked(
            { ...request, description: `Offers extended in ${ctx.rangeLabel} that the candidate has neither accepted nor declined. They are not in the accept rate.` },
            ledger.pendingOfferIds.length, kpis.accept_rate.pending,
          );
        };
      case 'control_tower.kpis.stalled_reqs.value':
      case 'control_tower.risk_summary.by_type.stalled':
        return () => reqs(
          'Stalled reqs',
          'Open requisitions in the current filters with no candidate activity for 14 to 30 days, with the days since their last activity and the candidates still in play on them.',
          'Stalled reqs', prepared().ledger.stalledReqIds, true, readPath(pack, segments.join('.')),
        );
      case 'control_tower.risk_summary.by_type.zombie':
        return () => reqs(
          'Zombie reqs',
          'Open requisitions in the current filters with no candidate activity for 30 days or more, with the days since their last activity and the candidates still in play on them.',
          'Zombie reqs', prepared().ledger.zombieReqIds, true, readPath(pack, segments.join('.')),
        );
      case 'control_tower.risk_summary.by_type.at_risk':
        return () => reqs(
          'At-risk reqs',
          'Requisitions open 120 days or more with fewer than 5 candidates, with the candidates still in play on them.',
          'At-risk reqs', prepared().ledger.atRiskReqIds, false, readPath(pack, segments.join('.')),
        );
      case 'control_tower.risk_summary.by_type.pipeline_gap':
        return () => reqs(
          'Open reqs with no candidates',
          'Open requisitions in the current filters that have no candidate record at all.',
          'Open reqs with no candidates', prepared().ledger.noCandidateReqIds, false, readPath(pack, segments.join('.')),
        );
      case 'control_tower.median_time_to_hire.value':
      case 'control_tower.median_time_to_hire.n':
        return () => people(
          'Median time to hire',
          `Hires in ${prepared().ctx.rangeLabel} with an application date and a hire date, the ones the median days from application to hire is taken over. This is not time to fill.`,
          'Hires', prepared().ledger.timeToHireIds, pack.control_tower.median_time_to_hire?.n,
        );
      case 'meta.sample_sizes.total_hires':
        return () => {
          const { ledger, ctx } = prepared();
          return checked(hiresEvidence(ledger.outcomeIds, ctx, 'Hires'), ledger.outcomeIds.hireIds.length, pack.meta.sample_sizes.total_hires);
        };
      case 'meta.sample_sizes.total_offers':
        return () => {
          const { ledger, ctx } = prepared();
          return checked(offersEvidence(ledger.outcomeIds, ctx, 'Offers extended'), ledger.outcomeIds.offerIds.length, pack.meta.sample_sizes.total_offers);
        };
      case 'forecast.open_reqs':
        return () => reqs(
          'Open reqs', 'Open requisitions in the current filters, each with the candidates still in play on it.',
          'Open reqs', prepared().ledger.openReqIds, false, pack.forecast.open_reqs,
        );
      case 'forecast.active_candidates':
        return () => people(
          'Active candidates', 'Candidates in the current filters with no final outcome: the ones the forecast counts as in play.',
          'Active candidates', prepared().ledger.activeCandidateIds, pack.forecast.active_candidates,
        );
      case 'velocity.hires_windows.this_quarter_to_date.hires':
      case 'velocity.hires_windows.last_quarter.hires':
      case 'velocity.hires_windows.year_to_date.hires':
      case 'velocity.hires_windows.last_12_months.hires': {
        const windows = pack.velocity.hires_windows as Record<string, { label: string; months: string[]; hires: number }> | undefined;
        const hireWindow = windows?.[segments[2]];
        if (!hireWindow) return none(NOT_A_COUNT.unknown);
        return () => people(
          `Hires, ${hireWindow.label}`, `Hires with a hire date in ${hireWindow.label}, in the current filters.`,
          'Hires', hireWindow.months.flatMap(month => prepared().ledger.hiresByMonth.get(month) ?? []), hireWindow.hires,
        );
      }
      case 'attention_roles.count':
      case 'attention_roles.open_roles': {
        if (!attentionBrief || !pack.attention_roles?.available) return null;
        const open = shape === 'attention_roles.open_roles';
        const roles = open ? attentionBrief.roles : attentionRoles(attentionBrief.roles);
        const title = open ? 'Open roles' : 'Roles needing attention';
        return () => reqs(
          title,
          open
            ? 'Open roles in the current filters, not paused and not review queues: the roles the ones needing attention are counted among, as Open Req Status counts them.'
            : 'Open roles in the current filters that need attention by the Open Req Status rules (no recorded stage movement, or a stage running longer than its historical comparison), in the order the phone\'s Today lists them.',
          title, roles.map(role => role.row.req.req_id), false, readPath(pack, segments.join('.')),
        );
      }
      case 'attention_roles.top.#.signals.#.count': {
        if (!attentionBrief || !pack.attention_roles?.available) return null;
        const fact = pack.attention_roles.top[Number(segments[2])];
        const finding = fact?.signals[Number(segments[4])];
        const row = attentionBrief.roles.find(role => role.row.req.req_id === fact?.req_id)?.row;
        const signal = row?.signals.find(item => item.id === finding?.id);
        if (!row || !signal || !finding) return null;
        const { ids, description } = signalApplications(row, signal);
        return () => people(`${row.req.req_title || row.req.req_id} · ${signal.title}`, description, 'Applications', ids, finding.count);
      }
      default:
        return null;
    }
  };

  const forValue = (rawPath: string): EvidenceResolution => {
    const keyPath = withValueSuffix(pack, rawPath);
    const segments = pathSegments(keyPath);
    if (segments[0] === 'outreach') {
      return toResolution(outreachBuilder(segments, readPath(pack, keyPath)));
    }
    const direct = valueBuilder(segments);
    if (direct) return toResolution(direct);

    // A bare row (`velocity.funnel[0]`) opens that row's own count.
    if (isIndex(segments[segments.length - 1])) {
      const row = readPath(pack, keyPath);
      const built = row && typeof row === 'object' ? rowBuilder(shapeOf(segments.slice(0, -1)), row as Record<string, unknown>, null) : null;
      return built ? toResolution(built) : none(reasonFor(shapeOf(segments)));
    }

    // A value inside one of the pack's lists reads the same rows the list row does.
    const inRow = rowPathOf(segments);
    if (inRow) {
      const row = readPath(pack, inRow.rowPath);
      if (row && typeof row === 'object') {
        const built = rowBuilder(inRow.listShape, row as Record<string, unknown>, inRow.field);
        if (built) return toResolution(built);
      }
    }
    return none(reasonFor(shapeOf(segments)));
  };

  const forRow = (rowsKeyPath: string, row: Record<string, unknown>): EvidenceResolution => {
    const listShape = shapeOf(pathSegments(rowsKeyPath));
    const built = rowBuilder(listShape, row, null);
    return built ? toResolution(built) : none(reasonFor(listShape));
  };

  return { forValue, forRow };
}
