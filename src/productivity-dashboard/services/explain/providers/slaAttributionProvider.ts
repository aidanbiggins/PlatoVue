// SLA Attribution Explain Provider
// Shows SLA breach analysis and bottleneck identification

import { ExplainProvider, ExplainContext } from '../types';
import { Explanation, BlockedReason, BreakdownRow, RecommendedAction } from '../../../types/explainTypes';
import { measureBottleneckDwell, type BottleneckDwell } from '../../bottleneckDwell';
import { BottleneckSummary, SlaPolicy, resolveSlaPolicies } from '../../../types/slaTypes';
import { DataSnapshot, SnapshotEvent } from '../../../types/snapshotTypes';

type SlaExplainContext = ExplainContext & { snapshots?: DataSnapshot[]; snapshotEvents?: SnapshotEvent[] };

/**
 * SLA Attribution Explain Provider
 *
 * Analyzes stage dwell times and SLA breaches to identify bottlenecks, by the
 * Bottlenecks page's own rule (measureBottleneckDwell): snapshot diffs where
 * they cover the range, else the event stream, so an ATS-integrated org with
 * no snapshots is explained rather than blocked.
 */
export class SlaAttributionProvider implements ExplainProvider {
  id = 'sla_attribution' as const;

  canExplain(context: ExplainContext): BlockedReason[] {
    const { coverage, summary } = this.measure(context);
    if (!coverage.is_sufficient) {
      return [{ code: 'INSUFFICIENT_COVERAGE', message: `Not enough stage history to time stays: ${coverage.insufficiency_reasons.join(', ')}` }];
    }
    if (!summary) return [{ code: 'INSUFFICIENT_DATA', message: 'No stay in this date range could be timed' }];
    return [];
  }

  explain(context: ExplainContext): Explanation {
    const measured = this.measure(context);
    const { coverage, summary: bottleneckSummary, source } = measured;
    const dateRange = this.getDateRange(context);
    if (!coverage.is_sufficient || !bottleneckSummary) {
      return this.createBlockedExplanation(context, this.canExplain(context));
    }
    const policies = this.policies(context);

    // Build breakdown rows for top stages
    const breakdown: BreakdownRow[] = bottleneckSummary.top_stages.slice(0, 5).map(stage => ({
      label: stage.display_name,
      value: stage.median_dwell_hours,
      unit: 'hours',
    }));

    // Build recommended actions
    const recommendedActions: RecommendedAction[] = this.buildRecommendedActions(bottleneckSummary, policies);

    const worstStage = bottleneckSummary.top_stages[0];
    const worstSla = worstStage ? this.getSlaForStage(worstStage.stage_key, policies) : null;

    return {
      metricId: 'sla_attribution',
      metricLabel: 'SLA & Bottleneck Analysis',
      status: 'ready',
      value: worstStage?.median_dwell_hours ?? null,
      unit: 'hours',
      formula: source === 'snapshots'
        ? 'Median dwell time per stage from snapshot diff events'
        : 'Median dwell time per stage from the stage-change events (any event that records a stage)',
      formulaCode: 'median(exit_timestamp - enter_timestamp) per stage',
      dateRange,
      includedCount: bottleneckSummary.total_candidates_analyzed,
      excludedCount: 0,
      exclusionReasons: [],
      breakdown,
      confidenceGrade: coverage.coverage_percent >= 70 ? 'high' : coverage.coverage_percent >= 50 ? 'medium' : 'low',
      confidenceNote: source === 'snapshots'
        ? `Based on ${coverage.snapshot_count} snapshots over ${coverage.day_span} days (${coverage.coverage_percent.toFixed(0)}% coverage)`
        : `Based on the stage history of the candidates in scope (${coverage.coverage_percent.toFixed(0)}% with a recorded stage start)`,
      benchmark: worstStage && worstSla !== null ? {
        value: worstSla,
        label: 'SLA Threshold',
      } : undefined,
      recommendedActions,
      computedAt: new Date(),
    };
  }

  /** The page's rule: a saved empty list means no targets, not the defaults. */
  private policies(context: ExplainContext): SlaPolicy[] {
    return resolveSlaPolicies(context.config?.slaPolicies);
  }

