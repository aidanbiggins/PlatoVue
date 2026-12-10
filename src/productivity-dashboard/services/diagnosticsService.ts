// diagnosticsService — generates diagnostic findings from dashboard data.
// Extracted from DiagnoseTabV2.tsx for independent testability.

import type { Requisition, Candidate, HiringManagerFriction } from '../types';
import type { OverviewMetrics } from '../types/metrics';
import type {
  DataHygieneSummary,
  DateSequenceIssue,
  DateSequenceRuleId,
  DateSequenceSample,
  ReqHealthAssessment,
} from '../types/dataHygieneTypes';
import { DATE_SEQUENCE_SAMPLE_LIMIT, ReqHealthStatus } from '../types/dataHygieneTypes';
import { reqDisplayId } from './reqDisplay';

export type DiagnoseSubView =
  | 'overview'
  | 'recruiter'
  | 'activity'
  | 'hm-friction'
  | 'hiring-managers'
  | 'interviewers' | 'interview-calendar' | 'sourcers' | 'character-sheets'
  | 'bottlenecks'
  | 'quality'
  | 'offers'
  | 'source-mix'
  | 'velocity'
  | 'data-health';

export interface DiagnosticItem {
  id: string;
  category: 'critical' | 'warning' | 'info' | 'success';
  title: string;
  description: string;
  metric: string;
  value: string | number;
  benchmark?: string;
  recommendation: string;
  affectedItems: string[];
  linkTo?: DiagnoseSubView;
}

