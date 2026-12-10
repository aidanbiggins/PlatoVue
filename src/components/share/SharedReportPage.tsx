/**
 * SharedReportPage — the public `/share/:token` page.
 *
 * Someone's boss opens this. There is no login, no data store, no navigation
 * and no way back into the app: the page fetches one snapshot from the
 * `report-share` Edge Function and renders it. The report itself is the same
 * `WeeklyHiringUpdateView` the app uses, with the same interactive charts —
 * names in the payload were already masked (or dropped) when the link was
 * created, so the view needs no masking context here.
 *
 * Unknown, revoked and expired links all land on the same friendly state.
 * Telling them apart would turn the page into a token oracle.
 */

import React, { useEffect, useState } from 'react';
import { Helmet } from 'react-helmet-async';
import { useParams, useSearchParams } from 'react-router-dom';
import { HelpCircle, LayoutDashboard, Moon, Sun } from 'lucide-react';
import { useTheme } from '../../contexts/ThemeContext';
import { WeeklyHiringUpdateView } from '../../productivity-dashboard/components/v2/exec-brief/WeeklyHiringUpdateView';
import { LeaderViewReport } from '../../productivity-dashboard/components/v2/leader/LeaderViewReport';
import {
  fetchSharedReport,
  reviveHiringUpdatePack,
  reviveLeaderViewPack,
  HIRING_UPDATE_KIND,
  LEADER_VIEW_KIND,
  PIPELINE_REVIEW_KIND,
  pipelineReviewInterviewMeasure,
  revivePipelineReviewWeeks,
  ShareUnavailableError,
  type SharedReport,
} from '../../productivity-dashboard/services/reportShareService';
import type { WeeklyHiringUpdatePack } from '../../productivity-dashboard/services/weeklyHiringUpdateService';
import { parseLeaderRoleGroupBy, type LeaderRoleGroupBy, type LeaderViewPack } from '../../productivity-dashboard/services/leaderViewService';
import { buildLiveLeaderPack, livePeople, type LiveLeaderData } from '../../productivity-dashboard/services/liveLeaderView';
import { reviveOpenReqRows } from '../../productivity-dashboard/services/sharedOpenReqs';
import type { OpenReqRow } from '../../productivity-dashboard/services/openReqStatusService';
import { SharedOpenReqStatus } from '../../productivity-dashboard/components/v2/leader/SharedOpenReqStatus';
import { Segmented } from '../../productivity-dashboard/components/common/controls';
import { Printer, RefreshCw } from 'lucide-react';
import { configureAtsLinks } from '../../productivity-dashboard/services/atsLinks';
import { STORED_REVIEW_DEFAULT_COLUMNS, type PipelineReviewColumn, type PipelineReviewInterviewMeasure } from '../../productivity-dashboard/services/pipelineReviewService';
import { PipelineReviewReport, type PipelineReviewGroupView } from '../../productivity-dashboard/components/v2/pipeline-review/PipelineReviewReport';
import { Button, IconButton } from '../../productivity-dashboard/components/common/controls';
import { HelpDrawer } from '../../productivity-dashboard/components/common/HelpDrawer';
import { LEADER_VIEW_SHARED_HELP } from '../../productivity-dashboard/help/pageHelp/views';
import { BLUEPRINT_KIND, sanitizeBlueprintSummary, type BlueprintSummary } from '../../shared/blueprintSummary';
import { BlueprintSummaryView, blueprintRoleLabel } from '../../productivity-dashboard/components/v2/blueprint/BlueprintSummaryView';
import { EntityLinksOff } from '../../productivity-dashboard/components/v2/common/EntityLink';

const UNAVAILABLE = 'This link is no longer available.';

