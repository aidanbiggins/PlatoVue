import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../../../components/ui/popover';
import { useMask } from '../../contexts/DataMaskingContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { buildHiringManagerTree, toggleManagerBranch } from '../../services/hiringManagerTree';
import { GlassDrawer } from './overlay/GlassDrawer';
import { Button, Checkbox, Input } from './controls';
import { POPOVER_SURFACE } from './controls/controlStyles';

interface Props {
  tree: ReturnType<typeof buildHiringManagerTree>;
  selected: string[] | undefined;
  onChange: (ids: string[] | undefined) => void;
  summary: string;
  notice?: React.ReactNode;
}

export function HiringManagerPicker({ tree, selected, onChange, summary, notice }: Props) {
  const { mask } = useMask();
  const mobile = useIsMobile();
  const [sheet, setSheet] = useState(mobile);
  const [open, setOpen] = useState(false);
  const changeOpen = (next: boolean) => {
    if (next) setSheet(mobile);
    setOpen(next);
  };
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [limit, setLimit] = useState(100);
  const selectedSet = useMemo(() => new Set(selected || []), [selected]);
  const prefix = useMemo(() => {
    const sums = [0];
    for (const account of tree.accounts) sums.push(sums[sums.length - 1] + (selectedSet.has(account) ? 1 : 0));
    return sums;
  }, [tree, selectedSet]);
  const visible = useMemo(() => {
    const result = [];
    let hiddenBelow: number | null = null;
    for (const row of tree.rows) {
      if (query.trim()) {
        if (`${mask(row.name, 'name')} ${mask(row.parentName, 'name')}`.toLowerCase().includes(query.trim().toLowerCase())) result.push(row);
        continue;
      }
      if (hiddenBelow !== null && row.depth > hiddenBelow) continue;
      hiddenBelow = null;
      result.push(row);
      if (row.hasChildren && !expanded.has(row.id)) hiddenBelow = row.depth;
    }
    return result;
  }, [tree, query, expanded, mask]);
  const expand = (id: string) => setExpanded(current => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const search = <>
    <Input aria-label="Find a hiring manager or leader" placeholder="Find a person or leader…" value={query} onChange={event => { setQuery(event.target.value); setLimit(100); }} />
    <div className="flex items-center justify-between gap-2"><span className="text-xs text-muted-foreground" role="status">{summary}</span><Button variant="ghost" size="sm" onClick={() => onChange(undefined)}>Clear selection</Button></div>
  </>;
  const contents = <>
    <div className="space-y-3 p-3">
      <p className="text-xs leading-relaxed text-muted-foreground">Choose a leader to include their reporting team. Uncheck a subleader to exclude that branch. Linked accounts stay together.</p>
      {!sheet && search}
      {notice}
    </div>
    {/* In the drawer the list grows with the sheet (one scroller for a thumb),
        so the search and the selection count are pinned above it instead. */}
    {sheet && <div className="sticky top-0 z-10 space-y-3 border-t border-border/60 bg-background/90 p-3 backdrop-blur-xl">{search}</div>}
    <div className="min-h-0 max-h-[min(50vh,420px)] overflow-y-auto overscroll-contain border-y border-border px-2" aria-label="Hiring manager selections">
      {visible.slice(0, limit).map(row => {
        const selectedCount = prefix[row.end] - prefix[row.start];
        const full = selectedCount === row.end - row.start;
        const mixed = selectedCount > 0 && !full;
        const name = mask(row.name, 'name');
        return <div key={row.id} className="border-b border-border/40 last:border-0" style={{ paddingLeft: query ? 0 : Math.min(row.depth, 5) * 12 }}>
          <div className="flex min-h-12 items-center gap-1">
            {row.hasChildren ? <button type="button" className="flex h-11 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50" aria-label={`${expanded.has(row.id) ? 'Collapse' : 'Expand'} ${name}`} aria-expanded={expanded.has(row.id)} onClick={() => expand(row.id)}>{expanded.has(row.id) ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</button> : <span className="w-8 shrink-0" />}
            <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 py-2 pr-2 text-sm">
              <Checkbox checked={mixed ? 'indeterminate' : full} aria-label={`${name}${row.hasChildren ? ' and reporting team' : ''}`} onCheckedChange={() => { onChange(toggleManagerBranch(selected, tree.accounts.slice(row.start, row.end))); if (row.hasChildren) setExpanded(current => new Set([...current, row.id])); }} />
              <span className="min-w-0 flex-1"><span className="block break-words font-medium text-foreground">{name}</span>{query && row.parentName && <span className="block text-xs text-muted-foreground">Reports to {mask(row.parentName, 'name')}</span>}{row.hasChildren && <span className="block text-xs text-muted-foreground">{mixed ? 'Part of team selected' : full ? 'Whole team selected' : 'Includes reporting team'}</span>}</span>
            </label>
          </div>
          {row.hasChildren && expanded.has(row.id) && row.ownIds.length > 0 && <label className="ml-9 flex min-h-11 cursor-pointer items-center gap-3 pb-2 text-xs text-muted-foreground"><Checkbox checked={row.ownIds.every(id => selectedSet.has(id))} aria-label={`Only ${name}'s own requisitions`} onCheckedChange={() => onChange(toggleManagerBranch(selected, row.ownIds))} />{name}’s own requisitions</label>}
        </div>;
      })}
      {!visible.length && <p className="p-4 text-sm text-muted-foreground">No matching hiring managers.</p>}
      {visible.length > limit && <Button variant="ghost" onClick={() => setLimit(current => current + 100)}>Show next 100 people</Button>}
    </div>
    {!sheet && <div className="flex justify-end p-2"><Button variant="primary" size="sm" onClick={() => setOpen(false)}>Done</Button></div>}
  </>;
  const triggerClass = 'flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-border bg-transparent px-3 text-left text-xs font-medium text-foreground hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50';
  const trigger = <><span className="truncate">{summary}</span><ChevronDown className="h-3.5 w-3.5 shrink-0" /></>;
  return <div className="min-w-0"><span className="mb-1 block text-xs font-medium text-muted-foreground">Hiring managers</span>{sheet ? <>
    <button type="button" className={triggerClass} aria-label="Choose hiring managers" aria-haspopup="dialog" aria-expanded={open} onClick={() => changeOpen(true)}>{trigger}</button>
    <GlassDrawer open={open} title="Hiring managers & teams" subtitle="Master filters" size="sm" onClose={() => setOpen(false)} bodyClassName="!p-0"
      footer={<Button variant="primary" fullWidthOnMobile onClick={() => setOpen(false)}>Done</Button>}>{contents}</GlassDrawer>
  </> : <Popover open={open} onOpenChange={changeOpen}><PopoverTrigger className={triggerClass} aria-label="Choose hiring managers">{trigger}</PopoverTrigger><PopoverContent align="end" collisionPadding={16} aria-label="Hiring managers and reporting teams" className={`${POPOVER_SURFACE} w-[min(460px,calc(100vw-2rem))] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto p-0`}>{contents}</PopoverContent></Popover>}</div>;
}
