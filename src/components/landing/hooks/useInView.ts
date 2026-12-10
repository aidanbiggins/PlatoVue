import { useEffect, useRef, useState } from 'react';

interface Options {
  rootMargin?: string;
  threshold?: number;
  /** Stop watching after the first time it is in view. */
  once?: boolean;
}

/**
 * Whether an element is in (or near) the viewport. Fails open: without
 * IntersectionObserver the element counts as in view, so nothing waits on it.
 */
export function useInView<T extends Element>({ rootMargin = '0px', threshold = 0, once = false }: Options = {}): [React.RefObject<T>, boolean] {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;
    if (typeof IntersectionObserver === 'undefined') { setInView(true); return undefined; }
    const observer = new IntersectionObserver(entries => {
      const visible = entries.some(entry => entry.isIntersecting);
      setInView(visible);
      if (visible && once) observer.disconnect();
    }, { rootMargin, threshold });
    observer.observe(element);
    return () => observer.disconnect();
  }, [rootMargin, threshold, once]);
  return [ref, inView];
}

/**
 * Marks that enter once: the motion class goes on only when motion is
 * allowed and the element was below the viewport at mount, so a mark on
 * screen at load (or with JS off) is always in its final state.
 */
export function useEntrance<T extends Element>(reduced: boolean, kind: 'bars' | 'dots'): [React.RefObject<T>, string] {
  const ref = useRef<T>(null);
  const [state, setState] = useState<'idle' | 'pending' | 'enter'>('idle');
  useEffect(() => {
    const element = ref.current;
    if (!element || reduced || typeof IntersectionObserver === 'undefined') return undefined;
    const rect = element.getBoundingClientRect();
    if (rect.top < window.innerHeight) return undefined;
    setState('pending');
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setState('enter'); observer.disconnect(); }
    }, { threshold: 0.3 });
    observer.observe(element);
    return () => observer.disconnect();
  }, [reduced]);
  return [ref, state === 'idle' ? '' : state === 'pending' ? `lp-pending-${kind}` : `lp-enter-${kind}`];
}
