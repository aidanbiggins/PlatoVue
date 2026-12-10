/**
 * PhoneHome — PlatoVue on a phone (below 768px), in place of Command Center
 * at `/`. Not the desktop app made small: four short screens that answer
 * what a TA leader, recruiter or hiring manager wants at a glance, each row
 * opening the evidence behind it, and every desktop page one tap away under
 * More.
 *
 *   /                       Today: hires, offers out, openings; the top of each list
 *   /?section=candidates    Close to offer · Stuck after a yes · Offers out · Parked
 *   /?section=people        Who the waits and owed scorecards are on, with a nudge to send
 *   /?section=roles         Roles needing attention, or every open role (&roles=all)
 *
 * The lists come from services/phoneBriefService over the Open Req build;
 * the numbers from the same rules Command Center uses (usePhoneData).
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '../../common/controls';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useMemberAccess } from '../../../hooks/dashboardContextObject';
import { useMask } from '../../../contexts/DataMaskingContext';
import { useEvidence } from '../evidence/EvidenceProvider';
import { CandidateNamesScope } from '../common/CandidateLabel';
import { copyText } from '../common/copyText';
import { useOverlayPopoverZ } from '../../common/overlay/useOverlayLayer';
import { canOpenPage } from '../../../services/memberAccessRules';
import { evidenceLookup } from '../../../services/evidenceRows';
import { phonePersonName, type PhoneCandidate, type PhonePerson, type PhoneRole } from '../../../services/phoneBriefService';
import type { SittingRuleOptions } from '../../../services/interviewCalendarService';
import type { Candidate } from '../../../types/entities';
import { rolePath } from '../../../routes/entityPaths';
import { hiresTotalRequest } from '../hiresEvidence';
import { usePhoneData } from './usePhoneData';
import { candidateListRequest, candidateRequest, offersRequest, peopleRequest, personRequest, rolesRequest, type PhoneEvidenceContext } from './phoneEvidence';
import { isPlainAddress, nudgeNote, nudgeSubject, rolesWord } from './phoneWords';
import { LIST_COPY, PHONE_LIST_STEP, PhoneCandidates, PhonePeople, PhoneRoles, PhoneToday } from './PhoneScreens';
import { PHONE_SECTION_TITLE, candidateListOf, phoneSectionOf, phoneSectionSearch, rolesViewOf, type CandidateList, type PhoneSection, type RolesView } from './phoneSections';
import { NoDataPanel } from '../NoDataPanel';
import { PageTitle } from '../HeadingsV2';
import type { AtsSyncStatus } from '../../../hooks/useAtsSyncStatus';

/** A short line above the tab bar after a copy: what happened, then it goes. */
function CopiedNotice({ text, onDone }: { text: string | null; onDone: () => void }) {
  const z = useOverlayPopoverZ();
  useEffect(() => {
    if (!text) return;
    const timer = window.setTimeout(onDone, 3500);
    return () => window.clearTimeout(timer);
  }, [text, onDone]);
  return (
    <>
      <span className="sr-only" role="status">{text ?? ''}</span>
      {text && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] flex justify-center px-4" style={{ zIndex: z }}>
          <p className="flex w-full max-w-md items-center gap-2 rounded-xl border border-border bg-card px-4 py-3 text-sm text-foreground shadow-lg" data-testid="phone-copied">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            {text}
          </p>
        </div>
      )}
    </>
  );
}

interface PhoneHomeProps {
  onAsk: () => void;
  loadError?: string | null;
  onRetry?: () => void;
  retrying?: boolean;
  atsConnected?: boolean;
  syncStatus?: AtsSyncStatus;
  onOpenGreenhouse?: () => void;
}

