import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { useOpenReqHistory } from '../../hooks/useOpenReqHistory';
import { findWeekEarlierCapture } from '../../services/openReqSnapshotService';
import { Button, Disclosure, Notice, Segmented, Select } from '../common/controls';
import { GlassDrawer } from '../common/overlay/GlassDrawer';
import { LabelTitle, SectionTitle } from './HeadingsV2';
import { OpenReqSchedule } from './OpenReqSchedule';
import { formatDateTime } from './format';

export function OpenReqHistory({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { currentOrg, canManageMembers } = useAuth();
  const orgId = currentOrg?.id;
  const history = useOpenReqHistory(orgId, open);
  const { snapshots, comparison, previousRecords, error, earlier, later } = history;
  const [changeView, setChangeView] = useState<'changed' | 'added' | 'removed'>('changed');
  const [page, setPage] = useState(0);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  useEffect(() => { setScheduleOpen(false); }, [open, orgId]);
  const [capturePage, setCapturePage] = useState(0);
  const safeCapturePage = Math.min(capturePage, Math.max(0, Math.ceil(snapshots.length / 25) - 1));
  const weekEarlier = findWeekEarlierCapture(snapshots, later);
  useEffect(() => { setPage(0); }, [earlier?.id, later?.id]);
  const busy = history.loading || history.capturing;
  const captureOptions = snapshots.map(snapshot => ({ value: snapshot.id, label: new Date(snapshot.captured_at).toLocaleString(), hint: `${snapshot.record_count.toLocaleString()} requisitions · ${snapshot.rule_version}` }));
  const previousById = useMemo(() => new Map(previousRecords.map(record => [record.reqId, record])), [previousRecords]);
  const changedRows = comparison?.[changeView] || [];
  const totalPages = Math.max(1, Math.ceil(changedRows.length / 25));
  const safePage = Math.min(page, totalPages - 1);
  const openingsLabel = (remaining: number | null) => remaining === null ? 'Unknown' : remaining.toLocaleString();
  return <GlassDrawer open={open} onClose={onClose} title="Inventory history" subtitle="Open req status" description="Workspace-wide captures of stored recruiting data—not just your current filtered view." size="lg">
    <section className="space-y-3">
      <SectionTitle>A record you can come back to</SectionTitle>
      <p className="text-sm leading-relaxed text-muted-foreground">Capture today’s inventory, then see which roles entered, left or changed since the previous capture.</p>
      <div className="flex flex-wrap gap-2">{canManageMembers && <Button className="brand-action" disabled={busy} onClick={() => void history.capture()}>Capture workspace snapshot</Button>}<Button variant="secondary" disabled={busy} onClick={() => void history.reload()}>Reload history</Button></div>
      <Disclosure variant="inline" size="sm" className="text-muted-foreground" summary="What a capture includes"><div className="space-y-3 leading-relaxed"><p>Open and paused roles, opening counts and active application counts. Each capture retains the rule version, source-sync metadata, stage mapping and reporting-structure version. No candidate names or application-level records are copied.</p><p>Up to 365 snapshots per workspace. Missing captures are not reconstructed. Weekly captures are opt-in and require the server schedule update; no outbound notifications.</p></div></Disclosure>
    </section>
    {open && orgId && <Disclosure summary="Weekly capture schedule" open={scheduleOpen} onOpenChange={setScheduleOpen}>
      <OpenReqSchedule key={orgId} orgId={orgId} canEdit={canManageMembers} />
    </Disclosure>}
    {(busy || history.comparing) && <Notice compact>Loading snapshot evidence…</Notice>}
    {error && <Notice tone="danger">{error}</Notice>}
    {snapshots.length >= 2 && <section className="grid gap-4 sm:grid-cols-2" aria-label="Choose captures to compare">
      <div><label id="earlier-capture-label" className="mb-2 block text-sm text-foreground">Earlier capture</label><Select id="earlier-capture" labelledBy="earlier-capture-label" maxVisibleOptions={100} value={earlier?.id || ''} onChange={history.selectEarlier} options={captureOptions} disabled={history.capturing} /></div>
      <div><label id="later-capture-label" className="mb-2 block text-sm text-foreground">Later capture</label><Select id="later-capture" labelledBy="later-capture-label" maxVisibleOptions={100} value={later?.id || ''} onChange={history.selectLater} options={captureOptions} disabled={history.capturing} /></div>
    </section>}
    {snapshots.length >= 2 && <div className="space-y-2"><Button variant="secondary" disabled={!weekEarlier || history.capturing} onClick={() => { if (weekEarlier) history.selectEarlier(weekEarlier.id); }}>Compare with a week earlier</Button><p className="text-xs text-muted-foreground">{weekEarlier ? `Uses the latest matching-rule capture on or before seven days earlier: ${formatDateTime(new Date(weekEarlier.captured_at))}. The actual capture dates define this comparison; missing days are not reconstructed.` : 'No matching-rule capture from at least seven days before the selected later capture is available.'}</p></div>}
    {history.issue && <Notice>{history.issue}</Notice>}
    {comparison && earlier && later && <section className="space-y-4">
      <div><SectionTitle>Between selected captures</SectionTitle><p className="mt-2 text-xs text-muted-foreground">{formatDateTime(new Date(earlier.captured_at))} → {formatDateTime(new Date(later.captured_at))}</p></div>
      <Segmented ariaLabel="Inventory changes" value={changeView} onChange={value => { setChangeView(value); setPage(0); }} className="flex flex-wrap" options={[{ value: 'changed', label: `Changed · ${comparison.changed.length}` }, { value: 'added', label: `Entered · ${comparison.added.length}` }, { value: 'removed', label: `Left · ${comparison.removed.length}` }]} />
      <p className="text-xs leading-relaxed text-muted-foreground">Net changes, not an activity log. Leaving open inventory does not prove a hire. Changes to your reporting tree do not rewrite these workspace-wide captures.</p>
      {!changedRows.length && <Notice role="none">No roles in this change category.</Notice>}
      <div className="space-y-3">{changedRows.slice(safePage * 25, safePage * 25 + 25).map(record => {
        const before = previousById.get(record.reqId);
        return <article key={record.reqId} className="rounded-xl border border-border p-4">
          <LabelTitle className="break-words">{record.title}</LabelTitle><p className="mt-1 break-all text-xs text-muted-foreground">{record.reqId}</p>
          <dl className="mt-3 grid gap-3 sm:grid-cols-3">
            <div><dt className="text-xs text-muted-foreground">Openings to fill</dt><dd className="mt-1 text-sm text-foreground">{changeView === 'changed' && before ? `${openingsLabel(before.remaining)} → ` : ''}{openingsLabel(record.remaining)}</dd></div>
            <div><dt className="text-xs text-muted-foreground">Active applications</dt><dd className="mt-1 text-sm text-foreground">{changeView === 'changed' && before ? `${before.activeApplications.toLocaleString()} → ` : ''}{record.activeApplications.toLocaleString()}</dd></div>
            <div><dt className="text-xs text-muted-foreground">{changeView === 'removed' ? 'Last captured status' : 'Status'}</dt><dd className="mt-1 text-sm text-foreground">{changeView === 'changed' && before && before.status !== record.status ? `${before.status} → ` : ''}{record.status}</dd></div>
          </dl>
        </article>;
      })}</div>
      {changedRows.length > 25 && <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-muted-foreground">Page {safePage + 1} of {totalPages}</p><div className="flex gap-2"><Button variant="secondary" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Previous changes</Button><Button variant="secondary" disabled={safePage + 1 >= totalPages} onClick={() => setPage(safePage + 1)}>Next changes</Button></div></div>}
    </section>}
    {!busy && !error && snapshots.length < 2 && <Notice role="none">{snapshots.length ? 'Your first capture is saved. Take another capture later to see what changed.' : 'No captures yet. Start with today’s inventory; future captures will reveal what changed.'}</Notice>}
    {snapshots.length > 0 && <Disclosure summary={`Saved captures · ${snapshots.length}`}><section className="divide-y divide-border" aria-label="Saved inventory snapshots">{snapshots.slice(safeCapturePage * 25, safeCapturePage * 25 + 25).map(snapshot => <article key={snapshot.id} className="py-3"><LabelTitle>{new Date(snapshot.captured_at).toLocaleString()}</LabelTitle><p className="mt-1 text-xs text-muted-foreground">{snapshot.record_count.toLocaleString()} requisitions · {snapshot.structure_revision === null ? 'No structure at capture' : `Structure v${snapshot.structure_revision}`} · {snapshot.rule_version}</p></article>)}</section>{snapshots.length > 25 && <div className="mt-3 flex flex-wrap items-center gap-2"><span className="text-xs text-muted-foreground">Captures page {safeCapturePage + 1} of {Math.ceil(snapshots.length / 25)}</span><Button disabled={safeCapturePage === 0} onClick={() => setCapturePage(safeCapturePage - 1)}>Previous captures</Button><Button disabled={(safeCapturePage + 1) * 25 >= snapshots.length} onClick={() => setCapturePage(safeCapturePage + 1)}>Next captures</Button></div>}</Disclosure>}
  </GlassDrawer>;
}
