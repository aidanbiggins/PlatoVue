'use client';

/**
 * Column Mapping Settings V2 — Visual table design
 *
 * After import: shows the last-imported raw headers alongside their current mappings.
 * Before import: shows an empty state directing users to upload data first.
 * Also shows any saved custom aliases with ability to edit/delete.
 */

import React, { useState, useCallback, useMemo } from 'react';
import { SETTINGS_TILE_HELP } from './kpiTileHelp';
import { ChevronDown, Trash2, Plus, Upload } from 'lucide-react';
import { EmptyStateV2 } from './EmptyStateV2';
import { KPICardV2 } from './KPICardV2';
import { MobileKpiGrid } from './MobileKpiGrid';
import { Badge, Button, IconButton, Input, Select, SELECT, VERBATIM_INPUT_PROPS } from '../common/controls';
import { SortableHeaderV2 } from './table';
import type { SortDirection } from './table';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { BUILT_IN_COLUMN_ALIASES } from '../../services/csvParser';
import { FIELD_GROUPS, ALL_CANONICAL_FIELDS } from './columnMappingFields';
import { QUIET_DISABLED, SettingsCountRow, SettingsSaveBar, SettingsSection } from './SettingsSection';

const SKIP_VALUE = '__skip__';

/** Why each column count opens no rows: the tiles and a phone's count row say the same. */
const COUNT_NO_EVIDENCE = {
  autoMatched: 'Counts the columns in your last import file that matched a built-in field name. It is a configuration count; no candidate rows are behind it.',
  customMapped: 'Counts the columns in your last import file mapped by a custom alias. It is a configuration count; no candidate rows are behind it.',
  skipped: 'Counts the columns in your last import file that were not imported. It is a configuration count; no candidate rows are behind it.',
};

/**
 * Classify a raw header: is it auto-matched (builtin), custom-mapped, or skipped?
 */
