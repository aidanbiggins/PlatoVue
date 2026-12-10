/**
 * ActionUndoBar — "Marked done · Undo" for a few seconds after an action is
 * marked done, wherever that happened: the panel, the action queue, or the
 * action's own view. Mark done is one click and takes the action off the
 * page, the queue and the brief at once, so a slip is put right with one more
 * (the undo Gmail gives a sent message).
 *
 * It floats at the bottom over everything open (the queue and the action view
 * included), above a phone's tab bar, the way the settings save bar does. The
 * clock waits while the pointer or focus is on it, and Cmd/Ctrl+Z undoes while
 * it shows, so a keyboard user inside a modal reaches it too.
 */
import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '../common/controls';
import { useOverlayPopoverZ } from '../common/overlay/useOverlayLayer';
import { useMask } from '../../contexts/DataMaskingContext';
import { usePersonLine } from './common/personLine';
import type { ActionItem } from '../../types/actionTypes';

/** How long the undo stays, in milliseconds, while nobody is on it. */
export const UNDO_MS = 8000;

interface ActionUndoBarProps {
  /** The action just marked done; null hides the bar. */
  action: ActionItem | null;
  onUndo: () => void;
  /** The time ran out: the action stays done. */
  onExpire: () => void;
}

function typingIn(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
}

export function ActionUndoBar({ action, onUndo, onExpire }: ActionUndoBarProps) {
  const { mask } = useMask();
  const z = useOverlayPopoverZ();
  const [held, setHeld] = useState(false);
  const onUndoRef = useRef(onUndo);
  onUndoRef.current = onUndo;
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  // A new action starts a fresh clock; holding the bar stops it, letting go restarts it.
  const id = action?.action_id ?? null;
  useEffect(() => {
    if (!id || held) return;
    const timer = window.setTimeout(() => onExpireRef.current(), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [id, held]);
  useEffect(() => { setHeld(false); }, [id]);

  useEffect(() => {
    if (!id) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'z' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
      if (e.defaultPrevented || typingIn(e.target)) return;
      e.preventDefault();
      onUndoRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [id]);

  const who = action?.owner_name ? mask(action.owner_name, 'name') : null;
  const ownerLine = usePersonLine(action?.owner_id);
  // The live region is always in the page, so a screen reader hears the text
  // change: one mounted with its words already inside is often not read. It
  // names the keys, the way back from inside the queue, where Tab stays in the dialog.
  const announcement = action ? `Marked done: ${action.title}. Press Ctrl+Z or ⌘Z to undo.` : '';
  return (
    <>
      <span className="sr-only" role="status" data-testid="action-undo-status">{announcement}</span>
      {action && (
        <div
          className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] flex justify-center px-4 md:bottom-6"
          style={{ zIndex: z }}
        >
          <div
            data-testid="action-undo-bar"
            onPointerEnter={() => setHeld(true)}
            onPointerLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setHeld(false); }}
            className="pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl border border-border bg-card py-2 pl-4 pr-2 shadow-lg"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            <p className="min-w-0 flex-1 text-sm text-foreground">
              <span className="font-medium">Marked done</span>
              <span className="block truncate text-xs text-muted-foreground">
                {action.title}{who && <> · <span {...ownerLine}>{who}</span></>}
              </span>
            </p>
            <Button
              variant="secondary"
              onClick={() => onUndoRef.current()}
              aria-keyshortcuts="Meta+Z Control+Z"
              title="Undo (Ctrl+Z or ⌘Z)"
              aria-label={`Undo: put "${action.title}" back`}
            >
              Undo
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

export default ActionUndoBar;
