/**
 * The PlatoVue Assistant — the state behind the one AI surface.
 *
 * "So what?" and "Ask PlatoVue" were two doors onto the same thing: a fact
 * pack about what the user is looking at, a model, and a validated answer.
 * This provider holds that one conversation. The file keeps its old name and
 * its old exports (`SoWhatProvider`, `useSoWhatRegister`, `useSoWhat`) so the
 * twelve pages that register a page pack, and the layout that mounts the
 * provider, keep working unchanged.
 *
 * What it owns:
 *  - the scope: the page pack a visible tab registered, else the workspace
 *    pack the `/ask` canvas supplies, else nothing;
 *  - one thread per scope, kept in a map, so walking back to a page shows the
 *    answers that page already has. A page's thread is dropped when its pack
 *    object changes, because the numbers under those answers moved;
 *  - the last page scope the user was in, so the conversation they had on a
 *    page follows them to the `/ask` canvas instead of disappearing when the
 *    page unmounts. The canvas shows it above the workspace thread, read-only;
 *  - a request version, so a late answer never lands in a scope that has
 *    already moved on.
 *
 * Every turn is appended the moment it is asked, `status: 'pending'`, and
 * filled in when `runAssistant` resolves. `runAssistant` always resolves —
 * with the deterministic answer when no model could write one — so `error`
 * means the request itself threw.
 */

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { AiProviderConfig } from '../types/aiTypes';
import type { AskFactPack } from '../types/askTypes';
import type {
  AssistantLane,
  AssistantMode,
  AssistantScope,
  AssistantTurn,
} from '../types/assistantTypes';
import {
  ASSISTANT_MODE_LABELS,
  type AssistantPageMode,
  type AssistantPanelState,
  type PageFactPack,
} from '../types/soWhatTypes';
import { modelForLane, runAssistant } from '../services/assistantService';
import { NO_EVIDENCE, STALE_EVIDENCE, type AssistantEvidence } from '../services/assistantEvidence';

// ─────────────────────────────────────────────────────────────
// Lanes
// ─────────────────────────────────────────────────────────────

/** Quick take and what-next are cheap; a deep dive researches. */
const LANE_FOR_MODE: Record<AssistantPageMode, AssistantLane> = {
  'quick-take': 'quick',
  'what-next': 'quick',
  'deep-dive': 'deep',
};

const NO_TURNS: AssistantTurn[] = [];

type ThreadMap = Record<string, AssistantTurn[]>;

function patchTurn(
  threads: ThreadMap,
  scopeId: string,
  turnId: string,
  fn: (turn: AssistantTurn) => AssistantTurn,
): ThreadMap {
  const list = threads[scopeId];
  if (!list) return threads;
  const index = list.findIndex((turn) => turn.id === turnId);
  if (index < 0) return threads;
  const next = list.slice();
  next[index] = fn(next[index]);
  return { ...threads, [scopeId]: next };
}

function errorText(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === 'string' && err) return err;
  return 'The assistant could not finish. Please try again.';
}

// ─────────────────────────────────────────────────────────────
// Context
// ─────────────────────────────────────────────────────────────

/** The page conversation the user walked away from, carried to the canvas. */
export interface CarriedThread {
  /** The page's `page_id`; the key its thread is kept under. */
  scopeId: string;
  /** The page's label, for "Continuing from <label>". */
  label: string;
  /** That page's turns, oldest first. Read-only where they are shown. */
  turns: AssistantTurn[];
}

