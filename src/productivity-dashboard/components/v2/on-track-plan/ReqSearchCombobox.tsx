/**
 * ReqSearchCombobox — searchable req selector with human-meaningful field search.
 *
 * Searches: req_title, req_id, recruiter display name, HM display name,
 * job_family, level, location_region.
 *
 * Keyboard: ArrowDown/Up to navigate, Enter to select, Escape to close.
 * The input is a `combobox` that owns the listbox: every option carries a
 * stable id and the input points `aria-activedescendant` at the highlighted
 * one, so a screen reader announces the option the arrow keys landed on.
 */

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Search, X, ChevronDown } from 'lucide-react';
import type { Requisition, User } from '../../../types/entities';
import type { ReqHealthAssessment } from '../../../types/dataHygieneTypes';
import { ReqHealthStatus } from '../../../types/dataHygieneTypes';
import { ownReqNumber, reqHeading } from '../../../services/reqDisplay';
import { ReqNumberText } from '../../common/ReqNumberText';
import { Badge, Button, IconButton, Input, type ControlTone } from '../../common/controls';
import { TinyLabel } from '../HeadingsV2';
import { useMask } from '../../../contexts/DataMaskingContext';
import { Popover, PopoverAnchor, PopoverContent } from '../../../../components/ui/popover';
import { useOverlayTransition } from '../../common/overlay/useOverlayTransition';
import { POPOVER_MOTION, POPOVER_MOTION_OPEN, POPOVER_MOTION_CLOSED } from '../../common/controls/controlStyles';

/**
 * One req-health presentation for the whole feature: a kit `Badge` pill.
 * Exported so the triage grid renders the same data the same way.
 */
export const REQ_HEALTH_BADGE: Record<ReqHealthStatus, { label: string; tone: ControlTone }> = {
  [ReqHealthStatus.ZOMBIE]: { label: 'Zombie', tone: 'destructive' },
  [ReqHealthStatus.AT_RISK]: { label: 'At risk', tone: 'destructive' },
  [ReqHealthStatus.STALLED]: { label: 'Stalled', tone: 'warning' },
  [ReqHealthStatus.ACTIVE]: { label: 'Active', tone: 'success' },
};

interface ReqHealthBadgeProps {
  status?: ReqHealthStatus;
  /** Drop the badge entirely for a healthy req (the selector's convention). */
  hideActive?: boolean;
}

export function ReqHealthBadge({ status, hideActive = false }: ReqHealthBadgeProps) {
  if (!status) return null;
  if (hideActive && status === ReqHealthStatus.ACTIVE) return null;
  const badge = REQ_HEALTH_BADGE[status];
  return (
    <Badge tone={badge.tone} className="shrink-0">
      {badge.label}
    </Badge>
  );
}

interface ReqSearchComboboxProps {
  reqs: Requisition[];
  /** Render without its own glass panel, for embedding inside another panel. */
  bare?: boolean;
  /**
   * The req switcher in the page header: just the search field and Clear.
   * The selected req is the page's own title, so it is not repeated here.
   */
  compact?: boolean;
  /** The switcher as a phone's own control row: as wide as the page. */
  fullWidth?: boolean;
  /**
   * The open req, named in full while the switcher is closed (number and
   * title, over as many lines as it takes); a tap turns it into the search.
   * A phone's plan then needs no title of its own above the stage plan. It is
   * passed in, as it may sit outside the filtered `reqs`.
   */
  openReq?: Requisition | null;
  healthMap: Map<string, ReqHealthAssessment>;
  /** Active candidates per req; left out, the option shows no count. */
  candidateCountMap?: Map<string, number>;
  /** Placeholder for the search field. */
  placeholder?: string;
  selectedReqId: string | null;
  onSelect: (reqId: string) => void;
  onClear: () => void;
  users: User[];
}

