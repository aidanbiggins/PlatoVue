/**
 * AnswerBlocks — how a PlatoVue Assistant answer reaches the screen.
 *
 * The rule behind the whole surface is THE MODEL POINTS, THE APP PLOTS. By the
 * time an answer gets here the validator has resolved every key path against
 * the fact pack, so nothing in this file invents, derives or rounds a metric
 * into existence: it lays out numbers the pack already held.
 *
 * One renderer serves both surfaces. In the drawer (`compact`) the headline is
 * a `PanelTitle`, one step under the drawer's own header; on the `/ask` canvas
 * it is a `SectionTitle`. Everything below is identical, because an answer the
 * user opened full-width must not be a different answer.
 *
 * Order, top to bottom: why a model did not write this (only when that is
 * news — "AI is off" is said once by the surface, not on every turn), the
 * headline, the blocks in the order the model chose, the sources, the
 * follow-up questions, the cost footer, and last the note about anything the
 * validator dropped.
 *
 * A citation marker belongs to this answer's Sources list, so the renderer
 * handles it itself: the marker scrolls to its source and rings it for a beat.
 * A source opens the page its number lives on when the surface says where
 * that is (`sourceTarget`); otherwise it is a plain line, not a dead button.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { AssistantAnswer, CitationRef, ResolvedBlock } from '../../../types/assistantTypes';
import { Button, Disclosure, Notice } from '../../common/controls';
import { PanelTitle, SectionTitle, TinyLabel } from '../HeadingsV2';
import { AnswerMarkdown } from './AnswerMarkdown';
import { AnswerMetrics } from './AnswerMetrics';
import { AnswerTable } from './AnswerTable';
import { AnswerChart } from './AnswerChart';
import { AnswerActions, AnswerCallout, AnswerLinks } from './AnswerSimpleBlocks';
import { BLOCK_CARD, formatUsage, humanizeId } from './answerFormat';
import { restoreOwnerNames } from '../../../services/assistantOwnerNames';
import type { AssistantEvidence } from '../../../services/assistantEvidence';
import { NO_KEY_REASON } from '../../../services/assistantService';

/** Where a source opens: a tab the layout knows, with its params. */
export interface SourceTarget {
  tab: string;
  params?: Record<string, string>;
}

export interface AnswerBlocksProps {
  answer: AssistantAnswer;
  /** Opens the tab a link block (or a source) points at. */
  onOpenTab: (tab: string, params?: Record<string, string>) => void;
  /** Told when a citation marker is opened, with "[2]". The renderer shows the source itself. */
  onCite?: (ref: string) => void;
  /** Asks a suggested follow-up in the same thread. */
  onAsk: (question: string) => void;
  /** Drawer face: tighter headline and grid. Default is the canvas face. */
  compact?: boolean;
  /**
   * Pack label → person's name ("Manager 342" → the hiring manager). Given
   * only for answers built from the workspace pack; see assistantOwnerNames.
   */
  ownerNames?: ReadonlyMap<string, string>;
  /** The page a source's number lives on, or null when there is none to open. */
  sourceTarget?: (citation: CitationRef) => SourceTarget | null;
  /**
   * What opens the rows behind the numbers in the metric, table and chart
   * blocks (the assistant's `evidenceFor(turn)`). Without it those numbers are
   * plain text that says no rows are available here.
   */
  evidence?: AssistantEvidence;
}

/** How long a source keeps its ring after its marker is opened. */
const SOURCE_RING_MS = 1200;
/** Sources shown before "Show all": a twelve-month answer cites every month. */
const SOURCES_SHOWN = 4;

