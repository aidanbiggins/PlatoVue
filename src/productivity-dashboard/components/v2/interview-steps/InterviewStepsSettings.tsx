/**
 * InterviewStepsSettings — Settings › How we count › Interview steps
 * (docs/interview-steps-2026-10-11.md, S4).
 *
 * Greenhouse names each interview step (its interview kit). Every interview
 * number counts at one of four milestones: recruiter screen, HM screen,
 * onsite, final. Here an admin sees each step under the milestone it counts
 * at now and can move it, count it like another step, ignore it, or leave it
 * at Greenhouse's stage. Steps that need an answer sit at the top. A row
 * opens the candidates with a scorecard for that step. Under the choice, a
 * step that counts somewhere can be marked No scorecard (a lunch, a meet and
 * greet): it stays on the calendar but is never owed a scorecard; the row
 * carries a No scorecard badge.
 *
 * How steps count, and that an answer here wins over a Greenhouse pin for
 * interview counts, hours and scorecard times, are in the page's help
 * (settings.ts, settings-interview-steps). The page keeps one line pointing
 * at where funnel stages are pinned instead.
 *
 * On a phone the steps come first: one sort for every group sits in a View
 * sheet (View at the right end of its row, the line saying the sort under
 * it), then that pointer right above the groups, and the Email card under
 * the groups. A saved answer flashes over the tab bar; a failed one stays in
 * view at the bottom of the screen.
 */
import React, { useEffect, useId, useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { Badge, Notice, Select, Toggle } from '../../common/controls';
import { SettingsLink, SettingsSection } from '../SettingsSection';
import { DataTableV2, type DataTableColumn, type SortDirection } from '../table';
import { useEvidence } from '../evidence';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { evidenceLookup, evidenceRowsForIds, evidenceSection } from '../../../services/evidenceRows';
import { CALENDAR_STAGE_LABEL } from '../../../services/interviewCalendarService';
import type { InterviewStepRow } from '../../../services/interviewStepInventory';
import { formatDate } from '../format';
import { GREENHOUSE_CHOICE, IGNORE_CHOICE, MILESTONES, choiceOf, choiceOptions, countsAtPhrase, decisionOf, hostedAtPhrase, isHostedRow, noScorecardDecisionOf, type StepAnswer } from './stepChoice';
import { useInterviewSteps } from './useInterviewSteps';
import { InterviewStepEmailSetting } from './InterviewStepEmailSetting';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useFlashStatus } from '../common/FlashStatus';
import { ViewButton, ViewSheet, ViewSheetSection, ViewStateLine } from '../common/ViewSheet';

interface StepSort { column: string; direction: SortDirection }

/** The orders a phone's View sheet offers, in words; every group follows the one picked. */
const STEP_SORTS: Array<{ value: string; label: string }> = [
  { value: 'cards:desc', label: 'Scorecards, most first' },
  { value: 'cards:asc', label: 'Scorecards, fewest first' },
  { value: 'bookings:desc', label: 'Booked, most first' },
  { value: 'bookings:asc', label: 'Booked, fewest first' },
  { value: 'lastSeen:desc', label: 'Last seen, newest first' },
  { value: 'lastSeen:asc', label: 'Last seen, oldest first' },
  { value: 'step:asc', label: 'Step name, A to Z' },
  { value: 'step:desc', label: 'Step name, Z to A' },
];

const NEEDS_ANSWER_WHY = (r: InterviewStepRow) =>
  r.bookings === 0 ? 'Never booked in Greenhouse; only scorecards record it.' : `${r.cardsWithoutStage} of ${r.cards} scorecards have no stage Greenhouse places.`;

/** A label joined into the state line: only its first word lowercased ("Step name, A to Z" → "step name, A to Z"). */
const lowerFirst = (text: string) => (/^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text);

function sourceOf(r: InterviewStepRow, rows: readonly InterviewStepRow[]): string {
  if (!r.decision || (r.decision as StepAnswer).markedOnly) return r.greenhouseStage ? "Greenhouse's stage" : 'No stage in Greenhouse';
  if (r.decision.like) {
    const target = rows.find(x => x.kit === r.decision?.like);
    return `Counted like ${target?.label ?? r.decision.like}`;
  }
  return `Set by an admin, ${formatDate(new Date(r.decision.decidedAt))}`;
}

