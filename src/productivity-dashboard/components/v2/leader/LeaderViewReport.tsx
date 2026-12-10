/**
 * LeaderViewReport
 *
 * The Leader view, rendered. Presentational on purpose: it takes a pack whose
 * person names are already whatever they should be and reads no context, so
 * the same report renders inside the app (with every number opening its
 * rows through `open`) and on the public `/share/:token` page (where `open`
 * is absent and the tiles say so).
 *
 * Names link to their pages (common/EntityLink: departments, roles,
 * recruiters, hiring managers; the org tiles' people to their teams). The
 * shared link and the landing's example wrap the report in EntityLinksOff,
 * where every name renders as the same plain text it always was.
 */

import React, { useImperativeHandle, useMemo, useRef, useState } from 'react';
import { DataTableV2, type DataTableColumn } from '../table';
import type { SortDirection } from '../table';
import { KPICardV2, type KPIAccent } from '../KPICardV2';
import { LEADER_TILE_HELP } from '../kpiTileHelp';
import { LEADER_PANEL_HELP } from '../../../help/pageHelp/views';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { MobileKpiGrid } from '../MobileKpiGrid';
import { EmptyStateV2 } from '../EmptyStateV2';
import { Badge, Button, IconButton, Select, type ControlTone } from '../../common/controls';
import { ArrowDownWideNarrow, ArrowUpWideNarrow, Download, FileSpreadsheet } from 'lucide-react';
import { downloadLeaderRolesCsv, downloadLeaderRolesXlsx, leaderRolesExport } from '../../../services/leaderViewExport';
import { NA } from '../format';
import { RowReqNumberText } from '../../common/ReqNumberText';
import { rowReqLabel } from '../../../services/reqDisplay';
import { attachFeeders, groupLeaderRoles, leaderStageName, parseLeaderRoleGroupBy, LEADER_ROLE_GROUP_OPTIONS, LEADER_STATUS_LABEL, NO_TEAM, type LeaderRoleGroup, type LeaderRoleGroupBy, type LeaderViewOpeners, type LeaderViewPack, type LeaderRoleRow, type LeaderTeamRow, type LeaderRecruiterRow, type LeaderRoleStatus } from '../../../services/leaderViewService';
import { ChartPanel, LeaderMomentum, LeaderOrgTiles, LeaderPipelineByTeam, LEADER_VIEW_LINK_FROM as LINK_FROM } from './LeaderCharts';
import { useLeaderSnapshotDetail } from './LeaderSnapshotDetail';
import { PostedMarks, PostedLegend, postingUnknown } from './PostedMarks';
import { LeaderPipelineStands } from './LeaderPipelineStands';
import { LeaderRoleOffers } from './LeaderRoleOffers';
import { CandidateNamesScope } from '../common/CandidateLabel';
import { headcountLabel, HEADCOUNT_KIND_ORDER } from '../../../services/headcountKind';
import { useCompactPresentation } from '../../../contexts/CompactPresentationContext';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { PhoneStatStrip } from '../PhoneStatStrip';
import { ViewButton, ViewSheet, ViewSheetSection, ViewStateLine } from '../common/ViewSheet';
import { lowerFirst } from '../openReqWords';
import { EntityLink, useEntityLinksOn } from '../common/EntityLink';

export type { LeaderViewOpeners };

/** The open-roles files, in the order and grouping on screen: a phone's page ⋯ menu offers them. */
export interface LeaderRolesDownloads {
  csv: () => void;
  xlsx: () => Promise<void>;
}

export interface LeaderViewReportProps {
  pack: LeaderViewPack;
  /** The app's evidence openers. Absent on the login-free page, where the snapshot opens its own role-level detail. */
  open?: LeaderViewOpeners;
  /** How the open-roles table is grouped. Controlled when the page keeps it in the URL; the report keeps its own otherwise. */
  groupBy?: LeaderRoleGroupBy;
  onGroupByChange?: (value: LeaderRoleGroupBy) => void;
  /** The signed-in page's handle on the open-roles downloads (a phone's ⋯ menu holds them). */
  downloadsRef?: React.Ref<LeaderRolesDownloads>;
  /** A line the signed-in page adds under a phone's six numbers (what scopes them, with its set-up step). */
  stripNote?: React.ReactNode;
}

const STATUS_TONE: Record<LeaderRoleStatus, ControlTone> = {
  'Needs attention': 'warning',
  Paused: 'neutral',
  'No detected issues': 'success',
  'Unable to assess': 'info',
};

const STATUS_LABEL: Record<LeaderRoleStatus, string> = LEADER_STATUS_LABEL;

/**
 * The roles columns a phone's sort sheet starts at the low end, as a reader
 * expects them (names A to Z, the status order with Needs attention first,
 * headcount New first); every other column starts highest or latest first.
 */
const ROLE_SORT_STARTS_LOW = new Set(['reqNumber', 'headcount', 'team', 'hiringManagerName', 'recruiterName', 'status']);

/** The stored labels of the four stage buckets, in funnel order (the pack's pipeline[0..3]). */
const PIPELINE_BUCKETS = ['Review', 'Screen', 'Interview', 'Offer'] as const;

function fmtDate(date: Date | null): string {
  return date ? date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : NA;
}

function days(value: number | null): string {
  return value == null ? NA : `${Math.round(value)}d`;
}

function Section({ title, hint, help, actions, children, sectionRef }: { title: string; hint?: string; help?: React.ReactNode; actions?: React.ReactNode; children: React.ReactNode; sectionRef?: React.Ref<HTMLElement> }) {
  const compact = useCompactPresentation();
  return (
    <section ref={sectionRef} className="glass-panel overflow-hidden" style={sectionRef ? { scrollMarginTop: 'var(--filter-bar-h, 0px)' } : undefined}>
      <div className="px-4 pt-3">
        <SectionHeaderV2
          title={title}
          subtitle={hint && !compact ? hint : undefined} // caption-ok: a state or a scope only ("No open role has a department recorded.", "All in <department>")
          help={help}
          actions={actions}
        />
      </div>
      {children}
    </section>
  );
}

