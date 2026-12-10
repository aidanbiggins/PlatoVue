/**
 * A long screen shown to a set height with a fade, and one button under it
 * to show the rest. Presentation only: the screen underneath is the app's,
 * whole. Tabbing into the part below the fade opens it, so focus never lands
 * on something the visitor cannot see.
 */
import React, { useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../../../productivity-dashboard/components/common/controls/Button';

/** The fade's height, in px: what sits under it reads as hidden. */
const FADE = 128;
/** With whole items: how much of the next item shows under the fade. */
const PEEK = 56;

/**
 * Where to cut a list of items (cards) so only whole ones show: after the
 * last item that ends within `height`, and never before the `min`-th. Null
 * when the items are not there to measure.
 */
function wholeCut(element: HTMLElement, selector: string, height: number, min: number): number | null {
  const top = element.getBoundingClientRect().top - element.scrollTop;
  const bottoms = [...element.querySelectorAll<HTMLElement>(selector)].map(item => item.getBoundingClientRect().bottom - top);
  if (!bottoms.length) return null;
  const fits = bottoms.filter(bottom => bottom <= height).length;
  return bottoms[Math.min(bottoms.length, Math.max(min, fits)) - 1];
}

export function Reveal({ height, label, whole, children }: {
  height: number;
  label: string;
  /** Cut below whole items only (`selector`), showing at least `min` of them, with the next one peeking under the fade. */
  whole?: { selector: string; min: number };
  children: React.ReactNode;
}) {
  const inner = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(true);
  // The clipped height and the fade over it: fixed, or set by the whole items.
  const [cut, setCut] = useState({ clip: height, fade: FADE });
  // The element focus moved to while the list was shut: kept in view once it opens.
  const focused = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const element = inner.current;
    if (!element) return undefined;
    const measure = () => {
      const after = whole ? wholeCut(element, whole.selector, height, whole.min) : null;
      const next = after === null ? { clip: height, fade: FADE } : { clip: Math.round(after + PEEK), fade: PEEK };
      setCut(current => (current.clip === next.clip && current.fade === next.fade ? current : next));
      setLong(element.scrollHeight > next.clip + 80);
    };
    measure();
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    // The clipped box keeps its height while the list inside changes (a table turning into cards), so whole items also watch the list.
    const changes = whole && typeof MutationObserver === 'function' ? new MutationObserver(measure) : null;
    changes?.observe(element, { childList: true, subtree: true });
    return () => { observer?.disconnect(); changes?.disconnect(); };
  }, [height, whole?.selector, whole?.min]); // eslint-disable-line react-hooks/exhaustive-deps -- `whole` is read by its parts
  const clipped = long && !open;
  // Opened by focus: the wrapper is back at its top (a clipped box never
  // scrolls, but a browser may have tried) and the focused row is in view.
  useLayoutEffect(() => {
    const element = inner.current;
    if (!open || !element) return;
    element.scrollTop = 0;
    focused.current?.scrollIntoView?.({ block: 'nearest' });
    focused.current = null;
  }, [open]);
  const onFocus = (event: React.FocusEvent<HTMLDivElement>) => {
    const element = inner.current;
    if (!clipped || !element) return;
    // Where the row sits in the list, whatever the wrapper's scroll position.
    const target = event.target as HTMLElement;
    const top = target.getBoundingClientRect().top - element.getBoundingClientRect().top + element.scrollTop;
    if (top >= cut.clip - cut.fade) {
      focused.current = target;
      setOpen(true);
    }
  };
  return (
    <div>
      <div className="relative">
        {/* overflow: clip, not hidden: a clipped box cannot be scrolled by focus. */}
        <div ref={inner} onFocus={onFocus} className={clipped ? 'lp-clip' : undefined} style={clipped ? { maxHeight: cut.clip } : undefined}>{children}</div>
        {clipped && <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-background via-background/80 to-transparent" style={{ height: cut.fade }} />}
      </div>
      {long && (
        <div className="relative z-10 mt-3 flex justify-center">
          <Button variant="secondary" onClick={() => setOpen(value => !value)} aria-expanded={open}>{open ? 'Show less' : label}</Button>
        </div>
      )}
    </div>
  );
}
