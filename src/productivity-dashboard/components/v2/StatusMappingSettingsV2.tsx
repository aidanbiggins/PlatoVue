'use client';

/**
 * Status Mapping Settings V2
 *
 * Inline settings view for mapping ATS req-status values to canonical statuses.
 * Mirrors StageMappingSettingsV2 pattern.
 */

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { SETTINGS_TILE_HELP } from './kpiTileHelp';
import { ChevronDown, Wand2, Upload } from 'lucide-react';
import { LabelTitle } from './HeadingsV2';
import { KPICardV2 } from './KPICardV2';
import { MobileKpiGrid } from './MobileKpiGrid';
import { Badge, Button, Notice, SELECT } from '../common/controls';
import { EmptyStateV2 } from './EmptyStateV2';
import { SettingsSaveBar, SettingsSection } from './SettingsSection';
import { SortableHeaderV2 } from './table';
import type { SortDirection } from './table';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useEvidence } from './evidence';
import { evidenceLookup, evidenceRowOf, evidenceSection } from '../../services/evidenceRows';
import type { Candidate } from '../../types/entities';
import { RequisitionStatus } from '../../types';
import type { ReqStatusMapping } from '../../types/config';
import {
  extractAllStatusValues,
  autoSuggestStatusMappings,
  createStatusMappingConfig,
} from '../../services/statusNormalization';

const CANONICAL_STATUSES: { value: RequisitionStatus; label: string; description: string }[] = [
  { value: RequisitionStatus.Open, label: 'Open', description: 'Actively recruiting' },
  { value: RequisitionStatus.Closed, label: 'Closed', description: 'Position filled' },
  { value: RequisitionStatus.OnHold, label: 'On hold', description: 'Paused / frozen' },
  { value: RequisitionStatus.Canceled, label: 'Canceled', description: 'Withdrawn / not filled' },
];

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

/** Matches extractAllStatusValues(), which returns values alphabetically. */
const DEFAULT_SORT: SortState = { column: 'atsStatus', direction: 'asc' };

function statusSortValue(column: string, value: string, mapping: ReqStatusMapping | undefined): SortValue {
  switch (column) {
    case 'atsStatus':
      return value;
    case 'canonicalStatus': {
      // Reference-list order (Open, Closed, On Hold, Canceled); unmapped rows sort last
      const idx = mapping ? CANONICAL_STATUSES.findIndex(cs => cs.value === mapping.canonicalStatus) : -1;
      return idx >= 0 ? idx : null;
    }
    case 'status':
      return mapping ? 'Mapped' : 'Unmapped';
    default:
      return null;
  }
}

