/**
 * How many: the funnel worked up from the hires wanted, one measured rate
 * per step, as a flow (BlueprintFunnelFlow). The page's one what-if control
 * lives here, because rates are what most edits change; it also unlocks the
 * step gaps in When, and every edit is labelled wherever it shows and never
 * changes the data.
 */

import React from 'react';
import { RotateCcw } from 'lucide-react';
import type { BlueprintFunnelRow, BlueprintPlan, FunnelKey } from '../../../services/blueprint/blueprintPlan';
import { Button, Segmented } from '../../common/controls';
import { PanelTitle } from '../HeadingsV2';
import { BlueprintFunnelFlow, type FlowStep } from './BlueprintFunnelFlow';

interface Props {
  plan: BlueprintPlan;
  hires: number;
  editing: boolean;
  hasEdits: boolean;
  onEditingChange: (editing: boolean) => void;
  onResetEdits: () => void;
  onEditRate: (key: FunnelKey, rate: number | null) => void;
  onOpenRate: (row: BlueprintFunnelRow) => void;
  onOpenOutreach?: () => void;
}

export function BlueprintFunnel({ plan, hires, editing, hasEdits, onEditingChange, onResetEdits, onEditRate, onOpenRate, onOpenOutreach }: Props) {
  const steps: FlowStep[] = plan.funnel.map(f => ({
    key: f.key, label: f.label, mustEnter: f.mustEnter, perWeek: f.perWeek, completeBy: f.completeBy,
    rate: f.rate ? { value: f.rate.value, measured: f.rate.measured, n: f.rate.n, edited: f.rate.edited, borrowedFrom: f.rate.borrowed ? f.rate.from : null } : null,
  }));
  return (
    <section aria-label="How many" className="glass-panel space-y-5 p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PanelTitle className="min-w-0">How many</PanelTitle>
        <div className="flex flex-wrap items-center gap-2">
          {hasEdits && <Button variant="ghost" icon={RotateCcw} onClick={onResetEdits}>Reset edits</Button>}
          <Segmented<'data' | 'whatif'>
            ariaLabel="Assumptions"
            value={editing ? 'whatif' : 'data'}
            onChange={v => onEditingChange(v === 'whatif')}
            options={[{ value: 'data', label: 'Your data' }, { value: 'whatif', label: 'What if', title: 'Edit the pass rates here and the step gaps in When' }]}
          />
        </div>
      </div>
      <BlueprintFunnelFlow
        steps={steps}
        hires={hires}
        editing={editing}
        onEditRate={(key, rate) => onEditRate(key as FunnelKey, rate)}
        onOpenRate={key => { const row = plan.funnel.find(f => f.key === key); if (row?.rate) onOpenRate(row); }}
      />
      {plan.outreach && (
        <p className="border-t border-border pt-4 text-sm text-muted-foreground">
          <button type="button" onClick={onOpenOutreach} className="min-h-[44px] font-semibold tabular-nums text-foreground underline decoration-dotted underline-offset-4 hover:text-primary md:min-h-0">
            {plan.outreach.contactsNeeded.toLocaleString()} people into Juicebox outreach
          </button>
          {plan.outreach.perWeek !== null ? ` (${plan.outreach.perWeek} a week)` : ''} for the {plan.outreach.sourcedCandidatesNeeded} sourced candidates this plan needs, at {Math.round(plan.outreach.addsPerContact * 100)} sourced adds per 100 contacted over {plan.outreach.weeks} synced weeks.
        </p>
      )}
    </section>
  );
}