export interface AssistantContextValue {
  /** Is the drawer open? */
  panelState: AssistantPanelState;
  /** The pack in scope: the visible page's, else the workspace pack, else none. */
  scope: AssistantScope | null;
  /** `page_id`, `'workspace'`, or `'none'`. The thread is keyed by it. */
  scopeId: string;
  /** The registered page's label; null under workspace scope. */
  pageLabel: string | null;
  hasScope: boolean;
  /** The turns for the current scope, oldest first. */
  thread: AssistantTurn[];
  /** True while any turn in this scope is running. */
  pending: boolean;
  /** Opens the drawer; a mode runs unless this scope already answered it. */
  open: (mode?: AssistantMode) => void;
  close: () => void;
  /** Runs a page mode, reusing this scope's cached turn for it. */
  runMode: (mode: AssistantPageMode) => void;
  /** Asks a question in the same thread. Default lane `quick`. */
  ask: (question: string, lane?: AssistantLane) => void;
  /** Re-runs one turn in place, ignoring its cached answer. */
  regenerate: (turnId: string) => void;
  clearThread: () => void;
  /** The `/ask` canvas registers the workspace pack here, with the rows behind its numbers. */
  setWorkspacePack: (pack: AskFactPack | null, evidence?: AssistantEvidence | null) => void;
  /**
   * What opens the rows behind the numbers in a turn's answer: the scope's
   * registered resolver, or one that says why not when the answer is stale or
   * its scope registered none.
   */
  evidenceFor: (turn: AssistantTurn) => AssistantEvidence;
  /** The page scope last in play, even after that page unmounted. */
  lastPageScopeId: string | null;
  /** That page's thread, when it is not the scope answering now. */
  carried: CarriedThread | null;
  /** Drops the carried thread and forgets the page it came from. */
  clearCarried: () => void;
  /** The newest failure in this scope, or null. */
  lastError: string | null;
  // ── Extras the drawer needs, beyond the thread itself ──
  /** The mode the user last asked for; drives the mode picker. */
  activeMode: AssistantMode | null;
  /** A key is configured at all. False means the no-key state, not a failure. */
  hasKey: boolean;
  /** The model the deep lane would use, for the "Dig deeper" label. */
  deepModel: string | null;
  /** The model the quick lane would use, for the loading line. */
  quickModel: string | null;
}

const AssistantContext = createContext<AssistantContextValue | null>(null);

type RegisterFn = (pack: PageFactPack | null, owner: symbol, evidence?: AssistantEvidence | null) => void;
const AssistantRegisterContext = createContext<RegisterFn | null>(null);

// ─────────────────────────────────────────────────────────────
// Provider
// ─────────────────────────────────────────────────────────────

export interface AssistantProviderProps {
  children: React.ReactNode;
  aiConfig: AiProviderConfig | null;
  isAiEnabled: boolean;
}

/** Every finished turn of a scope, flagged as answered from a pack that has since changed. */
function markStale(threads: ThreadMap, scopeId: string): ThreadMap {
  const list = threads[scopeId];
  if (!list?.length || list.every((t) => t.stale || t.status !== 'done')) return threads;
  return { ...threads, [scopeId]: list.map((t) => (t.status === 'done' && !t.stale ? { ...t, stale: true } : t)) };
}

