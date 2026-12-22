'use client';

/**
 * Explicit mobile navigation (< md only; the desktop rail is untouched).
 *
 * Safari owns the left edge-swipe — it goes back in history — so nothing here
 * relies on a gesture. Every move between screens is a visible, 44px control:
 * a compact top app bar (the screen's name and the filter summary), a bottom
 * tab bar with the four buckets plus More, and a horizontally scrollable
 * sub-tab strip inside Diagnose, Plan and Settings.
 *
 * The phone screen is small, so the chrome earns its pixels. The app bar and
 * the strip share one sticky block; scrolling down slides the app bar away and
 * leaves the strip (the navigation you are inside) pinned, scrolling up brings
 * it back. On a short screen (a phone on its side) the tab bar does the same.
 * Bar heights are in px, not rem: at 200% text a rem bar doubles and the page
 * underneath disappears.
 */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { House, UserRoundCheck, UsersRound, BriefcaseBusiness, MoreHorizontal, Search, List, Check } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useSidebar } from '../../../components/ui/sidebar';
import { IconButton, Segmented } from '../common/controls';
import { OVERLAY_Z } from '../common/overlay';
import { GlassModal } from '../common/overlay/GlassModal';
import { PanelTitle } from './HeadingsV2';
import type { PhoneSection } from './phone/phoneSections';
import { markNavVia } from '../../services/tabViewPayload';

/** Strictly under the overlay stack — including the backdrop — so any drawer
 *  or modal covers the bar rather than tying with it. */
export const MOBILE_TAB_BAR_Z = OVERLAY_Z.backdrop - 10;

/** The app bar's height. Fixed in px so large text cannot grow it. */
export const MOBILE_APP_BAR_PX = 48;

/** A viewport this short is a phone on its side: every bar hides while reading. */
const SHORT_VIEWPORT_QUERY = '(max-height: 500px)';

/** Scrolls under this many px count as jitter, not a change of direction. */
const SCROLL_INTENT_PX = 8;

/** Hides the scrollbar without a global utility class. */
const NO_SCROLLBAR = '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden';

/** Gap kept between a focused control and the bar that would cover it. */
const FOCUS_CLEARANCE_PX = 8;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

/** Scrolls the page to the top: what re-tapping the current tab does in every phone app. */
export function scrollPageToTop() {
  if (typeof window === 'undefined' || typeof window.scrollTo !== 'function') return;
  try {
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  } catch {
    window.scrollTo(0, 0);
  }
}

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const media = window.matchMedia?.(query);
    if (!media) return;
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener?.('change', update);
    return () => media.removeEventListener?.('change', update);
  }, [query]);
  return matches;
}

/**
 * True while the reader is scrolling down the page: the chrome slides away.
 * Any scroll back up, the top of the page, or a new screen (`resetKey`) brings
 * it back. `enabled: false` keeps it shown.
 */
export function useHideOnScroll(enabled: boolean, resetKey: string): [boolean, (hidden: boolean) => void] {
  const [hidden, setHidden] = useState(false);

  useEffect(() => { setHidden(false); }, [resetKey]);

  useEffect(() => {
    if (!enabled) { setHidden(false); return; }
    let last = Math.max(0, window.scrollY);
    let frame = 0;
    const update = () => {
      frame = 0;
      const y = Math.max(0, window.scrollY);
      if (y <= MOBILE_APP_BAR_PX) { setHidden(false); last = y; return; }
      const delta = y - last;
      if (Math.abs(delta) < SCROLL_INTENT_PX) return;
      setHidden(delta > 0);
      last = y;
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [enabled]);

  return [hidden, setHidden];
}

/**
 * Keeps a fixed or sticky bar from covering the control that has focus
 * (WCAG 2.4.11): the page's scroll padding reserves the bar's height, so a
 * Tab, a find-in-page or a scrollIntoView stops short of it. Desktop renders
 * the bar as `display: none`, measures 0 and leaves the page alone.
 */
function useScrollPadding(ref: React.RefObject<HTMLElement>, side: 'top' | 'bottom') {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof document === 'undefined') return;
    const root = document.documentElement;
    const property = side === 'top' ? 'scrollPaddingTop' : 'scrollPaddingBottom';
    const apply = () => {
      const height = el.offsetHeight;
      root.style[property] = height > 0 ? `${height + FOCUS_CLEARANCE_PX}px` : '';
    };
    apply();
    if (typeof ResizeObserver === 'undefined') return () => { root.style[property] = ''; };
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style[property] = '';
    };
  }, [ref, side]);
}

