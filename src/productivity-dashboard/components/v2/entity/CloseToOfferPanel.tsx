/**
 * CloseToOfferPanel — who is close to an offer, for any page of one thing.
 *
 *   <CloseToOfferPanel brief={useEntityBrief({ kind: 'recruiter', id })} from="Recruiter" />
 *
 * The brief's close-to-offer list, then the ones it cannot time, as the
 * phone's Candidates list shows them: the candidate, the role, the stage, the
 * panel's votes, the offer chance only where the phone shows one, and the
 * next interview booked. Anyone at Offer with nothing sent is left out by
 * default: every page with this panel has Needs a move right above it, which
 * lists them first. Names link to their pages; any other click on a row
 * opens the phone's candidate drawer, and the count opens every row. Ten
 * rows a page. Below 768px it is the phone's own list, five rows at first.
 * Nobody close is one header row, "None right now", with no body: the rule
 * for who counts is behind its "?".
 */
import React, { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useEvidence } from '../evidence';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { TableSkeletonV2 } from '../ChartSkeletonV2';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { Badge } from '../../common/controls';
import { NA } from '../format';
import { CandidateLabel, CandidateNamesScope } from '../common/CandidateLabel';
import { EntityLink } from '../common/EntityLink';
import { CandidateRow, PhoneList, PhoneRowSkeleton, ShowMore, VoteDots } from '../phone/phoneParts';
import { LIST_COPY } from '../phone/PhoneScreens';
import { percent, votesWord } from '../phone/phoneWords';
import { stageWord } from '../stageWords';
import { CLOSE_TO_OFFER_HELP } from '../../../help/pageHelp/entities';
import { PIPELINE_STAGES } from '../../../services/openReqStageVisibility';
import type { PhoneCandidate } from '../../../services/phoneBriefService';
import { candidatePath, rolePath } from '../../../routes/entityPaths';
import { ENTITY_LIST_PAGE_SIZE, ENTITY_PHONE_FIRST_ROWS, ENTITY_PHONE_STEP, NEEDS_A_MOVE_GROUPS, applicationNoteText, applicationNotes, closeToOfferItems, noteInputOf } from './needsAMove';
import { AlsoOn, ReqNumber } from './ApplicationNote';
import { CountButton } from './CountButton';
import { candidateItemRequest, closeToOfferRequest } from './entityEvidence';
import { useBriefEvidence, type BriefEvidence } from './useBriefEvidence';
import { readBriefInput, type BriefInput } from './briefInput';

const STAGE_RANK = new Map<string, number>(PIPELINE_STAGES.map((stage, index) => [stage.key, index]));

export interface CloseToOfferPanelProps {
  /** The brief, or the whole useEntityBrief result. Null while it is being built. */
  brief: BriefInput;
  title?: string;
  /** This page's name, for "Back to <from>" on the pages its links open. */
  from?: string;
  /** The clock the brief was built at, when only the brief is passed. */
  cutoff?: Date;
  /** False on the role's own page: no Role column, no role line on a phone row. */
  showRole?: boolean;
  /**
   * The person this page is about (a user id), as NeedsAMovePanel takes it.
   * Close to offer's rows name no people today, so it changes nothing yet; a
   * page passes both panels the same props.
   */
  self?: string;
  /** Default true: leave out anyone at Offer with nothing sent, whom Needs a move lists first. False lists them, as the phone's own list does. */
  omitOfferNotSent?: boolean;
}

interface Row { key: string; order: number; item: PhoneCandidate }

/** Nobody close: the header says it where the count would be. */
const NONE = 'None right now';

/** On the role's own page (`showRole` false) the drawer has no "Open the role": it would open this page. */
function openItem(item: PhoneCandidate, evidence: BriefEvidence, openEvidence: ReturnType<typeof useEvidence>['openEvidence'], showRole: boolean) {
  const page = candidatePath(item.candidate.candidate_id);
  openEvidence(candidateItemRequest({
    item,
    context: evidence.context(),
    ownerName: item.owner ? evidence.userName(item.owner.id) : null,
    onOpenRole: showRole ? () => evidence.open(rolePath(item.row.req.req_id)) : undefined,
    actions: page ? [{ label: 'Open the candidate', onSelect: () => evidence.open(page) }] : [],
  }));
}

