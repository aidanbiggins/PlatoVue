/** The recruiter's requisition table: its row, its columns and the helpers they use. */
import { Badge } from '../../common/controls';
import type { BespokeTableColumn } from '../../common/BespokeTable';
import { NA } from '../format';
import { RequisitionStatus } from '../../../types';
import type { ReqDetail } from '../../../types';
import { reqDisplayId } from '../../../services/reqDisplay';
import { InAppLink } from '../common/InAppLink';
import { EntityLink } from '../common/EntityLink';
import { GreenhouseReqLink } from '../../common/GreenhouseReqLink';
import { greenhouseJobUrl } from '../../../services/atsLinks';
import { linkablePersonId } from '../../../routes/entityPaths';

/** A req row whose age is unknown (null) when the req has no opened date. */
/** `complexityScored`: the metrics run scored this req; otherwise its 1.00 is the default weight. */
export type ReqDetailRow = Omit<ReqDetail, 'ageInDays'> & { ageInDays: number | null; complexityScored: boolean };

/** What the Req cell says when a Greenhouse-synced req has no number; the internal id sits in its title. */
const NO_REQ_NUMBER = 'No req number';

/** No number of its own and the id is the sync's internal key (a CSV import's id is its own number). */
function lacksReqNumber(req: { req_id: string; req_number?: string | null }): boolean {
  return !(req.req_number ?? '').trim() && greenhouseJobUrl({ req_id: req.req_id }) !== null;
}

/**
 * The Candidates and Complexity numbers as links. On a phone card the number
 * keeps the foreground colour the card gives values (muted is the desktop
 * cell's colour) and a 44x44 hit area that negative margins keep out of the
 * layout, so the number stays level with the Age beside it.
 */
const NUMBER_LINK_CLASS = 'tabular-nums -my-3 min-w-[44px] md:my-0 md:min-w-0 md:text-muted-foreground md:hover:text-primary';

/** Masks a person's name, leaving a blank owner alone. */
export function maskPerson(
  mask: (value: string, type?: 'name' | 'email' | 'id') => string,
  value: string,
): string {
  return value ? mask(value, 'name') : value;
}

/** This page's name, for "Back to Recruiter" on the role and hiring manager pages its names open. */
const FROM = 'Recruiter';

/**
 * The requisition table's columns. The page builds them once per change of
 * what they read (its useMemo), with the two links that open a row's
 * candidates and its complexity. The title and the hiring manager are
 * EntityLinks to their own pages.
 */
