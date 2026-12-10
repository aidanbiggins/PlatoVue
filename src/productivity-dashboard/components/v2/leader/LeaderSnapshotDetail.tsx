/**
 * LeaderSnapshotDetail — drill-downs for the login-free Leader view.
 *
 * On the public `/share/:token` page there is no data store and no evidence
 * drawer, and the snapshot carries no candidate. What it does carry is every
 * role behind every number, so each tile, bar, tile and row opens the roles
 * it counted — the same "every number opens its rows" rule, at the level
 * that is appropriate to share: roles, hires and offers by requisition,
 * never people.
 */

import React, { useMemo, useState } from 'react';
import { GlassDrawer } from '../../common/overlay/GlassDrawer';
import { DataTableV2, type DataTableColumn } from '../table';
import { Badge, type ControlTone } from '../../common/controls';
import { NA } from '../format';
import { RowReqNumberText } from '../../common/ReqNumberText';
import { rowReqLabel } from '../../../services/reqDisplay';
import { PIPELINE_WAIT_BANDS, attachFeeders, type LeaderFillRow, type LeaderOfferRow, type LeaderOrgNode, type LeaderStartRow, type LeaderRecruiterRow, type LeaderRoleRow, type LeaderRoleStatus, type LeaderTeamRow, type LeaderViewOpeners, type LeaderViewPack, type LeaderWeek } from '../../../services/leaderViewService';
import { PostedMarks, postingSummary } from './PostedMarks';
import { useCompactPresentation } from '../../../contexts/CompactPresentationContext';
import { PersonNameText, personLineProps, usePersonLine, useReportingLinesOn } from '../common/personLine';

const STATUS_TONE: Record<LeaderRoleStatus, ControlTone> = { 'Needs attention': 'warning', Paused: 'neutral', 'No detected issues': 'success', 'Unable to assess': 'info' };
const STATUS_LABEL: Record<LeaderRoleStatus, string> = { 'Needs attention': 'Needs attention', Paused: 'On hold', 'No detected issues': 'Moving', 'Unable to assess': 'Not assessable' };

function fmtDate(date: Date | null | undefined): string {
  return date ? date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : NA;
}

type RoleExtra = { header: string; value: (role: LeaderRoleRow) => string };

interface Detail {
  title: string;
  description: string;
  roles?: { rows: LeaderRoleRow[]; extra?: RoleExtra };
  fills?: LeaderFillRow[];
  offers?: LeaderOfferRow[];
  starts?: LeaderStartRow[];
  role?: LeaderRoleRow;
}

const NO_ROWS = 'Nothing behind this number in the snapshot.';

