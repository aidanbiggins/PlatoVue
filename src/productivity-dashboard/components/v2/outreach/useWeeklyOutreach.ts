/**
 * useWeeklyOutreach — last week's Juicebox outreach for the Command Center's
 * two weekly reports, and the rows behind each report's line.
 *
 * Each report is keyed by what it says. The hiring update prints replies so
 * far, so it follows every change in the facts; the TA brief prints only
 * put into outreach, its comparison and the agents' share, so it is keyed on
 * its own block (execBriefOutreachOf) alone. A reply landing, or a status
 * re-check that changes nothing, never rebuilds the brief, which would drop
 * its AI narration.
 */
import { useMemo } from 'react';
import { execBriefOutreachOf } from '../../../services/execReportService';
import { outreachEvidence, outreachEvidenceSection, outreachRowsAsOf } from '../../../services/evidenceRows';
import { OUTREACH_LABELS, weekLabel } from '../../../services/outreachService';
import {
  weeklyOutreachFacts,
  type OutreachReadTimes,
  type WeeklyOutreachFacts,
  type WeeklyOutreachReport,
} from '../../../services/weeklyOutreachLine';
import type { EvidenceRequest, EvidenceSectionSpec } from '../../../types/evidence';
import type { ExecBriefOutreach } from '../../../types/execReportTypes';
import type { OutreachSummary } from '../../../types/outreach';

export interface WeeklyOutreach {
  /** Everything the hiring update's line says. */
  facts: WeeklyOutreachFacts | null;
  /** The brief's block; the same object until the brief's own numbers or line change. */
  brief: ExecBriefOutreach | null;
}

/**
 * Last week's outreach from a summary over WEEKLY_OUTREACH_WINDOW and the
 * read times of its snapshot. `off` (demo data) gives none: none of it would
 * be real.
 */
export function useWeeklyOutreach(
  summary: OutreachSummary,
  read: OutreachReadTimes | null,
  { off, isAdmin }: { off: boolean; isAdmin: boolean },
): WeeklyOutreach {
  const factsJson = off ? 'null' : JSON.stringify(weeklyOutreachFacts(summary, read, { isAdmin }));
  const facts = useMemo<WeeklyOutreachFacts | null>(() => JSON.parse(factsJson), [factsJson]);
  const briefJson = JSON.stringify(execBriefOutreachOf(facts));
  const brief = useMemo<ExecBriefOutreach | null>(() => JSON.parse(briefJson), [briefJson]);
  return { facts, brief };
}

/**
 * The drawer behind a report's outreach line: one request, one section per
 * number the sentence says, each adding up to that number from last week's
 * Juicebox rows. The hiring update says put into outreach, replied and
 * positive (when anyone replied) and the agents' count; the brief says put
 * into outreach and the agents' share. Null unless the line is there.
 */
export function weeklyOutreachEvidence(
  summary: OutreachSummary,
  facts: WeeklyOutreachFacts | null,
  report: WeeklyOutreachReport,
): EvidenceRequest | null {
  if (facts?.state !== 'ok' || !facts.weekOf || facts.contacted === null) return null;
  const week = summary.weeks.find(w => w.weekStart === facts.weekOf);
  if (!week?.counts) return null;
  const { rowIds } = week.counts;
  const title = `Outreach · week of ${weekLabel(facts.weekOf)}`;
  const sections: EvidenceSectionSpec[] = [
    outreachEvidenceSection('outreach-contacted', OUTREACH_LABELS.contacted, rowIds, summary, 'contacted'),
  ];
  if (report === 'update' && facts.contacted > 0 && (facts.repliedSoFar ?? 0) > 0) {
    sections.push(
      outreachEvidenceSection('outreach-replied', OUTREACH_LABELS.replied, rowIds, summary, 'replied'),
      outreachEvidenceSection('outreach-positive', OUTREACH_LABELS.interested, rowIds, summary, 'interested'),
    );
  }
  if (facts.contacted > 0) {
    sections.push(outreachEvidenceSection('outreach-agent-auto', OUTREACH_LABELS.agentAuto, rowIds, summary, 'contacted', { enrolledBy: 'agent_auto' }));
  }
  const asOf = outreachRowsAsOf(summary, facts.weekOf);
  return {
    // The shared request's eyebrow and closing note; the sections are the line's own.
    ...outreachEvidence(summary, { measure: 'contacted', weekStart: facts.weekOf, title }),
    description: `Juicebox weekly rows behind each number in the line, week of ${weekLabel(facts.weekOf)} (UTC)${asOf}.`,
    sections,
  };
}
