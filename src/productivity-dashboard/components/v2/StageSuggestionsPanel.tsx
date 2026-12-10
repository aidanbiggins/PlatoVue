/**
 * StageSuggestionsPanel — review what the model proposed before it touches
 * the mapping. One row per ATS stage: the proposal (editable), how sure the
 * model was, and its one-line reason. Applying writes into the same unsaved
 * mapping state as a manual edit; the user still presses Save changes.
 */

import React, { useMemo, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { Badge, Button, Checkbox, SELECT } from '../common/controls';
import { LabelTitle } from './HeadingsV2';
import { CanonicalStage } from '../../types';
import type { StageInventoryRow, StageSuggestion } from '../../services/aiMappingSuggestService';
import { useIsMobile } from '../../hooks/useIsMobile';

const STAGE_OPTIONS: Array<{ value: CanonicalStage; label: string }> = [
  { value: CanonicalStage.LEAD, label: 'Lead' },
  { value: CanonicalStage.APPLIED, label: 'Applied' },
  { value: CanonicalStage.SCREEN, label: 'Screen' },
  { value: CanonicalStage.HM_SCREEN, label: 'HM Screen' },
  { value: CanonicalStage.ONSITE, label: 'Onsite' },
  { value: CanonicalStage.FINAL, label: 'Final' },
  { value: CanonicalStage.OFFER, label: 'Offer' },
  { value: CanonicalStage.HIRED, label: 'Hired' },
  { value: CanonicalStage.REJECTED, label: 'Rejected' },
  { value: CanonicalStage.WITHDREW, label: 'Withdrew' },
];

const CONFIDENCE_TONE: Record<StageSuggestion['confidence'], 'success' | 'warning' | 'neutral'> = {
  high: 'success',
  medium: 'warning',
  low: 'neutral',
};

interface Props {
  suggestions: StageSuggestion[];
  inventory: StageInventoryRow[];
  unanswered: string[];
  onApply: (rows: Array<{ stage: string; canonical: CanonicalStage }>) => void;
  onDismiss: () => void;
  /** Who made the proposals; defaults to the AI review. */
  source?: 'ai' | 'name';
}

interface Draft {
  canonical: CanonicalStage | '';
  selected: boolean;
}

export function StageSuggestionsPanel({ suggestions, inventory, unanswered, onApply, onDismiss, source = 'ai' }: Props) {
  const counts = useMemo(() => new Map(inventory.map(r => [r.stage, r])), [inventory]);
  const phone = useIsMobile();

  // Three kinds of row. Only the first kind has anything to decide.
  const groups = useMemo(() => {
    const changes: StageSuggestion[] = [];
    const confirmed: StageSuggestion[] = [];
    const unmapped: StageSuggestion[] = [];
    for (const s of suggestions) {
      const current = counts.get(s.stage)?.current ?? null;
      if (s.canonical === null) unmapped.push(s);
      else if (s.canonical === current) confirmed.push(s);
      else changes.push(s);
    }
    return { changes, confirmed, unmapped };
  }, [suggestions, counts]);

  const [drafts, setDrafts] = useState<Record<string, Draft>>(() =>
    Object.fromEntries(groups.changes.map(s => [s.stage, { canonical: s.canonical ?? '', selected: true }]))
  );
  const [showConfirmed, setShowConfirmed] = useState(false);
  const [showUnmapped, setShowUnmapped] = useState(false);

  const selectedRows = groups.changes
    .map(s => ({ stage: s.stage, draft: drafts[s.stage] }))
    .filter(r => r.draft?.selected && r.draft.canonical)
    .map(r => ({ stage: r.stage, canonical: r.draft.canonical as CanonicalStage }));

  const countsLine = (r: StageInventoryRow | undefined) =>
    r ? `${r.candidatesNow.toLocaleString()} candidates now · ${r.eventsSeen.toLocaleString()} stage events` : '';

  return (
    <div className="glass-panel p-4 md:p-5" role="region" aria-label={source === 'ai' ? 'AI mapping suggestions' : 'Outcome stage suggestions'} data-testid="stage-suggestions">
      <div className="flex items-start justify-between gap-3 mb-3 pb-2 border-b border-border/50">
        <div>
          <LabelTitle className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-primary" aria-hidden="true" />
            {source === 'ai' ? `AI review of ${suggestions.length} stages` : `Suggested outcome stages (${suggestions.length})`}
          </LabelTitle>
          <p className="text-xs text-muted-foreground mt-1">
            {groups.changes.length} {groups.changes.length === 1 ? 'change' : 'changes'} proposed
            {' · '}{groups.confirmed.length} already right
            {' · '}{groups.unmapped.length} not pipeline steps.
            Nothing is saved until you apply and then press Save changes.
          </p>
        </div>
        <Button variant="ghost" size="sm" icon={X} onClick={onDismiss} aria-label="Dismiss suggestions">
          Dismiss
        </Button>
      </div>

      {/* 1. Proposed changes: the only rows with a decision */}
      <LabelTitle className="mb-2">Proposed changes</LabelTitle>
      {groups.changes.length === 0 ? (
        <p className="text-sm text-muted-foreground mb-4">No changes proposed. Your mapping already matches the model's reading.</p>
      ) : (
        <>
          <div className="hidden md:grid md:grid-cols-[auto_minmax(0,1.4fr)_minmax(0,1fr)_auto_minmax(0,1.6fr)] gap-4 px-0 pb-1 text-xs font-medium text-muted-foreground">
            <span>Apply</span><span>ATS stage</span><span>Map to</span><span>Confidence</span><span>Why</span>
          </div>
          <ul className="divide-y divide-border/50 mb-4">
            {groups.changes.map(s => {
              const row = counts.get(s.stage);
              const draft = drafts[s.stage];
              const current = row?.current ?? null;
              return (
                <li key={s.stage} className="py-3 grid grid-cols-1 md:grid-cols-[auto_minmax(0,1.4fr)_minmax(0,1fr)_auto_minmax(0,1.6fr)] gap-2 md:gap-4 md:items-center">
                  {/* A phone: the stage name is the box's label, so the whole 44px row takes the tap. */}
                  <Checkbox
                    aria-label={`Apply change for ${s.stage}`}
                    label={phone ? <span className="break-words">{s.stage}</span> : undefined}
                    checked={draft.selected}
                    disabled={!draft.canonical}
                    onCheckedChange={(v) => setDrafts(d => ({ ...d, [s.stage]: { ...d[s.stage], selected: v === true } }))}
                  />
                  <div className="min-w-0">
                    {!phone && <div className="text-sm text-foreground truncate" title={s.stage}>{s.stage}</div>}
                    <div className="text-xs text-muted-foreground tabular-nums">
                      {countsLine(row)}
                      <span className="ml-2">{current ? `now ${current}` : 'not mapped yet'}</span>
                    </div>
                  </div>
                  <select
                    className={`${SELECT} min-h-[44px] md:min-h-0 md:h-9 text-sm`}
                    aria-label={`Canonical stage for ${s.stage}`}
                    value={draft.canonical}
                    onChange={(e) => {
                      const canonical = (e.target.value || '') as CanonicalStage | '';
                      setDrafts(d => ({ ...d, [s.stage]: { canonical, selected: !!canonical } }));
                    }}
                  >
                    <option value="">Leave unmapped</option>
                    {STAGE_OPTIONS.map(o => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                  <Badge tone={CONFIDENCE_TONE[s.confidence]}>{s.confidence}</Badge>
                  <p className="text-xs text-muted-foreground">{s.reason}</p>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {/* 2. Confirmed: no decision, shown for reassurance */}
      {groups.confirmed.length > 0 && (
        <div className="mb-3">
          <button
            type="button"
            className="text-sm text-muted-foreground hover:text-foreground min-h-[44px] md:min-h-0 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded"
            onClick={() => setShowConfirmed(v => !v)}
            aria-expanded={showConfirmed}
          >
            {showConfirmed ? 'Hide' : 'Show'} the {groups.confirmed.length} already-right {groups.confirmed.length === 1 ? 'mapping' : 'mappings'}
          </button>
          {showConfirmed && (
            <ul className="mt-2 divide-y divide-border/50">
              {groups.confirmed.map(s => (
                <li key={s.stage} className="py-2 flex flex-col md:flex-row md:items-baseline gap-1 md:gap-4 text-sm">
                  <span className="text-foreground md:w-64 truncate" title={s.stage}>{s.stage}</span>
                  <span className="text-muted-foreground md:w-32">{s.canonical}</span>
                  <span className="text-xs text-muted-foreground">{s.reason}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* 3. Not pipeline steps: left alone on purpose */}
      {groups.unmapped.length > 0 && (
        <div className="mb-3">
          <button
            type="button"
            className="text-sm text-muted-foreground hover:text-foreground min-h-[44px] md:min-h-0 outline-none focus-visible:ring-2 focus-visible:ring-ring/50 rounded"
            onClick={() => setShowUnmapped(v => !v)}
            aria-expanded={showUnmapped}
          >
            {showUnmapped ? 'Hide' : 'Show'} the {groups.unmapped.length} left unmapped (department labels, approvals, holds)
          </button>
          {showUnmapped && (
            <ul className="mt-2 divide-y divide-border/50">
              {groups.unmapped.map(s => (
                <li key={s.stage} className="py-2 flex flex-col md:flex-row md:items-baseline gap-1 md:gap-4 text-sm">
                  <span className="text-foreground md:w-64 truncate" title={s.stage}>{s.stage}</span>
                  <span className="text-xs text-muted-foreground tabular-nums md:w-48">{countsLine(counts.get(s.stage))}</span>
                  <span className="text-xs text-muted-foreground">{s.reason}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {unanswered.length > 0 && (
        <p className="mt-1 mb-3 text-xs text-muted-foreground">
          No proposal for: {unanswered.join(', ')}. Map these by hand.
        </p>
      )}

      <div className="mt-2 pt-3 border-t border-border/50 flex flex-col sm:flex-row gap-2">
        <Button
          variant="primary"
          onClick={() => onApply(selectedRows)}
          disabled={selectedRows.length === 0}
          fullWidthOnMobile
        >
          Apply {selectedRows.length} {selectedRows.length === 1 ? 'change' : 'changes'}
        </Button>
        <Button variant="secondary" onClick={onDismiss} fullWidthOnMobile>
          Keep current mappings
        </Button>
      </div>
    </div>
  );
}