function RoleTable({ rows, extra, onRole }: { rows: LeaderRoleRow[]; extra?: RoleExtra; onRole: (role: LeaderRoleRow) => void }) {
  const [sort, setSort] = useState<{ column: string; direction: 'asc' | 'desc' }>({ column: 'daysOpen', direction: 'desc' });
  const sorted = useMemo(() => attachFeeders([...rows].sort((first, second) => {
    const stage = ['review', 'screen', 'interview', 'offer'].indexOf(sort.column);
    const value = (role: LeaderRoleRow): string | number | null => sort.column === 'reqNumber' ? role.title : sort.column === 'team' ? role.team : sort.column === 'status' ? role.status : sort.column === 'extra' && extra ? Number(extra.value(role)) : stage >= 0 ? (role.pipeline[stage] ?? 0) : role.daysOpen;
    const a = value(first); const b = value(second);
    if (a === b) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return (a < b ? -1 : 1) * (sort.direction === 'asc' ? 1 : -1);
  })), [rows, sort, extra]);
  // The landing's example (compact) drops where a role is posted, which is on
  // the role's own detail one tap away, and gives the role and its people the
  // room. The app's columns are unchanged.
  const compact = useCompactPresentation();
  const linesOn = useReportingLinesOn();
  const columns: DataTableColumn<LeaderRoleRow>[] = [
    { key: 'reqNumber', header: 'Role', sortable: true, width: '34%', cellClass: 'whitespace-normal break-words', headerClass: 'whitespace-normal', render: role => (
      <div className={role.feederOf ? 'pl-3 border-l-2 border-border/60' : undefined}>
        <div className="tabular-nums text-xs text-muted-foreground">{role.feederOf ? '↳ ' : ''}<RowReqNumberText row={role} /></div>
        <div className={`text-sm ${role.feederOf ? 'text-muted-foreground' : 'text-foreground'}`}>{role.title}</div>
        <div className="text-micro text-muted-foreground"><span {...personLineProps(role.hiringManagerId, linesOn)}>{role.hiringManagerName}</span> · <span {...personLineProps(role.recruiterId, linesOn)}>{role.recruiterName}</span>{role.feederReqIds.length > 0 ? ` · +${role.feederReqIds.length} feeder ${role.feederReqIds.length === 1 ? 'req' : 'reqs'}` : ''}</div>
      </div>
    ) },
    { key: 'posted', header: 'Posted', width: '12%', cellClass: 'whitespace-normal', headerClass: 'whitespace-normal', render: role => <PostedMarks posted={role.posted} /> },
    { key: 'team', header: 'Department', sortable: true, width: '16%', cellClass: 'text-xs text-muted-foreground whitespace-normal break-words', headerClass: 'whitespace-normal', render: role => role.team },
    { key: 'status', header: 'Status', sortable: true, width: extra ? '16%' : '26%', cellClass: 'whitespace-normal', headerClass: 'whitespace-normal', render: role => (
      role.feederOf ? <Badge tone="neutral">Feeder of {rowReqLabel(role.feederOf)}</Badge>
        : role.status === 'Needs attention' || role.status === 'Paused' ? <Badge tone={STATUS_TONE[role.status]}>{STATUS_LABEL[role.status]}</Badge> : <span className="text-xs text-foreground">{role.furthest}</span>
    ) },
    { key: 'daysOpen', header: 'Days open', sortable: true, width: extra ? '10%' : '12%', align: 'right', cellClass: 'tabular-nums text-sm whitespace-normal', headerClass: 'whitespace-normal', render: role => (role.daysOpen == null ? NA : String(role.daysOpen)) },
  ];
  if (extra) columns.push({ key: 'extra', header: extra.header, sortable: true, width: '12%', align: 'right', cellClass: 'tabular-nums text-sm whitespace-normal', headerClass: 'whitespace-normal', render: role => extra.value(role) });
  else {
    // Seven columns is the drawer's ceiling; without an extra count the four
    // stages fit and each is sortable.
    columns[0].width = '30%'; columns[1].width = '10%'; columns[2].width = '12%'; columns[3].width = '12%'; columns[4].width = '8%';
    (['review', 'screen', 'interview', 'offer'] as const).forEach((key, index) => columns.push({
      key, header: ['Review', 'Screen', 'Interviews', 'Offer'][index], title: ['Lead and Applied', 'Recruiter screen', 'HM screen, Onsite and Final', 'Offer'][index], sortable: true, width: '7%', align: 'right', cellClass: 'tabular-nums text-xs whitespace-normal', headerClass: 'whitespace-normal',
      render: role => { const count = role.pipeline[index] ?? 0; return count ? <span className="text-foreground">{count}</span> : <span className="text-muted-foreground/60">0</span>; },
    }));
  }
  if (compact) {
    const posted = columns.findIndex(column => column.key === 'posted');
    columns.splice(posted, 1);
    const widths: Record<string, string> = extra
      ? { reqNumber: '44%', team: '16%', status: '16%', daysOpen: '12%', extra: '12%' }
      : { reqNumber: '31%', team: '13%', status: '16%', daysOpen: '11%', review: '7%', screen: '7%', interview: '8%', offer: '7%' };
    for (const column of columns) {
      column.width = widths[column.key] ?? column.width;
      if (['daysOpen', 'extra', 'review', 'screen', 'interview', 'offer'].includes(column.key)) column.cellClass = column.cellClass?.replace('whitespace-normal', 'whitespace-nowrap');
    }
  }
  return (
    <DataTableV2<LeaderRoleRow>
      columns={columns}
      data={sorted}
      keyExtractor={role => role.reqId}
      sortColumn={sort.column}
      sortDirection={sort.direction}
      onSort={(column, direction) => setSort({ column, direction })}
      onRowClick={onRole}
      rowLabel={role => `${rowReqLabel(role)} · ${role.title}`}
      density="compact"
      minWidth={compact ? '640px' : '560px'}
      // On the landing a phone gets one card per role, as the report's own table does.
      mobileCards={compact ? { titleKey: 'reqNumber', primaryKeys: extra ? ['status', 'team', 'daysOpen', 'extra'] : ['status', 'team', 'daysOpen'], disclosureLabel: 'Pipeline' } : undefined}
      caption="Roles behind this number"
      emptyState={<p className="p-4 text-sm text-muted-foreground">{NO_ROWS}</p>}
    />
  );
}