export function CloseToOfferPanel({ brief: input, title = LIST_COPY.offer.title, from, cutoff: cutoffProp, showRole = true, omitOfferNotSent = true }: CloseToOfferPanelProps) {
  const { brief, cutoff } = readBriefInput(input);
  const [fallbackNow] = useState(() => new Date());
  const evidence = useBriefEvidence(cutoff ?? cutoffProp ?? fallbackNow, from);
  const { openEvidence } = useEvidence();
  const phone = useIsMobile();
  // One list for the rows, the count and the drawer.
  const items = useMemo(() => {
    const all = brief ? closeToOfferItems(brief) : [];
    return omitOfferNotSent ? all.filter(item => !item.offerNotSent) : all;
  }, [brief, omitOfferNotSent]);
  const notes = useMemo(() => applicationNotes(items.map(noteInputOf)), [items]);
  const rows = useMemo<Row[]>(() => items.map((item, order) => ({ key: `${item.candidate.candidate_id}\u0000${item.row.req.req_id}`, order, item })), [items]);

  const [sort, setSort] = useState<{ column: string | null; direction: SortDirection }>({ column: null, direction: 'desc' });
  const [page, setPage] = useState(0);
  const [shown, setShown] = useState(ENTITY_PHONE_FIRST_ROWS);
  const sorted = useMemo(() => {
    if (!sort.column) return rows;
    const value = ({ item }: Row): number | string | null => {
      switch (sort.column) {
        case 'role': return (item.row.req.req_title || item.row.req.req_id).toLowerCase();
        case 'stage': return STAGE_RANK.get(item.stage) ?? -1;
        case 'votes': return item.votes.yes - item.votes.no;
        case 'chance': return item.offerNotSent ? 2 : item.offerChance ? item.offerChance.rate : null;
        case 'next': return item.nextInterviewAt ? item.nextInterviewAt.getTime() : null;
        default: return null;
      }
    };
    const direction = sort.direction === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      const first = value(a);
      const second = value(b);
      if (first === null || second === null) return first === second ? a.order - b.order : first === null ? 1 : -1;
      const order = typeof first === 'number' && typeof second === 'number' ? first - second : String(first).localeCompare(String(second));
      return order * direction || a.order - b.order;
    });
  }, [rows, sort]);

  // Rows that shrink under a later page (a filter, another person) land on the last page left.
  const pageIndex = Math.min(page, Math.max(1, Math.ceil(sorted.length / ENTITY_LIST_PAGE_SIZE)) - 1);
  const pageRows = phone ? sorted.slice(0, shown) : sorted.slice(pageIndex * ENTITY_LIST_PAGE_SIZE, (pageIndex + 1) * ENTITY_LIST_PAGE_SIZE);
  // Names for the rows on screen only: one request per page of rows.
  const nameKey = [...new Set(pageRows.map(row => row.item.candidate.candidate_id))].join('\u0001');
  const nameIds = useMemo(() => (nameKey ? nameKey.split('\u0001') : []), [nameKey]);
  const openAll = () => { if (brief) openEvidence(closeToOfferRequest({ title, items, context: evidence.context(), omitsOfferNotSent: omitOfferNotSent })); };
  const none = !!brief && rows.length === 0;
  const countLabel = `${title}: ${rows.length.toLocaleString()}. See them all with their scorecards`;
  const canOpenAll = !!brief && rows.length > 0;

  if (phone) {
    return (
      <CandidateNamesScope candidateIds={nameIds}>
        <PhoneList title={title} count={brief ? rows.length : null} countText={none ? NONE : undefined} countLabel={countLabel} onCount={canOpenAll ? openAll : undefined}
          help={CLOSE_TO_OFFER_HELP}
          footer={none ? undefined : <ShowMore shown={shown} total={rows.length} step={ENTITY_PHONE_STEP} onMore={() => setShown(value => value + ENTITY_PHONE_STEP)} />}>
          {!brief ? <PhoneRowSkeleton /> : none ? null
            : pageRows.map(({ key, item }) => <CandidateRow key={key} item={item} figure="chance" showRole={showRole} note={applicationNoteText(notes.get(item.candidate.candidate_id))} onOpen={() => openItem(item, evidence, openEvidence, showRole)} />)}
        </PhoneList>
      </CandidateNamesScope>
    );
  }

  const columns: DataTableColumn<Row>[] = [
    {
      key: 'candidate', header: 'Candidate', width: showRole ? '22%' : '30%',
      render: ({ item }) => (
        <>
          <EntityLink kind="candidate" id={item.candidate.candidate_id} from={from}><CandidateLabel candidateId={item.candidate.candidate_id} link={false} /></EntityLink>
          <AlsoOn note={notes.get(item.candidate.candidate_id)} from={from} />
        </>
      ),
    },
    ...(showRole ? [{
      key: 'role', header: 'Role', sortable: true, width: '24%',
      render: ({ item }: Row) => (
        <>
          <EntityLink kind="role" id={item.row.req.req_id} from={from}>{item.row.req.req_title || item.row.req.req_id}</EntityLink>
          <ReqNumber note={notes.get(item.candidate.candidate_id)} />
        </>
      ),
    }] : []),
    { key: 'stage', header: 'Stage', sortable: true, width: showRole ? '12%' : '14%', cellClass: 'whitespace-nowrap', render: ({ item }) => stageWord(item.stage) },
    {
      key: 'votes', header: 'Votes', sortable: true, width: showRole ? '16%' : '22%',
      render: ({ item }) => (
        <span className="inline-flex items-center gap-2">
          {(item.votes.yes > 0 || item.votes.no > 0) && <VoteDots yes={item.votes.yes} no={item.votes.no} />}
          <span>{votesWord(item.votes)}</span>
        </span>
      ),
    },
    {
      key: 'chance', header: 'Offer chance', sortable: true, width: showRole ? '13%' : '17%',
      render: ({ item }) => (item.offerNotSent
        ? <Badge tone={NEEDS_A_MOVE_GROUPS['offer-not-sent'].tone}>{NEEDS_A_MOVE_GROUPS['offer-not-sent'].reason}</Badge>
        : <span className="tabular-nums">{item.offerChance ? percent(item.offerChance.rate) : NA}</span>),
    },
    {
      key: 'next', header: 'Next interview', sortable: true, width: showRole ? '13%' : '17%',
      render: ({ item }) => (item.nextInterviewAt ? <span className="tabular-nums">{format(item.nextInterviewAt, 'MMM d')}</span> : <span className="text-muted-foreground">{NA}</span>),
    },
  ];

  if (none) {
    return (
      <section className="glass-panel p-4" aria-label={title}>
        {/* One header row: no rule under it, no body. */}
        <div className="[&>div]:mb-0 [&>div]:border-0 [&>div]:pb-0">
          <SectionHeaderV2 title={title} help={CLOSE_TO_OFFER_HELP} badge={<span className="text-sm text-muted-foreground">{NONE}</span>} />
        </div>
      </section>
    );
  }

  return (
    <section className="glass-panel space-y-4 p-4" aria-label={title}>
      <SectionHeaderV2
        title={title}
        help={CLOSE_TO_OFFER_HELP}
        badge={canOpenAll ? <CountButton count={rows.length} label={countLabel} onClick={openAll} /> : undefined}
      />
      {!brief ? <TableSkeletonV2 rows={4} /> : (
        <CandidateNamesScope candidateIds={nameIds}>
          <DataTableV2
            columns={columns}
            data={pageRows}
            keyExtractor={row => row.key}
            sortColumn={sort.column ?? undefined}
            sortDirection={sort.direction}
            onSort={(column, direction) => { setSort({ column, direction }); setPage(0); }}
            onRowClick={row => openItem(row.item, evidence, openEvidence, showRole)}
            rowLabel={({ item }) => (showRole ? `${item.row.req.req_title || item.row.req.req_id}, ${stageWord(item.stage)}` : `${stageWord(item.stage)}, ${votesWord(item.votes)}`)}
            pagination={rows.length > ENTITY_LIST_PAGE_SIZE ? { page: pageIndex, pageSize: ENTITY_LIST_PAGE_SIZE, totalItems: rows.length, onPageChange: setPage } : undefined}
            caption={title}
          />
        </CandidateNamesScope>
      )}
    </section>
  );
}

export default CloseToOfferPanel;