function formatDay(date: Date): string {
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  return (
    <button
      type="button"
      onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/50 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors"
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
    >
      {theme === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
    </button>
  );
}

/** Every state of the page renders in here. Names never link: the reader has no way into the app. */
function Shell({ subtitle, children }: { subtitle?: React.ReactNode; children: React.ReactNode }) {
  return (
    <EntityLinksOff>
    <div className="min-h-screen bg-background text-foreground">
      <Helmet>
        <title>Shared report — PlatoVue</title>
        <meta name="robots" content="noindex, nofollow" />
      </Helmet>
      <header className="border-b border-border">
        <div className="max-w-5xl mx-auto px-4 md:px-6 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shrink-0">
              <LayoutDashboard className="size-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold leading-tight">PlatoVue</p>
              {subtitle && <p className="text-xs text-muted-foreground truncate">{subtitle}</p>}
            </div>
          </div>
          <ThemeToggle />
        </div>
      </header>
      <main className="max-w-5xl mx-auto px-4 md:px-6 py-6">{children}</main>
    </div>
    </EntityLinksOff>
  );
}

export function SharedReportPage() {
  const { token } = useParams<{ token: string }>();
  const [report, setReport] = useState<SharedReport | null>(null);
  const [pack, setPack] = useState<WeeklyHiringUpdatePack | null>(null);
  const [leaderPack, setLeaderPack] = useState<LeaderViewPack | null>(null);
  const [showLeaderHelp, setShowLeaderHelp] = useState(false);
  const [live, setLive] = useState<{ asOf: Date; error: string | null; stale: boolean; paused?: boolean } | null>(null);
  const [openReqs, setOpenReqs] = useState<{ rows: OpenReqRow[]; people: Record<string, string> } | null>(null);
  const [view, setView] = useState<'leader' | 'open-reqs'>('leader');
  const [blueprint, setBlueprint] = useState<BlueprintSummary | null>(null);
  const [review, setReview] = useState<{ groups: PipelineReviewGroupView[]; asOf: Date | null; columns: PipelineReviewColumn[]; detail: boolean; interviews: PipelineReviewInterviewMeasure } | null>(null);
  // The open-roles grouping lives in the link (`group=`): the sender can
  // send it grouped, and a reader's own choice survives a reload.
  const [searchParams, setSearchParams] = useSearchParams();
  const groupBy = parseLeaderRoleGroupBy(searchParams.get('group'));
  const setGroupBy = (value: LeaderRoleGroupBy) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      if (value === 'none') next.delete('group'); else next.set('group', value);
      return next;
    }, { replace: true });
  };
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable' | 'error'>('loading');
  const [retry, setRetry] = useState(0);
  const [loadedToken, setLoadedToken] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoadedToken(token ?? null);
    if (!token) {
      setStatus('unavailable');
      return;
    }
    setStatus('loading');
    const controller = new AbortController();
    // A live link reads today's rows before it answers; give it longer than a stored snapshot.
    const timeout = setTimeout(() => {
      cancelled = true;
      controller.abort();
      setStatus('error');
    }, 90000);
    fetchSharedReport(token, controller.signal)
      .then((result) => {
        if (cancelled) return;
        const payload = result.payload;
        if (result.kind === PIPELINE_REVIEW_KIND && payload?.kind === PIPELINE_REVIEW_KIND && Array.isArray(payload.groups)) {
          configureAtsLinks({ greenhouseAppHost: payload.greenhouseHost ?? null });
          setReview({
            asOf: payload.asOf ? new Date(payload.asOf) : null,
            // Links made before columns were chosen showed the five funnel
            // stages; they hold no entered counts, so none is shown as 0.
            columns: payload.columns?.length ? payload.columns : STORED_REVIEW_DEFAULT_COLUMNS,
            detail: payload.detail !== false,
            // A link made before screens were counted when held keeps its words.
            interviews: pipelineReviewInterviewMeasure(payload),
            groups: payload.groups.map(group => ({
              label: group.label,
              leaders: group.leaders.map(leader => ({ name: leader.name ?? 'Unnamed', title: leader.title })),
              missingLeaders: group.missingLeaders,
              titleTerms: group.titleTerms ?? [],
              roles: group.roles ?? [],
              pack: reviveLeaderViewPack(group.pack),
              openReqRows: reviveOpenReqRows(group.openReqs ?? []),
              people: group.people ?? {},
              weeks: revivePipelineReviewWeeks(group.weeks),
            })),
          });
          setPack(null);
          setLeaderPack(null);
          setReport(result);
          setStatus('ready');
          return;
        }
        if (result.kind === BLUEPRINT_KIND) {
          let summary: BlueprintSummary | null = null;
          try { summary = sanitizeBlueprintSummary(payload); } catch { summary = null; }
          if (!summary) { setStatus('unavailable'); return; }
          setBlueprint(summary);
          setReview(null);
          setPack(null);
          setLeaderPack(null);
          setReport(result);
          setStatus('ready');
          return;
        }
        setBlueprint(null);
        if (!payload || !('pack' in payload) || !payload.pack) {
          setStatus('unavailable');
          return;
        }
        setReview(null);
        if (result.kind === HIRING_UPDATE_KIND && payload.kind === HIRING_UPDATE_KIND) {
          setPack(reviveHiringUpdatePack(payload.pack));
          setLeaderPack(null);
        } else if (result.kind === LEADER_VIEW_KIND && payload.kind === LEADER_VIEW_KIND) {
          if (payload.mode === 'live') {
            const liveData = result.live as LiveLeaderData | undefined;
            let computed: LeaderViewPack | null = null;
            let liveError = result.liveError ?? null;
            if (liveData && !liveError) {
              try { computed = buildLiveLeaderPack(liveData); } catch (err) { liveError = 'Live numbers could not be computed; showing the snapshot taken when the link was created.'; console.error('[share] live pack failed', err); }
            }
            setLeaderPack(computed ?? reviveLeaderViewPack(payload.pack));
            const building = !computed && result.liveBuilding === true && !liveError;
            setLive({
              asOf: computed && liveData ? new Date(liveData.asOf) : new Date(result.createdAt),
              error: liveError ?? (computed || building ? null : 'Live numbers were not available; showing the snapshot taken when the link was created.'),
              stale: result.liveStale === true || building,
              paused: result.livePaused === true,
            });
            setOpenReqs(computed && liveData ? { rows: computed.openReqRows, people: livePeople(liveData) } : payload.openReqs ? { rows: reviveOpenReqRows(payload.openReqs), people: payload.people ?? {} } : null);
          } else {
            setLeaderPack(reviveLeaderViewPack(payload.pack));
            setLive(null);
            setOpenReqs(payload.openReqs ? { rows: reviveOpenReqRows(payload.openReqs), people: payload.people ?? {} } : null);
          }
          setPack(null);
        } else {
          setStatus('unavailable');
          return;
        }
        setReport(result);
        setStatus('ready');
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (e instanceof ShareUnavailableError) {
          setStatus('unavailable');
          return;
        }
        setStatus('error');
      }).finally(() => clearTimeout(timeout));
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [token, retry]);

  if (status === 'loading' || loadedToken !== (token ?? null)) {
    return (
      <Shell>
        <div className="space-y-4" aria-busy="true" aria-label="Loading the report">
          <p role="status" className="sr-only">Loading the report…</p>
          <div className="h-8 w-64 rounded-lg bg-muted/50 animate-pulse" />
          <div className="h-64 rounded-lg bg-muted/50 animate-pulse" />
        </div>
      </Shell>
    );
  }

  if (status === 'unavailable' || status === 'error') {
    return (
      <Shell>
        <div role={status === 'error' ? 'alert' : 'status'} className="glass-panel rounded-3xl p-6 text-center">
          <h1 className="text-lg font-semibold text-foreground">
            {status === 'unavailable' ? UNAVAILABLE : 'This report could not be loaded.'}
          </h1>
          <p className="text-sm text-muted-foreground mt-2">
            {status === 'unavailable'
              ? 'The link may have expired or been revoked. Ask whoever sent it for a new one.'
              : 'Check your connection and try again. If the problem continues, ask the sender for a new link.'}
          </p>
          {status === 'error' && <Button className="mt-4" onClick={() => setRetry(value => value + 1)}>Try again</Button>}
        </div>
      </Shell>
    );
  }

  const scopeLabel = report && 'scopeLabel' in report.payload ? report.payload.scopeLabel ?? null : null;
  const subtitle = report
    ? [
        report.orgName ? `Shared by ${report.orgName}` : 'Shared report',
        `as of ${formatDay(report.createdAt)}`,
        `expires ${formatDay(report.expiresAt)}`,
      ].join(' · ')
    : undefined;

  return (
    <Shell subtitle={subtitle}>
      {scopeLabel && !review && <p className="text-xs text-muted-foreground mb-3">{scopeLabel}</p>}
      {leaderPack && (
        <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
          <h1 className="text-lg font-semibold text-foreground">
            {leaderPack.scope.leaderName ? `Leader view · ${leaderPack.scope.leaderName}` : 'Leader view'}
            <span className="block text-sm font-normal text-muted-foreground">
              {live ? `${live.paused ? 'Refresh paused' : 'Saved numbers'} · as of ${live.asOf.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : `as of ${formatDay(leaderPack.asOf)}`}
            </span>
          </h1>
          <div className="flex flex-wrap items-center gap-2">
            {openReqs && (
              <Segmented ariaLabel="Which view" value={view} onChange={value => setView(value as 'leader' | 'open-reqs')} options={[{ value: 'leader', label: 'Leader view' }, { value: 'open-reqs', label: 'Open Req Status' }]} />
            )}
            {live && <Button icon={RefreshCw} onClick={() => setRetry(value => value + 1)}>{live.paused ? 'Check for updates' : 'Refresh numbers'}</Button>}
          </div>
        </div>
      )}
      {live?.error && <p role="status" className="text-sm text-warning mb-3">{live.error}</p>}
      {live && !live.error && live.stale && (
        <p role="status" className="text-xs text-muted-foreground mb-3">
          {live.paused
            ? 'Refreshes are paused for this workspace, so these numbers are as old as the time above.'
            : 'These are saved numbers. A refresh has been requested but may be delayed; check again later.'}
        </p>
      )}
      {live && !live.error && !live.stale && <p className="text-xs text-muted-foreground mb-3">Counts reflect the saved scope and timestamp above. Rates marked &ldquo;Exp&rdquo;, the coverage tint and stale counts are modelled on this leader&apos;s own roles, not the whole organization, so they can differ from the full app.</p>}
      {review && (
        <div className="pv-print-report">
          <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
            <h1 className="text-lg font-semibold text-foreground">
              Funnel report
              <span className="block text-sm font-normal text-muted-foreground">{review.groups.map(group => group.label).join(' · ')}{review.asOf ? ` · as of ${formatDay(review.asOf)}` : ''}</span>
            </h1>
            <Button className="print:hidden" variant="secondary" icon={Printer} onClick={() => window.print()}>Save as PDF</Button>
          </div>
          <PipelineReviewReport groups={review.groups} columns={review.columns} detail={review.detail} interviews={review.interviews} />
        </div>
      )}
      {blueprint && (
        <div className="space-y-4">
          <h1 className="text-lg font-semibold text-foreground">
            Hiring blueprint · {blueprint.hires > 1 ? `${blueprint.hires} × ` : ''}{blueprintRoleLabel(blueprint)}
            <span className="block text-sm font-normal text-muted-foreground">What it will take to fill this role, from {report?.orgName ?? 'the team'}'s own hiring history</span>
          </h1>
          <BlueprintSummaryView summary={blueprint} audience="shared" />
        </div>
      )}
      {pack && <WeeklyHiringUpdateView pack={pack} />}
      {leaderPack && (view === 'open-reqs' && openReqs ? <SharedOpenReqStatus pack={leaderPack} rows={openReqs.rows} people={openReqs.people} /> : (
        <>
          {/* How the panels count, as the app's ? says it: the panels carry no captions. No guide link: it would lead a login-free reader into the app. */}
          <div className="flex justify-end print:hidden">
            <IconButton aria-label="Show help" className="-my-2" onClick={() => setShowLeaderHelp(true)}>
              <HelpCircle className="h-4 w-4" aria-hidden="true" />
            </IconButton>
          </div>
          <LeaderViewReport pack={leaderPack} groupBy={groupBy} onGroupByChange={setGroupBy} />
          <HelpDrawer isOpen={showLeaderHelp} onClose={() => setShowLeaderHelp(false)} title="Leader View" content={LEADER_VIEW_SHARED_HELP} />
        </>
      ))}
      <p className="text-xs text-muted-foreground mt-4">
        {leaderPack
          ? (live && !live.error
            ? 'A refreshable link: the timestamp shows when these numbers were loaded. Refresh may be paused or delayed. Candidate names and ids are not included in shared reports.'
            : 'A snapshot, not a live view. Candidate names and ids are not included in shared reports.')
          : review || blueprint
            ? 'A snapshot, not a live view. Candidate names and ids are not included in shared reports.'
            : 'A snapshot, not a live view. New-hire names are not included in shared reports.'}
      </p>
    </Shell>
  );
}

export default SharedReportPage;