function OneBlock({
  block,
  onOpenTab,
  onCite,
  compact,
  evidence,
}: {
  block: ResolvedBlock;
  onOpenTab: AnswerBlocksProps['onOpenTab'];
  onCite: (ref: string) => void;
  compact: boolean;
  evidence?: AssistantEvidence;
}) {
  switch (block.type) {
    case 'markdown':
      return (
        <div className={BLOCK_CARD}>
          <AnswerMarkdown text={block.text} onCite={onCite} />
        </div>
      );
    case 'metrics':
      return <AnswerMetrics block={block} compact={compact} evidence={evidence} />;
    case 'table':
      return <AnswerTable block={block} evidence={evidence} />;
    case 'chart':
      return <AnswerChart block={block} evidence={evidence} />;
    case 'callout':
      return <AnswerCallout block={block} onCite={onCite} />;
    case 'actions':
      return <AnswerActions block={block} onCite={onCite} />;
    case 'links':
      return <AnswerLinks block={block} onOpenTab={onOpenTab} />;
    default:
      return null;
  }
}

/** A cited value on its source line: 0.9027777 reads as 0.9, 1234567 as 1,234,567. */
function citationValueText(value: string | number): string {
  if (typeof value === 'number') return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value);
  return humanizeId(value);
}

/** The footnote number, the same pill the marker in the prose wears. */
function SourceNumber({ citationRef }: { citationRef: string }) {
  return (
    <span className="mt-0.5 shrink-0 rounded-full bg-primary/10 px-1.5 text-xs font-semibold leading-5 tabular-nums text-primary">
      {citationRef.replace(/[[\]]/g, '')}
    </span>
  );
}

