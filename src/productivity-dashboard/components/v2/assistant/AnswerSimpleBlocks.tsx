/**
 * The three prose-shaped blocks: callout, actions, links.
 *
 * A callout is the one sentence that must not be scrolled past, so it is a
 * `Notice` — the app's one status row — and its tone tints the accent only.
 *
 * An action answers "why now?": a title, who owns it, by when, and the reason.
 * The timeframe is the doctrine's Immediate / Near / Strategic, or whatever
 * plain phrase the model used.
 *
 * Links are the drill-down. A number in an answer opens the tab it came from
 * here, rather than every tile pretending to be a button.
 */

import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { ResolvedBlock } from '../../../types/assistantTypes';
import { Button, Notice } from '../../common/controls';
import { LabelTitle } from '../HeadingsV2';
import { AnswerMarkdown, renderInlineMarkdown } from './AnswerMarkdown';
import { BLOCK_CARD } from './answerFormat';

export type ResolvedCalloutBlock = Extract<ResolvedBlock, { type: 'callout' }>;
export type ResolvedActionsBlock = Extract<ResolvedBlock, { type: 'actions' }>;
export type ResolvedLinksBlock = Extract<ResolvedBlock, { type: 'links' }>;

export function AnswerCallout({
  block,
  onCite,
}: {
  block: ResolvedCalloutBlock;
  onCite: (ref: string) => void;
}) {
  return (
    <Notice tone={block.tone} title={block.title}>
      <AnswerMarkdown text={block.text} onCite={onCite} />
    </Notice>
  );
}

export function AnswerActions({
  block,
  onCite,
}: {
  block: ResolvedActionsBlock;
  onCite: (ref: string) => void;
}) {
  return (
    <section className={BLOCK_CARD} aria-label={block.title || 'What to do'}>
      <LabelTitle className="mb-3 pb-2 border-b border-border/50">{block.title || 'What to do'}</LabelTitle>
      <ol className="list-decimal space-y-3 pl-5">
        {block.items.map((item, index) => (
          <li key={index} className="text-sm text-foreground">
            <span className="text-sm font-medium text-foreground">{item.title}</span>
            <div className="text-xs text-muted-foreground">
              {item.owner} · {item.when}
            </div>
            <p className="mt-1 text-sm text-muted-foreground">{renderInlineMarkdown(item.why, onCite)}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function AnswerLinks({
  block,
  onOpenTab,
}: {
  block: ResolvedLinksBlock;
  onOpenTab: (tab: string, params?: Record<string, string>) => void;
}) {
  return (
    <section className={BLOCK_CARD} aria-label="Where to look">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {block.items.map((item, index) => (
          <Button
            key={`${item.tab}-${index}`}
            variant="link"
            onClick={() => onOpenTab(item.tab, item.params)}
          >
            {item.label}
            <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Button>
        ))}
      </div>
    </section>
  );
}
