// "So What?" Response Validation
// Validates CopilotResponse JSON against schema and fact pack citations

import {
  CopilotResponse,
  CopilotResult,
  EvidenceRef,
  SoWhatInsight,
  PageFactPack,
} from '../types/soWhatTypes';
import { weekLabel } from './outreachService';

// ─────────────────────────────────────────────────────────────
// JSON Parsing
// ─────────────────────────────────────────────────────────────

/**
 * Extract JSON from AI response text.
 * Handles raw JSON, markdown code blocks, and partial responses.
 */
export function parseCopilotJSON(responseText: string): CopilotResponse | null {
  if (!responseText || responseText.trim().length === 0) return null;

  let text = responseText.trim();

  // Strip markdown code blocks
  const codeBlockMatch = text.match(/```(?:json)?\s*\n?([\s\S]*?)\n?\s*```/);
  if (codeBlockMatch) {
    text = codeBlockMatch[1].trim();
  }

  try {
    const parsed = JSON.parse(text);
    return parsed as CopilotResponse;
  } catch {
    return null;
  }
}

// ─────────────────────────────────────────────────────────────
// Schema Validation
// ─────────────────────────────────────────────────────────────

function isValidSeverity(s: unknown): s is 'critical' | 'notable' | 'positive' {
  return s === 'critical' || s === 'notable' || s === 'positive';
}

function isValidEvidence(e: unknown): e is EvidenceRef {
  if (!e || typeof e !== 'object') return false;
  const obj = e as Record<string, unknown>;
  return (
    typeof obj.ref === 'string' &&
    typeof obj.key_path === 'string' &&
    typeof obj.label === 'string'
  );
}

function isValidInsight(i: unknown): i is SoWhatInsight {
  if (!i || typeof i !== 'object') return false;
  const obj = i as Record<string, unknown>;
  return (
    typeof obj.headline === 'string' &&
    obj.headline.length > 0 &&
    typeof obj.detail === 'string' &&
    isValidSeverity(obj.severity) &&
    Array.isArray(obj.evidence) &&
    obj.evidence.every(isValidEvidence)
  );
}

export interface ValidationError {
  field: string;
  message: string;
}

/**
 * Validate a parsed CopilotResponse against the schema.
 * Returns errors if the response is malformed.
 */
export function validateCopilotResponseSchema(
  response: CopilotResponse
): ValidationError[] {
  const errors: ValidationError[] = [];

  if (!response || typeof response !== 'object') {
    errors.push({ field: 'root', message: 'Response is not an object' });
    return errors;
  }

  if (typeof response.summary !== 'string' || response.summary.length === 0) {
    errors.push({ field: 'summary', message: 'Missing or empty summary' });
  }

  if (!Array.isArray(response.insights) || response.insights.length === 0) {
    errors.push({ field: 'insights', message: 'Missing or empty insights array' });
  } else {
    response.insights.forEach((insight, i) => {
      if (!isValidInsight(insight)) {
        errors.push({ field: `insights[${i}]`, message: 'Invalid insight structure' });
      }
    });
  }

  if (typeof response.model_used !== 'string') {
    errors.push({ field: 'model_used', message: 'Missing model_used' });
  }

  if (typeof response.generated_at !== 'string') {
    errors.push({ field: 'generated_at', message: 'Missing generated_at' });
  }

  return errors;
}

// ─────────────────────────────────────────────────────────────
// Citation Validation
// ─────────────────────────────────────────────────────────────

/**
 * Resolve a dot-notation key path against an object.
 * Supports bracket notation for arrays: "items[0].name"
 */
