import React, { useState } from 'react';
import { Download } from 'lucide-react';
import type { OpenReqReconciliation as ReconciliationReport } from '../../services/openReqReconciliation';
import { openReqReconciliationCsv } from '../../services/openReqReconciliation';
import { downloadCSV } from '../../services/exportService';
import { Badge, Button, Disclosure, Notice } from '../common/controls';
import { useIsMobile } from '../../hooks/useIsMobile';
import { GlassDrawer } from '../common/overlay/GlassDrawer';
import { LabelTitle, SectionTitle, TinyLabel } from './HeadingsV2';
import { formatDateTime } from './format';

/** The family's one stat-value recipe, as the evidence drawer's tiles read it. */
const TILE_VALUE = 'mt-2 text-2xl font-semibold tabular-nums text-foreground';

interface OpenReqReconciliationProps {
  report: ReconciliationReport;
  open: boolean;
  dataChanged: boolean;
  onClose: () => void;
  onAfterClose: () => void;
}

export function OpenReqReconciliation({ report, open, dataChanged, onClose, onAfterClose }: OpenReqReconciliationProps) {
  const [page, setPage] = useState(0);
  const [exportError, setExportError] = useState('');
  // A phone chooses which roles are listed in View › Show, not a tab.
  const phone = useIsMobile();
  const { totals, context, roles } = report;
  const refreshLabel = context.freshness === 'error' ? 'Latest refresh check failed; last-known data'
    : context.freshness === 'snapshot' ? 'Cached data; server verification pending'
      : context.freshness === 'checking' ? 'Server check in progress'
        : context.freshness === 'fresh' || context.freshness === 'updated' ? 'Last server check completed'
          : 'No server verification recorded';
  const pages = Math.max(1, Math.ceil(roles.length / 25));
  const exportReport = (kind: 'roles' | 'openings') => {
    setExportError('');
    try {
      downloadCSV(openReqReconciliationCsv(report, kind), `open-req-${kind}-${context.preparedAt.replace(/[:.]/g, '-')}.csv`);
    } catch {
      setExportError('The evidence file could not be prepared. Try the download again.');
    }
  };
  return <GlassDrawer open={open} onClose={onClose} onAfterClose={onAfterClose} title="Reconcile your counts" subtitle="Open req status" description="See exactly what this portfolio counts, then compare its evidence with your ATS." size="lg">
    <section className="space-y-3">
      <SectionTitle>Same view. Every page. No hidden totals.</SectionTitle>
      <p className="text-sm leading-relaxed text-muted-foreground">All {totals.roles.toLocaleString()} requisitions in this portfolio selection, across every page. Your current filters and search apply.</p>
      <p className="text-sm text-foreground">{context.scope}</p>
      <p className="text-xs leading-relaxed text-muted-foreground">{totals.paused} paused {totals.paused === 1 ? 'role' : 'roles'} included · {totals.applications.toLocaleString()} active applications</p>
    </section>
    {dataChanged && <Notice>The loaded data changed after this extract was prepared. Its numbers are held steady for comparison; close and reopen to prepare a new extract.</Notice>}
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <section className="rounded-2xl border border-border/70 bg-background/30 p-4"><TinyLabel>Known openings to fill</TinyLabel><p className={TILE_VALUE}>{totals.knownRemaining.toLocaleString()}</p><p className="mt-2 text-xs text-muted-foreground">From {totals.resolvedRoles} {totals.resolvedRoles === 1 ? 'requisition' : 'requisitions'} with resolved opening states</p></section>
      <section className="rounded-2xl border border-border/70 bg-background/30 p-4"><TinyLabel>Requisitions with unknown demand</TinyLabel><p className={TILE_VALUE}>{totals.unresolvedRoles.toLocaleString()}</p><p className="mt-2 text-xs text-muted-foreground">Excluded from the known total, never treated as zero demand</p></section>
    </div>
    <Disclosure summary="How to check these numbers">
      <div className="space-y-3 text-sm leading-relaxed text-muted-foreground">
        <p>The page summary cards exclude paused roles and do not change with {phone ? 'View › Show' : 'the portfolio tab'}. This extract follows {phone ? 'View › Show and the paused setting' : 'the selected tab and paused setting'}, so its totals can differ.</p>
        <ol className="list-decimal space-y-3 pl-5">
          <li>Match requisition IDs in your ATS using this same scope. Each requisition appears once, even with multiple manager accounts.</li>
          <li>Compare individual opening records. Unassigned open records count as demand; assigned records do not prove a hire has started. Reported ATS capacity is a separate number.</li>
          <li>Investigate unknown states rather than filling them with zero. Active application counts are applications, not unique people.</li>
          <li>Check source changes since this data was loaded. This is a held copy of loaded current-state evidence, not a reconstruction of the ATS at a historical time.</li>
        </ol>
      </div>
    </Disclosure>
    <section className="space-y-3">
      <SectionTitle>Evidence you can compare</SectionTitle>
      <p className="text-sm leading-relaxed text-muted-foreground">Download totals by requisition or the underlying opening states. Files contain no candidate names or application IDs. Downloads are local files, not access-controlled shared links; share them only with authorized colleagues.</p>
      <div className="flex flex-wrap gap-2"><Button icon={Download} disabled={!roles.length} onClick={() => exportReport('roles')}>Requisition totals CSV</Button><Button icon={Download} disabled={!roles.length} onClick={() => exportReport('openings')}>Opening evidence CSV</Button></div>
      {exportError && <Notice tone="danger">{exportError}</Notice>}
    </section>
    <section aria-label="Requisition reconciliation evidence" className="space-y-3">
      {roles.slice(page * 25, page * 25 + 25).map(role => <article key={role.id} className="rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><LabelTitle className="break-words">{role.title}</LabelTitle><p className="mt-1 break-all text-xs text-muted-foreground">{role.number || role.id}</p></div><Badge tone="neutral">{role.remaining === null ? 'Demand unknown' : role.status === 'OnHold' ? 'Paused' : 'Demand resolved'}</Badge></div>
        <dl className="mt-4 grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <div><dt className="text-xs text-muted-foreground">Reported capacity</dt><dd className="mt-1 tabular-nums text-foreground">{role.reportedCapacity ?? 'Unknown'}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Openings to fill</dt><dd className="mt-1 tabular-nums text-foreground">{role.remaining ?? 'Unknown'}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Active applications</dt><dd className="mt-1 tabular-nums text-foreground">{role.applications}</dd></div>
        </dl>
      </article>)}
      {!roles.length && <p className="text-sm text-muted-foreground">No requisitions in this portfolio selection. Close this drawer and adjust the view to prepare evidence.</p>}
      {pages > 1 && <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-muted-foreground">Page {page + 1} of {pages}</p><div className="flex gap-2"><Button disabled={page === 0} onClick={() => setPage(current => current - 1)}>Previous evidence</Button><Button disabled={page + 1 >= pages} onClick={() => setPage(current => current + 1)}>Next evidence</Button></div></div>}
    </section>
    <section className="space-y-2 border-t border-border pt-4 text-xs text-muted-foreground">
      <LabelTitle>Evidence timing</LabelTitle>
      <p>Assessment: {formatDateTime(new Date(context.assessedAt))}</p>
      <p>Data loaded: {context.loadedAt ? formatDateTime(new Date(context.loadedAt)) : 'Not available'}</p>
      <p>Extract prepared: {formatDateTime(new Date(context.preparedAt))}</p>
      <p>{refreshLabel}. This is not live-source certification.</p>
      <p>{context.structureRevision === null ? 'No published reporting structure' : `Reporting structure version ${context.structureRevision}`} · All exported times use UTC.</p>
      <p>Counting rules: {report.ruleVersion}</p>
    </section>
  </GlassDrawer>;
}
