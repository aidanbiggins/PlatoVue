/**
 * The `/ask` canvas — the assistant's conversation, full width.
 *
 * It is the same thread the drawer shows, not a second feature: the drawer is
 * where you ask about the page you are on, and this is where you stay when the
 * answer turns into a session. So the turns, the lanes and the renderer are
 * identical; only the frame is wider, the starters are on the left, and the
 * composer sits in the column instead of the foot of a drawer: centred under
 * the greeting while the thread is empty, then docked to the bottom of the
 * screen once there is a conversation to scroll.
 *
 * On a phone it is a chat screen from the first paint: the composer is docked
 * one row tall above the tab bar, and above the keyboard while it is open
 * (read from the visual viewport, so iOS and Android both land right). The
 * empty thread is a short greeting and the starters, which sit above the fold.
 *
 * Scope is the thing the header has to be honest about. When a page registered
 * its pack — the user came here from Command Center, say — the assistant is
 * still answering from that page's numbers, and the header says so. Otherwise
 * the canvas registers the workspace pack it was handed and the header says
 * the whole workspace is in play. With AI off, the header says that once,
 * instead of every answer saying it again.
 *
 * A page's conversation follows the user here. Walking out of a page unmounts
 * it, so its pack stops being the scope, but the answers it already gave are
 * still the thing the user was reading: they sit at the top of the column
 * under "Continuing from <page>", read-only, with a way to clear them.
 * Anything asked from here is answered from the workspace pack.
 */

import { InAppLink } from '../common/InAppLink';
import { useMemberAccess } from '../../../hooks/dashboardContextObject';
import { hasLockedFilters } from '../../../services/memberAccessRules';
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Gauge, HeartPulse, ListChecks, MessageSquareText, RotateCcw, TrendingUp, Users, Workflow, type LucideIcon } from 'lucide-react';
import { useAssistant } from '../../../hooks/useSoWhat';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { trackEvent } from '../../../services/analyticsService';
import { keyPathToDeepLink } from '../../../services/askDeepLinkService';
import { NO_KEY_REASON } from '../../../services/assistantService';
import type { AssistantLane, AssistantTurn, CitationRef } from '../../../types/assistantTypes';
import type { AskFactPack } from '../../../types/askTypes';
import { Badge, Button, Disclosure, Notice } from '../../common/controls';
import { EmptyStateV2 } from '../EmptyStateV2';
import { PanelTitle, TinyLabel } from '../HeadingsV2';
import { SubViewHeader, SubViewHeaderNoticeContext } from '../SubViewHeader';
import type { PageMoreItem } from '../common/PageMoreMenu';
import { MOBILE_TAB_BAR_Z } from '../MobileNavV2';
import { AnswerBlocks, type SourceTarget } from './AnswerBlocks';
import { AssistantComposer } from './AssistantComposer';
import { takeHandedOffQuestion } from './assistantHandoff';
import { OUTREACH_STARTER, STARTER_QUESTIONS, groupStarters, type StarterQuestion } from './assistantQuestions';
import { ALL_HANDLERS, matchIntent } from '../../../services/askIntentService';
import { thinkingPhrases } from './thinking';
import type { AssistantEvidence } from '../../../services/assistantEvidence';
import { ASSISTANT_CANVAS_HELP } from './assistantCanvasHelp';

export interface AssistantCanvasProps {
  /** The whole-workspace pack, built by the page shell from the data store. */
  pack: AskFactPack;
  /** The layout's navigator. A link block or a source opens a tab with it. */
  onOpenTab?: (tab: string, params?: Record<string, string>) => void;
  /** False before any data is imported: the thread cannot answer anything. */
  hasData?: boolean;
  /** The pack's owner labels as names, for turns answered from this pack. */
  ownerNames?: ReadonlyMap<string, string>;
  /** What opens the rows behind the pack's numbers (services/assistantEvidence). */
  evidence?: AssistantEvidence;
  /**
   * The page's own actions (Export data pack), set to the right of the title
   * with Clear conversation, as every other page places its header actions.
   */
  headerActions?: React.ReactNode;
  /** The same actions as ⋯ items on a phone, after Clear conversation. */
  moreItems?: readonly PageMoreItem[];
}

