/**
 * A recording tool's calls in the evidence drawer (shape 'recording'): one
 * row per recorded call, as the interview-recordings sync stored it. When it
 * started and how long it ran (beside the booked slot it matched), the role,
 * the tool's stage, the PlatoVue people on the panel, how it matched a
 * Greenhouse interview (the application's id-derived label for a match) and
 * a link that opens the call in the tool.
 *
 * Never a candidate's name: the sync stores none, and a matched row carries
 * only the application id. Interviewer names are masked.
 */
import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { ExternalLink } from 'lucide-react';
import { DataTableV2, type DataTableColumn, type SortDirection } from '../table';
import { LabelTitle } from '../HeadingsV2';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { GreenhouseReqLink } from '../../common/GreenhouseReqLink';
import { CandidateLabel } from '../common/CandidateLabel';
import { PersonNameText } from '../common/personLine';
import type { EvidenceSectionSpec, RecordingEvidenceRow } from '../../../types/evidence';

const PAGE_SIZE = 25;
const NA = '–';
const NO_RECORDINGS: RecordingEvidenceRow[] = [];

/** Minutes, rounded, from seconds; under a minute in seconds. */
export function recordingLength(seconds: number | null): string {
  if (seconds === null) return 'Length not known';
  if (seconds < 60) return `${seconds} s`;
  return `${Math.round(seconds / 60)} min`;
}

const bookedMinutes = (row: RecordingEvidenceRow): number | null => (
  row.bookedStartedAt && row.bookedEndedAt ? Math.round((row.bookedEndedAt.getTime() - row.bookedStartedAt.getTime()) / 60_000) : null
);

/** Minutes the recording started after the booked start it matched (negative = before); null with no booking. */
const startedAfterMinutes = (row: RecordingEvidenceRow): number | null => (
  row.bookedStartedAt ? Math.round((row.startedAt.getTime() - row.bookedStartedAt.getTime()) / 60_000) : null
);

interface DisplayRow extends RecordingEvidenceRow {
  shownInterviewers: string[];
}