interface StepTableProps {
  rows: InterviewStepRow[];
  allRows: InterviewStepRow[];
  caption: string;
  canEdit: boolean;
  savingKit: string | null;
  onChoose: (row: InterviewStepRow, choice: string) => void;
  onNoScorecard: (row: InterviewStepRow, on: boolean) => void;
  onOpen: (row: InterviewStepRow) => void;
  needsAnswer?: boolean;
  /** A phone's one sort for every group (its View sheet). From 768px up each table sorts on its own. */
  sort?: StepSort;
}

function StepTable({ rows, allRows, caption, canEdit, savingKit, onChoose, onNoScorecard, onOpen, needsAnswer, sort }: StepTableProps) {
  const [ownColumn, setSortColumn] = useState('cards');
  const [ownDirection, setSortDirection] = useState<SortDirection>('desc');
  const sortColumn = sort?.column ?? ownColumn;
  const sortDirection = sort?.direction ?? ownDirection;
  const selectId = useId();
  const phone = useIsMobile();
  // A phone's picker is narrow: an unanswered step shows the stage alone
  // ("Recruiter screen"), since the line under its name already says it is
  // Greenhouse's stage. The sheet still says so beside the choice.
  const optionsFor = (r: InterviewStepRow) => {
    const options = choiceOptions(r, allRows, { greenhouse: true });
    if (!phone) return options;
    return options.map(o => (o.value === GREENHOUSE_CHOICE ? { ...o, label: r.greenhouseStage ? CALENDAR_STAGE_LABEL[r.greenhouseStage] : 'Not counted' } : o));
  };
  const sorted = useMemo(() => {
    const dir = sortDirection === 'asc' ? 1 : -1;
    const value = (r: InterviewStepRow): number | string => {
      switch (sortColumn) {
        case 'step': return r.label.toLowerCase();
        case 'bookings': return r.bookings;
        case 'lastSeen': return r.lastSeen?.getTime() ?? -Infinity;
        default: return r.cards;
      }
    };
    return [...rows].sort((a, b) => {
      const va = value(a); const vb = value(b);
      return (va < vb ? -1 : va > vb ? 1 : 0) * dir || a.label.localeCompare(b.label);
    });
  }, [rows, sortColumn, sortDirection]);

  const columns: DataTableColumn<InterviewStepRow>[] = [
    {
      key: 'step', header: 'Step', sortable: true, width: '28%',
      render: r => (
        <div className="min-w-0">
          <div className="text-sm font-medium text-foreground break-words">{r.label}</div>
          <div className="text-xs text-muted-foreground">{needsAnswer ? NEEDS_ANSWER_WHY(r) : sourceOf(r, allRows)}</div>
          {isHostedRow(r) && <Badge className="mt-1">No scorecard</Badge>}
        </div>
      ),
    },
    {
      key: 'countsAs', header: 'Counts as', width: '32%',
      title: 'Where this step counts in every interview number.',
      render: r => (
        // The picker is a control inside a row that opens evidence: its clicks stay here.
        <div className="mt-2 md:mt-0" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} role="presentation">
          <Select
            id={`${selectId}-${r.kit}`}
            value={choiceOf(r.decision)}
            onChange={choice => onChoose(r, choice)}
            options={optionsFor(r)}
            disabled={!canEdit || savingKit !== null}
            aria-describedby={undefined}
          />
          {/* No scorecard: for a step that counts somewhere; one that counts nowhere waits for a milestone. */}
          {choiceOf(r.decision) !== IGNORE_CHOICE && r.countsAt !== 'ignore' && (
            <div className="mt-1 flex items-center gap-2">
              <Toggle
                size="sm"
                checked={isHostedRow(r)}
                onChange={on => onNoScorecard(r, on)}
                disabled={!canEdit || savingKit !== null || !r.countsAt}
                aria-label={`${r.label}: no scorecard`}
              />
              <span className="text-sm text-foreground" aria-hidden="true">No scorecard</span>
            </div>
          )}
        </div>
      ),
    },
    { key: 'cards', header: 'Scorecards', sortable: true, align: 'right', render: r => <span className="tabular-nums">{r.cards.toLocaleString()}</span> },
    { key: 'bookings', header: 'Booked', sortable: true, align: 'right', title: 'Interviews booked for this step in Greenhouse, any status.', render: r => <span className="tabular-nums">{r.bookings.toLocaleString()}</span> },
    { key: 'lastSeen', header: 'Last seen', sortable: true, align: 'right', width: '120px', render: r => <span className="tabular-nums whitespace-nowrap">{r.lastSeen ? formatDate(r.lastSeen) : '–'}</span> },
  ];

  return (
    <DataTableV2
      columns={columns}
      data={sorted}
      keyExtractor={r => r.kit}
      sortColumn={sortColumn}
      sortDirection={sortDirection}
      onSort={(column, direction) => { setSortColumn(column); setSortDirection(direction); }}
      onRowClick={onOpen}
      rowLabel={r => r.label}
      caption={caption}
      minWidth="720px"
      mobileCards={{ titleKey: 'step', subtitleKey: 'countsAs', primaryKeys: ['cards', 'bookings'], sortControl: sort ? 'none' : 'inline' }}
    />
  );
}