function FillTable({ rows }: { rows: LeaderFillRow[] }) {
  const columns: DataTableColumn<LeaderFillRow>[] = [
    { key: 'title', header: 'Role', width: '40%', cellClass: 'whitespace-normal break-words', headerClass: 'whitespace-normal', render: fill => (
      <div><div className="tabular-nums text-xs text-muted-foreground"><RowReqNumberText row={fill} /></div><div className="text-sm text-foreground">{fill.title}</div><div className="text-micro text-muted-foreground"><PersonNameText name={fill.hiringManagerName}>{fill.hiringManagerName}</PersonNameText> · <PersonNameText name={fill.recruiterName}>{fill.recruiterName}</PersonNameText></div></div>
    ) },
    { key: 'team', header: 'Department', width: '24%', cellClass: 'text-xs text-muted-foreground whitespace-normal break-words', headerClass: 'whitespace-normal', render: fill => fill.team },
    { key: 'hiredAt', header: 'Hired on', width: '20%', cellClass: 'text-xs text-muted-foreground whitespace-normal', headerClass: 'whitespace-normal', render: fill => fmtDate(fill.hiredAt) },
    { key: 'ttf', header: 'Days to fill', width: '16%', align: 'right', cellClass: 'tabular-nums text-sm whitespace-normal', headerClass: 'whitespace-normal', render: fill => (fill.timeToFillDays == null ? NA : String(fill.timeToFillDays)) },
  ];
  return <DataTableV2<LeaderFillRow> columns={columns} data={rows} keyExtractor={fill => `${fill.reqId}-${fill.hiredAt.getTime()}`} noEvidence="A role filled, without the person: the snapshot carries no candidate." density="compact" minWidth="560px" caption="Roles filled" emptyState={<p className="p-4 text-sm text-muted-foreground">{NO_ROWS}</p>} />;
}

function StartTable({ rows }: { rows: LeaderStartRow[] }) {
  const columns: DataTableColumn<LeaderStartRow>[] = [
    { key: 'title', header: 'Role', width: '50%', cellClass: 'whitespace-normal break-words', headerClass: 'whitespace-normal', render: start => (
      <div><div className="tabular-nums text-xs text-muted-foreground"><RowReqNumberText row={start} /></div><div className="text-sm text-foreground">{start.title}</div><div className="text-micro text-muted-foreground"><PersonNameText name={start.hiringManagerName}>{start.hiringManagerName}</PersonNameText> · <PersonNameText name={start.recruiterName}>{start.recruiterName}</PersonNameText></div></div>
    ) },
    { key: 'team', header: 'Department', width: '28%', cellClass: 'text-xs text-muted-foreground whitespace-normal break-words', headerClass: 'whitespace-normal', render: start => start.team },
    { key: 'startsOn', header: 'Starts on', width: '22%', cellClass: 'text-xs text-muted-foreground whitespace-normal', headerClass: 'whitespace-normal', render: start => fmtDate(start.startsOn) },
  ];
  return <DataTableV2<LeaderStartRow> columns={columns} data={rows} keyExtractor={start => `${start.reqId}-${start.startsOn.getTime()}-${rows.indexOf(start)}`} noEvidence="A start on a role, without the person: the snapshot carries no candidate." density="compact" minWidth="560px" caption="Pending starts" emptyState={<p className="p-4 text-sm text-muted-foreground">{NO_ROWS}</p>} />;
}