export function generateDiagnostics(
  overview: OverviewMetrics | null,
  requisitions: Requisition[],
  candidates: Candidate[],
  hmFriction: HiringManagerFriction[],
  hygieneSummary: DataHygieneSummary | null,
  reqAssessments: ReqHealthAssessment[]
): DiagnosticItem[] {
  const diagnostics: DiagnosticItem[] = [];

  // Data hygiene diagnostics from reqHealthService
  if (hygieneSummary) {
    // Zombie reqs (critical)
    if (hygieneSummary.zombieReqCount > 0) {
      const zombieReqs = reqAssessments.filter(r => r.status === ReqHealthStatus.ZOMBIE);
      const reqsMap = new Map(requisitions.map(r => [r.req_id, r]));
      diagnostics.push({
        id: 'zombie-reqs',
        category: 'critical',
        title: 'Zombie Requisitions Detected',
        description: `${hygieneSummary.zombieReqCount} requisitions have no candidate activity in 30+ days`,
        metric: 'Zombie Reqs',
        value: hygieneSummary.zombieReqCount,
        benchmark: 'Target: 0',
        recommendation: 'Review and either revive with fresh sourcing or close these stale requisitions',
        affectedItems: zombieReqs.slice(0, 3).map(a => reqsMap.get(a.reqId)?.req_title || a.reqId),
        linkTo: 'overview',
      });
    }

    // Stalled reqs (warning)
    if (hygieneSummary.stalledReqCount > 0) {
      const stalledReqs = reqAssessments.filter(r => r.status === ReqHealthStatus.STALLED);
      const reqsMap = new Map(requisitions.map(r => [r.req_id, r]));
      diagnostics.push({
        id: 'stalled-reqs',
        category: 'warning',
        title: 'Stalled Requisitions',
        description: `${hygieneSummary.stalledReqCount} requisitions have no activity in 14-30 days`,
        metric: 'Stalled Reqs',
        value: hygieneSummary.stalledReqCount,
        benchmark: 'Target: 0',
        recommendation: 'Schedule check-ins with recruiters to unblock these requisitions',
        affectedItems: stalledReqs.slice(0, 3).map(a => reqsMap.get(a.reqId)?.req_title || a.reqId),
        linkTo: 'bottlenecks',
      });
    }
  }

  // HM Friction diagnostics from the HiringManagerFriction array
  if (hmFriction && hmFriction.length > 0) {
    // Calculate average feedback latency across all HMs
    const hmsWithLatency = hmFriction.filter(hm => hm.feedbackLatencyMedian !== null);
    const avgLatencyHours = hmsWithLatency.length > 0
      ? hmsWithLatency.reduce((sum, hm) => sum + (hm.feedbackLatencyMedian || 0), 0) / hmsWithLatency.length
      : 0;
    const avgLatencyDays = avgLatencyHours / 24;

    // Find slow HMs (> 72 hours median feedback latency)
    const slowHMs = hmFriction.filter(hm =>
      hm.feedbackLatencyMedian !== null && hm.feedbackLatencyMedian > 72
    );

    if (slowHMs.length > 0) {
      const criticalHMs = slowHMs.filter(hm => (hm.feedbackLatencyMedian || 0) > 120); // > 5 days

      if (criticalHMs.length > 0) {
        diagnostics.push({
          id: 'hm-overdue',
          category: 'critical',
          title: 'HM Response Time Critical',
          description: `${criticalHMs.length} hiring managers have median feedback time over 5 days`,
          metric: 'Slow HMs',
          value: criticalHMs.length,
          benchmark: 'Target: 0',
          recommendation: 'Escalate to leadership and establish direct feedback workflows',
          affectedItems: criticalHMs.slice(0, 3).map(hm =>
            `${hm.hmName} (${((hm.feedbackLatencyMedian || 0) / 24).toFixed(1)}d)`
          ),
          linkTo: 'hm-friction',
        });
      } else {
        diagnostics.push({
          id: 'hm-slow',
          category: 'warning',
          title: 'HM Response Time Elevated',
          description: `${slowHMs.length} hiring managers have median feedback time over 3 days`,
          metric: 'Slow HMs',
          value: slowHMs.length,
          benchmark: 'Target: 0',
          recommendation: 'Schedule recurring feedback syncs with slow responders',
          affectedItems: slowHMs.slice(0, 3).map(hm =>
            `${hm.hmName} (${((hm.feedbackLatencyMedian || 0) / 24).toFixed(1)}d)`
          ),
          linkTo: 'hm-friction',
        });
      }
    }

    // Overall latency check
    if (avgLatencyDays > 3) {
      diagnostics.push({
        id: 'hm-latency',
        category: 'warning',
        title: 'Elevated Average HM Response Time',
        description: 'Overall hiring manager response time exceeds target',
        metric: 'Avg Response Time',
        value: `${avgLatencyDays.toFixed(1)} days`,
        benchmark: 'Target: < 3 days',
        recommendation: 'Implement SLA reminders or escalation workflows',
        affectedItems: [],
        linkTo: 'hm-friction',
      });
    }
  }

  // Recruiter capacity diagnostics
  if (overview?.recruiterSummaries) {
    const overloaded = overview.recruiterSummaries.filter(r => r.activeReqLoad > 15);
    if (overloaded.length > 0) {
      diagnostics.push({
        id: 'recruiter-overload',
        category: 'critical',
        title: 'Recruiter Capacity Overload',
        description: `${overloaded.length} recruiters are handling more than 15 open requisitions`,
        metric: 'Overloaded Recruiters',
        value: overloaded.length,
        benchmark: 'Target: 0',
        recommendation: 'Redistribute workload or bring on additional recruiting support',
        affectedItems: overloaded.slice(0, 3).map(r => `${r.recruiterName} (${r.activeReqLoad} reqs)`),
        linkTo: 'recruiter',
      });
    }
  }

  // Pipeline health diagnostics
  if (overview) {
    // Accept rate check
    const acceptRate = overview.totalOfferAcceptanceRate;
    // totalOfferAcceptanceRate is a ratio (0-1); present as % in UI.
    if (acceptRate !== null && acceptRate < 0.8) {
      diagnostics.push({
        id: 'accept-rate',
        category: acceptRate < 0.6 ? 'critical' : 'warning',
        title: 'Low Offer Accept Rate',
        description: 'Offer acceptance rate is below target threshold',
        metric: 'Accept Rate',
        value: `${Math.round(acceptRate * 100)}%`,
        benchmark: 'Target: > 80%',
        recommendation: 'Review compensation competitiveness and candidate experience',
        affectedItems: [],
        linkTo: 'quality',
      });
    } else if (acceptRate !== null && acceptRate >= 0.85) {
      diagnostics.push({
        id: 'accept-rate-good',
        category: 'success',
        title: 'Strong Offer Accept Rate',
        description: 'Offer acceptance rate exceeds target threshold',
        metric: 'Accept Rate',
        value: `${Math.round(acceptRate * 100)}%`,
        benchmark: 'Benchmark: 80%',
        recommendation: 'Continue current approach to offers and candidate experience',
        affectedItems: [],
        linkTo: 'quality',
      });
    }

    // TTF check
    const medianTTF = overview.medianTTF;
    if (medianTTF !== null && medianTTF > 45) {
      diagnostics.push({
        id: 'ttf-slow',
        category: medianTTF > 60 ? 'critical' : 'warning',
        title: 'Elevated Time-to-Fill',
        description: 'Median time-to-fill exceeds target threshold',
        metric: 'Median TTF',
        value: `${medianTTF.toFixed(0)} days`,
        benchmark: 'Target: < 45 days',
        recommendation: 'Identify bottleneck stages and implement process improvements',
        affectedItems: [],
        linkTo: 'velocity',
      });
    } else if (medianTTF !== null && medianTTF <= 35) {
      diagnostics.push({
        id: 'ttf-good',
        category: 'success',
        title: 'Excellent Time-to-Fill',
        description: 'Median time-to-fill is significantly below target',
        metric: 'Median TTF',
        value: `${medianTTF.toFixed(0)} days`,
        benchmark: 'Benchmark: 45 days',
        recommendation: 'Document and share best practices across the team',
        affectedItems: [],
        linkTo: 'velocity',
      });
    }
  }

  // Source mix diagnostics
  if (candidates.length > 0) {
    const sourceBreakdown = candidates.reduce((acc, c) => {
      const src = c.source || 'Unknown';
      acc[src] = (acc[src] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);

    const referralCount = sourceBreakdown['Referral'] || sourceBreakdown['Employee Referral'] || 0;
    const referralPct = (referralCount / candidates.length) * 100;

    if (referralPct > 25) {
      diagnostics.push({
        id: 'referrals-strong',
        category: 'success',
        title: 'Strong Referral Pipeline',
        description: 'Employee referrals are contributing significantly to the pipeline',
        metric: 'Referral %',
        value: `${referralPct.toFixed(0)}%`,
        benchmark: 'Benchmark: 20%',
        recommendation: 'Consider expanding referral bonus program to capitalize on this channel',
        affectedItems: [],
        linkTo: 'source-mix',
      });
    } else if (referralPct < 10 && candidates.length > 50) {
      diagnostics.push({
        id: 'referrals-low',
        category: 'info',
        title: 'Low Referral Volume',
        description: 'Employee referrals are underrepresented in the pipeline',
        metric: 'Referral %',
        value: `${referralPct.toFixed(0)}%`,
        benchmark: 'Target: > 15%',
        recommendation: 'Review and promote referral program to increase employee participation',
        affectedItems: [],
        linkTo: 'source-mix',
      });
    }
  }

  return diagnostics;
}

// ===== DATE SEQUENCE ISSUES =====

interface DateSequenceRuleSpec {
  ruleId: DateSequenceRuleId;
  label: string;
  effect: string;
}

/**
 * Rule order is the display order. `effect` states what the broken pair does to
 * metrics today: "Excluded from …" where the calculation already drops the
 * record, "Distorts …" where it does not.
 */
const DATE_SEQUENCE_RULES: DateSequenceRuleSpec[] = [
  {
    ruleId: 'OFFER_BEFORE_APPLIED',
    label: 'Offer extended before application',
    effect: 'Excluded from time-to-offer',
  },
  {
    ruleId: 'HIRE_BEFORE_APPLIED',
    label: 'Hired before application',
    effect: 'Distorts time-to-hire',
  },
  {
    ruleId: 'HIRE_BEFORE_REQ_OPENED',
    label: 'Hired before the requisition opened',
    effect: 'Excluded from time-to-fill',
  },
  {
    ruleId: 'EXIT_BEFORE_APPLIED',
    label: 'Rejection or withdrawal before application',
    effect: 'Distorts pipeline exit timing',
  },
  {
    ruleId: 'OFFER_ACCEPTED_BEFORE_EXTENDED',
    label: 'Offer accepted before it was extended',
    effect: 'Distorts offer-to-accept timing',
  },
  {
    ruleId: 'REQ_CLOSED_BEFORE_OPENED',
    label: 'Requisition closed before it opened',
    effect: 'Distorts days open',
  },
];

/** Milliseconds for a Date the source actually supplied, else null. Never invents one. */
function sequenceTime(value: Date | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

/**
 * Count records whose source timestamps contradict each other (an offer dated
 * before the application, a hire dated before the req opened, …).
 *
 * Per rule: how many records could be checked (both timestamps present), how
 * many broke the rule, and up to 25 identifiers so a user can go fix them.
 * `count` is null when nothing could be evaluated — the UI shows "—" rather
 * than a zero that would read as "clean".
 *
 * Samples carry a requisition label and a candidate id only. No names.
 */
export function detectDateSequenceIssues(
  requisitions: Requisition[],
  candidates: Candidate[]
): DateSequenceIssue[] {
  const acc = new Map<DateSequenceRuleId, { evaluated: number; violations: number; samples: DateSequenceSample[] }>();
  DATE_SEQUENCE_RULES.forEach(rule => acc.set(rule.ruleId, { evaluated: 0, violations: 0, samples: [] }));

  const reqById = new Map(requisitions.map(r => [r.req_id, r]));

  const record = (
    ruleId: DateSequenceRuleId,
    evaluable: boolean,
    violated: boolean,
    sample: () => DateSequenceSample
  ): void => {
    if (!evaluable) return;
    const entry = acc.get(ruleId);
    if (!entry) return;
    entry.evaluated += 1;
    if (!violated) return;
    entry.violations += 1;
    if (entry.samples.length < DATE_SEQUENCE_SAMPLE_LIMIT) entry.samples.push(sample());
  };

  for (const c of candidates) {
    const req = reqById.get(c.req_id);
    const reqLabel = req ? reqDisplayId(req) : c.req_id;
    const sample = (): DateSequenceSample => ({ reqLabel, candidateId: c.candidate_id });

    const applied = sequenceTime(c.applied_at);
    const hired = sequenceTime(c.hired_at);
    const offered = sequenceTime(c.offer_extended_at);
    const accepted = sequenceTime(c.offer_accepted_at);
    const rejected = sequenceTime(c.rejected_at);
    const withdrawn = sequenceTime(c.withdrawn_at);
    const reqOpened = sequenceTime(req?.opened_at);

    record('OFFER_BEFORE_APPLIED', applied !== null && offered !== null, offered! < applied!, sample);
    record('HIRE_BEFORE_APPLIED', applied !== null && hired !== null, hired! < applied!, sample);
    record('HIRE_BEFORE_REQ_OPENED', reqOpened !== null && hired !== null, hired! < reqOpened!, sample);
    record(
      'EXIT_BEFORE_APPLIED',
      applied !== null && (rejected !== null || withdrawn !== null),
      (rejected !== null && rejected < applied!) || (withdrawn !== null && withdrawn < applied!),
      sample
    );
    record('OFFER_ACCEPTED_BEFORE_EXTENDED', offered !== null && accepted !== null, accepted! < offered!, sample);
  }

  for (const req of requisitions) {
    const opened = sequenceTime(req.opened_at);
    const closed = sequenceTime(req.closed_at);
    record(
      'REQ_CLOSED_BEFORE_OPENED',
      opened !== null && closed !== null,
      closed! < opened!,
      () => ({ reqLabel: reqDisplayId(req), candidateId: null })
    );
  }

  return DATE_SEQUENCE_RULES.map(rule => {
    const entry = acc.get(rule.ruleId)!;
    return {
      ruleId: rule.ruleId,
      label: rule.label,
      effect: rule.effect,
      evaluated: entry.evaluated,
      count: entry.evaluated === 0 ? null : entry.violations,
      samples: entry.samples,
    };
  });
}
