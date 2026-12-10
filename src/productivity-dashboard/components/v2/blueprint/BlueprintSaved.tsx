/**
 * Saved blueprints: the organization's list (every member sees it), two side
 * by side, and the one that is open — what it said when saved, the req it
 * became, and plan vs actual on that req's own clock (D7/D8).
 */

import React, { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { SavedBlueprint } from '../../../services/blueprint/savedBlueprints';
import type { PlanVsActual, PlanVsActualStep } from '../../../services/blueprint/planVsActual';
import { formatDay, formatShortDay, parseDay } from '../../../services/blueprint/blueprintSummary';
import { PanelTitle, TinyLabel } from '../HeadingsV2';
import { NA } from '../format';
import { Badge, Button, Field, Select } from '../../common/controls';
import { ConfirmDialog } from '../../common/overlay';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { blueprintRoleLabel } from './BlueprintSummaryView';
import { EntityLink } from '../common/EntityLink';
import { personLineProps, useReportingLinesOn } from '../common/personLine';

const STATUS_WORD = { 'on-track': 'On track', 'at-risk': 'At risk', unknown: 'No start date' } as const;
const STATUS_TONE = { 'on-track': 'success', 'at-risk': 'warning', unknown: 'neutral' } as const;
const day = (iso: string | null) => { const d = parseDay(iso); return d ? formatShortDay(d) : NA; };

interface ListProps {
  saved: SavedBlueprint[] | null;
  error: string | null;
  openedId: string | null;
  compareIds: string[];
  nameOf: (userId: string) => string;
  reqTitleOf: (reqId: string) => string;
  canChange: (b: SavedBlueprint) => boolean;
  onOpen: (b: SavedBlueprint) => void;
  onToggleCompare: (b: SavedBlueprint) => void;
  onDelete: (b: SavedBlueprint) => Promise<void>;
}

type Row = SavedBlueprint & { role: string; author: string; linked: string };

export function SavedBlueprintsList({ saved, error, openedId, compareIds, nameOf, reqTitleOf, canChange, onOpen, onToggleCompare, onDelete }: ListProps) {
  const [sortColumn, setSortColumn] = useState('saved');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');
  const [page, setPage] = useState(0);
  const [deleting, setDeleting] = useState<SavedBlueprint | null>(null);
  const [busyDelete, setBusyDelete] = useState(false);
  const linesOn = useReportingLinesOn();
  const rows: Row[] = useMemo(() => (saved ?? []).map(b => ({
    ...b,
    role: `${b.summary.hires > 1 ? `${b.summary.hires} × ` : ''}${blueprintRoleLabel(b.summary)}`,
    author: nameOf(b.createdBy),
    linked: b.reqId ? reqTitleOf(b.reqId) : '',
  })), [saved, nameOf, reqTitleOf]);
  const sorted = useMemo(() => {
    const value = (r: Row): number | string => sortColumn === 'name' ? r.name : sortColumn === 'role' ? r.role : sortColumn === 'plan' ? r.summary.timing.date : sortColumn === 'author' ? r.author : r.createdAt.getTime();
    return [...rows].sort((a, b) => {
      const x = value(a), y = value(b);
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return sortDirection === 'asc' ? c : -c;
    });
  }, [rows, sortColumn, sortDirection]);
  const pageSize = 10;
  const columns: DataTableColumn<Row>[] = [
    { key: 'name', header: 'Blueprint', sortable: true, render: r => (
      <span className="min-w-0">
        <span className="block text-sm font-medium text-foreground">{r.name}{r.id === openedId && <> <Badge tone="info">open</Badge></>}</span>
        <span className="block text-xs text-muted-foreground">{r.role}</span>
      </span>
    ) },
    { key: 'status', header: 'When saved', render: r => <Badge tone={STATUS_TONE[r.summary.status]}>{STATUS_WORD[r.summary.status]}</Badge> },
    { key: 'plan', header: 'Plan date', sortable: true, align: 'right', render: r => <span className="tabular-nums">{day(r.summary.target ?? r.summary.timing.date)}</span> },
    { key: 'linked', header: 'Req', render: r => <span className="text-xs text-muted-foreground">{r.linked ? <EntityLink kind="role" id={r.reqId} from="Hiring blueprint" className="text-muted-foreground">{r.linked}</EntityLink> : 'Not linked'}</span> },
    { key: 'author', header: 'Saved by', sortable: true, render: r => <span className="text-sm" {...personLineProps(r.createdBy, linesOn)}>{r.author}</span> },
    { key: 'saved', header: 'Saved', sortable: true, align: 'right', render: r => <span className="tabular-nums text-muted-foreground">{formatShortDay(r.createdAt)}</span> },
    { key: 'actions', header: 'Actions', align: 'right', render: r => (
      <span className="inline-flex items-center gap-1" onClick={e => e.stopPropagation()}>
        <Button variant="ghost" size="sm" onClick={() => onToggleCompare(r)} aria-pressed={compareIds.includes(r.id)}>{compareIds.includes(r.id) ? 'Comparing' : 'Compare'}</Button>
        {canChange(r) && <Button variant="ghost" size="sm" icon={Trash2} aria-label={`Delete ${r.name}`} onClick={() => setDeleting(r)} />}
      </span>
    ) },
  ];
  return (
    <section aria-label="Saved blueprints" className="glass-panel p-5 md:p-6">
      <PanelTitle className="mb-4">Saved blueprints</PanelTitle>
      {error ? <p className="text-sm text-destructive">{error}</p> : (
        <DataTableV2<Row>
          columns={columns}
          data={sorted.slice(page * pageSize, page * pageSize + pageSize)}
          keyExtractor={r => r.id}
          sortColumn={sortColumn}
          sortDirection={sortDirection}
          onSort={(c, d) => { setSortColumn(c); setSortDirection(d); setPage(0); }}
          onRowClick={onOpen}
          loading={saved === null}
          density="compact"
          caption="Saved hiring blueprints"
          rowLabel={r => r.name}
          noEvidence="A saved blueprint is a plan, not a count; open it to see the rows behind its numbers."
          emptyState={<p className="py-6 text-center text-sm text-muted-foreground">No saved blueprints yet. Plan a role and choose Save.</p>}
          pagination={{ page, pageSize, totalItems: rows.length, onPageChange: setPage }}
          mobileCards={{ titleKey: 'name', primaryKeys: ['status', 'plan', 'saved'], mobilePageSize: 0 }}
          minWidth="760px"
        />
      )}
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this blueprint?"
        confirmLabel="Delete"
        tone="danger"
        busy={busyDelete}
        onCancel={() => setDeleting(null)}
        onConfirm={async () => {
          if (!deleting) return;
          setBusyDelete(true);
          try { await onDelete(deleting); } finally { setBusyDelete(false); setDeleting(null); }
        }}
      >
        {deleting ? `"${deleting.name}" is removed for everyone in your organization. Links already sent keep working until they expire.` : null}
      </ConfirmDialog>
    </section>
  );
}

/** Two saved blueprints, measure by measure. */
export function BlueprintCompare({ pair, onClear }: { pair: [SavedBlueprint, SavedBlueprint]; onClear: () => void }) {
  const [a, b] = pair;
  const step = (bp: SavedBlueprint, key: string) => bp.summary.funnel.find(f => f.key === key)?.mustEnter ?? null;
  const measures: Array<{ key: string; label: string; a: string; b: string }> = [
    { key: 'role', label: 'Role', a: blueprintRoleLabel(a.summary), b: blueprintRoleLabel(b.summary) },
    { key: 'hires', label: 'Hires', a: String(a.summary.hires), b: String(b.summary.hires) },
    { key: 'status', label: 'When saved', a: STATUS_WORD[a.summary.status], b: STATUS_WORD[b.summary.status] },
    { key: 'days', label: 'Days to fill (at the chosen confidence)', a: `${a.summary.timing.days} (P${a.summary.confidence})`, b: `${b.summary.timing.days} (P${b.summary.confidence})` },
    { key: 'range', label: 'P25 – P75 days', a: `${a.summary.timing.p25} – ${a.summary.timing.p75}`, b: `${b.summary.timing.p25} – ${b.summary.timing.p75}` },
    { key: 'likely', label: 'Share of past hires that fast', a: a.summary.likelihood === null ? NA : `${Math.round(a.summary.likelihood * 100)}%`, b: b.summary.likelihood === null ? NA : `${Math.round(b.summary.likelihood * 100)}%` },
    ...['APPLIED', 'SCREEN', 'HM_SCREEN', 'ONSITE', 'OFFER'].map(key => ({
      key, label: a.summary.funnel.find(f => f.key === key)?.label ?? key,
      a: step(a, key)?.toLocaleString() ?? NA, b: step(b, key)?.toLocaleString() ?? NA,
    })),
    { key: 'source', label: 'Main channel', a: a.summary.sources[0]?.source ?? NA, b: b.summary.sources[0]?.source ?? NA },
    { key: 'hours', label: 'Interview hours', a: hoursTotal(a), b: hoursTotal(b) },
    { key: 'cohort', label: 'Based on', a: `${a.summary.cohort.hires} hires, ${a.summary.cohort.description}`, b: `${b.summary.cohort.hires} hires, ${b.summary.cohort.description}` },
  ];
  const columns: DataTableColumn<typeof measures[number]>[] = [
    { key: 'label', header: 'Measure', render: m => <span className="text-sm text-muted-foreground">{m.label}</span> },
    { key: 'a', header: a.name, render: m => <span className="text-sm tabular-nums text-foreground">{m.a}</span> },
    { key: 'b', header: b.name, render: m => <span className="text-sm tabular-nums text-foreground">{m.b}</span> },
  ];
  return (
    <section aria-label="Compare blueprints" className="glass-panel p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <PanelTitle>Side by side</PanelTitle>
          <p className="mt-1 text-sm text-muted-foreground">Each as it was saved ({formatShortDay(a.createdAt)} and {formatShortDay(b.createdAt)}).</p>
        </div>
        <Button variant="ghost" onClick={onClear}>Clear</Button>
      </div>
      <div className="mt-4">
        <DataTableV2
          columns={columns}
          data={measures}
          keyExtractor={m => m.key}
          density="compact"
          caption="Two saved blueprints compared"
          noEvidence="Saved plans, not counts: open either blueprint to see the rows behind its numbers."
          minWidth="560px"
        />
      </div>
    </section>
  );
}

function hoursTotal(bp: SavedBlueprint): string {
  const known = bp.summary.load.filter(l => l.totalHours !== null);
  if (known.length === 0) return NA;
  return `${Math.round(known.reduce((n, l) => n + (l.totalHours ?? 0), 0))} h`;
}

interface OpenedProps {
  blueprint: SavedBlueprint;
  canChange: boolean;
  reqOptions: Array<{ value: string; label: string }>;
  tracking: PlanVsActual | null;
  onLink: (reqId: string | null) => Promise<void>;
  onOpenStep: (step: PlanVsActualStep) => void;
  onOpenHires: () => void;
  onClose: () => void;
}

/** The open saved blueprint: what it said, the req it became, and how that req is doing against it. */
export function OpenedBlueprint({ blueprint: b, canChange, reqOptions, tracking, onLink, onOpenStep, onOpenHires, onClose }: OpenedProps) {
  const [busy, setBusy] = useState(false);
  const link = async (reqId: string | null) => { setBusy(true); try { await onLink(reqId); } finally { setBusy(false); } };
  const columns: DataTableColumn<PlanVsActualStep>[] = [
    { key: 'label', header: 'Step', render: s => <span className="text-sm text-foreground">{s.label}</span> },
    { key: 'planned', header: 'Plan', align: 'right', render: s => <span className="tabular-nums">{s.planned ?? NA}</span> },
    { key: 'due', header: 'Plan wanted by', align: 'right', render: s => <span className="tabular-nums text-muted-foreground">{s.dueBy ? formatShortDay(s.dueBy) : NA}</span> },
    { key: 'toDate', header: 'Plan pace to date', align: 'right', render: s => <span className="tabular-nums text-muted-foreground">{s.plannedToDate ?? NA}</span> },
    { key: 'actual', header: 'Actual', align: 'right', render: s => {
      const behind = s.plannedToDate !== null && s.actual < s.plannedToDate;
      return <span className={`tabular-nums font-semibold ${behind ? 'text-warning' : 'text-foreground'}`}>{s.actual}</span>;
    } },
  ];
  return (
    <section aria-label="Open blueprint" className="glass-panel border-l-4 border-l-info p-5 md:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <TinyLabel>Saved blueprint</TinyLabel>
          <PanelTitle className="mt-1">{b.name}</PanelTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            Saved {formatDay(b.createdAt)}. Then it said: {b.summary.headline}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">The plan below is recomputed on today's data{b.params.edits && (Object.keys(b.params.edits.rates ?? {}).length + Object.keys(b.params.edits.gaps ?? {}).length > 0) ? ', with the edits saved in it' : ''}.</p>
        </div>
        <Button variant="ghost" onClick={onClose}>Close</Button>
      </div>
      <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4 md:flex-row md:items-end">
        <Field label="The req it became" htmlFor="bp-link-req" className="md:w-96">
          <Select id="bp-link-req" value={b.reqId ?? ''} onChange={v => link(v || null)} options={reqOptions} placeholder="Not linked" allowEmpty disabled={!canChange || busy} />
        </Field>
        {!canChange && <p className="text-xs text-muted-foreground">Only the person who saved it, or an admin, can link it.</p>}
      </div>
      {tracking && (
        <div className="mt-5 space-y-3">
          <p className="text-sm text-foreground">
            {tracking.elapsedDays === null
              ? 'This req has no open date, so time against the plan cannot be counted.'
              : `Day ${tracking.elapsedDays} of ${tracking.plannedDays} planned${tracking.planDate ? ` (plan date ${formatDay(tracking.planDate)})` : ''}.`}{' '}
            <button type="button" onClick={onOpenHires} className="min-h-[44px] font-semibold underline decoration-dotted underline-offset-4 md:min-h-0">{tracking.hires} of {tracking.hiresPlanned} hired</button>.
          </p>
          <DataTableV2
            columns={columns}
            data={tracking.steps}
            keyExtractor={s => s.key}
            onRowClick={onOpenStep}
            density="compact"
            caption="Plan vs actual on the linked req"
            rowLabel={s => s.label}
            minWidth="560px"
          />
        </div>
      )}
    </section>
  );
}