/** Names go only on current answers from the workspace pack, whose labels they decode. */
function namesFor(turn: AssistantTurn, ownerNames?: ReadonlyMap<string, string>) {
  return turn.scope_id === 'workspace' && !turn.stale ? ownerNames : undefined;
}

/**
 * Where a workspace answer's source opens: the page the deep-link map already
 * names for that key path. A page answer's sources live on the page itself.
 */
function workspaceSourceTarget(citation: CitationRef): SourceTarget | null {
  const link = keyPathToDeepLink(citation.key_path);
  return link ? { tab: link.tab, params: link.params } : null;
}

function sourceTargetFor(turn: AssistantTurn) {
  return turn.scope_id === 'workspace' ? workspaceSourceTarget : undefined;
}

/** "Whole workspace · 1,600 reqs · 80,000 candidates · last 90 days" */
function dataStatsLine(pack: AskFactPack, scopeName = 'Whole workspace'): string {
  const sizes = pack.meta.sample_sizes;
  return [
    scopeName,
    `${sizes.total_reqs.toLocaleString()} reqs`,
    `${sizes.total_candidates.toLocaleString()} candidates`,
    `last ${pack.meta.data_window.days} days`,
  ].join(' · ');
}

/** One small mark per starter group, so the rail scans as a menu. */
const CATEGORY_ICON: Record<string, LucideIcon> = {
  Health: HeartPulse,
  Actions: ListChecks,
  Metrics: Gauge,
  Pipeline: Workflow,
  Analysis: TrendingUp,
  Team: Users,
};

/** A counter that steps every two seconds while anything is pending. */
function useThinkingTick(active: boolean): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setTick((value) => value + 1), 2000);
    return () => clearInterval(timer);
  }, [active]);
  return tick;
}

/**
 * How much of the layout viewport the on-screen keyboard covers. iOS keeps the
 * layout viewport and shrinks the visual one; an Android browser that resizes
 * the page reports nothing here, and the composer simply sits at the bottom.
 */
function useKeyboardInset(active: boolean): number {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const viewport = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!active || !viewport) {
      setInset(0);
      return undefined;
    }
    const update = () => setInset(Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop)));
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, [active]);
  return inset;
}

/** Scroll this far in one direction before the dock reacts: a jittery thumb is not a decision. */
const SCROLL_INTENT_PX = 8;
/** Within this much of the end of the thread the dock always shows: the reader is done. */
const END_OF_THREAD_PX = 48;
/** How long the page's own scroll to a new turn is not read as the reader scrolling. */
const OWN_SCROLL_MS = 1000;

/**
 * True while the reader scrolls down the thread on a phone. The docked
 * composer slides behind the tab bar then, the way a browser's toolbar does,
 * so an answer gets the screen; it is back on any scroll up and at the end of
 * the thread. `holdUntil` covers the page's own scroll to a new turn, which
 * is not the reader moving on.
 */
function useTuckWhileReadingDown(enabled: boolean, holdUntil: React.MutableRefObject<number>): boolean {
  const [tucked, setTucked] = useState(false);
  useEffect(() => {
    if (!enabled) {
      setTucked(false);
      return undefined;
    }
    let anchor = window.scrollY;
    const onScroll = () => {
      const top = window.scrollY;
      const atEnd = window.innerHeight + top >= document.documentElement.scrollHeight - END_OF_THREAD_PX;
      if (atEnd || Date.now() < holdUntil.current) {
        anchor = top;
        setTucked(false);
        return;
      }
      if (Math.abs(top - anchor) < SCROLL_INTENT_PX) return;
      setTucked(top > anchor);
      anchor = top;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [enabled, holdUntil]);
  return tucked;
}

/** The height of an element, kept current as it grows and shrinks. */
function useElementHeight(ref: React.RefObject<HTMLElement>, active: boolean): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!active || !element) return undefined;
    const measure = () => setHeight(element.getBoundingClientRect().height);
    measure();
    if (typeof ResizeObserver !== 'function') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, active]);
  return height;
}

