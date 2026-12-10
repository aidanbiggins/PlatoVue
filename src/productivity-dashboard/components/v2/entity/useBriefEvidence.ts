// What the shared panels need to open a brief's rows in the evidence drawer,
// built the way the phone builds it (PhoneHome): the store Open Req Status
// reads, the calendar's sitting rules, names masked. The whole-store map of
// candidates is made only when a drawer asks for it, never on render.

import { useCallback, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useMask } from '../../../contexts/DataMaskingContext';
import { evidenceLookup, type EvidenceLookup } from '../../../services/evidenceRows';
import type { SittingRuleOptions } from '../../../services/interviewCalendarService';
import type { Candidate } from '../../../types/entities';
import type { PhoneEvidenceContext } from '../phone/phoneEvidence';
import type { EntityPageFrom } from './entityBack';

export interface BriefEvidence {
  context: () => PhoneEvidenceContext;
  lookup: EvidenceLookup;
  candidateById: () => Map<string, Candidate>;
  /** A user's name by id, masked; null when unknown. */
  userName: (id: string | null | undefined) => string | null;
  /** Go to another page, naming this one for its Back. */
  open: (path: string) => void;
}

export function useBriefEvidence(now: Date, from?: string): BriefEvidence {
  const { state, storeWithReviewQueues, bookedKits } = useDashboard();
  const store = storeWithReviewQueues ?? state.dataStore;
  const { mask } = useMask();
  const navigate = useNavigate();
  const location = useLocation();
  const userById = useMemo(() => new Map(store.users.map(user => [user.user_id, user])), [store.users]);
  const lookup = useMemo(() => evidenceLookup(store.requisitions, store.users), [store.requisitions, store.users]);
  const config = store.config;
  const rules = useMemo<SittingRuleOptions>(() => ({ countScorecardOnly: config.countScorecardOnlyInterviews ?? true, timezone: config.timezone, interviewSteps: config.interviewSteps, bookedKits }), [config.countScorecardOnlyInterviews, config.timezone, config.interviewSteps, bookedKits]);
  const context = useCallback((): PhoneEvidenceContext => ({ events: store.events, lookup, rules, now }), [store.events, lookup, rules, now]);
  const candidateById = useCallback(() => new Map<string, Candidate>(store.candidates.map(candidate => [candidate.candidate_id, candidate])), [store.candidates]);
  const userName = useCallback((id: string | null | undefined) => {
    const name = id ? userById.get(id)?.name : null;
    return name ? mask(name, 'name') : null;
  }, [userById, mask]);
  const here = `${location.pathname}${location.search}`;
  const open = useCallback((path: string) => {
    const back: EntityPageFrom | undefined = from ? { from: here, fromLabel: from } : undefined;
    navigate(path, back ? { state: back } : undefined);
  }, [navigate, here, from]);
  return { context, lookup, candidateById, userName, open };
}
