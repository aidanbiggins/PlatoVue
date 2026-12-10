/**
 * FlashStatus — a short confirmation ("Link copied") that floats for a moment
 * where the undo bar floats (above a phone's tab bar, over everything open)
 * and is read once by a screen reader. It takes no room in the page, so a
 * copy or a save never pushes the content down to say it worked.
 *
 *   const flash = useFlashStatus();
 *   flash('Link copied');
 *   …
 *   {flash.node}   // once, last in the page
 *
 * The live region is always in the page and only its words change: one
 * mounted with its words already inside is often not read. A menu item that
 * runs inside the tap (the clipboard) flashes while the menu is still closing
 * and has the rest of the page hidden from screen readers, so the words wait
 * until that has lifted (a second at most).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { useOverlayPopoverZ } from '../../common/overlay/useOverlayLayer';

/** How long a flash stays on screen, in milliseconds. */
export const FLASH_MS = 2500;
/** How often, and for how long at most, the words wait for a closing menu to stop hiding the page. */
const HIDDEN_POLL_MS = 50;
const HIDDEN_WAIT_MS = 1000;

export interface FlashStatusControl {
  /** Show this message for a moment (a new one replaces the last and restarts the clock). */
  (message: string): void;
  /** The flash itself: render it once in the page, as its last child. */
  node: React.ReactElement;
}

type Subscribe = (show: (message: string) => void) => () => void;

function FlashStatus({ subscribe, duration }: { subscribe: Subscribe; duration: number }) {
  const z = useOverlayPopoverZ();
  const region = useRef<HTMLDivElement>(null);
  // `shown` turns on once the words can be heard; the clock starts then.
  const [flash, setFlash] = useState({ message: '', sequence: 0, shown: false });
  useEffect(() => subscribe(message => setFlash(current => ({ message, sequence: current.sequence + 1, shown: false }))), [subscribe]);
  const { message, sequence, shown } = flash;

  useEffect(() => {
    if (!message || shown) return;
    let waited = 0;
    let timer = 0;
    const show = () => {
      if (waited < HIDDEN_WAIT_MS && region.current?.closest('[aria-hidden="true"], [inert]')) {
        waited += HIDDEN_POLL_MS;
        timer = window.setTimeout(show, HIDDEN_POLL_MS);
        return;
      }
      setFlash(current => (current.sequence === sequence ? { ...current, shown: true } : current));
    };
    show();
    return () => window.clearTimeout(timer);
  }, [message, sequence, shown]);

  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => setFlash(current => (current.sequence === sequence ? { ...current, message: '', shown: false } : current)), duration);
    return () => window.clearTimeout(timer);
  }, [shown, sequence, duration]);

  const text = shown ? message : '';
  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] flex justify-center px-4 md:bottom-6"
      style={{ zIndex: z }}
    >
      <div
        ref={region}
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="flash-status"
        className={text ? 'flex max-w-md items-center gap-2 rounded-xl border border-border bg-card px-4 py-2.5 text-sm text-foreground shadow-lg' : 'sr-only'}
      >
        {/* Keyed by the flash, so the same words said twice are read twice. */}
        {text && <><CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" /><span key={sequence}>{text}</span></>}
      </div>
    </div>
  );
}

/** A page's one flash: call it with a message, render `.node` once. No provider needed. */
export function useFlashStatus(duration: number = FLASH_MS): FlashStatusControl {
  return useMemo(() => {
    let listener: ((message: string) => void) | null = null;
    // A flash asked for before the node has mounted is shown once it does.
    let waiting: string | null = null;
    const subscribe: Subscribe = show => {
      listener = show;
      if (waiting !== null) { show(waiting); waiting = null; }
      return () => { if (listener === show) listener = null; };
    };
    const flash = ((message: string) => {
      if (listener) listener(message); else waiting = message;
    }) as FlashStatusControl;
    flash.node = <FlashStatus subscribe={subscribe} duration={duration} />;
    return flash;
  }, [duration]);
}

export default useFlashStatus;