interface MobileTopChromeProps {
  /** The screen the user is on. */
  title: string;
  /** A small mark beside the title, e.g. the Plan pages' "Beta". */
  titleBadge?: React.ReactNode;
  /** Right side of the app bar: the filter summary chip on screens with filters. */
  trailing?: React.ReactNode;
  /** The sub-tab strip, when the screen has one. It stays pinned. */
  children?: React.ReactNode;
  /** Slide the app bar away while scrolling down. Off where the page has its own pinned input (Ask). */
  autoHide?: boolean;
  /** Changes on every new screen, which always arrives with the bar shown. */
  resetKey: string;
  /** Opens the page finder; a search icon in the bar when given. */
  onOpenFinder?: () => void;
}

/** The phone's top chrome: one compact app bar, then the strip. */
export function MobileTopChrome({ title, titleBadge, trailing, children, autoHide = true, resetKey, onOpenFinder }: MobileTopChromeProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useHideOnScroll(autoHide, resetKey);
  useScrollPadding(ref, 'top');

  return (
    <div
      ref={ref}
      data-mobile-chrome="top"
      // Focus arriving in the bar (a keyboard, a switch, voice control)
      // brings it back so the focused control is never off-screen.
      onFocusCapture={() => setHidden(false)}
      className="md:hidden sticky top-0 z-30 transition-transform duration-200 ease-out motion-reduce:transition-none"
      style={hidden ? { transform: `translateY(-${MOBILE_APP_BAR_PX}px)` } : undefined}
    >
      <header className="bg-background/95 backdrop-blur-xl border-b border-border">
        <div className="flex items-center gap-2 pl-4 pr-2" style={{ height: MOBILE_APP_BAR_PX }}>
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <PanelTitle className="min-w-0 truncate">{title}</PanelTitle>
            {titleBadge}
          </div>
          {onOpenFinder && (
            <IconButton aria-label="Find a page, role or person" onClick={onOpenFinder} data-testid="find-a-page-bar">
              <Search className="h-5 w-5" aria-hidden="true" />
            </IconButton>
          )}
          {trailing}
        </div>
      </header>
      {children}
    </div>
  );
}

interface TabBarItem {
  id: PhoneSection | 'more';
  label: string;
  icon: LucideIcon;
}

/**
 * The phone's four screens and More (2026-10-31): what a reader wants at a
 * glance, then who is close to an offer, who the work waits on, and the
 * roles. Every other page (Command Center, the reports, Plan, Ask, Settings)
 * is in More's sheet.
 */
const TAB_BAR_ITEMS: TabBarItem[] = [
  { id: 'today', label: 'Today', icon: House },
  { id: 'candidates', label: 'Candidates', icon: UserRoundCheck },
  { id: 'people', label: 'People', icon: UsersRound },
  { id: 'roles', label: 'Roles', icon: BriefcaseBusiness },
  { id: 'more', label: 'More', icon: MoreHorizontal },
];

/** The longest label decides whether labels fit under the icons. */
const LONGEST_TAB_LABEL = TAB_BAR_ITEMS.reduce((a, b) => (b.label.length > a.length ? b.label : a), '');

/**
 * Labels until they no longer fit a fifth of the screen, then icons only, as
 * iOS does at its largest text sizes. Measured from a hidden copy of the
 * longest label, so a text-size change (which fires no resize) is seen too.
 */
function useLabelsFit(): [React.RefObject<HTMLSpanElement>, boolean] {
  const probeRef = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState(true);
  useLayoutEffect(() => {
    const probe = probeRef.current;
    if (!probe) return;
    const measure = () => {
      const width = probe.getBoundingClientRect().width;
      // 8px of side padding inside each tab.
      setFit(width === 0 || width <= window.innerWidth / TAB_BAR_ITEMS.length - 8);
    };
    measure();
    window.addEventListener('resize', measure);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(probe);
    return () => {
      window.removeEventListener('resize', measure);
      observer?.disconnect();
    };
  }, []);
  return [probeRef, fit];
}

interface MobileTabBarProps {
  /** The phone screen on show; 'more' on any other page (reached through More); null when the page was not found. */
  activeTab: PhoneSection | 'more' | null;
  onTabChange: (tab: PhoneSection) => void;
  /** Re-tapping the current tab. Without it, the page scrolls to its top. */
  onReselect?: (tab: PhoneSection) => void;
  /** Slide away while scrolling down on a short (landscape) screen. */
  autoHide?: boolean;
  /** Changes on every new screen, which always arrives with the bar shown. */
  resetKey?: string;
  /** Whether this member may open a tab (member access); every tab when absent. */
  isAvailable?: (tab: PhoneSection) => boolean;
}

