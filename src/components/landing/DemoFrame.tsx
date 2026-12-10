/**
 * A window onto the app: one still pane of glass (landing.css .lp-pane) with
 * the screen's name and one "Example data" label in a title strip, and under
 * it a real screen from the app, loaded on its own when the visitor nears
 * it. Until it arrives, and if it ever fails, the frame keeps its size with
 * a quiet skeleton, so nothing below it moves.
 */
import React, { Suspense, useEffect, useRef, useState } from 'react';
import { useInView } from './hooks/useInView';
import { usePrefersReducedMotion } from './hooks/usePrefersReducedMotion';

export const EXAMPLE_DATA = 'Example data';

/**
 * The frame body's reserved height while the demo loads, in px, measured
 * from the rendered screen: phones, 768px up, and 1280px up where the
 * screen lays out wider (defaults to md).
 */
export interface FrameHeight { base: number; md: number; xl?: number }

interface DemoFrameProps {
  title: string;
  height: FrameHeight;
  /** The lazy demo. */
  Demo: React.LazyExoticComponent<React.ComponentType>;
  /**
   * Mount once the page has loaded (the hero, which is on the first view),
   * instead of when the frame comes near. Either way the frame's skeleton
   * holds its place, so the headline paints first and nothing moves.
   */
  eager?: boolean;
  testId?: string;
  /** The body's padding; screens with their own row padding take less. */
  bodyClassName?: string;
  /**
   * The section after this one: a keyboard user can skip the example's many
   * controls with one link, shown when it has focus.
   */
  skipTo?: string;
  /** A still glow pooled under the pane (the hero's). */
  glow?: boolean;
}

/** Keeps the skeleton showing if a demo fails to load or render: one demo never takes the page down. */
class DemoBoundary extends React.Component<{ fallback: React.ReactNode; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { /* the skeleton stays; nothing to report to the visitor */ }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function Skeleton() {
  // Absolute, so the frame's reserved height is the whole height: the padding is not added on top.
  return <div aria-hidden="true" className="lp-skeleton absolute inset-0 rounded-lg bg-muted motion-safe:animate-pulse" />;
}

/**
 * One fade-up as the frame comes into view (15% visible). A frame already on
 * screen at load, a browser without IntersectionObserver, and reduced motion
 * all show the frame as it is.
 */
function useRise(reduced: boolean): [React.RefObject<HTMLDivElement>, string] {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'still' | 'waiting' | 'risen'>('still');
  useEffect(() => {
    const element = ref.current;
    if (!element || reduced || typeof IntersectionObserver === 'undefined') return undefined;
    if (element.getBoundingClientRect().top < window.innerHeight) return undefined;
    setState('waiting');
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setState('risen'); observer.disconnect(); }
    }, { threshold: 0.15 });
    observer.observe(element);
    return () => observer.disconnect();
  }, [reduced]);
  return [ref, state === 'still' ? '' : state === 'waiting' ? 'lp-rise-wait' : 'lp-rise'];
}

/** True once the window has loaded and the browser has had an idle moment. */
function useAfterLoad(enabled: boolean): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!enabled) return undefined;
    let idle: number | null = null;
    let timer: number | null = null;
    const go = () => {
      if (typeof window.requestIdleCallback === 'function') idle = window.requestIdleCallback(() => setReady(true), { timeout: 600 });
      else timer = window.setTimeout(() => setReady(true), 50);
    };
    if (document.readyState === 'complete') go();
    else window.addEventListener('load', go, { once: true });
    return () => {
      window.removeEventListener('load', go);
      if (idle !== null) window.cancelIdleCallback?.(idle);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [enabled]);
  return ready;
}

/** Moves focus to a section (made focusable for the moment) and brings it into view. */
function skipToSection(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  if (!target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1');
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'start' });
}

export function DemoFrame({ title, height, Demo, eager = false, testId, bodyClassName = 'p-3 md:p-6', skipTo, glow = false }: DemoFrameProps) {
  const reduced = usePrefersReducedMotion();
  const [near, nearby] = useInView<HTMLDivElement>({ rootMargin: '600px 0px', once: true });
  // Every demo waits for the page's load and an idle moment, so a frame that
  // starts near the first view never competes with the headline's paint.
  const loaded = useAfterLoad(true);
  const [mounted, setMounted] = useState(false);
  useEffect(() => { if (loaded && (eager || nearby)) setMounted(true); }, [eager, nearby, loaded]);
  const [riseRef, rise] = useRise(reduced);
  const style = { '--lp-frame-h': `${height.base}px`, '--lp-frame-h-md': `${height.md}px`, '--lp-frame-h-xl': `${height.xl ?? height.md}px` } as React.CSSProperties;
  return (
    <div ref={riseRef} className={`relative ${rise}`} data-testid={testId}>
      {skipTo && (
        <a
          href={`#${skipTo}`}
          className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-12 focus:z-20 focus:inline-flex focus:min-h-[44px] focus:items-center focus:rounded-lg focus:border focus:border-border focus:bg-card focus:px-4 focus:text-sm focus:font-medium focus:text-foreground"
          onClick={event => { event.preventDefault(); skipToSection(skipTo); }}
        >
          Skip the example
        </a>
      )}
      {glow && <div aria-hidden="true" className="lp-floor" />}
      <div className="lp-pane">
        <div ref={near} className="glass-panel lp-glass overflow-hidden rounded-xl">
          <div className="flex min-h-10 items-center justify-between gap-3 border-b border-border bg-muted/60 px-4 py-2 dark:bg-background/60">
            <p className="m-0 min-w-0 text-sm font-semibold leading-snug text-foreground">{title}</p>
            <span className="inline-flex shrink-0 items-center rounded-full border border-border bg-muted/50 px-2 py-0.5 text-xs font-medium text-muted-foreground">{EXAMPLE_DATA}</span>
          </div>
          <div className={`lp-demo ${bodyClassName}`} style={style}>
            {mounted
              ? <DemoBoundary fallback={<Skeleton />}><Suspense fallback={<Skeleton />}><Demo /></Suspense></DemoBoundary>
              : <Skeleton />}
          </div>
        </div>
      </div>
    </div>
  );
}
