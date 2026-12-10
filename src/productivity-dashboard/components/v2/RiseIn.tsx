/**
 * RiseIn — a report page builds in: each top-level section rises in turn,
 * the same curve and distance as `.dash-fade-up` (the `settings-rise`
 * keyframe in dashboard-animations.css). Wrap the page root; the direct
 * children are the sections. Pass `deps` (a view id, a filter key) to play
 * the build again when the page's content is replaced.
 *
 * Pages whose sections are individually wrapped in `AnimatedEntry` do not
 * need this; it is for the pages that render their sections plainly.
 */

import React, { useEffect, useRef } from 'react';

interface RiseInProps {
  children: React.ReactNode;
  className?: string;
  /** Replay the build when any of these change. */
  deps?: React.DependencyList;
  /** Extra attributes for the root (`data-section`, etc.). */
  [attr: `data-${string}`]: string | undefined;
}

export function RiseIn({ children, className, deps = [], ...rest }: RiseInProps) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const rise = (el: HTMLElement, index: number) => {
      el.classList.remove('settings-rise');
      // Reflow so a re-added class restarts the keyframe.
      void el.offsetWidth;
      el.style.animationDelay = `${Math.min(index, 8) * 70}ms`;
      el.classList.add('settings-rise');
    };
    (Array.from(root.children) as HTMLElement[]).forEach(rise);
    // A page usually mounts with a skeleton and swaps in its sections once
    // the numbers arrive; those sections rise too, in their own order.
    const observer = typeof MutationObserver === 'function'
      ? new MutationObserver(records => {
          records.forEach(record => {
            record.addedNodes.forEach(node => {
              if (!(node instanceof HTMLElement) || node.parentElement !== root) return;
              const index = Array.from(root.children).indexOf(node);
              rise(node, Math.max(0, index - 1));
            });
          });
        })
      : null;
    observer?.observe(root, { childList: true });
    return () => observer?.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return <div ref={ref} className={className} {...rest}>{children}</div>;
}

export default RiseIn;