export function AnswerBlocks({
  answer: raw,
  onOpenTab,
  onCite,
  onAsk,
  compact = false,
  ownerNames,
  sourceTarget,
  evidence,
}: AnswerBlocksProps) {
  const answer = useMemo(() => (ownerNames ? restoreOwnerNames(raw, ownerNames) : raw), [raw, ownerNames]);
  const Headline = compact ? PanelTitle : SectionTitle;
  const dropped = answer.dropped.length;
  const root = useRef<HTMLDivElement>(null);

  const [showAllSources, setShowAllSources] = useState(false);
  const [ringed, setRinged] = useState<{ ref: string; at: number } | null>(null);
  const citations = answer.citations;
  const shownSources = showAllSources ? citations : citations.slice(0, SOURCES_SHOWN);

  // A marker in the prose: unfold the list if its source is folded away, then
  // bring that source into view, focused and ringed.
  const revealSource = useCallback((ref: string) => {
    onCite?.(ref);
    const index = citations.findIndex((citation) => citation.ref === ref);
    if (index < 0) return;
    if (index >= SOURCES_SHOWN) setShowAllSources(true);
    setRinged({ ref, at: Date.now() });
  }, [citations, onCite]);

  useEffect(() => {
    if (!ringed) return undefined;
    const row = Array.from(root.current?.querySelectorAll<HTMLElement>('[data-source-ref]') ?? [])
      .find((element) => element.dataset.sourceRef === ringed.ref);
    if (row) {
      // Centre, not "nearest": nearest stops the row at the viewport's edge,
      // which is exactly where the docked composer and the tab bar sit, so the
      // ringed (and focused) source landed underneath them.
      row.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      (row.querySelector<HTMLElement>('button') ?? row).focus({ preventScroll: true });
    }
    const timer = setTimeout(() => setRinged(null), SOURCE_RING_MS);
    return () => clearTimeout(timer);
  }, [ringed]);

  // "AI is off" is the surface's to say, once; a turn repeats only a reason
  // that is news about this answer (the model failed, the payload held PII).
  const fallbackNews = answer.used_fallback && answer.fallback_reason !== NO_KEY_REASON;

  return (
    <div ref={root} className="space-y-4">
      {fallbackNews && (
        <Notice tone="warning" role="status" compact>
          <span className="text-sm font-medium text-foreground">Built-in answer.</span>{' '}
          {answer.fallback_reason || 'The model did not answer, so this comes from the built-in fact pack.'}
        </Notice>
      )}

      <Headline>{answer.headline}</Headline>

      {answer.blocks.map((block, index) => (
        <OneBlock
          key={`${block.type}-${index}`}
          block={block}
          onOpenTab={onOpenTab}
          onCite={revealSource}
          compact={compact}
          evidence={evidence}
        />
      ))}

      {citations.length > 0 && (
        <section aria-label="Sources">
          <TinyLabel className="mb-2">Sources</TinyLabel>
          <ul className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/70">
            {shownSources.map((citation) => {
              const target = sourceTarget?.(citation) ?? null;
              const label = humanizeId(citation.label);
              const hasValue = citation.value !== null && citation.value !== '';
              const value = hasValue ? citationValueText(citation.value as string | number) : null;
              const face = (
                <>
                  <SourceNumber citationRef={citation.ref} />
                  <span className="min-w-0 flex-1 text-left text-sm text-foreground [overflow-wrap:anywhere]">{label}</span>
                  {value !== null && <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{value}</span>}
                  {target && <ArrowUpRight className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
                </>
              );
              const isRinged = ringed?.ref === citation.ref;
              return (
                <li
                  key={citation.ref}
                  data-source-ref={citation.ref}
                  tabIndex={target ? undefined : -1}
                  className={`outline-none transition-shadow ${isRinged ? 'ring-2 ring-inset ring-ring' : ''}`}
                >
                  {target ? (
                    <button
                      type="button"
                      onClick={() => onOpenTab(target.tab, target.params)}
                      aria-label={`${citation.ref} ${label}${value !== null ? ` · ${value}` : ''}. Open the page it comes from`}
                      className="flex min-h-[44px] w-full items-start gap-3 px-3 py-2.5 text-left outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50"
                    >
                      {face}
                    </button>
                  ) : (
                    <div className="flex min-h-[44px] items-start gap-3 px-3 py-2.5">{face}</div>
                  )}
                </li>
              );
            })}
          </ul>
          {citations.length > SOURCES_SHOWN && (
            <Button variant="link" size="sm" className="mt-1" onClick={() => setShowAllSources((value) => !value)}>
              {showAllSources ? 'Show fewer sources' : `Show all ${citations.length} sources`}
            </Button>
          )}
        </section>
      )}

      {answer.suggested_questions.length > 0 && (
        <section aria-label="Ask next">
          <TinyLabel className="mb-2">Ask next</TinyLabel>
          <div className="flex flex-wrap gap-2">
            {answer.suggested_questions.map((question) => (
              <button
                key={question}
                type="button"
                onClick={() => onAsk(question)}
                className="inline-flex min-h-[44px] max-w-full items-center rounded-full border border-border px-4 py-2 text-left text-sm text-foreground outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <span className="min-w-0">{question}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {answer.usage && (
        <p className="text-xs text-muted-foreground">
          {/* Each segment stays whole on a phone: "7.8 s" must not break across lines. */}
          {formatUsage(answer.usage).split(' · ').map((segment, index) => (
            <React.Fragment key={index}>
              {index > 0 && ' · '}
              <span className="whitespace-nowrap">{segment}</span>
            </React.Fragment>
          ))}
        </p>
      )}

      {dropped > 0 && (
        <Notice tone="neutral" compact>
          <span>
            {dropped} {dropped === 1 ? 'part' : 'parts'} of the answer {dropped === 1 ? 'was' : 'were'} left out
            because {dropped === 1 ? 'it' : 'they'} pointed at data this page does not have.
          </span>
          <Disclosure variant="inline" size="sm" summary="What was left out">
            <ul className="space-y-1">
              {answer.dropped.map((item, index) => (
                <li key={`${item.type}-${index}`} className="text-xs text-muted-foreground">
                  {item.type}: {item.reason}
                </li>
              ))}
            </ul>
          </Disclosure>
        </Notice>
      )}
    </div>
  );
}

export default AnswerBlocks;
