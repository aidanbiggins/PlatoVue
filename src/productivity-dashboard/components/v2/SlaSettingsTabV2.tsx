'use client';

/**
 * SLA Settings Tab V2 - Configure stage SLAs and owner assignments
 *
 * V2 component that renders as a sub-view within SettingsTabV2.
 * Uses V2 design patterns: glass-panel, Tailwind tokens, lucide-react icons.
 */

import React, { useState, useCallback, useEffect, useId, useMemo, useRef } from 'react';
import { RotateCcw, Plus, Trash2, ChevronRight } from 'lucide-react';
import { useAuth } from '../../../contexts/AuthContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { SlaPolicy, SlaOwnerType, DEFAULT_SLA_POLICIES, resolveSlaPolicies, validSlaPolicies } from '../../types/slaTypes';
import { CanonicalStage } from '../../types';
import { Checkbox } from '../../../components/ui/toggles';
import { Button, Field, IconButton, Input, Notice, NumberInput, Select, Toggle } from '../common/controls';
import { ConfirmDialog } from '../common/overlay/ConfirmDialog';
import { LabelTitle } from './HeadingsV2';
import { SettingsSaveBar, SettingsSection } from './SettingsSection';
import { SortableHeaderV2 } from './table';
import { stageLabel } from './canonicalStageOptions';
import type { SortDirection } from './table';

// Storage key for SLA policies. Pre-org-scoping installs wrote a single global
// key, so policies configured for one org leaked into every other org.
const LEGACY_SLA_POLICIES_KEY = 'platovue_sla_policies';
// AuthContext keeps the active org id here (contexts/AuthContext.tsx).
const CURRENT_ORG_KEY = 'current_org_id';

function slaPoliciesKey(orgId: string): string {
  return `${LEGACY_SLA_POLICIES_KEY}_${orgId}`;
}

/** Active org id for callers that have no auth context (e.g. BottlenecksTabV2). */
function activeOrgId(): string | null {
  try {
    return localStorage.getItem(CURRENT_ORG_KEY);
  } catch {
    return null;
  }
}

// Load SLA policies for one org, migrating the pre-scoping global key once
// (so existing configuration survives) and then falling back to defaults.
//
// The migration is one-shot and adopts the key for a single org: reading it
// without deleting it meant every other org in the browser kept inheriting
// org A's SLAs, which is the leak this replaces. After the copy the global
// key is gone, so every other org starts from DEFAULT_SLA_POLICIES.
function loadSlaPolicies(orgId: string | null): SlaPolicy[] {
  try {
    const stored = orgId ? localStorage.getItem(slaPoliciesKey(orgId)) : null;
    if (stored) {
      const parsed = JSON.parse(stored);
      if (!validSlaPolicies(parsed)) throw new Error('Invalid stored response targets');
      return parsed;
    }
    const legacy = localStorage.getItem(LEGACY_SLA_POLICIES_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy) as SlaPolicy[];
      if (!validSlaPolicies(parsed)) throw new Error('Invalid legacy response targets');
      if (orgId) {
        // Write the scoped copy first: if that throws (quota, private mode)
        // the legacy key must survive rather than be lost.
        localStorage.setItem(slaPoliciesKey(orgId), legacy);
        localStorage.removeItem(LEGACY_SLA_POLICIES_KEY);
      }
      return parsed;
    }
  } catch (e) {
    console.error('Failed to load SLA policies:', e);
  }
  return [...DEFAULT_SLA_POLICIES];
}

// Save SLA policies for one org. Throws so the caller can surface the failure
// instead of showing "saved" for a write that never landed.
function saveSlaPolicies(orgId: string, policies: SlaPolicy[]): void {
  localStorage.setItem(slaPoliciesKey(orgId), JSON.stringify(policies));
}

// Export for use by other components. Reads the org the user is currently in.
export function getSlaPolicies(orgId?: string | null, configuredPolicies?: SlaPolicy[]): SlaPolicy[] {
  if (configuredPolicies !== undefined) return resolveSlaPolicies(configuredPolicies);
  return loadSlaPolicies(orgId ?? activeOrgId());
}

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
 * The stages a response target can be set on. The SLA service keys dwell time
 * by canonical stage (checkSlaBreach matches stage_key exactly), so a target
 * keyed by any other word never fires. Terminal stages have no dwell.
 */
