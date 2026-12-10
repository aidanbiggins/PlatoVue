/**
 * SelectV2
 *
 * Single-select dropdown in the V2 visual language: token colours, 44px touch
 * target, glass popover, keyboard operable (Arrow keys / Home / End / Enter /
 * Escape / type-to-filter). Built because the scenario forms were the last
 * place still rendering a raw <select>, which ignores the app's theme and
 * cannot show a second line of context per option.
 *
 * The listbox renders through a portal to `document.body` and is positioned
 * from the trigger's box. It used to render inline, so any `overflow-x-auto`
 * table wrapper (the mapping tables, the Greenhouse tables) clipped the menu —
 * which is why five native `<select>`s could not migrate onto it.
 *
 * On a phone the list is a sheet (`GlassDrawer`), the way `SelectPopover`
 * already presents: a popover under the trigger had room for one to three
 * options once the keyboard came up, and ran behind the tab bar. The sheet
 * has 44px rows, lets a long hint wrap to two lines, and does not focus its
 * filter box: the list is in view first, and the keyboard comes up only when
 * the user taps the box. On any touch screen (an iPad gets the popover) the
 * filter box waits for a tap for the same reason.
 *
 * Accessibility: the trigger is a combobox that owns a listbox. Pass
 * `labelledBy` (the id of the visible label) so screen readers — and
 * getByLabelText in tests — resolve its name. React portals propagate events
 * through the component tree, so the wrapper's `onKeyDown` still sees keys
 * pressed inside the menu.
 */

import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import { getOverlayPopoverZ } from './overlay/useOverlayLayer';
import { useOverlayTransition } from './overlay/useOverlayTransition';
import { GlassDrawer } from './overlay/GlassDrawer';
import { useIsMobile } from '../../hooks/useIsMobile';
import { TinyLabel } from '../v2/HeadingsV2';

/** Gap between the trigger and the menu, and the margin kept off the viewport edge. */
/**
 * A label's text as a screen reader speaks it: the kit `Field` adds an
 * aria-hidden "*" for a required field, which would title the sheet
 * "Job family*".
 */
function spokenLabelText(label: Element): string {
  const copy = label.cloneNode(true) as Element;
  copy.querySelectorAll('[aria-hidden="true"]').forEach(node => node.remove());
  return copy.textContent?.replace(/\s+/g, ' ').trim() || '';
}

const MENU_OFFSET = 4;
const VIEWPORT_MARGIN = 12;
/** The menu's preferred height; it shrinks to the room available. */
const PREFERRED_MENU_HEIGHT = 256;
const MIN_MENU_HEIGHT = 160;

/** A finger, not a mouse: focusing a text box would raise the keyboard over the list. */
const isCoarsePointer = () =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

export interface SelectV2Option {
  value: string;
  label: string;
  /** Secondary line: utilization, req counts, a short description. */
  hint?: string;
  /**
   * Trailing status label rendered beside the option's name — a `Badge`, never
   * a control. Used by the AI model picker to mark the newest model of each
   * family as "Latest".
   */
  badge?: React.ReactNode;
  disabled?: boolean;
  /**
   * Optional category. Consecutive options sharing a group render under one
   * `TinyLabel` header — the AI model picker's provider categories, say.
   * Options with no group render bare.
   */
  group?: string;
}

export interface SelectV2Props {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: SelectV2Option[];
  /** Shown when nothing is selected. Also the empty-value option's label. */
  placeholder?: string;
  /** Id of the visible <label> element. */
  labelledBy?: string;
  /** Allow clearing back to '' (adds the placeholder as a real option). */
  allowEmpty?: boolean;
  /** Force the filter box on or off. Defaults to on above 8 options. */
  searchable?: boolean;
  maxVisibleOptions?: number;
  /**
   * Render `group` headers. Defaults to on as soon as any option carries a
   * group, so an existing caller gains nothing it did not ask for.
   */
  groups?: boolean;
  disabled?: boolean;
  className?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
  'aria-required'?: boolean;
}

interface MenuPosition {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  /** True when the menu opens upward because there is no room below. */
  flipped: boolean;
}

