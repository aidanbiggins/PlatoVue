'use client';

/**
 * Stage Mapping Settings V2
 *
 * Inline settings view for mapping ATS stage names to canonical stages.
 * Replaces the legacy StageMappingModal for V2 users.
 */

import React, { useState, useEffect, useCallback, useMemo, useId } from 'react';
import { Wand2, Upload, Sparkles } from 'lucide-react';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { InAppLink } from './common/InAppLink';
import { EmptyStateV2 } from './EmptyStateV2';
import { Badge, Button, Disclosure, Notice, Select } from '../common/controls';
import { QUIET_DISABLED, SettingsSaveBar, SettingsSection } from './SettingsSection';
import { SortableHeaderV2 } from './table';
import type { SortDirection } from './table';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useEvidence } from './evidence';
import { evidenceLookup, evidenceRowOf, evidenceSection } from '../../services/evidenceRows';
import type { Candidate } from '../../types/entities';
import { CanonicalStage } from '../../types';
import type { StageMapping } from '../../types/config';
import {
  extractAllStages,
  autoSuggestMappings,
  suggestOutcomeStageMappings,
  createStageMappingConfig,
  validateStageMappingCompleteness,
  effectiveStageMappings,
} from '../../services/stageNormalization';
import {
  buildStageInventory,
  suggestStageMappings,
  type StageInventoryRow,
  type StageSuggestResult,
  type StageSuggestion,
} from '../../services/aiMappingSuggestService';
import { StageSuggestionsPanel } from './StageSuggestionsPanel';
import { trackEvent } from '../../services/analyticsService';
import { OpenReqStageVisibilitySettings } from './OpenReqStageVisibilitySettings';
import { CANONICAL_STAGES, stageLabel } from './canonicalStageOptions';

/** The funnel-stage picker's rows: each stage's meaning rides as its second line. */
const STAGE_OPTIONS = CANONICAL_STAGES.map(cs => ({ value: cs.value, label: cs.label, hint: cs.description }));

// ---- Sorting (SortableHeaderV2 contract; sort state is controlled in this component) ----
type SortState = { column: string; direction: SortDirection } | null;
type SortValue = string | number | null | undefined;

/** Nulls sort last regardless of direction; numbers compare numerically, everything else as strings. */
function compareSortValues(a: SortValue, b: SortValue, direction: SortDirection): number {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  const dir = direction === 'asc' ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return (a - b) * dir;
  return String(a).localeCompare(String(b), undefined, { sensitivity: 'base' }) * dir;
}

/** Row keys in sorted order. Computed once when a sort is chosen, so edits never re-sort under the user. */
function orderKeys<T>(rows: T[], keyOf: (row: T) => string, get: (row: T) => SortValue, direction: SortDirection): string[] {
  return rows
    .map((row, i) => ({ key: keyOf(row), value: get(row), i }))
    .sort((x, y) => compareSortValues(x.value, y.value, direction) || x.i - y.i)
    .map(x => x.key);
}

/** Apply a frozen key order. Rows added after the sort was chosen keep their natural order at the end. */
function applyOrder<T>(rows: T[], keyOf: (row: T) => string, order: string[] | null): T[] {
  if (!order) return rows;
  const buckets = new Map<string, T[]>();
  rows.forEach(row => {
    const key = keyOf(row);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(row); else buckets.set(key, [row]);
  });
  const out: T[] = [];
  for (const key of order) {
    const row = buckets.get(key)?.shift();
    if (row !== undefined) out.push(row);
  }
  buckets.forEach(bucket => out.push(...bucket));
  return out;
}

/**
 * A terminal row: an ATS stage that is, or maps to, Rejected or Withdrew. Those
 * outcomes come from the candidate's disposition and its dates, not from the
 * stage they sit in, so validateStageMappingCompleteness does not ask for them
 * and neither does the unmapped count.
 */
const TERMINAL_STAGES = new Set<string>([CanonicalStage.REJECTED, CanonicalStage.WITHDREW]);
const TERMINAL_STAGE_NAMES = new Set(['REJECTED', 'WITHDREW', 'WITHDRAWN', 'WITHDRAW']);
function isTerminalRow(stage: string, mapping: StageMapping | undefined): boolean {
  return mapping ? TERMINAL_STAGES.has(mapping.canonicalStage) : TERMINAL_STAGE_NAMES.has(stage.toUpperCase());
}