  private measure(context: ExplainContext): BottleneckDwell {
    const extended = context as SlaExplainContext;
    const requisitionMap = new Map(context.requisitions.map(r => [r.req_id, r]));
    return measureBottleneckDwell({
      snapshots: extended.snapshots ?? [],
      snapshotEvents: extended.snapshotEvents ?? [],
      events: context.events,
      candidates: context.candidates,
      reqIds: new Set(requisitionMap.keys()),
      stageMapping: context.config.stageMapping,
      requisitionMap,
      userMap: new Map(context.users.map(u => [u.user_id, u])),
      slaPolicies: this.policies(context),
      asOfDate: new Date(),
      dateRange: this.getDateRange(context),
    });
  }

  private getDateRange(context: ExplainContext): { start: Date; end: Date } {
    const { filters } = context;
    const end = filters.dateRange?.endDate ? new Date(filters.dateRange.endDate) : new Date();
    const start = filters.dateRange?.startDate ? new Date(filters.dateRange.startDate) : (() => {
      const d = new Date();
      d.setDate(d.getDate() - 30);
      return d;
    })();
    return { start, end };
  }

  /** The stage's SLA hours from the org's policies; null when the stage has none. */
  private getSlaForStage(stageKey: string, policies: SlaPolicy[]): number | null {
    return policies.find(p => p.stage_key === stageKey)?.sla_hours ?? null;
  }

  private buildRecommendedActions(summary: BottleneckSummary, policies: SlaPolicy[]): RecommendedAction[] {
    const actions: RecommendedAction[] = [];

    // Action for worst stage
    if (summary.top_stages.length > 0) {
      const worst = summary.top_stages[0];
      const slaHours = this.getSlaForStage(worst.stage_key, policies);

      if (worst.breach_rate > 0.3) {
        actions.push({
          action: `Urgent: Address ${worst.display_name} bottleneck (${(worst.breach_rate * 100).toFixed(0)}% breach rate)`,
          priority: 'high',
          reason: slaHours !== null
            ? `Median dwell time of ${worst.median_dwell_hours.toFixed(0)}h against an SLA of ${slaHours}h`
            : `Median dwell time of ${worst.median_dwell_hours.toFixed(0)}h`,
        });
      } else if (worst.breach_rate > 0.1) {
        actions.push({
          action: `Monitor ${worst.display_name} stage closely`,
          priority: 'medium',
          reason: `${(worst.breach_rate * 100).toFixed(0)}% of candidates breaching SLA`,
        });
      }
    }

    // Action based on owner type breakdown
    const hmBreaches = summary.breach_by_owner_type['HM'] ?? 0;
    const recruiterBreaches = summary.breach_by_owner_type['RECRUITER'] ?? 0;

    if (hmBreaches > recruiterBreaches && hmBreaches > 5) {
      actions.push({
        action: 'Review HM feedback processes',
        priority: hmBreaches > 10 ? 'high' : 'medium',
        reason: `${hmBreaches} breaches attributed to Hiring Managers`,
      });
    } else if (recruiterBreaches > 5) {
      actions.push({
        action: 'Review recruiter screen scheduling',
        priority: recruiterBreaches > 10 ? 'high' : 'medium',
        reason: `${recruiterBreaches} breaches attributed to Recruiters`,
      });
    }

    // Action for specific reqs with most breaches
    if (summary.top_reqs.length > 3) {
      actions.push({
        action: `Focus on top ${Math.min(5, summary.top_reqs.length)} reqs with SLA breaches`,
        priority: 'medium',
        reason: `${summary.top_reqs.length} requisitions have active SLA breaches`,
      });
    }

    return actions.slice(0, 3); // Max 3 actions
  }

  private createBlockedExplanation(context: ExplainContext, blockedReasons: BlockedReason[]): Explanation {
    const dateRange = this.getDateRange(context);

    return {
      metricId: 'sla_attribution',
      metricLabel: 'SLA & Bottleneck Analysis',
      status: 'blocked',
      value: null,
      unit: 'hours',
      formula: 'Median dwell time per stage from snapshot diff events',
      dateRange,
      includedCount: 0,
      excludedCount: 0,
      exclusionReasons: [],
      blockedReasons,
      computedAt: new Date(),
    };
  }
}

export const slaAttributionProvider = new SlaAttributionProvider();
