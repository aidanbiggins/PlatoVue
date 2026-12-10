/**
 * Hiring Blueprint: what it will take to fill a role that does not exist
 * yet, from your own history (docs/blueprint-plan-2026-10-21.md).
 *
 * One page, no wizard: the role bar on top drives everything below it and
 * lives in the URL. The answer leads (PlanVerdict), then When / How many /
 * From where, then the reqs the estimate is based on and what it rests on.
 * Every number opens the rows it was counted from. What-if mode turns the
 * measured rates and step gaps into inputs; edits are labelled wherever they
 * show and never change the data.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Bookmark, Copy, FolderOpen, Send, SlidersHorizontal } from 'lucide-react';
import { useAuth } from '../../../../contexts/AuthContext';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useForecastingBenchmarks } from '../../../hooks/useForecastingBenchmarks';
import { useOutreach } from '../../../hooks/useOutreach';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useEvidence } from '../evidence';
import { evidenceLookup, evidenceRowsForIds, evidenceSection } from '../../../services/evidenceRows';
import { buildBlueprint, type BlueprintEdits, type BlueprintFunnelRow, type BlueprintMilestone, type BlueprintPlan, type BlueprintSourceRow, type FunnelKey } from '../../../services/blueprint/blueprintPlan';
import { BLUEPRINT_STEPS, type BlueprintStep, type HireRecord } from '../../../services/blueprint/hireIndex';
import { getCohortBenchmark, NoMeasuredHiresError, predictTimeToFill } from '../../../services/forecastingService';
import { blueprintShortHeadline, blueprintStatus, summarizeBlueprint } from '../../../services/blueprint/blueprintSummary';
import { blueprintTeamLoad, cohortReqIds, type TeamLoadRow } from '../../../services/blueprint/teamLoad';
import { deleteSavedBlueprint, linkBlueprintToReq, listSavedBlueprints, saveBlueprint, type SavedBlueprint } from '../../../services/blueprint/savedBlueprints';
import { planVsActual, type PlanVsActualStep } from '../../../services/blueprint/planVsActual';
import { createBlueprintShare } from '../../../services/reportShareService';
import { BLUEPRINT_KIND } from '../../../../shared/blueprintSummary';
import { useOwnBenchmarks } from '../../../hooks/useBenchmarks';
import { useBlueprintBacktest } from '../../../hooks/useBlueprintBacktest';
import { blueprintAccuracyLine } from '../../../services/blueprint/blueprintBacktest';
import { isSourcedCredit } from '../../../services/enrichment/sourcedCredit';
import { makeActionableRecruiterFilter, officeOf } from '../../../services/enrichment/selectors';
import type { EvidenceRow } from '../../../types/evidence';
import type { WorkloadAnalysisResult } from '../../../types/workloadTypes';
import { Badge, Button, Disclosure, Field, Notice, Segmented, Select, NumberInput, Input } from '../../common/controls';
import { GlassModal } from '../../common/overlay';
import { ShareReportButton } from '../exec-brief/ShareReportButton';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useFlashStatus } from '../common/FlashStatus';
import type { PageMoreItem } from '../common/PageMoreMenu';
import { VerdictFigure } from '../plan/VerdictFigure';
import { PlanVerdict, planHref, type PlanStatus } from '../plan/PlanVerdict';
import { SubViewHeader } from '../SubViewHeader';
import { EmptyStateV2 } from '../EmptyStateV2';
import { ChartSkeletonV2 } from '../ChartSkeletonV2';
import { HIRING_BLUEPRINT_PAGE_HELP } from '../../../help/pageHelp/plan';
import { availableRelatedPages } from '../pageMeta';
import { PanelTitle, TinyLabel } from '../HeadingsV2';
import { NA } from '../format';
import { BlueprintTimeline } from './BlueprintTimeline';
import { BlueprintFunnel } from './BlueprintFunnel';
import { BlueprintSources, BlueprintComparables } from './BlueprintSources';
import { BlueprintTeamLoad, BlueprintTeamPeople, type RecruiterRoom } from './BlueprintTeamLoad';
import { BlueprintStartDate, type StartDateHandle } from './BlueprintStartDate';
import { BlueprintMarket } from './BlueprintMarket';
import { BlueprintRoleLine } from './BlueprintRoleLine';
import { ViewSheet, ViewSheetSection } from '../common/ViewSheet';
import { BlueprintTitleInput } from './BlueprintTitleInput';
import { buildTitleIndex, type InferredRole } from '../../../services/blueprint/titleMatch';
import { hiringRequisitions } from '../../../services/requisitionPurpose';
import { CountUp } from './motion';
import { RiseIn } from '../RiseIn';
import { BlueprintCompare, OpenedBlueprint, SavedBlueprintsList } from './BlueprintSaved';
import { MAX_HIRES, formatDay, formatShortDay, parseDay, readBlueprintParams, writeBlueprintParams, type BlueprintParams } from './blueprintParams';

const DAY_MS = 86_400_000;
const OUTREACH_WEEKS = 12;
const TIER_WORDS: Record<string, string> = {
  functionLevelFamilyOffice: 'same function, level, job family and office',
  functionLevelOffice: 'same function, level and office',
  functionOffice: 'same function and office, any level',
  functionLevelFamily: 'same function, level and job family',
  functionLevel: 'same function and level',
  functionFamily: 'same function and job family, any level',
  function: 'same function, any level',
  jobFamily: 'same job family',
  location: 'same location type',
  level: 'same level',
  global: 'every role',
};

export function HiringBlueprintPage() {
  const { state } = useDashboard();
  const { requisitions, candidates, events, users, config, lastImportAt } = state.dataStore;
  const { currentOrg, user, canManageMembers } = useAuth();
  const hmFriction = state.hmFriction ?? [];
  const { benchmarks, status } = useForecastingBenchmarks(state);
  const { mask } = useMask();
  const { openEvidence } = useEvidence();
  const [search, setSearch] = useSearchParams();
  const params = readBlueprintParams(search);
  const [edits, setEdits] = useState<BlueprintEdits>({});
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [saved, setSaved] = useState<SavedBlueprint[] | null>(null);
  const [savedError, setSavedError] = useState<string | null>(null);
  const [savedVersion, setSavedVersion] = useState(0);
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [saving, setSaving] = useState<{ name: string; busy: boolean; error: string | null } | null>(null);
  const openedId = search.get('saved');
  const [moreOpen, setMoreOpen] = useState(false);
  const startDate = useRef<StartDateHandle | null>(null);
  const [savedOpen, setSavedOpen] = useState(false);
  // A phone keeps Saved, Copy summary, Save and Send a link in the header's
  // ⋯ menu; a copy there says it worked in a moment's flash.
  const phone = useIsMobile();
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const flash = useFlashStatus();
  const [shareOpen, setShareOpen] = useState(false);
  // On a phone, once a role is set, the inputs fold to one line with Change,
  // which opens them in a sheet. Before a role is set the form is the page
  // and stays inline, and it never folds while it is being filled in: only a
  // popular role, an opened saved blueprint or the form's own Done folds it.
  const [inlineForm, setInlineForm] = useState(() => !params.profile.function);
  const [roleSheetOpen, setRoleSheetOpen] = useState(false);
  const showRoleLine = phone && !!params.profile.function && !inlineForm;
  // A popular role picked far down a phone's page folds the long form above
  // it, which would leave the screen mid-answer: bring the role line up under
  // the app bar so it and the answer's headline are in view. Measured by
  // layout (offsetTop), not the box, which still carries the rise animation's
  // offset; the root's scroll padding is the app bar's height.
  const roleLineRef = useRef<HTMLElement | null>(null);
  const raiseRoleLine = useRef(false);
  useEffect(() => {
    if (!showRoleLine || !raiseRoleLine.current) return;
    raiseRoleLine.current = false;
    const line = roleLineRef.current;
    if (!line || typeof window.scrollTo !== 'function') return;
    let top = 0;
    for (let node: HTMLElement | null = line; node; node = node.offsetParent as HTMLElement | null) top += node.offsetTop;
    const barHeight = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    const shownAt = top - window.scrollY;
    if (shownAt >= barHeight && shownAt <= window.innerHeight / 2) return;
    window.scrollTo({ top: Math.max(0, top - barHeight), behavior: 'smooth' });
  }, [showRoleLine]);
  const closeRoleSheet = () => {
    setRoleSheetOpen(false);
    // Cleared in the sheet: the form is the page again.
    if (!params.profile.function) setInlineForm(true);
  };
  // "Add a start date" from the answer opens the sheet with the date picker:
  // the picker opens as soon as its field is in the page.
  const pendingStartDate = useRef(false);
  const startDateRef = useCallback((handle: StartDateHandle | null) => {
    startDate.current = handle;
    if (handle && pendingStartDate.current) {
      pendingStartDate.current = false;
      handle.open();
    }
  }, []);
  const openStartDate = () => {
    if (!showRoleLine) { startDate.current?.open(); return; }
    pendingStartDate.current = true;
    setRoleSheetOpen(true);
  };

  // What-if edits belong to the role they were made on: a new role starts on its own data.
  const roleKey = [params.profile.function, params.profile.level, params.profile.jobFamily, params.profile.locationType, params.profile.office].join('|');
  // The title box: what is typed (kept as typed), and the fields read from the matches when it was applied.
  const [titleDraft, setTitleDraft] = useState(params.title ?? '');
  const [fromTitle, setFromTitle] = useState<{ title: string; role: InferredRole } | null>(null);
  // The box follows the URL (a link, a saved blueprint, Back) but not every keystroke.
  useEffect(() => { setTitleDraft(params.title ?? ''); }, [params.title]);
  const [editsRole, setEditsRole] = useState(roleKey);
  if (editsRole !== roleKey) {
    setEditsRole(roleKey);
    if (Object.keys(edits.rates ?? {}).length + Object.keys(edits.gaps ?? {}).length > 0 && !search.get('saved')) setEdits({});
  }

  const update = useCallback((next: Partial<BlueprintParams>) => {
    setSearch(writeBlueprintParams({ ...params, ...next, profile: { ...params.profile, ...(next.profile ?? {}) } }), { replace: true });
  }, [params, setSearch]);

  // "Today" is the data date, as on every Plan page.
  const kickoff = useMemo(() => {
    const at = lastImportAt ?? new Date();
    return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  }, [lastImportAt]);

  // ── Options from the reqs the data holds.
  const options = useMemo(() => {
    const uniq = (values: Array<string | null | undefined>) => [...new Set(values.filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b));
    const managerIds = new Set(requisitions.map(r => r.hiring_manager_id).filter(Boolean));
    return {
      functions: uniq(requisitions.map(r => r.function)),
      levels: uniq(requisitions.filter(r => !params.profile.function || r.function === params.profile.function).map(r => r.level)),
      families: uniq(requisitions.map(r => r.job_family)),
      // Offices by how many reqs sat there, most first: the job's own office, never the region placeholder.
      offices: (() => { const n = new Map<string, number>(); for (const r of requisitions) { const o = officeOf(r); if (o) n.set(o, (n.get(o) ?? 0) + 1); } return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([o]) => o); })(),
      locations: uniq(requisitions.map(r => r.location_type)),
      // A user row can arrive without a name: label it by email or id, never sort on undefined.
      managers: users.filter(u => managerIds.has(u.user_id)).map(u => ({ value: u.user_id, label: u.name ? mask(u.name, 'name') : (u.email || u.user_id) })).sort((a, b) => a.label.localeCompare(b.label)),
    };
  }, [requisitions, users, params.profile.function, mask]);

  // ── Juicebox weeks against the sourced adds in them (D11).
  const outreachSummary = useOutreach({ kind: 'recent', count: OUTREACH_WEEKS }, { followFilters: false });
  const outreach = useMemo(() => {
    const synced = outreachSummary.weeks.filter(w => w.state === 'synced' && !w.current && w.counts);
    if (synced.length === 0) return null;
    const contacted = synced.reduce((n, w) => n + (w.counts?.contacted ?? 0), 0);
    const ranges = synced.map(w => { const start = Date.parse(`${w.weekStart}T00:00:00Z`); return [start, start + 7 * DAY_MS] as const; });
    const sourcedAddIds: string[] = [];
    for (const c of candidates) {
      const at = c.applied_at?.getTime();
      if (at === undefined || !ranges.some(([s, e]) => at >= s && at < e)) continue;
      if (isSourcedCredit(c)) sourcedAddIds.push(c.candidate_id);
    }
    return { contacted, sourcedAdds: sourcedAddIds.length, weeks: synced.length, sourcedAddIds };
  }, [outreachSummary.weeks, candidates]);

  const target = parseDay(params.target);
  const ready = !!benchmarks && !!params.profile.function;
  const result = useMemo((): { plan: BlueprintPlan } | { error: string } | null => {
    if (!ready || !benchmarks) return null;
    try {
      return { plan: buildBlueprint({ profile: params.profile, hires: params.hires, kickoff, target, confidence: params.confidence, benchmarks, hmFriction, config, edits, outreach }) };
    } catch (err) {
      if (err instanceof NoMeasuredHiresError) return { error: err.message };
      throw err;
    }
  // `params`/`target` are re-read from the URL each render; key on their values.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, benchmarks, search.toString(), kickoff, hmFriction, config, edits, outreach]);
  const plan = result && 'plan' in result ? result.plan : null;

  // ── Team hours (P2): interview time per candidate per step, in the cohort.
  const teamLoad = useMemo((): TeamLoadRow[] => {
    if (!plan || !benchmarks?.interviewLoad) return [];
    return blueprintTeamLoad(plan, benchmarks.interviewLoad, cohortReqIds(requisitions, params.profile, plan.cohort.tier));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan, benchmarks, requisitions, search.toString()]);
  const cohortRecords = useMemo(() => {
    if (!plan) return [];
    const ids = new Set(plan.cohort.hireIds);
    return (benchmarks?.hires ?? []).filter(r => ids.has(r.candidateId));
  }, [plan, benchmarks]);
  const flaggedHires = cohortRecords.filter(r => r.openingAfterApplied).length;
  // Recruiters with measured room: people who can recruit (no placeholders or
  // departed), the ones who owned reqs like this first.
  const workload = state.ccWorkerData?.workloadAnalysis as WorkloadAnalysisResult | undefined;
  const recruitersWithRoom = useMemo((): RecruiterRoom[] | null => {
    if (!workload || !plan) return null;
    const actionable = makeActionableRecruiterFilter(users);
    const cohortReqs = cohortReqIds(requisitions, params.profile, plan.cohort.tier);
    const owned = new Map<string, number>();
    for (const r of requisitions) if (cohortReqs.has(r.req_id) && r.recruiter_id) owned.set(r.recruiter_id, (owned.get(r.recruiter_id) ?? 0) + 1);
    return workload.recruiterSummaries
      .filter(r => actionable(r.recruiterId) && (r.screenLoad?.headroomScreens ?? 0) > 0)
      .map(r => ({
        id: r.recruiterId, name: mask(r.recruiterName, 'name'), headroomScreens: r.screenLoad!.headroomScreens!, rolesLikeThis: owned.get(r.recruiterId) ?? 0,
        // Nothing else modelled for them this week: the room is a whole empty week, not a measured pace.
        emptyWeek: r.totalHours - (r.screenLoad?.hoursPerWeek ?? 0) < 1,
      }))
      .sort((a, b) => b.rolesLikeThis - a.rolesLikeThis || b.headroomScreens - a.headroomScreens);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workload, mask, users, requisitions, plan, search.toString()]);

  // ── Cross-company line (P4): the org-level time to fill, only above the anonymity floor.
  const peers = useOwnBenchmarks(currentOrg?.id, 'trailing_365d');
  const peerLine = useMemo(() => {
    if (peers.status !== 'ready') return null;
    const cohort = peers.data.cohorts.ttf_days;
    if (!cohort || cohort.suppressed || cohort.median === null) return null;
    const own = peers.data.rows.find(r => r.metric_key === 'ttf_days' && r.period === 'trailing_365d');
    return `Companies like yours: median ${Math.round(cohort.median)} days to fill across all roles over the last year (${cohort.organizations} organizations)${own?.value != null ? `; yours ${Math.round(own.value)} days` : ''}. Not matched to this role.`;
  }, [peers]);

  // ── Accuracy (P4): the same rule replayed on past reqs, in its own Worker.
  const backtest = useBlueprintBacktest(state);
  const accuracyLine = backtest.report ? blueprintAccuracyLine(backtest.report) : null;
  const accuracyShort = backtest.report && backtest.report.n > 0
    ? `the 75% date held on ${backtest.report.p75Held} of ${backtest.report.n} past reqs (${Math.round((backtest.report.p75Held / backtest.report.n) * 100)}%).`
    : null;
  const accuracy = backtest.report && backtest.report.n > 0 ? { held: backtest.report.p75Held, n: backtest.report.n, rangeHeld: backtest.report.rangeHeld } : null;

  // ── The plan as it leaves the page: saved, shared, sent.
  const summary = useMemo(() => plan ? summarizeBlueprint(plan, {
    profile: params.profile, title: params.title, hires: params.hires, confidence: params.confidence, kickoff,
    load: teamLoad.map(r => ({ step: r.step, label: r.label, hoursPerCandidate: r.hoursPerCandidate, totalHours: r.totalHours, hoursPerWeek: r.hoursPerWeek, who: r.who })),
    accuracy,
  }) : null,
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [plan, teamLoad, kickoff, search.toString(), accuracy?.held, accuracy?.n, accuracy?.rangeHeld]);

  // ── Saved blueprints (P3): the organization's list, one open, two compared.
  useEffect(() => {
    if (!currentOrg?.id) return;
    let live = true;
    setSavedError(null);
    listSavedBlueprints(currentOrg.id).then(
      list => { if (live) setSaved(list); },
      () => { if (live) { setSaved([]); setSavedError('Saved blueprints could not be loaded. Try again in a moment.'); } },
    );
    return () => { live = false; };
  }, [currentOrg?.id, savedVersion]);
  const opened = useMemo(() => saved?.find(b => b.id === openedId) ?? null, [saved, openedId]);
  const canChange = useCallback((b: SavedBlueprint) => b.createdBy === user?.id || canManageMembers, [user?.id, canManageMembers]);
  const openSaved = (b: SavedBlueprint) => {
    const next = writeBlueprintParams({ profile: b.params.profile, hires: b.params.hires, target: b.params.target, confidence: b.params.confidence });
    next.set('saved', b.id);
    setSearch(next, { replace: false });
    setEdits(b.params.edits ?? {});
    setInlineForm(false);
    window.scrollTo?.({ top: 0, behavior: 'smooth' });
  };
  const closeSaved = () => { const next = new URLSearchParams(search); next.delete('saved'); setSearch(next, { replace: true }); };
  const tracking = useMemo(() => {
    if (!opened?.reqId) return null;
    const req = requisitions.find(r => r.req_id === opened.reqId);
    return req ? planVsActual(opened.summary, req, candidates, events, config, lastImportAt ?? new Date()) : null;
  }, [opened, requisitions, candidates, events, config, lastImportAt]);
  const reqOptions = useMemo(() => requisitions
    .filter(r => !params.profile.function || r.function === params.profile.function)
    .map(r => ({ value: r.req_id, label: r.req_title ? `${r.req_title}${r.status ? ` · ${r.status}` : ''}` : r.req_id }))
    .sort((a, b) => a.label.localeCompare(b.label)), [requisitions, params.profile.function]);
  const doSave = async () => {
    if (!saving || !summary || !currentOrg?.id || !user?.id) return;
    setSaving({ ...saving, busy: true, error: null });
    try {
      const b = await saveBlueprint({ orgId: currentOrg.id, userId: user.id, name: saving.name, params: { profile: params.profile, hires: params.hires, target: params.target, confidence: params.confidence, edits }, summary });
      setSaving(null);
      setSaved(list => [b, ...(list ?? [])]);
      const next = new URLSearchParams(search); next.set('saved', b.id); setSearch(next, { replace: true });
    } catch (err) {
      setSaving(s => s && { ...s, busy: false, error: err instanceof Error ? err.message : 'Could not save the blueprint' });
    }
  };

  // ── Evidence plumbing: every number opens its rows.
  const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  const candidateById = useMemo(() => new Map(candidates.map(c => [c.candidate_id, c])), [candidates]);
  const recordById = useMemo(() => new Map((benchmarks?.hires ?? []).map(r => [r.candidateId, r])), [benchmarks]);
  const hireRows = useCallback((ids: string[], measure?: (r: HireRecord) => number | null): EvidenceRow[] =>
    evidenceRowsForIds(ids, candidateById, lookup, c => c.hired_at ?? null).map(row => {
      const r = recordById.get(row.candidateId);
      const value = r ? (measure ? measure(r) : r.fillDays) : null;
      return { ...row, measure: { value, text: value === null ? NA : `${value} days` } };
    }), [candidateById, lookup, recordById]);
  const withMeasure = (key: string, label: string, rows: EvidenceRow[], measureHeader: string) => ({ ...evidenceSection(key, label, rows, 'Hired on'), measureHeader });

  const openHires = (filter?: 'opening-after-applied') => plan && openEvidence(filter
    ? {
      title: 'Opening created after the hire applied',
      description: `Past hires in ${plan.cohort.description} who filled an opening created after they had applied. The plan counts their days from their application, not from the opening.`,
      sections: [withMeasure('hires', 'Hires', hireRows(plan.cohort.hireIds.filter(id => recordById.get(id)?.openingAfterApplied)), 'Days to fill')],
    }
    : {
      title: 'Past hires like this',
      description: `${plan.cohort.hires} hires in ${plan.cohort.description}, each with the days from the opening it filled to the hire. The P25, P50 and P75 are the same numbers Scenarios and On-track use.`,
      sections: [withMeasure('hires', 'Hires', hireRows(plan.cohort.hireIds), 'Days to fill')],
    });
  const openWithin = () => plan?.target && openEvidence({
    title: `Filled within ${plan.target.daysAvailable} days`,
    description: `Of ${plan.cohort.hires} past hires in ${plan.cohort.description}, the ones that filled within the ${plan.target.daysAvailable} days from today to ${formatDay(plan.target.date)}${plan.timing.editDelta ? `, after your edits (${plan.timing.editDelta > 0 ? '+' : ''}${plan.timing.editDelta} days)` : ''}.`,
    sections: [
      withMeasure('within', 'In time', hireRows(plan.cohort.hireIds.filter(id => (recordById.get(id)?.fillDays ?? Infinity) + plan.timing.editDelta <= plan.target!.daysAvailable)), 'Days to fill'),
      withMeasure('over', 'Took longer', hireRows(plan.cohort.hireIds.filter(id => (recordById.get(id)?.fillDays ?? Infinity) + plan.timing.editDelta > plan.target!.daysAvailable)), 'Days to fill'),
    ],
  });
  const openGap = (m: BlueprintMilestone) => {
    if (!m.gap || m.step === 'HIRED') return;
    const next = BLUEPRINT_STEPS[BLUEPRINT_STEPS.indexOf(m.step) + 1];
    openEvidence({
      title: `${m.label}: ${m.gap.value} days to the next step`,
      description: `Past hires in ${m.gap.from} who took both steps on record, in order. The plan uses the median gap.`,
      sections: [withMeasure('gap', 'Hires', hireRows(m.gap.ids, r => {
        const from = r.stepDays[m.step as BlueprintStep];
        const to = next ? r.stepDays[next] : r.fillDays;
        return from === null || to === null ? null : to - from;
      }), 'Days to next step')],
    });
  };
  const openRate = (row: BlueprintFunnelRow) => row.rate && openEvidence({
    title: `${row.label}: ${Math.round(row.rate.measured! * 100)}% go on`,
    description: row.key === 'APPLIED'
      ? `Candidates in ${row.rate.from} who applied or were added. The rate is the share who reached a recruiter screen or later.`
      : `Candidates in ${row.rate.from} who entered this step. The rate is the share who reached the next one.`,
    sections: [evidenceSection('entered', row.key === 'APPLIED' ? 'Applied or added' : 'Entered this step', evidenceRowsForIds(row.rate.ids, candidateById, lookup), 'Applied on')],
  });
  const openSource = (s: BlueprintSourceRow) => plan && openEvidence({
    title: `${s.source}: ${s.pastHires} past hires`,
    description: `Hires in ${plan.cohort.description} who came through ${s.source}.`,
    sections: [withMeasure('hires', 'Hires', hireRows(s.hireIds), 'Days to fill')],
  });
  const openOutreach = () => outreach && openEvidence({
    title: 'Sourced candidates added in the synced weeks',
    description: `Sourced applications added to Greenhouse in the ${outreach.weeks} Juicebox weeks PlatoVue has read, against ${outreach.contacted.toLocaleString()} people put into outreach in the same weeks.`,
    sections: [evidenceSection('adds', 'Sourced adds', evidenceRowsForIds(outreach.sourcedAddIds, candidateById, lookup, c => c.applied_at ?? null), 'Added on')],
  });
  const openManager = () => plan?.manager && openEvidence({
    title: 'This manager\'s past hires',
    description: 'Every measured hire on a req this hiring manager owned, any role.',
    sections: [withMeasure('hires', 'Hires', hireRows(plan.manager.hireIds), 'Days to fill')],
  });

  const loadByKey = useMemo(() => new Map((benchmarks?.interviewLoad ?? []).map(r => [`${r.candidateId}|${r.step}`, r])), [benchmarks]);
  const openLoadStep = (row: TeamLoadRow) => openEvidence({
    title: `${row.label}: ${row.hoursPerCandidate === null ? NA : Math.round(row.hoursPerCandidate * 10) / 10} hours per candidate`,
    description: `Candidates ${row.from === 'cohort' ? `in ${plan?.cohort.description ?? 'this cohort'}` : 'in any role (none measured for this cohort)'} whose every held ${row.label.toLowerCase()} had a booked length. Each one's hours are the booked minutes times the people in the room; the plan uses the median.`,
    sections: [{
      ...evidenceSection('load', 'Candidates', evidenceRowsForIds(row.candidateIds, candidateById, lookup).map(r => {
        const rec = loadByKey.get(`${r.candidateId}|${row.step}`);
        const hours = rec ? Math.round((rec.personMinutes / 60) * 10) / 10 : null;
        return { ...r, measure: { value: hours, text: hours === null ? NA : `${hours} h · ${rec!.sittings} ${rec!.sittings === 1 ? 'sitting' : 'sittings'}` } };
      }), 'Applied on'),
      measureHeader: 'Interview hours',
    }],
  });
  const openSitter = (userId: string) => {
    const ids = [...new Set(teamLoad.filter(r => r.who === 'interviewers' && r.from === 'cohort')
      .flatMap(r => r.candidateIds.filter(id => loadByKey.get(`${id}|${r.step}`)?.sitters.includes(userId))))];
    openEvidence({
      title: `${userName(userId)}: ${ids.length} ${ids.length === 1 ? 'candidate' : 'candidates'}`,
      description: `Candidates in ${plan?.cohort.description ?? 'this cohort'} this person sat a held hiring manager or final interview with.`,
      sections: [evidenceSection('sat', 'Candidates', evidenceRowsForIds(ids, candidateById, lookup), 'Applied on')],
    });
  };
  const openTrackingStep = (step: PlanVsActualStep) => openEvidence({
    title: `${step.label}: ${step.actual} on the linked req`,
    description: `Candidates on the linked req who reached ${step.label.toLowerCase()} or a later step. The blueprint planned ${step.planned ?? NA}.`,
    sections: [evidenceSection('reached', 'Candidates', evidenceRowsForIds(step.candidateIds, candidateById, lookup), 'Applied on')],
  });
  const openTrackingHires = () => tracking && openEvidence({
    title: `${tracking.hires} hired on the linked req`,
    description: `The blueprint planned ${tracking.hiresPlanned}.`,
    sections: [evidenceSection('hires', 'Hires', evidenceRowsForIds(tracking.hireIds, candidateById, lookup, c => c.hired_at ?? null), 'Hired on')],
  });
  const userName = useCallback((id: string) => { const n = lookup.userNameById.get(id); return n ? mask(n, 'name') : 'Former member'; }, [lookup, mask]);
  const reqTitle = useCallback((id: string) => lookup.reqById.get(id)?.req_title ?? id, [lookup]);

  const comparableRows = useMemo(() => (plan?.comparables ?? []).map(c => {
    const req = lookup.reqById.get(c.reqId);
    const manager = c.hiringManagerId ? lookup.userNameById.get(c.hiringManagerId) : null;
    return { ...c, title: req?.req_title ?? c.reqId, manager: manager ? mask(manager, 'name') : NA, openingAfterApplied: c.hireIds.some(id => recordById.get(id)?.openingAfterApplied) };
  }), [plan, lookup, mask, recordById]);

  // ── Popular starting points: the function × level pairs with the most hires.
  const popular = useMemo(() => {
    if (!benchmarks) return [];
    return Object.entries(benchmarks.byCohort)
      .map(([key, b]) => ({ key, hires: b.ttfSampleSize ?? 0, fn: key.split('|')[0], level: key.split('|').slice(1).join('|') }))
      .filter(p => p.hires >= 5)
      .sort((a, b) => b.hires - a.hires)
      .slice(0, 6)
      .map(p => {
        // The same engine as the plan the card opens, so the range matches it.
        try {
          const t = predictTimeToFill({ function: p.fn, level: p.level, jobFamily: '', locationType: '' }, benchmarks, [], config);
          return { ...p, p50: t.medianDays, p75: t.p75Days };
        } catch { return { ...p, p50: null, p75: null }; }
      });
  }, [benchmarks, config]);

  const setRate = (key: FunnelKey, rate: number | null) => setEdits(e => {
    const rates = { ...(e.rates ?? {}) };
    if (rate === null) delete rates[key]; else rates[key] = rate;
    return { ...e, rates };
  });
  const setGap = (step: BlueprintStep, days: number | null) => setEdits(e => {
    const gaps = { ...(e.gaps ?? {}) };
    if (days === null) delete gaps[step]; else gaps[step] = days;
    return { ...e, gaps };
  });
  const hasEdits = Object.keys(edits.rates ?? {}).length + Object.keys(edits.gaps ?? {}).length > 0;

  const copyIntake = async () => {
    if (!plan) return;
    const role = [params.profile.function, params.profile.level].filter(Boolean).join(' · ');
    const lines = [
      `Hiring blueprint: ${params.hires} × ${params.title ? `${params.title} (${role})` : role}${params.profile.office ? `, ${params.profile.office}` : ''}`,
      `Expected: ${formatDay(plan.timing.date)} (the ${params.confidence}% date, ${plan.timing.days} days)${plan.target ? `; target ${formatDay(plan.target.date)}${plan.target.likelihood !== null ? `, ${Math.round(plan.target.likelihood * 100)}% of past hires like this filled that fast` : ''}` : ''}`,
      ...plan.funnel.filter(f => f.mustEnter !== null).map(f => `${f.label}: ${f.mustEnter}${f.perWeek !== null && f.completeBy ? ` (${f.perWeek}/week, by ${formatShortDay(f.completeBy)})` : ''}`),
      `From: ${plan.sources.slice(0, 3).map(s => `${s.source} ${Math.round(s.share * 100)}%`).join(', ')}`,
      ...(teamLoad.some(r => r.totalHours !== null) ? [`Interview hours: ${teamLoad.filter(r => r.totalHours !== null).map(r => `${r.label} ${Math.round(r.totalHours!)}`).join(', ')}`] : []),
      `Based on ${plan.cohort.hires} past hires (${plan.cohort.description})${plan.edited ? '. Includes what-if edits.' : '.'}`,
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
      if (phone) flash('Summary copied');
    } catch { /* clipboard blocked: nothing to say beyond the button staying as it was */ }
  };

  // ── Verdict: the sentence, then its few numbers large, then what it rests on.
  const openAllHours = () => openEvidence({
    title: 'Interview hours this plan needs',
    description: `Each step's hours per candidate are the median of past candidates for roles like this: booked minutes times the people in the room.`,
    sections: teamLoad.filter(r => r.n > 0).map(r => ({
      ...evidenceSection(`load-${r.step}`, r.label, evidenceRowsForIds(r.candidateIds, candidateById, lookup).map(row => {
        const rec = loadByKey.get(`${row.candidateId}|${r.step}`);
        const h = rec ? Math.round((rec.personMinutes / 60) * 10) / 10 : null;
        return { ...row, measure: { value: h, text: h === null ? NA : `${h} h` } };
      }), 'Applied on'),
      measureHeader: 'Interview hours',
    })),
  });
  // Which date every date and pace on the page is planned at.
  const planAt = (size: 'sm' | 'md', fill = false) => (
    <Segmented<'50' | '75' | '90'>
      size={size}
      fill={fill}
      ariaLabel="Plan at"
      value={String(params.confidence) as '50' | '75' | '90'}
      onChange={v => update({ confidence: Number(v) as 50 | 75 | 90 })}
      options={[
        { value: '50', label: '50%', title: 'The date half of past hires like this beat. Moves every date and pace on the page.' },
        { value: '75', label: '75%', title: 'The date three in four beat: the Plan pages\' rule. Moves every date and pace on the page.' },
        { value: '90', label: '90%', disabled: !plan || plan.timing.p90 === null, title: !plan || plan.timing.p90 === null ? 'Too few past hires for a 90% date' : 'The date nine in ten beat. Moves every date and pace on the page.' },
      ]}
    />
  );
  let verdict: React.ReactNode = null;
  if (plan) {
    const status: PlanStatus = blueprintStatus(plan);
    const headline = blueprintShortHeadline(plan, params.hires, params.title || [params.profile.function, params.profile.level].filter(Boolean).join(' · '), !!params.title);
    const screens = plan.funnel.find(f => f.key === 'SCREEN');
    const hoursTotal = teamLoad.reduce((n, r) => (r.totalHours === null ? n : n + r.totalHours), 0);
    const hoursWeek = teamLoad.reduce((n, r) => (r.hoursPerWeek === null ? n : n + r.hoursPerWeek), 0);
    const t = plan.target;
    const landsSub = t
      ? (t.meets ? `${t.daysAvailable - plan.timing.days} days to spare · kick off by ${formatShortDay(t.latestKickoff)}` : `${t.daysLate} days after your start date`)
      : `${plan.timing.days} days from today`;
    // What the office does to the date: the same rung without the office, at the same confidence.
    // When dropping the office lands on a different rung, the gap would mix in level or job family, so no line.
    const officeEffect = (() => {
      if (!params.profile.office || !plan.cohort.tier.endsWith('Office') || params.confidence === 90) return null;
      try {
        if (getCohortBenchmark({ ...params.profile, office: undefined }, benchmarks!).tier !== plan.cohort.tier.replace(/Office$/, '')) return null;
        const anywhere = predictTimeToFill({ ...params.profile, office: undefined }, benchmarks!, [], config);
        const days = params.confidence === 50 ? anywhere.medianDays : anywhere.p75Days;
        const atOffice = params.confidence === 50 ? plan.timing.p50 : plan.timing.p75;
        const diff = atOffice - days;
        if (diff === 0) return `the same as ${anywhere.cohortDescription.replace(/^similar /, '')} anywhere`;
        return `${Math.abs(diff)} days ${diff > 0 ? 'longer' : 'shorter'} than ${anywhere.cohortDescription.replace(/^similar /, '')} anywhere (${days})`;
      } catch { return null; }
    })();
    const figures = (
      <div className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-3">
        {t ? (
          <VerdictFigure
            label={`Odds of ${formatShortDay(t.date)}`}
            value={t.likelihood === null ? NA : <CountUp value={Math.round(t.likelihood * 100)} suffix="%" />}
            sub="of past hires like this"
            tone={t.meets ? 'success' : 'warning'}
            onClick={openWithin}
          />
        ) : null}
        <VerdictFigure label={t?.meets ? `Started today, lands by the ${params.confidence}% date` : `Lands by the ${params.confidence}% date`} value={<span key={plan.timing.date.getTime()} className="bp-fade inline-block">{formatDay(plan.timing.date)}</span>} sub={officeEffect ? `${landsSub} · in ${params.profile.office}, ${officeEffect}` : landsSub} onClick={() => openHires()} />
        {!t && (
          <button type="button" onClick={openStartDate} className="flex min-h-[44px] min-w-0 flex-col items-start justify-center self-stretch rounded-xl border border-dashed border-border px-4 py-3 text-left outline-none transition-colors hover:border-foreground/40 hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50">
            <TinyLabel>Have a start date?</TinyLabel>
            <span className="mt-1 text-base font-medium text-foreground">Add it to see the odds</span>
          </button>
        )}
        <div className="min-w-0">
          <TinyLabel>What it takes</TinyLabel>
          <ul className="mt-2 space-y-1.5 text-sm">
            {screens?.mustEnter != null && (
              <li><button type="button" onClick={() => openRate(screens)} className="min-h-[44px] text-left outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0">
                <span className="font-semibold tabular-nums text-foreground"><CountUp value={screens.mustEnter} /></span> <span className="text-muted-foreground">recruiter screens{screens.perWeek != null ? `, ${screens.perWeek} a week` : ''}</span>
              </button></li>
            )}
            {hoursTotal > 0 && (
              <li><button type="button" onClick={openAllHours} className="min-h-[44px] text-left outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0">
                <span className="font-semibold tabular-nums text-foreground"><CountUp value={Math.round(hoursTotal)} /></span> <span className="text-muted-foreground">interview hours, {Math.round(hoursWeek)} a week</span>
              </button></li>
            )}
            {plan.sources[0] && (
              <li><button type="button" onClick={() => openSource(plan.sources[0])} className="min-h-[44px] text-left outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0">
                <span className="text-muted-foreground">mostly from </span><span className="text-sm font-medium text-foreground">{plan.sources[0].source}</span> <span className="tabular-nums text-muted-foreground">({Math.round(plan.sources[0].share * 100)}%)</span>
              </button></li>
            )}
          </ul>
        </div>
      </div>
    );
    verdict = (
      <PlanVerdict
        className="mb-0"
        status={status}
        statusLabel={t ? undefined : 'No start date yet'}
        headline={headline}
        tag={plan.edited ? <Badge tone="info" title="Includes your what-if edits. Your data is unchanged.">With your what-if edits</Badge> : undefined}
        figures={figures}
        // A phone with the role folded sets this in the role sheet, and the
        // line under the role says which date the page plans at.
        action={showRoleLine ? undefined : (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">Plan at</span>
            {planAt('sm')}
          </div>
        )}
        trust={
          <>
            <span className="block">From {plan.cohort.hires.toLocaleString()} past hires in {plan.cohort.description} ({TIER_WORDS[plan.cohort.tier]}).{params.profile.jobFamily && (plan.cohort.tier === 'functionLevel' || plan.cohort.tier === 'function') ? ` Too few ${params.profile.jobFamily} hires to narrow by job family, so it isn't used.` : ''}</span>
            {accuracyShort
              ? <span className="block">Track record, all roles: {accuracyShort}</span>
              : backtest.status === 'running' ? <span className="block">Checking the track record against past reqs…</span> : null}
          </>
        }
        next={[
          { label: 'Model a team of these in Scenarios', to: planHref('/plan/scenarios', { scenario: 'spin_up_team', function: params.profile.function, level: params.profile.level }) },
          { label: 'Check who has room', to: planHref('/plan/capacity') },
          { label: 'See open reqs like this', to: planHref('/plan/forecast') },
        ]}
      />
    );
  }

  const savedCount = saved?.length ?? 0;
  const shareRecipe = currentOrg?.id && summary ? {
    kind: BLUEPRINT_KIND,
    description: 'Anyone with the link can read this plan without a PlatoVue login: dates, the funnel, channels and interview hours. Candidate names and ids, req titles and people\'s names never travel. It is a snapshot; send a fresh link when the plan changes.',
    create: (expiresInDays: number) => createBlueprintShare({ organizationId: currentOrg.id, orgName: currentOrg.name ?? null, summary, expiresInDays }),
  } : null;
  // The save dialog focuses its name field as it opens, so its focus trap
  // cannot hand focus back to ⋯ (a phone opens it from there); it goes back
  // once the dialog has gone.
  const saveOpen = !!saving;
  const wasSaveOpen = useRef(false);
  useEffect(() => {
    if (wasSaveOpen.current && !saveOpen && phone) moreRef.current?.focus();
    wasSaveOpen.current = saveOpen;
  }, [saveOpen, phone]);
  const openSaveModal = () => setSaving({ name: `${params.hires > 1 ? `${params.hires} × ` : ''}${[params.profile.function, params.profile.level].filter(Boolean).join(' ')}`, busy: false, error: null });
  // The header's buttons as the ⋯ menu's items (SubViewHeader shows them on
  // a phone only, in place of the buttons). With no role yet
  // the saved list is on the page itself, so the menu offers it only once a
  // role is set and the list has gone.
  const moreItems: PageMoreItem[] | undefined = params.profile.function ? [
    ...(currentOrg?.id && savedCount > 0 ? [{ label: `Saved blueprints (${savedCount})`, icon: <FolderOpen className="h-4 w-4" aria-hidden="true" />, onSelect: () => setSavedOpen(true) }] : []),
    ...(plan && summary ? [{ label: 'Copy summary', icon: <Copy className="h-4 w-4" aria-hidden="true" />, immediate: true, onSelect: () => { void copyIntake(); } }] : []),
    ...(plan && summary && currentOrg?.id ? [
      { label: 'Save this blueprint', icon: <Bookmark className="h-4 w-4" aria-hidden="true" />, onSelect: openSaveModal },
      { label: 'Send a link', icon: <Send className="h-4 w-4" aria-hidden="true" />, onSelect: () => setShareOpen(true) },
    ] : []),
  ] : undefined;
  const header = (
    <SubViewHeader
      title="Hiring blueprint"
      related={availableRelatedPages('plan:hiring-blueprint', { onTrackPlan: !!config?.featureFlags?.onTrackPlanV1, funnelReport: false })}
      navId="plan:hiring-blueprint"
      helpContent={HIRING_BLUEPRINT_PAGE_HELP}
      moreItems={moreItems}
      moreRef={moreRef}
      phoneActions={null}
      actions={(
        <div className="flex flex-wrap items-center gap-2">
          {currentOrg?.id && savedCount > 0 && (
            <Button variant="ghost" icon={FolderOpen} onClick={() => setSavedOpen(true)}>Saved ({savedCount})</Button>
          )}
          {plan && summary && (
            <>
              <Button variant="secondary" icon={Copy} onClick={copyIntake}>{copied ? 'Copied' : 'Copy summary'}</Button>
              {shareRecipe && (
                <>
                  <Button variant="secondary" icon={Bookmark} onClick={openSaveModal}>Save</Button>
                  <ShareReportButton share={shareRecipe} />
                </>
              )}
            </>
          )}
        </div>
      )}
    />
  );

  const titleIndex = useMemo(() => buildTitleIndex(hiringRequisitions(requisitions, config)), [requisitions, config]);
  const applyTitle = (title: string, role: InferredRole) => {
    setTitleDraft(title);
    setFromTitle({ title, role });
    update({ title, profile: {
      function: role.function?.value ?? '', level: role.level?.value ?? '', jobFamily: role.jobFamily?.value ?? '',
      office: role.office?.value, locationType: '', hiringManagerId: params.profile.hiringManagerId,
    } });
  };
  const titleNote = fromTitle && fromTitle.title === params.title && fromTitle.role.function?.value === params.profile.function
    ? (() => {
      const r = fromTitle.role;
      const n = new Set(r.matches.map(m => m.reqId)).size;
      const agree = (label: string, f: InferredRole['function']) => (f ? `${label} ${f.agree} of ${f.of}` : null);
      const parts = [agree('function', r.function), agree('level', r.level), agree('office', r.office)].filter(Boolean).join(', ');
      return `Read from ${n} past ${r.exact ? `"${fromTitle.title}"` : 'similar'} ${n === 1 ? 'role' : 'roles'}${parts ? `: ${parts} agree` : ''}.`;
    })()
    : null;

  const fieldId = 'blueprint';
  // Job family and location only enter the match when the function (and
  // level) are too thin, so a choice there can sit unused: count only what
  // changed the plan, and say why the rest did not.
  const tier = plan?.cohort.tier;
  const familyUsed = tier === 'jobFamily' || tier === 'functionFamily' || tier === 'functionLevelFamily' || tier === 'functionLevelFamilyOffice';
  const officeUsed = !!tier && tier.endsWith('Office');
  const locationUsed = tier === 'location';
  const moreSet = [familyUsed && params.profile.jobFamily, locationUsed && params.profile.locationType, params.profile.hiringManagerId].filter(Boolean).length;
  const matchedOn = plan ? `${[params.profile.function, tier === 'functionLevel' ? params.profile.level : null].filter(Boolean).join(' ')} has ${plan.cohort.hires} past hires of its own` : '';
  const unusedHint = (what: string) => what === 'Job family'
    ? `Not used: fewer than 5 past ${params.profile.jobFamily} hires in ${params.profile.function}${params.profile.level ? ` ${params.profile.level}` : ''}, so the match stays wider.`
    : `Not used: ${matchedOn}. ${what} only widens a match that is too thin.`;
  // The role's fields: the page's form, or a phone's role sheet.
  const roleFields = (inSheet: boolean) => (
    <>
      <div className="mb-4">
        <BlueprintTitleInput index={titleIndex} value={titleDraft} onChange={setTitleDraft} onApply={applyTitle} placeholder={phone ? 'Type a job title' : undefined} />
        {titleNote && <p className="bp-fade mt-1.5 text-xs text-muted-foreground">{titleNote}</p>}
        {/* The market waits for a title; a phone leaves its empty card out and says so here. */}
        {inSheet && !params.title && <p className="mt-1.5 text-xs text-muted-foreground">Add a job title to see the market for it.</p>}
      </div>
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1.1fr)_minmax(0,1.2fr)_6rem_minmax(0,1.2fr)_auto] lg:items-end">
        <Field label="Function" htmlFor={`${fieldId}-fn`} className="col-span-2 sm:col-span-1 lg:col-span-1">
          <Select id={`${fieldId}-fn`} value={params.profile.function} onChange={v => update({ profile: { ...params.profile, function: v, level: '' } })} options={options.functions.map(v => ({ value: v, label: v }))} placeholder="Choose a function" allowEmpty />
        </Field>
        <Field label="Level" htmlFor={`${fieldId}-level`} className="col-span-2 sm:col-span-1 lg:col-span-1">
          <Select id={`${fieldId}-level`} value={params.profile.level} onChange={v => update({ profile: { ...params.profile, level: v } })} options={options.levels.map(v => ({ value: v, label: v }))} placeholder="Any level" allowEmpty disabled={options.levels.length === 0} />
        </Field>
        <Field label="Location" htmlFor={`${fieldId}-office`} className="col-span-2 sm:col-span-1 lg:col-span-1" hint={params.profile.office && plan && !officeUsed ? `Not used: too few past hires in ${params.profile.office} to narrow the match` : undefined}>
          <Select id={`${fieldId}-office`} value={params.profile.office ?? ''} onChange={v => update({ profile: { ...params.profile, office: v || undefined } })} options={options.offices.map(v => ({ value: v, label: v }))} placeholder="Any location" allowEmpty disabled={options.offices.length === 0} />
        </Field>
        <Field label="Hires" htmlFor={`${fieldId}-hires`}>
          <NumberInput id={`${fieldId}-hires`} value={params.hires} min={1} max={MAX_HIRES} step={1} onValueChange={v => update({ hires: Math.max(1, Math.min(MAX_HIRES, Math.round(v))) })} />
        </Field>
        <Field label="Start by" htmlFor={`${fieldId}-target`}>
          <BlueprintStartDate ref={startDateRef} id={`${fieldId}-target`} value={params.target} min={formatIso(kickoff)} onChange={target => update({ target })} />
        </Field>
        <Button variant="ghost" icon={SlidersHorizontal} aria-expanded={moreOpen} onClick={() => setMoreOpen(o => !o)} className="col-span-2 lg:col-span-1">
          {moreSet > 0 ? `More (${moreSet})` : 'More'}
        </Button>
      </div>
      {moreOpen && (
        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Job family" htmlFor={`${fieldId}-family`} hint={params.profile.jobFamily && plan && !familyUsed && (tier === 'functionLevel' || tier === 'function') ? unusedHint('Job family') : undefined}>
            <Select id={`${fieldId}-family`} value={params.profile.jobFamily} onChange={v => update({ profile: { ...params.profile, jobFamily: v } })} options={options.families.map(v => ({ value: v, label: v }))} placeholder="Any" allowEmpty disabled={options.families.length === 0} />
          </Field>
          {options.locations.length > 0 && (
            <Field label="Location type" htmlFor={`${fieldId}-loc`} hint={params.profile.locationType && plan && !locationUsed && (tier === 'functionLevel' || tier === 'function' || tier === 'jobFamily') ? unusedHint('Location type') : undefined}>
              <Select id={`${fieldId}-loc`} value={params.profile.locationType} onChange={v => update({ profile: { ...params.profile, locationType: v } })} options={options.locations.map(v => ({ value: v, label: v }))} placeholder="Any" allowEmpty />
            </Field>
          )}
          <Field label="Hiring manager" htmlFor={`${fieldId}-hm`}>
            <Select id={`${fieldId}-hm`} value={params.profile.hiringManagerId ?? ''} onChange={v => update({ profile: { ...params.profile, hiringManagerId: v || undefined } })} options={options.managers} placeholder="Not set" allowEmpty />
          </Field>
        </div>
      )}
    </>
  );
  const roleBar = (
    <section aria-label="The role" className="glass-panel relative z-10 p-4 md:p-5">
      {roleFields(false)}
      {/* A phone folds the form to one line once it has a role, only when asked. */}
      {phone && params.profile.function && (
        <Button variant="secondary" className="mt-4 w-full" onClick={() => setInlineForm(false)}>Done</Button>
      )}
    </section>
  );
  // A phone's folded role: every input that shapes the plan, in words.
  const managerLabel = params.profile.hiringManagerId ? options.managers.find(m => m.value === params.profile.hiringManagerId)?.label : null;
  const roleWords = [
    params.title || null,
    params.profile.function,
    params.profile.level || 'any level',
    params.profile.office ? `in ${params.profile.office}` : null,
    params.profile.jobFamily || null,
    params.profile.locationType || null,
    managerLabel ? `hiring manager ${managerLabel}` : null,
    `${params.hires} ${params.hires === 1 ? 'hire' : 'hires'}`,
  ].filter(Boolean).join(' · ');
  const planWords = `Planning at the ${params.confidence}% date · ${target ? `start by ${formatDay(target)}` : 'no start date'}`;
  const roleSheet = phone ? (
    <ViewSheet open={roleSheetOpen} onClose={closeRoleSheet} title="Role and plan" subtitle="Hiring blueprint">
      {plan && (
        <ViewSheetSection label="Plan at">
          {planAt('md', true)}
        </ViewSheetSection>
      )}
      <ViewSheetSection label="The role">
        <div>{roleFields(true)}</div>
      </ViewSheetSection>
    </ViewSheet>
  ) : null;

  const comparePair = compareIds.length === 2 ? compareIds.map(id => saved?.find(b => b.id === id)).filter((b): b is SavedBlueprint => !!b) : [];
  const savedList = currentOrg?.id ? (
    <>
      {comparePair.length === 2 && <BlueprintCompare pair={[comparePair[0], comparePair[1]]} onClear={() => setCompareIds([])} />}
      <SavedBlueprintsList
        saved={saved}
        error={savedError}
        openedId={openedId}
        compareIds={compareIds}
        nameOf={userName}
        reqTitleOf={reqTitle}
        canChange={canChange}
        onOpen={b => { setSavedOpen(false); openSaved(b); }}
        onToggleCompare={b => setCompareIds(ids => ids.includes(b.id) ? ids.filter(id => id !== b.id) : [...ids, b.id].slice(-2))}
        onDelete={async b => {
          await deleteSavedBlueprint(b.id);
          setCompareIds(ids => ids.filter(id => id !== b.id));
          if (openedId === b.id) closeSaved();
          setSavedVersion(v => v + 1);
        }}
      />
    </>
  ) : null;
  const savedModal = savedOpen && savedList && (
    <GlassModal title="Saved blueprints" description="Everyone in your organization sees these. Open one to recompute it on today's data, or pick two to compare." onClose={() => setSavedOpen(false)} size="xl" align="top">
      <div className="space-y-4">{savedList}</div>
    </GlassModal>
  );
  const saveModal = saving && (
    <GlassModal
      title="Save this blueprint"
      description="Everyone in your organization will see it. It keeps the role, the start date and any what-if edits, plus what the plan says today."
      onClose={() => setSaving(null)}
      size="sm"
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setSaving(null)}>Cancel</Button><Button onClick={doSave} disabled={saving.busy || !saving.name.trim()}>{saving.busy ? 'Saving…' : 'Save'}</Button></div>}
    >
      <Field label="Name" htmlFor="bp-save-name">
        <Input id="bp-save-name" value={saving.name} maxLength={120} onChange={e => setSaving({ ...saving, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') doSave(); }} autoFocus />
      </Field>
      {saving.error && <p className="mt-2 text-sm text-destructive" role="alert">{saving.error}</p>}
    </GlassModal>
  );

  if (requisitions.length === 0) {
    return <div className="space-y-6">{header}<EmptyStateV2 className="glass-panel px-6" title="No requisitions loaded" description="Import a CSV or connect your ATS, and the Hiring Blueprint can plan from your history." /></div>;
  }

  return (
    <>
    <RiseIn className="space-y-6">
      {header}
      {showRoleLine
        ? <BlueprintRoleLine ref={roleLineRef} role={roleWords} plan={planWords} onChange={() => setRoleSheetOpen(true)} />
        // The form, unless a phone has it open in the role sheet.
        : !(phone && roleSheetOpen) && roleBar}
      {!benchmarks ? (
        <div className="glass-panel p-4" role="status" aria-live="polite">
          <p className="mb-3 text-sm text-muted-foreground">{status === 'error' ? 'The history this plan is built from could not be computed.' : 'Reading your hiring history. Usually a few seconds on large orgs.'}</p>
          {status !== 'error' && <ChartSkeletonV2 height={160} bars={6} />}
        </div>
      ) : !params.profile.function ? (
        <>
          <section aria-label="Start" className="glass-panel p-5 md:p-8">
            <PanelTitle>What are you hiring for?</PanelTitle>
            {popular.length === 0 && <p className="mt-3 text-sm text-muted-foreground">No function and level has 5 measured hires yet, so choose the role in the form above.</p>}{/* caption-ok: empty state, no starting point reaches 5 measured hires */}
            {popular.length > 0 && (
              <ul className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {popular.map(p => (
                  <li key={p.key}>
                    <button type="button" onClick={() => { update({ profile: { function: p.fn, level: p.level, jobFamily: '', locationType: '' } }); setInlineForm(false); raiseRoleLine.current = phone; }} className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-2xl border border-border bg-background/25 p-4 text-left outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/50">
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-foreground">{p.fn}</span>
                        <span className="block truncate text-xs text-muted-foreground">{p.level}</span>
                      </span>
                      <span className="shrink-0 text-right">
                        {p.p75 !== null && <span className="block text-sm font-semibold tabular-nums text-foreground">{p.p50}–{p.p75} days</span>}
                        <span className="block text-xs tabular-nums text-muted-foreground">{p.hires} past hires</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {savedCount > 0 && savedList}
        </>
      ) : result && 'error' in result ? (
        <Notice tone="warning" title="No estimate yet">{result.error} The plan appears once a hire has both the opening it filled and a hire date.</Notice>
      ) : plan ? (
        <>
          {/* An opened saved blueprint: above the answer, or under it on a
              phone, where the answer is the first thing after the role. */}
          {phone && verdict}
          {opened && (
            <OpenedBlueprint
              blueprint={opened}
              canChange={canChange(opened)}
              reqOptions={reqOptions}
              tracking={tracking}
              onLink={async reqId => { await linkBlueprintToReq(opened.id, reqId); setSavedVersion(v => v + 1); }}
              onOpenStep={openTrackingStep}
              onOpenHires={openTrackingHires}
              onClose={closeSaved}
            />
          )}
          {!phone && verdict}
          <BlueprintTimeline plan={plan} records={cohortRecords} confidence={params.confidence} editing={editing} onEditGap={setGap} onOpenHires={openHires} onOpenGap={openGap} />
          <BlueprintFunnel plan={plan} hires={params.hires} editing={editing} hasEdits={hasEdits} onEditingChange={setEditing} onResetEdits={() => setEdits({})} onEditRate={setRate} onOpenRate={openRate} onOpenOutreach={openOutreach} />
          <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
            <BlueprintSources plan={plan} onOpenSource={openSource} />
            <BlueprintTeamLoad rows={teamLoad} onOpenStep={openLoadStep} />
          </div>
          {/* A phone leaves the market's empty card out until a title is typed. */}
          {(!phone || params.title) && <BlueprintMarket organizationId={currentOrg?.id ?? null} title={params.title || null} office={params.profile.office ?? null} canSave={!!canManageMembers} />}
          <BlueprintTeamPeople rows={teamLoad} recruiters={recruitersWithRoom} nameOf={userName} onOpenSitter={openSitter} />
          {plan.manager && (
            <section aria-label="Hiring manager" className="glass-panel p-5 md:p-6">
              <PanelTitle>This hiring manager</PanelTitle>
              <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <button type="button" onClick={openManager} className="min-h-[44px] rounded-lg text-left outline-none hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50">
                  <TinyLabel>Their past hires</TinyLabel>
                  <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">{plan.manager.medianFillDays === null ? NA : `${plan.manager.medianFillDays} days`}</p>
                  <p className="text-xs text-muted-foreground">median over {plan.manager.hires} {plan.manager.hires === 1 ? 'hire' : 'hires'}, any role · these roles {plan.timing.p50} days</p>
                </button>
                <div>
                  <TinyLabel>Scorecard wait</TinyLabel>
                  <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">{plan.manager.feedbackHours === null ? NA : `${Math.round(plan.manager.feedbackHours)} hours`}</p>
                  <p className="text-xs text-muted-foreground">median, interview to filed scorecard</p>
                </div>
                <div>
                  <TinyLabel>Decision wait</TinyLabel>
                  <p className="mt-1 text-xl font-semibold tabular-nums text-foreground">{plan.manager.decisionHours === null ? NA : `${Math.round(plan.manager.decisionHours / 24)} days`}</p>
                  <p className="text-xs text-muted-foreground">median, last interview to a decision</p>
                </div>
              </div>
            </section>
          )}
          <BlueprintComparables rows={comparableRows} onOpen={row => openEvidence({
            title: row.title,
            description: `The hires on this req that the blueprint counts, with their days to fill.`,
            sections: [withMeasure('hires', 'Hires', hireRows(row.hireIds), 'Days to fill')],
          })} />
          <Disclosure summary={<span className="text-sm font-medium text-foreground">How this plan is worked out</span>} className="glass-panel">
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
              <li>Matched to {plan.cohort.hires.toLocaleString()} past hires in {plan.cohort.description} ({TIER_WORDS[plan.cohort.tier]}).{plan.cohort.tier !== 'functionLevel' && plan.cohort.tier !== 'functionLevelFamily' && params.profile.level ? ` Fewer than 5 measured hires in ${params.profile.function} ${params.profile.level}, so the match widened.` : ''}</li>
              <li>Days to fill run from the opening each hire filled to the hire date. A hire whose opening was created after they applied counts from their application instead{flaggedHires > 0 ? ` (${flaggedHires} of the ${cohortRecords.length} here, drawn hollow on the chart)` : ''}: that opening was set up for someone already in process. Hires with no start date are left out.</li>
              <li>Step dates use the days between steps on past hires' own paths, counted back from {plan.target?.meets ? 'your start date' : 'the plan date'}. A hire missing a step is left out of that gap, never filled in.</li>
              <li>Each rate is the share of past candidates who went on to the next step; offers count from offer to hire. Some rates or step lengths may come from a wider match, and each says so.</li>
              <li>Interview hours are booked lengths times the people in the room; final interviews count toward the final step. Prep and scheduling are not counted.</li>
              {accuracyLine && <li>Track record: {accuracyLine} Each past req is replayed as of the day it opened, using only the hires made before then. A req counts once its P75 has passed: filled by then is a hit, filled later or still open is a miss{backtest.report && backtest.report.tooSoon > 0 ? `; ${backtest.report.tooSoon} younger reqs are too soon to tell` : ''}.</li>}
              {peerLine && <li>{peerLine}</li>}
              <li>Planning only. Nothing is created or changed in your ATS.</li>
            </ul>
          </Disclosure>
        </>
      ) : null}
      {saveModal}
      {savedModal}
    </RiseIn>
    {roleSheet}
    {/* A phone's Send a link, opened from the ⋯ menu. */}
    {phone && shareRecipe && plan && (
      <ShareReportButton share={shareRecipe} open={shareOpen} onOpenChange={setShareOpen} hideTrigger onAfterClose={() => moreRef.current?.focus()} />
    )}
    {/* Out of the flow and outside the rising sections, so a copy never moves the page. */}
    {phone && flash.node}
    </>
  );
}


const formatIso = (d: Date) => d.toISOString().slice(0, 10);

export default HiringBlueprintPage;
