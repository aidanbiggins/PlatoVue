'use client';

/**
 * ColumnMappingDrawer — shown during CSV upload when unrecognized columns are detected.
 *
 * Displays each unrecognized header with a sample value and a dropdown to map it
 * to a PlatoVue canonical field, or skip it. Recognized columns shown in a
 * collapsible section.
 */

import React, { useState, useMemo, useEffect } from 'react';
import { Check, ChevronDown, ChevronUp, Columns3 } from 'lucide-react';
import { BUTTON } from '../common/buttonStyles';
import { SELECT } from '../common/controls';
import { GlassDrawer } from '../common/GlassDrawer';
import { LabelTitle } from './HeadingsV2';
import { FIELD_GROUPS } from './columnMappingFields';
import type { ColumnMappingPreview } from '../../services/csvParser';

interface ColumnMappingDrawerProps {
  isOpen: boolean;
  preview: ColumnMappingPreview;
  sampleRow: Record<string, string>;
  onConfirm: (newMappings: Record<string, string>, rememberMappings: boolean) => void;
  onCancel: () => void;
}

const SKIP_VALUE = '__skip__';

export function ColumnMappingDrawer({
  isOpen,
  preview,
  sampleRow,
  onConfirm,
  onCancel,
}: ColumnMappingDrawerProps) {
  const [showRecognized, setShowRecognized] = useState(false);
  const [rememberMappings, setRememberMappings] = useState(true);

  // Track user selections: rawHeader -> canonical field key (or SKIP_VALUE)
  const [selections, setSelections] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const header of preview.unmapped) {
      initial[header] = SKIP_VALUE;
    }
    return initial;
  });

  useEffect(() => {
    setSelections(Object.fromEntries(preview.unmapped.map(header => [header, SKIP_VALUE])));
    setRememberMappings(true);
    setShowRecognized(false);
  }, [preview]);

  // Build grouped options for the dropdown
  const groupedOptions = useMemo(() => {
    // Collect already-mapped canonical fields so we can mark them
    const alreadyMapped = new Set(preview.mapped.map(m => m.canonicalField));
    // Also track what the user has selected in this session
    const userSelected = new Set(
      Object.values(selections).filter(v => v !== SKIP_VALUE)
    );

    return FIELD_GROUPS.map(group => ({
      label: group.label,
      options: group.fields.map(f => ({
        value: f.key,
        label: f.key,
        description: f.description,
        disabled: alreadyMapped.has(f.key) || userSelected.has(f.key),
      })),
    }));
  }, [preview.mapped, selections]);

  const handleSelectionChange = (rawHeader: string, value: string) => {
    setSelections(prev => ({ ...prev, [rawHeader]: value }));
  };

  const handleConfirm = () => {
    // Build mapping: canonical field -> rawHeader
    const newMappings: Record<string, string> = {};
    for (const [rawHeader, canonical] of Object.entries(selections)) {
      if (canonical !== SKIP_VALUE) {
        newMappings[canonical] = rawHeader;
      }
    }
    onConfirm(newMappings, rememberMappings);
  };

  const mappedCount = Object.values(selections).filter(v => v !== SKIP_VALUE).length;

  return (
    <GlassDrawer
      open={isOpen}
      title="Map your columns"
      subtitle="CSV import"
      description={`We found ${preview.unmapped.length} column${preview.unmapped.length !== 1 ? 's' : ''} we don't recognize. Map them to PlatoVue fields or skip them.`}
      onClose={onCancel}
      size="xl"
      footer={
        <>
          <button
            type="button"
            className={`${BUTTON.secondary} w-full md:w-auto`}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className={`${BUTTON.primary} w-full md:w-auto`}
            onClick={handleConfirm}
          >
            Import{mappedCount > 0 ? ` (${mappedCount} mapped)` : ''}
          </button>
        </>
      }
    >
      <div className="flex flex-col">
        {/* Recognized columns (collapsible) */}
        {preview.mapped.length > 0 && (
          <div className="mb-4">
            <button
              type="button"
              className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors w-full text-left min-h-[44px]"
              onClick={() => setShowRecognized(!showRecognized)}
            >
              {showRecognized ? (
                <ChevronUp className="w-4 h-4 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 shrink-0" />
              )}
              <Check className="w-4 h-4 text-success shrink-0" />
              {preview.mapped.length} recognized column{preview.mapped.length !== 1 ? 's' : ''}
            </button>

            {showRecognized && (
              <div className="mt-2 space-y-1 pl-6">
                {preview.mapped.map(m => (
                  <div
                    key={m.rawHeader}
                    className="flex items-center gap-2 text-sm py-1"
                  >
                    <span className="text-muted-foreground truncate max-w-[200px]" title={m.rawHeader}>
                      {m.rawHeader}
                    </span>
                    <span className="text-muted-foreground/50">→</span>
                    <code className="text-xs font-mono bg-muted px-1.5 py-0.5 rounded text-foreground">
                      {m.canonicalField}
                    </code>
                    <span
                      className={`text-micro px-1.5 py-0.5 rounded-full ${
                        m.source === 'custom'
                          ? 'bg-primary/10 text-primary'
                          : 'bg-success/10 text-success'
                      }`}
                    >
                      {m.source === 'custom' ? 'custom' : 'auto'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Unrecognized columns */}
        <LabelTitle className="mb-3 pb-2 border-b border-border/50">
          Unrecognized columns ({preview.unmapped.length})
        </LabelTitle>
        <div className="space-y-3 mb-4">
          {preview.unmapped.map(rawHeader => {
            const sample = sampleRow[rawHeader] || '';
            return (
              <div
                key={rawHeader}
                className="p-3 rounded-lg border border-border/50 bg-muted/30"
              >
                <div className="flex items-start gap-3">
                  <Columns3 className="w-4 h-4 text-muted-foreground mt-1 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="font-medium text-sm text-foreground truncate" title={rawHeader}>
                      {rawHeader}
                    </div>
                    {sample && (
                      <div className="text-xs text-muted-foreground mt-0.5 truncate" title={sample}>
                        Sample: {sample}
                      </div>
                    )}
                  </div>
                </div>

                {/* The kit's native select face: 16px on a phone, so picking a
                    field does not zoom the page, and a chevron that says it
                    opens. */}
                <div className="relative mt-2">
                  <select
                    aria-label={`Map column ${rawHeader}`}
                    className={SELECT}
                    value={selections[rawHeader] || SKIP_VALUE}
                    onChange={(e) => handleSelectionChange(rawHeader, e.target.value)}
                  >
                    <option value={SKIP_VALUE}>Skip this column</option>
                    {groupedOptions.map(group => (
                      <optgroup key={group.label} label={group.label}>
                        {group.options.map(opt => (
                          <option
                            key={opt.value}
                            value={opt.value}
                            disabled={opt.disabled}
                          >
                            {opt.value} — {opt.description}
                            {opt.disabled ? ' (already mapped)' : ''}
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
              </div>
            );
          })}
        </div>

        {/* Remember checkbox */}
        <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer min-h-[44px]">
          <input
            type="checkbox"
            checked={rememberMappings}
            onChange={(e) => setRememberMappings(e.target.checked)}
            className="rounded border-border"
          />
          Remember these mappings for future imports
        </label>
      </div>
    </GlassDrawer>
  );
}

export default ColumnMappingDrawer;
