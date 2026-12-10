/**
 * PipelineReviewBuilder — build a funnel report on demand.
 *
 * A report is a few groups (each one or more leaders from the published org
 * chart, optionally narrowed to roles whose title contains a word), the
 * stage columns to show, and how many weeks back. The page keeps the report
 * in its link, so a report built once is a bookmark away next week.
 */

import React, { useId, useMemo } from 'react';
import { ArrowDown, Plus, Trash2 } from 'lucide-react';
import type { OrgStructurePayload } from '../../../types/orgStructure';
import { orgNodeDisplayName } from '../../../services/orgNodeIdentity';
import {
  PIPELINE_REVIEW_COLUMNS,
  PIPELINE_REVIEW_WEEK_OPTIONS,
  type PipelineReviewGroupSpec,
  type PipelineReviewSpec,
} from '../../../services/pipelineReviewService';
import { Button, Chip, Input, Segmented, Select, Toggle } from '../../common/controls';
import { PanelTitle } from '../HeadingsV2';
import { FUNNEL_TABLE_ID } from './PipelineReviewFunnelTable';

export interface PipelineReviewBuilderProps {
  spec: PipelineReviewSpec;
  structure: OrgStructurePayload | null;
  onChange: (spec: PipelineReviewSpec) => void;
  /**
   * Drawn inside the Edit report sheet (a phone): no panel or title of its
   * own (the sheet has them) and no Jump to report (the report is under the sheet).
   */
  inSheet?: boolean;
}

function GroupEditor({ group, index, people, nameOf, onChange, onRemove }: {
  group: PipelineReviewGroupSpec;
  index: number;
  people: Array<{ value: string; label: string }>;
  nameOf: (id: string) => string;
  onChange: (group: PipelineReviewGroupSpec) => void;
  onRemove: () => void;
}) {
  const id = useId();
  return (
    <div className="space-y-3 rounded-xl border border-border bg-muted/20 p-3">
      <div className="flex flex-col gap-2 md:flex-row md:items-end">
        <label className="min-w-0 flex-1 text-xs text-muted-foreground" htmlFor={`${id}-name`}>
          Group name
          <Input id={`${id}-name`} className="mt-1" value={group.label} placeholder={`Group ${index + 1}`} onChange={event => onChange({ ...group, label: event.target.value })} />
        </label>
        <label className="min-w-0 flex-1 text-xs text-muted-foreground" htmlFor={`${id}-roles`}>
          Only roles whose title contains (optional)
          <Input
            id={`${id}-roles`}
            className="mt-1"
            placeholder="engineer, designer"
            value={(group.titleTerms ?? []).join(', ')}
            onChange={event => onChange({ ...group, titleTerms: event.target.value.split(',').map(term => term.trimStart()).filter((term, i, all) => term || i === all.length - 1) })}
          />
        </label>
        <Button variant="ghost" icon={Trash2} className="w-full md:w-auto" onClick={onRemove}>Remove group</Button>
      </div>
      <div className="space-y-2">
        <span id={`${id}-leaders`} className="block text-xs text-muted-foreground">Leaders (their whole reporting chains)</span>
        <div className="flex flex-wrap gap-2">
          {group.rootIds.map(rootId => (
            <Chip key={rootId} onRemove={() => onChange({ ...group, rootIds: group.rootIds.filter(item => item !== rootId) })} removeLabel={`Remove ${nameOf(rootId)}`}>
              {nameOf(rootId)}
            </Chip>
          ))}
          {!group.rootIds.length && <span className="text-sm text-muted-foreground">Add at least one leader.</span>}
        </div>
        <div className="md:w-96">
          <Select
            id={`${id}-add`}
            labelledBy={`${id}-leaders`}
            value=""
            searchable
            placeholder="Add a leader…"
            options={people.filter(person => !group.rootIds.includes(person.value))}
            onChange={value => { if (value) onChange({ ...group, rootIds: [...group.rootIds, value] }); }}
          />
        </div>
      </div>
    </div>
  );
}