const SLA_STAGES: string[] = [
  CanonicalStage.LEAD, CanonicalStage.APPLIED, CanonicalStage.SCREEN, CanonicalStage.HM_SCREEN,
  CanonicalStage.ONSITE, CanonicalStage.FINAL, CanonicalStage.OFFER,
];
const isFunnelStage = (key: string) => SLA_STAGES.includes(key.trim().toUpperCase());

const OWNER_OPTIONS = [
  { value: 'RECRUITER', label: 'Recruiter' },
  { value: 'HM', label: 'Hiring manager' },
  { value: 'OPS', label: 'TA Ops' },
];

/** One neutral chip for a stage key, the same face Stage mapping gives it. */
const STAGE_KEY_CHIP_FACE = 'inline-flex rounded-md bg-muted px-2 py-0.5 text-xs font-medium tracking-wide text-foreground';
/**
 * In the table a key is one word (HM_SCREEN): the column grows to fit it, so
 * it never breaks mid-word inside a column that could have made room.
 */
const STAGE_KEY_CHIP = `${STAGE_KEY_CHIP_FACE} break-words`;
/**
 * In a phone card the key sits beside the remove button and the card cannot
 * grow. A custom key can be any length, so the chip may shrink and break
 * anywhere, which it does only once the key no longer fits on the line.
 */
const STAGE_KEY_CARD_CHIP = `${STAGE_KEY_CHIP_FACE} min-w-0 [overflow-wrap:anywhere]`;
/** Row actions are quiet until pointed at: grey, turning destructive on hover. */
const REMOVE_BUTTON = 'text-muted-foreground hover:text-destructive hover:bg-destructive/10 shrink-0';

// Header definitions, in the header's own tooltip rather than a glossary card.
const STAGE_DEFINITION = 'The funnel stage this target applies to. Your ATS stage names reach these through Settings › Stage mapping.';
const TIME_LIMIT_DEFINITION = 'The longest a candidate should spend in this stage, in hours, before it counts as a breach.';
const OWNER_DEFINITION = 'Who moves candidates through this stage; breaches are attributed to this role. Recruiter: screens, sourcing, offer management. Hiring manager: HM screens, interviews, final decisions. TA Ops: administrative tasks, background checks.';

/** "3 days" beside a whole number of hours, "1.5 days" otherwise; nothing under a day. */
function hoursAsDays(hours: number): string | null {
  if (!Number.isFinite(hours) || hours < 24) return null;
  const days = hours / 24;
  const shown = Number.isInteger(days) ? String(days) : days.toFixed(1);
  return `${shown} ${days === 1 ? 'day' : 'days'}`;
}

const SLA_SORT_ACCESSORS: Record<string, (p: SlaPolicy) => SortValue> = {
  stage_key: p => p.stage_key,
  display_name: p => p.display_name,
  sla_hours: p => p.sla_hours,
  owner_type: p => p.owner_type,
  enabled: p => (p.enabled ? 1 : 0),
};

interface SlaSettingsProps {
  configuredPolicies?: SlaPolicy[];
  onSave?: (policies: SlaPolicy[]) => Promise<{ saved: boolean; error?: string }>;
}