export function buildReqTableColumns({ openReqCandidates, openReqComplexity }: {
  openReqCandidates: (rd: ReqDetailRow) => void;
  openReqComplexity: (rd: ReqDetailRow) => void;
}): BespokeTableColumn<ReqDetailRow>[] {
  return [
    // The job in Greenhouse; a CSV or demo req prints its number alone. 44px
    // on a phone; from md up it keeps the line's height, as the other links
    // in the row do, so the rows stay the height they were.
    // Every link in this table keeps its 44px phone hit area out of the
    // layout with negative margins, so each card's text sits exactly where it
    // did as plain text. On the card the req number sits right under the
    // title: the number's hit area grows down (toward the labels), the
    // title's grows evenly, 12px each way, so it stays inside its own card (a
    // 24px reach up took taps on the card above's "More"). Where the two
    // overlap between the lines, the number, drawn later, takes the tap.
    // (A CSV or demo number is plain text and keeps no margins at all.)
    { key: 'reqId', header: 'Req', width: '136px', sortable: true, render: (rd) => <GreenhouseReqLink reqId={rd.req.req_id} reqNumber={rd.req.req_number} label={lacksReqNumber(rd.req) ? NO_REQ_NUMBER : reqDisplayId(rd.req)} title={lacksReqNumber(rd.req) ? rd.req.req_id : undefined} className={greenhouseJobUrl({ req_id: rd.req.req_id }) ? 'text-sm text-muted-foreground tabular-nums max-md:mt-0 max-md:-mb-6 max-md:items-start md:my-0 md:min-h-0' : 'text-sm text-muted-foreground tabular-nums'} /> },
    { key: 'title', header: 'Title', sortable: true, render: (rd) => (
      <EntityLink
        kind="role"
        id={rd.req.req_id}
        from={FROM}
        className="-my-3 items-center text-sm font-medium md:my-0"
        title={rd.req.req_title}
        aria-label={`Open role ${reqDisplayId(rd.req)} · ${rd.req.req_title}`}
      >
        <span className="block min-w-0 truncate">{rd.req.req_title}</span>
      </EntityLink>
    ) },
    // Wide enough for a level's code and the start of its name; a longer one is cut, and its title holds it whole.
    { key: 'level', header: 'Level', sortable: true, width: '124px', render: (rd) => <span className="block truncate text-muted-foreground" title={rd.req.level ?? undefined}>{rd.req.level}</span> },
    { key: 'hmName', header: 'HM', sortable: true, width: '180px', render: (rd) => linkablePersonId(rd.req.hiring_manager_id) && rd.hmName
      ? (
        <EntityLink
          kind="hm"
          id={rd.req.hiring_manager_id}
          from={FROM}
          className="-my-3 min-w-[44px] text-muted-foreground md:my-0 md:min-w-0"
          title={`Open ${rd.hmName} on Hiring managers`}
          aria-label={`Open ${rd.hmName} on Hiring managers`}
        >
          <span className="block min-w-0 truncate">{rd.hmName}</span>
        </EntityLink>
      )
      : <span className="block truncate text-muted-foreground" title={rd.hmName ?? undefined}>{rd.hmName}</span> },
    { key: 'ageInDays', header: 'Days open', align: 'right' as const, sortable: true, width: '96px', render: (rd) => {
      if (rd.ageInDays === null) {
        return <span className="text-muted-foreground" title="No opened date recorded">{NA}</span>;
      }
      // Aging colors are a risk signal for reqs still open; a closed req's
      // number is its time-to-close and stays neutral.
      const isOpen = rd.req.status === RequisitionStatus.Open;
      const tone = !isOpen
        ? 'text-muted-foreground'
        : rd.ageInDays > 90 ? 'text-destructive font-medium' : rd.ageInDays > 60 ? 'text-warning font-medium' : 'text-muted-foreground';
      return (
        <span className={`tabular-nums ${tone}`} title={isOpen ? 'Days open so far' : 'Days from opened to closed'}>
          {rd.ageInDays}d
        </span>
      );
    }},
    { key: 'candidateCount', header: 'All candidates', align: 'right' as const, sortable: true, width: '128px', cellClass: 'text-muted-foreground tabular-nums', render: (rd) => rd.candidateCount === 0
      ? rd.candidateCount.toLocaleString()
      : (
        <InAppLink
          className={NUMBER_LINK_CLASS}
          aria-label={`Open the ${rd.candidateCount.toLocaleString()} candidates on ${reqDisplayId(rd.req)}`}
          onClick={(event) => { event.stopPropagation(); openReqCandidates(rd); }}
        >
          {rd.candidateCount.toLocaleString()}
        </InAppLink>
      ) },
    { key: 'complexityScore', header: 'Complexity', align: 'right' as const, sortable: true, width: '112px', cellClass: 'text-muted-foreground tabular-nums', render: (rd) => (
      <InAppLink
        className={NUMBER_LINK_CLASS}
        aria-label={`How complexity ${rd.complexityScore.toFixed(2)}${rd.complexityScored ? '' : ' (default)'} for ${reqDisplayId(rd.req)} is calculated`}
        title={rd.complexityScored ? undefined : 'No complexity score; default weight 1.00'}
        onClick={(event) => { event.stopPropagation(); openReqComplexity(rd); }}
      >
        {rd.complexityScored ? rd.complexityScore.toFixed(2) : (
          // No score: the 1.00 is the default weight, not a computed one.
          <span className="inline-flex items-baseline gap-1 text-muted-foreground">
            {rd.complexityScore.toFixed(2)}
            <span className="text-micro text-muted-foreground">default</span>
          </span>
        )}
      </InAppLink>
    ) },
    { key: 'status', header: 'Status', sortable: true, width: '122px', render: (rd) => {
      const status = rd.req.status;
      const plain = status === RequisitionStatus.Open || status === RequisitionStatus.Closed;
      return (
        <span className="inline-flex flex-wrap items-center gap-1 text-sm">
          {plain
            ? <span className="text-muted-foreground">{status}</span>
            : <Badge tone={status === RequisitionStatus.OnHold ? 'warning' : 'destructive'}>{status === RequisitionStatus.OnHold ? 'On hold' : status}</Badge>}
          {rd.isStalled && <Badge tone="warning">Stalled</Badge>}
        </span>
      );
    }},
  ];
}