export function AssistantProvider({ children, aiConfig, isAiEnabled }: AssistantProviderProps) {
  const [panelState, setPanelState] = useState<AssistantPanelState>('closed');
  const [pagePack, setPagePack] = useState<PageFactPack | null>(null);
  const [workspacePack, setWorkspacePackState] = useState<AskFactPack | null>(null);
  const [activeMode, setActiveMode] = useState<AssistantMode | null>(null);
  // The page scope last in play. It outlives the page's own registration, so
  // the canvas can show the conversation the user just had before walking here.
  const [lastPageScope, setLastPageScope] = useState<{ id: string; label: string } | null>(null);

  // The threads live in a ref and are mirrored into state: a callback that
  // appends a turn has to read the thread it is appending to in the same tick.
  const threadsRef = useRef<ThreadMap>({});
  const [threads, setThreadsState] = useState<ThreadMap>(threadsRef.current);
  const commitThreads = useCallback((fn: (prev: ThreadMap) => ThreadMap) => {
    const next = fn(threadsRef.current);
    if (next === threadsRef.current) return;
    threadsRef.current = next;
    setThreadsState(next);
  }, []);

  // Scope lives in refs too, for the same reason, and in state for rendering.
  const pagePackRef = useRef<PageFactPack | null>(null);
  // The last pack each page registered, kept across unregistration and across
  // visits to other pages: page A's thread is judged against page A's last
  // pack, not against whichever page was seen last.
  const lastPackByPage = useRef<Record<string, PageFactPack>>({});
  // The last workspace pack, kept across the canvas effect's cleanup (which
  // passes null before the rebuilt pack arrives).
  const lastWorkspacePackRef = useRef<AskFactPack | null>(null);
  const lastPageScopeRef = useRef<{ id: string; label: string } | null>(null);
  const workspacePackRef = useRef<AskFactPack | null>(null);
  const ownerRef = useRef<symbol | null>(null);
  // Bumped only when the answers themselves would differ (key, provider, lane
  // model): a request in flight then lands as an error the user can retry.
  // A scope change never bumps it — an answer for a page is still that page's
  // answer, and it goes into that page's thread.
  const version = useRef(0);
  // Per scope: how many times its pack has been (re)registered. A turn that
  // was sent against an older revision lands marked stale.
  const packRevision = useRef<Record<string, number>>({});
  const turnSeq = useRef(0);

  const aiConfigRef = useRef<AiProviderConfig | null>(aiConfig);
  useEffect(() => { aiConfigRef.current = aiConfig; }, [aiConfig]);

  const currentScope = useCallback((): AssistantScope | null => {
    if (pagePackRef.current) return { kind: 'page', pack: pagePackRef.current };
    if (workspacePackRef.current) return { kind: 'workspace', pack: workspacePackRef.current };
    return null;
  }, []);

  const currentScopeId = useCallback((): string => {
    if (pagePackRef.current) return pagePackRef.current.page_id;
    if (workspacePackRef.current) return 'workspace';
    return 'none';
  }, []);

  // A new key, provider or lane model answers differently: drop what is cached
  // and make every request in flight stale. Watched as a string so a fresh
  // config object with the same settings does not wipe the thread.
  const configSignature = [
    aiConfig?.provider ?? '',
    aiConfig?.apiKey ? 'key' : 'no-key',
    aiConfig?.model ?? '',
    aiConfig?.quickModel ?? '',
    aiConfig?.deepModel ?? '',
    isAiEnabled ? 'on' : 'off',
  ].join('|');

  // Skipped on mount: a page registers its pack from a child effect, which runs
  // before this one, so wiping on the first pass would throw away the scope the
  // provider was just handed. There is nothing to wipe on mount anyway.
  const lastSignature = useRef(configSignature);
  useEffect(() => {
    if (lastSignature.current === configSignature) return;
    lastSignature.current = configSignature;
    version.current += 1;
    threadsRef.current = {};
    setThreadsState(threadsRef.current);
    setActiveMode(null);
    lastPageScopeRef.current = null;
    setLastPageScope(null);
  }, [configSignature]);

  // ── Registration ────────────────────────────────────────────

  // The rows behind each scope's numbers, registered beside its pack and kept
  // the same way (a page's last resolver outlives the page, for a carried thread).
  const evidenceByScope = useRef<Record<string, AssistantEvidence | undefined>>({});
  // One delegating resolver per scope, so a block never holds a stale one: it
  // asks the registry at the moment of the click.
  const delegates = useRef<Record<string, AssistantEvidence>>({});
  const evidenceFor = useCallback((turn: AssistantTurn): AssistantEvidence => {
    if (turn.stale) return STALE_EVIDENCE;
    const id = turn.scope_id;
    if (!delegates.current[id]) {
      const current = () => evidenceByScope.current[id] ?? NO_EVIDENCE;
      delegates.current[id] = {
        forValue: (keyPath) => current().forValue(keyPath),
        forRow: (rowsKeyPath, row) => current().forRow(rowsKeyPath, row),
      };
    }
    return delegates.current[id];
  }, []);

  const registerPack = useCallback<RegisterFn>((pack, owner, evidence) => {
    if (pack === null) {
      // Only the page that registered the live pack may clear it: a keep-alive
      // tab unmounting must not blank the tab the user is looking at.
      if (ownerRef.current !== owner) return;
      ownerRef.current = null;
      if (pagePackRef.current === null) return;
      pagePackRef.current = null;
      setPagePack(null);
      return;
    }

    ownerRef.current = owner;
    evidenceByScope.current[pack.page_id] = evidence ?? undefined;
    if (pagePackRef.current === pack) return;
    // The last pack registered, remembered across the null a re-registering
    // page passes through: React runs the effect's cleanup before its next
    // run, so `pagePackRef` is already null by the time the new pack arrives.
    const previous = lastPackByPage.current[pack.page_id];
    pagePackRef.current = pack;
    lastPackByPage.current[pack.page_id] = pack;
    // Same page, new pack object: new data or new filters. The answers stay
    // readable (a sync tick or a trip to another tab must not erase a
    // conversation) but are marked so the UI can say the numbers may have
    // moved, and a page mode asked again runs fresh. A request already in
    // flight is not thrown away either: it lands, marked the same way.
    if (previous && previous !== pack) {
      packRevision.current[pack.page_id] = (packRevision.current[pack.page_id] ?? 0) + 1;
      commitThreads((prev) => markStale(prev, pack.page_id));
    }
    setPagePack(pack);
    lastPageScopeRef.current = { id: pack.page_id, label: pack.page_label };
    setLastPageScope(lastPageScopeRef.current);
  }, [commitThreads]);

  const setWorkspacePack = useCallback((pack: AskFactPack | null, evidence?: AssistantEvidence | null) => {
    if (pack) evidenceByScope.current.workspace = evidence ?? undefined;
    if (workspacePackRef.current === pack) return;
    workspacePackRef.current = pack;
    if (pack) {
      const previous = lastWorkspacePackRef.current;
      lastWorkspacePackRef.current = pack;
      if (previous && previous !== pack) {
        if (previous.meta?.org_id !== pack.meta?.org_id) {
          // Another organization's workspace: nothing said about the last one
          // may be shown here or sent along as history.
          threadsRef.current = {};
          setThreadsState(threadsRef.current);
          setActiveMode(null);
          lastPageScopeRef.current = null;
          setLastPageScope(null);
        } else {
          packRevision.current.workspace = (packRevision.current.workspace ?? 0) + 1;
          commitThreads((prev) => markStale(prev, 'workspace'));
        }
      }
    }
    setWorkspacePackState(pack);
  }, [commitThreads]);

  // ── Running a turn ──────────────────────────────────────────

  const dispatchRun = useCallback((turn: AssistantTurn, scope: AssistantScope, history: AssistantTurn[]) => {
    const requested = version.current;
    const scopeId = turn.scope_id;
    const revisionAtSend = packRevision.current[scopeId] ?? 0;
    const landedStale = () => (packRevision.current[scopeId] ?? 0) !== revisionAtSend;
    // The settings changed underneath this request: the answer would be from
    // a key or model the user has moved away from. Say so instead of leaving
    // the turn spinning forever.
    const superseded = () => commitThreads((prev) => patchTurn(prev, scopeId, turn.id, (t) => (
      t.status === 'pending'
        ? { ...t, answer: null, status: 'error', error: 'AI settings changed while this was being answered. Ask again.' }
        : t
    )));

    void runAssistant({
      mode: turn.mode,
      lane: turn.lane,
      question: turn.mode === 'question' ? turn.question : undefined,
      scope,
      history,
      aiConfig: aiConfigRef.current,
    })
      .then((answer) => {
        if (requested !== version.current) { superseded(); return; }
        const stale = landedStale();
        commitThreads((prev) => patchTurn(prev, scopeId, turn.id, (t) => ({
          ...t, answer, status: 'done', error: undefined, ...(stale ? { stale: true } : {}),
        })));
      })
      .catch((err: unknown) => {
        if (requested !== version.current) { superseded(); return; }
        commitThreads((prev) => patchTurn(prev, scopeId, turn.id, (t) => ({
          ...t, answer: null, status: 'error', error: errorText(err),
        })));
      });
  }, [commitThreads]);

  const appendTurn = useCallback((mode: AssistantMode, lane: AssistantLane, question: string) => {
    const scope = currentScope();
    if (!scope) return;
    const scopeId = currentScopeId();
    const done = (list: AssistantTurn[] | undefined) => (list ?? []).filter((t) => t.status === 'done');
    // On the canvas, the page conversation the user just walked away from is
    // shown under "Continuing from"; it is part of what they mean by "the
    // second person", so it goes to the model as history too.
    const carriedFrom = scopeId === 'workspace' ? lastPageScopeRef.current?.id : null;
    const history = [
      ...(carriedFrom && carriedFrom !== scopeId ? done(threadsRef.current[carriedFrom]) : []),
      ...done(threadsRef.current[scopeId]),
    ];

    turnSeq.current += 1;
    const turn: AssistantTurn = {
      id: `turn-${turnSeq.current}`,
      mode,
      lane,
      question,
      answer: null,
      status: 'pending',
      scope_id: scopeId,
      asked_at: new Date().toISOString(),
    };

    commitThreads((prev) => ({ ...prev, [scopeId]: [...(prev[scopeId] ?? []), turn] }));
    setActiveMode(mode);
    dispatchRun(turn, scope, history);
  }, [commitThreads, currentScope, currentScopeId, dispatchRun]);

  const runMode = useCallback((mode: AssistantPageMode) => {
    setActiveMode(mode);
    const scopeId = currentScopeId();
    const cached = (threadsRef.current[scopeId] ?? []).find((t) => t.mode === mode && t.status !== 'error' && !t.stale);
    if (cached) return;
    appendTurn(mode, LANE_FOR_MODE[mode], ASSISTANT_MODE_LABELS[mode]);
  }, [appendTurn, currentScopeId]);

  const ask = useCallback((question: string, lane: AssistantLane = 'quick') => {
    const trimmed = question.trim();
    if (!trimmed) return;
    appendTurn('question', lane, trimmed);
  }, [appendTurn]);

  const regenerate = useCallback((turnId: string) => {
    const scope = currentScope();
    const scopeId = currentScopeId();
    const list = threadsRef.current[scopeId] ?? [];
    const index = list.findIndex((t) => t.id === turnId);
    if (!scope || index < 0) return;

    const history = list.slice(0, index).filter((t) => t.status === 'done');
    const reset: AssistantTurn = {
      ...list[index],
      answer: null,
      status: 'pending',
      error: undefined,
      // Asked again on the pack that is live now: no longer stale.
      stale: undefined,
      asked_at: new Date().toISOString(),
    };
    commitThreads((prev) => patchTurn(prev, scopeId, turnId, () => reset));
    setActiveMode(reset.mode);
    dispatchRun(reset, scope, history);
  }, [commitThreads, currentScope, currentScopeId, dispatchRun]);

  const clearThread = useCallback(() => {
    const scopeId = currentScopeId();
    commitThreads((prev) => (prev[scopeId]?.length ? { ...prev, [scopeId]: [] } : prev));
    setActiveMode(null);
  }, [commitThreads, currentScopeId]);

  const clearCarried = useCallback(() => {
    if (!lastPageScope) return;
    const pageId = lastPageScope.id;
    commitThreads((prev) => (prev[pageId]?.length ? { ...prev, [pageId]: [] } : prev));
    lastPageScopeRef.current = null;
    setLastPageScope(null);
  }, [commitThreads, lastPageScope]);

  const open = useCallback((mode?: AssistantMode) => {
    setPanelState('open');
    if (!mode || mode === 'question') return;
    runMode(mode);
  }, [runMode]);

  const close = useCallback(() => setPanelState('closed'), []);

  // ── Derived ─────────────────────────────────────────────────

  const scope = useMemo<AssistantScope | null>(() => {
    if (pagePack) return { kind: 'page', pack: pagePack };
    if (workspacePack) return { kind: 'workspace', pack: workspacePack };
    return null;
  }, [pagePack, workspacePack]);

  const scopeId = pagePack ? pagePack.page_id : workspacePack ? 'workspace' : 'none';
  const thread = threads[scopeId] ?? NO_TURNS;

  // The page conversation the user walked away from. Null while that page is
  // the scope answering now — it is the thread, not a thing carried into one.
  const carried = useMemo<CarriedThread | null>(() => {
    if (!lastPageScope || lastPageScope.id === scopeId) return null;
    const turns = threads[lastPageScope.id];
    if (!turns?.length) return null;
    return { scopeId: lastPageScope.id, label: lastPageScope.label, turns };
  }, [lastPageScope, scopeId, threads]);

  const value = useMemo<AssistantContextValue>(() => {
    const failed = [...thread].reverse().find((t) => t.status === 'error');
    return {
      panelState,
      scope,
      scopeId,
      pageLabel: pagePack?.page_label ?? null,
      hasScope: scope !== null,
      thread,
      pending: thread.some((t) => t.status === 'pending'),
      open,
      close,
      runMode,
      ask,
      regenerate,
      clearThread,
      setWorkspacePack,
      evidenceFor,
      lastPageScopeId: lastPageScope?.id ?? null,
      carried,
      clearCarried,
      lastError: failed?.error ?? null,
      activeMode,
      hasKey: Boolean(aiConfig?.apiKey),
      // The same rule the service applies, so the chip and the loading line
      // name the model that actually answers.
      deepModel: aiConfig ? modelForLane(aiConfig, 'deep').model || null : null,
      quickModel: aiConfig ? modelForLane(aiConfig, 'quick').model || null : null,
    };
  }, [
    panelState, scope, scopeId, pagePack, thread, open, close, runMode, ask,
    regenerate, clearThread, setWorkspacePack, evidenceFor, activeMode, aiConfig,
    lastPageScope, carried, clearCarried,
  ]);

  return (
    <AssistantContext.Provider value={value}>
      <AssistantRegisterContext.Provider value={registerPack}>
        {children}
      </AssistantRegisterContext.Provider>
    </AssistantContext.Provider>
  );
}

