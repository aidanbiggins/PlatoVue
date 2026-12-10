/**
 * Their interviewing: the scorecards this person owes as an interviewer, on
 * any role (the metrics Worker's follow-ups, owedRows, under the master
 * filters), and the way to their interview load on the Interviewers page.
 * The count opens each owed card's candidate, dated by the interview, as the
 * phone's person drawer lists them.
 */
import React, { useId } from 'react';
import { useEvidence } from '../evidence';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { KPICardV2 } from '../KPICardV2';
import { MobileKpiGrid } from '../MobileKpiGrid';
import { NA } from '../format';
import { EntityLink } from '../common/EntityLink';
import { scorecardRows } from '../phone/phoneEvidence';
import { evidenceSection, type EvidenceLookup } from '../../../services/evidenceRows';
import type { Candidate } from '../../../types/entities';
import type { ScorecardChaseRow } from '../../../types/recruiterProductivityTypes';
import { HIRING_MANAGER_PANEL_HELP, HIRING_MANAGER_TILE_HELP } from '../../../help/pageHelp/entities';

export interface HmInterviewingPanelProps {
  hmId: string;
  /** Their owed cards; null while the Worker has not answered. */
  owed: ScorecardChaseRow[] | null;
  /** False when no held interview names its interviewers: then no card can be called owed. */
  interviewersRecorded: boolean;
  /** Every loaded application, by id; built only when the count is opened. */
  candidateById: () => Map<string, Candidate>;
  lookup: EvidenceLookup;
  name: string;
  rangeLabel: string;
  from: string;
}

export function HmInterviewingPanel({ hmId, owed, interviewersRecorded, candidateById, lookup, name, rangeLabel, from }: HmInterviewingPanelProps) {
  const titleId = useId();
  const { openEvidence } = useEvidence();
  const gap = owed === null ? 'Measuring' : !interviewersRecorded ? 'Interviewers are not recorded on interviews' : null;

  const open = () => {
    if (!owed) return;
    openEvidence({
      title: 'Scorecards they owe',
      subtitle: 'Hiring manager',
      description: `Interviews ${name} sat in ${rangeLabel} with no scorecard from them 48 hours after, on any role in your filters.`,
      sections: [{ ...evidenceSection('scorecards', 'Scorecards to file', scorecardRows(owed, candidateById(), lookup), 'Interviewed on'), measureHeader: 'Waiting' }],
    });
  };

  return (
    <section aria-labelledby={titleId} className="min-w-0">
      <SectionHeaderV2
        title="Their interviewing"
        titleId={titleId}
        help={HIRING_MANAGER_PANEL_HELP.interviewing}
        actions={<EntityLink kind="interviewer" id={hmId} from={from} tone="primary">Interview load</EntityLink>}
      />
      <MobileKpiGrid mobileVisible={1} desktopCols="md:grid-cols-4 md:gap-3">
        <KPICardV2
          label="Scorecards they owe"
          helpText={HIRING_MANAGER_TILE_HELP.scorecardsOwed}
          value={gap || !owed ? NA : owed.length.toLocaleString()}
          subtitle={gap ?? undefined} // caption-ok: the reason for –
          onClick={gap ? undefined : open}
          noEvidence={gap ?? undefined}
        />
      </MobileKpiGrid>
    </section>
  );
}
