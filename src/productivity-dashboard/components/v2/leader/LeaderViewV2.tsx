/**
 * LeaderViewV2 — the Leader view inside the app.
 *
 * A leader who has just taken over an org asks three things: which roles are
 * posted for my teams and where each one stands, how the pipeline and time
 * to fill look, and which recruiters cover each team. This page answers them
 * on one screen, scoped to a person in the published org structure (pick the
 * leader in the Hiring manager filter; their whole reporting chain comes
 * with them) or, with no leader chosen, to the master filters.
 *
 * What to do comes first, under the header: Needs a move and Close to offer
 * over the open roles the page lists for its scope (hooks/useEntityBrief,
 * kind 'reqs'). The page holds a Leader View pack, not an Open Req build, so
 * the brief runs its own (in the worker in production) over the same rows. Every name links to
 * its page; a shared link renders the report alone, with names as text.
 *
 * `?dept=<department>` scopes it to one department: the roles whose
 * department (the requisition's business unit) is that one, grouped as the
 * Teams table groups them ("No department recorded" for none), inside the
 * master filters (routes/entityPaths departmentPath). `?orgRoot=` scopes it
 * to one person's team. Either way the header says so as labelled facts
 * (Department, Team) with Whole view beside them, and a page opened from a
 * name (router state { from, fromLabel }, entity/entityBack) has a Back above
 * its title.
 *
 * "Send a link" freezes the page into a snapshot the leader can open with no
 * PlatoVue login — the same report, rendered by `LeaderViewReport`, with
 * every candidate and requisition handle stripped.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet, Link2 } from 'lucide-react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { useAuth } from '../../../../contexts/AuthContext';
import { useMask } from '../../../contexts/DataMaskingContext';
import { NO_TEAM, PIPELINE_WAIT_BANDS, leaderStageCovers, leaderStageName, parseLeaderRoleGroupBy, type LeaderOrgNode, type LeaderRecruiterRow, type LeaderRoleGroupBy, type LeaderRoleOffer, type LeaderRoleRow, type LeaderTeamRow, type LeaderWeek } from '../../../services/leaderViewService';
import { resolveOrgNodeId } from '../../../services/orgNodeIdentity';
import { buildHiringManagerTree, selectedManagerBranch } from '../../../services/hiringManagerTree';
import { createLeaderViewShare, liveShareAllowed, LEADER_VIEW_KIND, type LeaderShareMode, type LeaderShareScope } from '../../../services/reportShareService';
import { evidenceLookup, evidenceRowOf, evidenceRowsForIds, evidenceSection } from '../../../services/evidenceRows';
import { notSentEvidence, offerOutEvidence } from '../role-page/RoleOutcomeCallout';
import { roleOpeningsOf } from '../../../services/roleOutcomeService';
import type { OrgScopeDepth } from '../../../types/orgStructure';
import type { Candidate } from '../../../types/entities';
import { UNSPECIFIED_FILTER_VALUE, type MetricFilters } from '../../../types/metrics';
import { useMemberAccess } from '../../../hooks/dashboardContextObject';
import { useEvidence } from '../evidence';
import { SubViewHeader, type SubViewHelpContent } from '../SubViewHeader';
import { LEADER_TILE_HELP } from '../kpiTileHelp';
import type { HelpContent } from '../../common/HelpDrawer';
import { EmptyStateV2 } from '../EmptyStateV2';
import { ChartSkeletonV2 } from '../ChartSkeletonV2';
import { Button, Notice } from '../../common/controls';
import { ShareReportButton, type ShareRecipe } from '../exec-brief/ShareReportButton';
import { useLeaderViewBuild } from '../../../hooks/useOpenReqBuild';
import { useAssessmentClock } from '../../../hooks/useAssessmentClock';
import { LeaderViewReport, type LeaderRolesDownloads, type LeaderViewOpeners } from './LeaderViewReport';
import { LEADER_VIEW_LINK_FROM } from './LeaderCharts';
import { rowReqLabel } from '../../../services/reqDisplay';
import { rolePath } from '../../../routes/entityPaths';
import { NA, formatDate } from '../format';
import { startDayOf } from '../../../services/startDay';
import { availableRelatedPages } from '../pageMeta';
import { ORG_STRUCTURE_ADMIN_NOTE } from '../settingsNav';
import { LEADER_VIEW_HELP } from '../../../help/pageHelp';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useEntityBrief } from '../../../hooks/useEntityBrief';
import { CloseToOfferPanel, NeedsAMovePanel, needsAMoveRows } from '../entity';
import { EntityBack } from '../entity/EntityPageShell';
import type { EntityPageFrom } from '../entity/entityBack';
import { getPathFromTab } from '../../../routes/routes';


/**
 * The page's help on a phone, where the six numbers have no "?" of their own:
 * the same help, then each number's own help text (the tiles' words).
 */
