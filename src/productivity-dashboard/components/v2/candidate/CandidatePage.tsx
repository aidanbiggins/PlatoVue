/**
 * CandidatePage — one application, at /candidates/<candidateId>.
 *
 * Only the application id travels in the address (routes/entityPaths
 * candidatePath): never a name and never the ATS person id. The name is
 * printed the one way a candidate is printed (CandidateLabel's label, in a
 * CandidateNamesScope for this one id), so the view permission, initials-only
 * readers and Mask data all apply; it never reaches the browser tab's title.
 *
 * Top to bottom, the same shape as every page of one thing:
 *   1. Who: the name (with "Open in Greenhouse" beside it on wider screens)
 *      and one line of linked facts: the role, the recruiter the outcome is
 *      credited to, the hiring manager, the current stage and the days in it
 *      with the date it was entered (or how and when it closed), and the
 *      source. On a phone the name stays on screen, the stage leads the
 *      facts, the people read "Rec" and "HM", and the Greenhouse link sits
 *      in the facts.
 *   2. What to do: the role's live brief for a current application on an
 *      open role (useEntityBrief), or that a closed one has nothing left.
 *   3. Offer, when it has one or is at Offer with nothing sent: an offer
 *      near its expiry comes before the history, as the role page leads
 *      with its offer.
 *   4. Interviews and scorecards, when the data holds interview records.
 *   5. Timeline: every stage it entered, from its own events.
 *   6. The same person's other applications.
 * Live panels read the open role's pipeline; nothing here follows the date
 * range. Services: candidateStoryService (this application's story),
 * phoneBriefService through useEntityBrief, roleInterviewsService over the
 * interview calendar built for this one application, outstandingOffersService.
 *
 * Not shown: an id the loaded data does not hold (or one deleted in the ATS)
 * says the candidate is not found; a member whose admin fixed filters that
 * leave the application (or the candidate's source) out is told they have
 * no access, and sees nothing else. With recruiters fixed, an application is
 * inside when its role's recruiter is one of them, as Open req status scopes
 * roles, or when its outcome is credited to one of them, as every outcome
 * count credits it (getCandidateRecruiterId). The page opens on the Open
 * req status page grant (AppLayoutV2), as the phone's candidate lists do.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ExternalLink } from 'lucide-react';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useMemberAccess } from '../../../hooks/dashboardContextObject';
import { useEntityBrief } from '../../../hooks/useEntityBrief';
import { useInterviewCalendar } from '../../../hooks/useInterviewCalendar';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { useMask } from '../../../contexts/DataMaskingContext';
import { hasLockedFilters, type LockedFilters } from '../../../services/memberAccessRules';
import { isRemovedInAts } from '../../../services/removedInAts';
import { isReviewQueue } from '../../../services/requisitionPurpose';
import { buildOpenReqInventory } from '../../../services/openReqStatusService';
import { dataWindowCutoff } from '../../../services/dataWindowService';
import { getCandidateRecruiterId, getNormalizedSource } from '../../../services/enrichment/selectors';
import { normalizeStage } from '../../../services/stageNormalization';
import { greenhouseApplicationUrl } from '../../../services/atsLinks';
import { evidenceLookup, evidenceRowOf, evidenceSection } from '../../../services/evidenceRows';
import { groupInterviewsByCandidate } from '../../../services/roleInterviewsService';
import { lacksInterviewRecords, withLiveStatus } from '../../../services/interviewCalendarService';
import {
  applicationEvents, applicationOutcome, briefPlaceOf, buildCandidateTimeline, currentStageEntry, isClosedOutcome, journeyOf, offerFacts, otherApplications, phoneItemOf,
  type ApplicationOutcome,
} from '../../../services/candidateStoryService';
import { getPathFromTab } from '../../../routes/routes';
import { rolePath } from '../../../routes/entityPaths';
import { CANDIDATE_PAGE_HELP } from '../../../help/pageHelp/entities';
import { RequisitionStatus, type Candidate, type Event, type Requisition } from '../../../types/entities';
import type { DashboardConfig } from '../../../types/config';
import { SubViewHeader } from '../SubViewHeader';
import { useEvidence } from '../evidence';
import { NA } from '../format';
import { CandidateNamesScope, useCandidateLabel } from '../common/CandidateLabel';
import { EntityLink } from '../common/EntityLink';
import { stageWord } from '../stageWords';
import { EntityBack, EntityLoading, EntityNoAccess, EntityNotFound, EntityPageShell, reqInLock } from '../entity/EntityPageShell';
import { needsAMoveRows } from '../entity/needsAMove';
import { candidateItemRequest } from '../entity/entityEvidence';
import { useBriefEvidence } from '../entity/useBriefEvidence';
import type { PhoneCandidate } from '../../../services/phoneBriefService';
import { CandidateNextPanel, type CandidateLive, type NotLiveReason } from './CandidateNextPanel';
import { CandidateTimelinePanel, type CurrentStay } from './CandidateTimelinePanel';
import { CandidateInterviewsPanel, type CandidateInterviewsState } from './CandidateInterviewsPanel';
import { CandidateOfferPanel } from './CandidateOfferPanel';
import { OtherApplicationsPanel } from './OtherApplicationsPanel';
import { CANDIDATE_PAGE_FROM, OUTCOME_WORD, dayCount, dayText } from './candidateWords';

const OPEN_REQ_STATUS_PATH = getPathFromTab('open-req-status');
const BACK_FALLBACK = { label: 'Back to Open req status', to: OPEN_REQ_STATUS_PATH };
const NO_EVENTS: Event[] = [];
const NO_CANDIDATES: Candidate[] = [];
const NO_REQS: Requisition[] = [];

/**
 * Whether an application is inside what an admin fixed for this member: its
 * role inside their lock, or, with recruiters fixed, its outcome credited to
 * one of them on a role inside their other fixed filters.
 */
