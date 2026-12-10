import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Requisition } from '../../types/entities';
import { GlassDrawer } from '../common/overlay/GlassDrawer';
import { Button, Input, Notice } from '../common/controls';
import { LabelTitle } from './HeadingsV2';
import { ReqNumberText } from '../common/ReqNumberText';

const PER_PAGE = 6;

interface Props {
  queues: Requisition[];
  savingId: string | null;
  error: string;
  disabled?: boolean;
  onRestore: (req: Requisition) => Promise<boolean>;
  /** A phone opens the list from the page's More menu: the page holds the open state and the list draws no button of its own. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Runs once the drawer has left: a menu-opened list hands focus back to the menu's button. */
  onAfterClose?: () => void;
}

export function OpenReqReviewQueues({ queues, savingId, error, disabled, onRestore, open: openProp, onOpenChange, onAfterClose }: Props) {
  const [ownOpen, setOwnOpen] = useState(false);
  const controlled = openProp !== undefined;
  const open = controlled ? openProp : ownOpen;
  const setOpen = (next: boolean) => { if (!controlled) setOwnOpen(next); onOpenChange?.(next); };
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [message, setMessage] = useState('');
  const searchRef = useRef<HTMLInputElement | null>(null);
  // A stable callback ref, so the search box takes focus the one time the
  // drawer body mounts — before the focus trap's frame would move focus to the
  // close button — and never again on a later render.
  const attachSearch = useCallback((node: HTMLInputElement | null) => {
    searchRef.current = node;
    node?.focus();
  }, []);
  const matches = useMemo(() => queues.filter(req => `${req.req_title} ${req.req_number || ''} ${req.req_id}`.toLowerCase().includes(search.trim().toLowerCase())), [queues, search]);
  const safePage = Math.min(page, Math.max(0, Math.ceil(matches.length / PER_PAGE) - 1));
  // Opened from a menu, it starts fresh the way its own button starts it.
  useEffect(() => { if (controlled && openProp) { setSearch(''); setPage(0); setMessage(''); } }, [controlled, openProp]);
  const restore = async (req: Requisition) => {
    if (await onRestore(req)) {
      setMessage(`${req.req_title} restored to hiring for your workspace.`);
      searchRef.current?.focus();
    }
  };
  // No queues, no shortcut: a zero badge beside the page's actions is noise.
  // It stays while its drawer is open, so restoring the last queue does not
  // pull the list out from under the reader.
  return <>
    {!controlled && (queues.length > 0 || (open && !disabled)) && <Button variant="ghost" disabled={disabled} aria-label={`Review queues (${queues.length})`} onClick={() => { setSearch(''); setPage(0); setMessage(''); setOpen(true); }}>Review queues <span className="rounded-md bg-muted px-1.5 text-xs leading-5 tabular-nums">{queues.length.toLocaleString()}</span></Button>}
    <GlassDrawer
      open={open && !disabled}
      onClose={() => setOpen(false)}
      onAfterClose={onAfterClose}
      title="Review queues"
      subtitle="Open req status"
      description="Every loaded queue you can access, regardless of portfolio filters, including closed and paused ones. Restore changes only the shared purpose; it does not reopen a role or touch Greenhouse."
      size="sm"
      footer={matches.length > PER_PAGE ? <div className="flex w-full items-center justify-between gap-2">
        <Button variant="ghost" size="sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Previous</Button>
        <span className="text-xs tabular-nums text-muted-foreground">{safePage * PER_PAGE + 1}–{Math.min((safePage + 1) * PER_PAGE, matches.length)} of {matches.length}</span>
        <Button variant="ghost" size="sm" disabled={(safePage + 1) * PER_PAGE >= matches.length} onClick={() => setPage(safePage + 1)}>Next</Button>
      </div> : undefined}
    >
      <Input ref={attachSearch} aria-label="Find a review queue" placeholder="Find a queue or req ID…" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} />
      {message && <Notice tone="success" compact>{message}</Notice>}
      {error && <Notice tone="danger" compact>{error}</Notice>}
      <ul aria-label="Requisitions classified as review queues" className="divide-y divide-border">{matches.slice(safePage * PER_PAGE, (safePage + 1) * PER_PAGE).map(req => <li key={req.req_id} className="flex flex-wrap items-center justify-between gap-2 py-3">
        <div className="min-w-0 flex-1 basis-40"><LabelTitle className="break-words">{req.req_title}</LabelTitle><p className="mt-1 break-words text-xs text-muted-foreground"><ReqNumberText req={req} /> · {req.status}</p></div>
        <Button variant="secondary" size="sm" disabled={!!savingId || disabled} aria-label={`Restore ${req.req_title} to hiring`} onClick={() => void restore(req)}><RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />{savingId === req.req_id ? 'Restoring…' : 'Restore to hiring'}</Button>
      </li>)}</ul>
      {!matches.length && <p className="py-6 text-center text-sm text-muted-foreground">{queues.length ? 'No queues match your search.' : 'No review queues to restore.'}</p>}
    </GlassDrawer>
  </>;
}
