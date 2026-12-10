/**
 * The role's health, beside its status in the header, when it is not
 * Active: stalled, zombie or at risk, by reqHealthService's rules at the
 * configured stalled threshold (the page assesses this one role over its own
 * candidates and events). The badge opens its rows in the shared drawer: the
 * candidates still in play, as Data health opens a req's health row, and for
 * an at-risk role every candidate ever on it (the count the rule reads). The
 * day counts carry their dates.
 */
import React from 'react';
import { format } from 'date-fns';
import type { Candidate, Requisition } from '../../../types/entities';
import { ReqHealthStatus, type DataHygieneExclusions, type ReqHealthAssessment } from '../../../types/dataHygieneTypes';
import type { EvidenceRequest } from '../../../types/evidence';
import { evidenceRowOf, evidenceSection, type EvidenceLookup } from '../../../services/evidenceRows';
import { hasLeftPipeline } from '../../../services/enrichment/selectors';
import { roleHealthHelp } from '../../../help/pageHelp/views';
import { Badge } from '../../common/controls';
import { REQ_HEALTH_BADGE } from '../on-track-plan/ReqSearchCombobox';
import { useEvidence } from '../evidence';

const day = (d: Date) => format(d, 'MMM d, yyyy');
const days = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'day' : 'days'}`;

/** The drawer the badge opens: the rule, the role's own facts with their dates, and the rows. */
export function roleHealthRequest({ req, assessment, candidates, lookup, settings }: {
  req: Requisition;
  assessment: ReqHealthAssessment;
  /** This role's candidates, every disposition. */
  candidates: Candidate[];
  lookup: EvidenceLookup;
  /** The settings the assessment ran with, so the rule the drawer states is the one applied. */
  settings: DataHygieneExclusions;
}): EvidenceRequest | null {
  if (assessment.status === ReqHealthStatus.ACTIVE) return null;
  const label = REQ_HEALTH_BADGE[assessment.status].label;
  const title = (req.req_title ?? '').trim() || 'This role';
  const open = assessment.daysOpen !== null && req.opened_at
    ? `Open ${days(assessment.daysOpen)}, since ${day(req.opened_at)}.`
    : 'Open date not recorded.';
  const quiet = assessment.lastActivityDate && assessment.daysSinceLastActivity !== null
    ? `Last candidate activity ${day(assessment.lastActivityDate)}, ${days(assessment.daysSinceLastActivity)} ago.`
    : 'No candidate activity recorded.';
  const inPlay = candidates
    .filter(c => !c.hired_at && !hasLeftPipeline(c))
    .map(c => evidenceRowOf(c, lookup, { at: c.current_stage_entered_at ?? null }));
  const sections = [evidenceSection('active', 'Candidates still in play', inPlay, 'In stage since')];
  if (assessment.status === ReqHealthStatus.AT_RISK) {
    sections.push(evidenceSection('ever', 'Every candidate on the role', candidates.map(c => evidenceRowOf(c, lookup, { at: c.applied_at ?? null })), 'Applied'));
  }
  return {
    title: `${title} · ${label}`,
    description: `${roleHealthHelp(settings)[assessment.status]} ${open} ${quiet}`,
    sections,
  };
}

export function RoleHealthBadge(props: Parameters<typeof roleHealthRequest>[0]) {
  const { openEvidence } = useEvidence();
  const { assessment } = props;
  if (assessment.status === ReqHealthStatus.ACTIVE) return null;
  const badge = REQ_HEALTH_BADGE[assessment.status];
  return (
    <button
      type="button"
      onClick={() => { const request = roleHealthRequest(props); if (request) openEvidence(request); }}
      aria-label={`Health: ${badge.label}. See why`}
      className="inline-flex min-h-[44px] items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0"
    >
      <Badge tone={badge.tone}>{badge.label}</Badge>
    </button>
  );
}

export default RoleHealthBadge;