function useSorted<T>(rows: T[], initial: string, value: (row: T, column: string) => string | number | null) {
  const [sortColumn, setSortColumn] = useState(initial);
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const sorted = useMemo(() => [...rows].sort((first, second) => {
    const a = value(first, sortColumn); const b = value(second, sortColumn);
    if (a === b) return 0;
    if (a === null || a === undefined) return 1;
    if (b === null || b === undefined) return -1;
    const cmp = a < b ? -1 : 1;
    return sortDirection === 'asc' ? cmp : -cmp;
  }), [rows, sortColumn, sortDirection, value]);
  return { sorted, sortColumn, sortDirection, onSort: (column: string, direction: SortDirection) => { setSortColumn(column); setSortDirection(direction); } };
}

/** Roles in a group the ATS marks Open, and the on-hold ones listed beside them (not counted). */
const pausedIn = (roles: LeaderRoleRow[]) => roles.filter(role => role.status === 'Paused').length;
const openIn = (roles: LeaderRoleRow[]) => roles.length - pausedIn(roles);

export function LeaderViewReport({ pack, open: appOpen, groupBy: groupByProp, onGroupByChange, downloadsRef, stripNote }: LeaderViewReportProps) {
  const { summary, windows } = pack;
  // The public landing's example: the tiles, where the pipeline stands and
  // every open role in the columns a leader reads first; the rest of the
  // report and its method notes stay on the real page.
  const compact = useCompactPresentation();
  // A phone in the app or on a shared link (below 768; the landing's example
  // is unchanged): the roles' sort, grouping and Posted key in one View
  // sheet, and (in the app) the downloads in the page's ⋯ menu and the six
  // numbers in one strip. A shared link keeps its tiles: it has no page help
  // to hold each tile's "?".
  const phone = useIsMobile() && !compact;
  const phoneStrip = phone && !!appOpen;
  const [viewSheetOpen, setViewSheetOpen] = useState(false);
  const snapshot = useLeaderSnapshotDetail(pack);
  // Off on a shared link and the landing (EntityLinksOff): names stay the plain text they were.
  const linksOn = useEntityLinksOn();
  // The roles' offer lines, and the names in them: the signed-in page only,
  // which opens them (a shared pack carries none).
  const openOffer = compact ? undefined : appOpen?.offer;
  const open = appOpen ?? snapshot.open;

  // `opens` ends a phone strip button's name: what a tap shows. A tile's
  // `sub` is a figure or a scope only; what a tile counts is in its "?".
  // `spoken` is that count's one line for a screen reader, in the button's name only.
  const tiles: { label: string; value: string; sub?: string; accent: KPIAccent; helpText: string; onClick: () => void; opens: string; spoken?: string }[] = [
    {
      opens: 'View the roles',
      helpText: LEADER_TILE_HELP.openRoles,
      label: 'Open roles',
      value: summary.openRoles.toLocaleString(),
      // Roles the ATS marks Open, the same count as Open Req Status. On-hold
      // roles are listed in the table as Paused and named here, not counted.
      sub: [
        summary.paused > 0 ? `${summary.paused.toLocaleString()} on hold, not counted` : null,
        summary.remaining == null ? 'openings to fill not settled in the ATS' : `${summary.remaining.toLocaleString()} openings to fill`,
        summary.postedCareers != null ? `${summary.postedCareers.toLocaleString()} on the careers page` : null,
        summary.feeders > 0 ? `${summary.feeders.toLocaleString()} possible feeder ${summary.feeders === 1 ? 'req' : 'reqs'} behind ${summary.feederParents.toLocaleString()} posted` : null,
      ].filter(Boolean).join(' · '),
      accent: 'info',
      onClick: open.openRoles,
    },
    {
      opens: 'View the roles',
      spoken: 'Waiting longer than usual, or not moving',
      helpText: LEADER_TILE_HELP.needAttention,
      label: 'Need attention',
      value: summary.needsAttention.toLocaleString(),
      accent: summary.needsAttention > 0 ? 'warning' : 'success',
      onClick: open.attention,
    },
    {
      opens: 'View the applications',
      spoken: 'Active applications on open roles',
      helpText: LEADER_TILE_HELP.inPipeline,
      label: 'In pipeline',
      value: summary.active.toLocaleString(),
      accent: 'info',
      onClick: open.active,
    },
    {
      opens: 'View the hires',
      spoken: `Hired on roles in scope, last ${windows.hiresDays} days`,
      helpText: LEADER_TILE_HELP.hires,
      label: `Hires · last ${windows.hiresDays} days`,
      value: summary.hires.toLocaleString(),
      // No line: the label already names the window. Offers awaiting an
      // answer are a different count; the Hiring momentum caption carries
      // it, and this tile's drawer lists them.
      // A count with no target to be judged against: no status stripe. Only
      // Need attention carries one, so the stripe on the row means something.
      accent: 'info',
      onClick: open.hires,
    },
    // Accepted, not started: hires whose start date is still ahead. A pack
    // made before this existed has no count, and no tile.
    ...(summary.pendingStarts === undefined ? [] : [{
      opens: 'View the starts',
      spoken: 'Hires whose start date is still ahead',
      helpText: LEADER_TILE_HELP.pendingStarts,
      label: 'Pending starts',
      value: summary.pendingStarts == null ? NA : summary.pendingStarts.toLocaleString(),
      sub: summary.pendingStarts == null ? 'no start dates recorded' : pack.pendingStarts?.[0] ? `next on ${pack.pendingStarts[0].startsOn.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}` : undefined,
      accent: 'info' as KPIAccent,
      onClick: open.starts,
    }]),
    {
      opens: 'View the roles filled',
      helpText: LEADER_TILE_HELP.timeToFill,
      label: 'Median time to fill',
      value: days(summary.timeToFillMedian),
      sub: summary.timeToFillSample > 0 ? `${summary.timeToFillSample.toLocaleString()} ${summary.timeToFillSample === 1 ? 'hire' : 'hires'} in the last 12 months` : 'no hires in the last 12 months',
      accent: 'info',
      onClick: open.timeToFill,
    },
    {
      opens: 'View the roles',
      helpText: LEADER_TILE_HELP.daysOpen,
      label: 'Median days open',
      value: days(summary.daysOpenMedian),
      sub: summary.daysOpenMeasured > 0 ? `${summary.daysOpenMeasured.toLocaleString()} open ${summary.daysOpenMeasured === 1 ? 'role' : 'roles'} with an opening date` : 'no open role has an opening date',
      accent: 'info',
      onClick: open.daysOpen,
    },
  ];

  const tileSub = (label: string) => tiles.find(tile => tile.label === label)?.sub;

  const teamValue = (row: LeaderTeamRow, column: string): string | number | null => {
    switch (column) {
      case 'team': return row.team;
      case 'remaining': return row.remaining;
      case 'needsAttention': return row.needsAttention;
      case 'active': return row.active;
      case 'late': return row.late;
      case 'hires': return row.hires;
      case 'recruiters': return row.recruiters.length;
      default: return row.openRoles;
    }
  };
  const teams = useSorted(pack.teams, 'openRoles', teamValue);
  const teamColumns: DataTableColumn<LeaderTeamRow>[] = [
    { key: 'team', header: 'Department', sortable: true, cellClass: 'text-sm text-foreground min-w-[13rem]', render: row => <EntityLink kind="department" id={row.team} from={LINK_FROM}>{row.team}</EntityLink> },
    { key: 'openRoles', header: 'Open roles', sortable: true, align: 'right', cellClass: 'tabular-nums text-sm whitespace-nowrap', render: row => <span>{row.openRoles.toLocaleString()}{row.feeders > 0 ? <span className="text-xs text-muted-foreground font-sans"> · {row.feeders} feeder</span> : null}</span> },
    { key: 'remaining', header: 'To fill', sortable: true, align: 'right', cellClass: 'tabular-nums text-sm', render: row => (row.remaining == null ? NA : row.remaining.toLocaleString()) },
    { key: 'needsAttention', header: 'Need attention', sortable: true, align: 'right', cellClass: 'tabular-nums text-sm', render: row => (row.needsAttention ? <span className="text-warning">{row.needsAttention}</span> : '0') },
    { key: 'active', header: 'In pipeline', sortable: true, align: 'right', cellClass: 'tabular-nums text-sm', render: row => row.active.toLocaleString() },
    { key: 'late', header: 'Interview or offer', sortable: true, align: 'right', cellClass: 'tabular-nums text-sm', render: row => row.late.toLocaleString() },
    { key: 'hires', header: `Hires · ${windows.hiresDays}d`, sortable: true, align: 'right', cellClass: 'tabular-nums text-sm', render: row => row.hires.toLocaleString() },
    { key: 'recruiters', header: 'Recruiters', sortable: true, cellClass: 'text-xs text-muted-foreground', render: row => <RecruiterList recruiters={row.recruiters} /> },
  ];

  const recruiterValue = (row: LeaderRecruiterRow, column: string): string | number | null => {
    switch (column) {
      case 'name': return row.name;
      case 'teams': return row.teams.length;
      case 'remaining': return row.remaining ?? null;
      case 'needsAttention': return row.needsAttention ?? null;
      case 'active': return row.active ?? null;
      default: return row.openRoles;
    }
  };
  const recruiters = useSorted(pack.recruiters, 'openRoles', recruiterValue);
  const [recruiterPage, setRecruiterPage] = useState(0);
  const RECRUITER_PAGE = 10;
  // When every recruiter covers the same departments, a column repeating it
  // on every row says nothing; the section says it once instead. No
  // department at all is already said over Every open role.
  const teamLists = pack.recruiters.map(row => row.teams.join(', '));
  const sharedTeams = teamLists.length > 1 && teamLists.every(teams => teams === teamLists[0]) ? teamLists[0] : null;
  const recruiterHint = sharedTeams === null || sharedTeams === NO_TEAM ? undefined : `All in ${sharedTeams}`;
  // With fewer than two departments there is no Teams table, so the Recruiters
  // table carries the columns that table would have: to fill, need attention, in pipeline.
  const showTeams = pack.teams.length >= 2;
  const recruiterColumns: DataTableColumn<LeaderRecruiterRow>[] = [
    { key: 'name', header: 'Recruiter', sortable: true, width: sharedTeams === null ? '40%' : undefined, cellClass: 'text-sm text-foreground', render: row => <EntityLink kind="recruiter" id={row.id} from={LINK_FROM}>{row.name}</EntityLink> },
    { key: 'openRoles', header: 'Open roles', sortable: true, align: 'right', width: sharedTeams === null ? '8rem' : undefined, cellClass: 'tabular-nums text-sm', render: row => row.openRoles.toLocaleString() },
    { key: 'remaining', header: 'To fill', sortable: true, align: 'right', hidden: showTeams, cellClass: 'tabular-nums text-sm', render: row => (row.remaining == null ? NA : row.remaining.toLocaleString()) },
    { key: 'needsAttention', header: 'Need attention', sortable: true, align: 'right', hidden: showTeams, cellClass: 'tabular-nums text-sm', render: row => (row.needsAttention == null ? NA : row.needsAttention ? <span className="text-warning">{row.needsAttention}</span> : '0') },
    { key: 'active', header: 'In pipeline', sortable: true, align: 'right', hidden: showTeams, cellClass: 'tabular-nums text-sm', render: row => (row.active == null ? NA : row.active.toLocaleString()) },
    { key: 'teams', header: 'Departments covered', sortable: true, hidden: sharedTeams !== null, cellClass: 'text-xs text-muted-foreground', render: row => <NameList items={row.teams.map(team => ({ key: team, name: team, link: <EntityLink kind="department" id={team} from={LINK_FROM}>{team}</EntityLink> }))} /> },
  ];
  const pagedRecruiters = recruiters.sorted.slice(recruiterPage * RECRUITER_PAGE, (recruiterPage + 1) * RECRUITER_PAGE);

  const roleValue = (row: LeaderRoleRow, column: string): string | number | null => {
    switch (column) {
      case 'reqNumber': return row.reqNumber;
      case 'team': return row.team;
      case 'hiringManagerName': return row.hiringManagerName;
      case 'recruiterName': return row.recruiterName;
      // New, backfill, unbudgeted, then the rest by what the source wrote.
      case 'headcount': return row.headcount ? `${HEADCOUNT_KIND_ORDER.indexOf(row.headcount)}:${headcountLabel(row.headcount, row.headcountRecorded ?? null)}` : null;
      case 'status': return `${row.status === 'Needs attention' ? '0' : row.status === 'Paused' ? '3' : '1'}:${row.furthest}`;
      case 'daysOpen': return row.daysOpen;
      case 'remaining': return row.remaining;
      case 'active': return row.active;
      case 'posted': return (row.posted.careers === true ? 4 : 0) + (row.posted.linkedin > 0 ? 2 : 0) + (row.posted.indeed > 0 ? 1 : 0);
      case 'pipeline': return row.active;
      case 'review': return row.pipeline[0] ?? 0;
      case 'screen': return row.pipeline[1] ?? 0;
      case 'interview': return row.pipeline[2] ?? 0;
      case 'offer': return row.pipeline[3] ?? 0;
      case 'lastActivity': return row.lastActivity?.at.getTime() ?? null;
      default: return row.daysOpen;
    }
  };
  const [roleSort, setRoleSort] = useState<{ column: string; direction: SortDirection } | null>(null);
  // The Excel library loads on the click; if it cannot, the button says so.
  const [xlsxFailed, setXlsxFailed] = useState(false);
  const roles = useMemo(() => {
    if (!roleSort) return attachFeeders(pack.roles);
    return attachFeeders([...pack.roles].sort((first, second) => {
      const a = roleValue(first, roleSort.column); const b = roleValue(second, roleSort.column);
      if (a === b) return 0;
      if (a === null || a === undefined) return 1;
      if (b === null || b === undefined) return -1;
      const cmp = a < b ? -1 : 1;
      return roleSort.direction === 'asc' ? cmp : -cmp;
    }));
  }, [pack.roles, roleSort]);
  const [rolePage, setRolePage] = useState(0);
  const ROLE_PAGE = 25;
  // A new page of roles starts at the table's top, under the sticky filter
  // bar, instead of leaving the reader at the bottom of the new page.
  const rolesTop = useRef<HTMLElement | null>(null);
  const goToRolePage = (page: number) => { setRolePage(page); rolesTop.current?.scrollIntoView?.({ block: 'start' }); };
  // Group by: the page may keep it in the URL so a link carries it; the
  // report keeps its own when it does not.
  const [groupByState, setGroupByState] = useState<LeaderRoleGroupBy>('none');
  const groupBy = groupByProp ?? groupByState;
  const setGroupBy = (value: LeaderRoleGroupBy) => { setGroupByState(value); onGroupByChange?.(value); setRolePage(0); };
  const roleGroups = useMemo(() => (groupBy === 'none' ? null : groupLeaderRoles(roles, groupBy)), [roles, groupBy]);
  // The same files the header buttons give, in the order and grouping on screen.
  useImperativeHandle(downloadsRef, () => ({
    csv: () => downloadLeaderRolesCsv(leaderRolesExport(pack, roles, groupBy)),
    xlsx: () => downloadLeaderRolesXlsx(leaderRolesExport(pack, roles, groupBy)),
  }), [pack, roles, groupBy]);
  // The Posted column says something only when some role's posting is known;
  // Department only when some role has one. Each is said once in the hint instead.
  const showPosted = pack.roles.some(role => !postingUnknown(role.posted));
  const noDepartments = pack.roles.length > 0 && pack.roles.every(role => role.team === NO_TEAM);
  const roleColumns: DataTableColumn<LeaderRoleRow>[] = [
    { key: 'reqNumber', header: 'Role', sortable: true, render: row => (
      <div className={row.feederOf ? 'pl-4 border-l-2 border-border/60' : undefined}>
        <div className="tabular-nums text-xs text-muted-foreground">{row.feederOf ? '↳ ' : ''}<RowReqNumberText row={row} /></div>
        <div className={`text-sm break-words md:truncate md:max-w-[260px] ${row.feederOf ? 'text-muted-foreground' : 'text-foreground'}`} title={row.title}>{linksOn ? <EntityLink kind="role" id={row.reqId} from={LINK_FROM}><span className="min-w-0 md:truncate">{row.title}</span></EntityLink> : row.title}</div>
        {row.feederReqIds.length > 0 && <div className="text-micro text-muted-foreground">+{row.feederReqIds.length} possible feeder {row.feederReqIds.length === 1 ? 'req' : 'reqs'} behind this search</div>}
      </div>
    ) },
    { key: 'posted', header: 'Posted', sortable: true, hidden: !showPosted, cellClass: 'whitespace-nowrap', render: row => <PostedMarks posted={row.posted} /> },
    { key: 'headcount', header: 'Headcount', sortable: true, cellClass: 'text-xs whitespace-nowrap', render: row => <HeadcountCell row={row} /> },
    { key: 'team', header: 'Department', sortable: true, hidden: noDepartments, cellClass: 'text-xs text-muted-foreground min-w-[8rem]', render: row => <EntityLink kind="department" id={row.team} from={LINK_FROM}>{row.team}</EntityLink> },
    { key: 'hiringManagerName', header: 'Hiring manager', sortable: true, cellClass: 'text-xs text-muted-foreground whitespace-nowrap', render: row => <EntityLink kind="hm" id={row.hiringManagerId} from={LINK_FROM}>{row.hiringManagerName}</EntityLink> },
    { key: 'recruiterName', header: 'Recruiter', sortable: true, cellClass: 'text-xs text-muted-foreground whitespace-nowrap', render: row => <EntityLink kind="recruiter" id={row.recruiterId} from={LINK_FROM}>{row.recruiterName}</EntityLink> },
    { key: 'status', header: 'Status', sortable: true, render: row => {
      // Offer lines under the status lead with where the role stands ("Offer
      // out", "At Offer, nothing sent"), so the cell does not say it twice.
      const offerLines = !!openOffer && !!row.offers?.length;
      return (
        <div>
          {row.feederOf && <Badge tone="neutral">Possible feeder of {rowReqLabel(row.feederOf)}</Badge>}
          {row.status === 'Needs attention' || row.status === 'Paused'
            ? <Badge tone={STATUS_TONE[row.status]}>{STATUS_LABEL[row.status]}</Badge>
            : !offerLines && <span className="text-sm text-foreground">{row.furthest}</span>}
          {/* The detail is the reason ("56 business days without
              movement"): it keeps a real width and wraps to a second line
              rather than losing its last words to an ellipsis on every row. */}
          {!compact && <div className="text-micro text-muted-foreground mt-1 md:w-60 md:line-clamp-2" title={row.statusDetail}>
            {(row.status === 'Needs attention' || row.status === 'Paused') && !offerLines ? `${row.furthest} · ${row.statusDetail}` : row.statusDetail}
          </div>}
          {/* Who is at the offer step and when the offer lapses: the signed-in page only (it opens them). */}
          {openOffer && <LeaderRoleOffers row={row} today={pack.asOf} onOpen={openOffer} />}
        </div>
      );
    } },
    { key: 'daysOpen', header: 'Days open', sortable: true, align: 'right', cellClass: 'tabular-nums text-sm', render: row => (row.daysOpen == null ? NA : row.daysOpen.toLocaleString()) },
    { key: 'remaining', header: 'To fill', sortable: true, align: 'right', cellClass: 'tabular-nums text-sm', render: row => (row.remaining == null ? NA : row.remaining.toLocaleString()) },
    // One cell for the whole pipeline: the active count, and under it the
    // four stage buckets in funnel order. The hover and the screen reader
    // read the buckets by name. Sorts by the active count.
    { key: 'pipeline', header: 'Pipeline', sortable: true, align: 'right', cellClass: 'text-sm tabular-nums', title: 'Active applications, then Review · Recruiter screen · Interviews (HM screen–final) · Offer', render: row => {
      const buckets = PIPELINE_BUCKETS.map((label, index) => `${leaderStageName(label)} ${(row.pipeline[index] ?? 0).toLocaleString()}`);
      return (
        <span title={`${buckets.join(' · ')}${row.pipeline[4] > 0 ? ` · ${row.pipeline[4]} in an unmapped stage` : ''}`}>
          <span className="block text-foreground">{row.active.toLocaleString()}{row.pipeline[4] > 0 ? <span className="text-muted-foreground">*</span> : null}</span>
          <span className="block text-micro text-muted-foreground whitespace-nowrap" aria-hidden="true">{PIPELINE_BUCKETS.map((_, index) => (row.pipeline[index] ?? 0).toLocaleString()).join(' · ')}</span>
          <span className="sr-only">{buckets.join(', ')}</span>
        </span>
      );
    } },
    { key: 'lastActivity', header: 'Last activity', sortable: true, cellClass: 'text-xs text-muted-foreground whitespace-nowrap', render: row => (row.lastActivity ? `${fmtDate(row.lastActivity.at)} · ${row.lastActivity.label}` : NA) },
    { key: 'nextAction', header: 'Next step', cellClass: 'text-xs text-muted-foreground', render: row => row.nextAction },
  ];
  const pagedRoles = roles.slice(rolePage * ROLE_PAGE, (rolePage + 1) * ROLE_PAGE);
  // The names in the offer lines, for the roles on screen only: every role
  // when grouped (groups do not page), else this page's.
  const offerIds = openOffer ? (roleGroups ? roles : pagedRoles).flatMap(role => (role.offers ?? []).map(offer => offer.candidateId)) : [];
  const withOfferNames = (node: React.ReactNode) => (openOffer ? <CandidateNamesScope candidateIds={offerIds} notice={false}>{node}</CandidateNamesScope> : node);
  // The landing's example: the columns a leader reads first, To fill only
  // when it says something (not when every role has one opening left).
  const sameToFill = pack.roles.length > 0 && pack.roles.every(role => role.remaining === 1);
  const COMPACT_ROLE_COLUMNS = new Set(['reqNumber', 'team', 'hiringManagerName', 'recruiterName', 'status', 'daysOpen', ...(sameToFill ? [] : ['remaining'])]);
  const shownRoleColumns = (compact ? roleColumns.filter(column => COMPACT_ROLE_COLUMNS.has(column.key)) : roleColumns).filter(column => !column.hidden);
  // The full table sizes to its columns (no fixed minimum), so it fits a
  // 1440px screen without a sideways scroll; the landing's compact table keeps its width.
  const roleTableWidth = compact ? '760px' : undefined;
  // The caption names the columns on screen.
  const roleCaption = compact
    ? `Open roles with ${shownRoleColumns.filter(column => column.key !== 'reqNumber').map(column => column.header.toLowerCase()).join(', ')}`
    : 'Open roles with where each is posted, department, people, status, days open, openings to fill and applications at each stage';
  // On a phone the landing's cards show three roles first, the people one tap away.
  const roleCards = compact
    ? { titleKey: 'reqNumber', subtitleKey: 'team', primaryKeys: ['status', 'daysOpen'], disclosureLabel: 'People', mobilePageSize: 3, defaultSortLabel: 'Needs attention first' }
    // Status takes the card's width: its reason and any offer lines read as lines, not a narrow column.
    : { titleKey: 'reqNumber', primaryKeys: ['status', 'posted', 'daysOpen', 'team'], wideKeys: ['status', 'team'], disclosureLabel: 'Pipeline, people and next step', defaultSortLabel: 'Needs attention first' };

  // A phone's View sheet: the sort, grouping and Posted key the roles header
  // and the card list carry on wider screens, said in one line under the header.
  const sortOptions = [{ value: 'priority', label: 'Needs attention first' }, ...shownRoleColumns.filter(column => column.sortable).map(column => ({ value: column.key, label: column.header }))];
  // The order said the way Open req status says it ("Days open, longest
  // first"): names A to Z, days longest first, dates newest first, counts highest first.
  const sortWords = roleSort
    ? `${sortOptions.find(option => option.value === roleSort.column)?.label ?? roleSort.column}, ${ROLE_SORT_STARTS_LOW.has(roleSort.column)
      ? (roleSort.direction === 'asc' ? 'A to Z' : 'Z to A')
      : roleSort.column === 'daysOpen' ? (roleSort.direction === 'desc' ? 'longest first' : 'shortest first')
      : roleSort.column === 'lastActivity' ? (roleSort.direction === 'desc' ? 'newest first' : 'oldest first')
      : (roleSort.direction === 'desc' ? 'highest first' : 'lowest first')}`
    : 'Needs attention first';
  const groupWords = groupBy === 'none' ? 'not grouped' : `grouped by ${lowerFirst(LEADER_ROLE_GROUP_OPTIONS.find(option => option.value === groupBy)?.label ?? groupBy)}`;
  const roleViewState = pack.roles.length > 1 ? `${sortWords} · ${groupWords}` : sortWords;
  const setSort = (next: { column: string; direction: SortDirection } | null) => { setRoleSort(next); setRolePage(0); };
  // Picking a column starts it in its natural direction; picking the column
  // already chosen changes nothing (the button beside it reverses it).
  const pickSort = (value: string) => {
    if (value === (roleSort?.column ?? 'priority')) return;
    setSort(value === 'priority' ? null : { column: value, direction: ROLE_SORT_STARTS_LOW.has(value) ? 'asc' : 'desc' });
  };
  // A phone's roles title row is the list's control row (title left, View
  // right, at 360px too), so the one state line it can carry (why there is no
  // Department column) moves under the list.
  const phoneRolesView = phone && pack.roles.length > 0;
  const departmentsNote = noDepartments ? 'No open role has a department recorded.' : undefined;
  // The sheet owns the sort on a phone.
  const phoneCards = { ...roleCards, sortControl: 'none' as const };

  const pipelineTotal = pack.pipeline.reduce((sum, stage) => sum + stage.count, 0);
  const departmentsWithPipeline = pack.teams.filter(team => team.active > 0).length;

  return (
    <div className="space-y-4">
      {phoneStrip ? (
        // All at once, three across, each opening its rows. A tile's line
        // goes in its button's name; the two that change how a number reads
        // (what Open roles leaves out, the samples behind the medians) stay
        // as the note under the strip. Each tile's "?" is in the page's "?".
        <section aria-label="The headline numbers" className="space-y-1">
          <PhoneStatStrip columns={3} valueSize="md" stats={tiles.map(tile => ({
            label: tile.label,
            value: tile.value,
            name: [`${tile.label}: ${tile.value}`, tile.spoken, tile.sub, tile.opens].filter(Boolean).join('. '),
            onClick: tile.onClick,
            tone: tile.accent === 'warning' ? 'text-warning' : undefined,
          }))} />
          <p className="px-1 pt-1 text-xs text-muted-foreground">{tiles[0].sub}</p>
          <p className="px-1 text-xs text-muted-foreground">Median time to fill: {tileSub('Median time to fill')} · Median days open: {tileSub('Median days open')}{/* caption-ok: the samples behind the two medians, figures */}</p>
          {stripNote}
        </section>
      ) : <MobileKpiGrid mobileVisible={4} desktopCols={tiles.length === 7 ? 'sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 sm:gap-3' : 'sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 sm:gap-3'}>
        {tiles.map(tile => (
          <KPICardV2 key={tile.label} label={tile.label} value={tile.value} subtitle={tile.sub} accent={tile.accent} helpText={tile.helpText} onClick={tile.onClick} />
        ))}
      </MobileKpiGrid>}

      {/* The landing's example leaves it out: the tiles and the roles tell its story. */}
      {!compact && <Section title="Where the pipeline stands" help={LEADER_PANEL_HELP.pipelineStands}>
        <div className="p-4">
          {pipelineTotal === 0 ? (
            <EmptyStateV2 size="sm" title="No active applications" description="No open role in this scope has an application in play." />
          ) : (
            <LeaderPipelineStands stages={pack.pipeline} onStage={open.stage} onBand={open.stageWait} />
          )}
        </div>
      </Section>}

      <Section
        sectionRef={rolesTop}
        title="Every open role"
        // A phone with roles says it under the list.
        hint={phoneRolesView ? undefined : departmentsNote}
        help={LEADER_PANEL_HELP.everyOpenRole}
        actions={phone ? (pack.roles.length > 0 ? <ViewButton state={roleViewState} onClick={() => setViewSheetOpen(true)} /> : undefined) : !compact && (pack.roles.length > 1 || (appOpen && pack.roles.length > 0)) ? (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {pack.roles.length > 1 && (
              // One picker, not a six-way track: the header slot is narrow and
              // the choice is made once, so it reads as a label and a value.
              <div className="flex items-center gap-2">
                <span id="leader-roles-group-by" className="text-xs text-muted-foreground whitespace-nowrap">Group by</span>
                <Select
                  id="leader-roles-group-by-select"
                  labelledBy="leader-roles-group-by"
                  value={groupBy}
                  onChange={value => setGroupBy(parseLeaderRoleGroupBy(value))}
                  options={LEADER_ROLE_GROUP_OPTIONS.map(option => ({ value: option.value, label: option.label }))}
                  className="w-44"
                />
              </div>
            )}
            {/* Downloads are for the signed-in page. The login-free page lists
                roles on purpose and offers no file; that policy is tested. A
                phone has them in the page's ⋯ menu. */}
            {appOpen && pack.roles.length > 0 && !phone && (
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="sm" icon={Download} aria-label="Export open roles as CSV" onClick={() => downloadLeaderRolesCsv(leaderRolesExport(pack, roles, groupBy))}>CSV</Button>
                <Button variant="ghost" size="sm" icon={FileSpreadsheet} aria-label="Export open roles as Excel" onClick={() => { setXlsxFailed(false); downloadLeaderRolesXlsx(leaderRolesExport(pack, roles, groupBy)).catch(() => setXlsxFailed(true)); }}>Excel</Button>
                {xlsxFailed && <span role="alert" className="text-xs text-destructive">Excel download failed. Reload the page and try again.</span>}
              </div>
            )}
          </div>
        ) : undefined}
      >
        {/* A phone says how the list is set, in place: a choice rewrites the line and never moves the list. */}
        {phoneRolesView && <div className="border-b border-border/60 px-3 pb-1"><ViewStateLine>{roleViewState}</ViewStateLine></div>}
        {/* The key to the Posted column, where the column is read; the
            landing's compact table leaves that column out. A phone has it in the View sheet. */}
        {!compact && !phone && showPosted && <div className="px-4 py-2 border-b border-border/60"><PostedLegend /></div>}
        {withOfferNames(roleGroups ? roleGroups.map(group => (
          <div key={group.key} data-testid="role-group">
            {/* The rows are right below the numbers, so the header is a summary, not another tile. */}
            <div className="px-4 py-2 border-b border-border/60 bg-muted/30 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-sm font-medium text-foreground"><GroupName group={group} by={groupBy} /></span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {openIn(group.roles)} {openIn(group.roles) === 1 ? 'role' : 'roles'}{pausedIn(group.roles) > 0 ? ` + ${pausedIn(group.roles)} on hold, not counted` : ''} · {group.toFill.toLocaleString()} to fill{group.toFillUnknown > 0 ? ` (${group.toFillUnknown} unknown)` : ''} · {group.attention} need attention · {group.active.toLocaleString()} active
              </span>
            </div>
            <DataTableV2<LeaderRoleRow>
              columns={shownRoleColumns}
              data={group.roles}
              keyExtractor={row => row.reqId}
              sortColumn={roleSort?.column ?? 'priority'}
              sortDirection={roleSort?.direction ?? 'desc'}
              onSort={(column, direction) => { setRoleSort({ column, direction }); setRolePage(0); }}
              onRowClick={open.role}
              rowLabel={row => `${rowReqLabel(row)} · ${STATUS_LABEL[row.status]}${row.feederOf ? ` · possible feeder of ${rowReqLabel(row.feederOf)}` : ''}`}
              mobileCards={phone ? phoneCards : roleCards}
              minWidth={roleTableWidth}
              fixedLayout={false}
              stickyFirstColumn={!compact}
              caption={`Open roles grouped under ${group.label}: ${compact ? roleCaption.replace(/^Open roles with /, '') : 'where each is posted, department, people, status, days open, openings to fill and applications at each stage'}`}
            />
          </div>
        )) : (
          <DataTableV2<LeaderRoleRow>
            columns={shownRoleColumns}
            data={pagedRoles}
            keyExtractor={row => row.reqId}
            sortColumn={roleSort?.column ?? 'priority'}
            sortDirection={roleSort?.direction ?? 'desc'}
            onSort={(column, direction) => { setRoleSort({ column, direction }); setRolePage(0); }}
            onRowClick={open.role}
            rowLabel={row => `${rowReqLabel(row)} · ${STATUS_LABEL[row.status]}${row.feederOf ? ` · possible feeder of ${rowReqLabel(row.feederOf)}` : ''}`}
            pagination={{ page: rolePage, pageSize: ROLE_PAGE, totalItems: roles.length, onPageChange: goToRolePage }}
            emptyState={<EmptyStateV2 size="sm" title="No open roles in this scope" />}
            // The status cell carries a line of detail, so it goes in the body, not
            // the top-right badge slot, where it would squeeze the title out.
            // The page is the unit on a phone too: the pager pages, with no Show more inside a page.
            mobileCards={phone ? { ...phoneCards, mobilePageSize: 0 } : roleCards}
            minWidth={roleTableWidth}
            fixedLayout={false}
            stickyFirstColumn={!compact}
            caption={roleCaption}
          />
        ))}
        {phoneRolesView && departmentsNote && <p className="border-t border-border/60 px-4 py-3 text-xs text-muted-foreground">{departmentsNote}</p>}
      </Section>
      {phone && <ViewSheet open={viewSheetOpen} onClose={() => setViewSheetOpen(false)} subtitle="Every open role">
        <ViewSheetSection label="Sort by" labelId="leader-roles-sheet-sort">
          <div className="flex items-center gap-2">
            <Select id="leader-roles-sheet-sort-select" labelledBy="leader-roles-sheet-sort" className="min-w-0 flex-1" value={roleSort?.column ?? 'priority'} onChange={pickSort} options={sortOptions} />
            {/* The card list's direction switch, beside the column it reverses. */}
            {roleSort && <IconButton aria-label={roleSort.direction === 'desc' ? 'Sort ascending' : 'Sort descending'} onClick={() => setSort({ column: roleSort.column, direction: roleSort.direction === 'desc' ? 'asc' : 'desc' })}>
              {roleSort.direction === 'desc' ? <ArrowDownWideNarrow className="h-4 w-4" aria-hidden="true" /> : <ArrowUpWideNarrow className="h-4 w-4" aria-hidden="true" />}
            </IconButton>}
          </div>
        </ViewSheetSection>
        {pack.roles.length > 1 && <ViewSheetSection label="Group by" labelId="leader-roles-sheet-group">
          <Select id="leader-roles-sheet-group-select" labelledBy="leader-roles-sheet-group" value={groupBy} onChange={value => setGroupBy(parseLeaderRoleGroupBy(value))} options={LEADER_ROLE_GROUP_OPTIONS.map(option => ({ value: option.value, label: option.label }))} />
        </ViewSheetSection>}
        {showPosted && <ViewSheetSection label="Posted"><PostedLegend /></ViewSheetSection>}
      </ViewSheet>}

      {!compact && pack.orgTree.rootId && (
        <ChartPanel title="Where the open roles sit in the org" help={LEADER_PANEL_HELP.orgTiles}>
          <LeaderOrgTiles rootId={pack.orgTree.rootId} nodes={pack.orgTree.nodes} hiresDays={windows.hiresDays} onOpen={open.orgNode} onScope={appOpen ? open.scopeTo : undefined} />
        </ChartPanel>
      )}

      {/* One department is not a comparison: its split is the stage totals
          above, so the momentum chart takes the row on its own. */}
      {compact ? null : departmentsWithPipeline >= 2 ? (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <ChartPanel title="Pipeline by department" help={LEADER_PANEL_HELP.pipelineByDepartment}>
            <LeaderPipelineByTeam teams={pack.teams} onTeam={open.team} />
          </ChartPanel>
          <ChartPanel title="Hiring momentum" help={LEADER_PANEL_HELP.momentum}>
            <LeaderMomentum weeks={pack.momentum} onWeek={open.week} offersPending={summary.offersPending} onOffersPending={open.offers} />
          </ChartPanel>
        </div>
      ) : (
        <ChartPanel title="Hiring momentum" help={LEADER_PANEL_HELP.momentum}>
          <LeaderMomentum weeks={pack.momentum} onWeek={open.week} offersPending={summary.offersPending} onOffersPending={open.offers} />
        </ChartPanel>
      )}

      {!compact && <>
      {showTeams && <Section title="Teams and who covers them" help={LEADER_PANEL_HELP.teams}>
        <DataTableV2<LeaderTeamRow>
          columns={teamColumns}
          data={teams.sorted}
          keyExtractor={row => row.team}
          sortColumn={teams.sortColumn}
          sortDirection={teams.sortDirection}
          onSort={teams.onSort}
          onRowClick={open.team}
          rowLabel={row => row.team}
          emptyState={<EmptyStateV2 size="sm" title="No open roles in this scope" />}
          // The recruiter list is a sentence; it reads under the title at full width, not in a half-width cell.
          mobileCards={{ titleKey: 'team', subtitleKey: 'recruiters', primaryKeys: ['openRoles', 'needsAttention', 'active', 'hires'] }}
          minWidth="900px"
          fixedLayout={false}
          caption="Open roles, pipeline, hires and recruiters per department"
        />
      </Section>}

      <Section title="Recruiters" hint={recruiterHint} help={LEADER_PANEL_HELP.recruiters}>
        <DataTableV2<LeaderRecruiterRow>
          columns={recruiterColumns}
          data={pagedRecruiters}
          keyExtractor={row => row.id}
          sortColumn={recruiters.sortColumn}
          sortDirection={recruiters.sortDirection}
          onSort={(column, direction) => { recruiters.onSort(column, direction); setRecruiterPage(0); }}
          onRowClick={open.recruiter}
          pagination={{ page: recruiterPage, pageSize: RECRUITER_PAGE, totalItems: recruiters.sorted.length, onPageChange: setRecruiterPage }}
          rowLabel={row => row.name}
          emptyState={<EmptyStateV2 size="sm" title="No recruiter is assigned to an open role in this scope" />}
          mobileCards={{ titleKey: 'name', primaryKeys: ['openRoles', 'teams'] }}
          minWidth="560px"
          fixedLayout={false}
          caption="Recruiters covering the open roles in this scope"
        />
      </Section>
      </>}
      {!appOpen && snapshot.element}
    </div>
  );
}