export function SlaSettingsTabV2({ configuredPolicies, onSave }: SlaSettingsProps = {}) {
  const { currentOrg } = useAuth();
  const orgId = currentOrg?.id ?? null;
  const isMobile = useIsMobile();

  const [policies, setPolicies] = useState<SlaPolicy[]>(() => getSlaPolicies(orgId, configuredPolicies));
  const [isSaving, setIsSaving] = useState(false);
  // Phone: which stages are open for editing. Each starts as one summary line.
  const [openStages, setOpenStages] = useState<Set<string>>(() => new Set());
  const toggleStage = (key: string) => setOpenStages(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  // A stage a failed save opened, to scroll to once its fields render (settings-18).
  const revealStage = useRef<string | null>(null);
  const scopeRef = useRef({ orgId, active: true, saving: false });
  if (scopeRef.current.orgId !== orgId) scopeRef.current = { orgId, active: true, saving: false };
  const [isDirty, setIsDirty] = useState(false);
  const configuredPoliciesRef = useRef(configuredPolicies);
  configuredPoliciesRef.current = configuredPolicies;
  const dirtyRef = useRef(isDirty);
  dirtyRef.current = isDirty;
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);

  // Pending destructive actions.
  const [showResetConfirm, setShowResetConfirm] = useState(false);

  // Policies are per-org — reload them when the user switches orgs so the
  // previous org's SLAs are never shown (or saved) under the new one.
  useEffect(() => {
    const scope = scopeRef.current;
    scope.active = true;
    setPolicies(getSlaPolicies(orgId, configuredPoliciesRef.current));
    setIsDirty(false);
    setSuccess(null);
    setError(null);
    setIsSaving(false);
    setShowResetConfirm(false);
    return () => { scope.active = false; };
  }, [orgId]);

  useEffect(() => {
    if (!dirtyRef.current) setPolicies(getSlaPolicies(orgId, configuredPolicies));
  }, [orgId, configuredPolicies]);

  useEffect(() => {
    if (!success) return;
    const timer = setTimeout(() => setSuccess(null), 3000);
    return () => clearTimeout(timer);
  }, [success]);

  // Sort state. null = pipeline sequence as configured (LEAD -> ... -> OFFER, custom stages after).
  const [sort, setSort] = useState<SortState>(null);
  const [rowOrder, setRowOrder] = useState<string[] | null>(null);

  // Cycle: sequence -> desc -> asc -> sequence. Order is frozen at click time so typing in a row never moves it.
  const handleSort = useCallback((column: string) => {
    const next: SortState =
      sort?.column !== column ? { column, direction: 'desc' }
      : sort.direction === 'desc' ? { column, direction: 'asc' }
      : null;
    setSort(next);
    const get = next ? SLA_SORT_ACCESSORS[next.column] : undefined;
    setRowOrder(next && get ? orderKeys(policies, p => p.stage_key, get, next.direction) : null);
  }, [sort, policies]);

  // Rows carry their index into `policies` so the index-based update/remove handlers stay unchanged.
  const orderedRows = useMemo(
    () => applyOrder(policies.map((policy, index) => ({ policy, index })), r => r.policy.stage_key, rowOrder),
    [policies, rowOrder]
  );

  const headerProps = {
    sortColumn: sort?.column ?? '',
    sortDirection: sort?.direction ?? 'desc' as SortDirection,
    onSort: handleSort,
  };

  // New policy form state
  const [newStageKey, setNewStageKey] = useState('');
  const uncoveredStages = useMemo(
    () => SLA_STAGES.filter(stage => !policies.some(policy => policy.stage_key.trim().toUpperCase() === stage)),
    [policies],
  );
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newSlaHours, setNewSlaHours] = useState(72);
  const [newOwnerType, setNewOwnerType] = useState<SlaOwnerType>('RECRUITER');

  const fieldId = useId();
  useEffect(() => {
    const key = revealStage.current;
    if (!key) return;
    revealStage.current = null;
    document.getElementById(`${fieldId}-m-panel-${key}`)?.scrollIntoView?.({ block: 'center' });
  }, [openStages, fieldId]);
  const newStageKeyId = `${fieldId}-stage-key`;
  const chooseNewStage = (stage: string) => {
    setNewStageKey(stage);
    // The funnel name is the sensible display name; typing over it stays possible.
    if (stage && !newDisplayName.trim()) setNewDisplayName(stageLabel(stage as CanonicalStage));
  };
  const newDisplayNameId = `${fieldId}-display-name`;
  const newSlaHoursId = `${fieldId}-sla-hours`;
  const newOwnerTypeId = `${fieldId}-owner-type`;

  // Update a policy
  const handleUpdatePolicy = useCallback((index: number, field: keyof SlaPolicy, value: any) => {
    setPolicies(prev => {
      const updated = [...prev];
      updated[index] = { ...updated[index], [field]: value };
      return updated;
    });
    setIsDirty(true);
  }, []);

  // Remove a policy
  const handleRemovePolicy = useCallback((index: number) => {
    setPolicies(prev => prev.filter((_, i) => i !== index));
    setIsDirty(true);
  }, []);

  // Add a new policy
  const handleAddPolicy = useCallback(() => {
    if (!newStageKey.trim() || !newDisplayName.trim()) return;
    const stageKey = newStageKey.trim().toUpperCase();
    if (policies.some(policy => policy.stage_key.toUpperCase() === stageKey)) {
      setAddError(`A policy for ${stageKey} already exists. Edit that policy instead.`);
      return;
    }
    if (!Number.isInteger(newSlaHours) || newSlaHours < 1 || newSlaHours > 720) {
      setAddError('Choose an SLA between 1 and 720 hours.');
      return;
    }
    setAddError(null);

    const newPolicy: SlaPolicy = {
      stage_key: stageKey,
      display_name: newDisplayName.trim(),
      sla_hours: newSlaHours,
      owner_type: newOwnerType,
      enabled: true,
    };

    setPolicies(prev => [...prev, newPolicy]);
    setNewStageKey('');
    setNewDisplayName('');
    setNewSlaHours(72);
    setNewOwnerType('RECRUITER');
    setIsDirty(true);
  }, [newStageKey, newDisplayName, newSlaHours, newOwnerType, policies]);

  // Save changes
  const handleSave = useCallback(async () => {
    const scope = scopeRef.current;
    if (scope.saving || !scope.active) return;
    const invalidPolicy = policies.find(policy => !policy.display_name.trim() || !Number.isInteger(policy.sla_hours) || policy.sla_hours < 1 || policy.sla_hours > 720);
    if (invalidPolicy) {
      setError(`Check ${invalidPolicy.stage_key}: each policy needs a display name and an SLA between 1 and 720 hours.`);
      // On a phone each stage is a closed line that shows its display name,
      // not its key: open the one the error names, so the bad field is in view.
      revealStage.current = invalidPolicy.stage_key;
      setOpenStages(prev => (prev.has(invalidPolicy.stage_key) ? new Set(prev) : new Set(prev).add(invalidPolicy.stage_key)));
      return;
    }
    if (!orgId) {
      setError('No organization selected. SLA policies are saved per organization.');
      return;
    }
    scope.saving = true;
    setIsSaving(true);
    setSuccess(null);
    setError(null);
    try {
      if (onSave) {
        const result = await onSave(policies);
        if (scopeRef.current !== scope || !scope.active) return;
        if (!result.saved) {
          setError(result.error ?? 'The response targets could not be saved. Your edits are still here.');
          return;
        }
      } else {
        saveSlaPolicies(orgId, policies);
      }
      setIsDirty(false);
      setSuccess(onSave ? 'Response targets saved for this organization.' : 'Response targets saved in this browser.');
    } catch (e) {
      console.error('Failed to save SLA policies:', e);
      if (scopeRef.current === scope && scope.active) setError('Could not save response targets. Your edits are still here; try again.');
    } finally {
      scope.saving = false;
      if (scopeRef.current === scope && scope.active) setIsSaving(false);
    }
  }, [orgId, policies, onSave]);

  // Reset to defaults (confirmed through ConfirmDialog, not window.confirm)
  const handleReset = useCallback(() => {
    setShowResetConfirm(false);
    setPolicies([...DEFAULT_SLA_POLICIES]);
    setIsDirty(true);
  }, []);

  // Put the table back to what is saved.
  const handleDiscard = useCallback(() => {
    setPolicies(getSlaPolicies(orgId, configuredPolicies));
    setIsDirty(false);
    setError(null);
  }, [orgId, configuredPolicies]);

  return (
    <fieldset disabled={isSaving} aria-label="Response target configuration" className="min-w-0 space-y-6">
      {configuredPolicies !== undefined && !validSlaPolicies(configuredPolicies) && (
        <Notice tone="warning" role="alert" compact>
          The saved response targets could not be read. Defaults are shown instead; review them and save your corrections.
        </Notice>
      )}

      <SettingsSection
        title="Stage targets"
        actions={(
          <Button variant="ghost" icon={RotateCcw} onClick={() => setShowResetConfirm(true)}>
            Reset to defaults
          </Button>
        )}
        // A phone: Reset is occasional, so it waits in the ⋯ beside the title
        // and the first stage line is the first thing in the card. It still asks first.
        phoneActions={null}
        moreItems={[{ label: 'Reset response targets…', icon: <RotateCcw aria-hidden="true" />, onSelect: () => setShowResetConfirm(true) }]}
      >
        {/* Below md a seven-column grid is a sideways scroll with a 30px
            select in it. One line per stage instead (stage · limit · owner ·
            on or off), which opens on tap to its four fields, so changing one
            limit does not mean scrolling past six editors (settings-18). */}
        {isMobile ? (
        <ul className="space-y-2">
          {orderedRows.map(({ policy, index }) => {
            const open = openStages.has(policy.stage_key);
            const panelId = `${fieldId}-m-panel-${policy.stage_key}`;
            const owner = OWNER_OPTIONS.find(option => option.value === policy.owner_type)?.label ?? policy.owner_type;
            return (
            <li
              key={policy.stage_key}
              className={`rounded-lg border border-border/50 bg-muted/30 ${policy.enabled ? '' : 'opacity-60'}`}
            >
              <button
                type="button"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => toggleStage(policy.stage_key)}
                className="flex min-h-[44px] w-full items-center gap-2 rounded-lg px-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              >
                <ChevronRight className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{policy.display_name || policy.stage_key}</span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{policy.sla_hours}h · {owner} · {policy.enabled ? 'On' : 'Off'}</span>
              </button>
              {open && (
              <div id={panelId} className="space-y-3 border-t border-border/50 p-3">
              <div className="flex items-start justify-between gap-2">
                <span className={STAGE_KEY_CARD_CHIP}>{policy.stage_key}</span>
                {!isFunnelStage(policy.stage_key) && (
                  <IconButton
                    aria-label={`Remove the ${policy.display_name || policy.stage_key} SLA policy`}
                    className={REMOVE_BUTTON}
                    onClick={() => handleRemovePolicy(index)}
                  >
                    <Trash2 className="w-4 h-4" />
                  </IconButton>
                )}
              </div>

              <Field label="Display name" htmlFor={`${fieldId}-m-name-${policy.stage_key}`}>
                <Input
                  id={`${fieldId}-m-name-${policy.stage_key}`}
                  type="text"
                  value={policy.display_name}
                  onChange={(e) => handleUpdatePolicy(index, 'display_name', e.target.value)}
                />
              </Field>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field
                  label="Time limit (hours)"
                  htmlFor={`${fieldId}-m-hours-${policy.stage_key}`}
                  hint={hoursAsDays(policy.sla_hours) ?? undefined}
                >
                  <NumberInput
                    id={`${fieldId}-m-hours-${policy.stage_key}`}
                    value={policy.sla_hours}
                    onValueChange={(hours) => handleUpdatePolicy(index, 'sla_hours', hours)}
                    clamp={false}
                    min={1}
                    max={720}
                  />
                </Field>
                <Field label="Owner" htmlFor={`${fieldId}-m-owner-${policy.stage_key}`}>
                  <Select
                    id={`${fieldId}-m-owner-${policy.stage_key}`}
                    value={policy.owner_type}
                    onChange={(v) => handleUpdatePolicy(index, 'owner_type', v)}
                    options={OWNER_OPTIONS}
                  />
                </Field>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span id={`${fieldId}-m-enabled-${policy.stage_key}`} className="text-sm text-foreground">
                  Enabled
                </span>
                <Toggle
                  checked={policy.enabled}
                  onChange={(checked) => handleUpdatePolicy(index, 'enabled', checked)}
                  aria-labelledby={`${fieldId}-m-enabled-${policy.stage_key}`}
                />
              </div>
              </div>
              )}
            </li>
            );
          })}
          {policies.length === 0 && (
            <li className="py-8 text-center text-sm text-muted-foreground">
              No SLA policies configured. Add one below or reset to defaults.
            </li>
          )}
        </ul>
        ) : (
        <div className="overflow-x-auto -mx-4 px-4 md:-mx-6 md:px-6">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-border">
                <SortableHeaderV2 column="stage_key" label="Stage" title={STAGE_DEFINITION} {...headerProps} />
                <SortableHeaderV2 column="display_name" label="Display name" {...headerProps} />
                <SortableHeaderV2 column="sla_hours" label="Time limit" title={TIME_LIMIT_DEFINITION} {...headerProps} />
                <SortableHeaderV2 column="owner_type" label="Owner" title={OWNER_DEFINITION} {...headerProps} />
                <SortableHeaderV2 column="enabled" label="Enabled" align="center" {...headerProps} />
                <SortableHeaderV2 column="actions" label="" aria-label="Actions" sortable={false} {...headerProps} />
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50">
              {orderedRows.map(({ policy, index }) => (
                <tr
                  key={policy.stage_key}
                  className={`hover:bg-muted/30 transition-colors ${policy.enabled ? '' : 'opacity-50'}`}
                >
                  <td className="px-4 py-3 align-middle">
                    <span className={STAGE_KEY_CHIP}>{policy.stage_key}</span>
                  </td>
                  <td className="px-4 py-3 align-middle">
                    <Input
                      type="text"
                      aria-label={`${policy.display_name || 'Policy'} name`}
                      className="max-w-[200px]"
                      value={policy.display_name}
                      onChange={(e) => handleUpdatePolicy(index, 'display_name', e.target.value)}
                    />
                  </td>
                  <td className="px-4 py-3 align-middle">
                    <div className="flex items-center gap-2">
                      <NumberInput
                        aria-label={`${policy.display_name || 'Policy'} SLA hours`}
                        className="w-20 text-center tabular-nums"
                        value={policy.sla_hours}
                        onValueChange={(hours) => handleUpdatePolicy(index, 'sla_hours', hours)}
                        clamp={false}
                        min={1}
                        max={720}
                      />
                      <span className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                        h{hoursAsDays(policy.sla_hours) ? ` · ${hoursAsDays(policy.sla_hours)}` : ''}
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3 align-middle">
                    <span id={`${fieldId}-owner-label-${policy.stage_key}`} className="sr-only">
                      {`${policy.display_name || 'Policy'} owner`}
                    </span>
                    <Select
                      id={`${fieldId}-owner-${policy.stage_key}`}
                      labelledBy={`${fieldId}-owner-label-${policy.stage_key}`}
                      className="w-[160px]"
                      value={policy.owner_type}
                      onChange={(v) => handleUpdatePolicy(index, 'owner_type', v)}
                      options={OWNER_OPTIONS}
                    />
                  </td>
                  <td className="px-4 py-3 align-middle text-center">
                    <Checkbox
                      checked={policy.enabled}
                      onChange={(checked) => handleUpdatePolicy(index, 'enabled', checked)}
                      aria-label={`${policy.display_name || 'Policy'} enabled`}
                    />
                  </td>
                  <td className="px-2 py-3 align-middle text-right">
                    {/* A funnel stage is turned off with Enabled, not removed; only a
                        key from an older save that matches no stage can be deleted. */}
                    {!isFunnelStage(policy.stage_key) && (
                      <IconButton
                        aria-label={`Remove the ${policy.display_name || policy.stage_key} SLA policy`}
                        className={REMOVE_BUTTON}
                        onClick={() => handleRemovePolicy(index)}
                      >
                        <Trash2 className="w-4 h-4" />
                      </IconButton>
                    )}
                  </td>
                </tr>
              ))}
              {policies.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                    No SLA policies configured. Add one below or reset to defaults.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        )}

        {/* Add a stage: a target for a funnel stage that has none yet. Hidden
            once every stage is covered; a stage is turned off with Enabled. */}
        {uncoveredStages.length > 0 && (
        <div className="mt-6 border-t border-border/60 pt-5">
          <LabelTitle>Add a stage</LabelTitle>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-[1fr_1fr_120px_160px_auto] gap-3 items-end">
            <Field label="Stage" htmlFor={newStageKeyId}>
              <Select
                id={newStageKeyId}
                value={newStageKey}
                onChange={chooseNewStage}
                placeholder="Choose a stage"
                options={uncoveredStages.map(stage => ({ value: stage, label: stageLabel(stage as CanonicalStage) }))}
              />
            </Field>
            <Field label="Display name" htmlFor={newDisplayNameId}>
              <Input
                id={newDisplayNameId}
                type="text"
                placeholder="e.g., Phone screen"
                value={newDisplayName}
                onChange={(e) => setNewDisplayName(e.target.value)}
              />
            </Field>
            <Field label="Hours" htmlFor={newSlaHoursId}>
              <NumberInput
                id={newSlaHoursId}
                value={newSlaHours}
                onValueChange={setNewSlaHours}
                clamp={false}
                min={1}
                max={720}
              />
            </Field>
            <Field label="Owner" htmlFor={newOwnerTypeId}>
              <Select
                id={newOwnerTypeId}
                value={newOwnerType}
                onChange={(v) => setNewOwnerType(v as SlaOwnerType)}
                options={OWNER_OPTIONS}
              />
            </Field>
            <Button
              variant="secondary"
              icon={Plus}
              onClick={handleAddPolicy}
              disabled={!newStageKey.trim() || !newDisplayName.trim()}
            >
              Add
            </Button>
          </div>
          {addError && (
            <p role="alert" className="mt-2 text-sm text-destructive">{addError}</p>
          )}
        </div>
        )}

        <SettingsSaveBar
          className="mt-5"
          dirty={isDirty}
          onSave={() => { void handleSave(); }}
          onDiscard={handleDiscard}
          saving={isSaving}
          error={error}
          savedMessage={success}
          subject="stage targets"
        />
      </SettingsSection>

      {/* Reset confirmation */}
      <ConfirmDialog
        open={showResetConfirm}
        title="Reset SLA policies?"
        tone="danger"
        confirmLabel="Reset to defaults"
        onConfirm={handleReset}
        onCancel={() => setShowResetConfirm(false)}
      >
        Every stage goes back to the default time limit and owner. Your current settings are lost once you save.
      </ConfirmDialog>
    </fieldset>
  );
}

export default SlaSettingsTabV2;
