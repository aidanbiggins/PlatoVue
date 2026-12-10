import { useEffect, useRef, useState, MutableRefObject } from 'react';
import { usePrefersReducedMotion } from '../../../productivity-dashboard/components/common/overlay/useOverlayTransition';

/**
 * Intersection Observer hook for scroll-triggered animations
 * Returns a ref to attach to the element and whether it's visible
 */
export function useInView<T extends HTMLElement = HTMLElement>(
  options: IntersectionObserverInit = {}
): [MutableRefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const reducedMotion = usePrefersReducedMotion();
  const [isInView, setIsInView] = useState(reducedMotion);

  useEffect(() => {
    const element = ref.current;
    if (!element || isInView) return;
    if (reducedMotion || typeof IntersectionObserver === 'undefined') {
      setIsInView(true);
      return;
    }

    const reveal = () => setIsInView(true);
    element.addEventListener('focusin', reveal);

    const observer = new IntersectionObserver(
      ([entry]) => {
        // Once in view, stay in view (don't re-animate on scroll up)
        if (entry.isIntersecting) {
          setIsInView(true);
        }
      },
      {
        threshold: options.threshold ?? 0.1,
        rootMargin: options.rootMargin ?? '0px 0px -50px 0px',
        ...options,
      }
    );

    observer.observe(element);

    return () => {
      observer.disconnect();
      element.removeEventListener('focusin', reveal);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.threshold, options.rootMargin, options.root, reducedMotion, isInView]);

  return [ref, isInView];
}