/** Recruiters named in a department row before the rest are counted, not listed. */
const RECRUITERS_SHOWN = 3;

/**
 * The recruiters on a department, busiest first. A long team would turn the
 * row into a paragraph, so the row names three and counts the rest; the row
 * opens the department, whose drawer lists every one.
 */
function RecruiterList({ recruiters }: { recruiters: LeaderTeamRow['recruiters'] }) {
  if (!recruiters.length) return <>Unassigned</>;
  const rest = recruiters.length - RECRUITERS_SHOWN;
  return (
    <span>
      <NameList items={recruiters.slice(0, RECRUITERS_SHOWN).map(recruiter => ({
        key: recruiter.id,
        name: `${recruiter.name} (${recruiter.openRoles})`,
        link: <><EntityLink kind="recruiter" id={recruiter.id} from={LINK_FROM}>{recruiter.name}</EntityLink>{` (${recruiter.openRoles})`}</>,
      }))} />
      {rest > 0 && <span className="whitespace-nowrap text-foreground/70"> +{rest.toLocaleString()} more</span>}
    </span>
  );
}

/**
 * Names in a row, comma-joined. With links on, each is its own link; with
 * links off (a shared link, the landing) it is the one plain string it always was.
 */
function NameList({ items }: { items: Array<{ key: string; name: string; link: React.ReactNode }> }) {
  const linksOn = useEntityLinksOn();
  if (!linksOn) return <>{items.map(item => item.name).join(', ')}</>;
  return <>{items.map((item, index) => <React.Fragment key={item.key}>{index > 0 && ', '}{item.link}</React.Fragment>)}</>;
}