function AnswerSkeleton({ phrase }: { phrase: string }) {
  return (
    <div role="status" aria-live="polite">
      <div className="animate-pulse space-y-3">
        <div className="h-4 w-1/3 rounded bg-muted" />
        <div className="h-4 w-full rounded bg-muted" />
        <div className="h-4 w-11/12 rounded bg-muted" />
        <div className="h-4 w-3/4 rounded bg-muted" />
        <div className="h-20 w-full rounded bg-muted" />
      </div>
      <p className="mt-4 text-sm text-muted-foreground">{phrase}</p>
    </div>
  );
}

export function AssistantCanvas({ pack, onOpenTab, hasData = true, ownerNames, evidence, headerActions, moreItems }: AssistantCanvasProps) {
  const fixedFilters = hasLockedFilters(useMemberAccess()?.lockedFilters);
  const {
    thread,
    pending,
    pageLabel,
    scope,
    ask,
    regenerate,
    clearThread,
    setWorkspacePack,
    evidenceFor,
    carried,
    clearCarried,
    quickModel,
    deepModel,
    hasKey,
  } = useAssistant();

  const tick = useThinkingTick(pending);
  const turnRefs = useRef(new Map<string, HTMLElement | null>());
  // A new turn lands below the fold when it is asked from the rail or the
  // docked composer, so the page takes the reader to it: the question and its
  // skeleton are what they see next. Only a question just asked (a pending
  // turn) moves the page; a thread that arrives whole, as the scope settles
  // after mount or on a switch back to it, is read from the top.
  const lastTurn = thread[thread.length - 1];
  const lastTurnId = lastTurn?.id ?? null;
  const lastTurnPending = lastTurn?.status === 'pending';
  const seenTurnId = useRef(lastTurnId);
  // Until when the page's own scroll to a new turn is under way (see the dock).
  const ownScrollUntil = useRef(0);
  // A question handed over from the drawer lands below the page's carried
  // conversation, and a built-in answer can arrive before this effect sees it
  // pending: it is scrolled to however it arrives.
  const followHandoff = useRef(false);
  useEffect(() => {
    if (!lastTurnId || lastTurnId === seenTurnId.current) return;
    seenTurnId.current = lastTurnId;
    const follow = followHandoff.current;
    followHandoff.current = false;
    if (!lastTurnPending && !follow) return;
    const element = turnRefs.current.get(lastTurnId);
    ownScrollUntil.current = Date.now() + OWN_SCROLL_MS;
    if (typeof element?.scrollIntoView === 'function') element.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [lastTurnId, lastTurnPending]);
  // The rail becomes a disclosure under lg so the thread is the first thing on
  // a phone. 1024 is Tailwind's lg, the width the two-column grid starts at.
  const isNarrow = useIsMobile(1024);
  // Under md the tab bar is on screen: the composer docks on it from the start.
  const isPhone = useIsMobile(768);

  // The canvas owns the workspace pack: it is the only surface that builds
  // one. A page pack still wins while a page has one registered.
  useEffect(() => {
    setWorkspacePack(pack, evidence);
    return () => setWorkspacePack(null);
  }, [pack, evidence, setWorkspacePack]);

  // A question the drawer handed over (AI off, asked on a page): asked here,
  // once, now that the workspace pack is in scope. The effect above has run.
  useEffect(() => {
    if (!hasData) return;
    const handed = takeHandedOffQuestion();
    if (!handed) return;
    followHandoff.current = true;
    ask(handed.question, handed.lane);
    // Mount only: a handoff is read once, when the canvas opens for it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Whether the model answered is read from analytics, not guessed from a
  // screenshot. Counted once per turn — the provider does not count, and this
  // should move there if it ever does.
  const counted = useRef(new Set<string>());
  useEffect(() => {
    for (const turn of thread) {
      if (turn.status !== 'done' || !turn.answer || counted.current.has(turn.id)) continue;
      counted.current.add(turn.id);
      trackEvent('ai_query', {
        mode: turn.answer.used_fallback ? 'guided' : 'ai',
        used_fallback: turn.answer.used_fallback,
      });
    }
  }, [thread]);

  const askQuick = useCallback((question: string) => ask(question, 'quick'), [ask]);

  /** The line under a pending turn, naming the model on that turn's lane. */
  const phraseFor = useCallback((lane: AssistantLane) => {
    const phrases = thinkingPhrases(lane, lane === 'deep' ? deepModel : quickModel);
    return phrases[tick % phrases.length];
  }, [tick, deepModel, quickModel]);

  const openTab = useCallback(
    (tab: string, params?: Record<string, string>) => onOpenTab?.(tab, params),
    [onOpenTab],
  );

  // Read-only means answers: a turn still running, or one that failed, has
  // nothing to read and no retry to offer outside its own scope.
  const carriedTurns = useMemo(
    () => (carried?.turns ?? []).filter((turn) => turn.status === 'done' && turn.answer),
    [carried],
  );

  // AI is off when there is no key, or when the switch is off and the answers
  // say so. Said once, in the header, rather than on every answer.
  const aiOff = !hasKey
    || [...thread, ...carriedTurns].some((turn) => turn.answer?.fallback_reason === NO_KEY_REASON);

  // One line for what is in play: the page being continued, or the whole
  // workspace with the size of the data behind it.
  const scopeLine = useMemo(
    // A member an admin fixed filters for sees their filtered set, not the workspace.
    () => (scope?.kind === 'page' && pageLabel ? `Continuing from ${pageLabel}` : dataStatsLine(pack, fixedFilters ? 'Your filters' : undefined)),
    [scope, pageLabel, pack, fixedFilters],
  );
  // The subtitle says what the page is for; what is in play (scopeLine) is a
  // data fact, so it leads the line under the header, above any line the page
  // shell adds there (the export note on /ask).
  const shellNotice = useContext(SubViewHeaderNoticeContext);
  // AI off says how to turn it on, as the page drawer does (guidance-12).
  // One unit, so a narrow screen wraps before it, never inside it.
  const aiOffNote = aiOff && (
    <span className="inline-flex items-center gap-x-1 whitespace-nowrap">
      <span>AI off</span>
      {onOpenTab && (
        <>
          <span aria-hidden="true">·</span>
          <InAppLink tone="primary" onClick={() => onOpenTab('ai-settings')}>Add a key</InAppLink>
        </>
      )}
    </span>
  );
  const headerNotice = (
    <div className="space-y-2">
      <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
        <span>{scopeLine}</span>
        {aiOffNote}
      </p>
      {shellNotice}
    </div>
  );
  // On a phone the line says only what changes how the answers read: a
  // narrowed scope (the page being continued, or filters an admin fixed) and
  // AI off. The whole workspace is the default, and the app bar's date chip
  // already names the window. Nothing to say, no line.
  const phoneScopeLine = (scope?.kind === 'page' && pageLabel) || fixedFilters ? scopeLine : null;
  const phoneHeaderNotice = phoneScopeLine || aiOffNote || shellNotice ? (
    <div className="space-y-2">
      {(phoneScopeLine || aiOffNote) && (
        <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
          {phoneScopeLine && <span>{phoneScopeLine}</span>}
          {aiOffNote}
        </p>
      )}
      {shellNotice}
    </div>
  ) : null;

  const recent = useMemo(() => [...thread].reverse(), [thread]);

  // The outreach starter only while the pack has outreach to answer from.
  const outreachReady = pack.outreach?.status === 'ok' && pack.outreach.available;
  // No starter for a topic on a page this member cannot open (askAccess).
  const closedIntents = pack.meta?.access?.closed_intents;
  const closedKey = closedIntents?.join(',') ?? '';
  const starterGroups = useMemo(
    () => groupStarters((outreachReady ? [...STARTER_QUESTIONS, OUTREACH_STARTER] : STARTER_QUESTIONS)
      .filter(starter => !closedIntents?.length || !closedIntents.includes(matchIntent(starter.question, ALL_HANDLERS)?.intent_id ?? ''))),
    // The closed topics are keyed by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [outreachReady, closedKey],
  );
  // A phone's empty thread leads with one starter from each group; the rest
  // wait under "More questions".
  const firstStarters = useMemo<StarterQuestion[]>(
    () => starterGroups.map(([, questions]) => questions[0]),
    [starterGroups],
  );
  const moreStarterGroups = useMemo(
    () => starterGroups
      .map(([category, questions]) => [category, questions.slice(1)] as [string, StarterQuestion[]])
      .filter(([, questions]) => questions.length > 0),
    [starterGroups],
  );

  const renderStarters = (groups: [string, StarterQuestion[]][]) => groups.map(([category, questions]) => {
    const Icon = CATEGORY_ICON[category] ?? MessageSquareText;
    return (
      <div key={category} className="mb-4">
        <TinyLabel className="mb-1 flex items-center gap-2 px-1"><Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />{category}</TinyLabel>
        <div className="flex flex-col gap-1">
          {questions.map((item) => (
            <Button
              key={item.question}
              variant="ghost"
              className="justify-start text-left font-normal text-muted-foreground hover:text-foreground"
              onClick={() => askQuick(item.question)}
            >
              {item.question}
            </Button>
          ))}
        </div>
      </div>
    );
  });

  const recentList = recent.length > 0 && (
    <div>
      <TinyLabel className="mb-2 px-1">Recent questions</TinyLabel>
      <div className="flex flex-col gap-1">
        {recent.map((turn) => (
          <Button
            key={turn.id}
            variant="ghost"
            className="justify-start text-left font-normal text-muted-foreground hover:text-foreground"
            onClick={() => ask(turn.question, turn.lane)}
          >
            <LaneBadge turn={turn} />
            <span className="truncate">{turn.question}</span>
          </Button>
        ))}
      </div>
    </div>
  );

  // Nothing to read yet: the greeting and the composer sit together in the
  // middle of the panel, the way a conversation starts. Once there is a
  // thread (or a carried one), the composer docks to the foot of the screen.
  const conversation = thread.length > 0 || carriedTurns.length > 0;

  /* One list, whether it sits in the rail or inside the narrow screen's
     disclosure: rendering it twice would duplicate every starter for a
     screen reader. On a phone's empty thread the starters are the thread
     itself, so the rail waits until there is a conversation. */
  const railStarters = isPhone && !conversation ? null : (
    <>
      {renderStarters(starterGroups)}
      {recentList}
    </>
  );
  const railSummary = isPhone ? 'More questions' : 'Start here';

  // On a narrow screen the starters sit in a disclosure: open while there is
  // nothing to read, since they are the quickest way in, and folded as soon
  // as a conversation starts (or arrives with the scope), so the answers are
  // not followed by every starter again. Clearing the thread opens it again.
  // A layout effect, so the folded state is what paints. If a starter in it
  // was what started the thread, focus moves to the summary that stays rather
  // than falling to the page.
  const railRef = useRef<HTMLElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  // A phone's starters live in the empty thread, which is gone by the time the
  // thread starts; this remembers that one of them held focus.
  const starterHadFocus = useRef(false);
  const [startHereOpen, setStartHereOpen] = useState(!conversation);
  useLayoutEffect(() => {
    const rail = railRef.current;
    const focusInRail = !!rail && rail.contains(document.activeElement);
    const focusLost = !document.activeElement || document.activeElement === document.body;
    const fromStarter = starterHadFocus.current && focusLost;
    starterHadFocus.current = false;
    setStartHereOpen(!conversation);
    if (conversation && isNarrow && (focusInRail || fromStarter)) {
      rail?.querySelector<HTMLElement>('button[aria-expanded]')?.focus({ preventScroll: true });
    }
  }, [conversation, isNarrow]);

  // Clearing removes the button that was pressed, so focus goes somewhere
  // that stays: the composer, or on a phone the first starter (focusing the
  // composer there would throw the keyboard up unasked).
  const composerHost = useRef<HTMLDivElement>(null);
  const clearAndRefocus = useCallback(() => {
    clearThread();
    requestAnimationFrame(() => {
      const target = isPhone
        ? threadRef.current?.querySelector<HTMLElement>('[data-starter]')
        : composerHost.current?.querySelector('textarea');
      target?.focus();
    });
  }, [clearThread, isPhone]);

  // The docked phone composer: on the tab bar at rest, on the keyboard (and
  // over the tab bar, the way native apps hide it) while it has focus.
  const [composing, setComposing] = useState(false);
  const keyboardInset = useKeyboardInset(isPhone && composing);
  const dockHeight = useElementHeight(composerHost, isPhone);
  const dockTucked = useTuckWhileReadingDown(isPhone && conversation && !composing, ownScrollUntil);
  const onComposerFocus = useCallback(() => setComposing(true), []);
  const onComposerBlur = useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setComposing(false);
  }, []);
  const phoneDockStyle: React.CSSProperties | undefined = isPhone
    ? {
        zIndex: MOBILE_TAB_BAR_Z + (composing ? 1 : 0),
        ...(composing ? {
          bottom: keyboardInset,
          paddingBottom: keyboardInset === 0 ? 'max(0.5rem, env(safe-area-inset-bottom, 0px))' : undefined,
        } : {}),
      }
    : undefined;

  const composer = (
    <AssistantComposer
      onSend={ask}
      disabled={!hasData}
      pending={pending}
      deepModel={deepModel}
      showLaneSwitch={Boolean(hasKey)}
    />
  );

  let dockClass: string;
  // At rest the dock sits on the tab bar (57px plus the home indicator);
  // while composing the style above moves it onto the keyboard.
  // Tucked, it slides down behind the tab bar (same layer, earlier in the
  // page, so the bar covers it) and cannot be reached until it is back.
  if (isPhone) {
    dockClass = `fixed inset-x-0 border-t border-border bg-background/85 px-3 py-1 backdrop-blur-xl transition-[transform,opacity] duration-200 motion-reduce:transition-none ${
      composing ? '' : 'bottom-[calc(57px_+_env(safe-area-inset-bottom))]'
    } ${dockTucked ? 'pointer-events-none translate-y-full opacity-0' : ''}`;
  } else if (conversation) dockClass = 'sticky bottom-[calc(57px_+_env(safe-area-inset-bottom))] z-10 rounded-b-[inherit] border-t border-border bg-card/95 p-3 backdrop-blur-xl md:bottom-0 md:pb-[max(0.75rem,env(safe-area-inset-bottom))]';
  else dockClass = 'mb-auto px-4 pb-4 pt-2 md:px-8 md:pb-8';

  return (
    /* dvh, not vh: Safari's 100vh is the large viewport, so a vh floor puts the
       composer under the toolbar on a phone. */
    <div className="min-h-[calc(100dvh-200px)]">
      {/* A phone's line cannot go through phoneNotice (the canvas sets the
          shell's context line), so the canvas picks its own value there. */}
      <SubViewHeaderNoticeContext.Provider value={isPhone ? phoneHeaderNotice : headerNotice}>
      <SubViewHeader
        title="Ask PlatoVue"
        navId="tab:ask-platovue"
        helpContent={ASSISTANT_CANVAS_HELP}
        actions={thread.length > 0 || headerActions ? (
          <>
            {thread.length > 0 && <Button variant="ghost" size="sm" icon={RotateCcw} onClick={clearAndRefocus}>Clear conversation</Button>}
            {headerActions}
          </>
        ) : undefined}
        // On a phone the question is the header: asking lives in the docked
        // composer, and starting over and the page's actions sit in ⋯.
        phoneActions={null}
        moreItems={[
          ...(thread.length > 0 ? [{ key: 'clear', label: 'Clear conversation', icon: <RotateCcw className="h-4 w-4" aria-hidden="true" />, onSelect: clearAndRefocus }] : []),
          ...(moreItems ?? []),
        ]}
      />
      </SubViewHeaderNoticeContext.Provider>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,320px)_minmax(0,1fr)] gap-4 md:gap-6">
        {railStarters && (
          <aside ref={railRef} className="glass-panel p-4 h-fit order-2 lg:order-1 lg:sticky lg:top-24 lg:self-start lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto">
            {isNarrow ? (
              <Disclosure variant="inline" summary={railSummary} open={startHereOpen} onOpenChange={setStartHereOpen}>{railStarters}</Disclosure>
            ) : (
              <>
                <PanelTitle className="mb-3 px-1">Start here</PanelTitle>
                {railStarters}
              </>
            )}
          </aside>
        )}

        <div ref={threadRef} className="glass-panel flex flex-col order-1 lg:order-2 md:min-h-[600px]">
          {!conversation ? (
            isPhone && hasData ? (
              <div
                key="greeting"
                className="space-y-2 p-3"
                onFocus={() => { starterHadFocus.current = true; }}
                onBlur={() => { starterHadFocus.current = false; }}
              >
                {/* Said to a screen reader only: on a small phone the line cost
                    the last starter its place above the composer, and the
                    starters and the "Ask a question" box say it themselves. */}
                <p className="sr-only">Start with one of these, or ask your own below.</p>
                <div className="flex flex-col gap-1.5">
                  {firstStarters.map((item) => (
                    <button
                      key={item.question}
                      type="button"
                      data-starter=""
                      onClick={() => askQuick(item.question)}
                      className="flex min-h-[44px] w-full items-center rounded-xl border border-border px-3 py-2 text-left text-sm text-foreground outline-none transition-colors hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring/50"
                    >
                      {item.question}
                    </button>
                  ))}
                </div>
                {moreStarterGroups.length > 0 && (
                  <Disclosure variant="inline" summary="More questions">
                    {renderStarters(moreStarterGroups)}
                  </Disclosure>
                )}
              </div>
            ) : (
              <div key="greeting" className="mt-auto flex flex-col items-center gap-2 px-4 pt-4 md:px-8 md:pt-8">
                {!hasData ? (
                  <EmptyStateV2
                    icon={MessageSquareText}
                    title="Import data to get started"
                    description="The assistant answers from your requisitions, candidates and events. Import your data to unlock it."
                  />
                ) : (
                  // An invitation, not an empty state: the title is the line.
                  // That answers come from your data and every number opens
                  // its rows is in the page's help (ASSISTANT_CANVAS_HELP).
                  <EmptyStateV2
                    icon={MessageSquareText}
                    title="Ask anything about your recruiting data"
                  />
                )}
              </div>
            )
          ) : (
            <div key="thread" className="flex-1 space-y-6 p-4">
                {carried && carriedTurns.length > 0 && (
                  <section
                    aria-label={`Continuing from ${carried.label}`}
                    className="space-y-4 rounded-xl border border-border/70 bg-muted/20 p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <TinyLabel>Continuing from {carried.label}</TinyLabel>
                      <Button variant="ghost" size="sm" onClick={clearCarried}>Clear</Button>
                    </div>
                    {carriedTurns.map((turn) => (
                      <article
                        key={turn.id}
                        ref={(element) => { turnRefs.current.set(turn.id, element); }}
                        className="space-y-3 border-t border-border/50 pt-4 first-of-type:border-t-0 first-of-type:pt-0"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <LaneBadge turn={turn} />
                          <p className="text-sm font-medium text-foreground">{turn.question}</p>
                        </div>
                        {turn.answer && (
                          <AnswerBlocks
                            answer={turn.answer}
                            onOpenTab={openTab}
                            onAsk={askQuick}
                            ownerNames={namesFor(turn, ownerNames)}
                            sourceTarget={sourceTargetFor(turn)}
                            evidence={evidenceFor(turn)}
                          />
                        )}
                      </article>
                    ))}
                  </section>
                )}

                {thread.map((turn) => (
                  <TurnView
                    key={turn.id}
                    turn={turn}
                    phrase={phraseFor(turn.lane)}
                    onMount={(element) => turnRefs.current.set(turn.id, element)}
                    onOpenTab={openTab}
                    onAsk={askQuick}
                    onRetry={() => regenerate(turn.id)}
                    ownerNames={namesFor(turn, ownerNames)}
                    evidence={evidenceFor(turn)}
                  />
                ))}
            </div>
          )}

          {/* One composer in one place, so the first question does not remount
              it (the Dig deeper switch and focus survive). On a wide screen it
              sits under the greeting before a thread, centred by the auto
              margins, and docks to the foot of the column after. On a phone it
              is docked from the start, on the tab bar or the keyboard. */}
          <div
            key="composer"
            ref={composerHost}
            className={dockClass}
            style={phoneDockStyle}
            onFocus={isPhone ? onComposerFocus : undefined}
            onBlur={isPhone ? onComposerBlur : undefined}
            data-tucked={dockTucked || undefined}
            {...(dockTucked ? { inert: '' } : {})}
          >
            <div className={!isPhone && !conversation ? 'mx-auto w-full max-w-2xl' : undefined}>{composer}</div>
          </div>
        </div>
      </div>

      {/* Room under the last answer for the docked composer, so it never
          covers the end of the thread. */}
      {isPhone && <div aria-hidden="true" style={{ height: dockHeight }} />}
    </div>
  );
}

