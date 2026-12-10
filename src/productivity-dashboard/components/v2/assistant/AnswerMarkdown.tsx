/**
 * The prose half of an answer.
 *
 * The model writes markdown with `[N]` citation markers, and every marker is
 * backed by a fact-pack key path the validator checked. So a marker is not
 * decoration: it is a control that opens the source it points at. This is the
 * one renderer the drawer and the `/ask` canvas share, so the two cannot drift
 * apart on what a `[N]` does.
 *
 * It reads the small markdown the intents and the model actually write:
 * `##`/`###` headings, paragraphs, `**bold**`, `_emphasis_`, bulleted and
 * numbered lists with one level of nesting (and an indented line under an
 * item as that item's second line), and citations.
 *
 * Tables are not drawn here. A table in an answer is a `table` block with
 * real rows behind it, and the deterministic answers arrive with theirs
 * already split out (assistantService). A pipe row that still slips through
 * is read out as one line per row, so the reader never sees raw `|` runs.
 */

import React from 'react';
import { PanelTitle, LabelTitle } from '../HeadingsV2';
import { humanizeStageIds } from './answerFormat';

export interface AnswerMarkdownProps {
  text: string;
  /** Called with the marker as written ("[2]") when the reader opens it. */
  onCite: (ref: string) => void;
  className?: string;
}

/**
 * A citation marker. The number reads small, as a footnote should, but the
 * button is a full 44px square pulled back into the line by negative margins:
 * a thumb can hit it, and the line spacing does not change.
 */
export function CitationMarker({ marker, onCite }: { marker: string; onCite: (ref: string) => void }) {
  const number = marker.replace(/[[\]]/g, '');
  return (
    <button
      type="button"
      onClick={() => onCite(marker)}
      aria-label={`Open source ${marker}`}
      data-cite-marker={marker}
      className="group relative -mx-3 -my-3 inline-flex min-h-[44px] min-w-[44px] items-center justify-center align-middle outline-none focus-visible:outline-none"
    >
      <span className="rounded-full bg-primary/10 px-1.5 text-xs font-semibold leading-5 tabular-nums text-primary transition-colors group-hover:bg-primary/20 group-focus-visible:ring-2 group-focus-visible:ring-ring/50">
        {number}
      </span>
    </button>
  );
}

const INLINE_TOKEN = /\*\*[^*]+\*\*|\[\d+\]|_[^_\n]+?_/g;
const EMPHASIS_BEFORE = /[\s(]/;
const EMPHASIS_AFTER = /[\s.,;:!?)]/;

/** Bold, emphasis and citation markers inside one line. */
export function renderInlineMarkdown(text: string, onCite: (ref: string) => void): React.ReactNode {
  const out: React.ReactNode[] = [];
  let plain = '';
  let cursor = 0;
  const flush = () => {
    if (plain) out.push(<React.Fragment key={out.length}>{humanizeStageIds(plain)}</React.Fragment>);
    plain = '';
  };
  for (const match of text.matchAll(INLINE_TOKEN)) {
    const token = match[0];
    const at = match.index ?? 0;
    plain += text.slice(cursor, at);
    cursor = at + token.length;
    if (token.startsWith('**')) {
      flush();
      out.push(<strong key={out.length} className="font-semibold">{renderInlineMarkdown(token.slice(2, -2), onCite)}</strong>);
    } else if (token.startsWith('[')) {
      flush();
      out.push(<CitationMarker key={out.length} marker={token} onCite={onCite} />);
    } else {
      // `_x_` is emphasis only on word edges, so a snake_case word that
      // reaches prose (a key path, an id) keeps its underscores.
      const before = at === 0 ? ' ' : text[at - 1];
      const after = cursor >= text.length ? ' ' : text[cursor];
      if (EMPHASIS_BEFORE.test(before) && EMPHASIS_AFTER.test(after)) {
        flush();
        out.push(<em key={out.length} className="italic">{token.slice(1, -1)}</em>);
      } else {
        plain += token;
      }
    }
  }
  plain += text.slice(cursor);
  flush();
  return out;
}

// ─────────────────────────────────────────────────────────────
// Block structure
// ─────────────────────────────────────────────────────────────

interface ListItem {
  text: string;
  /** Indented lines under the item that are not list items themselves. */
  more: string[];
  children: ListNode | null;
}

interface ListNode {
  ordered: boolean;
  /** The number the first item carried, so "3." stays 3. */
  start: number;
  items: ListItem[];
}

type Node =
  | { kind: 'h2' | 'h3' | 'p'; text: string }
  | { kind: 'gap' }
  | { kind: 'list'; list: ListNode }
  | { kind: 'rows'; header: string[] | null; rows: string[][] };

const LIST_LINE = /^(\s*)([-*]|\d+\.)\s+(.*)$/;
const PIPE_LINE = /^\s*\|.*\|\s*$/;
const PIPE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

/** The cells of a `| a | b |` row, trimmed, outer pipes dropped. */
export function pipeCells(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((cell) => cell.trim());
}