export function InterviewStepsSettings() {
  const { rawDataStore, state } = useDashboard();
  const { openEvidence } = useEvidence();
  const { rows, needsAnswer, save, canEdit, decidedBy } = useInterviewSteps();
  const [savingKit, setSavingKit] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const phone = useIsMobile();
  const flash = useFlashStatus();
  const [pageSort, setPageSort] = useState<StepSort>({ column: 'cards', direction: 'desc' });
  const [viewOpen, setViewOpen] = useState(false);
  const sortId = useId();
  useEffect(() => { if (!phone) setViewOpen(false); }, [phone]);
  // A phone: the answer was picked far down a long page, so a save says so
  // in a flash over the tab bar, not a line at the top.
  useEffect(() => { if (phone && message?.kind === 'ok') flash(message.text); }, [phone, message, flash]);
  const store = rawDataStore ?? state.dataStore;
  const lookup = useMemo(() => evidenceLookup(store.requisitions, store.users), [store.requisitions, store.users]);
  const candidateById = useMemo(() => new Map(store.candidates.map(c => [c.candidate_id, c])), [store.candidates]);

  const onChoose = async (row: InterviewStepRow, choice: string) => {
    if (!canEdit || choice === choiceOf(row.decision)) return;
    setSavingKit(row.kit);
    setMessage(null);
    const decision = decisionOf(choice, row, rows, decidedBy);
    // Greenhouse's stage clears the whole answer, the No scorecard mark with it: the message says so.
    const wasMarked = row.decision?.scorecard === false;
    const result = await save({ [row.kit]: decision });
    setSavingKit(null);
    setMessage(result.saved
      ? { kind: 'ok', text: !decision ? `Saved. ${row.label} counts at Greenhouse's stage again${wasMarked ? '; its No scorecard mark is cleared' : ''}.`
        : decision.scorecard === false && decision.milestone !== 'ignore' ? `Saved. ${row.label} ${hostedAtPhrase(decision.milestone)}.`
        : `Saved. ${row.label} now ${countsAtPhrase(decision.milestone)}.` }
      : { kind: 'error', text: result.error ?? 'Your answer could not be saved.' });
  };

  const onNoScorecard = async (row: InterviewStepRow, on: boolean) => {
    // Undefined: nothing to save. Null: the mark was the step's only answer,
    // so taking it off clears the answer (Greenhouse's stage again).
    const decision = canEdit ? noScorecardDecisionOf(row, on, decidedBy) : undefined;
    if (decision === undefined) return;
    setSavingKit(row.kit);
    setMessage(null);
    const result = await save({ [row.kit]: decision });
    setSavingKit(null);
    setMessage(result.saved
      ? { kind: 'ok', text: on ? `Saved. ${row.label} needs no scorecard.` : `Saved. ${row.label} needs a scorecard again${decision ? '' : " and counts at Greenhouse's stage"}.` }
      : { kind: 'error', text: result.error ?? 'Your answer could not be saved.' });
  };

  const onOpen = (row: InterviewStepRow) => openEvidence({
    title: `${row.label}: scorecards`,
    subtitle: 'Interview steps',
    description: `Candidates with a scorecard for this step in the loaded data, dated by their latest card. The step ${isHostedRow(row) && row.countsAt && row.countsAt !== 'ignore' ? hostedAtPhrase(row.countsAt).replace('is now ', 'is ') : countsAtPhrase(row.countsAt)}.`,
    sections: [evidenceSection(`step:${row.kit}`, 'Candidates', evidenceRowsForIds(row.cardCandidates.keys(), candidateById, lookup, c => row.cardCandidates.get(c.candidate_id) ?? null), 'Latest scorecard')],
  });

  const answered = rows.filter(r => !r.needsAnswer);
  // A group is its title and count; what Ignored and Not counted mean is in
  // the page's help, and each row says where its count comes from.
  const groups: { key: string; title: string; rows: InterviewStepRow[] }[] = [
    ...MILESTONES.map(m => ({
      key: m,
      title: CALENDAR_STAGE_LABEL[m],
      rows: answered.filter(r => r.countsAt === m),
    })),
    { key: 'ignore', title: 'Ignored', rows: answered.filter(r => r.countsAt === 'ignore') },
    { key: 'none', title: 'Not counted', rows: answered.filter(r => r.countsAt === null) },
  ];
  const tableProps = { allRows: rows, canEdit, savingKit, onChoose: (r: InterviewStepRow, c: string) => { void onChoose(r, c); }, onNoScorecard: (r: InterviewStepRow, on: boolean) => { void onNoScorecard(r, on); }, onOpen, sort: phone ? pageSort : undefined };
  const pageSortValue = `${pageSort.column}:${pageSort.direction}`;
  const sortState = `Each group sorted by ${lowerFirst(STEP_SORTS.find(o => o.value === pageSortValue)?.label ?? STEP_SORTS[0].label)}`;

  // Where the other half of an interview's mapping lives: one line with its link.
  const pinsPointer = (
    <p className="text-sm text-muted-foreground max-w-prose">
      Funnel stages for interviews are pinned in{' '}
      <SettingsLink to="/settings/integrations/greenhouse">Settings › Greenhouse › Interview names</SettingsLink>.
    </p>
  );
  // What happens until a step is answered: a state, so it stays.
  const needsAnswerSection = needsAnswer.length > 0 && (
    <SettingsSection
      title={`Needs your answer (${needsAnswer.length})`}
      description="Until you answer, each counts at the stage Greenhouse places it."
    >
      <StepTable rows={needsAnswer} caption="Interview steps that need an answer" needsAnswer {...tableProps} />
    </SettingsSection>
  );
  const groupSections = groups.filter(g => g.rows.length > 0).map(g => (
    <SettingsSection key={g.key} title={`${g.title} (${g.rows.length})`}>
      <StepTable rows={g.rows} caption={`Interview steps: ${g.title}`} {...tableProps} />
    </SettingsSection>
  ));
  const readOnlyNotice = !canEdit && (
    <Notice tone="neutral" compact>Only an organization admin can change where a step counts.</Notice>
  );
  const noSteps = rows.length === 0 && (
    <Notice tone="neutral" title="No interview steps in the loaded data">
      Steps appear here once Greenhouse interviews or scorecards are synced.
    </Notice>
  );

  if (phone) {
    return (
      <div className="flex flex-col gap-6">
        {readOnlyNotice}
        {noSteps}
        {rows.length > 0 && (
          // The control row (View alone at its right end), then the
          // full-width line saying how every group is sorted; it keeps two
          // lines' room, so a choice never moves the groups.
          <div className="space-y-2">
            <div className="flex items-center justify-end">
              <ViewButton state={sortState} onClick={() => setViewOpen(true)} />
            </div>
            <ViewStateLine>{sortState}</ViewStateLine>
          </div>
        )}
        {/* Where funnel stages are pinned, right above the steps; how steps
            count is in the page's help. */}
        {pinsPointer}
        {needsAnswerSection}
        {groupSections}
        {canEdit && <InterviewStepEmailSetting />}
        {message?.kind === 'error' && (
          // A failed answer stays in view over the tab bar, where the save bar floats, until the next one.
          <p role="alert" className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex items-start gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm text-foreground shadow-lg">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
            <span className="min-w-0">{message.text}</span>
          </p>
        )}
        <ViewSheet open={viewOpen} onClose={() => setViewOpen(false)} subtitle="Interview steps">
          <ViewSheetSection label="Sort every group by" labelId={`${sortId}-label`}>
            <Select
              id={`${sortId}-select`}
              labelledBy={`${sortId}-label`}
              value={pageSortValue}
              onChange={value => { const [column, direction] = value.split(':'); setPageSort({ column, direction: direction as SortDirection }); }}
              options={STEP_SORTS}
            />
          </ViewSheetSection>
        </ViewSheet>
        {/* Out of the flow, last, so it never moves the page. */}
        {flash.node}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {pinsPointer}
      {readOnlyNotice}
      {message && (
        <p role={message.kind === 'error' ? 'alert' : 'status'} className={`text-sm ${message.kind === 'error' ? 'text-destructive' : 'text-success'}`}>{message.text}</p>
      )}
      {noSteps}
      {needsAnswerSection}
      {canEdit && <InterviewStepEmailSetting />}
      {groupSections}
    </div>
  );
}

export default InterviewStepsSettings;