/**
 * Names that already are a funnel stage (SCREEN, OFFER…). normalizeStage reads
 * such a name as that stage before it looks at any mapping, so the row needs
 * none. The Greenhouse sync writes these names on candidates and stage events.
 */
const FUNNEL_STAGE_NAMES = new Set<string>(Object.values(CanonicalStage));

/**
 * One row's status, the one rule behind the Status column, its sort and every
 * count above the table: an outcome (Rejected or Withdrew), mapped, mapped
 * because the name already is a funnel stage ('named'), or unmapped.
 */
export type StageRowStatus = 'outcome' | 'mapped' | 'named' | 'unmapped';
export function stageRowStatus(stage: string, mapping: StageMapping | undefined): StageRowStatus {
  if (isTerminalRow(stage, mapping)) return 'outcome';
  if (mapping) return 'mapped';
  return FUNNEL_STAGE_NAMES.has(stage) ? 'named' : 'unmapped';
}

/** Each ATS stage's mapping, the first one listed when a stage has two (as the rows read it). */
function mappingByStage(mappings: StageMapping[]): Map<string, StageMapping> {
  const byStage = new Map<string, StageMapping>();
  for (const m of mappings) if (!byStage.has(m.atsStage)) byStage.set(m.atsStage, m);
  return byStage;
}

/**
 * The counts above the table, all taken from its rows (the ATS stages in the
 * data), so mapped + unmapped + outcome is always the number of rows.
 * `named` is how many mapped rows need no mapping; `stale` is how many saved
 * mappings name a stage that is not in the data now (kept, never counted).
 */
export function countStageRows(stages: string[], mappings: StageMapping[]): {
  mapped: string[];
  unmapped: string[];
  outcome: string[];
  named: number;
  stale: number;
} {
  const byStage = mappingByStage(mappings);
  const mapped: string[] = [];
  const unmapped: string[] = [];
  const outcome: string[] = [];
  let named = 0;
  for (const stage of stages) {
    const status = stageRowStatus(stage, byStage.get(stage));
    if (status === 'outcome') outcome.push(stage);
    else if (status === 'unmapped') unmapped.push(stage);
    else {
      mapped.push(stage);
      if (status === 'named') named += 1;
    }
  }
  // Matched ignoring case, as normalizeStage applies a mapping: a mapping that
  // reaches a row in the metrics is never called absent from the data.
  const inData = new Set(stages.map(s => s.toLowerCase()));
  const stale = new Set(Array.from(byStage.keys(), s => s.toLowerCase()).filter(s => !inData.has(s))).size;
  return { mapped, unmapped, outcome, named, stale };
}

const STATUS_LABEL: Record<StageRowStatus, string> = {
  outcome: 'Outcome · from disposition',
  mapped: 'Mapped',
  named: 'Mapped · standard name',
  unmapped: 'Unmapped',
};

/** The empty picker's words on a row whose name already is a funnel stage. */
const NO_MAPPING_NEEDED = 'No mapping needed';

/** The row's status: mapped (or named for a funnel stage), unmapped, or an outcome that is read from the disposition. */
function StageStatusBadge({ status }: { status: StageRowStatus }) {
  const tone = status === 'mapped' || status === 'named' ? 'success' : 'neutral';
  return <Badge tone={tone}>{STATUS_LABEL[status]}</Badge>;
}

/** The AI settings page, where the "turn on AI" line sends you. */
function AiSettingsLink() {
  const navigate = useNavigate();
  return <InAppLink tone="primary" onClick={() => navigate('/settings/ai')}>Settings › AI assistance</InAppLink>;
}

/** Matches extractAllStages(), which returns stages alphabetically. */
const DEFAULT_SORT: SortState = { column: 'atsStage', direction: 'asc' };

function stageSortValue(column: string, stage: string, mapping: StageMapping | undefined): SortValue {
  switch (column) {
    case 'atsStage':
      return stage;
    case 'canonicalStage': {
      // Pipeline sequence (LEAD -> ... -> HIRED, then REJECTED, WITHDREW); unmapped rows sort last
      const idx = mapping ? CANONICAL_STAGES.findIndex(cs => cs.value === mapping.canonicalStage) : -1;
      return idx >= 0 ? idx : null;
    }
    case 'status':
      return STATUS_LABEL[stageRowStatus(stage, mapping)];
    default:
      return null;
  }
}