function applicationInLock(application: Candidate, req: Requisition, lock: LockedFilters | null | undefined): boolean {
  if (reqInLock(req, lock)) return true;
  const recruiters = lock?.recruiterIds;
  if (!recruiters?.length) return false;
  const credited = getCandidateRecruiterId(application, req);
  return !!credited && recruiters.includes(credited) && reqInLock(req, { ...lock, recruiterIds: undefined });
}

/**
 * Why a role has no live brief, from the role alone, before any build: the
 * Open Req inventory holds only open and paused roles that are not drafts
 * (openReqStatusService), a review queue is assessed nowhere, a paused role
 * is the inventory's Paused, and the brief reads only roles inside the
 * member's lock (useEntityBrief). Null when the build can answer.
 */
function roleNotLive(req: Requisition | null, lock: LockedFilters | null | undefined, config: DashboardConfig): NotLiveReason | null {
  if (!req || ![RequisitionStatus.Open, RequisitionStatus.OnHold].includes(req.status) || req.raw_status?.toLowerCase() === 'draft') return 'roleNotOpen';
  if (isReviewQueue(req.req_id, config)) return 'reviewQueue';
  if (req.status === RequisitionStatus.OnHold) return 'paused';
  if (!reqInLock(req, lock)) return 'outsideLock';
  return null;
}