export function SelectV2({
  id,
  value,
  onChange,
  options,
  placeholder = 'Select...',
  labelledBy,
  allowEmpty = false,
  searchable,
  maxVisibleOptions,
  groups,
  disabled = false,
  className = '',
  'aria-describedby': describedBy,
  'aria-invalid': invalid,
  'aria-required': required,
}: SelectV2Props) {
  const [open, setOpen] = useState(false);
  const isMobile = useIsMobile();
  const { mounted, visible } = useOverlayTransition(open && !isMobile, { durationMs: 150 });
  // The sheet's title: the field's own visible label, read when it opens.
  const [sheetTitle, setSheetTitle] = useState('');
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [position, setPosition] = useState<MenuPosition | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listId = `${useId()}-listbox`;

  const allOptions = useMemo<SelectV2Option[]>(
    () => (allowEmpty ? [{ value: '', label: placeholder }, ...options] : options),
    [allowEmpty, options, placeholder]
  );

  const optionLimit = maxVisibleOptions && Number.isFinite(maxVisibleOptions) && maxVisibleOptions > 0 ? Math.max(1, Math.floor(maxVisibleOptions)) : null;
  const showSearch = (optionLimit !== null && allOptions.length > optionLimit) || (searchable ?? options.length > 8);
  const showGroups = groups ?? options.some(o => o.group);

  const matchingOptions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allOptions;
    return allOptions.filter(
      o => o.label.toLowerCase().includes(q) || (o.hint ?? '').toLowerCase().includes(q)
    );
  }, [allOptions, query]);

  const selected = allOptions.find(o => o.value === value);
  const visibleOptions = useMemo(() => {
    if (!optionLimit || matchingOptions.length <= optionLimit) return matchingOptions;
    const bounded = matchingOptions.slice(0, optionLimit);
    if (!query.trim() && selected && !bounded.some(option => option.value === selected.value)) bounded[bounded.length - 1] = selected;
    return bounded;
  }, [matchingOptions, optionLimit, query, selected]);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
  }, []);

  const openList = useCallback(() => {
    if (disabled) return;
    triggerRef.current?.focus({ preventScroll: true });
    const index = visibleOptions.findIndex(option => option.value === value && !option.disabled);
    setActiveIndex(index >= 0 ? index : visibleOptions.findIndex(option => !option.disabled));
    // The field's name: the element `labelledBy` points at, else a
    // `<label for>` beside it (a kit `Field` labels the trigger that way).
    const labelNode = (labelledBy && document.getElementById(labelledBy))
      || Array.from(document.getElementsByTagName('label')).find(label => id && label.htmlFor === id);
    setSheetTitle(labelNode ? spokenLabelText(labelNode) : '');
    setOpen(true);
  }, [disabled, value, visibleOptions, labelledBy, id]);

  const commit = useCallback(
    (option: SelectV2Option | undefined) => {
      if (!option || option.disabled) return;
      onChange(option.value);
      close();
      triggerRef.current?.focus();
    },
    [close, onChange]
  );

  // Position the menu against the trigger. `position: fixed` + viewport
  // coordinates is what lets it escape a clipping `overflow` ancestor.
  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop || 0;
    const viewportLeft = viewport?.offsetLeft || 0;
    const viewportHeight = viewport?.height || window.innerHeight;
    const viewportWidth = viewport?.width || window.innerWidth;
    const roomBelow = viewportTop + viewportHeight - rect.bottom - VIEWPORT_MARGIN - MENU_OFFSET;
    const roomAbove = rect.top - viewportTop - VIEWPORT_MARGIN - MENU_OFFSET;
    const flipped = roomBelow < MIN_MENU_HEIGHT && roomAbove > roomBelow;
    const room = Math.max(0, flipped ? roomAbove : roomBelow);
    const width = Math.min(rect.width, Math.max(0, viewportWidth - VIEWPORT_MARGIN * 2));
    setPosition({
      top: flipped ? rect.top - MENU_OFFSET : rect.bottom + MENU_OFFSET,
      left: Math.max(viewportLeft + VIEWPORT_MARGIN, Math.min(rect.left, viewportLeft + viewportWidth - VIEWPORT_MARGIN - width)),
      width,
      maxHeight: Math.min(PREFERRED_MENU_HEIGHT + (showSearch ? 64 : 0), room),
      flipped,
    });
  }, [showSearch]);

  useLayoutEffect(() => {
    if (!open || isMobile) return undefined;
    updatePosition();
    // `true` so a scroll in any ancestor (a table's overflow container, the
    // page) moves the menu with its trigger.
    window.addEventListener('scroll', updatePosition, true);
    window.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('resize', updatePosition);
    window.visualViewport?.addEventListener('scroll', updatePosition);
    return () => {
      window.removeEventListener('scroll', updatePosition, true);
      window.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('resize', updatePosition);
      window.visualViewport?.removeEventListener('scroll', updatePosition);
    };
  }, [open, isMobile, updatePosition]);

  // Close when a click lands outside both the trigger and the portalled menu.
  // The phone sheet closes from its own backdrop and close button.
  useEffect(() => {
    if (!open || isMobile) return undefined;
    function handlePointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (wrapperRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      close();
    }
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open, isMobile, close]);

  useEffect(() => {
    if (open && showSearch && !isMobile && !isCoarsePointer()) searchRef.current?.focus();
  }, [open, mounted, showSearch, isMobile]);

  useEffect(() => {
    setActiveIndex(current => visibleOptions[current] && !visibleOptions[current].disabled
      ? current : visibleOptions.findIndex(option => !option.disabled));
  }, [visibleOptions]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    const option = document.getElementById(`${listId}-option-${activeIndex}`);
    const list = document.getElementById(listId);
    if (!option || !list) return;
    const optionBounds = option.getBoundingClientRect();
    const listBounds = list.getBoundingClientRect();
    if (optionBounds.top < listBounds.top) list.scrollTop -= listBounds.top - optionBounds.top;
    else if (optionBounds.bottom > listBounds.bottom) list.scrollTop += optionBounds.bottom - listBounds.bottom;
  }, [open, activeIndex, listId]);

  const nextEnabledIndex = (start: number, direction: number) => {
    for (let index = start; index >= 0 && index < visibleOptions.length; index += direction) {
      if (!visibleOptions[index].disabled) return index;
    }
    return activeIndex;
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (disabled || event.nativeEvent.isComposing) return;
    // In the sheet the arrow keys drive the list only from the filter box;
    // the options are focusable rows that answer Enter and Space themselves,
    // and the sheet's own trap handles Escape and Tab.
    if (isMobile && open && event.target !== searchRef.current) return;

    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openList();
      }
      return;
    }

    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setActiveIndex(nextEnabledIndex(activeIndex + 1, 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setActiveIndex(nextEnabledIndex(activeIndex - 1, -1));
        break;
      case 'Home':
        event.preventDefault();
        setActiveIndex(nextEnabledIndex(0, 1));
        break;
      case 'End':
        event.preventDefault();
        setActiveIndex(nextEnabledIndex(visibleOptions.length - 1, -1));
        break;
      case 'Enter':
        event.preventDefault();
        commit(visibleOptions[activeIndex]);
        break;
      case 'Escape':
        event.preventDefault();
        close();
        triggerRef.current?.focus();
        break;
      case 'Tab':
        // In the sheet, Tab moves between its close button, filter box and
        // options (the sheet's focus trap owns it).
        if (isMobile) break;
        close();
        triggerRef.current?.focus({ preventScroll: true });
        break;
      default:
        break;
    }
  };

  const renderOption = (option: SelectV2Option, index: number) => {
    const isSelected = option.value === value;
    const isActive = index === activeIndex;
    // The sheet is full width, so a name wraps and a hint gets two lines
    // instead of being cut to "not in the pro…".
    const wrap = isMobile;
    return (
      <li
        key={option.value || '__empty__'}
        id={`${listId}-option-${index}`}
        role="option"
        aria-selected={isSelected}
        aria-disabled={option.disabled || undefined}
        onMouseEnter={() => { if (!option.disabled) setActiveIndex(index); }}
        onClick={() => commit(option)}
        tabIndex={wrap && !option.disabled ? 0 : undefined}
        onKeyDown={wrap ? event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          commit(option);
        } : undefined}
        className={`flex items-start gap-2 px-3 py-2 min-h-[44px] text-sm cursor-pointer rounded-lg transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
          isActive ? 'bg-muted/50' : ''
        } ${option.disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
      >
        <span className="flex-1 min-w-0">
          <span className="flex items-center gap-2 min-w-0">
            <span className={`${wrap ? 'break-words' : 'truncate'} min-w-0 text-foreground`}>{option.label}</span>
            {option.badge ? <span className="shrink-0">{option.badge}</span> : null}
          </span>
          {option.hint && (
            <span className={`block ${wrap ? 'line-clamp-2' : 'truncate'} text-xs text-muted-foreground`}>{option.hint}</span>
          )}
        </span>
        {isSelected && <Check size={16} className="shrink-0 text-primary mt-0.5" aria-hidden="true" />}
      </li>
    );
  };

  /** Options in order, with a group header injected whenever the group changes. */
  const renderOptions = () => {
    if (!showGroups) return visibleOptions.map(renderOption);
    const nodes: React.ReactNode[] = [];
    let previousGroup: string | undefined;
    visibleOptions.forEach((option, index) => {
      if (option.group && option.group !== previousGroup) {
        nodes.push(
          <li key={`group-${option.group}`} role="presentation" className="px-3 pt-2 pb-1">
            <TinyLabel>{option.group}</TinyLabel>
          </li>
        );
      }
      previousGroup = option.group;
      nodes.push(renderOption(option, index));
    });
    return nodes;
  };

  const activeOptionId = open && activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined;

  const searchBox = showSearch ? (
    <input
      ref={searchRef}
      type="text"
      value={query}
      onChange={e => {
        setQuery(e.target.value);
        setActiveIndex(0);
      }}
      placeholder="Search..."
      aria-label="Filter options"
      aria-controls={listId}
      aria-autocomplete="list"
      aria-activedescendant={activeOptionId}
      autoCapitalize="off"
      autoCorrect="off"
      spellCheck={false}
      enterKeyHint="search"
      className="w-full px-3 min-h-[44px] text-base md:text-sm bg-muted border border-border rounded-lg text-foreground placeholder:text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50 transition-colors"
    />
  ) : null;

  const listbox = (maxHeight?: number) => (
    <ul
      id={listId}
      role="listbox"
      aria-labelledby={labelledBy}
      className={`min-h-0 overflow-y-auto overscroll-contain py-1 ${maxHeight === undefined ? 'flex-1' : ''}`}
      style={maxHeight === undefined ? undefined : { maxHeight }}
    >
      {visibleOptions.length === 0 && (
        <li className="px-3 py-2 text-sm text-muted-foreground">No matches</li>
      )}
      {renderOptions()}
    </ul>
  );

  const limitNote = matchingOptions.length > visibleOptions.length
    ? <p className="shrink-0 border-t border-border px-3 py-2 text-xs text-muted-foreground" role="status">Showing {visibleOptions.length} of {matchingOptions.length.toLocaleString()} options. Search to narrow the list.</p>
    : null;

  const menu = mounted ? (
    <div
      ref={menuRef}
      data-testid="selectv2-menu"
      data-overlay-branch={listId}
      aria-hidden={!open || undefined}
      className={`fixed flex flex-col overflow-hidden glass-panel glass-popover rounded-xl shadow-xl bg-popover text-popover-foreground transition-[opacity,transform] duration-150 motion-reduce:transition-none ${visible ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
      style={{
        zIndex: getOverlayPopoverZ(),
        top: position?.top ?? 0,
        left: position?.left ?? 0,
        width: position?.width || undefined,
        maxHeight: position?.maxHeight,
        transform: `${position?.flipped ? 'translateY(-100%) ' : ''}scale(${visible ? 1 : 0.98})`,
        transformOrigin: position?.flipped ? 'bottom left' : 'top left',
      }}
    >
      {searchBox && <div className="shrink-0 p-2 border-b border-border">{searchBox}</div>}
      {listbox(position?.maxHeight ?? PREFERRED_MENU_HEIGHT)}
      {limitNote}
    </div>
  ) : null;

  // In the phone sheet only the list scrolls: the filter box stays pinned at
  // the top, where it can still be reached on an 84-row list or in landscape
  // with the keyboard up. The list fills the sheet, so it takes no height cap.
  const sheet = isMobile ? (
    <GlassDrawer
      open={open}
      title={sheetTitle || placeholder}
      onClose={close}
      size="sm"
      bodyClassName="p-3 space-y-0 flex flex-col overflow-hidden"
    >
      <div data-testid="selectv2-sheet" data-overlay-branch={listId} className="flex min-h-0 flex-1 flex-col gap-2">
        {searchBox}
        {listbox()}
        {limitNote}
      </div>
    </GlassDrawer>
  ) : null;

  return (
    <div ref={wrapperRef} className={`relative ${className}`} onKeyDown={handleKeyDown}>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={open ? listId : undefined}
        aria-activedescendant={!showSearch ? activeOptionId : undefined}
        aria-labelledby={labelledBy}
        disabled={disabled}
        aria-describedby={describedBy}
        aria-invalid={invalid}
        aria-required={required}
        onClick={() => (open ? close() : openList())}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 min-h-[44px] text-base md:text-sm text-left bg-muted border border-border rounded-lg text-foreground transition-colors hover:bg-muted/80 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <span className={`truncate ${selected && selected.value !== '' ? 'text-foreground' : 'text-muted-foreground'}`}>
          {selected ? selected.label : placeholder}
        </span>
        <ChevronDown size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>

      {menu && createPortal(menu, document.body)}
      {sheet}
    </div>
  );
}

export default SelectV2;
