/**
 * AssistantPanel — the PlatoVue Assistant in a drawer.
 *
 * One thread about the page you are on. The three page modes sit at the top as
 * a segmented control; under them the conversation, newest last; at the bottom
 * a box for a follow-up question and a switch that sends the next question to
 * the deep model instead of the quick one. "Open full canvas" is the same
 * thread, full width, at `/ask`.
 *
 * Every answer renders through `AnswerBlocks`, the same renderer the canvas
 * uses, so an answer read here and an answer read there are the same answer.
 *
 * The file keeps its old name and exports `SoWhatPanel` as an alias, so the
 * layout that mounts it keeps compiling while the surface is renamed.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Loader2, SendHorizontal, Sparkles } from 'lucide-react';

import { useAssistant } from '../../hooks/useSoWhat';
import { PanelTitle } from './HeadingsV2';
import { GlassDrawer, IconButton } from '../common';
import { useRetainedOverlayValue } from '../common/overlay/useRetainedOverlayValue';
import { Badge, Button, Chip, Input, Notice, Segmented } from '../common/controls';
import { AnswerBlocks, shortModelName, thinkingPhrases } from './assistant';
import { handOffQuestion } from './assistant/assistantHandoff';
import {
  ASSISTANT_MODE_LABELS,
  ASSISTANT_PAGE_MODES,
  type AssistantPageMode,
} from '../../types/soWhatTypes';
import type { AssistantLane, AssistantTurn } from '../../types/assistantTypes';

// ─────────────────────────────────────────────────────────────
// Pieces
// ─────────────────────────────────────────────────────────────

function LoadingSkeleton({ lane, model }: { lane: AssistantLane; model: string | null }) {
  const phrases = useMemo(() => thinkingPhrases(lane, model), [lane, model]);
  const [index, setIndex] = useState(0);

  useEffect(() => {
    setIndex(0);
    if (phrases.length < 2) return;
    const timer = setInterval(() => setIndex((prev) => (prev + 1) % phrases.length), 2000);
    return () => clearInterval(timer);
  }, [phrases.length]);

  return (
    <div className="space-y-3" role="status">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="w-4 h-4 animate-spin" />
        <span>{phrases[index]}</span>
      </div>
      {[1, 2, 3].map((row) => (
        <div key={row} className="rounded-lg border border-border bg-muted/30 p-3 space-y-2 animate-pulse">
          <div className="h-3 bg-muted rounded w-1/3" />
          <div className="h-4 bg-muted rounded w-3/4" />
          <div className="h-3 bg-muted rounded w-full" />
        </div>
      ))}
    </div>
  );
}

function UnsupportedPageState() {
  return (
    <div className="flex flex-col items-center justify-center p-8 text-center">
      <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center mb-3">
        <Sparkles className="w-5 h-5 text-muted-foreground" />
      </div>
      <PanelTitle className="font-medium mb-1">Not available here</PanelTitle>
      <p className="text-xs text-muted-foreground max-w-[240px]">
        Open a page with metrics to ask about what you are looking at.
      </p>
    </div>
  );
}

function turnQuestion(turn: AssistantTurn): string {
  if (turn.mode === 'question') return turn.question;
  return ASSISTANT_MODE_LABELS[turn.mode as AssistantPageMode] ?? turn.question;
}

// ─────────────────────────────────────────────────────────────
// Panel
// ─────────────────────────────────────────────────────────────

export interface AssistantPanelProps {
  /** Sends the user to AI Settings from the no-key state. */
  onNavigateToSettings?: () => void;
  /** Opens the tab a link block points at. The drawer closes first. */
  onOpenTab?: (tab: string, params?: Record<string, string>) => void;
}

