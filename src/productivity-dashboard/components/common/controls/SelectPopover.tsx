/**
 * SelectPopover — the multi-value picker.
 *
 * Extracted verbatim (behaviour-wise) from `FilterBar`'s `FilterDropdown`,
 * which was already the app's best dropdown: Radix `Popover`, a real
 * `role="listbox"`, options that stay real buttons in the tab order, roving
 * ArrowUp/ArrowDown/Home/End on top, and a match count per option.
 *
 * The surface is the shared glass popover: `glass-panel` at `OVERLAY_Z.panel`
 * with a 150ms fade+scale driven by `useOverlayTransition`, so it belongs to
 * the same overlay family as the drawers and modals.
 *
 * For a single value, use `Select` instead — also a Radix popover listbox on
 * the same glass surface, not a native `<select>`.
 *
 * On a phone the picker is a sheet (`GlassDrawer`), not an anchored popover:
 * a popover closes on the first touch outside it, so a finger could neither
 * scroll the page nor reach options past the fold. The sheet owns its own
 * scrolling, locks the page behind it, and closes on Done.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../../../../components/ui/popover';
import { cn } from '../../../../lib/utils';
import { useOverlayTransition } from '../overlay/useOverlayTransition';
import { GlassDrawer } from '../overlay/GlassDrawer';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { CheckboxIndicator } from './Checkbox';
import { Button } from './Button';
import {
  POPOVER_MOTION,
  POPOVER_MOTION_CLOSED,
  POPOVER_MOTION_OPEN,
  POPOVER_SURFACE,
} from './controlStyles';

/** How long the popover takes to fade and scale in or out. */
export const POPOVER_TRANSITION_MS = 150;

export interface SelectPopoverOption {
  value: string;
  label: string;
  /** How many records match this option under the other active filters. */
  count?: number;
}

export interface SelectPopoverProps {
  /** Names the trigger and the listbox ("All Function", "Function options"). */
  label: string;
  options: SelectPopoverOption[];
  selectedValues: string[];
  onToggle: (value: string) => void;
  /** Renders the trigger text when exactly one value is selected. */
  displayValue?: (value: string) => string;
  className?: string;
  maxVisibleOptions?: number;
  ariaLabel?: string;
  disabled?: boolean;
  /** Trigger text with nothing selected. Default "All <label>"; "All" when a visible label already names the list. */
  emptyText?: string;
  /** What each option's count counts ("2 reqs"). Without it the count prints bare, "(2)". */
  countUnit?: { one: string; other: string };
}

export function SelectPopover({
  label,
  options,
  selectedValues,
  onToggle,
  displayValue = (v) => v,
  className,
  maxVisibleOptions,
  ariaLabel,
  disabled = false,
  emptyText,
  countUnit,
}: SelectPopoverProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const isMobile = useIsMobile();
  const listRef = useRef<HTMLDivElement>(null);
  const { mounted, visible } = useOverlayTransition(open, {
    durationMs: POPOVER_TRANSITION_MS,
  });
  useEffect(() => { if (!mounted && !open) setQuery(''); }, [mounted, open]);
  /** Roving arrow-key navigation across the options (ArrowDown/Up wrap,
   *  Home/End jump). Options stay real buttons in the tab order, so Tab still
   *  reaches them; this only adds the listbox keyboard contract on top. */
  const handleListKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof HTMLInputElement && (e.key === 'Home' || e.key === 'End')) return;
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') {
      return;
    }
    const items = Array.from(
      listRef.current?.querySelectorAll<HTMLButtonElement>('button[role="option"]:not(:disabled)') ?? []
    );
    if (items.length === 0) return;
    e.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: number;
    if (e.key === 'Home') {
      next = 0;
    } else if (e.key === 'End') {
      next = items.length - 1;
    } else if (e.key === 'ArrowDown') {
      next = current < 0 ? 0 : (current + 1) % items.length;
    } else {
      next = current <= 0 ? items.length - 1 : current - 1;
    }
    items[next].focus();
  }, []);

  const triggerText =
    selectedValues.length === 0
      ? emptyText ?? `All ${label}`
      : selectedValues.length === 1
        ? displayValue(selectedValues[0])
        : `${selectedValues.length} selected`;

  // A bare "All" says nothing out of sight of its label: the trigger's name
  // then carries the list's name.
  const triggerName = ariaLabel ?? (selectedValues.length === 0 && emptyText !== undefined ? `All ${label.toLowerCase()}` : undefined);

  const triggerClass = cn(
    'inline-flex items-center justify-between gap-2 whitespace-nowrap rounded-lg text-xs font-medium',
    'transition-colors min-h-[44px] px-3 bg-transparent border hover:bg-muted/50 w-full',
    'outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
    selectedValues.length > 0 ? 'border-accent/50 text-accent' : 'border-border text-foreground',
    className,
  );

  if (isMobile) {
    return (
      <>
        <button type="button" aria-label={triggerName} disabled={disabled} aria-haspopup="dialog" aria-expanded={open} className={triggerClass} onClick={() => setOpen(true)}>
          <span className="truncate">{triggerText}</span>
          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
        </button>
        <GlassDrawer
          open={open}
          title={label}
          subtitle="Filter"
          description={selectedValues.length > 0 ? `${selectedValues.length} selected` : `Choose one or more ${label.toLowerCase()} values.`}
          onClose={() => setOpen(false)}
          size="sm"
          bodyClassName="space-y-2"
          footer={<Button variant="primary" onClick={() => setOpen(false)} fullWidthOnMobile>Done</Button>}
        >
          <div onKeyDown={handleListKeyDown}>
            <OptionList
              label={label}
              options={options}
              query={query}
              onQuery={setQuery}
              selectedValues={selectedValues}
              onToggle={onToggle}
              listRef={listRef}
              listClassName=""
              maxVisibleOptions={maxVisibleOptions}
              countUnit={countUnit}
            />
          </div>
        </GlassDrawer>
      </>
    );
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={triggerName}
        disabled={disabled}
        aria-haspopup="dialog"
        className={cn(
          'inline-flex items-center justify-between gap-2 whitespace-nowrap rounded-lg text-xs font-medium',
          'transition-colors min-h-[44px] px-3 bg-transparent border hover:bg-muted/50 w-full',
          'outline-none focus-visible:ring-2 focus-visible:ring-ring/50',
          selectedValues.length > 0
            ? 'border-accent/50 text-accent'
            : 'border-border text-foreground',
          className,
        )}
      >
        <span className="truncate">{triggerText}</span>
        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
      </PopoverTrigger>
      {mounted && (
        <PopoverContent
          forceMount
          motion="manual"
          className={cn(
            'w-[min(320px,calc(100vw-2rem))] max-h-[var(--radix-popover-content-available-height)] flex flex-col overflow-hidden p-2 origin-top',
            POPOVER_SURFACE,
            POPOVER_MOTION,
            visible ? POPOVER_MOTION_OPEN : POPOVER_MOTION_CLOSED,
          )}
          aria-label={`Choose ${label.toLowerCase()}`}
          aria-hidden={!open || undefined}
          style={{ pointerEvents: open ? undefined : 'none' }}
          align="start"
          collisionPadding={16}
          onKeyDown={handleListKeyDown}
        >
          <OptionList
            label={label}
            options={options}
            query={query}
            onQuery={setQuery}
            selectedValues={selectedValues}
            onToggle={onToggle}
            listRef={listRef}
            listClassName="max-h-[280px]"
            maxVisibleOptions={maxVisibleOptions}
            countUnit={countUnit}
          />
        </PopoverContent>
      )}
    </Popover>
  );
}