export default function CandidatePage({ candidateId }: { candidateId: string | null }) {
  const { state, storeWithReviewQueues, rawDataStore, bookedKits } = useDashboard();
  // The store Open Req Status reads: review queues kept, the source filter applied.
  const store = storeWithReviewQueues ?? state.dataStore;
  const navigate = useNavigate();
  const access = useMemberAccess();
  const lock = access?.lockedFilters;
  const [now] = useState(() => new Date());

  const shown = useMemo(() => (candidateId ? store.candidates.find(item => item.candidate_id === candidateId) ?? null : null), [store.candidates, candidateId]);
  // Left out of the store above only by the Source filter: still this workspace's application.
  const raw = useMemo(() => (candidateId && !shown ? rawDataStore?.candidates.find(item => item.candidate_id === candidateId) ?? null : null), [rawDataStore, candidateId, shown]);
  const candidate = shown ?? raw;
  const reqById = useMemo(() => new Map<string, Requisition>([...(rawDataStore?.requisitions ?? NO_REQS), ...store.requisitions].map(item => [item.req_id, item])), [rawDataStore, store.requisitions]);
  const req = candidate ? reqById.get(candidate.req_id) ?? null : null;

  const loading = state.isLoading && !store.requisitions.length;
  const found = !!candidate && !isRemovedInAts(candidate);
  // A source lock narrows candidates: an application it leaves out is outside the member's scope.
  const sourceLocked = !shown && !!raw && (lock?.sources?.length ?? 0) > 0;
  const lockedOut = hasLockedFilters(lock) && (!req || !candidate || !applicationInLock(candidate, req, lock) || sourceLocked);
  const visible = found && !lockedOut;

  // This application's own events: one bounded filter of the loaded events.
  const allEvents = rawDataStore?.events ?? store.events;
  const ownEvents = useMemo(() => (candidate && visible ? applicationEvents(allEvents, candidate) : NO_EVENTS), [allEvents, candidate, visible]);
  const outcome = useMemo(() => (candidate ? applicationOutcome(candidate) : null), [candidate]);
  const closed = !!outcome && isClosedOutcome(outcome.kind);

  // The role's live brief, for a current application the Open Req build can
  // hold (in the store it reads) on a role it assesses. Otherwise no build runs at all.
  const notLive = roleNotLive(req, lock, store.config);
  const live = visible && !closed && !!shown && notLive === null;
  const held = useMemo(() => ({ build: null, cutoff: now }), [now]);
  const entity = useEntityBrief({ kind: 'role', reqId: candidate ? candidate.req_id : '' }, live ? undefined : { build: held });
  const cutoff = entity.cutoff;

  const userById = useMemo(() => new Map(store.users.map(user => [user.user_id, user])), [store.users]);
  const storeReqById = useMemo(() => new Map(store.requisitions.map(item => [item.req_id, item])), [store.requisitions]);
  const row = useMemo(() => (candidate && entity.rows ? entity.rows.find(item => item.req.req_id === candidate.req_id) ?? null : null), [candidate, entity.rows]);
  const liveState = useMemo<CandidateLive>(() => {
    if (closed && outcome) return { kind: 'closed', outcome };
    if (!candidate || !shown) return { kind: 'notLive', reason: 'outsideSource' };
    if (notLive) return { kind: 'notLive', reason: notLive };
    if (!entity.build) return { kind: 'loading' };
    if (!row) return { kind: 'notLive', reason: 'roleNotOpen' };
    if (!entity.brief) return { kind: 'loading' };
    const place = briefPlaceOf(entity.brief, candidate);
    let item: PhoneCandidate | null = place ? place.item : null;
    if (!item) {
      const evidence = entity.build.pipelineEvidence(row);
      const current = journeyOf(evidence, candidate.candidate_id);
      if (!current) return { kind: 'notLive', reason: 'notCurrent' };
      item = phoneItemOf({ ...current, row, staleRatio: evidence.staleRatio ?? null, config: store.config, reqById: storeReqById, userById });
    }
    const rows = needsAMoveRows(entity.brief).filter(todo => todo.candidateId === candidate.candidate_id && todo.reqId === candidate.req_id);
    return { kind: 'live', item, lists: place ? place.lists : [], rows, scorecardsReady: entity.scorecardsReady };
  }, [closed, outcome, candidate, shown, notLive, entity.build, entity.brief, entity.scorecardsReady, row, store.config, storeReqById, userById]);
  const liveItem = liveState.kind === 'live' ? liveState.item : null;

  // Now, the timeline and the offer: this application's rows, on the build's clock.
  const entry = useMemo(() => (candidate && visible ? currentStageEntry(candidate, ownEvents, cutoff) : { at: null, days: null }), [candidate, visible, ownEvents, cutoff]);
  // The header's days in the current stage: the brief's count when it knows the application, else this page's own.
  const stay = useMemo(() => (liveItem ? { at: liveItem.journey.stageEnteredAt ?? null, days: liveItem.ageDays } : entry), [liveItem, entry]);
  // The same count on the timeline's row for that stage, while the application is open.
  const currentStay = useMemo<CurrentStay | null>(() => {
    const stage = candidate && !closed && candidate.current_stage ? normalizeStage(candidate.current_stage, store.config.stageMapping) : null;
    return stage ? { stage, at: stay.at, days: stay.days } : null;
  }, [candidate, closed, stay, store.config.stageMapping]);
  const timeline = useMemo(() => (candidate && visible ? buildCandidateTimeline({ candidate, req, events: ownEvents, mapping: store.config.stageMapping, cutoff }) : null), [candidate, visible, req, ownEvents, store.config.stageMapping, cutoff]);
  const offer = useMemo(() => (candidate && visible ? offerFacts(candidate, store.config.stageMapping, now) : null), [candidate, visible, store.config.stageMapping, now]);
  // The openings an offer is weighed against, as Open req status settles them:
  // they read the role alone, so they need no build.
  const openings = useMemo(() => {
    const [own] = req && offer ? buildOpenReqInventory([req], NO_CANDIDATES, NO_EVENTS, store.config, cutoff) : [];
    return own ? own.remaining : null;
  }, [req, offer, store.config, cutoff]);

  // Interviews: the calendar's own build over this one application's records.
  const config = state.dataStore.config;
  const noInterviewRecords = useMemo(() => lacksInterviewRecords(rawDataStore?.events), [rawDataStore?.events]);
  const calendarConfig = useMemo(() => ({ countScorecardOnlyInterviews: config.countScorecardOnlyInterviews ?? true, timezone: config.timezone, interviewSteps: config.interviewSteps }), [config.countScorecardOnlyInterviews, config.timezone, config.interviewSteps]);
  const historyCutoff = useMemo(() => dataWindowCutoff(config.dataWindowDays), [config.dataWindowDays]);
  const calendarReqs = useMemo(() => (req && visible && !noInterviewRecords ? [req] : NO_REQS), [req, visible, noInterviewRecords]);
  const calendarCandidates = useMemo(() => (candidate ? [candidate] : NO_CANDIDATES), [candidate]);
  const calendar = useInterviewCalendar({ requisitions: calendarReqs, candidates: calendarCandidates, events: ownEvents, users: store.users, config: calendarConfig, historyCutoff, bookedKits }, state.datasetEpoch);
  const interviewState = useMemo<CandidateInterviewsState>(() => {
    const data = calendar.data;
    const interviews = data && candidate
      ? data.interviews.filter(iv => iv.candidateId === candidate.candidate_id && iv.reqId === candidate.req_id).map(iv => withLiveStatus(iv, now, data.config))
      : [];
    const group = data && candidate && interviews.length ? groupInterviewsByCandidate(interviews, new Map([[candidate.candidate_id, candidate]]), now, data.config)[0] ?? null : null;
    return { building: calendar.building, error: calendar.error, from: data ? data.from : null, config: data ? data.config : null, interviews, group };
  }, [calendar.data, calendar.building, calendar.error, candidate, now]);

  // The same person's other applications, inside what an admin fixed for this member.
  const others = useMemo(() => {
    if (!candidate || !visible) return NO_CANDIDATES;
    const shownIds = (lock?.sources?.length ?? 0) > 0 ? new Set(store.candidates.map(item => item.candidate_id)) : null;
    return otherApplications(rawDataStore?.candidates ?? store.candidates, candidate).filter(other => {
      const otherReq = reqById.get(other.req_id);
      if (hasLockedFilters(lock) && (!otherReq || !applicationInLock(other, otherReq, lock))) return false;
      return !shownIds || shownIds.has(other.candidate_id);
    });
  }, [candidate, visible, rawDataStore, store.candidates, reqById, lock]);

  const evidence = useBriefEvidence(cutoff, CANDIDATE_PAGE_FROM);
  const { openEvidence } = useEvidence();
  const lookup = useMemo(() => evidenceLookup(store.requisitions, store.users), [store.requisitions, store.users]);
  const roleCandidates = useCallback(() => (candidate ? store.candidates.filter(item => item.req_id === candidate.req_id) : NO_CANDIDATES), [candidate, store.candidates]);
  const getReq = useCallback((reqId: string) => reqById.get(reqId), [reqById]);

  const back = <EntityBack fallback={BACK_FALLBACK} />;
  if (loading) return <EntityPageShell back={back}><EntityLoading /></EntityPageShell>;
  if (!found || !candidateId || !candidate) {
    return (
      <EntityPageShell back={back}>
        <EntityNotFound
          title="Candidate not found"
          description="No application with this id is in the loaded data. It may have been deleted in the ATS, belong to another workspace, or the link may be incomplete."
          action={{ label: 'Go to Open req status', onClick: () => navigate(OPEN_REQ_STATUS_PATH) }}
        />
      </EntityPageShell>
    );
  }
  if (lockedOut) return <EntityPageShell back={back}><EntityNoAccess title="You don't have access to this candidate" /></EntityPageShell>;

  // The days in stage open the candidate's drawer: the phone's, when the brief knows the application.
  const openStage = () => {
    if (liveItem) {
      openEvidence(candidateItemRequest({ item: liveItem, context: evidence.context(), ownerName: liveItem.owner ? evidence.userName(liveItem.owner.id) : null, onOpenRole: () => evidence.open(rolePath(candidate.req_id)) }));
      return;
    }
    openEvidence({
      title: `In ${candidate.current_stage ? stageWord(candidate.current_stage) : 'this stage'}`,
      description: 'The application and the date of its recorded move into its current stage.',
      sections: [evidenceSection('stage', 'In stage since', [evidenceRowOf(candidate, lookup, { at: entry.at })], 'In stage since', 'people')],
    });
  };

  return (
    <EntityPageShell back={back}>
      <CandidateNamesScope candidateIds={[candidateId]}>
        <CandidateHeader
          candidate={candidate}
          req={req}
          outcome={closed ? outcome : null}
          entry={stay}
          onOpenStage={openStage}
        />
      </CandidateNamesScope>
      <CandidateNextPanel reqId={candidate.req_id} live={liveState} cutoff={cutoff} />
      {offer && (
        <CandidateOfferPanel
          candidate={candidate}
          offer={offer}
          hidePay={!!access?.hideOfferPay}
          lookup={lookup}
          requisitions={store.requisitions}
          roleCandidates={roleCandidates}
          mapping={store.config.stageMapping}
          openings={openings}
        />
      )}
      {!noInterviewRecords && <CandidateInterviewsPanel state={interviewState} now={now} />}
      {timeline && <CandidateTimelinePanel timeline={timeline} current={currentStay} />}
      {others.length > 0 && <OtherApplicationsPanel current={candidate} applications={others} reqById={getReq} onOpen={evidence.open} />}
    </EntityPageShell>
  );
}