function classifyHeader(
  rawHeader: string,
  customAliases: Record<string, string[]>,
): { canonicalField: string | null; source: 'builtin' | 'custom' | 'skipped' } {
  const normalized = rawHeader
    .replace(/[^\x20-\x7E]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');

  // Check custom aliases first
  for (const [canonical, aliases] of Object.entries(customAliases)) {
    if (aliases.some(a => a.toLowerCase().replace(/[^a-z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') === normalized)) {
      return { canonicalField: canonical, source: 'custom' };
    }
  }

  // Check built-in aliases
  for (const [canonical, aliases] of Object.entries(BUILT_IN_COLUMN_ALIASES)) {
    if (normalized === canonical || aliases.some(a => a.replace(/_+/g, '_').replace(/^_|_$/g, '') === normalized)) {
      return { canonicalField: canonical, source: 'builtin' };
    }
  }

  // Check if it's a canonical field name directly
  if (ALL_CANONICAL_FIELDS.includes(normalized)) {
    return { canonicalField: normalized, source: 'builtin' };
  }

  return { canonicalField: null, source: 'skipped' };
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

type HeaderRow = { rawHeader: string } & ReturnType<typeof classifyHeader>;

function headerSortValue(column: string, row: HeaderRow, override: string | undefined): SortValue {
  const effectiveField = override !== undefined ? (override === SKIP_VALUE ? null : override) : row.canonicalField;
  const effectiveSource = override !== undefined ? (override === SKIP_VALUE ? 'skipped' : 'custom') : row.source;
  switch (column) {
    case 'rawHeader':
      return row.rawHeader;
    case 'canonicalField':
      return effectiveField; // skipped columns have no target and sort last
    case 'status':
      return effectiveSource;
    default:
      return null;
  }
}

export function ColumnMappingSettingsV2({ onOpenImport }: { onOpenImport?: () => void } = {}) {
  const { state, rawDataStore, updateConfig, refreshMetrics } = useDashboard();
  const isMobile = useIsMobile();
  const { config } = state.dataStore;
  const customAliases = useMemo(() => config.columnMapping?.customAliases || {}, [config.columnMapping?.customAliases]);
  const lastImportHeaders = config.columnMapping?.lastImportHeaders;
  const hasImportedData = lastImportHeaders && lastImportHeaders.length > 0;

  // -- Visual mapping table state (for headers from last import) --
  const headerClassifications = useMemo(() => {
    if (!lastImportHeaders) return [];
    return lastImportHeaders.map(rawHeader => ({
      rawHeader,
      ...classifyHeader(rawHeader, customAliases),
    }));
  }, [lastImportHeaders, customAliases]);

  // -- Local overrides: rawHeader -> canonical field (or SKIP_VALUE) --
  const [overrides, setOverrides] = useState<Record<string, string>>({});
  const [isDirty, setIsDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Adding or removing an alias saves at once, apart from the table's draft.
  const [aliasSaved, setAliasSaved] = useState(false);
  const [aliasError, setAliasError] = useState<string | null>(null);

  // Sort state. null = column order of the last import. Order is frozen at click time so a
  // changed dropdown never moves its row. Cycle: import order -> desc -> asc -> import order.
  const [sort, setSort] = useState<SortState>(null);
  const [rowOrder, setRowOrder] = useState<string[] | null>(null);

  const handleSort = useCallback((column: string) => {
    const next: SortState =
      sort?.column !== column ? { column, direction: 'desc' }
      : sort.direction === 'desc' ? { column, direction: 'asc' }
      : null;
    setSort(next);
    setRowOrder(next
      ? orderKeys(headerClassifications, r => r.rawHeader, r => headerSortValue(next.column, r, overrides[r.rawHeader]), next.direction)
      : null);
  }, [sort, headerClassifications, overrides]);

  const orderedHeaders = useMemo(
    () => applyOrder(headerClassifications, r => r.rawHeader, rowOrder),
    [headerClassifications, rowOrder]
  );

  const headerProps = {
    sortColumn: sort?.column ?? '',
    sortDirection: sort?.direction ?? 'desc' as SortDirection,
    onSort: handleSort,
  };

  // -- Custom alias management (manual additions beyond the import table) --
  const [newAliasField, setNewAliasField] = useState('');
  const [newAliasValue, setNewAliasValue] = useState('');

  const handleOverrideChange = useCallback((rawHeader: string, value: string) => {
    setOverrides(prev => ({ ...prev, [rawHeader]: value }));
    setIsDirty(true);
    setSaved(false);
  }, []);

  const handleAddCustomAlias = useCallback(async () => {
    if (!newAliasField || !newAliasValue.trim()) return;
    const existing = customAliases[newAliasField] || [];
    const newAliases = newAliasValue.split(',').map(a => a.trim()).filter(a => a.length > 0);
    const merged = [...new Set([...existing, ...newAliases])];

    const newConfig = {
      ...config,
      columnMapping: {
        ...config.columnMapping,
        customAliases: { ...customAliases, [newAliasField]: merged },
      },
      lastUpdated: new Date(),
      lastUpdatedBy: 'user',
    };
    setIsSaving(true);
    setAliasError(null);
    const result = await updateConfig(newConfig);
    setIsSaving(false);
    if (!result.saved) {
      // Nothing persisted — keep the alias in the form so it isn't lost.
      setAliasError(result.error ?? 'Could not save the custom alias.');
      return;
    }
    setNewAliasField('');
    setNewAliasValue('');
    setAliasSaved(true);
    setTimeout(() => setAliasSaved(false), 3000);
  }, [newAliasField, newAliasValue, customAliases, config, updateConfig]);

  const handleRemoveAlias = useCallback(async (fieldKey: string, alias: string) => {
    const existing = customAliases[fieldKey] || [];
    const updated = existing.filter(a => a !== alias);
    const newCustomAliases = { ...customAliases };
    if (updated.length > 0) {
      newCustomAliases[fieldKey] = updated;
    } else {
      delete newCustomAliases[fieldKey];
    }

    const newConfig = {
      ...config,
      columnMapping: {
        ...config.columnMapping,
        customAliases: newCustomAliases,
      },
      lastUpdated: new Date(),
      lastUpdatedBy: 'user',
    };
    setIsSaving(true);
    setAliasError(null);
    const result = await updateConfig(newConfig);
    setIsSaving(false);
    if (!result.saved) {
      setAliasError(result.error ?? 'Could not remove the custom alias.');
    }
  }, [customAliases, config, updateConfig]);

  const handleSaveOverrides = useCallback(async () => {
    // Merge overrides into custom aliases
    const newCustomAliases = { ...customAliases };

    for (const [rawHeader, canonical] of Object.entries(overrides)) {
      if (canonical === SKIP_VALUE) {
        // Remove this rawHeader from any existing custom alias lists
        for (const [key, aliases] of Object.entries(newCustomAliases)) {
          const normalized = rawHeader.toLowerCase().replace(/[^a-z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
          newCustomAliases[key] = aliases.filter(
            a => a.toLowerCase().replace(/[^a-z0-9]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') !== normalized
          );
          if (newCustomAliases[key].length === 0) delete newCustomAliases[key];
        }
      } else {
        // Add rawHeader as a custom alias for the selected canonical field
        const existing = newCustomAliases[canonical] || [];
        if (!existing.includes(rawHeader)) {
          newCustomAliases[canonical] = [...existing, rawHeader];
        }
      }
    }

    const newConfig = {
      ...config,
      columnMapping: {
        ...config.columnMapping,
        customAliases: newCustomAliases,
      },
      lastUpdated: new Date(),
      lastUpdatedBy: 'user',
    };
    setIsSaving(true);
    setSaveError(null);
    const result = await updateConfig(newConfig);
    setIsSaving(false);
    if (!result.saved) {
      // Keep the pending overrides on screen — none of them were persisted.
      setSaveError(result.error ?? 'Could not save column mappings.');
      return;
    }
    refreshMetrics();
    setOverrides({});
    setIsDirty(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  }, [overrides, customAliases, config, updateConfig, refreshMetrics]);

  // Build grouped dropdown options
  const groupedOptions = useMemo(() => {
    return FIELD_GROUPS.map(group => ({
      label: group.label,
      options: group.fields.map(f => ({
        value: f.key,
        label: `${f.key} — ${f.description}`,
        // A phone's picker is narrow: the plain name leads, so a cut-off
        // label still says where the column goes.
        phoneLabel: `${f.description} · ${f.key}`,
      })),
    }));
  }, []);

  // Flat option list for the kit Select (which has no optgroup); the group name
  // rides along as the option hint so the grouping information is not lost.
  const aliasFieldOptions = useMemo(
    () => groupedOptions.flatMap(group =>
      group.options.map(opt => ({ value: opt.value, label: opt.value, hint: group.label }))
    ),
    [groupedOptions]
  );

  // Stats
  const totalCustomAliases = Object.values(customAliases).reduce((sum, arr) => sum + arr.length, 0);
  const autoMatchedCount = headerClassifications.filter(h => h.source === 'builtin').length;
  const customMatchedCount = headerClassifications.filter(h => h.source === 'custom').length;
  const skippedCount = headerClassifications.filter(h => h.source === 'skipped').length;

  // The workspace may hold data from a sync or sample data with no CSV
  // import on file: say which, rather than "no data" beside a full sidebar.
  const loaded = rawDataStore ?? state.dataStore;
  const workspaceHasData = loaded.requisitions.length > 0 || loaded.candidates.length > 0;

  const discardOverrides = () => {
    setOverrides({});
    setIsDirty(false);
    setSaveError(null);
  };

  return (
    <div className="space-y-6">
      {/* Before import: empty state */}
      {!hasImportedData && (
        <EmptyStateV2
          className="glass-panel px-6"
          icon={Upload}
          title={workspaceHasData ? 'No CSV import on file' : 'No import yet'}
          // One sentence of reason; what the page applies to is in its help.
          description={workspaceHasData
            ? 'This workspace’s data came from a sync, sample data or an earlier import, so there are no columns to show.'
            : 'Import a CSV or Excel file first.'}
          actions={onOpenImport ? (
            <Button variant="secondary" icon={Upload} onClick={onOpenImport}>Go to Import</Button>
          ) : undefined}
        />
      )}

      {/* After import: visual mapping table */}
      {hasImportedData && (
        <>
          {/* Summary stats. A phone has them as one count row in the card
              below (three configuration counts are not worth half a screen). */}
          {!isMobile && (
          <MobileKpiGrid desktopCols="sm:grid-cols-3">
            <KPICardV2
              label="Auto-matched"
              helpText={SETTINGS_TILE_HELP.autoMatched}
              value={autoMatchedCount.toLocaleString()}
              accent="success"
              noEvidence={COUNT_NO_EVIDENCE.autoMatched}
            />
            <KPICardV2
              label="Custom-mapped"
              helpText={SETTINGS_TILE_HELP.customMapped}
              value={customMatchedCount.toLocaleString()}
              accent="primary"
              noEvidence={COUNT_NO_EVIDENCE.customMapped}
            />
            <KPICardV2
              label="Skipped"
              helpText={SETTINGS_TILE_HELP.skipped}
              value={skippedCount.toLocaleString()}
              accent="muted"
              noEvidence={COUNT_NO_EVIDENCE.skipped}
            />
          </MobileKpiGrid>
          )}

          {/* Mapping table */}
          <SettingsSection
            title="Columns from your last import"
            // When a change takes effect, a scope; how to change one is in the help.
            description="Changes apply from the next import."
          >
            {/* Below md the 500px table becomes one card per source column:
                the header on top, the target field picker full width. */}
            {isMobile ? (
            <>
            <SettingsCountRow
              className="mb-4"
              items={[
                { value: autoMatchedCount, label: 'auto-matched', helpText: SETTINGS_TILE_HELP.autoMatched, noEvidence: COUNT_NO_EVIDENCE.autoMatched },
                { value: customMatchedCount, label: 'custom-mapped', helpText: SETTINGS_TILE_HELP.customMapped, noEvidence: COUNT_NO_EVIDENCE.customMapped },
                { value: skippedCount, label: 'skipped', helpText: SETTINGS_TILE_HELP.skipped, noEvidence: COUNT_NO_EVIDENCE.skipped },
              ]}
            />
            <ul className="space-y-2">
              {orderedHeaders.map(({ rawHeader, canonicalField, source }) => {
                const overrideValue = overrides[rawHeader];
                const effectiveSource = overrideValue !== undefined
                  ? (overrideValue === SKIP_VALUE ? 'skipped' : 'custom')
                  : source;
                return (
                  <li key={rawHeader} className="rounded-lg border border-border/50 bg-muted/30 p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 text-sm font-medium text-foreground break-words">{rawHeader}</div>
                      <Badge
                        tone={effectiveSource === 'builtin' ? 'success' : effectiveSource === 'custom' ? 'info' : 'neutral'}
                        className="shrink-0 whitespace-nowrap"
                      >
                        {effectiveSource === 'builtin' ? 'auto' : effectiveSource === 'custom' ? 'custom' : 'skip'}
                      </Badge>
                    </div>
                    <div className="relative">
                      <select
                        aria-label={`Mapped field for ${rawHeader}`}
                        className={SELECT}
                        value={overrideValue ?? (canonicalField || SKIP_VALUE)}
                        onChange={(e) => handleOverrideChange(rawHeader, e.target.value)}
                      >
                        <option value={SKIP_VALUE}>Skipped</option>
                        {groupedOptions.map(group => (
                          <optgroup key={group.label} label={group.label}>
                            {group.options.map(opt => (
                              <option key={opt.value} value={opt.value}>
                                {opt.phoneLabel}
                              </option>
                            ))}
                          </optgroup>
                        ))}
                      </select>
                      <ChevronDown
                        className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
                        aria-hidden="true"
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
            </>
            ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[500px]">
                <thead>
                  <tr className="border-b border-border bg-muted/30">
                    <SortableHeaderV2 column="rawHeader" label="Your column" {...headerProps} />
                    <SortableHeaderV2 column="canonicalField" label="Maps to" {...headerProps} />
                    <SortableHeaderV2 column="status" label="Status" className="w-[80px]" {...headerProps} />
                  </tr>
                </thead>
                <tbody>
                  {orderedHeaders.map(({ rawHeader, canonicalField, source }) => {
                    const overrideValue = overrides[rawHeader];
                    const effectiveSource = overrideValue !== undefined
                      ? (overrideValue === SKIP_VALUE ? 'skipped' : 'custom')
                      : source;

                    return (
                      <tr key={rawHeader} className="border-b border-border/50 hover:bg-muted/30">
                        <td className="px-4 py-3">
                          <div className="text-sm font-medium text-foreground truncate max-w-[250px]" title={rawHeader}>
                            {rawHeader}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="relative">
                            <select
                              aria-label="Mapped field"
                              className={SELECT}
                              value={overrideValue ?? (canonicalField || SKIP_VALUE)}
                              onChange={(e) => handleOverrideChange(rawHeader, e.target.value)}
                            >
                              <option value={SKIP_VALUE}>Skipped</option>
                              {groupedOptions.map(group => (
                                <optgroup key={group.label} label={group.label}>
                                  {group.options.map(opt => (
                                    <option key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </optgroup>
                              ))}
                            </select>
                            <ChevronDown
                              className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
                              aria-hidden="true"
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge
                            tone={effectiveSource === 'builtin' ? 'success' : effectiveSource === 'custom' ? 'info' : 'neutral'}
                            className="whitespace-nowrap"
                          >
                            {effectiveSource === 'builtin' ? 'auto' : effectiveSource === 'custom' ? 'custom' : 'skip'}
                          </Badge>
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
              onSave={() => { void handleSaveOverrides(); }}
              onDiscard={discardOverrides}
              saving={isSaving}
              error={saveError}
              savedMessage={saved ? 'Column mappings saved. Changes apply from the next import.' : null}
              subject="column mappings"
            />
          </SettingsSection>
        </>
      )}

      {/* Custom aliases section (always visible) */}
      <SettingsSection
        title={(
          <span className="inline-flex items-center gap-2">
            Custom aliases
            {totalCustomAliases > 0 && <Badge tone="neutral">{totalCustomAliases.toLocaleString()}</Badge>}
          </span>
        )}
        // What an alias is is in the page's help.
      >
        {/* Existing custom aliases */}
        {Object.entries(customAliases).length > 0 ? (
          <div className="space-y-2 mb-4">
            {Object.entries(customAliases).map(([fieldKey, aliases]) => (
              <div key={fieldKey} className="flex items-start gap-2">
                <code className="text-xs bg-muted px-1.5 py-0.5 rounded text-foreground mt-0.5 shrink-0">
                  {fieldKey}
                </code>
                <div className="flex flex-wrap gap-1">
                  {aliases.map(alias => (
                    <span
                      key={alias}
                      className="inline-flex items-center gap-1 text-xs bg-muted text-foreground pl-2 rounded-full group"
                    >
                      {alias}
                      <IconButton
                        aria-label={`Remove alias ${alias}`}
                        className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 hover:text-destructive"
                        onClick={() => handleRemoveAlias(fieldKey, alias)}
                      >
                        <Trash2 className="w-4 h-4" />
                      </IconButton>
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="mb-3 text-sm text-muted-foreground">None yet.</p>
        )}

        {/* Add new custom alias */}
        <div className="flex flex-col sm:flex-row gap-2">
          <label id="new-alias-field-label" htmlFor="new-alias-field" className="sr-only">
            Field for new custom alias
          </label>
          <Select
            id="new-alias-field"
            labelledBy="new-alias-field-label"
            className="sm:w-[200px]"
            options={aliasFieldOptions}
            value={newAliasField}
            onChange={setNewAliasField}
            placeholder="Select field..."
            allowEmpty
          />
          <Input
            type="text"
            aria-label="Column name aliases, separated by commas"
            className="flex-1"
            placeholder="Column name aliases, separated by commas..."
            {...VERBATIM_INPUT_PROPS}
            value={newAliasValue}
            onChange={(e) => setNewAliasValue(e.target.value)}
          />
          <Button
            variant="primary"
            icon={Plus}
            className={QUIET_DISABLED}
            onClick={handleAddCustomAlias}
            disabled={!newAliasField || !newAliasValue.trim() || isSaving}
          >
            Add
          </Button>
        </div>
        {aliasSaved && <p role="status" className="mt-2 text-sm text-success">Alias saved. It applies from the next import.</p>}
        {aliasError && <p role="alert" className="mt-2 text-sm text-destructive">{aliasError}</p>}
      </SettingsSection>
    </div>
  );
}

export default ColumnMappingSettingsV2;