function OfferTable({ rows }: { rows: LeaderOfferRow[] }) {
  const columns: DataTableColumn<LeaderOfferRow>[] = [
    { key: 'title', header: 'Role', width: '44%', cellClass: 'whitespace-normal break-words', headerClass: 'whitespace-normal', render: offer => (
      <div><div className="tabular-nums text-xs text-muted-foreground"><RowReqNumberText row={offer} /></div><div className="text-sm text-foreground">{offer.title}</div><div className="text-micro text-muted-foreground"><PersonNameText name={offer.recruiterName}>{offer.recruiterName}</PersonNameText></div></div>
    ) },
    { key: 'team', header: 'Department', width: '22%', cellClass: 'text-xs text-muted-foreground whitespace-normal break-words', headerClass: 'whitespace-normal', render: offer => offer.team },
    { key: 'extendedAt', header: 'Offer extended', width: '20%', cellClass: 'text-xs text-muted-foreground whitespace-normal', headerClass: 'whitespace-normal', render: offer => fmtDate(offer.extendedAt) },
    { key: 'daysWaiting', header: 'Days waiting', width: '14%', align: 'right', cellClass: 'tabular-nums text-sm whitespace-normal', headerClass: 'whitespace-normal', render: offer => String(offer.daysWaiting) },
  ];
  return <DataTableV2<LeaderOfferRow> columns={columns} data={rows} keyExtractor={offer => `${offer.reqId}-${offer.extendedAt.getTime()}`} noEvidence="An offer out, without the person: the snapshot carries no candidate." density="compact" minWidth="560px" caption="Offers awaiting an answer" emptyState={<p className="p-4 text-sm text-muted-foreground">{NO_ROWS}</p>} />;
}

function RoleDetail({ role }: { role: LeaderRoleRow }) {
  // The landing's example: no posting caveats and no method line under the status.
  const compact = useCompactPresentation();
  const hiringManagerLine = usePersonLine(role.hiringManagerId);
  const recruiterLine = usePersonLine(role.recruiterId);
  const groups = ['Review', 'Screen', 'Interview', 'Offer', 'Other'];
  const line = (label: string, value: React.ReactNode) => (
    <div className="flex items-baseline justify-between gap-3 py-2 border-b border-border/40 last:border-0"><span className="text-xs text-muted-foreground">{label}</span><span className="text-sm text-foreground text-right">{value}</span></div>
  );
  return (
    <div className="px-1">
      {line('Department', role.team)}
      {line('Hiring manager', <span {...hiringManagerLine}>{role.hiringManagerName}</span>)}
      {line('Recruiter', <span {...recruiterLine}>{role.recruiterName}</span>)}
      {!compact && line('Posted', <span className="inline-flex items-center gap-2"><PostedMarks posted={role.posted} /><span className="text-xs text-muted-foreground">{postingSummary(role.posted)}</span></span>)}
      {role.feederOf && line('Feeder req', `Spare req behind ${rowReqLabel(role.feederOf)}; a finalist moves in from that search at offer`)}
      {role.feederReqIds.length > 0 && line('Feeder reqs behind it', String(role.feederReqIds.length))}
      {line('Status', role.feederOf ? <Badge tone="neutral">Feeder of {rowReqLabel(role.feederOf)}</Badge> : role.status === 'Needs attention' || role.status === 'Paused' ? <Badge tone={STATUS_TONE[role.status]}>{STATUS_LABEL[role.status]}</Badge> : role.furthest)}
      {!compact && line('Why', role.statusDetail)}
      {line('Days open', role.daysOpen == null ? NA : String(role.daysOpen))}
      {line('Openings to fill', role.remaining == null ? 'Not settled in the ATS' : String(role.remaining))}
      {line('Active applications', String(role.active))}
      {line('By stage', groups.map((group, index) => `${group} ${role.pipeline[index] ?? 0}`).join(' · '))}
      {line('Last activity', role.lastActivity ? `${fmtDate(role.lastActivity.at)} · ${role.lastActivity.label}` : NA)}
      {line('Next step', role.nextAction)}
    </div>
  );
}

/**
 * Openers that read only the pack, plus the drawer they open. For the shared
 * page, where the app's evidence drawer does not exist.
 */