/**
 * The candidate's label as the title, and one line of linked facts: the
 * role, the recruiter (credited), the hiring manager, where it stands and
 * the source. "Open in Greenhouse" sits beside the title, as on the role
 * page. On a phone the title stays on screen beside the ? and ⋯, where it
 * stands leads the facts, the people read "Rec" and "HM" (the full words
 * for screen readers) so they can share a row, and the Greenhouse link
 * ends the facts.
 */
function CandidateHeader({ candidate, req, outcome, entry, onOpenStage }: {
  candidate: Candidate;
  req: Requisition | null;
  /** Set for a closed application: how and when it closed. */
  outcome: ApplicationOutcome | null;
  entry: { at: Date | null; days: number | null };
  onOpenStage: () => void;
}) {
  const { state } = useDashboard();
  const { mask } = useMask();
  const phone = useIsMobile();
  const { label } = useCandidateLabel(candidate.candidate_id);
  const users = state.dataStore.users;
  const nameOf = (id: string | null | undefined) => {
    const name = id ? users.find(user => user.user_id === id)?.name : null;
    return name ? mask(name, 'name') : null;
  };
  const recruiterId = getCandidateRecruiterId(candidate, req ?? undefined);
  const hmId = req ? req.hiring_manager_id : null;
  const role = req ? (req.req_title || req.req_id) : null;
  const url = greenhouseApplicationUrl({ candidate_id: candidate.candidate_id, ats_candidate_id: candidate.ats_candidate_id ?? null });
  const person = (kind: 'recruiter' | 'hm', id: string | null | undefined) => {
    const name = nameOf(id);
    return name ? <EntityLink kind={kind} id={id} from={CANDIDATE_PAGE_FROM}>{name}</EntityLink> : <span className="text-muted-foreground">{NA}</span>;
  };
  const stageName = candidate.current_stage ? stageWord(candidate.current_stage) : NA;
  const stands = outcome ? (
    <span>
      {OUTCOME_WORD[outcome.kind] || NA}
      <span className="text-muted-foreground"> · {outcome.at ? dayText(outcome.at) : 'date not recorded'}</span>
    </span>
  ) : (
    <span className="inline-flex flex-wrap items-center gap-x-1">
      <span>{stageName}</span>
      {entry.days !== null ? (
        <button
          type="button"
          onClick={onOpenStage}
          aria-label={`${dayCount(entry.days)} in ${stageName}${entry.at ? ` since ${dayText(entry.at)}` : ''}. Open the candidate`}
          className="inline-flex min-h-[44px] items-center rounded-md px-1 tabular-nums outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 md:min-h-0"
        >
          {dayCount(entry.days)}
          {entry.at && <span className="text-muted-foreground">&nbsp;· since {dayText(entry.at)}</span>}
        </button>
      ) : <span className="text-muted-foreground">· {NA} days in stage not recorded</span>}
    </span>
  );
  // The application's Greenhouse record; the name is in its accessible label only. Beside the
  // title it reads as the role page's does; on a phone it stays short, so it shares the Source row.
  const greenhouse = url ? (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Open ${label} in Greenhouse`}
      className={`inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap rounded outline-none transition-colors hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/50 ${phone ? 'text-xs text-muted-foreground' : 'text-sm text-foreground underline-offset-2 hover:underline md:min-h-8'}`}
    >
      {phone ? 'Greenhouse' : 'Open in Greenhouse'}<ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
    </a>
  ) : null;
  const facts = (
    <dl className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
      <div className="inline-flex min-h-11 items-center gap-1.5 md:min-h-0"><dt className="text-muted-foreground">Role</dt><dd>{role ? <EntityLink kind="role" id={candidate.req_id} from={CANDIDATE_PAGE_FROM}>{role}</EntityLink> : <span className="text-muted-foreground">{NA}</span>}</dd></div>
      <div className="inline-flex min-h-11 items-center gap-1.5 md:min-h-0"><dt className="text-muted-foreground">Recruiter</dt><dd>{person('recruiter', recruiterId)}</dd></div>
      <div className="inline-flex min-h-11 items-center gap-1.5 md:min-h-0"><dt className="text-muted-foreground">Hiring manager</dt><dd>{person('hm', hmId)}</dd></div>
      {/* Where it stands is what is happening: on a phone it leads. */}
      <div className="inline-flex min-h-11 items-center gap-1.5 max-md:order-first md:min-h-0"><dt className="text-muted-foreground">Stage</dt><dd>{stands}</dd></div>
      <div className="inline-flex min-h-11 items-center gap-1.5 md:min-h-0"><dt className="text-muted-foreground">Source</dt><dd>{getNormalizedSource(candidate)}</dd></div>
      {phone && greenhouse && (
        <div className="inline-flex min-h-11 items-center">
          <dt className="sr-only">Greenhouse</dt>
          <dd>{greenhouse}</dd>
        </div>
      )}
    </dl>
  );
  return (
    <SubViewHeader
      title={label}
      titleOnPhone
      navId="entity:candidate"
      helpContent={CANDIDATE_PAGE_HELP}
      // The guide is Open req status's article: a candidate's label never becomes an address.
      guideArticle="page-open-req-status"
      actions={phone ? undefined : greenhouse}
      notice={facts}
    />
  );
}