export function resolveKeyPath(obj: unknown, path: string): unknown {
  if (!obj || !path) return undefined;

  const segments = path.replace(/\[(\d+)\]/g, '.$1').split('.');
  let current: unknown = obj;

  for (const seg of segments) {
    if (current === null || current === undefined) return undefined;
    if (typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[seg];
  }

  return current;
}

/**
 * Check that all evidence citations point to valid key paths in the fact pack.
 */
export function validateCitations(
  response: CopilotResponse,
  factPack: PageFactPack
): ValidationError[] {
  const errors: ValidationError[] = [];

  for (const insight of response.insights) {
    for (const evidence of insight.evidence) {
      const resolved = resolveKeyPath(factPack.data, evidence.key_path);
      if (resolved === undefined) {
        errors.push({
          field: `citation.${evidence.ref}`,
          message: `Key path "${evidence.key_path}" not found in fact pack`,
        });
      }
    }
  }

  return errors;
}

// ─────────────────────────────────────────────────────────────
// Deterministic Fallback
// ─────────────────────────────────────────────────────────────

/**
 * The headline of the catch-all "this page has KPIs and nothing else to say"
 * insight. It is a label, not a finding, so callers that can render the numbers
 * themselves (the assistant's page fallback) recognise it by this constant and
 * show tiles instead of reading a list of numbers out as prose.
 */
export const PAGE_KPI_INSIGHT_HEADLINE = 'Key numbers on this page';

/**
 * The headline of the last-resort insight, when nothing on the page produced
 * one. It is not a finding either: the assistant recognises it and says
 * plainly that the built-in read has nothing to add.
 */
export const PAGE_NO_FINDINGS_HEADLINE = 'Data loaded';

/**
 * Build a deterministic CopilotResponse from fact pack data.
 * Used when AI is unavailable or validation fails.
 */
export function buildDeterministicFallback(
  factPack: PageFactPack
): CopilotResponse {
  const data = factPack.data as Record<string, unknown>;
  const insights: SoWhatInsight[] = [];

  // Try to extract on_track info
  const onTrack = data?.on_track as Record<string, unknown> | undefined;
  if (onTrack) {
    const verdict = onTrack.verdict as string | undefined;
    const kpis = onTrack.kpis as Array<Record<string, unknown>> | undefined;

    if (kpis && Array.isArray(kpis)) {
      const redKpis = kpis.filter(k => k.status === 'red');
      if (redKpis.length > 0) {
        insights.push({
          headline: `${redKpis.length} KPI${redKpis.length > 1 ? 's' : ''} below target`,
          detail: redKpis.map(k => `${k.label}: ${k.value} ${k.unit} (target: ${k.target})`).join('. '),
          severity: 'critical',
          evidence: redKpis.slice(0, 3).map((k, i) => ({
            ref: `[${i + 1}]`,
            key_path: `on_track.kpis[${kpis.indexOf(k)}]`,
            label: String(k.label),
            value: k.value as number,
          })),
        });
      }
    }

    if (verdict) {
      insights.push({
        headline: `Overall status: ${verdict}`,
        detail: 'Based on KPI performance against targets.',
        severity: verdict === 'ON_TRACK' ? 'positive' : 'notable',
        evidence: [{
          ref: `[${insights.length + 1}]`,
          key_path: 'on_track.verdict',
          label: 'Overall verdict',
          value: verdict,
        }],
      });
    }
  }

  // Try to extract risk info
  const risk = data?.risk as Record<string, unknown> | undefined;
  if (risk) {
    const totalAtRisk = risk.total_at_risk as number | undefined;
    if (totalAtRisk && totalAtRisk > 0) {
      insights.push({
        headline: `${totalAtRisk} requisition${totalAtRisk > 1 ? 's' : ''} at risk`,
        detail: 'These roles have risk factors that may delay hiring.',
        severity: 'critical',
        evidence: [{
          ref: `[${insights.length + 1}]`,
          key_path: 'risk.total_at_risk',
          label: 'At-risk requisitions',
          value: totalAtRisk,
        }],
      });
    }
  }

  // Try to extract attention items
  const attention = data?.attention as Record<string, unknown> | undefined;
  if (attention) {
    const items = attention.items as Array<Record<string, unknown>> | undefined;
    if (items && items.length > 0) {
      insights.push({
        headline: `${items.length} item${items.length > 1 ? 's' : ''} need attention`,
        detail: items.slice(0, 3).map(a => String(a.headline || a.title || 'Action needed')).join('. '),
        severity: 'notable',
        evidence: [{
          ref: `[${insights.length + 1}]`,
          key_path: 'attention.items',
          label: 'Attention items',
          value: items.length,
        }],
      });
    }
  }

  // Diagnose page: extract diagnostics, health score, hygiene data
  const diagnostics = data?.diagnostics as Array<Record<string, unknown>> | undefined;
  if (diagnostics && diagnostics.length > 0) {
    const critical = diagnostics.filter(d => d.category === 'critical');
    const warnings = diagnostics.filter(d => d.category === 'warning');

    if (critical.length > 0) {
      insights.push({
        headline: `${critical.length} critical issue${critical.length > 1 ? 's' : ''} found`,
        detail: critical.slice(0, 3).map(d => String(d.title)).join('. '),
        severity: 'critical',
        evidence: critical.slice(0, 3).map((d, i) => ({
          ref: `[${insights.length + i + 1}]`,
          key_path: `diagnostics[${diagnostics.indexOf(d)}]`,
          label: String(d.title),
          value: d.value as string | number,
        })),
      });
    }

    if (warnings.length > 0) {
      insights.push({
        headline: `${warnings.length} warning${warnings.length > 1 ? 's' : ''} to review`,
        detail: warnings.slice(0, 3).map(d => String(d.title)).join('. '),
        severity: 'notable',
        evidence: warnings.slice(0, 2).map((d, i) => ({
          ref: `[${insights.length + i + 1}]`,
          key_path: `diagnostics[${diagnostics.indexOf(d)}]`,
          label: String(d.title),
          value: d.value as string | number,
        })),
      });
    }
  }

  const healthScore = data?.health_score as number | undefined;
  if (healthScore != null) {
    insights.push({
      headline: `Health score: ${healthScore}/100`,
      detail: healthScore >= 70 ? 'Overall data health is good.' : 'Data health needs attention — review diagnostics.',
      severity: healthScore >= 70 ? 'positive' : healthScore >= 40 ? 'notable' : 'critical',
      evidence: [{
        ref: `[${insights.length + 1}]`,
        key_path: 'health_score',
        label: 'Health score',
        value: healthScore,
      }],
    });
  }

  const hygiene = data?.hygiene as Record<string, unknown> | undefined;
  if (hygiene) {
    const zombies = hygiene.zombie_reqs as number | undefined;
    if (zombies && zombies > 0) {
      insights.push({
        headline: `${zombies} zombie requisition${zombies > 1 ? 's' : ''}`,
        detail: 'Requisitions with no candidate activity in 30+ days. Review and close or revive.',
        severity: 'critical',
        evidence: [{
          ref: `[${insights.length + 1}]`,
          key_path: 'hygiene.zombie_reqs',
          label: 'Zombie requisitions',
          value: zombies,
        }],
      });
    }
  }

  // Critical pipeline-health alerts (Overview): the attention strip's alerts,
  // with the pages they are worked on.
  const criticalAlerts = data?.critical_alerts;
  if (Array.isArray(criticalAlerts) && criticalAlerts.length > 0) {
    const alerts = criticalAlerts.filter(
      (a): a is Record<string, unknown> => !!a && typeof a === 'object'
    );
    const n = alerts.length;
    if (n > 0) {
      const links: Array<{ label: string; tab: string }> = [];
      for (const a of alerts) {
        const label = typeof a.link_label === 'string' ? a.link_label : '';
        const tab = typeof a.link_tab === 'string' ? a.link_tab : '';
        if (label && tab && !links.some(l => l.tab === tab)) links.push({ label, tab });
      }
      const messages = alerts
        .map(a => (typeof a.message === 'string' ? a.message.trim().replace(/\.$/, '') : ''))
        .filter(Boolean)
        .slice(0, 3);
      insights.push({
        headline: `${n} critical ${n === 1 ? 'alert' : 'alerts'} from pipeline health`,
        detail: messages.length ? `${messages.join('. ')}.` : '',
        severity: 'critical',
        evidence: [{
          ref: `[${insights.length + 1}]`,
          key_path: 'critical_alert_count',
          label: 'Critical alerts',
          value: n,
        }],
        suggested_action: `Clear the ${n} critical pipeline ${n === 1 ? 'alert' : 'alerts'}`,
        ...(links.length ? { links } : {}),
      });
    }
  }

  // Generic KPIs object (used by Overview, Recruiter, HM Friction, etc.)
  // Rates are fractions in the pack; show them as percentages, and never
  // print floating-point noise (162.79999999999995).
  const formatFallbackNumber = (key: string, value: number): string => {
    if (/rate|pct|percent|share|ratio/i.test(key) && value >= 0 && value <= 1) return `${Math.round(value * 100)}%`;
    return Number.isInteger(value) ? value.toLocaleString() : (Math.round(value * 10) / 10).toLocaleString();
  };
  const kpis = data?.kpis as Record<string, unknown> | undefined;
  if (kpis && insights.length === 0) {
    const entries = Object.entries(kpis).filter(([, v]) => v != null && typeof v === 'number');
    if (entries.length > 0) {
      insights.push({
        headline: PAGE_KPI_INSIGHT_HEADLINE,
        detail: entries.slice(0, 4).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${formatFallbackNumber(k, v as number)}`).join(', '),
        severity: 'positive',
        evidence: entries.slice(0, 3).map(([k, v], i) => ({
          ref: `[${insights.length + i + 1}]`,
          key_path: `kpis.${k}`,
          label: k.replace(/_/g, ' '),
          value: v as number,
        })),
      });
    }
  }

  // Req health breakdown (Data Health page)
  const reqHealth = data?.req_health as Record<string, number> | undefined;
  if (reqHealth) {
    const zombie = reqHealth.zombie ?? 0;
    const stalled = reqHealth.stalled ?? 0;
    if (zombie + stalled > 0) {
      insights.push({
        headline: `${zombie + stalled} requisition${zombie + stalled > 1 ? 's' : ''} need attention`,
        detail: `${zombie} zombie and ${stalled} stalled. These inflate metrics and hide real pipeline health.`,
        severity: zombie > 0 ? 'critical' : 'notable',
        evidence: [{
          ref: `[${insights.length + 1}]`,
          key_path: 'req_health',
          label: 'Req health breakdown',
          value: `${zombie} zombie, ${stalled} stalled`,
        }],
      });
    }
  }

  // Team summary (Capacity page)
  const teamSummary = data?.team_summary as Record<string, unknown> | undefined;
  if (teamSummary) {
    const overloaded = teamSummary.overloaded_count as number | undefined;
    const utilization = teamSummary.avg_utilization as number | undefined;
    if (overloaded != null && overloaded > 0) {
      insights.push({
        headline: `${overloaded} recruiter${overloaded > 1 ? 's' : ''} overloaded`,
        detail: utilization != null
          ? `Team averaging ${Math.round(utilization * 100)}% utilization. Overloaded recruiters risk quality drops.`
          : 'Consider rebalancing workloads to maintain quality.',
        severity: 'notable',
        evidence: [{
          ref: `[${insights.length + 1}]`,
          key_path: 'team_summary.overloaded_count',
          label: 'Overloaded recruiters',
          value: overloaded,
        }],
      });
    }
  }

  // Interviewer load: over budget, scorecards to chase, slow scorecards.
  const load = data?.org as Record<string, unknown> | undefined;
  const chase = data?.scorecards_to_chase as Record<string, unknown> | undefined;
  if (factPack.page_id === 'diagnose-interviewers' && load) {
    const over = load.over_budget_this_week as number | undefined;
    if (over != null && over > 0) {
      insights.push({
        headline: `${over} interviewer${over > 1 ? 's' : ''} booked past budget this week`,
        detail: 'Route this week\'s interviews to the alternates listed under each name before the panels slip.',
        severity: 'critical',
        evidence: [{ ref: `[${insights.length + 1}]`, key_path: 'org.over_budget_this_week', label: 'Over budget this week', value: over }],
      });
    }
    const past72 = chase?.past_72h as number | undefined;
    const total = chase?.total as number | undefined;
    if (total != null && total > 0) {
      insights.push({
        headline: `${total} scorecard${total > 1 ? 's' : ''} overdue${past72 ? `, ${past72} past 72 hours` : ''}`,
        detail: 'Every overdue scorecard is a decision the hiring manager cannot make yet. Chase the top owers first.',
        severity: past72 ? 'critical' : 'notable',
        evidence: [{ ref: `[${insights.length + 1}]`, key_path: 'scorecards_to_chase.total', label: 'Scorecards to chase', value: total }],
      });
    }
    const latency = load.scorecard_latency_median_hours as number | null | undefined;
    if (latency != null && latency > 48) {
      insights.push({
        headline: `Scorecards take ${Math.round(latency)} hours on average`,
        detail: 'Past 48 hours, feedback stops shaping the next round. Under 4 hours is the target.',
        severity: 'notable',
        evidence: [{ ref: `[${insights.length + 1}]`, key_path: 'org.scorecard_latency_median_hours', label: 'Median scorecard latency (hours)', value: latency }],
      });
    }
    const share = load.top_10pct_share_pct as number | null | undefined;
    if (share != null && share >= 50) {
      insights.push({
        headline: `The busiest tenth of interviewers sit ${share}% of interviews`,
        detail: 'That is a fragility problem, not a load problem: a few absences stall the panels.',
        severity: 'notable',
        evidence: [{ ref: `[${insights.length + 1}]`, key_path: 'org.top_10pct_share_pct', label: 'Top-10% share', value: share }],
      });
    }
  }

  // Sourcers: uncovered reqs, sourced vs inbound yield, adds waiting for a screen.
  if (factPack.page_id === 'diagnose-sourcers' && load) {
    // Uncovered: no sourced add (credited to someone, on a sourcing channel). They may still hold inbound applicants (credited or not), referrals and applications on a sourcing channel that name no one.
    const uncovered = load.open_reqs_no_application_credited_to_a_sourcer as number | undefined;
    const openReqs = load.open_reqs as number | undefined;
    if (uncovered != null && uncovered > 0) {
      insights.push({
        headline: `${uncovered} of ${openReqs ?? '?'} open reqs had no sourced add in the window`,
        detail: 'Decide which of them a sourcer should be on.',
        severity: 'notable',
        evidence: [{ ref: `[${insights.length + 1}]`, key_path: 'org.open_reqs_no_application_credited_to_a_sourcer', label: 'Open reqs with no sourced add', value: uncovered }],
      });
    }
    const sourced = data?.sourced_funnel as Record<string, unknown> | undefined;
    const inbound = data?.inbound_funnel_same_reqs as Record<string, unknown> | undefined;
    const sy = sourced?.yield_pct as number | null | undefined;
    const iy = inbound?.yield_pct as number | null | undefined;
    if (sy != null && iy != null) {
      const better = sy > iy;
      insights.push({
        headline: better ? `Sourced candidates convert at ${sy}% against ${iy}% inbound` : `Sourced candidates convert no better than inbound (${sy}% vs ${iy}%)`,
        detail: better ? 'Sourcing is earning its keep on these reqs.' : 'On these reqs, sourcing is not beating the inbound flow. Point sourcers at reqs where inbound is thin.',
        severity: better ? 'positive' : 'notable',
        evidence: [
          { ref: `[${insights.length + 1}]`, key_path: 'sourced_funnel.yield_pct', label: 'Sourced yield', value: sy },
          { ref: `[${insights.length + 2}]`, key_path: 'inbound_funnel_same_reqs.yield_pct', label: 'Inbound yield', value: iy },
        ],
      });
    }
    const sourcers = data?.sourcers as Array<Record<string, unknown>> | undefined;
    const waiting = sourcers?.reduce((n, x) => n + ((x.waiting_for_a_screen as number) || 0), 0) ?? 0;
    if (waiting > 0) {
      insights.push({
        headline: `${waiting} sourced candidate${waiting > 1 ? 's' : ''} still waiting for a recruiter screen`,
        detail: 'Sourced people who sit unscreened were found for nothing. That wait is on the recruiter, not the sourcer.',
        severity: 'notable',
        evidence: [{ ref: `[${insights.length + 1}]`, key_path: 'sourcers[0].waiting_for_a_screen', label: 'Waiting for a screen (top sourcer)', value: (sourcers?.[0]?.waiting_for_a_screen as number) ?? 0 }],
      });
    }
    // Juicebox outreach, when the view shows it: how much agents put in with no one approving.
    const outreach = data?.outreach as Record<string, unknown> | undefined;
    const outreachTotals = outreach?.totals as Record<string, unknown> | null | undefined;
    const byEnrolledBy = outreach?.by_enrolled_by as Record<string, unknown> | null | undefined;
    const outreachWeeks = outreach?.weeks as Record<string, unknown> | undefined;
    const contacted = outreachTotals?.put_into_outreach as number | undefined;
    const agentAuto = byEnrolledBy?.by_an_agent_no_one_approving as number | undefined;
    const agentShare = byEnrolledBy?.no_one_approving_share_pct as number | null | undefined;
    if (contacted != null && contacted > 0 && agentAuto != null && agentAuto > 0 && agentShare != null) {
      const first = outreachWeeks?.first_week as string | null | undefined;
      const last = outreachWeeks?.last_week as string | null | undefined;
      const span = first && last ? (first === last ? `The week of ${weekLabel(first)} (UTC). ` : `Weeks of ${weekLabel(first)} – ${weekLabel(last)} (UTC). `) : '';
      insights.push({
        headline: `Agents put ${agentAuto.toLocaleString()} of ${contacted.toLocaleString()} people (${agentShare}%) into outreach with no one approving`,
        detail: `${span}Juicebox counts these for the owner of the agent's project; the counts are not linked to Greenhouse candidates.`,
        severity: 'notable',
        evidence: [
          { ref: `[${insights.length + 1}]`, key_path: 'outreach.by_enrolled_by.by_an_agent_no_one_approving', label: 'By agents, no one approving', value: agentAuto },
          { ref: `[${insights.length + 2}]`, key_path: 'outreach.totals.put_into_outreach', label: 'Put into outreach', value: contacted },
        ],
      });
    }
  }

  // Ensure at least one insight
  if (insights.length === 0) {
    insights.push({
      headline: PAGE_NO_FINDINGS_HEADLINE,
      detail: `Showing data for ${factPack.page_label}. Add an AI key in Settings to get detailed analysis.`,
      severity: 'positive',
      evidence: [],
    });
  }

  return {
    summary: insights[0]?.headline || `${factPack.page_label} summary`,
    insights,
    model_used: 'deterministic',
    generated_at: new Date().toISOString(),
  };
}

// ─────────────────────────────────────────────────────────────
// Full Validation Pipeline
// ─────────────────────────────────────────────────────────────

/**
 * Validate a CopilotResponse against both schema and fact pack.
 * Returns a CopilotResult with either the validated response or a fallback.
 */
export function validateCopilotResponse(
  parsed: CopilotResponse | null,
  factPack: PageFactPack
): CopilotResult {
  if (!parsed) {
    return {
      success: false,
      error: 'Failed to parse AI response as JSON',
      used_fallback: true,
      response: buildDeterministicFallback(factPack),
      debug_trace: 'parse_failure',
    };
  }

  const schemaErrors = validateCopilotResponseSchema(parsed);
  if (schemaErrors.length > 0) {
    return {
      success: false,
      error: 'AI response did not match expected format',
      used_fallback: true,
      response: buildDeterministicFallback(factPack),
      debug_trace: `schema_errors: ${schemaErrors.map(e => `${e.field}: ${e.message}`).join('; ')}`,
    };
  }

  const citationErrors = validateCitations(parsed, factPack);
  if (citationErrors.length > 0) {
    // Citation errors are less severe — strip bad citations but keep the response
    const cleanedInsights = parsed.insights.map(insight => ({
      ...insight,
      evidence: insight.evidence.filter(ev => {
        const resolved = resolveKeyPath(factPack.data, ev.key_path);
        return resolved !== undefined;
      }),
    }));

    return {
      success: true,
      response: { ...parsed, insights: cleanedInsights },
      used_fallback: false,
      debug_trace: `citation_errors_stripped: ${citationErrors.length}`,
    };
  }

  return {
    success: true,
    response: parsed,
    used_fallback: false,
  };
}
