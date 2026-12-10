/**
 * Scrolling inside one box. `scrollIntoView` scrolls every scrollable box
 * around its target, and a fixed overlay shell (a phone sheet, a side drawer)
 * is one of them: it would slide the title, the close button and the tabs off
 * screen. These move only the nearest box that scrolls.
 */

/** The nearest box that scrolls this element, or null for the window. */
export function scrollParentOf(element: HTMLElement): HTMLElement | null {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (parent === document.body || parent === document.documentElement) return null;
    if (/auto|scroll/.test(getComputedStyle(parent).overflowY) && parent.scrollHeight > parent.clientHeight) return parent;
  }
  return null;
}

/**
 * Bring `target` to the top of the box it scrolls in, `gap` px below that
 * box's top edge. Inside an overlay (`[data-overlay-root]`) only the
 * overlay's own body may move: when nothing in it scrolls, nothing does, so
 * the page behind the overlay stays put.
 */
export function scrollToTopWithin(target: HTMLElement, { gap = 0, behavior = 'auto' }: { gap?: number; behavior?: ScrollBehavior } = {}): void {
  const scroller = scrollParentOf(target);
  const overlay = target.closest('[data-overlay-root]');
  if (scroller && (!overlay || overlay.contains(scroller))) {
    scroller.scrollTo?.({ top: scroller.scrollTop + target.getBoundingClientRect().top - scroller.getBoundingClientRect().top - gap, behavior });
    return;
  }
  if (overlay) return;
  window.scrollTo?.({ top: window.scrollY + target.getBoundingClientRect().top - gap, behavior });
}
