// Ask Intent Service
// Deterministic intent matching and handlers for AI-OFF mode

import { closedTopicResponse } from './askAccess';
import {
  AskFactPack,
  AttentionRolesPackSection,
  BottleneckFactPack,
  BottleneckStageSummary,
  IntentHandler,
  IntentResponse,
  FactCitation,
  DeepLinkSpec,
  FilterContext,
  KPIMetric,
} from '../types/askTypes';
import { isValid, parseISO } from 'date-fns';
import { formatDateRange } from '../components/v2/format';
import { DEFAULT_SLA_POLICIES } from '../types/slaTypes';
import { BLUEPRINT_QUESTION_PATTERNS, parseBlueprintQuestion } from './blueprint/blueprintQuestion';
import { blueprintAnswerMarkdown, blueprintLinkParams, chooseRole, rolesLine, sectionRoles, summaryFromSection } from './blueprint/blueprintAsk';
import { formatDay, parseDay } from './blueprint/blueprintSummary';

/**
 * An action's name in a Sources list. Many actions share a title ("Submit
 * interview feedback for this candidate."), and one hiring manager can owe
 * two of them, so the owner and the req go beside it: identical lines cannot
 * be told apart.
 */
function actionCitationLabel(action: { title: string; owner_label: string; req_title?: string | null }): string {
  const title = action.title.replace(/\.\s*$/, '');
  return [title, action.owner_label, action.req_title].filter(Boolean).join(' · ');
}

/**
 * Two actions can still read the same after that: one hiring manager owing
 * feedback on two candidates for one req. The candidates cannot be named in a
 * citation, so repeats are counted instead ("1 of 2", "2 of 2"), which says
 * that they are separate actions rather than one line printed twice.
 */
function numberRepeatedLabels(citations: FactCitation[]): FactCitation[] {
  const totals = new Map<string, number>();
  for (const citation of citations) totals.set(citation.label, (totals.get(citation.label) ?? 0) + 1);
  const seen = new Map<string, number>();
  return citations.map(citation => {
    const total = totals.get(citation.label) ?? 1;
    if (total < 2) return citation;
    const nth = (seen.get(citation.label) ?? 0) + 1;
    seen.set(citation.label, nth);
    return { ...citation, label: `${citation.label} · ${nth} of ${total}` };
  });
}

// ─────────────────────────────────────────────────────────────
// Filter Preservation Helpers
// ─────────────────────────────────────────────────────────────

/**
 * Build deep link params from filter context to preserve filters when navigating
 */
function buildFilterParams(filterContext: FilterContext | undefined): Record<string, string> {
  const params: Record<string, string> = {};

  if (!filterContext) return params;

  if (filterContext.recruiter_ids?.length > 0) {
    params.recruiterIds = filterContext.recruiter_ids.join(',');
  }
  if (filterContext.date_range_start) {
    params.dateStart = filterContext.date_range_start;
  }
  if (filterContext.date_range_end) {
    params.dateEnd = filterContext.date_range_end;
  }
  if (filterContext.date_range_preset) {
    params.datePreset = filterContext.date_range_preset;
  }
  if (filterContext.functions?.length > 0) {
    params.functions = filterContext.functions.join(',');
  }
  if (filterContext.business_units?.length > 0) {
    params.businessUnits = filterContext.business_units.join(',');
  }
  if (filterContext.regions?.length > 0) {
    params.regions = filterContext.regions.join(',');
  }

  return params;
}

/**
 * Build a deep link spec with filter context preserved
 */
function buildDeepLink(
  label: string,
  tab: string,
  factPack: AskFactPack,
  additionalParams: Record<string, string> = {}
): DeepLinkSpec {
  return {
    label,
    tab,
    params: {
      ...buildFilterParams(factPack.meta.filter_context),
      ...additionalParams,
    },
  };
}

// ─────────────────────────────────────────────────────────────
// Section Availability Helpers
// ─────────────────────────────────────────────────────────────

/**
 * Fact Pack sections may carry an `available` flag (and a reason) when the
 * underlying data could not be computed. Not every section has one, so these
 * helpers read the flag defensively: a section without the flag is treated as
 * present, and only an explicit `available: false` (or a missing section)
 * counts as unavailable.
 */
interface MaybeAvailableSection {
  available?: boolean;
  unavailable_reason?: string;
}

function isUnavailable(section: unknown): boolean {
  if (section === null || section === undefined) return true;
  if (typeof section !== 'object') return false;
  return (section as MaybeAvailableSection).available === false;
}

function unavailableReason(section: unknown, fallback: string): string {
  const reason = section && typeof section === 'object'
    ? (section as MaybeAvailableSection).unavailable_reason
    : undefined;
  return reason && reason.trim().length > 0 ? reason : fallback;
}

/**
 * True only when the action queue was actually computed for this snapshot.
 * "0 open actions" and "the action queue was not loaded" are different answers,
 * and printing the first when the second is true asserts a clean queue that was
 * never measured.
 */
function actionQueueLoaded(fp: AskFactPack): boolean {
  const actions = fp.actions;
  if (isUnavailable(actions)) return false;
  const summary = fp.control_tower?.action_summary;
  if (!summary || summary.available === false) return false;
  // Flagged loaded: a zero is a true zero (a scope with nothing open).
  if (actions?.available === true) return true;
  // A pack from before the flag: only a non-empty queue proves it was loaded.
  return summary.total_open > 0
    || (actions?.top_p0?.length ?? 0) > 0
    || (actions?.top_p1?.length ?? 0) > 0;
}

/** Render a KPI value with its unit, e.g. "72%", "42 days". */
function formatMetric(value: number, unit: string | undefined): string {
  if (unit === '%') return `${value}%`;
  if (unit === 'days') return `${value} day${value === 1 ? '' : 's'}`;
  if (!unit || unit === 'count') return `${value}`;
  return `${value} ${unit}`;
}

/**
 * Describe the Fact Pack's data window in one phrase, from meta.data_window.
 * It says WHICH window, not "the last N days": a pack built for Q1 is not
 * "the last 90 days", and calling a filtered range "the last 90 days" told
 * the reader the answer covered a period it never looked at.
 */
function windowPhrase(fp: AskFactPack): string {
  const w = fp.meta?.data_window;
  if (!w) return 'the current data window';
  const days = typeof w.days === 'number' ? `${w.days} day${w.days === 1 ? '' : 's'}` : null;
  if (w.start_date && w.end_date) {
    // Date-only ISO strings parse to local midnight, so the range reads the
    // same days as the filter bar ("Jun 1 – Aug 31, 2026").
    const start = parseISO(w.start_date);
    const end = parseISO(w.end_date);
    if (isValid(start) && isValid(end)) {
      const range = formatDateRange(start, end);
      return days ? `the ${days} from ${range}` : `the window from ${range}`;
    }
    return days
      ? `the ${days} from ${w.start_date} to ${w.end_date}`
      : `the window from ${w.start_date} to ${w.end_date}`;
  }
  return days ? `the ${days} in the data window` : 'the current data window';
}

/**
 * Compare a KPI to its target when the pack carries one, otherwise to the
 * green threshold already in the pack. Never invents a bar of its own.
 * `higherIsBetter` is read off the thresholds (green above red means up is
 * good), so accept rate and time to fill read correctly without a hardcode.
 */
function buildKpiComparison(
  kpi: KPIMetric,
  keyPrefix: string,
  ref: string,
  /** The metric's name for the citation ("Accept-rate"); the key's last segment when omitted. */
  citationName?: string
): { line: string; citation: FactCitation } | null {
  if (kpi?.value === null || kpi?.value === undefined) return null;
  const target = (kpi as KPIMetric & { target?: number | null }).target;
  const hasTarget = typeof target === 'number';
  const bar = hasTarget ? (target as number) : kpi.threshold?.green;
  if (typeof bar !== 'number') return null;

  const label = hasTarget ? 'target' : 'green threshold';
  const keyPath = hasTarget ? `${keyPrefix}.target` : `${keyPrefix}.threshold.green`;
  const higherIsBetter = (kpi.threshold?.green ?? 0) > (kpi.threshold?.red ?? 0);
  const delta = Math.round((kpi.value - bar) * 10) / 10;
  const gap = Math.abs(delta);
  const gapText = kpi.unit === '%' ? `${gap} point${gap === 1 ? '' : 's'}` : formatMetric(gap, kpi.unit);

  let line: string;
  if (delta === 0) {
    line = `Exactly on the ${label} of ${formatMetric(bar, kpi.unit)} ${ref}`;
  } else {
    const direction = delta > 0 ? 'above' : 'below';
    const good = (delta > 0) === higherIsBetter;
    line = `${gapText} ${direction} the ${label} of ${formatMetric(bar, kpi.unit)} — ${good ? 'ahead of plan' : 'behind plan'} ${ref}`;
  }

  return {
    line,
    citation: {
      ref,
      key_path: keyPath,
      label: citationName
        ? `${citationName} target${hasTarget ? '' : ' (green)'}`
        : `${label} for ${keyPrefix.split('.').pop()}`,
      value: bar,
    },
  };
}

/** Status word for a KPI status, used consistently across handlers. */
function statusLabel(status: 'green' | 'yellow' | 'red' | undefined): string {
  if (status === 'green') return 'On track';
  if (status === 'yellow') return 'Needs attention';
  if (status === 'red') return 'Critical';
  return 'Not scored';
}

// ─────────────────────────────────────────────────────────────
// Intent Matching
// ─────────────────────────────────────────────────────────────

/**
 * Match a user query to the best intent handler
 */
export function matchIntent(query: string, handlers: IntentHandler[]): IntentHandler | null {
  const normalized = query.toLowerCase().trim();

  // Phase 1: Exact pattern match (highest confidence)
  for (const h of handlers) {
    for (const pattern of h.patterns) {
      if (pattern.test(normalized)) {
        return h;
      }
    }
  }

  // Phase 2: Keyword scoring
  let bestMatch: IntentHandler | null = null;
  let bestScore = 0;

  for (const h of handlers) {
    const score = calculateKeywordScore(normalized, h.keywords);
    if (score > bestScore && score >= 0.4) {  // 40% threshold
      bestScore = score;
      bestMatch = h;
    }
  }

  return bestMatch;
}

/**
 * Calculate keyword match score
 */
function calculateKeywordScore(query: string, keywords: string[]): number {
  if (keywords.length === 0) return 0;

  let matches = 0;
  for (const kw of keywords) {
    if (query.includes(kw.toLowerCase())) {
      matches++;
    }
  }

  return matches / keywords.length;
}

// ─────────────────────────────────────────────────────────────
// Handler: What's On Fire
// ─────────────────────────────────────────────────────────────

/** The cited key path of the stage with the most waits past SLA. */
const MOST_BREACHED_COUNT_PATH = 'bottlenecks.summary.most_breached_stage.breach_count';

type MostBreached =
  | { byCount: true; display_name: string; breach_count: number; sla_hours: number; ranked: BottleneckStageSummary | null }
  | { byCount: false; ranked: BottleneckStageSummary };

/**
 * The stage with the most waits past its SLA, over every stage
 * (summary.most_breached_stage), with its top_stages entry when it has one
 * for the median wait and share. A pack built before the count was carried
 * has none; the page's first-ranked stage stands in, and the answer says
 * that is its basis.
 */
function mostBreachedStage(b: BottleneckFactPack): MostBreached | null {
  const most = b.summary?.most_breached_stage;
  if (most) return { byCount: true, ...most, ranked: (b.top_stages ?? []).find(s => s.stage === most.stage) ?? null };
  const first = b.top_stages?.[0];
  return first ? { byCount: false, ranked: first } : null;
}

/**
 * The open roles needing attention, as the phone's Today lists them; null
 * when the pack has none (a pack built before the section, a filtered pack)
 * or this member cannot open Open Req Status, where the list lives.
 */