/**
 * Which lane answered. Quick is the default; deep is the one that cost more;
 * "Built-in" is an answer no model wrote (AI off, or the model failed).
 */
function LaneBadge({ turn }: { turn: AssistantTurn }) {
  if (turn.status === 'done' && turn.answer?.used_fallback) return <Badge tone="neutral">Built-in</Badge>;
  return (
    <Badge tone={turn.lane === 'deep' ? 'accent' : 'neutral'}>{turn.lane === 'deep' ? 'Deep' : 'Quick'}</Badge>
  );
}

function TurnView({
  turn,
  phrase,
  onMount,
  onOpenTab,
  onAsk,
  onRetry,
  ownerNames,
  evidence,
}: {
  turn: AssistantTurn;
  phrase: string;
  onMount: (element: HTMLElement | null) => void;
  onOpenTab: (tab: string, params?: Record<string, string>) => void;
  onAsk: (question: string) => void;
  onRetry: () => void;
  ownerNames?: ReadonlyMap<string, string>;
  evidence: AssistantEvidence;
}) {
  return (
    /* The scroll margin clears the phone's sticky app bar when a new turn is
       scrolled to (the filter row stays folded on /ask); on a wide screen
       nothing sits above it. */
    <article ref={onMount} className="scroll-mt-20 space-y-3 md:scroll-mt-6">
      <div className="flex flex-wrap items-center gap-2">
        <LaneBadge turn={turn} />
        <p className="text-sm font-medium text-foreground">{turn.question}</p>
      </div>

      {turn.stale && turn.status === 'done' && (
        <p className="text-xs text-muted-foreground">
          The numbers have changed since this answer.{' '}
          <Button variant="link" size="sm" onClick={onRetry}>Ask again</Button>
        </p>
      )}

      {turn.status === 'pending' && <AnswerSkeleton phrase={phrase} />}

      {turn.status === 'error' && (
        <Notice
          tone="danger"
          action={<Button variant="secondary" size="sm" onClick={onRetry}>Retry</Button>}
        >
          {turn.error || 'The assistant could not finish this answer.'}
        </Notice>
      )}

      {turn.status === 'done' && turn.answer && (
        <AnswerBlocks
          answer={turn.answer}
          onOpenTab={onOpenTab}
          onAsk={onAsk}
          ownerNames={ownerNames}
          sourceTarget={sourceTargetFor(turn)}
          evidence={evidence}
        />
      )}
    </article>
  );
}

export default AssistantCanvas;