export function PipelineReviewBuilder({ spec, structure, onChange, inSheet = false }: PipelineReviewBuilderProps) {
  const weeksId = useId();
  const people = useMemo(
    () => [...(structure?.nodes ?? [])]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(node => ({ value: node.id, label: node.title ? `${node.name} · ${node.title}` : node.name })),
    [structure],
  );
  const names = useMemo(() => new Map((structure?.nodes ?? []).map(node => [node.id, node.name])), [structure]);
  const nameOf = (id: string) => names.get(id) ?? `${orgNodeDisplayName(id)} (no longer in the org chart)`;
  const setGroup = (index: number, group: PipelineReviewGroupSpec) => onChange({ ...spec, groups: spec.groups.map((item, i) => (i === index ? group : item)) });

  const fields = (
    <>
      {spec.groups.map((group, index) => (
        <GroupEditor
          key={index}
          group={group}
          index={index}
          people={people}
          nameOf={nameOf}
          onChange={next => setGroup(index, next)}
          onRemove={() => onChange({ ...spec, groups: spec.groups.filter((_, i) => i !== index) })}
        />
      ))}
      <Button variant="secondary" icon={Plus} className="w-full md:w-auto" onClick={() => onChange({ ...spec, groups: [...spec.groups, { label: '', rootIds: [] }] })}>
        Add a group
      </Button>

      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="space-y-2">
          <span className="block text-xs text-muted-foreground">Columns</span>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Columns">
            {PIPELINE_REVIEW_COLUMNS.map(column => {
              const on = spec.columns.includes(column.key);
              // The report keeps at least one column, so the last one on says
              // why it does not turn off instead of silently refusing.
              const last = on && spec.columns.length === 1;
              return (
                <Chip
                  key={column.key}
                  selected={on}
                  // Chip takes no aria props, so the state is set on its button.
                  ref={element => { if (!element) return; if (last) element.setAttribute('aria-disabled', 'true'); else element.removeAttribute('aria-disabled'); }}
                  title={last ? 'Keep at least one column' : undefined}
                  onClick={() => {
                    const next = on ? spec.columns.filter(key => key !== column.key) : [...spec.columns, column.key];
                    if (next.length) onChange({ ...spec, columns: PIPELINE_REVIEW_COLUMNS.map(item => item.key).filter(key => next.includes(key)) });
                  }}
                >
                  {column.label}
                </Chip>
              );
            })}
          </div>
        </div>
        <div className="space-y-2">
          <span id={weeksId} className="block text-xs text-muted-foreground">Weeks back</span>
          <Segmented
            ariaLabel="Weeks back"
            value={String(spec.weeks)}
            onChange={value => onChange({ ...spec, weeks: Number(value) })}
            options={PIPELINE_REVIEW_WEEK_OPTIONS.map(weeks => ({ value: String(weeks), label: String(weeks) }))}
            className="w-full [&>button]:min-w-0 [&>button]:flex-1 md:w-auto md:[&>button]:flex-none"
          />
        </div>
      </div>
      <label className="flex min-h-[44px] items-center gap-3 text-sm text-foreground">
        <Toggle checked={spec.detail} onChange={detail => onChange({ ...spec, detail })} aria-label="Show every role's pipeline under the table" />
        Show every role&apos;s pipeline under the table
      </label>
    </>
  );
  if (inSheet) return <div className="space-y-4">{fields}</div>;

  return (
    <section className="glass-panel space-y-4 p-4 print:hidden" aria-label="Build the report">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PanelTitle>Build the report</PanelTitle>
        {/* The report sits below the builder; this takes you straight to its table. */}
        {spec.groups.some(group => group.rootIds.length > 0) && (
          <Button variant="ghost" icon={ArrowDown} onClick={() => document.getElementById(FUNNEL_TABLE_ID)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}>
            Jump to report
          </Button>
        )}
      </div>
      {fields}
    </section>
  );
}

export default PipelineReviewBuilder;