const LEADER_VIEW_BASE_HELP: HelpContent = 'whatYouSee' in LEADER_VIEW_HELP ? LEADER_VIEW_HELP
  : { whatYouSee: LEADER_VIEW_HELP.description, howItWorks: LEADER_VIEW_HELP.howItWorks, whatToLookFor: LEADER_VIEW_HELP.whatToLookFor, watchOutFor: LEADER_VIEW_HELP.watchOutFor };
const LEADER_VIEW_PHONE_HELP: SubViewHelpContent = {
  ...LEADER_VIEW_BASE_HELP,
  howItWorks: (
    <>
      <p>{LEADER_VIEW_BASE_HELP.howItWorks}</p>
      <p className="mt-3 font-medium">The headline numbers</p>
      <ul className="mt-1 list-disc space-y-1 pl-5">
        {Object.values(LEADER_TILE_HELP).map(text => <li key={text}>{text}</li>)}
      </ul>
    </>
  ),
};

/** Where Back goes on a fresh tab with no opener: not reached, since Back shows only on a page opened from a name. */
const BACK_FALLBACK = { label: 'Back to Leader View', to: getPathFromTab('leader-view') };

/** Whether the router state names the page that opened this one (EntityLink's { from, fromLabel }). */
function openedFromName(state: unknown): boolean {
  const from = state && typeof state === 'object' ? state as Partial<EntityPageFrom> : null;
  return !!from && typeof from.from === 'string' && !!from.from && typeof from.fromLabel === 'string' && !!from.fromLabel;
}

/** One labelled fact of the scope (the candidate page's label and value pattern). */
function ScopeFact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="inline-flex min-h-11 min-w-0 items-center gap-1.5 md:min-h-0">
      <dt className="shrink-0 text-muted-foreground">{term}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

const applied = (c: Candidate) => c.applied_at ?? null;
const hiredAt = (c: Candidate) => c.hired_at ?? null;
const offerAt = (c: Candidate) => c.offer_extended_at ?? null;