/** Turn the text into headings, paragraphs, lists and leftover pipe rows. */
export function parseAnswerMarkdown(text: string): Node[] {
  const lines = text.split('\n');
  const nodes: Node[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    if (!line.trim()) {
      if (nodes.length > 0 && nodes[nodes.length - 1].kind !== 'gap') nodes.push({ kind: 'gap' });
      i += 1;
      continue;
    }
    if (line.startsWith('### ')) { nodes.push({ kind: 'h3', text: line.slice(4) }); i += 1; continue; }
    if (line.startsWith('## ')) { nodes.push({ kind: 'h2', text: line.slice(3) }); i += 1; continue; }
    if (line.startsWith('# ')) { nodes.push({ kind: 'h2', text: line.slice(2) }); i += 1; continue; }

    if (PIPE_LINE.test(line)) {
      const block: string[] = [];
      while (i < lines.length && (PIPE_LINE.test(lines[i]) || PIPE_SEPARATOR.test(lines[i]))) {
        block.push(lines[i]);
        i += 1;
      }
      const separatorAt = block.findIndex((row) => PIPE_SEPARATOR.test(row));
      const header = separatorAt === 1 ? pipeCells(block[0]) : null;
      const rows = block
        .filter((row, index) => !PIPE_SEPARATOR.test(row) && !(header && index === 0))
        .map(pipeCells);
      nodes.push({ kind: 'rows', header, rows });
      continue;
    }

    const first = line.match(LIST_LINE);
    if (first) {
      const baseIndent = first[1].length;
      const list: ListNode = { ordered: /\d/.test(first[2]), start: parseInt(first[2], 10) || 1, items: [] };
      while (i < lines.length) {
        const current = lines[i];
        if (!current.trim()) break;
        const match = current.match(LIST_LINE);
        const indent = (current.match(/^\s*/)?.[0].length) ?? 0;
        const last = list.items[list.items.length - 1];
        if (match && indent <= baseIndent) {
          list.items.push({ text: match[3], more: [], children: null });
        } else if (match && last) {
          // One level of nesting: everything deeper sits under the last item.
          const ordered = /\d/.test(match[2]);
          if (!last.children || last.children.ordered !== ordered) {
            last.children = { ordered, start: parseInt(match[2], 10) || 1, items: [] };
          }
          last.children.items.push({ text: match[3], more: [], children: null });
        } else if (!match && indent > baseIndent && last) {
          // An indented plain line is the item's second line.
          const target = last.children?.items[last.children.items.length - 1] ?? last;
          target.more.push(current.trim());
        } else {
          break;
        }
        i += 1;
      }
      nodes.push({ kind: 'list', list });
      continue;
    }

    nodes.push({ kind: 'p', text: line });
    i += 1;
  }
  return nodes;
}

function ListView({ list, onCite, nested = false }: { list: ListNode; onCite: (ref: string) => void; nested?: boolean }) {
  const ListTag = list.ordered ? 'ol' : 'ul';
  return (
    <ListTag
      start={list.ordered && list.start !== 1 ? list.start : undefined}
      className={`${list.ordered ? 'list-decimal' : 'list-disc'} ${nested ? 'mt-1 space-y-1' : 'mb-2 space-y-1.5'} pl-5 text-sm text-foreground marker:text-muted-foreground`}
    >
      {list.items.map((item, index) => (
        <li key={index} className="pl-0.5 leading-relaxed">
          {renderInlineMarkdown(item.text, onCite)}
          {item.more.map((line, moreIndex) => (
            <span key={moreIndex} className="block text-muted-foreground">{renderInlineMarkdown(line, onCite)}</span>
          ))}
          {item.children && <ListView list={item.children} onCite={onCite} nested />}
        </li>
      ))}
    </ListTag>
  );
}

export function AnswerMarkdown({ text, onCite, className }: AnswerMarkdownProps) {
  const nodes = parseAnswerMarkdown(text);
  return (
    <div className={className}>
      {nodes.map((node, index) => {
        switch (node.kind) {
          case 'h3':
            return (
              <LabelTitle key={index} className="mt-3 mb-1">
                {renderInlineMarkdown(node.text, onCite)}
              </LabelTitle>
            );
          case 'h2':
            return (
              <PanelTitle key={index} className="mt-3 mb-2">
                {renderInlineMarkdown(node.text, onCite)}
              </PanelTitle>
            );
          case 'gap':
            return <div key={index} className="h-2" />;
          case 'list':
            return <ListView key={index} list={node.list} onCite={onCite} />;
          case 'rows':
            // A pipe table that reached prose: one line per row, the header
            // as its caption, so nothing on screen is a bare `|`.
            return (
              <div key={index} className="mb-2 space-y-1 text-sm text-foreground">
                {node.header && (
                  <p className="text-xs text-muted-foreground">{node.header.filter(Boolean).join(' · ')}</p>
                )}
                {node.rows.map((cells, rowIndex) => (
                  <p key={rowIndex}>{renderInlineMarkdown(cells.filter(Boolean).join(' · '), onCite)}</p>
                ))}
              </div>
            );
          default:
            return (
              <p key={index} className="mb-2 text-sm leading-relaxed text-foreground">
                {renderInlineMarkdown(node.text, onCite)}
              </p>
            );
        }
      })}
    </div>
  );
}

export default AnswerMarkdown;