interface OptionListProps {
  label: string;
  options: SelectPopoverOption[];
  query: string;
  onQuery: (q: string) => void;
  selectedValues: string[];
  onToggle: (value: string) => void;
  listRef: React.RefObject<HTMLDivElement>;
  /** Height cap for the anchored popover; the sheet scrolls itself and passes none. */
  listClassName: string;
  maxVisibleOptions?: number;
  countUnit?: { one: string; other: string };
}

/** The search box and the listbox, shared by the popover and the phone sheet. */
function OptionList({ label, options, query, onQuery, selectedValues, onToggle, listRef, listClassName, maxVisibleOptions, countUnit }: OptionListProps) {
  const visibleOptions = options.filter(option => `${option.label} ${option.value}`.toLowerCase().includes(query.trim().toLowerCase()));
  const limit = maxVisibleOptions && Number.isFinite(maxVisibleOptions) ? Math.max(1, Math.floor(maxVisibleOptions)) : visibleOptions.length;
  return (
    <>
          {options.length > 8 && (
            <input
              type="search"
              aria-label={`Search ${label.toLowerCase()}`}
              placeholder={`Search ${label.toLowerCase()}…`}
              value={query}
              onChange={event => onQuery(event.target.value)}
              className="mb-2 min-h-11 w-full shrink-0 rounded-lg border border-input bg-background/40 px-3 text-base md:text-sm text-foreground placeholder:text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          )}
          <div
            ref={listRef}
            role="listbox"
            aria-multiselectable="true"
            aria-label={`${label} options`}
            className={cn('space-y-1 min-h-0 overflow-y-auto overscroll-contain', listClassName)}
          >
            {visibleOptions.length === 0 && <div role="option" aria-selected="false" aria-disabled="true" className="p-3 text-sm text-muted-foreground">No matches. Try another search.</div>}
            {visibleOptions.slice(0, limit).map((option) => {
              const isSelected = selectedValues.includes(option.value);
              const matchCount = option.count ?? 0;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onToggle(option.value);
                  }}
                  className="w-full flex items-center gap-2 px-2 min-h-[44px] rounded-lg text-left cursor-pointer select-none transition-colors hover:bg-muted/50 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  <CheckboxIndicator checked={isSelected} />
                  <span
                    className={cn(
                      'text-sm truncate flex-1',
                      matchCount > 0 ? 'text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {option.label}
                  </span>
                  {option.count !== undefined && (
                    <span
                      className={cn(
                        'text-micro tabular-nums',
                        'text-muted-foreground',
                      )}
                    >
                      {countUnit
                        ? `${matchCount.toLocaleString()} ${matchCount === 1 ? countUnit.one : countUnit.other}`
                        : `(${matchCount})`}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {visibleOptions.length > limit && <p role="status" className="px-2 pt-2 text-xs text-muted-foreground">Showing {limit} of {visibleOptions.length.toLocaleString()} matches. Search by name or account ID to narrow the list.</p>}
    </>
  );
}

export default SelectPopover;
