/**
 * WeekEvidenceDrawer — the Weekly Funnel Activity chart's drill-down: the
 * shared EvidenceDrawer with the week's wording. Rows come from
 * `collectWeekEvidence`, which reuses the predicates `calculateWeeklyTrends`
 * counts with, so a section's row count equals the number the chart plotted.
 */
import React from 'react';
import { EvidenceDrawer } from '../evidence/EvidenceDrawer';
import type { EvidenceSectionSpec } from '../../../types/evidence';

export type { EvidenceShape } from '../../../types/evidence';
export type WeekEvidenceSectionSpec = EvidenceSectionSpec;

interface WeekEvidenceDrawerProps {
  open?: boolean;
  title: string;
  sections: WeekEvidenceSectionSpec[];
  /** Why a visible series has no section (its count is unknown). */
  extraNote?: string;
  onClose: () => void;
}

export function WeekEvidenceDrawer({ open, title, sections, extraNote, onClose }: WeekEvidenceDrawerProps) {
  return (
    <EvidenceDrawer
      open={open}
      title={title}
      subtitle="Weekly activity"
      description="The people and requisitions behind your chart. Choose a total to jump to its evidence."
      sections={sections}
      note={`Only dated activity is included. Withdrawals and declined offers without a recorded date are not assigned to a week.${extraNote ? ` ${extraNote}` : ''}`}
      onClose={onClose}
    />
  );
}

export default WeekEvidenceDrawer;