// ─────────────────────────────────────────────────────────────
// Registration hook (its own context, so registering costs no re-render)
// ─────────────────────────────────────────────────────────────

/**
 * Register this page's fact pack so the assistant can answer about it.
 *
 * @param factPack - the page's pack, or null when it has none yet
 * @param evidence - what opens the rows behind this pack's numbers in an answer (services/assistantEvidence);
 *   omit it and those numbers show plainly, with the reason.
 * @param isActive - whether this page is the one on screen. A tab kept alive
 *   behind CSS (CommandCenterV2) passes false so it does not overwrite the
 *   visible tab's pack. Defaults to true for ordinary mount/unmount tabs.
 */
export function useAssistantRegister(factPack: PageFactPack | null, isActive: boolean = true, evidence?: AssistantEvidence | null): void {
  const register = useContext(AssistantRegisterContext);
  const owner = useRef(Symbol('assistant-scope-owner'));

  useEffect(() => {
    const identity = owner.current;
    register?.(isActive ? factPack : null, identity, evidence);
    return () => { register?.(null, identity); };
  }, [factPack, register, isActive, evidence]);
}

// ─────────────────────────────────────────────────────────────
// Consumer hook
// ─────────────────────────────────────────────────────────────

/** The assistant's state and actions. Must be used inside `AssistantProvider`. */
export function useAssistant(): AssistantContextValue {
  const ctx = useContext(AssistantContext);
  if (!ctx) throw new Error('useAssistant must be used inside AssistantProvider');
  return ctx;
}

/** The assistant when one is mounted above, else null (the sidebar renders outside it in tests). */
export function useOptionalAssistant(): AssistantContextValue | null {
  return useContext(AssistantContext);
}

// ── Old names, same things. Kept so existing call sites compile. ──
export const SoWhatProvider = AssistantProvider;
export const useSoWhatRegister = useAssistantRegister;
export const useSoWhat = useAssistant;
