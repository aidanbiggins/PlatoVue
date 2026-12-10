/**
 * The composer: one box with the question and its two controls.
 *
 * The box starts one line tall and grows with the question, up to 160px, then
 * scrolls. An empty composer costs one row of screen, which on a phone is the
 * difference between reading an answer and reading chrome.
 *
 * Enter: on a keyboard with a mouse beside it, Enter sends and Shift+Enter
 * writes a newline. On a touch keyboard the return key writes a newline, the
 * way every messaging app treats it, and the send button sends. A live
 * input-method composition never sends — a Japanese or Chinese keyboard
 * commits its candidate with Enter, and swallowing that key would post half a
 * word.
 *
 * "Dig deeper" is the lane switch, not a second button: the same question,
 * routed to the deep model, which it names so the user knows what the switch
 * costs them. From `md` up it is a labelled chip under the question; on a
 * phone it is an icon toggle beside send, so the whole composer is one row.
 * It stays pressed across turns so a research session does not have to
 * re-arm it every time.
 *
 * The box's border is the one focus cue: the field inside draws no ring of its
 * own, so focus does not paint a ring inside a ring.
 */

import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Send, Telescope } from 'lucide-react';
import type { AssistantLane } from '../../../types/assistantTypes';
import { Chip, IconButton, Textarea } from '../../common/controls';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { shortModelName } from './thinking';

export interface AssistantComposerProps {
  onSend: (question: string, lane: AssistantLane) => void;
  disabled?: boolean;
  pending?: boolean;
  placeholder?: string;
  /** The deep lane's model, named on the switch the way the drawer names it. */
  deepModel?: string | null;
  /** False with AI off: there is no model to dig deeper with, so no switch. */
  showLaneSwitch?: boolean;
}

/** The tallest the question grows before it scrolls. */
const MAX_HEIGHT_PX = 160;

/** A touch keyboard: no hover, a coarse pointer. Read once per keypress. */
function isTouchKeyboard(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(hover: none) and (pointer: coarse)').matches;
}

export function AssistantComposer({
  onSend,
  disabled = false,
  pending = false,
  placeholder,
  deepModel = null,
  showLaneSwitch = true,
}: AssistantComposerProps) {
  const [question, setQuestion] = useState('');
  const [deep, setDeep] = useState(false);
  const deepName = shortModelName(deepModel);
  const isPhone = useIsMobile(768);
  const field = useRef<HTMLTextAreaElement>(null);
  // Not the greeting's words again: it names what can be asked about. A phone
  // gets the short form, because a placeholder that wraps makes the empty box
  // three lines tall.
  const hint = placeholder ?? (isPhone ? 'Ask a question…' : 'Ask about a role, a stage, a recruiter or a hiring manager…');

  // Grow with the text: measured from the content, capped, then it scrolls.
  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = 'auto';
    if (element.scrollHeight > 0) element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT_PX)}px`;
  }, [question, isPhone]);

  const send = useCallback(() => {
    const trimmed = question.trim();
    if (!trimmed || disabled || pending) return;
    setQuestion('');
    onSend(trimmed, deep && showLaneSwitch ? 'deep' : 'quick');
    // On a phone the keyboard goes down with the question, so the answer
    // arrives on a screen with room to read it.
    if (isPhone) field.current?.blur();
  }, [question, disabled, pending, deep, showLaneSwitch, onSend, isPhone]);

  // A tap on a phone's buttons must not take focus from the field first: the
  // keyboard would start closing and move the buttons out from under the tap.
  const keepFocus = isPhone ? (event: React.MouseEvent) => event.preventDefault() : undefined;

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key !== 'Enter' || event.shiftKey) return;
      if (event.nativeEvent.isComposing) return;
      if (isTouchKeyboard()) return;
      event.preventDefault();
      send();
    },
    [send],
  );

  const sendButton = (
    <IconButton
      onClick={send}
      onMouseDown={keepFocus}
      disabled={disabled || pending || !question.trim()}
      aria-label="Send question"
      className="shrink-0 bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground disabled:opacity-40"
    >
      <Send className="w-5 h-5" aria-hidden="true" />
    </IconButton>
  );

  const textarea = (
    <Textarea
      ref={field}
      value={question}
      onChange={(event) => setQuestion(event.target.value)}
      onKeyDown={onKeyDown}
      rows={isPhone ? 1 : 2}
      disabled={disabled}
      aria-label="Ask a question"
      placeholder={hint}
      autoCapitalize="sentences"
      enterKeyHint="enter"
      className={`max-h-[160px] border-0 bg-transparent focus-visible:outline-none focus-visible:ring-0 ${isPhone ? 'min-h-[44px] flex-1 py-2.5' : 'min-h-[64px]'}`}
    />
  );

  if (isPhone) {
    return (
      <div className="flex items-end gap-0.5 rounded-xl border border-border bg-card p-0.5 transition-colors focus-within:border-primary">
        {textarea}
        {showLaneSwitch && <IconButton
          onClick={() => setDeep((value) => !value)}
          onMouseDown={keepFocus}
          disabled={disabled}
          aria-pressed={deep}
          aria-label={deepName ? `Dig deeper · ${deepName}` : 'Dig deeper'}
          title="Dig deeper: plans before it answers, so it takes longer"
          className={`shrink-0 ${deep ? 'bg-primary/15 text-primary hover:text-primary' : ''}`}
        >
          <Telescope className="w-5 h-5" aria-hidden="true" />
        </IconButton>}
        {sendButton}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-card transition-colors focus-within:border-primary">
      {textarea}
      <div className="flex items-center justify-between gap-2 px-2 pb-2">
        <div className="flex min-w-0 items-center gap-2">
          {/* What the switch costs is its hover text, as on a phone, and in
              the page's help; no line beside it. */}
          {showLaneSwitch && (
            <Chip selected={deep} onClick={() => setDeep((value) => !value)} disabled={disabled} title="Dig deeper: plans before it answers, so it takes longer">
              <Telescope className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              Dig deeper{deepName && <span className="hidden opacity-70 sm:inline"> · {deepName}</span>}
            </Chip>
          )}
        </div>
        {sendButton}
      </div>
    </div>
  );
}

export default AssistantComposer;