export function PhoneHome({ onAsk, loadError = null, onRetry, retrying = false, atsConnected = false, syncStatus, onOpenGreenhouse }: PhoneHomeProps) {
  const data = usePhoneData();
  const { state, storeWithReviewQueues, bookedKits } = useDashboard();
  const store = storeWithReviewQueues ?? state.dataStore;
  const { mask, isMasked } = useMask();
  const { openEvidence } = useEvidence();
  const navigate = useNavigate();
  const location = useLocation();
  const search = location.search;
  const section = phoneSectionOf(search);
  const list = candidateListOf(search);
  const rolesView = rolesViewOf(search);
  // How long a list is shown, kept with this history entry so Back from a role returns to the same rows.
  const shown = (location.state as { shown?: number } | null)?.shown ?? PHONE_LIST_STEP;
  const access = useMemberAccess();
  const can = { lists: canOpenPage(access, 'tab:open-req-status'), pulse: canOpenPage(access, 'group:command-center'), ask: canOpenPage(access, 'tab:ask-platovue') };
  const [copied, setCopied] = useState<string | null>(null);
  const clearCopied = useCallback(() => setCopied(null), []);

  const userById = useMemo(() => new Map(store.users.map(user => [user.user_id, user])), [store.users]);
  const reqById = useMemo(() => new Map(store.requisitions.map(req => [req.req_id, req])), [store.requisitions]);
  const userName = useCallback((id: string | null | undefined) => {
    const name = id ? userById.get(id)?.name : null;
    return name ? mask(name, 'name') : null;
  }, [userById, mask]);
  const personName = useCallback((person: PhonePerson) => {
    const name = phonePersonName(person, userById);
    return name ? mask(name, 'name') : 'Unnamed';
  }, [userById, mask]);
  const lookup = useMemo(() => evidenceLookup(store.requisitions, store.users), [store.requisitions, store.users]);
  const config = store.config;
  const rules = useMemo<SittingRuleOptions>(() => ({ countScorecardOnly: config.countScorecardOnlyInterviews ?? true, timezone: config.timezone, interviewSteps: config.interviewSteps, bookedKits }), [config.countScorecardOnlyInterviews, config.timezone, config.interviewSteps, bookedKits]);
  const context = useCallback((): PhoneEvidenceContext => ({ events: store.events, lookup, rules, now: data.cutoff }), [store.events, lookup, rules, data.cutoff]);
  const candidateById = useCallback(() => new Map<string, Candidate>(store.candidates.map(candidate => [candidate.candidate_id, candidate])), [store.candidates]);

  // Another screen is a new history entry; another list or view on this one replaces it, so Back goes to the previous screen.
  const go = useCallback((next: PhoneSection, options: { list?: CandidateList; roles?: RolesView; replace?: boolean } = {}) => {
    navigate({ pathname: '/', search: phoneSectionSearch(window.location.search, next, options) }, { replace: !!options.replace });
    window.scrollTo({ top: 0 });
  }, [navigate]);
  const onShowMore = useCallback(() => {
    navigate({ pathname: '/', search: window.location.search }, { replace: true, state: { shown: shown + PHONE_LIST_STEP } });
  }, [navigate, shown]);
  // The role page's Back names this screen and returns to it.
  const openRolePage = useCallback((reqId: string) => navigate(rolePath(reqId), { state: { from: `/${window.location.search}`, fromLabel: PHONE_SECTION_TITLE[section] } }), [navigate, section]);

  const open = useMemo(() => ({
    candidate: (item: PhoneCandidate) => openEvidence(candidateRequest(item, context(), item.owner ? userName(item.owner.id) : null, () => openRolePage(item.row.req.req_id))),
    list: (which: CandidateList) => {
      const brief = data.brief;
      if (!brief || which === 'offers') return;
      const items = which === 'offer' ? [...brief.closeToOffer, ...brief.closeToOfferUntimed] : which === 'stuck' ? brief.stuckAfterYes : brief.parked;
      // A long parked list goes without interview rounds: it is a clean-up list, and reading every round would hold the phone.
      openEvidence(candidateListRequest({ title: LIST_COPY[which].title, description: LIST_COPY[which].description, items, context: context(), withRounds: which !== 'parked' }));
    },
    person: (person: PhonePerson) => {
      const name = personName(person);
      const first = name === 'Unnamed' ? null : name.split(/\s+/)[0];
      // Never offered while names are masked (an address names the person), nor for an address that is not one plain address.
      const email = isMasked ? null : person.ids.map(id => userById.get(id)?.email?.trim()).find(value => !!value && isPlainAddress(value)) ?? null;
      const note = nudgeNote(person, first, reqById);
      openEvidence(personRequest({
        person, name: `${name} · ${rolesWord(person.roles)}`, context: context(), candidateById: candidateById(),
        actions: [
          { label: 'Copy nudge', onSelect: () => { void copyText(note).then(ok => setCopied(ok ? `Copied a note for ${name}. Paste it into Slack or email.` : 'The note could not be copied.')); } },
          ...(email ? [{ label: `Email ${first ?? 'them'}`, onSelect: () => { window.location.href = `mailto:${email}?subject=${encodeURIComponent(nudgeSubject(person))}&body=${encodeURIComponent(note)}`; } }] : []),
        ],
      }));
    },
    people: () => { if (data.brief) openEvidence(peopleRequest({ people: data.brief.people, context: context(), candidateById: candidateById() })); },
    role: (role: PhoneRole) => openRolePage(role.row.req.req_id),
    roles: (roles: PhoneRole[], title: string) => openEvidence(rolesRequest({ title, description: `${roles.length.toLocaleString()} open roles in your filters (paused roles and review queues left out), with the openings each still has to fill and the active applications on it.`, roles, lookup })),
    hires: () => openEvidence(hiresTotalRequest(data.hiringOutcomes, data.hiresCandidates, lookup)),
    offers: () => openEvidence(offersRequest(offerParams(data.pendingOffers))),
    offer: (candidate: Candidate) => openEvidence(offersRequest(offerParams([candidate]))),
    openings: () => {
      const roles = (data.brief?.roles ?? []).filter(role => role.row.remaining !== null);
      const openings = data.openings;
      openEvidence(rolesRequest({
        title: 'Openings to fill', count: openings?.total ?? 0, roles, lookup,
        description: openings && openings.known
          ? `${openings.total.toLocaleString()} openings still to fill across the ${openings.known.toLocaleString()} open roles whose count is known${openings.known < openings.roles ? ` (of ${openings.roles.toLocaleString()})` : ''}. Paused roles and review queues are left out.`
          : 'No open role in your filters records how many openings it has left.',
      }));
    },
  // eslint-disable-next-line react-hooks/exhaustive-deps -- offerParams reads the same store as the deps below
  }), [openEvidence, context, userName, openRolePage, data, personName, isMasked, userById, reqById, candidateById, lookup, store.candidates, store.requisitions, config]);
  function offerParams(pending: Candidate[]) {
    return {
      pending, allCandidates: store.candidates, requisitions: store.requisitions, lookup, mapping: config.stageMapping,
      openings: new Map((data.rows ?? []).map(row => [row.req.req_id, row.remaining] as const)),
    };
  }

  // Names for the rows on screen (and the next page's), one request per screen.
  const nameIds = useMemo(() => {
    const brief = data.brief;
    if (!brief) return [];
    const ids = section === 'today'
      ? [...brief.closeToOffer, ...brief.closeToOfferUntimed].slice(0, 3).concat(brief.stuckAfterYes.slice(0, 3)).map(item => item.candidate.candidate_id)
      : section === 'candidates'
        ? (list === 'offers' ? data.pendingOffers.map(c => c.candidate_id) : (list === 'offer' ? [...brief.closeToOffer, ...brief.closeToOfferUntimed] : list === 'stuck' ? brief.stuckAfterYes : brief.parked).map(item => item.candidate.candidate_id))
        : [];
    return ids.slice(0, Math.max(200, shown + PHONE_LIST_STEP));
  }, [data.brief, data.pendingOffers, section, list, shown]);

  // No rows at all: say why (failed load, a sync still coming, nothing imported), never "nobody".
  if (store.requisitions.length === 0) {
    return <NoDataPanel loadError={loadError} atsConnected={atsConnected} syncStatus={syncStatus} onRetry={onRetry} retrying={retrying} loadedAt={store.lastImportAt} freshness={state.freshness} onOpenGreenhouse={onOpenGreenhouse} />;
  }

  const props = { data, personName, userName, open, go, onAsk, can, list, rolesView, shown, onShowMore };
  return (
    <div className="space-y-4 pb-4" data-testid="phone-home" data-section={section}>
      {/* The screen's name is in the app bar; every route still has its own first heading. */}
      <PageTitle className="sr-only">{PHONE_SECTION_TITLE[section]}</PageTitle>
      {loadError && (
        <div className="glass-panel flex items-center gap-3 px-4 py-3" role="alert">
          <p className="min-w-0 flex-1 text-sm text-foreground">The latest data could not be loaded. What shows is from the last load.</p>
          {onRetry && <Button variant="secondary" onClick={onRetry} disabled={retrying}>{retrying ? 'Retrying…' : 'Try again'}</Button>}
        </div>
      )}
      <CandidateNamesScope candidateIds={nameIds}>
        {section === 'today' && <PhoneToday {...props} />}
        {section === 'candidates' && (can.lists ? <PhoneCandidates key={list} {...props} /> : <NoAccess />)}
        {section === 'people' && (can.lists ? <PhonePeople {...props} /> : <NoAccess />)}
        {section === 'roles' && (can.lists ? <PhoneRoles {...props} /> : <NoAccess />)}
      </CandidateNamesScope>
      <CopiedNotice text={copied} onDone={clearCopied} />
    </div>
  );
}

function NoAccess() {
  return <p className="glass-panel px-4 py-3 text-sm text-muted-foreground">These lists come from Open req status, which an admin in your organization has not opened to you.</p>;
}

export default PhoneHome;
