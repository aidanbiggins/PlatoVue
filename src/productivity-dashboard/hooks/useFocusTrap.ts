import { useCallback, useEffect, useRef } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface FocusTrapOptions {
  onEscape?: () => void;
}

interface FocusLayer {
  onEscape: () => void;
  container: () => HTMLDivElement | null;
}

const activeLayers: FocusLayer[] = [];

/**
 * How the person last reached for the page: a pointer (mouse, finger, pen)
 * or the keyboard. A layer opened by a tap takes focus on its own container,
 * so the Close button does not wear a focus ring nobody asked for; one opened
 * from the keyboard puts focus on its first control, as before.
 */
let lastModality: 'pointer' | 'keyboard' = 'keyboard';
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', () => { lastModality = 'pointer'; }, true);
  document.addEventListener('keydown', () => { lastModality = 'keyboard'; }, true);
}

/** Focus the layer itself, without scrolling: Tab then moves to its first control. */
function focusContainer(container: HTMLDivElement) {
  if (!container.hasAttribute('tabindex')) container.tabIndex = -1;
  // The layer is not a control: WebKit would otherwise ring the whole sheet.
  // Inline, because React rewrites the layer's className as it animates in.
  container.style.outline = 'none';
  container.focus({ preventScroll: true });
}

function isVisible(element: HTMLElement): boolean {
  if (element.closest('[hidden], [inert], [aria-hidden="true"]')) return false;
  let current: HTMLElement | null = element;
  while (current) {
    const style = window.getComputedStyle(current);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    current = current.parentElement;
  }
  return true;
}

/** The controls Tab stops on inside a layer, in document order (exported for a layer that orders its own stops). */
export function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE))
    .filter(element => element.tabIndex >= 0 && !element.matches(':disabled') && isVisible(element));
}

function ownsPortal(container: HTMLElement, target: Element | null): boolean {
  if (!target) return false;
  return Array.from(container.querySelectorAll<HTMLElement>('[aria-controls]')).some(trigger => {
    if (trigger.getAttribute('aria-expanded') !== 'true') return false;
    return (trigger.getAttribute('aria-controls') ?? '').split(/\s+/).some(identity => {
      const controlled = document.getElementById(identity);
      return controlled?.contains(target) ||
        target.closest('[data-overlay-branch]')?.getAttribute('data-overlay-branch') === identity;
    });
  });
}

function focusInside(container: HTMLDivElement, last = false) {
  const targets = focusableElements(container);
  const target = targets.length ? targets[last ? targets.length - 1 : 0] : container;
  if (target === container && !container.hasAttribute('tabindex')) container.tabIndex = -1;
  target.focus({ preventScroll: true });
}

/**
 * Return focus to a remembered trigger the way a closing layer does: without
 * scrolling, and not at all when the element has left the DOM or is hidden.
 *
 * Exported for an overlay that hands control to another overlay: the next
 * layer's trap remembers whatever holds focus when it mounts, so the real
 * trigger has to hold focus again before that layer opens. Returns whether
 * focus moved.
 */
export function restoreFocusTo(trigger: HTMLElement | null | undefined): boolean {
  if (!trigger || !trigger.isConnected || !isVisible(trigger)) return false;
  trigger.focus({ preventScroll: true });
  return true;
}

function onDocumentEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  activeLayers[activeLayers.length - 1]?.onEscape();
}

function onDocumentTab(event: KeyboardEvent) {
  if (event.key !== 'Tab' || event.defaultPrevented) return;
  const container = activeLayers[activeLayers.length - 1]?.container();
  if (!container) return;
  const focused = document.activeElement;
  if (ownsPortal(container, focused)) return;
  const targets = focusableElements(container);
  event.preventDefault();
  const currentIndex = targets.indexOf(focused as HTMLElement);
  if (targets.length === 0 || currentIndex < 0) {
    focusInside(container, event.shiftKey);
  } else {
    const nextIndex = (currentIndex + (event.shiftKey ? -1 : 1) + targets.length) % targets.length;
    targets[nextIndex].focus();
  }
}

export function useFocusTrap(active: boolean, options: FocusTrapOptions = {}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const onEscapeRef = useRef(options.onEscape);
  onEscapeRef.current = options.onEscape;

  useEffect(() => {
    if (!active) return;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const entry: FocusLayer = {
      onEscape: () => onEscapeRef.current?.(),
      container: () => containerRef.current,
    };
    activeLayers.push(entry);
    if (activeLayers.length === 1) {
      document.addEventListener('keydown', onDocumentEscape);
      document.addEventListener('keydown', onDocumentTab, true);
    }
    const frame = requestAnimationFrame(() => {
      const container = containerRef.current;
      if (activeLayers[activeLayers.length - 1] === entry && container && !container.contains(document.activeElement) && !ownsPortal(container, document.activeElement)) {
        if (lastModality === 'pointer') focusContainer(container);
        else {
          // A layer can name its opening control (data-initial-focus), e.g. Close
          // ahead of a link in the drawer's description.
          const preferred = container.querySelector<HTMLElement>('[data-initial-focus]');
          if (preferred && isVisible(preferred)) preferred.focus({ preventScroll: true });
          else focusInside(container);
        }
      }
    });

    return () => {
      cancelAnimationFrame(frame);
      const wasTop = activeLayers[activeLayers.length - 1] === entry;
      const index = activeLayers.indexOf(entry);
      if (index >= 0) activeLayers.splice(index, 1);
      if (activeLayers.length === 0) {
        document.removeEventListener('keydown', onDocumentEscape);
        document.removeEventListener('keydown', onDocumentTab, true);
      }
      if (!wasTop) return;
      const remaining = activeLayers[activeLayers.length - 1]?.container();
      const restored = (!remaining || remaining.contains(trigger)) && restoreFocusTo(trigger);
      if (!restored && remaining) focusInside(remaining);
    };
  }, [active]);

  return useCallback((node: HTMLDivElement | null) => {
    containerRef.current = node;
  }, []);
}