export default function LeaderViewV2() {
  const { state } = useDashboard();
  const structure = useOrgStructure();
  const { currentOrg, canManageMembers } = useAuth();
  const { mask, isMasked } = useMask();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  // The router state rides along on every replace here (grouping, Whole view,
  // a renumbered leader, Scope page here), so a page opened from a name keeps its Back.
  const { state: routerState } = useLocation();
  const { dataStore, filters } = state;
  // A phone (below 768): Send a link and the open-roles downloads are in the
  // header's one ⋯ menu, and the scope line is said only when it helps.
  const phone = useIsMobile();
  const moreRef = useRef<HTMLButtonElement>(null);
  const downloadsRef = useRef<LeaderRolesDownloads>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [xlsxFailed, setXlsxFailed] = useState(false);

  // The leader: an explicit org-scope link (`orgRoot`), else the one branch
  // the Hiring manager filter selected, if the selection is exactly a branch.
  const payload = structure.version?.payload ?? null;
  const related = availableRelatedPages('tab:leader-view', { onTrackPlan: !!dataStore.config.featureFlags?.onTrackPlanV1, funnelReport: canManageMembers && !!payload });
  const tree = useMemo(() => {
    const managerIds = new Set(dataStore.requisitions.map(req => req.hiring_manager_id));
    const managers = new Map(dataStore.users.filter(user => user.role === 'HiringManager' || managerIds.has(user.user_id)).map(user => [user.user_id, { user_id: user.user_id, name: user.name }]));
    for (const id of managerIds) if (id && !managers.has(id)) managers.set(id, { user_id: id, name: id });
    return buildHiringManagerTree(payload ?? undefined, [...managers.values()]);
  }, [payload, dataStore.users, dataStore.requisitions]);
  // The open-roles grouping lives in the URL, so a copied link opens grouped
  // the same way and Send a link carries the sender's choice.
  const setGroupBy = useCallback((value: LeaderRoleGroupBy) => {
    setParams(prev => {
      const next = new URLSearchParams(prev);
      if (value === 'none') next.delete('group'); else next.set('group', value);
      return next;
    }, { replace: true, state: routerState });
  }, [setParams, routerState]);
  // A re-published chart renumbers its ids (orgNodeIdentity.ts): a saved
  // leader is matched by name, and the link is rewritten with the current id.
  const savedRoot = params.get('orgRoot') || '';
  const requestedRoot = savedRoot && payload ? resolveOrgNodeId(payload.nodes, savedRoot) ?? savedRoot : savedRoot;
  useEffect(() => {
    if (!savedRoot || requestedRoot === savedRoot) return;
    setParams(prev => {
      const next = new URLSearchParams(prev);
      next.set('orgRoot', requestedRoot);
      return next;
    }, { replace: true, state: routerState });
  }, [savedRoot, requestedRoot, setParams, routerState]);
  const requestedDepth = params.get('orgDepth');
  // A department link (?dept=): that department's own business-unit values,
  // grouped as the Teams table groups them (trimmed; none recorded is one
  // department, NO_TEAM), then kept inside the master filters' business units.
  const dept = params.get('dept')?.trim() || null;
  const deptValues = useMemo(() => {
    if (!dept) return null;
    const values = new Set<string>();
    for (const req of dataStore.requisitions) {
      const raw = req.business_unit ?? '';
      if ((raw.trim() || NO_TEAM) !== dept) continue;
      if (raw.trim()) values.add(raw);
      else { values.add(UNSPECIFIED_FILTER_VALUE); if (raw) values.add(raw); }
    }
    return [...values];
  }, [dept, dataStore.requisitions]);
  const deptInFilters = useMemo(() => {
    if (!deptValues) return null;
    const master = filters.businessUnits;
    return master?.length ? deptValues.filter(value => master.includes(value)) : deptValues;
  }, [deptValues, filters.businessUnits]);
  // Why a department link shows no report: none of the loaded roles has it, or the filters (an admin's, or the reader's own) leave it out.
  const memberLock = useMemberAccess()?.lockedFilters;
  const deptMissing = !!dept && !!deptValues && deptValues.length === 0;
  const deptOutside = !!dept && !deptMissing && !!deptInFilters && deptInFilters.length === 0;
  const deptLocked = deptOutside && (memberLock?.businessUnits?.length ?? 0) > 0;
  const scopedFilters = useMemo<MetricFilters>(() => {
    if (!dept || !deptValues) return filters;
    // Never an empty list (that is no filter at all): a department outside the filters is built as itself and not shown.
    return { ...filters, businessUnits: deptInFilters?.length ? deptInFilters : deptValues.length ? deptValues : [dept] };
  }, [dept, deptValues, deptInFilters, filters]);
  // Whole view drops the department first (a department taken inside a team
  // goes back to that team, as it always has), else the team.
  const wholeView = useCallback(() => {
    setParams(prev => {
      const next = new URLSearchParams(prev);
      if (prev.get('dept')?.trim()) next.delete('dept');
      else { next.delete('orgRoot'); next.delete('orgDepth'); }
      return next;
    }, { replace: true, state: routerState });
  }, [setParams, routerState]);
  const branch = useMemo(() => (requestedRoot ? null : selectedManagerBranch(tree, filters.hiringManagerIds ?? [])), [tree, filters.hiringManagerIds, requestedRoot]);
  const rootId = requestedRoot || (branch && !branch.id.startsWith('account:') ? branch.id : null);
  const depth: OrgScopeDepth = requestedDepth === 'own' || requestedDepth === 'direct' ? requestedDepth : 'all';

  // Set when the page opens and when new data loads; derived, so the first
  // render already has it and the pack is built once per visit.
  const asOf = useAssessmentClock(dataStore.lastImportAt);

  // The pack is a whole-dataset build: it runs in the Open Req build worker
  // and the page shows its skeleton until it is back.
  const { pack: built } = useLeaderViewBuild({
    requisitions: dataStore.requisitions,
    candidates: dataStore.candidates,
    events: dataStore.events,
    users: dataStore.users,
    config: dataStore.config,
    filters: scopedFilters,
    structure: payload,
    rootId,
    depth,
    asOf,
    mask,
    isMasked,
  });

  // A department scope is named in the scope label: the page's header and
  // drawers, and a link sent from here, all say which department.
  const pack = useMemo(() => {
    if (!built || !dept) return built;
    const label = built.scope.label === 'Whole workspace' ? dept : `${built.scope.label} · ${dept}`;
    return { ...built, scope: { ...built.scope, label } };
  }, [built, dept]);

  // What to do: the live pipeline on exactly the roles the page lists (on-hold
  // ones included; the brief leaves out what it should), never the date range's outcomes.
  // Built over the pack's own store, so the worker holds one set of rows for both builds.
  const scopeReqIds = useMemo(() => pack?.roles.map(role => role.reqId) ?? [], [pack]);
  const brief = useEntityBrief({ kind: 'reqs', reqIds: scopeReqIds }, { store: dataStore });
  // A role's "At Offer, nothing sent" lines: only those Needs a move does not
  // list (one parked at Offer, which the brief keeps apart), as the role
  // page's outcome box does, so no name is said twice. None while the brief
  // is still coming, so a line never shows and then moves into the panel.
  const shownPack = useMemo(() => {
    if (!pack) return pack;
    const listed = brief.brief ? new Set(needsAMoveRows(brief.brief).filter(item => item.group === 'offer-not-sent').map(item => item.candidateId)) : null;
    const keep = (offer: LeaderRoleOffer) => offer.kind === 'out' || (listed !== null && !listed.has(offer.candidateId));
    return { ...pack, roles: pack.roles.map(role => (role.offers?.every(keep) !== false ? role : { ...role, offers: role.offers.filter(keep) })) };
  }, [pack, brief.brief]);

  // Back, in the entity pages' place, for a department or a team opened from
  // a name; never on the plain page the sidebar opens.
  const back = (dept || savedRoot) && openedFromName(routerState) ? <EntityBack fallback={BACK_FALLBACK} /> : null;

  // ---- Evidence: every number opens the rows it counted ----
  const { openEvidence } = useEvidence();
  const lookup = useMemo(() => evidenceLookup(dataStore.requisitions, dataStore.users), [dataStore.requisitions, dataStore.users]);
  const candidateById = useMemo(() => new Map(dataStore.candidates.map(c => [c.candidate_id, c])), [dataStore.candidates]);
  const reqById = useMemo(() => new Map(dataStore.requisitions.map(r => [r.req_id, r])), [dataStore.requisitions]);
  const rows = (ids: string[], at: (c: Candidate) => Date | null) => evidenceRowsForIds(ids, candidateById, lookup, at);
  const reqSummaries = (reqIds: string[]) => reqIds.map(id => reqById.get(id)).filter((r): r is NonNullable<typeof r> => !!r).map(r => ({ reqId: r.req_id, reqNumber: r.req_number ?? null, reqTitle: r.req_title ?? null }));
  const rolesSection = (key: string, label: string, roles: LeaderRoleRow[]) => ({
    ...evidenceSection(key, label, roles.flatMap(role => role.candidateIds.map(id => candidateById.get(id)).filter((c): c is Candidate => !!c).map(c => evidenceRowOf(c, lookup, { at: c.applied_at ?? null }))), 'Applied', 'reqSummary'),
    requisitions: reqSummaries(roles.map(role => role.reqId)),
    countHeader: 'Active applications',
  });
  // Until the build is back: the page's own skeleton under its title.
  if (!pack) {
    return (
      <div className="space-y-4">
        {back}
        <SubViewHeader title="Leader View" navId="tab:leader-view" notice={<p className="text-xs text-muted-foreground">Building this view…</p>} helpContent={phone ? LEADER_VIEW_PHONE_HELP : LEADER_VIEW_HELP} related={related} />
        <div className="space-y-4" aria-busy="true"><ChartSkeletonV2 height={120} bars={6} /><ChartSkeletonV2 height={240} bars={4} /></div>
      </div>
    );
  }

  const scopeNote = `Scope: ${pack.scope.label}.`;
  const open: LeaderViewOpeners = {
    openRoles: () => openEvidence({
      title: 'Open roles',
      subtitle: 'Leader View',
      description: `${scopeNote} The ${pack.summary.openRoles.toLocaleString()} open roles in scope, with the active applications on each.${pack.summary.paused > 0 ? ` ${pack.summary.paused.toLocaleString()} on-hold ${pack.summary.paused === 1 ? 'role is' : 'roles are'} not counted and not listed here; they show as Paused in the table.` : ''}`,
      sections: [rolesSection('roles', 'Open roles', pack.roles.filter(role => role.status !== 'Paused'))],
      note: 'The total counts roles. Applications are supporting context, not openings or hires; a role with no application still counts as open.',
    }),
    attention: () => openEvidence({
      title: 'Roles that need attention',
      subtitle: 'Leader View',
      description: `${scopeNote} Open roles where candidates are waiting in a stage longer than this workspace's own history, or where no stage movement has been recorded past the workspace threshold.`,
      sections: [rolesSection('attention', 'Need attention', pack.roles.filter(role => role.status === 'Needs attention'))],
    }),
    active: () => openEvidence({
      title: 'In pipeline',
      subtitle: 'Leader View',
      description: `${scopeNote} Every active application on an open role in scope.`,
      sections: [evidenceSection('active', 'Active applications', rows(pack.ids.activeCandidateIds, applied), 'Applied')],
    }),
    hires: () => openEvidence({
      title: `Hires in the last ${pack.windows.hiresDays} days`,
      subtitle: 'Leader View',
      description: `${scopeNote} Hires on roles in scope since ${formatDate(pack.windows.hiresStart)}, and the offers out that have not been answered.`,
      sections: [
        evidenceSection('hires', 'Hired', rows(pack.ids.hireIds, hiredAt), 'Hired on'),
        evidenceSection('offers', 'Offers awaiting an answer', rows(pack.ids.offerPendingIds, offerAt), 'Offer extended on', 'offer'),
      ],
    }),
    offers: () => openEvidence({
      title: 'Offers awaiting an answer',
      subtitle: 'Leader View',
      description: `${scopeNote} Offers extended on roles in scope with no acceptance or decline recorded.`,
      sections: [evidenceSection('offers', 'Offers out', rows(pack.ids.offerPendingIds, offerAt), 'Offer extended on', 'offer')],
    }),
    // Dated by the start day (a calendar date), with the hire date beside it.
    starts: () => openEvidence({
      title: 'Pending starts',
      subtitle: 'Leader View',
      description: `${scopeNote} Hires on roles in scope whose start date is still ahead, soonest first.`,
      sections: [{
        ...evidenceSection('starts', 'Starting later', rows(pack.ids.pendingStartIds ?? [], c => startDayOf(c.planned_start_at)).map(row => {
          const hired = candidateById.get(row.candidateId)?.hired_at ?? null;
          return { ...row, measure: { value: hired ? hired.getTime() : null, text: hired ? formatDate(hired) : NA } };
        }), 'Starts on', 'hire'),
        measureHeader: 'Marked hired',
      }],
    }),
    timeToFill: () => openEvidence({
      title: 'Median time to fill',
      subtitle: 'Leader View',
      description: `${scopeNote} Roles filled in the last ${pack.windows.ttfDays} days, from the opening the hire filled to the hire date; the median is over the ${pack.summary.timeToFillSample.toLocaleString()} with a measurable clock.`,
      sections: [evidenceSection('filled', 'Roles filled', rows(pack.ids.ttfHireIds, hiredAt), 'Hired on')],
    }),
    daysOpen: () => openEvidence({
      title: 'Median days open',
      subtitle: 'Leader View',
      description: `${scopeNote} Open roles in scope, oldest first; the median is over the ${pack.summary.daysOpenMeasured.toLocaleString()} with an opening date.`,
      sections: [rolesSection('open', 'Open roles by age', pack.roles.filter(role => role.status !== 'Paused').sort((first, second) => (second.daysOpen ?? -1) - (first.daysOpen ?? -1)))],
    }),
    stage: (label: string) => {
      const stage = pack.pipeline.find(item => item.label === label);
      if (!stage) return;
      const name = leaderStageName(label);
      const covers = leaderStageCovers(label);
      openEvidence({
        title: `${name}: ${stage.count.toLocaleString()} active applications`,
        subtitle: 'Leader View',
        description: `${scopeNote} Active applications on open roles whose current stage maps to ${name}${covers ? ` (${covers})` : ''}.`,
        sections: [evidenceSection('stage', name, rows(stage.candidateIds, applied), 'Applied')],
      });
    },
    stageWait: (label: string, band: number) => {
      const stage = pack.pipeline.find(item => item.label === label);
      const ids = stage?.waitIds?.[band];
      const wait = PIPELINE_WAIT_BANDS[band];
      if (!stage || !ids || !wait) return;
      const name = leaderStageName(label);
      // Each row is dated by its move into the stage: the date that put it in this band.
      const since = new Map(ids.map((id, i) => [id, stage.waitEnteredAt?.[band]?.[i] ?? null]));
      openEvidence({
        title: `${name}: ${ids.length.toLocaleString()} ${wait.phrase}`,
        subtitle: 'Leader View',
        description: wait.key === 'unknown'
          ? `${scopeNote} Active applications at ${name} whose move into their current stage is missing, conflicting or not yet verified, so how long they have waited is unknown.`
          : `${scopeNote} Active applications at ${name} ${wait.phrase}, counted from the recorded move into that stage.`,
        sections: [evidenceSection('stage-wait', `${name} · ${wait.label}`, rows(ids, c => since.get(c.candidate_id) ?? null), 'In stage since')],
      });
    },
    team: (team: LeaderTeamRow) => openEvidence({
      title: team.team,
      subtitle: 'Leader View',
      description: `${scopeNote} ${team.openRoles.toLocaleString()} open roles in this department, ${team.active.toLocaleString()} active applications, ${team.hires.toLocaleString()} hires in the last ${pack.windows.hiresDays} days. Recruiters: ${team.recruiters.length ? team.recruiters.map(recruiter => recruiter.name).join(', ') : 'none assigned'}.`,
      sections: [
        rolesSection('roles', 'Open roles', pack.roles.filter(role => role.team === team.team)),
        evidenceSection('hires', `Hired · last ${pack.windows.hiresDays} days`, rows(team.hireIds, hiredAt), 'Hired on'),
      ],
    }),
    role: (role: LeaderRoleRow) => openEvidence({
      title: `${rowReqLabel(role)} · ${role.title}`,
      subtitle: 'Leader View',
      description: `${role.team} · hiring manager ${role.hiringManagerName} · recruiter ${role.recruiterName}. Status: ${role.status.toLowerCase()} (${role.statusDetail}). ${role.daysOpen == null ? 'No opening date recorded.' : `Open ${role.daysOpen} days.`} Next step: ${role.nextAction}.`,
      sections: [evidenceSection('applications', 'Active applications', rows(role.candidateIds, applied), 'Applied')],
      // The signed-in page only: the login-free share renders the report without these openers.
      actions: [{ label: 'Open role page', onSelect: () => navigate(rolePath(role.reqId)) }],
    }),
    // A role's offer line opens what the role page's line opens.
    offer: (role: LeaderRoleRow, offer: LeaderRoleOffer) => {
      const candidate = candidateById.get(offer.candidateId);
      if (!candidate) return;
      const title = role.title.trim() || 'This role';
      // Openings still open as the role page counts them (roleOpeningsOf), at the pack's clock.
      const req = reqById.get(role.reqId);
      const openings = req ? roleOpeningsOf(req, pack.asOf) : null;
      openEvidence(offer.kind === 'out'
        ? offerOutEvidence({ title, reqId: role.reqId, candidate, candidates: dataStore.candidates, requisitions: dataStore.requisitions, lookup, stageMapping: dataStore.config.stageMapping, openingsOpen: openings ? openings.open : null, compact: false })
        : notSentEvidence(title, candidate, lookup, pack.asOf));
    },
    recruiter: (recruiter: LeaderRecruiterRow) => openEvidence({
      title: recruiter.name,
      subtitle: 'Leader View',
      description: `${scopeNote} ${recruiter.openRoles.toLocaleString()} open roles across ${recruiter.teams.join(', ')}.`,
      sections: [rolesSection('roles', 'Open roles', pack.roles.filter(role => role.recruiterId === recruiter.id))],
    }),
    orgNode: (node: LeaderOrgNode) => {
      const reqIds = new Set(node.reqIds);
      openEvidence({
        title: `${node.name}${node.title ? `, ${node.title}` : ''}`,
        subtitle: 'Leader View',
        description: `The ${node.openRoles.toLocaleString()} open roles in ${node.name}'s branch of the org: ${node.needsAttention} need attention, ${node.active.toLocaleString()} active applications, ${node.hires.toLocaleString()} hires in the last ${pack.windows.hiresDays} days.`,
        sections: [
          rolesSection('roles', 'Open roles', pack.roles.filter(role => reqIds.has(role.reqId))),
          evidenceSection('hires', `Hired · last ${pack.windows.hiresDays} days`, rows(node.hireIds, hiredAt), 'Hired on'),
        ],
      });
    },
    scopeTo: (node: LeaderOrgNode) => {
      setParams(current => { const next = new URLSearchParams(current); next.set('orgRoot', node.id); next.set('orgDepth', 'all'); return next; }, { replace: true, state: routerState });
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    week: (week: LeaderWeek) => openEvidence({
      title: `Week of ${week.weekStart.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`,
      subtitle: 'Leader View',
      description: `${scopeNote} ${week.hires} ${week.hires === 1 ? 'hire' : 'hires'} and ${week.offersOut} ${week.offersOut === 1 ? 'offer' : 'offers'} extended on roles in scope, Monday to Sunday.`,
      sections: [
        evidenceSection('hires', 'Hired', rows(week.hireIds, hiredAt), 'Hired on'),
        evidenceSection('offers', 'Offers extended', rows(week.offerIds, offerAt), 'Offer extended on', 'offer'),
      ],
    }),
  };

  const initialLoading = state.isLoading && !dataStore.requisitions.length;
  const orgName = currentOrg?.name ?? null;
  // What a live link is about: the leader (or the chosen managers) plus the
  // dimension filters in force now. The date range is not part of it — the
  // page has its own windows.
  const shareScope: LeaderShareScope = {
    rootId,
    depth,
    hiringManagerIds: rootId ? null : filters.hiringManagerIds ?? null,
    filters: {
      businessUnits: scopedFilters.businessUnits, costCenters: filters.costCenters, functions: filters.functions, jobFamilies: filters.jobFamilies,
      levels: filters.levels, regions: filters.regions, locationTypes: filters.locationTypes, recruiterIds: filters.recruiterIds, sources: filters.sources,
    },
  };
  const liveAllowed = liveShareAllowed(shareScope);
  // Without a published structure there is no leader to choose, so the
  // notice below carries the way to fix it. The scope line names the scope;
  // how to pick a leader is in the page's help.
  const noStructure = !payload && !structure.loading;
  const leaderLine = pack.scope.leaderName ? `${pack.scope.leaderName}${pack.scope.leaderTitle ? `, ${pack.scope.leaderTitle}` : ''}` : null;
  const depthWords = pack.scope.label.split(' · ')[1] ?? '';
  const matchedWords = `${pack.scope.matchedManagers.toLocaleString()} of ${pack.scope.people.toLocaleString()} people matched to a hiring-manager account`;
  const someUnmatched = pack.scope.matchedManagers < pack.scope.people;
  const subtitle = leaderLine ? `${leaderLine} · ${depthWords} · ${matchedWords}` : pack.scope.label;
  // A phone says the scope only when it tells the reader something: the
  // leader and how deep (with the people not matched, when some are not), or
  // a narrowed scope ("Selected hiring managers"); the whole workspace is the
  // default and goes unsaid.
  const phoneScope = leaderLine
    ? [leaderLine, depthWords, someUnmatched ? matchedWords : ''].filter(Boolean).join(' · ')
    : pack.scope.label === 'Whole workspace' ? null : pack.scope.label;
  // A department or a team the address names: labelled facts in place of the
  // scope line, with Whole view as a button (44px on a phone). A team whose
  // leader is not resolved (yet) keeps the scope line.
  const factsShown = !!dept || (!!savedRoot && !!leaderLine);
  // Under a department, what the filters narrow it to when that is not a leader ("Selected hiring managers").
  const baseScope = !leaderLine && built && built.scope.label !== 'Whole workspace' ? built.scope.label : null;
  // `allMatched`: say how many people are matched even when all are (the wide header); a phone says it only when some are not.
  const scopeFacts = (allMatched: boolean) => {
    const teamDetail = [depthWords, allMatched || someUnmatched ? matchedWords : ''].filter(Boolean).join(' · ');
    return (
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        <dl className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1">
          {leaderLine && (
            <ScopeFact term="Team">
              <span className="text-sm font-medium text-foreground">{leaderLine}</span>
              {teamDetail && <span className="text-muted-foreground"> · {teamDetail}</span>}
            </ScopeFact>
          )}
          {baseScope && <ScopeFact term="Scope"><span className="text-foreground">{baseScope}</span></ScopeFact>}
          {dept && <ScopeFact term="Department"><span className="text-sm font-medium text-foreground">{dept}</span></ScopeFact>}
        </dl>
        <Button variant="secondary" size="sm" onClick={wholeView}>Whole view</Button>
      </div>
    );
  };
  // A department link the data or the filters leave empty shows why instead of the report.
  const reportShown = !initialLoading && dataStore.requisitions.length > 0 && !deptMissing && !deptOutside;
  const shareRecipe: ShareRecipe = {
    kind: LEADER_VIEW_KIND,
    description: 'Anyone with the link can read this page: numbers, role titles, hiring manager and recruiter names. Candidate names and ids never travel.',
    modes: [
      { value: 'snapshot', label: 'Snapshot', description: 'The page as it is right now. It never changes, so what you saw is what they see.' },
      {
        value: 'live',
        label: 'Live',
        description: `Shows a dated copy of this scope. Refreshes when the live refresh service is enabled; the reader always sees when its numbers were built. Scoped to ${pack.scope.label}, with the filters in force now. Comparisons against history use this scope's own history.`,
        disabledReason: liveAllowed ? undefined : 'needs a leader or chosen hiring managers; a whole workspace can only be shared as a snapshot.',
      },
    ],
    create: (expiresInDays, mode) => createLeaderViewShare({
      pack, organizationId: currentOrg?.id ?? '', orgName, expiresInDays, namesMasked: isMasked, mode: mode as LeaderShareMode, scope: shareScope,
      people: Object.fromEntries(dataStore.users.map(user => [user.user_id, mask(user.name, 'name')])),
    }),
  };
  const noStructureNotice = noStructure && (
    <Notice
      tone="neutral"
      // Primary, as on the Funnel report: it is what scopes this page to a leader (controls README, action weight).
      // Org structure is an admin setting: a member gets who to ask instead of a button to a page they cannot use.
      action={canManageMembers ? <Button variant="primary" size="sm" onClick={() => navigate('/settings/org-structure')}>Set up org structure</Button> : undefined}
    >
      Publish an org structure to scope this page to a leader and their reporting chain; until then it follows the master filters.
      {!canManageMembers && ` ${ORG_STRUCTURE_ADMIN_NOTE}`}
    </Notice>
  );
  // A phone says the same fact as one line under the six numbers it changes,
  // with the set-up step on it for an admin.
  const noStructureLine = noStructure ? (
    <div className="flex flex-wrap items-center gap-x-2 px-1 text-xs text-muted-foreground">
      <span>These numbers follow the master filters until an org structure is published.{!canManageMembers && ` ${ORG_STRUCTURE_ADMIN_NOTE}`}</span>
      {canManageMembers && <Button variant="link" className="text-xs" onClick={() => navigate('/settings/org-structure')}>Set up org structure</Button>}
    </div>
  ) : null;

  return (
    <div className="space-y-4">
      {back}
      {/* Who the page covers: the facts for a department or a team the
          address names, else the scope line (the leader, or the whole workspace). */}
      <SubViewHeader
        title="Leader View"
        notice={factsShown ? scopeFacts(true) : <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"><span>Scope: {subtitle}</span></div>}
        related={related}
        navId="tab:leader-view"
        helpContent={phone ? LEADER_VIEW_PHONE_HELP : LEADER_VIEW_HELP}
        actions={reportShown ? <ShareReportButton share={shareRecipe} /> : undefined}
        phoneActions={null}
        phoneNotice={factsShown ? scopeFacts(false) : phoneScope ? <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground"><span>Scope: {phoneScope}</span></div> : null}
        moreRef={moreRef}
        moreItems={reportShown ? [
          { label: 'Send a link', icon: <Link2 aria-hidden="true" />, onSelect: () => setShareOpen(true) },
          // Files start inside the tap (Safari); they keep the sort and grouping on screen.
          ...(pack.roles.length > 0 ? [
            { label: 'Export open roles (CSV)', icon: <Download aria-hidden="true" />, onSelect: () => downloadsRef.current?.csv(), immediate: true },
            { label: 'Export open roles (Excel)', icon: <FileSpreadsheet aria-hidden="true" />, onSelect: () => { setXlsxFailed(false); downloadsRef.current?.xlsx().catch(() => setXlsxFailed(true)); }, immediate: true },
          ] : []),
        ] : []}
      />
      {/* A phone's Send a link, opened from ⋯; it hands focus back to ⋯ when it closes. */}
      {phone && reportShown && <ShareReportButton share={shareRecipe} open={shareOpen} onOpenChange={setShareOpen} hideTrigger onAfterClose={() => moreRef.current?.focus()} />}
      {phone && xlsxFailed && <Notice tone="danger" action={<Button variant="ghost" onClick={() => setXlsxFailed(false)}>Dismiss</Button>}>Excel download failed. Reload the page and try again.</Notice>}

      {/* A phone leads with the numbers: the set-up step is a line under them (above only when there is no report). */}
      {(!phone || !(initialLoading || reportShown)) && noStructureNotice}
      {/* It changes every number, so it stays above them; one line on a phone. */}
      {pack.unverifiedRoles > 0 && (
        <Notice tone="warning" compact={phone}>{pack.unverifiedRoles.toLocaleString()} open {pack.unverifiedRoles === 1 ? 'role has' : 'roles have'} no verified hiring manager and could not be placed under this leader. They are left out of every number here.</Notice>
      )}

      {initialLoading ? (
        <div className="space-y-4" aria-busy="true"><ChartSkeletonV2 height={120} bars={6} /><ChartSkeletonV2 height={240} bars={4} /></div>
      ) : dataStore.requisitions.length === 0 ? (
        <EmptyStateV2 title="No requisitions loaded" description="Connect Greenhouse or import a CSV to build the Leader view." />
      ) : deptMissing ? (
        <EmptyStateV2 title="Department not found" description="No role in the loaded data is in this department." actions={<Button onClick={wholeView}>Show the whole view</Button>} />
      ) : deptLocked ? (
        <EmptyStateV2 title="You don't have access to this department" description="It is outside the filters an admin in your organization set for you." actions={<Button onClick={wholeView}>Show the whole view</Button>} />
      ) : deptOutside ? (
        <EmptyStateV2 title="This department is outside your current filters" actions={<Button onClick={wholeView}>Show the whole view</Button>} />
      ) : (
        <>
          {/* What to do first, then what is happening. The signed-in page only: a shared link renders the report alone. */}
          <NeedsAMovePanel brief={brief} from={LEADER_VIEW_LINK_FROM} />
          <CloseToOfferPanel brief={brief} from={LEADER_VIEW_LINK_FROM} />
          <LeaderViewReport pack={shownPack ?? pack} open={open} groupBy={parseLeaderRoleGroupBy(params.get('group'))} onGroupByChange={setGroupBy} downloadsRef={downloadsRef} stripNote={noStructureLine} />
        </>
      )}
    </div>
  );
}