export function MobileTabBar({ activeTab, onTabChange, onReselect, autoHide = true, resetKey = '', isAvailable }: MobileTabBarProps) {
  const items = isAvailable ? TAB_BAR_ITEMS.filter(item => item.id === 'more' || isAvailable(item.id)) : TAB_BAR_ITEMS;
  const { openMobile, setOpenMobile } = useSidebar();
  const ref = useRef<HTMLElement>(null);
  const short = useMediaQuery(SHORT_VIEWPORT_QUERY);
  const [hidden, setHidden] = useHideOnScroll(autoHide && short, resetKey);
  const [probeRef, labelsFit] = useLabelsFit();
  // On a phone on its side every pixel of height counts: icons only, at the
  // 44px minimum, as iOS does in landscape. Not where the page pins its own
  // control to the bar's full height (Ask's composer sits on top of it).
  const showLabels = labelsFit && !(short && autoHide);
  useScrollPadding(ref, 'bottom');

  return (
    <nav
      ref={ref}
      aria-label="Primary"
      onFocusCapture={() => setHidden(false)}
      className="md:hidden fixed inset-x-0 bottom-0 bg-background/95 backdrop-blur-xl border-t border-border pb-[env(safe-area-inset-bottom)] transition-transform duration-200 ease-out motion-reduce:transition-none"
      // A little past its own height, so the active tab's glow goes too.
      style={{ zIndex: MOBILE_TAB_BAR_Z, transform: hidden ? 'translateY(calc(100% + 12px))' : undefined }}
    >
      {/* Measures the longest label at the current text size. The text comes
          from CSS so it is never read out or found as a second label. */}
      <span
        ref={probeRef}
        aria-hidden="true"
        data-label={LONGEST_TAB_LABEL}
        className="invisible absolute left-0 top-0 whitespace-nowrap text-micro font-medium before:content-[attr(data-label)]"
      />
      <ul className="flex items-stretch">
        {items.map(({ id, label, icon: Icon }) => {
          // "More" is not a page — it opens the sheet that holds Settings,
          // Open Req Status, Leader View and the rest. On any of those it is
          // the lit tab, so the bar always says where you are.
          const isMore = id === 'more';
          const active = activeTab === id;
          const onClick = () => {
            if (isMore) { setOpenMobile(true); return; }
            // Re-tapping the tab you are on goes back to its top (or, from
            // inside a section, to its first page: the layout decides).
            if (active) {
              if (onReselect) onReselect(id as PhoneSection);
              else scrollPageToTop();
              return;
            }
            onTabChange(id as PhoneSection);
          };
          return (
            <li key={id} className="min-w-0 flex-1">
              <button
                type="button"
                onClick={onClick}
                aria-label={showLabels ? undefined : label}
                aria-current={active && !isMore ? 'page' : undefined}
                aria-haspopup={isMore ? 'dialog' : undefined}
                aria-expanded={isMore ? openMobile : undefined}
                className={`relative flex w-full min-w-0 flex-col items-center justify-center gap-0.5 px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors ${
                  active ? 'brand-navigation-active' : 'text-muted-foreground hover:text-foreground'
                }`}
                style={{ minHeight: showLabels ? 56 : 44 }}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="brand-navigation-marker absolute inset-x-3 top-0 h-0.5 rounded-full"
                  />
                )}
                <Icon aria-hidden="true" style={{ width: 20, height: 20 }} />
                {showLabels && <span className="max-w-full truncate text-micro font-medium">{label}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

export interface MobileSubTab {
  id: string;
  label: string;
  /** The question the page answers (pageMeta.ts): the pill's tooltip and the picker's second line. */
  description?: string;
  /** The sidebar section the page sits in (Roles, Results, ...): the sheet names it above its first page. */
  group?: string;
  /** A short state beside the name in the sheet, never on the pill (Settings' "Connected"). */
  status?: string;
}

interface MobileSubTabStripProps {
  items: MobileSubTab[];
  activeId: string;
  onSelect: (id: string) => void;
  /** Names the strip for screen readers, e.g. "Diagnose sections". */
  ariaLabel: string;
  /**
   * With a title, a list button at the strip's right edge opens a sheet that
   * lists every page with its one-line question, the current one checked:
   * the strip shows three or four names at a time and gives no count or end.
   */
  pickerTitle?: string;
}

export function MobileSubTabStrip({ items, activeId, onSelect, ariaLabel, pickerTitle }: MobileSubTabStripProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  // The current sub-tab is often off-screen in a ten-item strip; bring it into
  // the middle on mount and whenever it changes. Only the strip scrolls:
  // scrollIntoView would also scroll the page (it put a freshly opened report
  // at y=67, under the bars) and move the browser's Tab starting point past
  // the skip link.
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const current = scroller.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!current) return;
    const box = current.getBoundingClientRect();
    const frame = scroller.getBoundingClientRect();
    const left = scroller.scrollLeft + (box.left - frame.left) - (scroller.clientWidth - box.width) / 2;
    // Centred, clamped to the strip's ends, so the current pill is never cut at an edge.
    const target = Math.min(Math.max(0, left), scroller.scrollWidth - scroller.clientWidth);
    if (typeof scroller.scrollTo === 'function') scroller.scrollTo({ left: Math.max(0, target) });
    else scroller.scrollLeft = Math.max(0, target);
  }, [activeId, items]);

  if (items.length === 0) return null;

  const current = items.find(item => item.id === activeId);
  // Counted as a strip pick (tab_view via; services/tabViewPayload).
  const pick = (id: string) => { markNavVia('phone_strip'); onSelect(id); };

  return (
    <nav aria-label={ariaLabel} className="md:hidden bg-background/95 backdrop-blur-xl border-b border-border">
      <div className="flex items-center">
        <div
          ref={scrollerRef}
          className={`min-w-0 flex-1 overflow-x-auto snap-x snap-proximity scroll-px-4 px-4 py-1 ${NO_SCROLLBAR}`}
        >
          <Segmented
            ariaLabel={ariaLabel}
            value={activeId}
            onChange={pick}
            options={items.map((item) => ({ value: item.id, label: item.label, title: item.description }))}
            className="w-max [&>button]:snap-center [&>button]:whitespace-nowrap"
          />
        </div>
        {pickerTitle && (
          <button
            type="button"
            onClick={() => setPickerOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={pickerOpen}
            data-testid="sub-tab-picker"
            className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1 border-l border-border px-3 text-xs tabular-nums text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            <List className="h-4 w-4" aria-hidden="true" />
            {/* "All 15": the count says how long the list is; the title names what it lists. */}
            <span>All {items.length}</span>
            <span className="sr-only">{' '}{pickerTitle.toLowerCase()}</span>
          </button>
        )}
      </div>
      {pickerTitle && pickerOpen && (
        <GlassModal
          open={pickerOpen}
          onClose={() => setPickerOpen(false)}
          title={pickerTitle}
          description={current ? `You are on ${current.label}.` : undefined}
          size="sm"
          bodyClassName="p-2 md:p-2 space-y-0"
        >
          <ul aria-label={pickerTitle} className="divide-y divide-border/60">
            {items.map((item, index) => {
              const active = item.id === activeId;
              // The sidebar's sections, as headings: named above their first page, and a hairline
              // where pages that sit in no section (Data health) follow.
              const before = items[index - 1]?.group;
              const heading = item.group && item.group !== before
                ? <span className="block px-3 pb-0.5 pt-2 text-micro font-medium uppercase tracking-wider text-muted-foreground" data-testid="sub-tab-group">{item.group}</span>
                : null;
              return (
                <li key={item.id} className={!item.group && before ? 'border-t-2 border-border' : undefined}>
                  {heading}
                  <button
                    type="button"
                    aria-current={active ? 'page' : undefined}
                    onClick={() => { setPickerOpen(false); if (!active) pick(item.id); }}
                    className={`flex w-full min-h-[44px] items-start gap-3 rounded-md px-3 py-2 text-left outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/50 ${active ? 'bg-muted' : ''}`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className={`block text-sm ${active ? 'font-medium text-foreground' : 'text-foreground'}`}>
                        {item.label}
                        {item.status && <span className="font-normal text-muted-foreground">{` · ${item.status}`}</span>}
                      </span>
                      {item.description && <span className="block text-xs text-muted-foreground">{item.description}</span>}
                    </span>
                    <Check className={`mt-0.5 h-4 w-4 shrink-0 ${active ? 'text-primary' : 'opacity-0'}`} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </GlassModal>
      )}
    </nav>
  );
}