/**
 * A group heading over the open roles: a department, hiring manager or
 * recruiter links to their page; a status or stage is just its name.
 */
function GroupName({ group, by }: { group: LeaderRoleGroup; by: LeaderRoleGroupBy }) {
  if (group.key.endsWith(':none')) return <>{group.label}</>;
  const first = group.roles[0];
  if (by === 'department') return <EntityLink kind="department" id={group.key.slice('dept:'.length)} from={LINK_FROM}>{group.label}</EntityLink>;
  if (by === 'hiringManager') return <EntityLink kind="hm" id={first?.hiringManagerId} from={LINK_FROM}>{group.label}</EntityLink>;
  if (by === 'recruiter') return <EntityLink kind="recruiter" id={first?.recruiterId} from={LINK_FROM}>{group.label}</EntityLink>;
  return <>{group.label}</>;
}

/**
 * New position, backfill or unbudgeted. An unbudgeted role is the one to
 * notice, so it carries the warning tone; a value outside the three is
 * printed as the source wrote it, and a snapshot shared before the field
 * existed shows a dash, never a guess.
 */
function HeadcountCell({ row }: { row: LeaderRoleRow }) {
  if (!row.headcount) return <span className="text-muted-foreground">{NA}</span>;
  const label = headcountLabel(row.headcount, row.headcountRecorded ?? null);
  const recorded = row.headcountRecorded ?? null;
  const tone = row.headcount === 'Unbudgeted' ? 'text-warning' : row.headcount === 'Unspecified' ? 'text-muted-foreground' : 'text-foreground';
  return <span className={tone} title={recorded && recorded !== label ? `Recorded as "${recorded}"` : undefined}>{label}</span>;
}

export default LeaderViewReport;