/**
 * Whether two mappings send every ATS stage to the same funnel stage. Order
 * does not matter: an edit re-adds its row at the end.
 */
export function sameStageMappings(a: StageMapping[], b: StageMapping[]): boolean {
  if (a.length !== b.length) return false;
  const byStage = new Map(b.map(m => [m.atsStage, m.canonicalStage]));
  return a.every(m => byStage.has(m.atsStage) && byStage.get(m.atsStage) === m.canonicalStage);
}

export function StageMappingSettingsV2() {
  const { state, rawDataStore, updateConfig, refreshMetrics, aiConfig, isAiEnabled } = useDashboard();
  const isMobile = useIsMobile();
  const inRouter = useInRouterContext();
  // Picker ids come from the row's place, never the stage name: ATS stage
  // names carry spaces, and a space splits an aria-labelledby list.
  const idBase = useId();
  // Every loaded row: a stage seen only on a review queue still gets mapped.
  const { candidates, events, requisitions, users, config } = rawDataStore ?? state.dataStore;
  const { openEvidence } = useEvidence();

  // Evidence for the stage tiles: the candidates sitting in each ATS stage
  // right now. The tiles count stages; these are the rows behind each stage.
  const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  const candidatesByRawStage = useMemo(() => {
    const byStage = new Map<string, Candidate[]>();
    for (const c of candidates) {
      if (!c.current_stage) continue;
      const list = byStage.get(c.current_stage);
      if (list) list.push(c); else byStage.set(c.current_stage, [c]);
    }
    return byStage;
  }, [candidates]);
  const openStages = useCallback((title: string, stages: string[], description: string) => {
    const withCandidates = stages.filter(stage => (candidatesByRawStage.get(stage)?.length ?? 0) > 0);
    const empty = stages.length - withCandidates.length;
    openEvidence({
      title,
      subtitle: 'Stage Mapping',
      description,
      sections: withCandidates.map(stage => evidenceSection(
        stage,
        stage,
        (candidatesByRawStage.get(stage) ?? []).map(c => evidenceRowOf(c, lookup, { at: c.current_stage_entered_at, stage })),
        'In stage since'
      )),
      note: empty > 0
        ? `${empty} of these ${stages.length} stages ${empty === 1 ? 'has' : 'have'} no candidate in it today (seen only in past events).`
        : undefined,
    });
  }, [candidatesByRawStage, lookup, openEvidence]);

  const [mappings, setMappings] = useState<StageMapping[]>([]);
  const [allStages, setAllStages] = useState<string[]>([]);
  // The mapping the page opened on (the saved one, or the name-match
  // suggestion when nothing is saved). Unsaved means different from it, so
  // editing a row back to its saved stage clears the save bar.
  const [baseline, setBaseline] = useState<StageMapping[]>([]);
  const isDirty = useMemo(() => !sameStageMappings(mappings, baseline), [mappings, baseline]);
  const [saved, setSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const hasData = candidates.length > 0 || events.length > 0;

  // Extract stages and initialize mappings from config or auto-suggest
  useEffect(() => {
    if (!hasData) return;

    const stages = extractAllStages(candidates, events);
    setAllStages(stages);

    const initial = effectiveStageMappings(config.stageMapping.mappings, candidates, events);
    setMappings(initial);
    setBaseline(initial);
  }, [hasData, candidates, events, config.stageMapping]);

  const validation = useMemo(
    () => validateStageMappingCompleteness(mappings, allStages),
    [mappings, allStages]
  );

  // One lookup and one count for the rows, the badges and the counts above them.
  const byStage = useMemo(() => mappingByStage(mappings), [mappings]);
  const counts = useMemo(() => countStageRows(allStages, mappings), [allStages, mappings]);

  // Sort state. Order is frozen when a header is clicked so changing a select never moves its row.
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const [rowOrder, setRowOrder] = useState<string[] | null>(null);

  const handleSort = useCallback((column: string) => {
    const next: SortState =
      sort?.column !== column ? { column, direction: 'desc' }
      : sort.direction === 'desc' ? { column, direction: 'asc' }
      : DEFAULT_SORT;
    setSort(next);
    setRowOrder(next ? orderKeys(allStages, s => s, s => stageSortValue(next.column, s, byStage.get(s)), next.direction) : null);
  }, [sort, byStage, allStages]);

  const orderedStages = useMemo(() => applyOrder(allStages, s => s, rowOrder), [allStages, rowOrder]);

  const headerProps = {
    sortColumn: sort?.column ?? '',
    sortDirection: sort?.direction ?? 'desc' as SortDirection,
    onSort: handleSort,
  };

  const handleMappingChange = useCallback((atsStage: string, canonicalStage: CanonicalStage | '') => {
    setMappings(prev => {
      const filtered = prev.filter(m => m.atsStage !== atsStage);
      if (canonicalStage) {
        return [...filtered, { atsStage, canonicalStage }];
      }
      return filtered;
    });
    setSaved(false);
  }, []);

  const handleAutoSuggest = useCallback(() => {
    setMappings(autoSuggestMappings(allStages));
    setSaved(false);
  }, [allStages]);

  // ── AI suggestions (BYOK) ─────────────────────────────────
  // The model sees stage names and counts only; the proposal is reviewed on
  // screen and applied into the unsaved mapping like any manual edit.
  const canAskAi = Boolean(isAiEnabled && aiConfig);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);
  const [suggestResult, setSuggestResult] = useState<StageSuggestResult | null>(null);
  const [suggestInventory, setSuggestInventory] = useState<StageInventoryRow[]>([]);

  const handleSuggestWithAi = useCallback(async () => {
    if (!aiConfig) return;
    setSuggesting(true);
    setSuggestError(null);
    setSuggestResult(null);
    const inventory = buildStageInventory(candidates, events, mappings);
    setSuggestInventory(inventory);
    try {
      const result = await suggestStageMappings(aiConfig, inventory);
      trackEvent('ai_query', { mode: 'stage_mapping', stages: inventory.length, answered: result.suggestions.length });
      if (result.error && result.suggestions.length === 0) {
        setSuggestError(result.error);
      } else {
        setSuggestResult(result);
      }
    } catch (err: any) {
      setSuggestError(err?.message || 'Could not get suggestions.');
    } finally {
      setSuggesting(false);
    }
  }, [aiConfig, candidates, events, mappings]);

  const handleApplySuggestions = useCallback((rows: Array<{ stage: string; canonical: CanonicalStage }>) => {
    if (rows.length === 0) return;
    setMappings(prev => {
      const next = new Map(prev.map(m => [m.atsStage, m]));
      for (const r of rows) next.set(r.stage, { atsStage: r.stage, canonicalStage: r.canonical });
      return Array.from(next.values());
    });
    setSaved(false);
    setSuggestResult(null);
  }, []);

  // Name-based suggestions for outcome stages (Rejected / Withdrew). Offered,
  // never applied: the admin ticks and applies them, then saves.
  const [outcomeDismissed, setOutcomeDismissed] = useState(false);
  const outcomeSuggestions = useMemo<StageSuggestion[]>(
    () => suggestOutcomeStageMappings(allStages, mappings).map(s => ({
      stage: s.atsStage, canonical: s.canonicalStage, confidence: 'high' as const, reason: s.reason,
    })),
    [allStages, mappings]
  );
  const outcomeInventory = useMemo(
    () => buildStageInventory(candidates, events, mappings),
    [candidates, events, mappings]
  );

  const handleSave = useCallback(async () => {
    const stageMappingConfig = createStageMappingConfig(mappings, allStages);
    const newConfig = {
      ...config,
      stageMapping: stageMappingConfig,
      lastUpdated: new Date(),
      lastUpdatedBy: 'user',
    };
    setIsSaving(true);
    setSaveError(null);
    const result = await updateConfig(newConfig);
    setIsSaving(false);
    if (!result.saved) {
      // Keep the edits on screen and stay dirty — nothing was persisted.
      setSaveError(result.error ?? 'Could not save stage mappings.');
      return;
    }
    refreshMetrics();
    setBaseline(mappings);
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  }, [mappings, allStages, config, updateConfig, refreshMetrics]);

  // Discard: back to the saved mapping, or the name-match suggestion when
  // nothing is saved yet (the same starting point the page opened on).
  const handleDiscard = useCallback(() => {
    setMappings(config.stageMapping.mappings.length > 0 ? config.stageMapping.mappings : autoSuggestMappings(allStages));
    setSaveError(null);
  }, [config.stageMapping.mappings, allStages]);

  // Empty state
  if (!hasData) {
    return (
      <EmptyStateV2
        className="glass-panel px-6"
        icon={Upload}
        title="No data imported"
        description="Import your ATS data first to see available stages for mapping."
      />
    );
  }

  // Hired does not block a save: like Rejected and Withdrew, a hire comes
  // from the disposition and hired_at, so many orgs have no Hired job stage.
  const hiredMissing = validation.missingStages.includes(CanonicalStage.HIRED);
  const blockingMissing = validation.missingStages.filter(s => s !== CanonicalStage.HIRED);
  const missingLabels = blockingMissing.map(stageLabel);
  const missingList = missingLabels.length > 1
    ? `${missingLabels.slice(0, -1).join(', ')} and ${missingLabels[missingLabels.length - 1]}`
    : missingLabels[0];
  const hiredLine = 'No ATS stage maps to Hired. You can still save: hires come from the hire disposition and hire date, like Rejected and Withdrew.';

  return (
    <div className="space-y-6">
      {blockingMissing.length > 0 && (
        <Notice tone="warning" title={`No ATS stage maps to ${missingList}`}>
          Funnel conversion needs an ATS stage for each of Screen, HM screen, Onsite and Offer.
          Map {missingLabels.length === 1 ? 'one' : 'each'} below, or use Suggest with AI, then save.
          {hiredMissing && <span className="block mt-1">{hiredLine}</span>}
        </Notice>
      )}
      {blockingMissing.length === 0 && hiredMissing && (
        <Notice tone="neutral">{hiredLine}</Notice>
      )}

      <SettingsSection
        title="ATS stage mappings"
        actions={(
          <>
            <Button
              variant="secondary"
              icon={Wand2}
              className="w-full sm:w-auto whitespace-nowrap"
              onClick={handleAutoSuggest}
              title="Replace every mapping with a keyword guess (no AI, no review)"
            >
              Match by name
            </Button>
            <Button
              variant={canAskAi ? 'primary' : 'secondary'}
              icon={Sparkles}
              className={`w-full sm:w-auto whitespace-nowrap ${QUIET_DISABLED}`}
              onClick={handleSuggestWithAi}
              disabled={!canAskAi || suggesting}
              loading={suggesting}
              title={canAskAi ? 'Ask your AI model to propose a mapping for every stage' : 'Turn on AI in Settings › AI assistance to get suggestions'}
            >
              {suggesting ? 'Asking AI…' : 'Suggest with AI'}
            </Button>
          </>
        )}
        // A phone shows one button: Suggest with AI when AI can answer, with
        // Match by name in the ⋯ (its caveat as the item's second line);
        // otherwise Match by name with its caveat under it, and where AI is
        // turned on in place of a greyed button.
        phoneActions={canAskAi ? (
          <Button
            variant="primary"
            icon={Sparkles}
            className="w-full whitespace-nowrap"
            onClick={handleSuggestWithAi}
            disabled={suggesting}
            loading={suggesting}
          >
            {suggesting ? 'Asking AI…' : 'Suggest with AI'}
          </Button>
        ) : (
          <>
            <Button variant="secondary" icon={Wand2} className="w-full whitespace-nowrap" onClick={handleAutoSuggest}>
              Match by name
            </Button>
            <p className="w-full text-sm text-muted-foreground">
              Match by name replaces every mapping with a keyword guess, no review.
              To get AI suggestions, turn on AI in{' '}
              {inRouter ? <AiSettingsLink /> : 'Settings › AI assistance'}
            </p>
          </>
        )}
        moreItems={canAskAi ? [{
          label: 'Match by name',
          hint: 'Replaces every mapping with a keyword guess, no review',
          icon: <Wand2 aria-hidden="true" />,
          onSelect: handleAutoSuggest,
        }] : undefined}
      >
        {/* The counts the tiles used to carry, each still opening its rows.
            All four come from the table's rows: mapped, unmapped and outcome
            add up to the ATS stages in your data. On a phone the total takes
            its own line over three even columns, number over its noun; md up
            one line. */}
        <div className="mb-2 grid grid-cols-3 gap-2 md:mb-0 md:flex md:flex-wrap md:items-center md:gap-x-6 md:gap-y-0">
          <StageCount
            wide
            value={allStages.length}
            label="ATS stages in your data"
            onClick={() => openStages(
              'ATS stages in your data',
              allStages,
              `Candidates now sitting in each of the ${allStages.length} ATS stages in your data, grouped by stage. A stage is counted when a candidate sits in it now or an event moves a candidate into or out of it. ${counts.mapped.length} ${counts.mapped.length === 1 ? 'is' : 'are'} mapped, ${counts.unmapped.length} unmapped and ${counts.outcome.length} ${counts.outcome.length === 1 ? 'is an outcome' : 'are outcomes'}. The count is of stages, not candidates.`
            )}
          />
          <StageCount
            value={counts.mapped.length}
            label="mapped"
            onClick={() => openStages(
              'Mapped',
              counts.mapped,
              `Candidates now sitting in each of the ${counts.mapped.length} ATS stages that have a funnel stage, grouped by stage.`
                + (counts.named > 0 ? ` ${counts.named} of them already ${counts.named === 1 ? "has a funnel stage's name, so it needs" : "have a funnel stage's name, so they need"} no mapping.` : '')
                + (counts.stale > 0 ? ` Not counted: ${counts.stale} saved ${counts.stale === 1 ? 'mapping is' : 'mappings are'} for stage names not in your data now.` : '')
                + ' The count is of stages, not candidates.'
            )}
          />
          <StageCount
            value={counts.unmapped.length}
            label="unmapped"
            onClick={() => openStages(
              'Unmapped',
              counts.unmapped,
              `Candidates now sitting in each of the ${counts.unmapped.length} ATS stages with no funnel stage yet, grouped by stage. Until mapped, these candidates are missing from stage metrics. The count is of stages, not candidates.`
            )}
          />
          <StageCount
            value={counts.outcome.length}
            label={counts.outcome.length === 1 ? 'outcome' : 'outcomes'}
            onClick={() => openStages(
              'Outcome',
              counts.outcome,
              `Candidates now sitting in each of the ${counts.outcome.length} ATS stages that are, or map to, Rejected or Withdrew, grouped by stage. These outcomes come from the candidate's disposition and its dates, not from the stage. The count is of stages, not candidates.`
            )}
          />
        </div>
        {/* Match by name's warning (it replaces every mapping, unreviewed) and,
            with AI off, where to turn it on. What Suggest with AI does is in
            the page's help. A phone has the same words beside its one button
            (under it, or as its ⋯ item's second line). */}
        {!isMobile && (
          <p className="mb-4 text-xs text-muted-foreground">
            Match by name replaces every mapping with a keyword guess, no review.
            {!canAskAi && <> To get AI suggestions, turn on AI in {inRouter ? <AiSettingsLink /> : 'Settings › AI assistance'}.</>}
          </p>
        )}

        {suggestError && (
          <Notice tone="danger" className="mb-4">{suggestError}</Notice>
        )}
        {!outcomeDismissed && !suggestResult && outcomeSuggestions.length > 0 && (
          <div className="mb-4">
            <StageSuggestionsPanel
              key={outcomeSuggestions.map(x => x.stage).join('|')}
              source="name"
              suggestions={outcomeSuggestions}
              inventory={outcomeInventory}
              unanswered={[]}
              onApply={handleApplySuggestions}
              onDismiss={() => setOutcomeDismissed(true)}
            />
          </div>
        )}
        {suggestResult && (
          <div className="mb-4">
            <StageSuggestionsPanel
              suggestions={suggestResult.suggestions}
              inventory={suggestInventory}
              unanswered={suggestResult.unanswered}
              onApply={handleApplySuggestions}
              onDismiss={() => setSuggestResult(null)}
            />
          </div>
        )}

        {/* Below md the table becomes one card per ATS stage: the source
            value on top, the funnel-stage picker full width. */}
        {isMobile ? (
          <ul className="space-y-2">
            {orderedStages.map((stage, index) => {
              const mapping = byStage.get(stage);
              const status = stageRowStatus(stage, mapping);
              return (
                <li key={stage} className="rounded-lg border border-border/50 bg-muted/30 p-3 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-sm font-medium text-foreground break-all">{stage}</span>
                    <StageStatusBadge status={status} />
                  </div>
                  <span id={`${idBase}-m${index}`} className="sr-only">Funnel stage for {stage}</span>
                  <Select
                    id={`${idBase}-m${index}-select`}
                    labelledBy={`${idBase}-m${index}`}
                    value={mapping?.canonicalStage || ''}
                    onChange={(value) => handleMappingChange(stage, value as CanonicalStage | '')}
                    options={STAGE_OPTIONS}
                    placeholder={status === 'named' ? NO_MAPPING_NEEDED : 'Not mapped'}
                    allowEmpty
                    searchable={false}
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm min-w-[480px]">
              <thead className="bg-muted/40">
                <tr>
                  <SortableHeaderV2 column="atsStage" label="ATS stage" {...headerProps} />
                  <SortableHeaderV2 column="canonicalStage" label="Funnel stage" {...headerProps} />
                  <SortableHeaderV2 column="status" label="Status" {...headerProps} />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {orderedStages.map((stage, index) => {
                  const mapping = byStage.get(stage);
                  const status = stageRowStatus(stage, mapping);
                  return (
                    <tr key={stage} className="hover:bg-muted/30 transition-colors">
                      <td className="px-4 py-2">
                        <span className="text-sm font-medium text-foreground">{stage}</span>
                      </td>
                      <td className="px-4 py-2">
                        <span id={`${idBase}-d${index}`} className="sr-only">Funnel stage for {stage}</span>
                        <Select
                          id={`${idBase}-d${index}-select`}
                          labelledBy={`${idBase}-d${index}`}
                          className="max-w-xs"
                          value={mapping?.canonicalStage || ''}
                          onChange={(value) => handleMappingChange(stage, value as CanonicalStage | '')}
                          options={STAGE_OPTIONS}
                          placeholder={status === 'named' ? NO_MAPPING_NEEDED : 'Not mapped'}
                          allowEmpty
                          searchable={false}
                        />
                      </td>
                      <td className="px-4 py-2">
                        <StageStatusBadge status={status} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <SettingsSaveBar
          className="mt-5"
          dirty={isDirty}
          onSave={() => { void handleSave(); }}
          onDiscard={handleDiscard}
          saving={isSaving}
          blockedReason={blockingMissing.length === 0 ? null : `Map an ATS stage to ${missingList} to save.`}
          error={saveError}
          savedMessage={saved ? 'Stage mappings saved. Metrics recalculated.' : null}
          subject="stage mappings"
        />
      </SettingsSection>

      {/* A display preference for another page: folded away at the bottom.
          Kept mounted while folded, so folding it does not drop its edits. */}
      <section className="glass-panel px-4 md:px-6">
        <Disclosure
          keepMounted
          variant="inline"
          summaryClassName="min-h-14"
          summary={<span className="text-sm font-medium text-foreground">Open req status columns</span>}
        >
          <div className="border-t border-border/60 pb-5 pt-4">
            <OpenReqStageVisibilitySettings />
          </div>
        </Disclosure>
      </section>
    </div>
  );
}

/**
 * One count in the summary line: the number, its noun, and its rows on click.
 * `wide` is the total: on a phone it takes the whole first line, number and
 * noun side by side, over the three counts that add up to it.
 */
function StageCount({ value, label, onClick, wide = false }: { value: number; label: string; onClick: () => void; wide?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`group inline-flex min-h-[44px] items-center gap-1.5 rounded-md text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
        wide ? 'max-md:col-span-3' : 'max-md:flex-col max-md:items-start max-md:justify-center max-md:gap-0 max-md:text-left'
      }`}
    >
      <span className="text-base font-semibold tabular-nums text-foreground">{value.toLocaleString()}</span>
      <span className="text-muted-foreground underline-offset-4 group-hover:text-foreground group-hover:underline">{label}</span>
    </button>
  );
}

export default StageMappingSettingsV2;