export function StatusMappingSettingsV2() {
  const { state, rawDataStore, updateConfig, refreshMetrics, dispatch } = useDashboard();
  const isMobile = useIsMobile();
  // Every loaded row: a status seen only on a review queue still gets mapped.
  const { requisitions, candidates, users, config } = rawDataStore ?? state.dataStore;
  const { openEvidence } = useEvidence();

  // Evidence for the status tiles: the candidates on the requisitions that
  // carry each ATS status value. The tiles count values; a value's rows are
  // the candidates on its requisitions, summarised per requisition.
  const lookup = useMemo(() => evidenceLookup(requisitions, users), [requisitions, users]);
  const candidatesByReq = useMemo(() => {
    const byReq = new Map<string, Candidate[]>();
    for (const c of candidates) {
      const list = byReq.get(c.req_id);
      if (list) list.push(c); else byReq.set(c.req_id, [c]);
    }
    return byReq;
  }, [candidates]);
  const openStatuses = useCallback((title: string, values: string[], description: string) => {
    const sections = values.map(value => {
      const reqs = requisitions.filter(r => r.raw_status === value);
      const rows = reqs.flatMap(r => (candidatesByReq.get(r.req_id) ?? []).map(c => evidenceRowOf(c, lookup, { at: c.applied_at })));
      return { reqCount: reqs.length, section: evidenceSection(value, value, rows, 'Applied on', 'reqSummary') };
    });
    openEvidence({
      title,
      subtitle: 'Status mapping',
      description,
      sections: sections.filter(s => s.section.rows.length > 0).map(s => s.section),
      note: 'A requisition with no candidates on it does not appear.',
    });
  }, [requisitions, candidatesByReq, lookup, openEvidence]);

  const [mappings, setMappings] = useState<ReqStatusMapping[]>([]);
  const [allValues, setAllValues] = useState<string[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const hasData = requisitions.length > 0;

  // Extract values and initialize mappings from config or auto-suggest
  useEffect(() => {
    if (!hasData) return;

    const values = extractAllStatusValues(requisitions);
    setAllValues(values);

    if (config.statusMapping.mappings.length > 0) {
      setMappings(config.statusMapping.mappings);
    } else {
      setMappings(autoSuggestStatusMappings(values));
    }
    setIsDirty(false);
  }, [hasData, requisitions, config]);

  const mappedAtsValues = useMemo(
    () => new Set(mappings.map(m => m.atsStatus)),
    [mappings]
  );

  const unmappedValues = useMemo(
    () => allValues.filter(v => !mappedAtsValues.has(v)),
    [allValues, mappedAtsValues]
  );

  const isComplete = unmappedValues.length === 0;

  // Sort state. Order is frozen when a header is clicked so changing a select never moves its row.
  const [sort, setSort] = useState<SortState>(DEFAULT_SORT);
  const [rowOrder, setRowOrder] = useState<string[] | null>(null);

  const handleSort = useCallback((column: string) => {
    const next: SortState =
      sort?.column !== column ? { column, direction: 'desc' }
      : sort.direction === 'desc' ? { column, direction: 'asc' }
      : DEFAULT_SORT;
    setSort(next);
    const byValue = new Map(mappings.map(m => [m.atsStatus, m]));
    setRowOrder(next ? orderKeys(allValues, v => v, v => statusSortValue(next.column, v, byValue.get(v)), next.direction) : null);
  }, [sort, mappings, allValues]);

  const orderedValues = useMemo(() => applyOrder(allValues, v => v, rowOrder), [allValues, rowOrder]);

  const headerProps = {
    sortColumn: sort?.column ?? '',
    sortDirection: sort?.direction ?? 'desc' as SortDirection,
    onSort: handleSort,
  };

  // A Greenhouse tenant's requisitions come in as Open or Closed already;
  // there is no raw status to translate. A blank table (or, on a phone, a
  // blank card) read as broken.
  const nothingToMap = (
    <EmptyStateV2
      size="sm"
      tone="success"
      title="No ATS status values to map"
      // The reason, in one sentence, for both sources; when the table fills in is in the page's help.
      description="Greenhouse requisitions already carry Open or Closed; a CSV with a status column lists its values here."
    />
  );

  const handleMappingChange = useCallback((atsStatus: string, canonicalStatus: RequisitionStatus | '') => {
    setMappings(prev => {
      const filtered = prev.filter(m => m.atsStatus !== atsStatus);
      if (canonicalStatus) {
        return [...filtered, { atsStatus, canonicalStatus }];
      }
      return filtered;
    });
    setIsDirty(true);
    setSaved(false);
  }, []);

  const handleAutoSuggest = useCallback(() => {
    setMappings(autoSuggestStatusMappings(allValues));
    setIsDirty(true);
    setSaved(false);
  }, [allValues]);

  const handleSave = useCallback(async () => {
    const statusMappingConfig = createStatusMappingConfig(mappings, allValues);
    const newConfig = {
      ...config,
      statusMapping: statusMappingConfig,
      lastUpdated: new Date(),
      lastUpdatedBy: 'user',
    };

    setIsSaving(true);
    setSaveError(null);
    const result = await updateConfig(newConfig);
    setIsSaving(false);
    if (!result.saved) {
      // Nothing persisted — leave the in-memory reqs classified by the mapping
      // the org actually has, and keep the edits on screen.
      setSaveError(result.error ?? 'Could not save status mappings.');
      return;
    }

    // Re-normalize in-memory reqs before refreshing metrics
    dispatch({ type: 'REAPPLY_STATUS_MAPPINGS', payload: statusMappingConfig });

    refreshMetrics();
    setIsDirty(false);
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  }, [mappings, allValues, config, updateConfig, refreshMetrics, dispatch]);

  // Discard: back to the saved mapping, or the suggestion the page opened on.
  const handleDiscard = () => {
    setMappings(config.statusMapping.mappings.length > 0 ? config.statusMapping.mappings : autoSuggestStatusMappings(allValues));
    setIsDirty(false);
    setSaveError(null);
  };

  // Empty state
  if (!hasData) {
    return (
      <EmptyStateV2
        className="glass-panel px-6"
        icon={Upload}
        title="No data imported"
        description="Import your ATS data first to see available status values for mapping."
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Validation status: said only when something needs doing. */}
      {!isComplete && (
        <Notice tone="warning" title={`${unmappedValues.length} status ${unmappedValues.length === 1 ? 'value has' : 'values have'} no mapping`}>
          <div className="mt-1 flex flex-wrap gap-1">
            {unmappedValues.map(v => (
              <code key={v} className="rounded bg-muted px-1.5 py-0.5 text-xs text-foreground">{v}</code>
            ))}
          </div>
        </Notice>
      )}

      {/* The mappings and Auto-suggest; how to map is in the page's help. */}
      <SettingsSection
        title="Requisition status mappings"
        // With no status values there is nothing to suggest for: the table
        // says why, and the button would only be a dead end beside it.
        actions={allValues.length > 0 ? (
          <Button
            variant="secondary"
            icon={Wand2}
            className="whitespace-nowrap w-full sm:w-auto"
            onClick={handleAutoSuggest}
          >
            Auto-suggest
          </Button>
        ) : undefined}
      >

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Mapping table */}
          <div className="md:col-span-2">
            {/* Below md the 480px three-column table becomes one card per ATS
                status: the source value on top, the target picker full width. */}
            {isMobile ? (orderedValues.length === 0 ? nothingToMap : (
            <ul className="space-y-2">
              {orderedValues.map(value => {
                const mapping = mappings.find(m => m.atsStatus === value);
                return (
                  <li key={value} className="rounded-lg border border-border/50 bg-muted/30 p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <code className="text-xs bg-muted px-1.5 py-0.5 rounded text-foreground break-all">{value}</code>
                      {mapping ? <Badge tone="success">Mapped</Badge> : <Badge tone="neutral">Unmapped</Badge>}
                    </div>
                    <div className="relative">
                      <select
                        aria-label={`Canonical status for ${value}`}
                        className={SELECT}
                        value={mapping?.canonicalStatus || ''}
                        onChange={(e) => handleMappingChange(value, e.target.value as RequisitionStatus | '')}
                      >
                        <option value="">-- Select --</option>
                        {CANONICAL_STATUSES.map(cs => (
                          <option key={cs.value} value={cs.value}>{cs.label}</option>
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
            )) : (
            <div className="overflow-x-auto border border-border rounded-lg">
              <table className="w-full text-sm min-w-[480px]">
                <thead className="bg-muted sticky top-0">
                  <tr>
                    <SortableHeaderV2 column="atsStatus" label="ATS status" {...headerProps} />
                    <SortableHeaderV2 column="canonicalStatus" label="Canonical status" {...headerProps} />
                    <SortableHeaderV2 column="status" label="Status" {...headerProps} />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {orderedValues.length === 0 && (
                    <tr>
                      <td colSpan={3} className="p-2">
                        {nothingToMap}
                      </td>
                    </tr>
                  )}
                  {orderedValues.map(value => {
                    const mapping = mappings.find(m => m.atsStatus === value);
                    return (
                      <tr key={value}>
                        <td className="px-3 py-2">
                          <code className="text-xs bg-muted px-1.5 py-0.5 rounded text-foreground">{value}</code>
                        </td>
                        <td className="px-3 py-2">
                          <div className="relative">
                            <select
                              aria-label="Canonical status"
                              className={SELECT}
                              value={mapping?.canonicalStatus || ''}
                              onChange={(e) => handleMappingChange(value, e.target.value as RequisitionStatus | '')}
                            >
                              <option value="">-- Select --</option>
                              {CANONICAL_STATUSES.map(cs => (
                                <option key={cs.value} value={cs.value}>{cs.label}</option>
                              ))}
                            </select>
                            <ChevronDown
                              className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground"
                              aria-hidden="true"
                            />
                          </div>
                        </td>
                        <td className="px-3 py-2">
                          {mapping ? (
                            <Badge tone="success">Mapped</Badge>
                          ) : (
                            <Badge tone="neutral">Unmapped</Badge>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            )}
          </div>

          {/* Canonical statuses reference: a key inside the card, one step
              under the card's own title, not level with it. */}
          <div>
            <LabelTitle className="mb-2">Canonical statuses</LabelTitle>
            {/* A phone lists them as plain lines: filled boxes there read as
                buttons, and these are a key, not controls. */}
            {isMobile ? (
              <ul className="divide-y divide-border/60">
                {CANONICAL_STATUSES.map(cs => (
                  <li key={cs.value} className="py-2">
                    <span className="text-sm font-medium text-foreground">{cs.label}</span>
                    <p className="text-xs text-muted-foreground mt-0.5">{cs.description}</p>
                  </li>
                ))}
              </ul>
            ) : (
            <div className="space-y-1">
              {CANONICAL_STATUSES.map(cs => (
                <div key={cs.value} className="p-2 rounded-md bg-muted/50 border border-border">
                  <span className="text-xs font-medium text-foreground">{cs.label}</span>
                  <p className="text-micro text-muted-foreground mt-0.5">{cs.description}</p>
                </div>
              ))}
            </div>
            )}
          </div>
        </div>

        <SettingsSaveBar
          className="mt-5"
          dirty={isDirty}
          onSave={() => { void handleSave(); }}
          onDiscard={handleDiscard}
          saving={isSaving}
          error={saveError}
          savedMessage={saved ? 'Status mappings saved. Metrics recalculated.' : null}
          subject="status mappings"
        />
      </SettingsSection>

      {/* Summary stats */}
      {/* With no status values the empty state above says so; three zero
          tiles under it would only repeat it. A stripe marks a state, so
          Mapped is green only when nothing is left, Unmapped amber only when
          something is. */}
      {allValues.length > 0 && (
      <MobileKpiGrid desktopCols="sm:grid-cols-3">
        <KPICardV2
          label="Total values"
          helpText={SETTINGS_TILE_HELP.statusValuesTotal}
          value={allValues.length.toLocaleString()}
          onClick={() => openStatuses(
            'Total values',
            allValues,
            `Candidates on the requisitions carrying each of the ${allValues.length} ATS status values seen in your requisitions, grouped by value and counted per requisition. The tile counts status values, not candidates.`
          )}
        />
        <KPICardV2
          label="Mapped"
          helpText={SETTINGS_TILE_HELP.statusValuesMapped}
          value={mappings.length.toLocaleString()}
          accent={unmappedValues.length === 0 ? 'success' : undefined}
          onClick={() => openStatuses(
            'Mapped',
            mappings.map(m => m.atsStatus),
            `Candidates on the requisitions carrying each of the ${mappings.length} ATS status values that have a canonical status, grouped by value and counted per requisition. The tile counts status values, not candidates.`
          )}
        />
        <KPICardV2
          label="Unmapped"
          helpText={SETTINGS_TILE_HELP.statusValuesUnmapped}
          value={unmappedValues.length.toLocaleString()}
          accent={unmappedValues.length > 0 ? 'warning' : undefined}
          onClick={() => openStatuses(
            'Unmapped',
            unmappedValues,
            `Candidates on the requisitions carrying each of the ${unmappedValues.length} ATS status values with no canonical status yet, grouped by value and counted per requisition. Until mapped, these requisitions are not counted as open or closed. The tile counts status values, not candidates.`
          )}
        />
      </MobileKpiGrid>
      )}

    </div>
  );
}

export default StatusMappingSettingsV2;