export function useLeaderSnapshotDetail(pack: LeaderViewPack): { open: LeaderViewOpeners; element: React.ReactNode } {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [previous, setPrevious] = useState<Detail | null>(null);
  // The public landing's example: the same rows, with the landing's one label and no method lines.
  const compact = useCompactPresentation();
  const roleById = useMemo(() => new Map(pack.roles.map(role => [role.reqId, role])), [pack.roles]);
  const rolesFor = (reqIds: string[]) => reqIds.map(id => roleById.get(id)).filter((role): role is LeaderRoleRow => !!role);
  const inWindow = (date: Date, start: Date) => date >= start && date <= pack.asOf;
  const scope = pack.scope.label;
  const show = (next: Detail) => { setPrevious(null); setDetail(next); };
  const showRole = (role: LeaderRoleRow) => { setPrevious(detail); setDetail({ title: `${rowReqLabel(role)} · ${role.title}`, description: `${role.team} · open ${role.daysOpen == null ? 'an unknown number of' : role.daysOpen} days.`, role }); };

  const open: LeaderViewOpeners = {
    openRoles: () => show({ title: 'Open roles', description: `${scope}. The ${pack.summary.openRoles.toLocaleString()} open roles.${pack.summary.paused > 0 ? ` ${pack.summary.paused.toLocaleString()} on-hold ${pack.summary.paused === 1 ? 'role is' : 'roles are'} not counted; they show as Paused in the table.` : ''}`, roles: { rows: pack.roles.filter(role => role.status !== 'Paused') } }),
    attention: () => show({ title: 'Roles that need attention', description: `${scope}. Candidates waiting in a stage longer than this workspace's own history, or no recorded stage movement.`, roles: { rows: pack.roles.filter(role => role.status === 'Needs attention') } }),
    active: () => show({ title: 'In pipeline', description: `${scope}. ${pack.summary.active.toLocaleString()} active applications across the open roles, most first.`, roles: { rows: [...pack.roles].filter(role => role.active > 0).sort((a, b) => b.active - a.active), extra: { header: 'Active', value: role => String(role.active) } } }),
    hires: () => show({ title: `Hires in the last ${pack.windows.hiresDays} days`, description: `${scope}. Roles filled since ${fmtDate(pack.windows.hiresStart)}. The person hired is not part of a shared snapshot.`, fills: pack.fills.filter(fill => inWindow(fill.hiredAt, pack.windows.hiresStart)) }),
    offers: () => show({ title: 'Offers awaiting an answer', description: `${scope}. Offers extended with no acceptance or decline recorded, oldest first.`, offers: pack.offersOut }),
    starts: () => show({ title: 'Pending starts', description: `${scope}. Hires whose start date is still ahead, soonest first. The person starting is not part of a shared snapshot.`, starts: pack.pendingStarts ?? [] }),
    timeToFill: () => show({ title: 'Median time to fill', description: `${scope}. Roles filled in the last ${pack.windows.ttfDays} days, from the opening the hire filled to the hire date; the median is over the ${pack.summary.timeToFillSample.toLocaleString()} with a measurable clock.`, fills: pack.fills }),
    daysOpen: () => show({ title: 'Median days open', description: `${scope}. Open roles, oldest first; the median is over the ${pack.summary.daysOpenMeasured.toLocaleString()} with an opening date.`, roles: { rows: pack.roles.filter(role => role.status !== 'Paused') } }),
    stage: (label: string) => {
      const index = ['Review', 'Screen', 'Interview', 'Offer', 'Other'].indexOf(label);
      const rows = pack.roles.filter(role => (role.pipeline[index] ?? 0) > 0).sort((a, b) => (b.pipeline[index] ?? 0) - (a.pipeline[index] ?? 0));
      show({ title: `${label}: ${pack.pipeline.find(stage => stage.label === label)?.count.toLocaleString() ?? 0} active applications`, description: `${scope}. Open roles with applications at ${label}, most first.`, roles: { rows, extra: { header: label, value: role => String(role.pipeline[index] ?? 0) } } });
    },
    // A shared link names roles, never people: the roles with applications waiting that long at that stage.
    stageWait: (label: string, band: number) => {
      const index = ['Review', 'Screen', 'Interview', 'Offer', 'Other'].indexOf(label);
      const wait = PIPELINE_WAIT_BANDS[band];
      const count = (role: LeaderRoleRow) => role.pipelineWait?.[index]?.[band] ?? 0;
      const rows = pack.roles.filter(role => count(role) > 0).sort((a, b) => count(b) - count(a));
      const total = pack.pipeline.find(stage => stage.label === label)?.wait?.[band] ?? 0;
      show({ title: `${label}: ${total.toLocaleString()} ${wait.phrase}`, description: `${scope}. Open roles with applications at ${label} in that band, most first.`, roles: { rows, extra: { header: wait.label, value: role => String(count(role)) } } });
    },
    team: (team: LeaderTeamRow) => show({ title: team.team, description: `${team.openRoles.toLocaleString()} open roles, ${team.active.toLocaleString()} active applications, ${team.hires.toLocaleString()} hires in the last ${pack.windows.hiresDays} days. Recruiters: ${team.recruiters.length ? team.recruiters.map(recruiter => recruiter.name).join(', ') : 'none assigned'}.`, roles: { rows: rolesFor(team.reqIds) }, fills: pack.fills.filter(fill => fill.team === team.team && inWindow(fill.hiredAt, pack.windows.hiresStart)) }),
    role: (role: LeaderRoleRow) => show({ title: `${rowReqLabel(role)} · ${role.title}`, description: `${role.team} · open ${role.daysOpen == null ? 'an unknown number of' : role.daysOpen} days.`, role }),
    recruiter: (recruiter: LeaderRecruiterRow) => show({ title: recruiter.name, description: `${recruiter.openRoles.toLocaleString()} open roles across ${recruiter.teams.join(', ')}.`, roles: { rows: rolesFor(recruiter.reqIds) } }),
    orgNode: (node: LeaderOrgNode) => show({ title: `${node.name}${node.title ? `, ${node.title}` : ''}`, description: `The ${node.openRoles.toLocaleString()} open roles in ${node.name}'s branch: ${node.needsAttention} need attention, ${node.active.toLocaleString()} active applications, ${node.hires.toLocaleString()} hires in the last ${pack.windows.hiresDays} days.`, roles: { rows: rolesFor(node.reqIds) } }),
    // Re-scoping is a live-page action; on a snapshot the tile opens its roles instead.
    scopeTo: (node: LeaderOrgNode) => open.orgNode(node),
    week: (week: LeaderWeek) => {
      const end = new Date(week.weekStart.getTime() + 7 * 86400000);
      show({ title: `Week of ${fmtDate(week.weekStart)}`, description: `${scope}. ${week.hires} ${week.hires === 1 ? 'hire' : 'hires'} and ${week.offersOut} ${week.offersOut === 1 ? 'offer' : 'offers'} extended, Monday to Sunday. Offers are listed only while they are still awaiting an answer.`, fills: pack.fills.filter(fill => fill.hiredAt >= week.weekStart && fill.hiredAt < end), offers: pack.offersOut.filter(offer => offer.extendedAt >= week.weekStart && offer.extendedAt < end) });
    },
  };

  const element = detail ? (
    <GlassDrawer
      title={detail.title}
      subtitle={compact ? 'Example data' : 'Leader view'}
      description={compact ? detail.title === 'Open roles' ? 'Every open role, longest open first.' : detail.description.replace(/^Whole workspace\. /, '') : detail.description}
      size="lg"
      onClose={() => { setDetail(null); setPrevious(null); }}
      footer={previous ? <button type="button" className="min-h-[44px] px-3 text-sm text-primary hover:underline rounded outline-none focus-visible:ring-2 focus-visible:ring-ring/50" onClick={() => { setDetail(previous); setPrevious(null); }}>Back to {previous.title}</button> : undefined}
    >
      <div className="space-y-5">
        {detail.role && <RoleDetail role={detail.role} />}
        {detail.roles && (
          <section>
            <p className="text-xs font-medium text-muted-foreground mb-2">Roles ({detail.roles.rows.length.toLocaleString()})</p>
            <RoleTable rows={detail.roles.rows} extra={detail.roles.extra} onRole={showRole} />
          </section>
        )}
        {detail.fills && (
          <section>
            <p className="text-xs font-medium text-muted-foreground mb-2">Roles filled ({detail.fills.length.toLocaleString()})</p>
            <FillTable rows={detail.fills} />
          </section>
        )}
        {detail.offers && (
          <section>
            <p className="text-xs font-medium text-muted-foreground mb-2">Offers awaiting an answer ({detail.offers.length.toLocaleString()})</p>
            <OfferTable rows={detail.offers} />
          </section>
        )}
        {detail.starts && (
          <section>
            <p className="text-xs font-medium text-muted-foreground mb-2">Pending starts ({detail.starts.length.toLocaleString()})</p>
            <StartTable rows={detail.starts} />
          </section>
        )}
        {!compact && <p className="text-xs text-muted-foreground">A snapshot as of {fmtDate(pack.asOf)}. Roles, hiring managers and recruiters are shown; candidates never are.</p>}
      </div>
    </GlassDrawer>
  ) : null;

  return { open, element };
}