export function RecordingEvidenceSection({ spec, sectionId, headerInTitle = false, renderCandidate }: {
  spec: EvidenceSectionSpec;
  sectionId: string;
  /** On a phone a lone section's name and count are the drawer title, so its header is for screen readers only (as EvidenceSection). */
  headerInTitle?: boolean;
  /** The drawer's own candidate label (it opens the in-app candidate page, closing the drawer, where the drawer links out); without it, the plain label. */
  renderCandidate?: (candidateId: string) => React.ReactNode;
}) {
  const { mask } = useMask();
  const isMobile = useIsMobile();
  const source = spec.recordings ?? NO_RECORDINGS;
  const [sortColumn, setSortColumn] = useState('at');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [page, setPage] = useState(0);

  const rows = useMemo<DisplayRow[]>(
    () => source.map(row => ({ ...row, shownInterviewers: row.interviewers.map(name => mask(name, 'name')) })),
    [source, mask],
  );

  const sorted = useMemo(() => {
    const dir = sortDirection === 'asc' ? 1 : -1;
    const textOf = (row: DisplayRow): string => (
      sortColumn === 'req' ? (row.reqNumber ?? row.reqTitle ?? '')
        : sortColumn === 'stage' ? (row.stage ?? '')
        : sortColumn === 'panel' ? row.shownInterviewers.join(', ')
        : sortColumn === 'match' ? row.match
        : ''
    );
    return [...rows].sort((a, b) => {
      if (sortColumn === 'at') return dir * (a.startedAt.getTime() - b.startedAt.getTime());
      if (sortColumn === 'length') {
        // Unknown lengths sort last either way, never as 0.
        if (a.durationSeconds === null || b.durationSeconds === null) return (a.durationSeconds === null ? 1 : 0) - (b.durationSeconds === null ? 1 : 0);
        return dir * (a.durationSeconds - b.durationSeconds);
      }
      return dir * textOf(a).localeCompare(textOf(b)) || b.startedAt.getTime() - a.startedAt.getTime();
    });
  }, [rows, sortColumn, sortDirection]);

  const lastPage = Math.max(0, Math.ceil(sorted.length / PAGE_SIZE) - 1);
  const shownPage = Math.min(page, lastPage);
  const pagination = !isMobile && sorted.length > PAGE_SIZE ? {
    page: shownPage, pageSize: PAGE_SIZE, totalItems: sorted.length, onPageChange: setPage,
  } : undefined;

  const columns: DataTableColumn<DisplayRow>[] = [
    {
      key: 'at', header: spec.dateHeader, sortable: true, width: '16%',
      render: row => (
        <div className="space-y-0.5">
          <p className="tabular-nums">{format(row.startedAt, 'MMM d, yyyy')}</p>
          <p className="text-xs text-muted-foreground tabular-nums">{format(row.startedAt, 'h:mm a')}</p>
        </div>
      ),
    },
    {
      key: 'length', header: 'Length', sortable: true, width: '12%', align: 'right',
      render: row => {
        const booked = bookedMinutes(row);
        const after = startedAfterMinutes(row);
        return (
          <div className="space-y-0.5 text-right">
            <p className="tabular-nums">{recordingLength(row.durationSeconds)}</p>
            {booked !== null && <p className="text-xs text-muted-foreground tabular-nums">booked {booked} min</p>}
            {after !== null && <p className="text-xs text-muted-foreground tabular-nums">{after === 0 ? 'started at booked start' : `started ${Math.abs(after)} min ${after > 0 ? 'after' : 'before'} booked start`}</p>}
          </div>
        );
      },
    },
    {
      key: 'req', header: 'Role', sortable: true, width: '18%',
      render: row => (row.reqId
        ? <GreenhouseReqLink reqId={row.reqId} reqNumber={row.reqNumber} label={row.reqTitle ?? row.reqNumber ?? row.reqId} />
        : <span className="text-muted-foreground">{row.reqNumber ?? NA}</span>),
    },
    { key: 'stage', header: 'Stage', sortable: true, width: '14%', render: row => row.stage ?? NA },
    {
      key: 'panel', header: 'Interviewers', sortable: true, width: '16%',
      render: row => (
        <div className="space-y-0.5 text-xs">
          <p>{row.shownInterviewers.length
            ? row.shownInterviewers.map((shown, index) => <React.Fragment key={index}>{index ? ', ' : ''}<PersonNameText name={row.interviewers[index]}>{shown}</PersonNameText></React.Fragment>)
            : 'None matched'}</p>
          {row.unknownInterviewers > 0 && <p className="text-muted-foreground">{row.unknownInterviewers} not in PlatoVue</p>}
        </div>
      ),
    },
    {
      key: 'match', header: 'Greenhouse interview', sortable: true, width: '14%',
      render: row => (
        <div className="space-y-0.5 text-xs">
          <p>{row.match}</p>
          {row.candidateId && (renderCandidate ? renderCandidate(row.candidateId) : <CandidateLabel candidateId={row.candidateId} atsCandidateId={null} />)}
        </div>
      ),
    },
    {
      key: 'link', header: 'Recording', width: '10%',
      render: row => (row.url ? (
        <a
          href={row.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={event => event.stopPropagation()}
          className="inline-flex min-h-[44px] items-center gap-1 text-xs text-primary underline-offset-4 hover:underline outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          Open in {row.tool}<ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
        </a>
      ) : <span className="text-xs text-muted-foreground">{NA}</span>),
    },
  ];

  return (
    <section id={sectionId} data-evidence-section={spec.key} aria-labelledby={`${sectionId}-title`} className="scroll-mt-4">
      <LabelTitle id={`${sectionId}-title`} className={headerInTitle ? 'sr-only' : 'mb-3 pb-2 border-b border-border/50'}>
        {spec.label} ({source.length.toLocaleString()})
      </LabelTitle>
      {source.length === 0 ? (
        <p className="text-xs text-muted-foreground">No recorded calls behind this number.</p>
      ) : (
        <div className="overflow-x-auto scroll-fade-x">
          <DataTableV2
            columns={columns.map(column => ({ ...column, cellClass: 'align-top [overflow-wrap:anywhere]', headerClass: '!whitespace-normal [&>span]:flex-wrap' }))}
            data={isMobile ? sorted : sorted.slice(shownPage * PAGE_SIZE, (shownPage + 1) * PAGE_SIZE)}
            pagination={pagination}
            keyExtractor={row => row.id}
            sortColumn={sortColumn}
            sortDirection={sortDirection}
            onSort={(column, direction) => { setSortColumn(column); setSortDirection(direction); setPage(0); }}
            density="compact"
            noEvidence="Each row is one recorded call: the rows behind the number."
            mobileCards={{ titleKey: 'at', primaryKeys: ['length', 'match', 'link'], disclosureLabel: 'More details', mobilePageSize: 5 }}
            caption={`${spec.label}: recorded calls, one per row`}
          />
        </div>
      )}
    </section>
  );
}
