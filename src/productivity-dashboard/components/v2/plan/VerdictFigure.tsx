/**
 * One figure under a PlanVerdict sentence: a label, the number set large, one
 * line of context, and the whole thing opens the rows behind it. Shared by
 * the Hiring Blueprint and the Command Center's answer.
 */

import React from 'react';
import { TinyLabel } from '../HeadingsV2';

export function VerdictFigure({ label, value, sub, tone, onClick }: { label: string; value: React.ReactNode; sub: React.ReactNode; tone?: 'success' | 'warning' | 'destructive'; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-[44px] min-w-0 flex-col items-start self-start rounded-lg text-left outline-none transition-colors hover:bg-muted/30 focus-visible:ring-2 focus-visible:ring-ring/50">
      <TinyLabel>{label}</TinyLabel>
      <span className={`mt-1 block text-3xl font-semibold tracking-tight tabular-nums ${tone === 'success' ? 'text-success' : tone === 'warning' ? 'text-warning' : tone === 'destructive' ? 'text-destructive' : 'text-foreground'}`}>{value}</span>
      <span className="mt-0.5 block text-xs text-muted-foreground">{sub}</span>
    </button>
  );
}