export function ReqSearchCombobox({
  reqs,
  healthMap,
  candidateCountMap,
  placeholder,
  selectedReqId,
  onSelect,
  onClear,
  users,
  bare = false,
  compact = false,
  fullWidth = false,
  openReq = null,
}: ReqSearchComboboxProps) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  // With the open req named, the search shows only while it is in use.
  const [searching, setSearching] = useState(false);
  const nameRef = useRef<HTMLButtonElement>(null);
  const { mounted, visible } = useOverlayTransition(open, { durationMs: 150 });
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const optionId = (idx: number) => `${listboxId}-opt-${idx}`;

  // Build user name lookup once. Names are masked here so the option text and
  // the search index agree with what the reader sees.
  const { mask } = useMask();
  const userNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const u of users) m.set(u.user_id, mask(u.name, 'name'));
    return m;
  }, [users, mask]);

  // Build searchable text per req (lowercased)
  const searchableReqs = useMemo(() =>
    reqs.map(r => ({
      req: r,
      searchText: [
        r.req_id,
        r.req_title,
        userNameMap.get(r.recruiter_id) ?? '',
        userNameMap.get(r.hiring_manager_id) ?? '',
        r.job_family,
        r.level,
        r.location_region,
      ].join(' ').toLowerCase(),
    })),
    [reqs, userNameMap]
  );

  const filtered = useMemo(() => {
    if (!query.trim()) return searchableReqs;
    const q = query.toLowerCase().trim();
    return searchableReqs.filter(sr => sr.searchText.includes(q));
  }, [searchableReqs, query]);

  // Reset highlight when filtered list changes
  useEffect(() => { setHighlightIdx(-1); }, [filtered]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setHighlightIdx(prev => Math.min(prev + 1, filtered.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      setHighlightIdx(prev => prev <= 0 ? filtered.length - 1 : prev - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (open && highlightIdx >= 0 && highlightIdx < filtered.length) {
        onSelect(filtered[highlightIdx].req.req_id);
        setOpen(false);
        setQuery('');
      }
    } else if (e.key === 'Escape') {
      if (open) { e.preventDefault(); e.stopPropagation(); }
      setOpen(false);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  }, [filtered, highlightIdx, onSelect, open]);

  // Scroll highlighted item into view
  useEffect(() => {
    if (highlightIdx < 0 || !listRef.current) return;
    const items = listRef.current.querySelectorAll('[data-req-item]');
    const item = items[highlightIdx] as HTMLElement | undefined;
    const list = listRef.current;
    if (!item) return;
    if (item.offsetTop < list.scrollTop) list.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = item.offsetTop + item.offsetHeight - list.clientHeight;
    }
  }, [highlightIdx]);

  const selectedReq = selectedReqId
    ? reqs.find(r => r.req_id === selectedReqId) ?? null
    : null;

  const listboxOpen = open;

  // The name shows while the switcher is not being used. A tap shows the
  // search and focuses it inside the same tap (a phone raises its keyboard
  // only then); once the list closes it is the name again, and focus that
  // was in the search goes back to the name.
  const namedReq = openReq;
  const showName = !!namedReq && !searching;
  const startSearch = () => {
    flushSync(() => { setSearching(true); setOpen(true); });
    inputRef.current?.focus();
  };
  useEffect(() => {
    if (searching && !open) { setSearching(false); setQuery(''); }
  }, [open, searching]);
  useEffect(() => {
    if (!searching && document.activeElement === inputRef.current) nameRef.current?.focus();
  }, [searching]);

  // The full selector keeps a labelled Clear beside its "Requisition" caption.
  // In the header switcher Clear lives inside the field as a 44px X, so the
  // switcher is one control as wide as its column and never a row that can
  // push past a 320px screen.
  const clearButton = selectedReqId && !compact ? (
    <Button
      variant="ghost"
      size="sm"
      icon={X}
      onClick={onClear}
      aria-label="Clear selection"
    >
      Clear
    </Button>
  ) : null;
  const inlineClear = selectedReqId && compact;

  return (
    <div
      className={compact ? (fullWidth ? 'w-full' : 'w-72 max-w-full') : bare ? '' : 'glass-panel p-4'}
      data-req-combobox
    >
      {!compact && (
        <div className="flex items-center justify-between mb-2">
          <TinyLabel>Requisition</TinyLabel>
          {clearButton}
        </div>
      )}

      {/* Selected req summary */}
      {selectedReq && !compact && (
        <div className="mb-2 px-3 py-2 rounded-md bg-muted/50 border border-border flex items-center justify-between min-h-[44px]">
          <div className="min-w-0 flex-1">
            <span
              className="text-sm font-medium text-foreground truncate block"
              title={reqHeading(selectedReq)}
            >
              {ownReqNumber(selectedReq) ? <><ReqNumberText req={selectedReq} /> — {selectedReq.req_title}</> : selectedReq.req_title}
            </span>
            <span className="text-xs text-muted-foreground">
              {[
                selectedReq.job_family,
                selectedReq.level,
                userNameMap.get(selectedReq.hiring_manager_id)
                  ? `HM: ${userNameMap.get(selectedReq.hiring_manager_id)}`
                  : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
          <ReqHealthBadge status={healthMap.get(selectedReq.req_id)?.status} hideActive />
        </div>
      )}

      {/* The open req, named in full, until the switcher is used. */}
      {namedReq && showName && (
        <div className="flex items-start gap-1 rounded-lg border border-border bg-muted">
          <button
            ref={nameRef}
            type="button"
            onClick={startSearch}
            aria-label={`Switch requisition. Open now: ${reqHeading(namedReq)}`}
            className="min-h-[44px] min-w-0 flex-1 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {ownReqNumber(namedReq) ? <><ReqNumberText req={namedReq} /> — {namedReq.req_title}</> : namedReq.req_title}
          </button>
          <IconButton onClick={onClear} aria-label="Clear selection">
            <X className="w-4 h-4" aria-hidden="true" />
          </IconButton>
        </div>
      )}

      {/* Search input */}
      <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
      <div className={showName ? 'sr-only' : compact ? 'w-full' : undefined} aria-hidden={showName || undefined}>
      <Input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder ?? (compact ? 'Switch requisition…' : 'Search by title, ID, recruiter, HM...')}
        leadingIcon={Search}
        role="combobox"
        aria-expanded={listboxOpen}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={
          listboxOpen && highlightIdx >= 0 && highlightIdx < filtered.length ? optionId(highlightIdx) : undefined
        }
        aria-label="Search requisitions"
        tabIndex={showName ? -1 : undefined}
        className={inlineClear ? 'pr-[5.5rem]' : undefined}
        trailingSlot={showName ? undefined : (
          <>
            {inlineClear && (
              <IconButton onClick={onClear} aria-label="Clear selection">
                <X className="w-4 h-4" aria-hidden="true" />
              </IconButton>
            )}
            <IconButton
              onClick={() => setOpen(!open)}
              tabIndex={-1}
              aria-label="Toggle dropdown"
            >
              <ChevronDown className="w-4 h-4" />
            </IconButton>
          </>
        )}
      />
      </div>
      </PopoverAnchor>

      {mounted && (
        <PopoverContent
          forceMount
          motion="manual"
          align={compact ? 'end' : 'start'}
          collisionPadding={16}
          aria-label="Choose a requisition"
          aria-hidden={!open || undefined}
          onOpenAutoFocus={event => event.preventDefault()}
          onCloseAutoFocus={event => event.preventDefault()}
          onInteractOutside={event => {
            if (event.target instanceof Element && event.target.closest('[data-req-combobox]')) event.preventDefault();
          }}
          style={{ pointerEvents: open ? undefined : 'none' }}
          className={`${compact ? 'w-[28rem]' : 'w-[var(--radix-popover-trigger-width)]'} max-w-[calc(100vw-2rem)] max-h-[min(380px,var(--radix-popover-content-available-height))] flex flex-col overflow-hidden p-2 ${POPOVER_MOTION} ${visible ? POPOVER_MOTION_OPEN : POPOVER_MOTION_CLOSED}`}
        >

      {/* Match count */}
        <div role="status" className="shrink-0 text-xs text-muted-foreground px-2 pb-2">
          {filtered.length} of {reqs.length} reqs
        </div>

      {/* Dropdown */}
        <div
          ref={listRef}
          id={listboxId}
          role="listbox"
          aria-label="Requisitions"
          className="relative min-h-0 overflow-y-auto overscroll-contain rounded-lg"
        >
          {filtered.map(({ req }, idx) => {
            const health = healthMap.get(req.req_id);
            const count = candidateCountMap ? candidateCountMap.get(req.req_id) ?? 0 : null;
            const recruiterName = userNameMap.get(req.recruiter_id);
            const hmName = userNameMap.get(req.hiring_manager_id);
            const isHighlighted = idx === highlightIdx;
            const isSelected = req.req_id === selectedReqId;

            return (
              <button
                key={req.req_id}
                id={optionId(idx)}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={isSelected}
                data-req-item
                onMouseDown={event => event.preventDefault()}
                onClick={() => { onSelect(req.req_id); setOpen(false); setQuery(''); }}
                className={`
                  w-full text-left px-3 py-2 min-h-[44px] transition-colors
                  outline-none focus-visible:ring-2 focus-visible:ring-ring/50
                  ${isHighlighted ? 'bg-muted/80' : 'hover:bg-muted/50'}
                  ${isSelected ? 'bg-primary/5' : ''}
                  ${idx > 0 ? 'border-t border-border/30' : ''}
                `}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-foreground break-words">
                      {ownReqNumber(req) ? <><ReqNumberText req={req} /> — {req.req_title}</> : req.req_title}
                    </div>
                    <div className="text-xs text-muted-foreground break-words">
                      {[
                        req.job_family,
                        req.level,
                        recruiterName ? `Rec: ${recruiterName}` : null,
                        hmName ? `HM: ${hmName}` : null,
                        count === null ? null : `${count} active`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                  <ReqHealthBadge status={health?.status} hideActive />
                </div>
              </button>
            );
          })}
      {/* Nothing to search: no open req survived the active filters. */}
      {reqs.length === 0 && (
        <div role="option" aria-disabled="true" aria-selected="false" className="p-3 text-sm text-muted-foreground text-center">
          No open reqs to plan. Clear or widen the dashboard filters to see reqs here.
        </div>
      )}

      {/* No results */}
      {reqs.length > 0 && filtered.length === 0 && query.trim() && (
        <div role="option" aria-disabled="true" aria-selected="false" className="p-3 text-sm text-muted-foreground text-center">
          No reqs match &ldquo;{query}&rdquo;
        </div>
      )}
        </div>
        </PopoverContent>
      )}
      </Popover>
    </div>
  );
}
