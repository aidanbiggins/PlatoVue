import React from 'react';
import { getSourceColor } from '../../chartColors';

interface SourceMixBarsProps {
  sources: { name: string; count: number }[];
  total: number;
  maximum?: number;
  compact?: boolean;
  onSelect?: (name: string) => void;
  /** What a bar opens, read after its figures; Greenhouse links unless the caller opens something else. */
  actionLabel?: string;
}

export function SourceMixBars({ sources, total, maximum, compact = false, onSelect, actionLabel = 'View Greenhouse links' }: SourceMixBarsProps) {
  const largest = maximum ?? Math.max(1, ...sources.map(source => source.count));
  const rowClass = `grid w-full items-center gap-2 rounded-lg px-2 text-left ${compact ? 'min-h-9 grid-cols-[minmax(0,8rem)_minmax(0,1fr)_4rem] text-xs' : 'min-h-11 grid-cols-[minmax(0,8rem)_minmax(0,1fr)_5rem] text-xs sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_6rem] sm:text-sm'}`;
  return <ul aria-label="Candidates by source" className="my-3 space-y-1">{sources.map(source => {
    const percent = total > 0 ? source.count / total * 100 : 0;
    const share = compact ? `${Math.round(percent)}` : percent.toFixed(1);
    const label = `${source.name}: ${source.count} applications, ${share}%`;
    const contents = <><span className="break-words leading-tight text-foreground">{source.name}</span><span aria-hidden="true" className={`${compact ? 'h-4' : 'h-6'} overflow-hidden rounded bg-muted/30`}><span data-source-bar={source.name} className="block h-full rounded" style={{ width: `${Math.min(100, Math.max(0, source.count / Math.max(1, largest) * 100))}%`, backgroundColor: getSourceColor(source.name) }} /></span><span className="whitespace-nowrap text-right tabular-nums"><strong className="font-semibold text-foreground">{source.count.toLocaleString()}</strong><span className="ml-1 text-xs text-muted-foreground">{share}%</span></span></>;
    return <li key={source.name}>{onSelect ? <button type="button" aria-label={`${label}. ${actionLabel}`} onClick={() => onSelect(source.name)} className={`${rowClass} hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50`}>{contents}</button> : <div role="img" aria-label={label} className={rowClass}>{contents}</div>}</li>;
  })}</ul>;
}