export function AssistantPanel({ onNavigateToSettings, onOpenTab }: AssistantPanelProps) {
  const assistant = useAssistant();
  const navigate = useNavigate();
  const endRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState('');
  const [digDeeper, setDigDeeper] = useState(false);

  const isOpen = assistant.panelState === 'open';
  const snapshot = useRetainedOverlayValue(isOpen ? assistant : null);
  const thread = snapshot?.thread ?? [];
  const turnCount = thread.length;
  const lastTurn = thread[turnCount - 1];

  // The newest turn is the one the user is waiting on.
  useEffect(() => {
    if (!isOpen) return;
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [isOpen, turnCount]);

  const { close, ask, regenerate, runMode } = assistant;

  const handleOpenTab = useCallback((tab: string, params?: Record<string, string>) => {
    close();
    onOpenTab?.(tab, params);
  }, [close, onOpenTab]);

  // Without a model, a typed question has no answer on a page: the guided
  // answers are the workspace intents, which only the canvas can reach. So
  // the question goes there, and the page's conversation goes with it.
  const guidedOnPage = !assistant.hasKey && assistant.scope?.kind === 'page';
  const handleSubmit = useCallback((event: React.SyntheticEvent) => {
    event.preventDefault();
    const question = draft.trim();
    if (!question) return;
    const lane = digDeeper ? 'deep' : 'quick';
    setDraft('');
    if (guidedOnPage) {
      handOffQuestion(question, lane);
      close();
      navigate('/ask');
      return;
    }
    ask(question, lane);
  }, [ask, close, digDeeper, draft, guidedOnPage, navigate]);

  // Enter sends. The handler prevents the default, which also prevents the
  // browser's own implicit submit, so the question is asked exactly once.
  const handleKeyDown = useCallback((event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    handleSubmit(event);
  }, [handleSubmit]);

  const openCanvas = useCallback(() => {
    close();
    navigate('/ask');
  }, [close, navigate]);

  if (!snapshot) return null;

  // The take on screen is the selected one. Before any take has run nothing
  // is selected: a highlighted "Quick take" over "Pick a take" read as a
  // choice already made that had not happened.
  const activePageMode: AssistantPageMode | null =
    ASSISTANT_PAGE_MODES.includes(snapshot.activeMode as AssistantPageMode)
      ? (snapshot.activeMode as AssistantPageMode)
      : ASSISTANT_PAGE_MODES.includes(lastTurn?.mode as AssistantPageMode)
        ? (lastTurn?.mode as AssistantPageMode)
        : null;

  const deepName = shortModelName(snapshot.deepModel);
  // Without a key the built-in fact pack still answers (guided mode), the
  // same as the canvas; the drawer says so instead of turning into a setup page.
  const usable = snapshot.hasScope;

  return (
    <GlassDrawer
      open={isOpen}
      title="Explain this page"
      subtitle={snapshot.pageLabel ?? 'Workspace'}
      description="What this page shows, and what to do about it. Ask to go deeper."
      onClose={close}
      size="lg"
      footer={usable ? (
        <form onSubmit={handleSubmit} className="w-full space-y-2">
          <div className="flex items-center gap-2">
            <Input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={guidedOnPage ? 'Ask a question…' : 'Ask a follow-up…'}
              aria-label="Ask a follow-up"
              aria-describedby={guidedOnPage ? 'assistant-guided-hint' : undefined}
              enterKeyHint="send"
            />
            <IconButton type="submit" aria-label="Send question" disabled={!draft.trim()}>
              <SendHorizontal className="w-5 h-5" />
            </IconButton>
          </div>
          {/* One row under the input: the lane switch (only when there is a
              model to switch to) and the way to the full canvas. */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            {snapshot.hasKey ? (
              <Chip onClick={() => setDigDeeper((v) => !v)} selected={digDeeper}>
                {deepName ? `Dig deeper · ${deepName}` : 'Dig deeper'}
              </Chip>
            ) : guidedOnPage ? (
              <p id="assistant-guided-hint" className="min-w-0 flex-1 text-xs text-muted-foreground">
                With AI off, a typed question is answered on the full canvas.
              </p>
            ) : <span />}
            <Button variant="link" onClick={openCanvas}>Open full canvas</Button>
          </div>
        </form>
      ) : undefined}
    >
      <div className="space-y-4">
        {!snapshot.hasScope && <UnsupportedPageState />}

        {snapshot.hasScope && !snapshot.hasKey && (
          // One quiet line, said once for the whole conversation; each answer
          // carries a "Built-in" badge instead of repeating it.
          <p role="status" className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span>AI is off, so answers come from this page's own numbers.</span>
            {onNavigateToSettings && (
              <Button variant="link" size="sm" onClick={() => { close(); onNavigateToSettings(); }}>Add a key</Button>
            )}
          </p>
        )}

        {usable && (
          <>
            <Segmented
              fill
              ariaLabel="Analysis mode"
              value={(activePageMode ?? '') as AssistantPageMode}
              onChange={runMode}
              options={ASSISTANT_PAGE_MODES.map((mode) => ({ value: mode, label: ASSISTANT_MODE_LABELS[mode] }))}
            />

            {turnCount === 0 && (
              <p className="text-sm text-muted-foreground">
                Pick a take above, or ask anything about this page.
              </p>
            )}

            {thread.map((turn) => (
              <article key={turn.id} className="space-y-3 border-t border-border/50 pt-4 first-of-type:border-t-0 first-of-type:pt-0">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm text-muted-foreground">{turnQuestion(turn)}</p>
                  {/* "Built-in" when no model wrote it: the notice above says why, once. */}
                  {turn.status === 'done' && turn.answer?.used_fallback ? (
                    <Badge tone="neutral">Built-in</Badge>
                  ) : (
                    <Badge tone={turn.lane === 'deep' ? 'accent' : 'neutral'}>
                      {turn.lane === 'deep' ? 'Deep' : 'Quick'}
                    </Badge>
                  )}
                </div>

                {turn.stale && turn.status === 'done' && (
                  <p className="text-xs text-muted-foreground">
                    The numbers have changed since this answer.{' '}
                    <Button variant="link" size="sm" onClick={() => regenerate(turn.id)}>Ask again</Button>
                  </p>
                )}

                {turn.status === 'pending' && (
                  <LoadingSkeleton
                    lane={turn.lane}
                    model={turn.lane === 'deep' ? snapshot.deepModel : snapshot.quickModel}
                  />
                )}

                {turn.status === 'error' && (
                  <Notice
                    tone="danger"
                    icon={AlertTriangle}
                    action={<Button variant="secondary" size="sm" onClick={() => regenerate(turn.id)}>Retry</Button>}
                  >
                    {turn.error ?? 'The assistant could not finish this answer.'}
                  </Notice>
                )}

                {turn.status === 'done' && turn.answer && (
                  <AnswerBlocks
                    compact
                    answer={turn.answer}
                    onOpenTab={handleOpenTab}
                    onAsk={(question) => ask(question)}
                    evidence={assistant.evidenceFor(turn)}
                  />
                )}
              </article>
            ))}
          </>
        )}

        <div ref={endRef} />
      </div>
    </GlassDrawer>
  );
}

/** The name the layout still imports. */
export const SoWhatPanel = AssistantPanel;

export default AssistantPanel;
