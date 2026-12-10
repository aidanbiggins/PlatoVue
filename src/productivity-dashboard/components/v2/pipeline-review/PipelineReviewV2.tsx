/**
 * PipelineReviewV2 — funnel reports on demand, inside the app.
 *
 * Build a report from a few groups of the org chart (leaders' reporting
 * chains, optionally narrowed by role title), the stage columns wanted and
 * how many weeks back. The report reads like the spreadsheet a leader
 * sketches — groups side by side, one row per week — with every count
 * opening its people, and each group's open roles below in the live Open Req
 * Status table. The report lives in the page link; "Send a link" freezes it
 * into a login-free snapshot, "Save as PDF" prints it, "Download Excel"
 * exports the table.
 *
 * Not in the sidebar: reached by its link. The master filters do not apply,
 * so a report covers the same roles every time it is pulled.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { format } from 'date-fns';
import { Building2, FileSpreadsheet, Pencil, Printer, UsersRound } from 'lucide-react';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { useAuth } from '../../../../contexts/AuthContext';
import { useMask } from '../../../contexts/DataMaskingContext';
import { buildLeaderView } from '../../../services/leaderViewService';
import {
  PIPELINE_REVIEW_COLUMNS,
  buildPipelineReviewWeeks,
  groupHiringManagerIds,
  isHeldInterviewColumn,
  matchesTitleTerms,
  healPipelineReviewSpec,
  parsePipelineReviewSpec,
  pipelineReviewCellRows,
  pipelineReviewSearch,
  resolveGroupLeaders,
  rolesIncluded,
  type PipelineReviewColumn,
  type PipelineReviewSpec,
} from '../../../services/pipelineReviewService';
import { downloadPipelineReviewXlsx } from '../../../services/pipelineReviewExport';
import { createPipelineReviewShare, PIPELINE_REVIEW_KIND } from '../../../services/reportShareService';
import { evidenceSection } from '../../../services/evidenceRows';
import { greenhouseHost } from '../../../services/atsLinks';
import type { MetricFilters } from '../../../types/metrics';
import { useEvidence } from '../evidence';
import { SubViewHeader } from '../SubViewHeader';
import { EmptyStateV2 } from '../EmptyStateV2';
import { ChartSkeletonV2 } from '../ChartSkeletonV2';
import { Button } from '../../common/controls';
import { ShareReportButton, type ShareRecipe } from '../exec-brief/ShareReportButton';
import { PipelineReviewReport, type PipelineReviewGroupView } from './PipelineReviewReport';
import { PipelineReviewOpenReqs } from './PipelineReviewOpenReqs';
import { PipelineReviewBuilder } from './PipelineReviewBuilder';
import { availableRelatedPages } from '../pageMeta';
import { ORG_STRUCTURE_ADMIN_NOTE } from '../settingsNav';
import { PIPELINE_REVIEW_HELP } from '../../../help/pageHelp';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { ViewSheet, ViewStateLine } from '../common/ViewSheet';


const specKey = (spec: PipelineReviewSpec) => pipelineReviewSearch(spec).toString();

export default function PipelineReviewV2() {
  // interviewStages is asked of the data before the source filter, so a
  // channel with no interview at a stage the data records reads 0 there.
  const { state, interviewStages, bookedKits } = useDashboard();
  const structure = useOrgStructure();
  const { currentOrg, canManageMembers } = useAuth();
  const { mask, isMasked } = useMask();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { openEvidence } = useEvidence();
  const { dataStore, filters } = state;
  // A phone (below 768): the report leads. Building it is an Edit report
  // sheet, with one line under its button saying what the report covers.
  const phone = useIsMobile();
  const [editOpen, setEditOpen] = useState(false);
  const payload = structure.version?.payload ?? null;

  // The builder edits a draft; the link follows it, and a link opened fresh
  // (or changed by Back) becomes the draft.
  const [draft, setDraft] = useState<PipelineReviewSpec>(() => parsePipelineReviewSpec(params));
  const written = useRef(specKey(draft));
  useEffect(() => {
    const fromLink = parsePipelineReviewSpec(params);
    if (specKey(fromLink) !== written.current) { written.current = specKey(fromLink); setDraft(fromLink); }
  }, [params]);
  useEffect(() => {
    const key = specKey(draft);
    if (key === written.current) return;
    written.current = key;
    setParams(pipelineReviewSearch(draft), { replace: true });
  }, [draft, setParams]);
  // A re-published chart renumbers its ids: once it loads, match the link's
  // leaders to it by name, and the link is rewritten with the current ids.
  useEffect(() => {
    if (!payload) return;
    setDraft(current => healPipelineReviewSpec(current, payload));
  }, [payload, params]);

  const [asOf, setAsOf] = useState(() => new Date());
  useEffect(() => { setAsOf(new Date()); }, [dataStore.lastImportAt]);
  const reviewFilters = useMemo<MetricFilters>(() => ({ dateRange: filters.dateRange, useWeighted: false, normalizeByLoad: false }), [filters.dateRange]);

  // Only groups with a leader make it into the report; a new group appears once one is picked.
  const specs = useMemo(() => draft.groups.filter(group => group.rootIds.length), [draft.groups]);
  const groups = useMemo(() => specs.map((spec, index) => {
    const label = spec.label.trim() || `Group ${index + 1}`;
    const leaders = resolveGroupLeaders(spec, payload);
    const pack = buildLeaderView({
      requisitions: dataStore.requisitions,
      candidates: dataStore.candidates,
      events: dataStore.events,
      users: dataStore.users,
      config: dataStore.config,
      filters: reviewFilters,
      structure: payload,
      rootId: null,
      rootIds: leaders.found.map(leader => leader.id),
      scopeLabel: label,
      depth: 'all',
      asOf,
      maskName: name => mask(name, 'name'),
    });
    const reqById = new Map(dataStore.requisitions.map(req => [req.req_id, req]));
    const reqIds = new Set(leaders.found.length
      ? (pack.ids.scopedReqIds ?? []).filter(id => matchesTitleTerms(reqById.get(id)?.req_title, spec.titleTerms))
      : []);
    const weeks = buildPipelineReviewWeeks(reqIds, dataStore.candidates, dataStore.events, dataStore.requisitions, asOf, draft.weeks, interviewStages, dataStore.config.countScorecardOnlyInterviews ?? true, dataStore.config.timezone, bookedKits, dataStore.config.interviewSteps);
    const openReqRows = leaders.found.length ? pack.openReqRows.filter(row => reqIds.has(row.req.req_id)) : [];
    return { spec, label, leaders, pack, reqIds, weeks, openReqRows, roles: rolesIncluded(dataStore.requisitions, reqIds, asOf, draft.weeks, { candidates: dataStore.candidates, events: dataStore.events }) };
  }), [specs, payload, dataStore.requisitions, dataStore.candidates, dataStore.events, dataStore.users, dataStore.config, reviewFilters, asOf, mask, draft.weeks, interviewStages, bookedKits]);

  const people = useMemo(() => Object.fromEntries(dataStore.users.map(user => [user.user_id, mask(user.name, 'name')])), [dataStore.users, mask]);

  const views: PipelineReviewGroupView[] = groups.map(group => ({
    label: group.label,
    leaders: group.leaders.found.map(leader => ({ name: mask(leader.name, 'name'), title: leader.title })),
    missingLeaders: group.leaders.missing.length,
    titleTerms: group.spec.titleTerms,
    pack: group.pack,
    openReqRows: group.openReqRows,
    people,
    weeks: group.weeks,
    roles: group.roles.map(role => ({ title: role.title, count: role.count, hiringManager: role.hiringManagerId ? people[role.hiringManagerId] ?? null : null })),
  }));

  const openCell = (groupIndex: number, week: { weekStart: Date }, column: PipelineReviewColumn) => {
    const group = groups[groupIndex];
    const spec = PIPELINE_REVIEW_COLUMNS.find(item => item.key === column);
    if (!group || !spec) return;
    const rows = pipelineReviewCellRows(group.reqIds, dataStore.candidates, dataStore.events, dataStore.requisitions, dataStore.users, asOf, week.weekStart, column, draft.weeks, interviewStages, dataStore.config.countScorecardOnlyInterviews ?? true, dataStore.config.timezone, bookedKits, dataStore.config.interviewSteps);
    openEvidence({
      title: `${group.label} · ${spec.label}`,
      subtitle: `Week of ${format(week.weekStart, 'MMM d, yyyy')}`,
      description: `${spec.label} on ${group.label} roles in the week of ${format(week.weekStart, 'MMM d')}, Monday to Sunday.`,
      // Held interviews list one row per visit, as the Interview Calendar shows it.
      sections: [isHeldInterviewColumn(column)
        ? evidenceSection(column, spec.label, rows, 'Held on', 'interview')
        : evidenceSection(column, spec.label, rows, column === 'hires' ? 'Hired on' : column === 'offers' ? 'Offer extended on' : column === 'applicants' ? 'Applied' : 'Entered on', column === 'offers' ? 'offer' : 'people')],
    });
  };

  const openReqHref = (groupIndex: number): string | null => {
    const group = groups[groupIndex];
    if (!group) return null;
    const ids = groupHiringManagerIds(group.spec, payload);
    if (!ids.length) return null;
    const query = new URLSearchParams();
    for (const id of ids) query.append('hms', id);
    return `/open-req-status?${query.toString()}`;
  };

  const initialLoading = state.isLoading && !dataStore.requisitions.length;
  const ready = !initialLoading && dataStore.requisitions.length > 0 && views.length > 0 && !!payload;
  const noStructure = !payload && !structure.loading;
  // This page hides the master filter bar, so the subtitle says why. The
  // source filter is the exception: it is applied where the data is loaded,
  // so the report counts only those channels and says which.
  const sources = filters.sources ?? [];
  const filterNote = sources.length
    ? `Only the source filter applies: ${sources.join(', ')}`
    : "Master filters don't apply to this report";
  // The scope only: what the report is for is in its help.
  const subtitle = views.length
    ? `${views.map(view => view.label).join(' · ')} · last ${draft.weeks} weeks · as of ${format(asOf, 'MMM d, yyyy')} · ${filterNote}`
    : filterNote;
  // What the report covers, under Edit report on a phone: the groups' names
  // are on their own sections, and "as of" dates every count.
  const reportState = `${views.length ? `${views.length} ${views.length === 1 ? 'group' : 'groups'}` : 'No groups yet'} · last ${draft.weeks} weeks · as of ${format(asOf, 'MMM d, yyyy')} · ${draft.columns.length} ${draft.columns.length === 1 ? 'column' : 'columns'}${draft.detail ? ' · every role listed' : ''}`;
  const openEditor = () => setEditOpen(true);
  const shareRecipe: ShareRecipe = {
    kind: PIPELINE_REVIEW_KIND,
    description: 'Anyone with the link can read this report: weekly counts, role titles, hiring manager and recruiter names. Candidate names and ids never travel. It is a snapshot; send a fresh link when the numbers should move.',
    create: expiresInDays => createPipelineReviewShare({
      organizationId: currentOrg?.id ?? '',
      orgName: currentOrg?.name ?? null,
      expiresInDays,
      namesMasked: isMasked,
      asOf,
      greenhouseHost: greenhouseHost(),
      columns: draft.columns,
      detail: draft.detail,
      groups: views,
    }),
  };

  return (
    <div className="pv-print-report space-y-4">
      <SubViewHeader
        title="Funnel report"
        related={availableRelatedPages('tab:pipeline-review', { onTrackPlan: !!dataStore.config.featureFlags?.onTrackPlanV1, funnelReport: true })}
        navId="tab:pipeline-review"
        notice={<p className="text-xs text-muted-foreground">{subtitle}</p>}
        // A phone keeps the one fact that changes every count; what the report covers is under Edit report.
        phoneNotice={<p className="text-xs text-muted-foreground">{filterNote}</p>}
        helpContent={PIPELINE_REVIEW_HELP}
        actions={ready ? (
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <Button variant="secondary" icon={Printer} className="max-md:hidden" onClick={() => window.print()}>Save as PDF</Button>
            <Button variant="secondary" icon={FileSpreadsheet} className="max-md:hidden" onClick={() => downloadPipelineReviewXlsx(views, draft.columns, asOf)}>Download Excel</Button>
            <div className="min-w-0 max-md:flex-1">
              <ShareReportButton share={shareRecipe} />
            </div>
          </div>
        ) : undefined}
        // The link (the way a report usually travels) stays a labelled
        // button beside the question; printing and the file are in ⋯, which
        // starts each inside the tap.
        phoneActions={ready ? <div className="min-w-0 print:hidden"><ShareReportButton share={shareRecipe} /></div> : null}
        moreItems={ready ? [
          { label: 'Save as PDF', icon: <Printer aria-hidden="true" />, onSelect: () => window.print(), immediate: true },
          { label: 'Download Excel', icon: <FileSpreadsheet aria-hidden="true" />, onSelect: () => downloadPipelineReviewXlsx(views, draft.columns, asOf), immediate: true },
        ] : []}
      />

      {noStructure ? (
        // Groups are leaders' reporting chains, so without a published
        // structure there is nothing to build from: one state, one way out.
        <section className="glass-panel">
          <EmptyStateV2
            icon={Building2}
            title="Publish your org structure to build a funnel report"
            // What a group is (leaders and their reporting chains) is in the page's help.
            // Org structure is an admin setting: a member is told who publishes it instead.
            actions={canManageMembers ? <Button variant="primary" onClick={() => navigate('/settings/org-structure')}>Set up org structure</Button> : <p className="text-sm text-muted-foreground">{ORG_STRUCTURE_ADMIN_NOTE}</p>}
          />
        </section>
      ) : phone ? (
        <div className="space-y-2 print:hidden">
          <Button variant="secondary" icon={Pencil} className="w-full" onClick={openEditor}>Edit report</Button>
          <ViewStateLine>{reportState}</ViewStateLine>
        </div>
      ) : (
        <PipelineReviewBuilder spec={draft} structure={payload} onChange={setDraft} />
      )}
      {/* Each edit rewrites the link and the report under the sheet as it is made. */}
      {phone && !noStructure && <ViewSheet open={editOpen} onClose={() => setEditOpen(false)} title="Edit report" subtitle="Funnel report">
        <PipelineReviewBuilder inSheet spec={draft} structure={payload} onChange={setDraft} />
      </ViewSheet>}

      {noStructure ? null : !views.length ? (
        <section className="glass-panel">
          {/* The builder above holds the one Add a group button; this
              says what the report needs next rather than repeating it. */}
          <EmptyStateV2
            icon={UsersRound}
            title={draft.groups.length ? 'Pick a leader to build the report' : 'No groups yet'}
            description={draft.groups.length
              ? `Each group needs at least one leader from the org chart. Their whole reporting chains come with them.${phone ? ' Pick one in Edit report.' : ''}`
              : `${phone ? 'In Edit report, add a group' : 'Add a group above'}, give it a name, and pick one or more leaders from the org chart. Their whole reporting chains come with them.`}
            // A phone's builder is in a sheet, so the way forward is a button here too.
            actions={phone ? <Button variant="primary" onClick={openEditor}>Build the report</Button> : undefined}
          />
        </section>
      ) : initialLoading || structure.loading ? (
        <div className="space-y-4" aria-busy="true"><ChartSkeletonV2 height={200} bars={6} /><ChartSkeletonV2 height={240} bars={4} /></div>
      ) : dataStore.requisitions.length === 0 ? (
        <EmptyStateV2 title="No requisitions loaded" description="Connect Greenhouse or import a CSV to build the report." />
      ) : (
        <PipelineReviewReport
          groups={views}
          columns={draft.columns}
          detail={draft.detail}
          onCell={openCell}
          openReqHref={openReqHref}
          renderOpenReqs={group => <PipelineReviewOpenReqs rows={group.openReqRows} cutoff={group.pack.asOf} label={group.label} />}
        />
      )}
    </div>
  );
}