function attentionRolesOf(fp: AskFactPack): AttentionRolesPackSection | null {
  const section = fp.attention_roles;
  if (!section || fp.meta?.access?.closed_sections?.includes('attention_roles')) return null;
  return section;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const whatsOnFireHandler: IntentHandler = {
  intent_id: 'whats_on_fire',
  patterns: [
    /what('s| is) on fire/i,
    /\b(urgent|critical|burning|emergency)\b/i,
    /\bneeds? (urgent )?attention\b/i,
    // "What should I focus on" leads with the same roles (owner decision 2026-12-21: one "needs attention" list).
    /\b(what|where) should (i|we) focus\b/i,
  ],
  keywords: ['fire', 'urgent', 'critical', 'burning', 'emergency'],
  fact_keys_used: [
    'attention_roles',
    'actions.top_p0',
    'control_tower.risk_summary.by_type.zombie',
    'control_tower.kpis.stalled_reqs',
    'bottlenecks.summary.total_breaches',
    'bottlenecks.summary.most_breached_stage',
    'bottlenecks.top_stages',
  ],
  handler: (fp: AskFactPack): IntentResponse => {
    const p0Actions = fp.actions.top_p0;
    const zombieCount = fp.control_tower.risk_summary.by_type.zombie || 0;
    const stalledCount = fp.control_tower.kpis.stalled_reqs.value || 0;
    // Stage stays past their SLA, as the Bottlenecks page counts them, with
    // its SLA times: a candidate waiting past the SLA needs someone now.
    const bottlenecks = fp.bottlenecks?.available ? fp.bottlenecks : null;
    const breachCount = bottlenecks?.summary.total_breaches ?? 0;
    // The roles needing attention lead: the phone's Today list, its order and its cut.
    const roles = attentionRolesOf(fp);
    const rolesPending = roles?.pending === true;
    const roleCount = roles?.available ? roles.count : 0;
    const rolesLink = buildDeepLink('View roles needing attention', 'open-req-status', fp, { view: 'attention' });

    // Titled by what it leads with: the roles when the pack has them.
    let md = roles ? `## What needs attention\n\n` : `## What's on fire\n\n`;

    if (p0Actions.length === 0 && zombieCount === 0 && stalledCount === 0 && breachCount === 0 && roleCount === 0) {
      // Not counted yet is not none: no all-clear until breaches and roles are counted.
      const notYet = [
        fp.bottlenecks?.pending ? 'Stage times are still being measured, so waits past SLA are not counted yet.' : null,
        rolesPending ? 'Roles needing attention are still being worked out.' : null,
      ].filter(Boolean);
      if (notYet.length > 0) {
        md += `No critical actions, zombie or stalled reqs. ${notYet.join(' ')} Ask again in a moment.\n`;
      } else {
        md += `**Good news!** Nothing critical requires immediate attention.\n`;
        if (roles?.available) md += `\nNo open role needs attention by the open-role rules.\n`;
      }
      return {
        answer_markdown: md,
        citations: [],
        deep_links: [buildDeepLink('Open Command Center', 'control-tower', fp), ...(roles?.available ? [rolesLink] : [])],
        suggested_questions: ['Show me risks', 'What should I work on?'],
      };
    }

    const citations: FactCitation[] = [];
    let citationIndex = 1;

    // Roles needing attention: each with the finding that put it on the list.
    if (roles?.available && roles.count > 0) {
      md += `### Roles needing attention\n\n`;
      md += `${roles.count} [${citationIndex}] of ${plural(roles.open_roles, 'open role')} [${citationIndex + 1}] need attention by the open-role rules.\n\n`;
      citations.push(
        { ref: `[${citationIndex}]`, key_path: 'attention_roles.count', label: 'Open roles needing attention', value: roles.count },
        { ref: `[${citationIndex + 1}]`, key_path: 'attention_roles.open_roles', label: 'Open roles', value: roles.open_roles },
      );
      citationIndex += 2;
      roles.top.forEach((role, i) => {
        const signal = role.signals[0];
        let line = `${i + 1}. **${role.req_title}**`;
        if (signal) {
          line += ` - ${signal.title}`;
          if (signal.count !== null) {
            line += `, ${plural(signal.count, 'application')} [${citationIndex}]`;
            citations.push({
              ref: `[${citationIndex}]`,
              key_path: `attention_roles.top[${i}].signals[0].count`,
              label: `${role.req_title} · ${signal.title}`,
              value: signal.count,
            });
            citationIndex++;
          }
        }
        md += `${line}\n`;
      });
      if (roles.count > roles.top.length) md += `\nThe rest are on Open Req Status.\n`;
      md += `\n`;
    } else if (rolesPending) {
      md += `Roles needing attention are still being worked out.\n\n`;
    } else if (roles?.available) {
      md += `No open role needs attention by the open-role rules.\n\n`;
    }

    // P0 Actions
    if (p0Actions.length > 0) {
      md += `### Critical Actions (${p0Actions.length})\n\n`;
      p0Actions.forEach((a, i) => {
        md += `${i + 1}. **${a.title}** - ${a.owner_label} [${citationIndex}]\n`;
        citations.push({
          ref: `[${citationIndex}]`,
          key_path: `actions.top_p0[${i}].priority`,
          label: actionCitationLabel(a),
          value: a.priority,
        });
        citationIndex++;
      });
      md += `\n`;
    }

    // Zombie/Stalled
    if (zombieCount > 0 || stalledCount > 0) {
      md += `### At-Risk Requisitions\n\n`;
      if (zombieCount > 0) {
        md += `- ${zombieCount} zombie reqs (no activity 30+ days) [${citationIndex}]\n`;
        citations.push({
          ref: `[${citationIndex}]`,
          key_path: 'control_tower.risk_summary.by_type.zombie',
          label: 'Zombie Reqs',
          value: zombieCount,
        });
        citationIndex++;
      }
      if (stalledCount > 0) {
        md += `- ${stalledCount} stalled reqs (no activity 14+ days) [${citationIndex}]\n`;
        citations.push({
          ref: `[${citationIndex}]`,
          key_path: 'control_tower.kpis.stalled_reqs.value',
          label: 'Stalled Reqs',
          value: stalledCount,
        });
        citationIndex++;
      }
      md += `\n`;
    }

    // SLA breaches, and the stage with the most of them.
    if (bottlenecks && breachCount > 0) {
      md += `### SLA breaches\n\n`;
      md += `- ${breachCount} time${breachCount === 1 ? '' : 's'} a candidate waited in a stage past its SLA [${citationIndex}]\n`;
      citations.push({
        ref: `[${citationIndex}]`,
        key_path: 'bottlenecks.summary.total_breaches',
        label: 'Waits past a stage SLA',
        value: breachCount,
      });
      citationIndex++;
      const worst = mostBreachedStage(bottlenecks);
      if (worst && worst.byCount) {
        const median = worst.ranked ? ` (median wait ${worst.ranked.median_hours.toFixed(0)}h)` : '';
        md += `- Most waits past SLA: ${worst.display_name}, ${worst.breach_count} [${citationIndex}] past its ${worst.sla_hours}h SLA${median}\n`;
        citations.push({
          ref: `[${citationIndex}]`,
          key_path: MOST_BREACHED_COUNT_PATH,
          label: `${worst.display_name} waits past SLA`,
          value: worst.breach_count,
        });
      } else if (worst) {
        const stage = worst.ranked;
        md += `- Ranked first on the Bottlenecks page: ${stage.display_name}, median wait ${stage.median_hours.toFixed(0)}h [${citationIndex}] against a ${stage.sla_hours}h SLA\n`;
        citations.push({
          ref: `[${citationIndex}]`,
          key_path: 'bottlenecks.top_stages[0].median_hours',
          label: `${stage.display_name} median hours`,
          value: stage.median_hours,
        });
      }
    }

    return {
      answer_markdown: md,
      citations: numberRepeatedLabels(citations),
      deep_links: [
        ...(roleCount > 0 ? [rolesLink] : []),
        buildDeepLink('View all actions', 'control-tower', fp, { view: 'actions' }),
        buildDeepLink('View stalled reqs', 'control-tower', fp, { filter: 'stalled' }),
        ...(bottlenecks && breachCount > 0 ? [buildDeepLink('View Bottlenecks & SLAs', 'bottlenecks', fp)] : []),
      ],
      suggested_questions: [
        'Why is time to offer high?',
        'Show me top risks',
        'Who has the most overdue actions?',
      ],
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: Top Risks
// ─────────────────────────────────────────────────────────────

export const topRisksHandler: IntentHandler = {
  intent_id: 'top_risks',
  patterns: [
    /\b(risks?|at risk|problems?|issues?)\b/i,
    /what.*(risk|problem|issue)/i,
  ],
  keywords: ['risk', 'risks', 'at risk', 'problems', 'issues'],
  fact_keys_used: [
    'risks.top_risks',
    'control_tower.risk_summary',
  ],
  handler: (fp: AskFactPack): IntentResponse => {
    const topRisks = fp.risks.top_risks;
    const riskSummary = fp.control_tower.risk_summary;

    let md = `## Top Risks\n\n`;

    if (topRisks.length === 0) {
      md += `**Good news!** No high-risk requisitions detected.\n`;
      md += `\nTotal at-risk reqs: ${riskSummary.total_at_risk}\n`;
      return {
        answer_markdown: md,
        citations: [{
          ref: '[1]',
          key_path: 'control_tower.risk_summary.total_at_risk',
          label: 'Total At Risk',
          value: riskSummary.total_at_risk,
        }],
        deep_links: [buildDeepLink('Open Command Center', 'control-tower', fp)],
        suggested_questions: ['What actions should I take?', 'Show me forecast'],
      };
    }

    const citations: FactCitation[] = [];

    // The headline and the breakdown must count the same cohort. When the
    // pack's total_at_risk disagrees with the sum of by_type (e.g. a capped
    // total), lead with the sum and cite the parts it is made of, so the
    // headline can never contradict the lines under it.
    const riskTypes = Object.entries(riskSummary.by_type).filter(([, count]) => typeof count === 'number' && count > 0) as Array<[string, number]>;
    const byTypeTotal = riskTypes.reduce((sum, [, count]) => sum + count, 0);
    const totalsAgree = riskSummary.total_at_risk === byTypeTotal;
    let citationIndex = 1;

    if (totalsAgree || riskTypes.length === 0) {
      md += `**${riskSummary.total_at_risk} requisitions at risk** [${citationIndex}]\n\n`;
      citations.push({
        ref: `[${citationIndex}]`,
        key_path: 'control_tower.risk_summary.total_at_risk',
        label: 'Total At Risk',
        value: riskSummary.total_at_risk,
      });
      citationIndex++;

      md += `### Risk Breakdown\n`;
      riskTypes.forEach(([type, count]) => {
        md += `- ${type}: ${count}\n`;
      });
      md += `\n`;
    } else {
      md += `**${byTypeTotal} requisitions at risk** across ${riskTypes.length} failure mode${riskTypes.length === 1 ? '' : 's'} (sum of the breakdown below)\n\n`;
      md += `### Risk Breakdown\n`;
      riskTypes.forEach(([type, count]) => {
        md += `- ${type}: ${count} [${citationIndex}]\n`;
        citations.push({
          ref: `[${citationIndex}]`,
          key_path: `control_tower.risk_summary.by_type.${type}`,
          label: `At risk: ${type}`,
          value: count,
        });
        citationIndex++;
      });
      md += `\n`;
    }

    md += `### Top At-Risk Reqs\n\n`;
    md += `Showing ${Math.min(5, topRisks.length)} of ${topRisks.length} req${topRisks.length === 1 ? '' : 's'} in the top-risks list.\n\n`;
    topRisks.slice(0, 5).forEach((r, i) => {
      md += `${i + 1}. **${r.req_title}** - ${r.failure_mode} (${r.days_open === null ? 'open date unknown' : `${r.days_open}d open`}) [${citationIndex}]\n`;
      md += `   - ${r.top_driver}\n`;
      citations.push({
        ref: `[${citationIndex}]`,
        key_path: `risks.top_risks[${i}].risk_type`,
        label: r.req_title,
        value: r.risk_type,
      });
      citationIndex++;
    });

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('View all risks', 'control-tower', fp, { view: 'risks' }),
        buildDeepLink('View forecasting', 'forecasting', fp),
      ],
      suggested_questions: [
        'What actions should I take?',
        'Why is HM latency high?',
        'Show me stalled reqs',
      ],
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: Top Actions
// ─────────────────────────────────────────────────────────────

export const topActionsHandler: IntentHandler = {
  intent_id: 'top_actions',
  patterns: [
    /\b(actions?|tasks?|to do|todo)\b/i,
    /what should (i|we) do/i,
    /what.*(work on|focus)/i,
  ],
  keywords: ['actions', 'tasks', 'to do', 'what should I do', 'work on'],
  fact_keys_used: [
    'actions.top_p0',
    'actions.top_p1',
    'control_tower.action_summary',
  ],
  handler: (fp: AskFactPack): IntentResponse => {
    const actions = fp.actions;
    const top_p0 = actions?.top_p0 ?? [];
    const top_p1 = actions?.top_p1 ?? [];
    const by_owner_type = actions?.by_owner_type ?? { recruiter: 0, hiring_manager: 0, ta_ops: 0 };
    const summary = fp.control_tower.action_summary;
    const citations: FactCitation[] = [];
    let citationIndex = 1;

    // Do not assert an empty queue we never computed.
    if (!actionQueueLoaded(fp)) {
      return {
        answer_markdown: `## Top Actions\n\n${unavailableReason(actions, 'The action queue is not loaded in this data snapshot, so I cannot tell you how many actions are open.')}\n`,
        citations,
        deep_links: [
          buildDeepLink('View all actions', 'control-tower', fp, { view: 'actions' }),
        ],
        suggested_questions: [
          'What\'s on fire?',
          'Show me stalled reqs',
          'What are my top risks?',
        ],
      };
    }

    if (summary.total_open === 0) {
      return {
        answer_markdown: `## Top Actions\n\nThere are no open actions in this scope [1].\n`,
        citations: [{
          ref: '[1]',
          key_path: 'control_tower.action_summary.total_open',
          label: 'Total Open Actions',
          value: summary.total_open,
        }],
        deep_links: [
          buildDeepLink('View all actions', 'control-tower', fp, { view: 'actions' }),
        ],
        suggested_questions: [
          'What\'s on fire?',
          'Show me stalled reqs',
          'What are my top risks?',
        ],
      };
    }

    let md = `## Top Actions\n\n`;

    md += `**${summary.total_open} open actions** (P0: ${summary.p0_count}, P1: ${summary.p1_count}, P2: ${summary.p2_count}) [${citationIndex}]\n\n`;
    citations.push({
      ref: `[${citationIndex}]`,
      key_path: 'control_tower.action_summary.total_open',
      label: 'Total Open Actions',
      value: summary.total_open,
    });
    citationIndex++;

    if (top_p0.length > 0) {
      md += `### Critical (P0)\n\n`;
      top_p0.forEach((a, i) => {
        md += `- **${a.title}** - ${a.owner_label} [${citationIndex}]\n`;
        if (a.req_title) md += `  _${a.req_title}_\n`;
        citations.push({
          ref: `[${citationIndex}]`,
          key_path: `actions.top_p0[${i}].priority`,
          label: actionCitationLabel(a),
          value: a.priority,
        });
        citationIndex++;
      });
      md += `\n`;
    }

    if (top_p1.length > 0) {
      md += `### High Priority (P1)\n\n`;
      top_p1.slice(0, 3).forEach((a, i) => {
        md += `- **${a.title}** - ${a.owner_label} [${citationIndex}]\n`;
        citations.push({
          ref: `[${citationIndex}]`,
          key_path: `actions.top_p1[${i}].priority`,
          label: actionCitationLabel(a),
          value: a.priority,
        });
        citationIndex++;
      });
      md += `\n`;
    }

    md += `### By Owner\n`;
    md += `- Recruiter: ${by_owner_type.recruiter}\n`;
    md += `- Hiring Manager: ${by_owner_type.hiring_manager}\n`;
    md += `- TA Ops: ${by_owner_type.ta_ops}\n`;

    return {
      answer_markdown: md,
      citations: numberRepeatedLabels(citations),
      deep_links: [
        buildDeepLink('View all actions', 'control-tower', fp, { view: 'actions' }),
      ],
      suggested_questions: [
        'What\'s on fire?',
        'Show me HM delays',
        'Why is time to offer high?',
      ],
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: Why Time to Offer
// ─────────────────────────────────────────────────────────────

export const whyTimeToOfferHandler: IntentHandler = {
  intent_id: 'why_time_to_offer',
  patterns: [
    /\b(time to offer|tto)\b/i,
    /why.*(offer|slow)/i,
    /offer.*(speed|time|slow)/i,
  ],
  keywords: ['time to offer', 'tto', 'offer speed', 'slow offers'],
  fact_keys_used: [
    'explain.time_to_offer',
    'velocity.funnel',
    'velocity.bottleneck_stage',
    'control_tower.kpis.median_ttf',
  ],
  handler: (fp: AskFactPack): IntentResponse => {
    const explain = fp.explain.time_to_offer;
    const bottleneck = fp.velocity.bottleneck_stage;
    let md = `## Time to Offer Analysis\n\n`;
    const citations: FactCitation[] = [];

    const explainLoaded = !isUnavailable(fp.explain) && !isUnavailable(explain);
    const sampleSize = explain?.n ?? 0;

    if (explain.value !== null) {
      md += `**Current value:** ${explain.value} ${explain.unit} [1]\n`;
      citations.push({
        ref: '[1]',
        key_path: 'explain.time_to_offer.value',
        label: `Time to Offer: ${explain.value} ${explain.unit}`,
        value: explain.value,
      });
      md += `**Sample size:** n=${sampleSize}\n`;
      md += `**Confidence:** ${explain.confidence}\n\n`;
    } else if (!explainLoaded) {
      // Section absent: say so rather than reporting an n of zero as a finding.
      md += `${unavailableReason(explain, 'Time-to-offer analysis is not loaded in this data snapshot.')}\n\n`;
    } else if (sampleSize === 0) {
      md += `No candidate reached an offer with both timestamps recorded in this window, so there is no time to offer to report.\n\n`;
    } else {
      md += `Time to offer could not be computed from the ${sampleSize} offer${sampleSize === 1 ? '' : 's'} in this window.\n\n`;
    }

    if (explain.top_drivers.length > 0) {
      md += `### Top Drivers\n\n`;
      explain.top_drivers.forEach((d, i) => {
        md += `${i + 1}. **${d.factor}** - ${d.impact} [${i + 2}]\n`;
        citations.push({
          ref: `[${i + 2}]`,
          key_path: d.evidence_key,
          label: d.factor,
          value: d.impact,
        });
      });
      md += `\n`;
    }

    if (bottleneck) {
      md += `### Bottleneck\n\n`;
      md += `The **${bottleneck}** stage is your biggest bottleneck.\n`;
    }

    if (explain.exclusions.length > 0) {
      md += `\n_Excluded from calculation: ${explain.exclusions.join(', ')}_\n`;
    }

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('View velocity details', 'velocity', fp),
        buildDeepLink('View stage breakdown', 'velocity', fp, { view: 'funnel' }),
      ],
      suggested_questions: [
        'Which HMs are slowest?',
        'Show me stalled reqs',
        'What are my top actions?',
      ],
      confidence: explain.confidence,
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: Why HM Latency
// ─────────────────────────────────────────────────────────────

/** "Which hiring managers are slowest?", "who is slowest": a question about people, answered per manager. */
const HM_RANKING_QUESTION = /\b(which|who|slowest|rank|ranking|each|per)\b/i;

export const whyHMLatencyHandler: IntentHandler = {
  intent_id: 'why_hm_latency',
  patterns: [
    /\b(hm|hiring manager) (latency|delay)/i,
    /manager.*(delays?|slow|waiting)/i,
    /feedback.*(time|delay|waiting)/i,
    /\bslow(est|er)?\b[^?]*\b(hiring managers?|hms?)\b/i,
  ],
  keywords: ['hm latency', 'manager delays', 'feedback time', 'hiring manager'],
  fact_keys_used: [
    'explain.hm_latency',
    'control_tower.kpis.hm_latency',
    'actions.by_owner_type.hiring_manager',
    'hiring_manager_ownership.open_reqs_by_hm',
  ],
  handler: (fp: AskFactPack, query?: string): IntentResponse => {
    const explain = fp.explain.hm_latency;
    const kpi = fp.control_tower.kpis.hm_latency;
    const hmActions = fp.actions?.by_owner_type?.hiring_manager ?? 0;

    let md = `## HM Latency Analysis\n\n`;
    const citations: FactCitation[] = [];

    const latencyLoaded = !isUnavailable(fp.explain) && !isUnavailable(explain) && (kpi.value !== null || kpi.n > 0);

    if (kpi.value !== null) {
      md += `**Average HM response time:** ${kpi.value} ${kpi.unit} [1]\n`;
      md += `**Status:** ${statusLabel(kpi.status)}\n`;
      citations.push({
        ref: '[1]',
        key_path: 'control_tower.kpis.hm_latency.value',
        label: `HM Latency: ${kpi.value} ${kpi.unit}`,
        value: kpi.value,
      });
      md += `**Sample size:** n=${kpi.n}\n\n`;

      md += `### Target Thresholds\n`;
      md += `- Green: <= ${kpi.threshold.green} days\n`;
      md += `- Yellow: <= ${kpi.threshold.yellow} days\n`;
      md += `- Red: > ${kpi.threshold.red} days\n\n`;
    } else if (!latencyLoaded) {
      // No measured feedback events is not the same as a zero-day latency.
      md += `${unavailableReason(explain, 'Hiring manager latency is not loaded in this data snapshot, so there is no response time to report.')}\n\n`;
    } else {
      md += `No hiring manager feedback was timestamped in this window, so there is no average response time to report (n=${kpi.n}).\n\n`;
    }

    // Asked who is slowest: each manager's own average, slowest first, from
    // the managers with open reqs (hiring_manager_ownership). Ties at the top
    // are named together rather than one picked.
    const ownership = fp.hiring_manager_ownership;
    const ranked = (ownership?.available ? ownership.open_reqs_by_hm : [])
      .map((hm, index) => ({ hm, index }))
      .filter((row): row is { hm: typeof row.hm & { avg_hm_latency: number }; index: number } => typeof row.hm.avg_hm_latency === 'number')
      .sort((a, b) => b.hm.avg_hm_latency - a.hm.avg_hm_latency);
    if (query && HM_RANKING_QUESTION.test(query) && ranked.length > 0) {
      const slowest = ranked[0].hm.avg_hm_latency;
      const tied = ranked.filter(r => r.hm.avg_hm_latency === slowest);
      const ref = citations.length + 1;
      md += `### Slowest to give feedback\n\n`;
      md += `**${tied.map(r => r.hm.hm_label).join(', ')}** ${tied.length === 1 ? 'is' : 'are'} slowest, at ${slowest.toFixed(2)} days on average [${ref}]\n\n`;
      citations.push({
        ref: `[${ref}]`,
        key_path: `hiring_manager_ownership.open_reqs_by_hm[${tied[0].index}].avg_hm_latency`,
        label: `${tied[0].hm.hm_label} average feedback time`,
        value: slowest,
      });
      md += `| Hiring manager | Avg feedback time | Open reqs |\n|---|---|---|\n`;
      ranked.slice(0, 10).forEach(r => {
        md += `| ${r.hm.hm_label} | ${r.hm.avg_hm_latency.toFixed(2)}d | ${r.hm.open_req_count} |\n`;
      });
      md += `\n_Hiring managers with open reqs._\n\n`;
    }

    md += `### Pending HM Actions\n`;
    if (actionQueueLoaded(fp)) {
      md += `${hmActions} actions awaiting HM response [2]\n`;
      citations.push({
        ref: '[2]',
        key_path: 'actions.by_owner_type.hiring_manager',
        label: 'Pending HM Actions',
        value: hmActions,
      });
    } else {
      md += `The action queue is not loaded in this data snapshot, so I cannot count actions awaiting HM response.\n`;
    }

    if (explain.top_drivers.length > 0) {
      md += `\n### Top Drivers\n\n`;
      explain.top_drivers.forEach((d, i) => {
        md += `${i + 1}. **${d.factor}** - ${d.impact}\n`;
      });
    }

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('View HM queue', 'hm-friction', fp),
        buildDeepLink('View pending actions', 'control-tower', fp, { filter: 'HIRING_MANAGER' }),
      ],
      suggested_questions: [
        'What actions are blocking?',
        'Show me stalled reqs',
        'What\'s on fire?',
      ],
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: Stalled Reqs
// ─────────────────────────────────────────────────────────────

export const stalledReqsHandler: IntentHandler = {
  intent_id: 'stalled_reqs',
  patterns: [
    /\b(stalled|stuck|zombie)\s*(reqs?|requisitions?)/i,
    /no activity/i,
    /reqs?.*(stalled|stuck)/i,
  ],
  keywords: ['stalled', 'stuck reqs', 'no activity', 'zombie'],
  fact_keys_used: [
    'control_tower.kpis.stalled_reqs',
    'control_tower.risk_summary.by_type.zombie',
    'control_tower.risk_summary.by_type.stalled',
    'risks.top_risks',
  ],
  handler: (fp: AskFactPack): IntentResponse => {
    const stalledKpi = fp.control_tower.kpis.stalled_reqs;
    const zombieByType = fp.control_tower.risk_summary.by_type.zombie;
    let md = `## Stalled Requisitions\n\n`;
    const citations: FactCitation[] = [];
    let citationIndex = 1;

    // The reqs listed below come from risks.top_risks (a capped list); the
    // counts come from the org-wide summary. Label both so the answer cannot
    // contradict itself.
    const stalledRisks = (fp.risks?.top_risks ?? []).filter(
      r => r.risk_type === 'zombie' || r.risk_type === 'stalled' || r.risk_type === 'pipeline_gap'
    );
    const listedZombies = stalledRisks.filter(r => r.risk_type === 'zombie').length;

    md += `### Summary (all requisitions)\n`;
    md += stalledKpi.value === null
      ? `- **Stalled (14-30 days):** not reported in this snapshot\n`
      : `- **Stalled (14-30 days):** ${stalledKpi.value} [${citationIndex}]\n`;
    if (stalledKpi.value !== null) {
      citations.push({
        ref: `[${citationIndex}]`,
        key_path: 'control_tower.kpis.stalled_reqs.value',
        label: 'Stalled Reqs',
        value: stalledKpi.value,
      });
      citationIndex++;
    }

    if (typeof zombieByType === 'number') {
      md += `- **Zombie (30+ days):** ${zombieByType} [${citationIndex}]\n\n`;
      citations.push({
        ref: `[${citationIndex}]`,
        key_path: 'control_tower.risk_summary.by_type.zombie',
        label: 'Zombie Reqs',
        value: zombieByType,
      });
      citationIndex++;
    } else {
      md += `- **Zombie (30+ days):** not reported in this snapshot\n\n`;
    }

    if (stalledRisks.length > 0) {
      const shown = Math.min(5, stalledRisks.length);
      md += `### Top Stalled/Zombie Reqs\n\n`;
      md += `Showing ${shown} of ${stalledRisks.length} stalled, zombie or pipeline-gap req${stalledRisks.length === 1 ? '' : 's'} in the top-risks list (${listedZombies} of them zombie). The counts above cover every requisition, not just the ones listed here.\n\n`;
      stalledRisks.slice(0, 5).forEach((r, i) => {
        md += `${i + 1}. **${r.req_title}** - ${r.days_open === null ? 'open date unknown' : `${r.days_open} days open`} [${citationIndex}]\n`;
        md += `   - ${r.owner_label} · ${r.candidate_count} candidates\n`;
        md += `   - _${r.top_driver}_\n`;
        citations.push({
          ref: `[${citationIndex}]`,
          key_path: `risks.top_risks[${fp.risks.top_risks.indexOf(r)}].risk_type`,
          label: r.req_title,
          value: r.risk_type,
        });
        citationIndex++;
      });
    }

    md += `\n### Recommended Actions\n`;
    md += `- Review zombie reqs for close or revive decision\n`;
    md += `- Source new candidates for stalled reqs with thin pipelines\n`;
    md += `- Escalate to HM if feedback is blocking\n`;

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('View stalled reqs', 'control-tower', fp, { filter: 'stalled' }),
        buildDeepLink('View data health', 'data-health', fp),
      ],
      suggested_questions: [
        'What actions should I take?',
        'Show me risks',
        'Why is HM latency high?',
      ],
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: Forecast Gap
// ─────────────────────────────────────────────────────────────

/** "How many open reqs do we have?", "number of open roles". */
const OPEN_REQ_COUNT_QUESTION = /\b(how many|number of|count of|total) open (reqs?|requisitions?|roles|positions|jobs)\b/i;

export const forecastGapHandler: IntentHandler = {
  intent_id: 'forecast_gap',
  patterns: [
    /\b(forecast|prediction|pipeline gap)\b/i,
    /will we (hit|meet|make).*(goal|target)/i,
    /hiring (forecast|prediction)/i,
    // The count of open reqs is this answer's first number (forecast.open_reqs).
    OPEN_REQ_COUNT_QUESTION,
  ],
  keywords: ['forecast', 'will we hit goal', 'pipeline gap', 'prediction'],
  fact_keys_used: [
    'forecast',
  ],
  handler: (fp: AskFactPack, query?: string): IntentResponse => {
    const forecast = fp.forecast;
    const citations: FactCitation[] = [];

    // "How many open reqs?" is answered first, then the forecast around it.
    const countAsked = !!query && OPEN_REQ_COUNT_QUESTION.test(query);
    let md = countAsked
      ? `## Open reqs\n\n**${forecast.open_reqs} open req${forecast.open_reqs === 1 ? '' : 's'}** [1]\n\n`
      : `## Hiring Forecast\n\n`;

    md += `### Pipeline Summary\n`;
    if (!countAsked) md += `- **Open Reqs:** ${forecast.open_reqs} [1]\n`;
    citations.push({
      ref: '[1]',
      key_path: 'forecast.open_reqs',
      label: 'Open Reqs',
      value: forecast.open_reqs,
    });

    md += `- **Active Candidates:** ${forecast.active_candidates} [2]\n`;
    citations.push({
      ref: '[2]',
      key_path: 'forecast.active_candidates',
      label: 'Active Candidates',
      value: forecast.active_candidates,
    });

    md += `\n### Forecast\n`;
    md += `- **Expected Hires:** ${forecast.expected_hires} [3]\n`;
    citations.push({
      ref: '[3]',
      key_path: 'forecast.expected_hires',
      label: 'Expected Hires',
      value: forecast.expected_hires,
    });

    md += `- **Pipeline Gap:** ${forecast.pipeline_gap} [4]\n`;
    citations.push({
      ref: '[4]',
      key_path: 'forecast.pipeline_gap',
      label: 'Pipeline Gap',
      value: forecast.pipeline_gap,
    });

    md += `- **Confidence:** ${forecast.confidence}\n\n`;

    if (forecast.pipeline_gap > 0) {
      md += `### Gap Analysis\n`;
      md += `You may fall **${forecast.pipeline_gap} hires short** of filling all open reqs.\n\n`;
      md += `**Recommendations:**\n`;
      md += `- Increase sourcing for high-priority reqs\n`;
      md += `- Review stalled candidates for re-engagement\n`;
      md += `- Consider closing low-priority reqs\n`;
    } else {
      md += `Pipeline looks healthy to fill open reqs.\n`;
    }

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('View forecasting', 'forecasting', fp),
        buildDeepLink('View pipeline', 'control-tower', fp, { view: 'pipeline' }),
      ],
      suggested_questions: [
        'What\'s on fire?',
        'Show me top risks',
        'What actions should I take?',
      ],
      confidence: forecast.confidence,
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: Velocity Summary
// ─────────────────────────────────────────────────────────────

export const velocitySummaryHandler: IntentHandler = {
  intent_id: 'velocity_summary',
  patterns: [
    /\b(velocity|funnel|conversion|stage times?)\b/i,
    /how fast/i,
    /stage.*(time|conversion|velocity)/i,
  ],
  keywords: ['velocity', 'funnel', 'conversion', 'stage times'],
  fact_keys_used: [
    'velocity',
  ],
  handler: (fp: AskFactPack): IntentResponse => {
    const velocity = fp.velocity;

    let md = `## Velocity Summary\n\n`;
    const citations: FactCitation[] = [];

    if (velocity.avg_days_to_hire !== null) {
      md += `**Average days to hire:** ${velocity.avg_days_to_hire} days [1]\n\n`;
      citations.push({
        ref: '[1]',
        key_path: 'velocity.avg_days_to_hire',
        label: 'Avg Days to Hire',
        value: velocity.avg_days_to_hire,
      });
    }

    if (velocity.bottleneck_stage) {
      md += `**Bottleneck stage:** ${velocity.bottleneck_stage} [2]\n\n`;
      citations.push({
        ref: '[2]',
        key_path: 'velocity.bottleneck_stage',
        label: 'Bottleneck Stage',
        value: velocity.bottleneck_stage,
      });
    }

    md += `### Funnel\n\n`;
    md += `| Stage | Candidates | Conversion |\n`;
    md += `|-------|------------|------------|\n`;

    velocity.funnel.forEach((f, i) => {
      const convStr = f.conversion_rate !== null
        ? `${Math.round(f.conversion_rate * 100)}%`
        : (f.conversion_note ? 'n/a (stage skipped)' : '-');
      const marker = f.is_bottleneck ? ' **' : '';
      md += `| ${marker}${f.stage}${marker} | ${f.candidate_count} | ${convStr} |\n`;

      if (i === 0) {
        citations.push({
          ref: `[${citations.length + 1}]`,
          key_path: `velocity.funnel[${i}].candidate_count`,
          label: f.stage,
          value: f.candidate_count,
        });
      }
    });

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('View velocity details', 'velocity', fp),
      ],
      suggested_questions: [
        'Why is time to offer high?',
        'Show me HM latency',
        'What\'s the forecast?',
      ],
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: Source Mix Summary
// ─────────────────────────────────────────────────────────────

export const sourceMixSummaryHandler: IntentHandler = {
  intent_id: 'source_mix_summary',
  patterns: [
    /\b(source|sources|channels?|where from)\b/i,
    /candidate.*(sources?|from)/i,
  ],
  keywords: ['sources', 'where from', 'channels', 'source mix'],
  fact_keys_used: [
    'sources',
  ],
  handler: (fp: AskFactPack): IntentResponse => {
    const sources = fp.sources;

    let md = `## Source Mix Summary\n\n`;
    const citations: FactCitation[] = [];

    md += `**Total sources:** ${sources.total_sources} [1]\n\n`;
    citations.push({
      ref: '[1]',
      key_path: 'sources.total_sources',
      label: 'Total Sources',
      value: sources.total_sources,
    });

    md += `### Top Sources by Volume\n\n`;
    sources.top_by_volume.forEach((s, i) => {
      const convStr = s.conversion_rate !== null
        ? `(${Math.round(s.conversion_rate * 100)}% conversion)`
        : '';
      md += `${i + 1}. **${s.source_name}** - ${s.candidate_count} candidates ${convStr} [${i + 2}]\n`;
      citations.push({
        ref: `[${i + 2}]`,
        key_path: `sources.top_by_volume[${i}].candidate_count`,
        label: s.source_name,
        value: s.candidate_count,
      });
    });

    if (sources.top_by_conversion.length > 0) {
      md += `\n### Top Sources by Conversion\n\n`;
      sources.top_by_conversion.forEach((s, i) => {
        const convStr = s.conversion_rate !== null
          ? `${Math.round(s.conversion_rate * 100)}%`
          : '-';
        md += `${i + 1}. **${s.source_name}** - ${convStr} conversion (${s.hire_count} hires)\n`;
      });
    }

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('View source effectiveness', 'source-mix', fp),
      ],
      suggested_questions: [
        'What\'s the forecast?',
        'Show me velocity',
        'What actions should I take?',
      ],
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: Outreach Summary (Juicebox)
// ─────────────────────────────────────────────────────────────

/** A question about who did the outreach: lead with the people. */
const OUTREACH_PEOPLE_QUESTION = /\b(who|whose|which (recruiters?|people|persons?|sourcers?)|top (recruiters?|sourcers?|people)|most outreach|by (recruiter|person|people)|per (recruiter|person)|leaderboard)\b/i;
/** A question about agents: lead with how people were put into outreach. */
const OUTREACH_AGENT_QUESTION = /\b(agents?|auto(mated|matic)?|approv\w*|on (their|its) own)\b/i;

/** A question about companies in general: lead with the top companies. */
const OUTREACH_COMPANY_QUESTION = /\b(compan(y|ies)|employers?|employees)\b/i;

/** "Sep 21": a week by its Monday, read in UTC. */
function outreachWeekLabel(weekStart: string): string {
  return new Date(`${weekStart}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

const count = (n: number) => n.toLocaleString('en-US');

export const outreachSummaryHandler: IntentHandler = {
  intent_id: 'outreach_summary',
  patterns: [
    /\boutreach\b/i,
    /\breach[\s-]?outs\b/i,
    /\breaching out\b/i,
    /\bjuicebox\b/i,
    // Sequences in the outreach sense only: "date sequences" are Data Health's
    // timestamps in order, never outreach.
    /\bin sequences\b/i,
    /\b(outreach|juicebox|email) sequences?\b/i,
    /^(?![\s\S]*\bdates?\b)[\s\S]*\bsequences\b/i,
    /\bstill in (a )?sequence\b/i,
    /\breply rates?\b/i,
    /\bpositive repl(y|ies)\b/i,
    /\bagents?\b.*\b(enrol\w*|approv\w*|auto\w*|on (their|its) own)/i,
    /\b(enrol\w*|approv\w*|auto\w*)\b.*\bagents?\b/i,
    /\bsourcing agents?\b/i,
    /how many people\b.*\bcontacted\b/i,
    /\b(working at|works? at|employees (of|at)|people at)\b[\s\S]*\b(contact\w*|outreach|reach\w*|sequenc\w*)/i,
    /\b(contact\w*|outreach|reach[\s-]?outs?)\b[\s\S]*\b(compan(y|ies)|employers?|employees)\b/i,
  ],
  keywords: ['outreach', 'juicebox', 'reaching out', 'sequences', 'reply rate', 'positive replies', 'contacted'],
  fact_keys_used: [
    'outreach.status',
    'outreach.unavailable_reason',
    'outreach.last_complete_week',
    'outreach.totals',
    'outreach.people',
    'outreach.not_matched',
    'outreach.no_owner',
    'outreach.filter_note',
    'outreach.by_company',
  ],
  handler: (fp: AskFactPack, query = ''): IntentResponse => {
    const o = fp.outreach;
    const settings = buildDeepLink('Open Juicebox settings', 'juicebox-integration', fp);
    const suggested = [
      'Who put the most people into outreach?',
      'How much are agents doing with no one approving?',
      'How is our Juicebox outreach doing?',
    ];
    let md = `## Juicebox outreach\n\n`;

    // Nothing to report: say why, with no number standing in for unknown.
    if (!o || !o.available) {
      md += `${o?.unavailable_reason ?? 'Juicebox outreach is not part of this data.'}\n`;
      return { answer_markdown: md, citations: [], deep_links: [settings], suggested_questions: suggested.slice(0, 2) };
    }

    const citations: FactCitation[] = [];
    const cite = (key_path: string, label: string, value: number): string => {
      const ref = `[${citations.length + 1}]`;
      citations.push({ ref, key_path, label, value });
      return ref;
    };
    const t = o.totals;
    const span = o.window.first_week && o.window.last_week
      ? (o.window.first_week === o.window.last_week
        ? `the week of ${outreachWeekLabel(o.window.first_week)} (UTC)`
        : `the weeks of ${outreachWeekLabel(o.window.first_week)} – ${outreachWeekLabel(o.window.last_week)} (UTC)`)
      : null;

    if (o.status_note) md += `${o.status_note}\n\n`;

    const byCompany = o.by_company;
    if (byCompany?.available && (byCompany.asked || OUTREACH_COMPANY_QUESTION.test(query))) {
      const weeksSpan = byCompany.first_week && byCompany.last_week
        ? (byCompany.first_week === byCompany.last_week
          ? `the week of ${outreachWeekLabel(byCompany.first_week)} (UTC)`
          : `the weeks of ${outreachWeekLabel(byCompany.first_week)} – ${outreachWeekLabel(byCompany.last_week)} (UTC)`)
        : 'the weeks read';
      const share = (v: number | null) => (v === null ? '–' : `${v}%`);
      const tableOf = (rows: NonNullable<typeof byCompany>['top']) => {
        let out = `| Company | Put into outreach | Share | Replied so far | Positive | Not interested | Still in sequences |\n|---|---|---|---|---|---|---|\n`;
        rows.forEach(r => { out += `| ${r.company} | ${count(r.contacted)} | ${share(r.share_pct)} | ${count(r.replied_so_far)} | ${count(r.positive_so_far)} | ${count(r.not_interested_so_far)} | ${count(r.still_in_sequences)} |\n`; });
        return `${out}\n`;
      };
      md = `## Juicebox outreach by company\n\n${o.status_note ? `${o.status_note}\n\n` : ''}`;
      const asked = byCompany.asked;
      if (asked && asked.companies.length) {
        const c = asked.combined;
        const names = asked.names_added.length > 4 ? `${asked.names_added.slice(0, 3).join(', ')} and ${asked.names_added.length - 3} more` : asked.names_added.join(', ');
        md += `**${count(c.contacted)}** put into outreach ${cite('outreach.by_company.asked.combined.contacted', 'Put into outreach, the companies asked about', c.contacted)} at ${names}`;
        if (c.share_pct !== null) md += `: **${c.share_pct}%** ${cite('outreach.by_company.asked.combined.share_pct', 'Share of everyone put into outreach', c.share_pct)} of the ${count(byCompany.total_contacted)} ${cite('outreach.by_company.total_contacted', 'Everyone put into outreach', byCompany.total_contacted)} put into outreach`;
        md += ` in ${weeksSpan}.`;
        md += ` ${count(c.replied_so_far)} replied so far ${cite('outreach.by_company.asked.combined.replied_so_far', 'Replied so far', c.replied_so_far)}${c.replied_so_far_pct !== null ? ` (${c.replied_so_far_pct}%)` : ''}: ${count(c.positive_so_far)} positive ${cite('outreach.by_company.asked.combined.positive_so_far', 'Positive replies so far', c.positive_so_far)}, ${count(c.scheduling_so_far)} scheduling, ${count(c.questions_so_far)} with questions, ${count(c.not_interested_so_far)} not interested ${cite('outreach.by_company.asked.combined.not_interested_so_far', 'Not interested so far', c.not_interested_so_far)}. ${count(c.still_in_sequences)} are still in sequences and ${count(c.no_reply)} finished with no reply.\n\n`;
        if (asked.companies.length > 1) md += tableOf(asked.companies);
        if (asked.unmatched_terms.length) md += `No company name contains ${asked.unmatched_terms.map(term => `"${term}"`).join(' or ')} in these weeks.\n\n`;
      } else {
        md += `In ${weeksSpan}, ${count(byCompany.total_contacted)} were put into outreach ${cite('outreach.by_company.total_contacted', 'Everyone put into outreach', byCompany.total_contacted)} across ${count(byCompany.companies_total)} companies. The most:\n\n`;
        md += tableOf(byCompany.top);
      }
      md += `${byCompany.note}\n`;
      if (o.filter_note) md += `\n${o.filter_note}\n`;
      return {
        answer_markdown: md,
        citations,
        deep_links: [buildDeepLink('See outreach by company', 'sourcers', fp, { view: 'outreach' })],
        suggested_questions: ['Which companies did we reach out to most?', 'How is our Juicebox outreach doing?'],
      };
    }

    if (t && OUTREACH_AGENT_QUESTION.test(query)) {
      // The split: how people were put into outreach.
      const split = t.by_enrolled_by;
      md += `Agents put **${count(split.by_an_agent_no_one_approving)}** people into outreach with no one approving ${cite('outreach.totals.by_enrolled_by.by_an_agent_no_one_approving', 'By an agent, no one approving', split.by_an_agent_no_one_approving)}`;
      md += t.agent_auto_share_pct !== null
        ? `, ${t.agent_auto_share_pct}% ${cite('outreach.totals.agent_auto_share_pct', 'Share put in by agents with no one approving', t.agent_auto_share_pct)} of the ${count(t.contacted)} put into outreach ${cite('outreach.totals.contacted', 'Put into outreach', t.contacted)}`
        : '';
      md += span ? ` in ${span}.\n\n` : '.\n\n';
      md += `- By a person: ${count(split.by_a_person)} ${cite('outreach.totals.by_enrolled_by.by_a_person', 'By a person', split.by_a_person)}\n`;
      md += `- By an agent, approved: ${count(split.by_an_agent_approved)} ${cite('outreach.totals.by_enrolled_by.by_an_agent_approved', 'By an agent, approved', split.by_an_agent_approved)}\n`;
      md += `- By an agent, no one approving: ${count(split.by_an_agent_no_one_approving)}\n\n`;
      md += `Juicebox counts an agent's lead for the person who approved it or, when no one did, for the owner of the agent's project.\n\n`;
    } else if (o.people.length > 0 && OUTREACH_PEOPLE_QUESTION.test(query)) {
      // The people: each total with its agent work beside it.
      const top = o.people[0];
      // "The most" only when no Juicebox user PlatoVue cannot match put in more.
      const outside = o.not_matched?.most_by_one_user ?? 0;
      if (top.contacted >= outside) {
        md += `**${top.anonymized_label}** put the most people into outreach: ${count(top.contacted)} ${cite('outreach.people[0].contacted', `${top.anonymized_label} put into outreach`, top.contacted)}, ${count(top.by_agents_no_one_approving)} of them by agents with no one approving ${cite('outreach.people[0].by_agents_no_one_approving', `${top.anonymized_label} by agents, no one approving`, top.by_agents_no_one_approving)}${span ? `, in ${span}` : ''}.\n\n`;
      } else {
        md += `${span ? `In ${span}, ` : ''}**${top.anonymized_label}** put the most among people PlatoVue can match (${count(top.contacted)} ${cite('outreach.people[0].contacted', `${top.anonymized_label} put into outreach`, top.contacted)}); a Juicebox user PlatoVue cannot match put more (${count(outside)} ${cite('outreach.not_matched.most_by_one_user', 'Put into outreach by the one Juicebox user PlatoVue cannot match who put in the most', outside)}).\n\n`;
      }
      md += `| Person | Put into outreach | By agents, no one approving | Replied so far |\n`;
      md += `|---|---|---|---|\n`;
      o.people.forEach(p => {
        md += `| ${p.anonymized_label}${p.no_longer_active ? ' (no longer active)' : ''} | ${count(p.contacted)} | ${count(p.by_agents_no_one_approving)} | ${count(p.replied_so_far)} |\n`;
      });
      md += `\n`;
      if (o.people_total > o.people.length) md += `${o.people_total - o.people.length} more PlatoVue people put people into outreach.\n\n`;
    } else {
      // The last complete week, then the range.
      const week = o.last_complete_week;
      if (week?.synced && week.contacted !== null) {
        md += `Week of ${outreachWeekLabel(week.week_start)} (UTC): **${count(week.contacted)}** put into outreach ${cite('outreach.last_complete_week.contacted', 'Put into outreach, last complete week', week.contacted)}`;
        if (week.replied_so_far !== null) md += `, ${count(week.replied_so_far)} replied so far ${cite('outreach.last_complete_week.replied_so_far', 'Replied so far, last complete week', week.replied_so_far)}`;
        if (week.positive_so_far !== null) md += `, ${count(week.positive_so_far)} positive so far ${cite('outreach.last_complete_week.positive_so_far', 'Positive replies so far, last complete week', week.positive_so_far)}`;
        md += `.\n\n`;
      } else if (week) {
        md += `The week of ${outreachWeekLabel(week.week_start)} (UTC) is not synced from Juicebox, so its outreach is unknown, not zero.\n\n`;
      }
      if (t) {
        md += `Over ${span ?? 'the date range'}: ${count(t.contacted)} put into outreach ${cite('outreach.totals.contacted', 'Put into outreach', t.contacted)}`;
        if (t.prior_contacted !== null && t.change_vs_prior_pct !== null) {
          const direction = t.change_vs_prior_pct > 0 ? 'up' : t.change_vs_prior_pct < 0 ? 'down' : 'level';
          md += direction === 'level'
            ? `, level with the ${o.window.complete_weeks} weeks before (${count(t.prior_contacted)} ${cite('outreach.totals.prior_contacted', 'Put into outreach, the weeks before', t.prior_contacted)})`
            : `, ${direction} ${Math.abs(t.change_vs_prior_pct)}% on the ${o.window.complete_weeks} weeks before (${count(t.prior_contacted)} ${cite('outreach.totals.prior_contacted', 'Put into outreach, the weeks before', t.prior_contacted)})`;
        }
        md += `; ${count(t.replied_so_far)} replied so far ${cite('outreach.totals.replied_so_far', 'Replied so far', t.replied_so_far)}`;
        md += `, ${count(t.positive_so_far)} positive ${cite('outreach.totals.positive_so_far', 'Positive replies so far', t.positive_so_far)}.`;
        md += ` Agents put ${count(t.by_enrolled_by.by_an_agent_no_one_approving)} people into outreach with no one approving ${cite('outreach.totals.by_enrolled_by.by_an_agent_no_one_approving', 'By an agent, no one approving', t.by_enrolled_by.by_an_agent_no_one_approving)}.\n\n`;
      }
      const current = o.this_week_so_far;
      if (current?.synced && current.contacted !== null) {
        md += `This week so far, still running and not in the totals: ${count(current.contacted)} put into outreach ${cite('outreach.this_week_so_far.contacted', 'Put into outreach, this week so far', current.contacted)}.\n\n`;
      }
    }

    // What the numbers leave out, and what the filters cannot narrow.
    if (o.not_matched && o.not_matched.contacted > 0) {
      md += `${count(o.not_matched.contacted)} put into outreach ${cite('outreach.not_matched.contacted', 'Put into outreach by Juicebox users PlatoVue cannot match', o.not_matched.contacted)} by ${o.not_matched.people} Juicebox user${o.not_matched.people === 1 ? '' : 's'} PlatoVue cannot match to a person by email.\n`;
    }
    if (o.no_owner && o.no_owner.contacted > 0) {
      md += `${count(o.no_owner.contacted)} put into outreach ${cite('outreach.no_owner.contacted', 'Put into outreach with no owner recorded', o.no_owner.contacted)} have no owner recorded in Juicebox.\n`;
    }
    if (o.coverage.note) md += `\n${o.coverage.note}\n`;
    if (o.filter_note) md += `\n${o.filter_note}\n`;
    md += `\nReplies are so far: people still in sequences may yet reply. Outreach has no link to requisitions or Greenhouse candidates.\n`;

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('See outreach by week and person', 'sourcers', fp, { view: 'outreach' }),
        // A connection that needs attention is fixed in Settings.
        ...(o.status === 'ok' ? [] : [settings]),
      ],
      suggested_questions: suggested,
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: Capacity Summary
// ─────────────────────────────────────────────────────────────

export const capacitySummaryHandler: IntentHandler = {
  intent_id: 'capacity_summary',
  patterns: [
    /\b(capacity|workload|recruiter load)\b/i,
    /team.*(capacity|load)/i,
  ],
  keywords: ['capacity', 'workload', 'recruiter load'],
  fact_keys_used: [
    'capacity',
  ],
  handler: (fp: AskFactPack): IntentResponse => {
    const capacity = fp.capacity;

    let md = `## Capacity Summary\n\n`;
    const citations: FactCitation[] = [];

    md += `### Team Overview\n`;
    md += `- **Total Recruiters:** ${capacity.total_recruiters} [1]\n`;
    citations.push({
      ref: '[1]',
      key_path: 'capacity.total_recruiters',
      label: 'Total Recruiters',
      value: capacity.total_recruiters,
    });

    md += `- **Average Req Load:** ${capacity.avg_req_load} reqs/recruiter [2]\n`;
    citations.push({
      ref: '[2]',
      key_path: 'capacity.avg_req_load',
      label: 'Avg Req Load',
      value: capacity.avg_req_load,
    });

    md += `\n### Load Distribution\n`;
    md += `- **Overloaded (>15 reqs):** ${capacity.overloaded_count} recruiters [3]\n`;
    citations.push({
      ref: '[3]',
      key_path: 'capacity.overloaded_count',
      label: 'Overloaded',
      value: capacity.overloaded_count,
    });

    md += `- **Underloaded (<5 reqs):** ${capacity.underloaded_count} recruiters [4]\n`;
    citations.push({
      ref: '[4]',
      key_path: 'capacity.underloaded_count',
      label: 'Underloaded',
      value: capacity.underloaded_count,
    });

    if (capacity.overloaded_count > 0) {
      md += `\n### Recommendations\n`;
      md += `- Consider redistributing reqs from overloaded recruiters\n`;
      md += `- Prioritize high-risk reqs for additional support\n`;
    }

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('View HM friction', 'hm-friction', fp),
        buildDeepLink('View control tower', 'control-tower', fp),
      ],
      suggested_questions: [
        'What\'s on fire?',
        'Show me stalled reqs',
        'What actions should I take?',
      ],
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: Most Productive Recruiter
// ─────────────────────────────────────────────────────────────

export const mostProductiveRecruiterHandler: IntentHandler = {
  intent_id: 'most_productive_recruiter',
  patterns: [
    /\b(most|top|best)\s+(productive|performing|effective)\s+recruiter/i,
    /who.*(most|top|best).*(productive|performer|recruiter)/i,
    /\brecruiter\s+(leaderboard|ranking|performance)/i,
    /top recruiter/i,
    /best recruiter/i,
  ],
  keywords: ['most productive', 'top recruiter', 'best recruiter', 'recruiter performance', 'productive recruiter', 'top performer'],
  fact_keys_used: [
    'recruiter_performance.top_by_productivity',
    'recruiter_performance.top_by_hires',
    'recruiter_performance.team_avg_productivity',
    'recruiter_performance.available',
    'recruiter_performance.n',
    'recruiter_performance.confidence',
  ],
  handler: (fp: AskFactPack): IntentResponse => {
    const recruiterPerf = fp.recruiter_performance;
    const citations: FactCitation[] = [];

    // Check if data is available
    if (!recruiterPerf.available) {
      let md = `## Recruiter Productivity\n\n`;
      md += `**Data not available:** ${recruiterPerf.unavailable_reason || 'No recruiter data found.'}\n\n`;
      md += `To enable recruiter performance tracking:\n`;
      md += `- Ensure requisitions have the \`recruiter_id\` field populated\n`;
      md += `- Import data with recruiter assignments\n`;

      return {
        answer_markdown: md,
        citations: [{
          ref: '[1]',
          key_path: 'recruiter_performance.available',
          label: 'Data Availability',
          value: 'false',
        }],
        deep_links: [buildDeepLink('View Data Health', 'data-health', fp)],
        suggested_questions: [
          'What\'s on fire?',
          'Show me risks',
          'What\'s the forecast?',
        ],
      };
    }

    const topByProductivity = recruiterPerf.top_by_productivity;
    const teamAvg = recruiterPerf.team_avg_productivity;

    let md = `## Most Productive Recruiter\n\n`;

    // Top performer by productivity score
    if (topByProductivity.length > 0) {
      const top = topByProductivity[0];
      md += `### Top Performer\n\n`;
      // A recruiter with open reqs but no hire or offer in the window has no
      // score. Say so — printing the null read as "productivity score of null".
      md += top.productivity_score === null
        ? `**${top.anonymized_label}** leads the team, with no productivity score yet — no hires or offers in this window [1]\n\n`
        : `**${top.anonymized_label}** leads the team with a productivity score of **${top.productivity_score}** [1]\n\n`;
      citations.push({
        ref: '[1]',
        key_path: 'recruiter_performance.top_by_productivity[0].productivity_score',
        label: `${top.anonymized_label} Productivity Score`,
        value: top.productivity_score,
      });

      md += `**Performance metrics:**\n`;
      md += `- Hires in period: **${top.hires_in_period}** [2]\n`;
      citations.push({
        ref: '[2]',
        key_path: 'recruiter_performance.top_by_productivity[0].hires_in_period',
        label: 'Hires',
        value: top.hires_in_period,
      });

      md += `- Offers in period: **${top.offers_in_period}** [3]\n`;
      citations.push({
        ref: '[3]',
        key_path: 'recruiter_performance.top_by_productivity[0].offers_in_period',
        label: 'Offers',
        value: top.offers_in_period,
      });

      md += `- Open reqs: ${top.open_reqs}\n`;
      md += `- Active candidates: ${top.active_candidates}\n`;
      if (top.avg_ttf !== null) {
        md += `- Avg TTF: ${top.avg_ttf} days\n`;
      }
      md += `\n`;
    }

    // Leaderboard
    if (topByProductivity.length > 1) {
      md += `### Recruiter Leaderboard (Top 5)\n\n`;
      md += `| Rank | Recruiter | Score | Hires | Offers |\n`;
      md += `|------|-----------|-------|-------|--------|\n`;

      topByProductivity.slice(0, 5).forEach((r, i) => {
        md += `| ${i + 1} | ${r.anonymized_label} | ${r.productivity_score ?? '-'} | ${r.hires_in_period} | ${r.offers_in_period} |\n`;
      });
      md += `\n`;
    }

    // Team average
    if (teamAvg !== null) {
      md += `**Team average productivity:** ${teamAvg} [4]\n`;
      citations.push({
        ref: '[4]',
        key_path: 'recruiter_performance.team_avg_productivity',
        label: 'Team Average',
        value: teamAvg,
      });
    }

    // Confidence indicator
    md += `\n_Based on ${recruiterPerf.n} recruiters with activity (${recruiterPerf.confidence} confidence)_\n`;

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('View Recruiter Performance', 'recruiter', fp, {
          id: topByProductivity[0]?.anonymized_id || '',
        }),
        buildDeepLink('View Capacity Overview', 'capacity', fp),
      ],
      suggested_questions: [
        'What\'s on fire?',
        'Show me stalled reqs',
        'What\'s the forecast?',
      ],
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: Lowest Performing Recruiter (Help Struggling Recruiter)
// ─────────────────────────────────────────────────────────────

export const lowestPerformingRecruiterHandler: IntentHandler = {
  intent_id: 'lowest_performing_recruiter',
  patterns: [
    /\b(worst|lowest|weakest|struggling|bottom)\s+(performing\s+)?(recruiter|performer)/i,
    /\b(help|support|coach)\s+(my\s+)?(worst|lowest|weakest|struggling)\s+recruiter/i,
    /\brecruiter.*(needs?\s+help|struggling|underperforming)/i,
    /who.*(worst|lowest|weakest|bottom).*(recruiter|performer)/i,
    /\bhelp\s+my\s+worst\s+recruiter/i,
    /\bstruggling\s+recruiter/i,
  ],
  keywords: ['worst recruiter', 'lowest performing', 'struggling recruiter', 'help recruiter', 'weakest recruiter', 'bottom performer', 'underperforming'],
  fact_keys_used: [
    'recruiter_performance.bottom_by_productivity',
    'recruiter_performance.team_avg_productivity',
    'recruiter_performance.available',
    'recruiter_performance.n',
    'recruiter_performance.confidence',
  ],
  handler: (fp: AskFactPack): IntentResponse => {
    const recruiterPerf = fp.recruiter_performance;
    const citations: FactCitation[] = [];

    // Check if data is available
    if (!recruiterPerf.available) {
      let md = `## Recruiter Performance\n\n`;
      md += `**Data not available:** ${recruiterPerf.unavailable_reason || 'No recruiter data found.'}\n\n`;
      md += `To enable recruiter performance tracking:\n`;
      md += `- Ensure requisitions have the \`recruiter_id\` field populated\n`;
      md += `- Import data with recruiter assignments\n`;

      return {
        answer_markdown: md,
        citations: [{
          ref: '[1]',
          key_path: 'recruiter_performance.available',
          label: 'Data Availability',
          value: 'false',
        }],
        deep_links: [buildDeepLink('View Data Health', 'data-health', fp)],
        suggested_questions: [
          'What\'s on fire?',
          'Show me risks',
          'Who is the most productive recruiter?',
        ],
      };
    }

    const bottomPerformers = recruiterPerf.bottom_by_productivity;
    const teamAvg = recruiterPerf.team_avg_productivity;

    let md = `## Helping Your Lowest Performing Recruiter\n\n`;

    if (bottomPerformers.length === 0) {
      md += `No recruiters identified as needing support based on current data.\n`;
      return {
        answer_markdown: md,
        citations: [],
        deep_links: [buildDeepLink('View Capacity Overview', 'capacity', fp)],
        suggested_questions: [
          'Who is the most productive recruiter?',
          'What\'s on fire?',
          'Show me capacity summary',
        ],
      };
    }

    const lowest = bottomPerformers[0];

    md += `### Recruiter Needing Support\n\n`;
    // See the top-performer handler: an unscored recruiter printed "null".
    md += lowest.productivity_score === null
      ? `**${lowest.anonymized_label}** has no productivity score — no hires or offers in this window [1]\n\n`
      : `**${lowest.anonymized_label}** has the lowest productivity score: **${lowest.productivity_score}** [1]\n\n`;
    citations.push({
      ref: '[1]',
      key_path: 'recruiter_performance.bottom_by_productivity[0].productivity_score',
      label: `${lowest.anonymized_label} Productivity Score`,
      value: lowest.productivity_score,
    });

    md += `**Current metrics:**\n`;
    md += `- Hires in period: **${lowest.hires_in_period}** [2]\n`;
    citations.push({
      ref: '[2]',
      key_path: 'recruiter_performance.bottom_by_productivity[0].hires_in_period',
      label: 'Hires',
      value: lowest.hires_in_period,
    });

    md += `- Offers in period: **${lowest.offers_in_period}** [3]\n`;
    citations.push({
      ref: '[3]',
      key_path: 'recruiter_performance.bottom_by_productivity[0].offers_in_period',
      label: 'Offers',
      value: lowest.offers_in_period,
    });

    md += `- Open reqs: ${lowest.open_reqs}\n`;
    md += `- Active candidates: ${lowest.active_candidates}\n`;
    if (lowest.avg_ttf !== null) {
      md += `- Avg TTF: ${lowest.avg_ttf} days\n`;
    }
    md += `\n`;

    // Compare to team average
    if (teamAvg !== null) {
      md += `**Team average productivity:** ${teamAvg} [4]\n`;
      citations.push({
        ref: '[4]',
        key_path: 'recruiter_performance.team_avg_productivity',
        label: 'Team Average',
        value: teamAvg,
      });

      const gap = teamAvg - (lowest.productivity_score ?? 0);
      if (gap > 0) {
        md += `\n_Gap to team average: ${gap.toFixed(1)} points_\n`;
      }
    }

    // Actionable recommendations
    md += `\n### Recommended Actions\n\n`;

    if (lowest.open_reqs > 15) {
      md += `1. **Reduce workload** - ${lowest.anonymized_label} has ${lowest.open_reqs} open reqs. Consider redistributing some reqs to balance the load.\n`;
    } else if (lowest.open_reqs < 5) {
      md += `1. **Check req assignment** - Only ${lowest.open_reqs} open reqs. May need more reqs or could be focusing on difficult roles.\n`;
    } else {
      md += `1. **Review pipeline quality** - Req load (${lowest.open_reqs}) is reasonable. Focus on candidate sourcing and conversion.\n`;
    }

    if (lowest.active_candidates < 10) {
      md += `2. **Boost sourcing** - Only ${lowest.active_candidates} active candidates. Help with sourcing strategies or provide sourcer support.\n`;
    }

    if (lowest.avg_ttf !== null && lowest.avg_ttf > 60) {
      md += `3. **Address cycle time** - Avg TTF of ${lowest.avg_ttf} days is high. Identify which stages are causing delays.\n`;
    }

    md += `4. **Schedule 1:1 coaching** - Review their process, identify blockers, and provide mentorship.\n`;
    md += `5. **Check HM responsiveness** - Slow hiring managers can tank a recruiter's metrics unfairly.\n`;

    md += `\n_Based on ${recruiterPerf.n} recruiters with activity (${recruiterPerf.confidence} confidence)_\n`;

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('View Recruiter Detail', 'recruiter', fp, {
          id: lowest.anonymized_id || '',
        }),
        buildDeepLink('View Capacity Overview', 'capacity', fp),
      ],
      suggested_questions: [
        'Who is the most productive recruiter?',
        'Show me capacity summary',
        'What\'s on fire?',
      ],
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: HM with Most Open Reqs
// ─────────────────────────────────────────────────────────────

export const hmWithMostOpenReqsHandler: IntentHandler = {
  intent_id: 'hm_with_most_open_reqs',
  patterns: [
    /\b(which|who)\s+(hiring manager|hm|manager).*(most|highest|largest)\s+(open\s+)?(reqs?|requisitions?)/i,
    /\b(hiring manager|hm|manager).*(most|highest|largest)\s+(open\s+)?(reqs?|requisitions?)/i,
    /\bmost\s+(open\s+)?(reqs?|requisitions?)\s+by\s+(hiring manager|hm|manager)/i,
    /\b(hm|hiring manager|manager)\s+with\s+most\s+reqs/i,
    /\btop\s+(hiring manager|hm|manager)\s+by\s+(reqs?|requisitions?)/i,
  ],
  keywords: ['hiring manager', 'hm', 'manager', 'most reqs', 'most requisitions', 'open reqs', 'req ownership'],
  fact_keys_used: [
    'hiring_manager_ownership.available',
    'hiring_manager_ownership.open_reqs_by_hm',
    'hiring_manager_ownership.total_hiring_managers',
    'hiring_manager_ownership.n',
    'hiring_manager_ownership.confidence',
  ],
  handler: (fp: AskFactPack): IntentResponse => {
    const hmOwnership = fp.hiring_manager_ownership;
    const citations: FactCitation[] = [];

    // Check if data is available
    if (!hmOwnership.available) {
      let md = `## Hiring Manager Ownership\n\n`;
      md += `**Data not available:** ${hmOwnership.unavailable_reason || 'No hiring manager data found.'}\n\n`;
      md += `To enable HM ownership tracking:\n`;
      md += `- Ensure requisitions have the \`hiring_manager_id\` field populated\n`;
      md += `- Import data with hiring manager assignments\n`;

      return {
        answer_markdown: md,
        citations: [{
          ref: '[1]',
          key_path: 'hiring_manager_ownership.available',
          label: 'Data Availability',
          value: 'false',
        }],
        deep_links: [buildDeepLink('View Data Health', 'data-health', fp)],
        suggested_questions: [
          'What\'s on fire?',
          'Show me risks',
          'What\'s the forecast?',
        ],
      };
    }

    const topHMs = hmOwnership.open_reqs_by_hm;

    if (topHMs.length === 0) {
      return {
        answer_markdown: `## Hiring Manager Ownership\n\nNo hiring managers currently have open requisitions.`,
        citations: [{
          ref: '[1]',
          key_path: 'hiring_manager_ownership.n',
          label: 'HMs with Open Reqs',
          value: 0,
        }],
        deep_links: [buildDeepLink('View Hiring Managers', 'hiring-managers', fp)],
        suggested_questions: [
          'What\'s on fire?',
          'Show me risks',
          'What\'s the forecast?',
        ],
      };
    }

    const topHM = topHMs[0];
    let md = `## Hiring Manager with Most Open Reqs\n\n`;

    md += `### Top HM by Open Requisitions\n\n`;
    md += `**${topHM.hm_label}** has the most open requisitions with **${topHM.open_req_count}** reqs [1]\n\n`;
    citations.push({
      ref: '[1]',
      key_path: 'hiring_manager_ownership.open_reqs_by_hm[0].open_req_count',
      label: `${topHM.hm_label} Open Reqs`,
      value: topHM.open_req_count,
    });

    // Show sample req IDs
    if (topHM.req_ids.length > 0) {
      md += `**Sample reqs:** ${topHM.req_ids.slice(0, 5).join(', ')}`;
      if (topHM.req_ids.length > 5) {
        md += ` and ${topHM.req_ids.length - 5} more`;
      }
      md += ` [2]\n`;
      // The leaf, not the list: a citation whose path resolves to an array
      // carries no value the validator can check, and a cited value it
      // cannot check is a failed answer.
      citations.push({
        ref: '[2]',
        key_path: 'hiring_manager_ownership.open_reqs_by_hm[0].req_ids[0]',
        label: 'Sample req',
        value: topHM.req_ids[0],
      });
    }

    // Show HM latency if available
    if (topHM.avg_hm_latency !== null && topHM.avg_hm_latency !== undefined) {
      md += `\n**Avg HM Latency:** ${topHM.avg_hm_latency} days [3]\n`;
      citations.push({
        ref: '[3]',
        key_path: 'hiring_manager_ownership.open_reqs_by_hm[0].avg_hm_latency',
        label: 'Avg HM Latency',
        value: topHM.avg_hm_latency,
      });
    }

    // Leaderboard
    if (topHMs.length > 1) {
      md += `\n### HM Leaderboard (Top 10 by Open Reqs)\n\n`;
      md += `| Rank | Hiring Manager | Open Reqs | Latency |\n`;
      md += `|------|----------------|-----------|----------|\n`;

      topHMs.slice(0, 10).forEach((hm, i) => {
        const latency = hm.avg_hm_latency !== null && hm.avg_hm_latency !== undefined
          ? `${hm.avg_hm_latency}d`
          : '-';
        md += `| ${i + 1} | ${hm.hm_label} | ${hm.open_req_count} | ${latency} |\n`;
      });
      md += `\n`;
    }

    // Summary stats
    md += `**Total hiring managers:** ${hmOwnership.total_hiring_managers} [${citations.length + 1}]\n`;
    citations.push({
      ref: `[${citations.length + 1}]`,
      key_path: 'hiring_manager_ownership.total_hiring_managers',
      label: 'Total HMs',
      value: hmOwnership.total_hiring_managers,
    });

    md += `**HMs with open reqs:** ${hmOwnership.n}\n`;

    // Confidence indicator
    md += `\n_${hmOwnership.confidence} confidence based on ${hmOwnership.n} hiring managers with open reqs_\n`;

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('View Hiring Managers', 'hiring-managers', fp, {
          id: topHM.anonymized_id || '',
        }),
        buildDeepLink('View HM Friction', 'hm-friction', fp),
      ],
      suggested_questions: [
        'Show me HM latency',
        'What\'s on fire?',
        'What actions should I take?',
      ],
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler 13: Bottleneck Analysis
// ─────────────────────────────────────────────────────────────

export const bottleneckAnalysisHandler: IntentHandler = {
  intent_id: 'bottleneck_analysis',
  patterns: [
    // Plurals too: the help list itself suggests "Bottlenecks".
    /\b(bottlenecks?|sla|breach(es)?)\b/i,
    /where.*(time|slow)/i,
    /why.*(slow|delay)/i,
    /stage.*(delay|breach|slow)/i,
  ],
  keywords: ['bottleneck', 'sla', 'breach', 'slow', 'delay', 'time going', 'stage time'],
  fact_keys_used: [
    'bottlenecks',
    'velocity.bottleneck_stage',
    'velocity.funnel',
  ],
  handler: (fp: AskFactPack): IntentResponse => {
    const bottlenecks = fp.bottlenecks;
    const citations: FactCitation[] = [];

    // "The bottleneck" has two honest readings, and the app shows both: the
    // stage that loses the most of the candidates who reach it (Velocity,
    // velocity.bottleneck_stage) and the stage the Bottlenecks page ranks
    // first against its SLA. The answer names each with its basis rather
    // than picking one.
    const passThroughLine = (ref: number): string => {
      const stage = fp.velocity?.bottleneck_stage;
      const index = stage ? (fp.velocity.funnel ?? []).findIndex(f => f.stage === stage) : -1;
      const step = index >= 0 ? fp.velocity.funnel[index] : null;
      if (!stage || !step || step.conversion_rate === null) return '';
      // The name the SLA table gives it; with no timed stays (or outside the
      // five ranked), the default policy's name for it, never the raw key.
      const name = (bottlenecks.top_stages ?? []).find(t => t.stage === stage)?.display_name
        ?? DEFAULT_SLA_POLICIES.find(p => p.stage_key === stage)?.display_name
        ?? stage;
      citations.push({
        ref: `[${ref}]`,
        key_path: `velocity.funnel[${index}].conversion_rate`,
        label: `${name} pass-through`,
        value: step.conversion_rate,
      });
      return `- **By pass-through:** ${name} moves on the smallest share of the candidates who reach it, ${(step.conversion_rate * 100).toFixed(0)}% [${ref}]\n`;
    };

    // Check if bottleneck data is available. The advice follows what the
    // pack says stood in the way, as the Bottlenecks page's does: the coverage
    // passed but no stay was timed, the snapshots are too sparse (only a
    // workspace with snapshots has a snapshot count), or the event stream
    // lacks stage-entry events. Snapshot advice for an ATS workspace was
    // wrong: snapshots cannot supply missing stage history.
    if (!bottlenecks.available) {
      const cov = bottlenecks.coverage;
      let md = `## Bottleneck Analysis\n\n`;
      if (cov.is_sufficient) {
        md += `I can't time any stage stays in this date range.\n\n`;
        md += `**Reason:** ${bottlenecks.unavailable_reason}\n\n`;
        md += `Widen the date range or clear a filter.`;
      } else if (cov.snapshot_count > 0) {
        md += `I don't have enough snapshot data to analyze bottlenecks and SLA breaches.\n\n`;
        md += `**Reason:** ${bottlenecks.unavailable_reason}\n\n`;
        md += `**Current coverage:**\n`;
        md += `- Snapshots: ${cov.snapshot_count}\n`;
        md += `- Day span: ${cov.day_span} days\n`;
        md += `- Coverage: ${cov.coverage_percent.toFixed(0)}%\n\n`;
        md += `Import data snapshots more frequently (at least every 3 days) to enable SLA tracking.`;
      } else {
        md += `I don't have enough stage history to time how long candidates wait in each stage.\n\n`;
        md += `**Reason:** ${bottlenecks.unavailable_reason}\n\n`;
        md += `- Active candidates with a stage-entry event: ${cov.coverage_percent.toFixed(0)}%\n\n`;
        md += `SLA tracking needs a stage-entry event for the stage each candidate is in. Import stage history from your ATS, or widen the date range.`;
      }

      citations.push({
        ref: '[1]',
        key_path: 'bottlenecks.coverage.is_sufficient',
        label: 'Coverage Sufficient',
        value: bottlenecks.coverage.is_sufficient ? 1 : 0,
      });

      // The pass-through reading needs no stage timing, so it still stands.
      const passThrough = passThroughLine(2);
      if (passThrough) md += `\n\n${passThrough}`;

      return {
        answer_markdown: md,
        citations,
        deep_links: [
          buildDeepLink('View Data Health', 'data-health', fp),
        ],
        suggested_questions: [
          'Show me velocity',
          'What\'s on fire?',
          'What should I do?',
        ],
      };
    }

    // Build response with bottleneck data
    let md = `## Bottleneck Analysis\n\n`;
    let citationIndex = 1;

    const worst = mostBreachedStage(bottlenecks);
    if (worst && worst.byCount) {
      const { ranked } = worst;
      md += `- **By SLA breaches:** ${worst.display_name} has the most waits past SLA, ${worst.breach_count} [${citationIndex}] past its ${worst.sla_hours}h SLA`;
      md += ranked ? ` (${(ranked.breach_rate * 100).toFixed(0)}% of its waits; median wait ${ranked.median_hours.toFixed(0)}h)\n` : `\n`;
      citations.push({
        ref: `[${citationIndex}]`,
        key_path: MOST_BREACHED_COUNT_PATH,
        label: `${worst.display_name} waits past SLA`,
        value: worst.breach_count,
      });
      citationIndex++;
    } else if (worst) {
      // A pack without per-stage counts: the page's own ranking, named as such.
      const stage = worst.ranked;
      md += `- **Against its SLA:** ${stage.display_name}, where ${(stage.breach_rate * 100).toFixed(0)}% [${citationIndex}] of waits ran past its ${stage.sla_hours}h SLA `;
      md += `(median wait ${stage.median_hours.toFixed(0)}h). The Bottlenecks page ranks it first by wait against SLA, share past it, and how many candidates\n`;
      // The fraction itself: a rounded percent cited against it fails the check and takes the line with it.
      citations.push({
        ref: `[${citationIndex}]`,
        key_path: 'bottlenecks.top_stages[0].breach_rate',
        label: `${stage.display_name} share of waits past SLA`,
        value: stage.breach_rate,
      });
      citationIndex++;
    }
    const passThrough = passThroughLine(citationIndex);
    if (passThrough) {
      md += passThrough;
      citationIndex++;
    }
    md += `\n`;

    // Summary stats
    const summary = bottlenecks.summary;
    const totalRef = citationIndex;
    md += `### Summary\n\n`;
    md += `- **Total breaches:** ${summary.total_breaches} [${totalRef}]\n`;
    md += `- **Total breach hours:** ${summary.total_breach_hours.toFixed(0)}h\n`;

    if (summary.worst_owner_type) {
      md += `- **Most breaches by:** ${summary.worst_owner_type}\n`;
    }

    const hmBreaches = summary.breaches_by_owner_type['HM'] ?? 0;
    const recruiterBreaches = summary.breaches_by_owner_type['RECRUITER'] ?? 0;
    md += `  - HM: ${hmBreaches}\n`;
    md += `  - Recruiter: ${recruiterBreaches}\n\n`;

    citations.push({
      ref: `[${totalRef}]`,
      key_path: 'bottlenecks.summary.total_breaches',
      label: 'Total Breaches',
      value: summary.total_breaches,
    });

    // Top stages table
    if (bottlenecks.top_stages.length > 1) {
      md += `### Top Bottleneck Stages\n\n`;
      md += `| Stage | Median Hours | SLA | Breach Rate |\n`;
      md += `|-------|-------------|-----|-------------|\n`;

      bottlenecks.top_stages.slice(0, 5).forEach(stage => {
        const breachPct = (stage.breach_rate * 100).toFixed(0);
        md += `| ${stage.display_name} | ${stage.median_hours.toFixed(0)}h | ${stage.sla_hours}h | ${breachPct}% |\n`;
      });
    }

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('View Bottlenecks & SLAs', 'bottlenecks', fp),
      ],
      suggested_questions: [
        'Show me velocity',
        'What actions should I take?',
        'Show HM latency',
      ],
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: Hires in a Month
// ─────────────────────────────────────────────────────────────

const MONTH_NAMES = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];
const MONTH_ABBR = MONTH_NAMES.map(m => m.slice(0, 3));

/** Resolve "August 2026", "Aug", "last month", "this month" to a YYYY-MM key. */
export function resolveMonthKey(query: string, now: Date = new Date()): string | null {
  const q = query.toLowerCase();
  const ym = q.match(/\b(20\d{2})-(0[1-9]|1[0-2])\b/);
  if (ym) return `${ym[1]}-${ym[2]}`;

  const toKey = (y: number, m: number) => `${y}-${String(m + 1).padStart(2, '0')}`;
  if (/\blast month\b/.test(q)) {
    const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    return toKey(d.getFullYear(), d.getMonth());
  }
  if (/\bthis month\b/.test(q)) return toKey(now.getFullYear(), now.getMonth());

  for (let i = 0; i < 12; i++) {
    const re = new RegExp(`\\b(${MONTH_NAMES[i]}|${MONTH_ABBR[i]})\\.?(?:\\s+(20\\d{2}))?\\b`);
    const m = q.match(re);
    if (!m) continue;
    if (m[2]) return toKey(Number(m[2]), i);
    // No year given: the most recent occurrence of that month (this year if it
    // has started, otherwise last year).
    const year = i <= now.getMonth() ? now.getFullYear() : now.getFullYear() - 1;
    return toKey(year, i);
  }
  return null;
}

/**
 * Resolve a multi-month window: "this quarter", "last quarter", "Q3 2026",
 * "this year", "last year", "year to date", "last 3 months". Returns the
 * inclusive YYYY-MM keys oldest-first and a label; null when no range is named.
 */
export function resolveMonthRange(query: string, now: Date = new Date()): { keys: string[]; label: string } | null {
  const q = query.toLowerCase();
  const key = (y: number, m: number) => `${y}-${String(m + 1).padStart(2, '0')}`;
  const span = (y: number, from: number, to: number) => {
    const keys: string[] = [];
    for (let m = from; m <= to; m++) keys.push(key(y, m));
    return keys;
  };
  const qStart = Math.floor(now.getMonth() / 3) * 3;

  const explicitQ = q.match(/\bq([1-4])\s*(?:of\s*)?(20\d{2})\b/) || q.match(/\b(20\d{2})\s*q([1-4])\b/);
  if (explicitQ) {
    const qn = Number(explicitQ[1].length === 1 ? explicitQ[1] : explicitQ[2]);
    const yr = Number(explicitQ[1].length === 1 ? explicitQ[2] : explicitQ[1]);
    return { keys: span(yr, (qn - 1) * 3, qn * 3 - 1), label: `Q${qn} ${yr}` };
  }
  if (/\bthis quarter\b|\bquarter to date\b|\bqtd\b/.test(q)) {
    return { keys: span(now.getFullYear(), qStart, now.getMonth()), label: `Q${qStart / 3 + 1} ${now.getFullYear()} to date` };
  }
  if (/\blast quarter\b|\bprevious quarter\b/.test(q)) {
    const d = new Date(now.getFullYear(), qStart - 3, 1);
    const s0 = d.getMonth();
    return { keys: span(d.getFullYear(), s0, s0 + 2), label: `Q${s0 / 3 + 1} ${d.getFullYear()}` };
  }
  if (/\bthis year\b|\byear to date\b|\bytd\b/.test(q)) {
    return { keys: span(now.getFullYear(), 0, now.getMonth()), label: `${now.getFullYear()} to date` };
  }
  if (/\blast year\b|\bprevious year\b/.test(q)) {
    const y = now.getFullYear() - 1;
    return { keys: span(y, 0, 11), label: String(y) };
  }
  const explicitYear = q.match(/\bin\s+(20\d{2})\b(?!-)/);
  if (explicitYear && !MONTH_NAMES.some((m, i) => new RegExp(`\\b(${m}|${MONTH_ABBR[i]})\\b`).test(q))) {
    const y = Number(explicitYear[1]);
    const to = y === now.getFullYear() ? now.getMonth() : 11;
    return { keys: span(y, 0, to), label: y === now.getFullYear() ? `${y} to date` : String(y) };
  }
  const lastN = q.match(/\b(?:last|past)\s+(\d{1,2})\s+months?\b/);
  if (lastN) {
    const n = Number(lastN[1]);
    const keys: string[] = [];
    for (let i = n; i >= 1; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      keys.push(key(d.getFullYear(), d.getMonth()));
    }
    return { keys, label: `the last ${n} months` };
  }
  return null;
}

/**
 * "4 people hired": the series counts hire dates (hired_at), not start dates,
 * so the answer says hired, never started.
 */
function hiredCount(n: number): string {
  return `${n} ${n === 1 ? 'person' : 'people'} hired`;
}

function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  const name = MONTH_NAMES[m - 1];
  return `${name.charAt(0).toUpperCase()}${name.slice(1)} ${y}`;
}

/**
 * Find a precomputed hires window whose months are exactly the months the
 * answer is adding up. A window's `.hires` is the total itself, so citing it
 * keeps the headline number and the cited value identical; without a match the
 * caller cites every month it summed instead.
 */
function findMatchingHiresWindow(
  fp: AskFactPack,
  keys: string[]
): { name: string; hires: number } | null {
  const windows = fp.velocity?.hires_windows;
  if (!windows) return null;
  for (const [name, win] of Object.entries(windows)) {
    if (!win || !Array.isArray(win.months)) continue;
    if (win.months.length !== keys.length) continue;
    if (win.months.some((m, i) => m !== keys[i])) continue;
    if (typeof win.hires !== 'number') continue;
    return { name, hires: win.hires };
  }
  return null;
}

export const hiresInMonthHandler: IntentHandler = {
  intent_id: 'hires_in_month',
  patterns: [
    /\bhires?\b.*\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\b/i,
    /\bhires?\b.*\b(last|this) month\b/i,
    /\b(last|this) month\b.*\bhire/i,
    /\bhired\b.*\b(in|during)\b.*\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/i,
    /\bhires?\b.*\b20\d{2}-(0[1-9]|1[0-2])\b/i,
    /\bhires?\b.*\b(this|last|previous) (quarter|year)\b/i,
    /\bhires?\b.*\b(ytd|year to date|quarter to date|qtd)\b/i,
    /\bhires?\b.*\bq[1-4]\b/i,
    /\bhires?\b.*\b(last|past) \d{1,2} months?\b/i,
    /\bhires?\b.*\bin 20\d{2}\b/i,
  ],
  keywords: [],
  fact_keys_used: ['velocity.hires_by_month'],
  handler: (fp: AskFactPack, query?: string, now: Date = new Date()): IntentResponse => {
    const series = fp.velocity.hires_by_month ?? [];
    const citations: FactCitation[] = [];
    const range = query ? resolveMonthRange(query, now) : null;
    if (range && series.length > 0) {
      const index = new Map(series.map((r, i) => [r.month, i]));
      const missing = range.keys.filter(k => !index.has(k));
      if (missing.length > 0) {
        const first = monthLabel(series[0].month);
        const last = monthLabel(series[series.length - 1].month);
        return {
          answer_markdown: `## Hires in ${range.label}\n\nPart of that window is outside what I can see. Monthly hires are available from ${first} to ${last}.`,
          citations,
          deep_links: [buildDeepLink('View Velocity Insights', 'velocity-insights', fp)],
          suggested_questions: ['How many hires did we make last month?', 'How many hires in the last 3 months?', 'What is our velocity?'],
        };
      }
      const rows = range.keys.map(k => series[index.get(k) as number]);
      const total = rows.reduce((a, r) => a + r.hires, 0);
      const matchedWindow = findMatchingHiresWindow(fp, range.keys);
      let md = `## Hires in ${range.label}\n\n`;

      if (matchedWindow && matchedWindow.hires === total) {
        // Cite the precomputed window: its value IS the headline number.
        md += `**${hiredCount(total)}** in ${range.label} [1]\n\n`;
        citations.push({
          ref: '[1]',
          key_path: `velocity.hires_windows.${matchedWindow.name}.hires`,
          label: `Hires in ${range.label}`,
          value: matchedWindow.hires,
        });
        md += `| Month | Hires |\n|-------|-------|\n`;
        rows.forEach(r => { md += `| ${monthLabel(r.month)} | ${r.hires} |\n`; });
      } else {
        // No precomputed total for this window: cite every month summed, so
        // each cited value matches the Fact Pack entry it points at.
        md += `**${hiredCount(total)}** in ${range.label}, the sum of the months below\n\n`;
        md += `| Month | Hires |\n|-------|-------|\n`;
        rows.forEach((r, i) => {
          md += `| ${monthLabel(r.month)} | ${r.hires} [${i + 1}] |\n`;
          citations.push({
            ref: `[${i + 1}]`,
            key_path: `velocity.hires_by_month[${index.get(r.month)}].hires`,
            label: `Hires ${monthLabel(r.month)}`,
            value: r.hires,
          });
        });
      }
      return {
        answer_markdown: md,
        citations,
        deep_links: [buildDeepLink('View Velocity Insights', 'velocity-insights', fp)],
        suggested_questions: ['How many hires did we make last month?', 'What is our velocity?', 'What is on fire?'],
      };
    }
    const key = query ? resolveMonthKey(query, now) : null;

    if (series.length === 0) {
      return {
        answer_markdown: `## Hires by Month\n\nThis dataset has no month-by-month hires view, so I cannot answer that.`,
        citations,
        deep_links: [buildDeepLink('View Velocity Insights', 'velocity-insights', fp)],
        suggested_questions: ['How many hires did we make last month?', 'What is our velocity?', 'What is on fire?'],
      };
    }

    const idx = key ? series.findIndex(r => r.month === key) : -1;
    if (key && idx === -1) {
      const first = monthLabel(series[0].month);
      const last = monthLabel(series[series.length - 1].month);
      return {
        answer_markdown: `## Hires in ${monthLabel(key)}\n\nThat month is outside the window I can see. Monthly hires are available from ${first} to ${last}.`,
        citations,
        deep_links: [buildDeepLink('View Velocity Insights', 'velocity-insights', fp)],
        suggested_questions: ['How many hires did we make last month?', 'What is our velocity?', 'What is on fire?'],
      };
    }

    let md = '';
    if (idx >= 0) {
      const row = series[idx];
      md += `## Hires in ${monthLabel(row.month)}\n\n`;
      md += `**${hiredCount(row.hires)}** in ${monthLabel(row.month)} [1]\n\n`;
      citations.push({
        ref: '[1]',
        key_path: `velocity.hires_by_month[${idx}].hires`,
        label: `Hires ${monthLabel(row.month)}`,
        value: row.hires,
      });
      const prev = idx > 0 ? series[idx - 1] : null;
      if (prev) {
        const delta = row.hires - prev.hires;
        const dir = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
        md += delta === 0
          ? `Flat versus ${monthLabel(prev.month)} (${prev.hires}) [2]\n\n`
          : `${dir.charAt(0).toUpperCase()}${dir.slice(1)} ${Math.abs(delta)} versus ${monthLabel(prev.month)} (${prev.hires}) [2]\n\n`;
        citations.push({
          ref: '[2]',
          key_path: `velocity.hires_by_month[${idx - 1}].hires`,
          label: `Hires ${monthLabel(prev.month)}`,
          value: prev.hires,
        });
      }
    } else {
      md += `## Hires by Month\n\n`;
    }

    const windowTotal = series.reduce((a, r) => a + r.hires, 0);
    const allMonthsWindow = idx < 0 ? findMatchingHiresWindow(fp, series.map(r => r.month)) : null;
    const citeEachMonth = idx < 0 && !(allMonthsWindow && allMonthsWindow.hires === windowTotal);

    md += `### Last 12 months\n\n| Month | Hires |\n|-------|-------|\n`;
    series.forEach((r, i) => {
      const mark = r.month === key ? ' **' : '';
      const ref = citeEachMonth ? ` [${i + 1}]` : '';
      md += `| ${mark}${monthLabel(r.month)}${mark} | ${r.hires}${ref} |\n`;
      if (citeEachMonth) {
        citations.push({
          ref: `[${i + 1}]`,
          key_path: `velocity.hires_by_month[${i}].hires`,
          label: `Hires ${monthLabel(r.month)}`,
          value: r.hires,
        });
      }
    });
    if (idx < 0) {
      if (allMonthsWindow && allMonthsWindow.hires === windowTotal) {
        citations.push({
          ref: '[1]',
          key_path: `velocity.hires_windows.${allMonthsWindow.name}.hires`,
          label: 'Hires over the window',
          value: allMonthsWindow.hires,
        });
        md += `\nTotal over the window: ${windowTotal} [1]\n`;
      } else {
        md += `\nTotal over the window: ${windowTotal}, the sum of the months above\n`;
      }
    }

    return { answer_markdown: md, citations, deep_links: [buildDeepLink('View Velocity Insights', 'velocity-insights', fp)], suggested_questions: ['How many hires did we make last month?', 'What is our velocity?', 'What is on fire?'], };
  },
};


// ─────────────────────────────────────────────────────────────
// Handler: Offer Accept Rate
// ─────────────────────────────────────────────────────────────

/**
 * "How many offers?", "how many offers did we make?", "number of offers
 * extended". Not offers still waiting, accepted, turned down or lost: those are
 * other counts, and this answer's headline would be the wrong number.
 */
const OFFER_COUNT_QUESTION = /\b(how many|number of|count of|total) offers\b(?![^?]*\b(pending|waiting|open|outstanding|still|accept\w*|declin\w*|turn(ed)? down|reject\w*|rescind\w*|withdr\w*|los[et])\b)/i;

export const offerAcceptRateHandler: IntentHandler = {
  intent_id: 'offer_accept_rate',
  patterns: [
    /\b(offer\s+)?accept(ance)?\s+rate\b/i,
    /\boffers?\b[^?]*\b(accepted|acceptance)\b/i,
    /how many offers?[^?]*\baccept/i,
    /\bcandidates?\b[^?]*\baccepted (our|the|an) offer\b/i,
    // The count of offers extended is in this answer (control_tower.kpis.offer_count).
    OFFER_COUNT_QUESTION,
  ],
  keywords: ['accept rate', 'acceptance rate', 'offers accepted', 'offer accept'],
  fact_keys_used: [
    'control_tower.kpis.accept_rate',
    'control_tower.kpis.offer_count',
    'meta.data_window',
  ],
  handler: (fp: AskFactPack, query?: string): IntentResponse => {
    const kpi = fp.control_tower.kpis.accept_rate;
    const offerKpi = fp.control_tower.kpis.offer_count;
    const citations: FactCitation[] = [];
    const window = windowPhrase(fp);
    let md = `## Offer accept rate\n\n`;
    let citationIndex = 1;

    // "How many offers did we make?": the count first, then how they landed.
    const countAsked = !!query && OFFER_COUNT_QUESTION.test(query) && offerKpi?.value !== null && offerKpi?.value !== undefined;
    if (countAsked) {
      md = `## Offers extended\n\n**${offerKpi.value} offer${offerKpi.value === 1 ? '' : 's'}** extended in ${window} [${citationIndex}]\n\n`;
      citations.push({
        ref: `[${citationIndex}]`,
        key_path: 'control_tower.kpis.offer_count.value',
        label: 'Offers extended',
        value: offerKpi.value,
      });
      citationIndex++;
    }

    if (kpi?.value !== null && kpi?.value !== undefined) {
      md += `**${formatMetric(kpi.value, kpi.unit)}** of offers were accepted in ${window} [${citationIndex}]\n\n`;
      citations.push({
        ref: `[${citationIndex}]`,
        key_path: 'control_tower.kpis.accept_rate.value',
        label: `Offer accept rate: ${formatMetric(kpi.value, kpi.unit)}`,
        value: kpi.value,
      });
      citationIndex++;

      md += `Based on ${kpi.n} offer${kpi.n === 1 ? '' : 's'} with a recorded decision [${citationIndex}]\n\n`;
      citations.push({
        ref: `[${citationIndex}]`,
        key_path: 'control_tower.kpis.accept_rate.n',
        label: 'Offers with a recorded decision',
        value: kpi.n,
      });
      citationIndex++;

      if (kpi.status) {
        md += `**Status:** ${statusLabel(kpi.status)}\n`;
      }
      const comparison = buildKpiComparison(kpi, 'control_tower.kpis.accept_rate', `[${citationIndex}]`, 'Accept-rate');
      if (comparison) {
        md += `${comparison.line}\n`;
        citations.push(comparison.citation);
        citationIndex++;
      }
      md += `\n`;
    } else {
      // Data truth: no rate is shown rather than a zero standing in for unknown.
      const n = kpi?.n ?? 0;
      md += n === 0
        ? `No offers with a recorded decision in ${window}, so no accept rate is shown.\n\n`
        : `Only ${n} offer${n === 1 ? '' : 's'} with a recorded decision in ${window} — too few to show an accept rate, so no rate is shown.\n\n`;
    }

    if (!countAsked && offerKpi?.value !== null && offerKpi?.value !== undefined) {
      md += `Offers extended in ${window}: ${offerKpi.value} [${citationIndex}]\n`;
      citations.push({
        ref: `[${citationIndex}]`,
        key_path: 'control_tower.kpis.offer_count.value',
        label: 'Offers extended',
        value: offerKpi.value,
      });
      citationIndex++;
    }

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('Open Command Center', 'control-tower', fp),
        buildDeepLink('View velocity details', 'velocity', fp),
      ],
      suggested_questions: [
        'What is our median time to fill?',
        'Why is time to offer high?',
        'What\'s on fire?',
      ],
    };
  },
};

// ─────────────────────────────────────────────────────────────
// Handler: Time to Fill
// ─────────────────────────────────────────────────────────────

export const timeToFillHandler: IntentHandler = {
  intent_id: 'time_to_fill',
  patterns: [
    /\btime[-\s]to[-\s]fill\b/i,
    /\bttf\b/i,
    /\bdays to fill\b/i,
    /how long[^?]*\bto fill\b/i,
    /how long[^?]*\bfill (a|an|the|our)\b/i,
  ],
  keywords: ['time to fill', 'ttf', 'days to fill', 'fill a role'],
  fact_keys_used: [
    'control_tower.kpis.median_ttf',
    'meta.data_window',
  ],
  handler: (fp: AskFactPack): IntentResponse => {
    const kpi = fp.control_tower.kpis.median_ttf;
    const citations: FactCitation[] = [];
    const window = windowPhrase(fp);
    let md = `## Time to Fill\n\n`;
    let citationIndex = 1;

    if (kpi?.value !== null && kpi?.value !== undefined) {
      md += `**${formatMetric(kpi.value, kpi.unit)}** median time to fill in ${window} [${citationIndex}]\n\n`;
      citations.push({
        ref: `[${citationIndex}]`,
        key_path: 'control_tower.kpis.median_ttf.value',
        label: `Median time to fill: ${formatMetric(kpi.value, kpi.unit)}`,
        value: kpi.value,
      });
      citationIndex++;

      md += `Based on ${kpi.n} hire${kpi.n === 1 ? '' : 's'} with both an open date and a hire date [${citationIndex}]\n\n`;
      citations.push({
        ref: `[${citationIndex}]`,
        key_path: 'control_tower.kpis.median_ttf.n',
        label: 'Hires used for time to fill',
        value: kpi.n,
      });
      citationIndex++;

      if (kpi.status) {
        md += `**Status:** ${statusLabel(kpi.status)}\n`;
      }
      const comparison = buildKpiComparison(kpi, 'control_tower.kpis.median_ttf', `[${citationIndex}]`, 'Median time to fill');
      if (comparison) {
        md += `${comparison.line}\n`;
        citations.push(comparison.citation);
        citationIndex++;
      }
      md += `\n`;
    } else {
      const n = kpi?.n ?? 0;
      md += n === 0
        ? `No hire in ${window} has both an open date and a hire date recorded, so no median time to fill is shown.\n\n`
        : `Only ${n} hire${n === 1 ? '' : 's'} in ${window} ${n === 1 ? 'has' : 'have'} both an open date and a hire date — too few to show a median, so no time to fill is shown.\n\n`;
    }

    if (fp.velocity?.bottleneck_stage) {
      md += `Slowest stage in the pipeline: ${fp.velocity.bottleneck_stage} [${citationIndex}]\n`;
      citations.push({
        ref: `[${citationIndex}]`,
        key_path: 'velocity.bottleneck_stage',
        label: 'Bottleneck stage',
        value: fp.velocity.bottleneck_stage,
      });
      citationIndex++;
    }

    return {
      answer_markdown: md,
      citations,
      deep_links: [
        buildDeepLink('Open Command Center', 'control-tower', fp),
        buildDeepLink('View velocity details', 'velocity', fp),
      ],
      suggested_questions: [
        'What is our offer accept rate?',
        'Why is time to offer high?',
        'Show me stalled reqs',
      ],
    };
  },
};

// ─────────────────────────────────────────────────────────────
// All Handlers
// ─────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────
// Handler: Hiring plan (Hiring Blueprint)
// ─────────────────────────────────────────────────────────────

/**
 * "What would it take to hire 3 senior engineers by March?" The numbers are
 * the Hiring Blueprint page's for the same role, hires and date: the pack's
 * `blueprint` section holds what the page measured per role, and the plan is
 * placed over it by the page's own placePlan (services/blueprint). A role
 * that is not in the section is never planned from a guess; the answer says
 * which roles are.
 */
export const hiringBlueprintHandler: IntentHandler = {
  intent_id: 'hiring_blueprint',
  patterns: BLUEPRINT_QUESTION_PATTERNS,
  // Whole phrases only: a bare "hire" is the time-to-fill and hires questions.
  keywords: ['hiring blueprint', 'what would it take to hire', 'hiring plan'],
  fact_keys_used: ['blueprint.as_of', 'blueprint.roles', 'blueprint.fill_days', 'blueprint.levels'],
  handler: (fp: AskFactPack, query = ''): IntentResponse => {
    const page = (params: Record<string, string> = {}): DeepLinkSpec => ({ label: 'Open the Hiring Blueprint', tab: 'hiring-blueprint', params });
    const suggested = ['How long does it take to fill a role?'];
    const section = fp.blueprint;
    if (!section || !section.available) {
      return {
        answer_markdown: `## Hiring plan\n\n${section?.unavailable_reason ?? 'The hiring plan is still being worked out from your hiring history. Ask again in a moment, or open the Hiring Blueprint page.'}\n`,
        citations: [],
        deep_links: [page()],
        suggested_questions: suggested,
      };
    }

    const kickoff = parseDay(section.as_of)!;
    const roles = sectionRoles(section);
    const parsed = parseBlueprintQuestion(query, { functions: roles.map(r => r.function), levelsOf: fn => section.levels[fn] ?? [], kickoff });
    const lead = parsed.unreadTime ? `I do not read "${parsed.unreadTime}" as a date. A quarter depends on your fiscal year, so give a day instead, like "by March 31".` : '';
    if (!parsed.function) {
      const example = roles[0] ? ` For example: "What would it take to hire 2 ${roles[0].function} by ${formatDay(new Date(kickoff.getTime() + 90 * 86_400_000))}?"` : '';
      return {
        answer_markdown: `## Hiring plan\n\n${lead ? `${lead}\n\n` : ''}I can plan these roles from your hiring history: ${rolesLine(roles)}. Name one.${example} A role needs at least 5 past hires before I plan it.\n`,
        citations: [],
        deep_links: [page()],
        suggested_questions: suggested,
      };
    }

    const choice = chooseRole(section, parsed.function, parsed.level)!;
    const summary = summaryFromSection(section, choice, { hires: parsed.hires, target: parsed.target, confidence: parsed.confidence });
    const notes: string[] = [];
    if (choice.thinLevel) notes.push(`Fewer than 5 past hires were at level ${choice.thinLevel} in ${choice.role.function}, so this uses all ${choice.role.function} roles.`);
    if (parsed.hiresCapped) notes.push('The plan covers up to 50 hires, so I used 50.');
    notes.push('Interview hours and Juicebox outreach are on the Hiring Blueprint page.');

    const index = section.roles.indexOf(choice.role);
    const citations: FactCitation[] = [
      { ref: '[1]', key_path: `blueprint.roles[${index}].p50`, label: 'Median days to fill, past hires like this', value: choice.role.p50 },
      { ref: '[2]', key_path: `blueprint.roles[${index}].cohort.hires`, label: 'Past hires this is based on', value: choice.role.cohort.hires },
    ];
    return {
      answer_markdown: blueprintAnswerMarkdown(summary, { notes, refs: { p50: '[1]', hires: '[2]' }, lead }),
      citations,
      deep_links: [page(blueprintLinkParams({ function: choice.role.function, level: choice.thinLevel ? null : choice.role.level }, summary.hires, summary.target, summary.confidence))],
      suggested_questions: suggested,
    };
  },
};

export const ALL_HANDLERS: IntentHandler[] = [
  // First: "hire 3 engineers by March" must not be taken for a hires, time-to-fill or forecast question.
  hiringBlueprintHandler,
  hiresInMonthHandler,
  offerAcceptRateHandler,
  timeToFillHandler,
  whatsOnFireHandler,
  topRisksHandler,
  topActionsHandler,
  whyTimeToOfferHandler,
  whyHMLatencyHandler,
  stalledReqsHandler,
  forecastGapHandler,
  velocitySummaryHandler,
  // Before source mix and the recruiter leaderboard: "top recruiter by
  // outreach" and "sourcing agents" are outreach questions.
  outreachSummaryHandler,
  sourceMixSummaryHandler,
  capacitySummaryHandler,
  mostProductiveRecruiterHandler,
  lowestPerformingRecruiterHandler,
  hmWithMostOpenReqsHandler,
  bottleneckAnalysisHandler,
];

// ─────────────────────────────────────────────────────────────
// Help Response
// ─────────────────────────────────────────────────────────────

/**
 * Generate a help response when no intent matches.
 *
 * `unmatched`: a real question was asked and no built-in answer fits it. The
 * reply then says so first, names the list for what it is, and offers the AI
 * settings. An empty or "help" request keeps the plain guide.
 */
export function generateHelpResponse(fp: AskFactPack, options: { unmatched?: boolean } = {}): IntentResponse {
  const unmatched = options.unmatched === true;
  let md = unmatched
    ? `## Questions I can answer without AI\n\nI can't answer that one without AI. Here are the questions I can answer from your data now.\n\n`
    : `## Ask PlatoVue\n\nI can help you understand your recruiting data. Try asking:\n\n`;
  md += `- **"What's on fire?"** - Critical issues needing attention\n`;
  md += `- **"Show me risks"** - At-risk requisitions\n`;
  md += `- **"What should I do?"** - Top actions to take\n`;
  md += `- **"Why is time to offer high?"** - Time to offer analysis\n`;
  md += `- **"Show HM latency"** - Hiring manager response times\n`;
  md += `- **"Stalled reqs"** - Requisitions with no activity\n`;
  md += `- **"Forecast"** - Pipeline and hiring predictions\n`;
  md += `- **"What is our offer accept rate?"** - Share of offers accepted\n`;
  md += `- **"What is our median time to fill?"** - Days from req open to hire\n`;
  md += `- **"Velocity"** - Funnel and stage timing\n`;
  md += `- **"Sources"** - Candidate source effectiveness\n`;
  md += `- **"Capacity"** - Team workload distribution\n`;
  md += `- **"Top recruiter"** - Most productive recruiter\n`;
  md += `- **"Help my worst recruiter"** - Lowest performer with coaching tips\n`;
  md += `- **"Bottlenecks"** - SLA breaches and stage delays\n`;
  if (fp.outreach?.status === 'ok' && fp.outreach.available) {
    md += `- **"How is our Juicebox outreach doing?"** - People put into outreach, replies so far, and agent work\n`;
  }

  return {
    answer_markdown: md,
    citations: [],
    deep_links: [
      buildDeepLink('Open Command Center', 'control-tower', fp),
      // The AI settings, where a key turns on answers to any question.
      ...(unmatched ? [{ label: 'Add a key', tab: 'ai-settings', params: {} }] : []),
    ],
    suggested_questions: [
      'What\'s on fire?',
      'Show me top risks',
      'What should I work on?',
    ],
  };
}

// ─────────────────────────────────────────────────────────────
// Main Query Handler
// ─────────────────────────────────────────────────────────────

/**
 * Handle an Ask PlatoVue query (deterministic mode)
 */
export function handleDeterministicQuery(
  query: string,
  factPack: AskFactPack,
  now: Date = new Date()
): IntentResponse {
  const matchedIntent = matchIntent(query, ALL_HANDLERS);

  if (matchedIntent) {
    // A topic on a page this member cannot open says so, and nothing more (askAccess).
    return closedTopicResponse(factPack, matchedIntent.intent_id) ?? matchedIntent.handler(factPack, query, now);
  }

  const asked = query.trim();
  return generateHelpResponse(factPack, { unmatched: asked.length > 0 && !/^help\??$/i.test(asked) });
}
