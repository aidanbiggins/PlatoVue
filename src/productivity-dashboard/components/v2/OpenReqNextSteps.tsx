import React, { useMemo, useState } from 'react';
import type { OpenReqRow } from '../../services/openReqStatusService';
import { buildOpenReqNextSteps } from '../../services/openReqDiagnostics';
import { Badge, Button, Disclosure, Segmented } from '../common/controls';
import { GlassDrawer } from '../common/overlay/GlassDrawer';
import { EmptyStateTitle, PanelTitle } from './HeadingsV2';
import { ReqNumberText } from '../common/ReqNumberText';
import { useIsMobile } from '../../hooks/useIsMobile';

function AffectedRoles({ rows, onSelect }: { rows: OpenReqRow[]; onSelect: (reqId: string) => void }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(rows.length / 20));
  const safePage = Math.min(page, pages - 1);
  return <Disclosure variant="inline" summary="Affected roles and evidence"><div className="flex flex-col items-start gap-2">
    {rows.slice(safePage * 20, safePage * 20 + 20).map(row => <Button key={row.req.req_id} variant="ghost" className="h-auto max-w-full whitespace-normal break-words text-left" onClick={() => onSelect(row.req.req_id)}>{row.req.req_title} · <ReqNumberText req={row.req} /></Button>)}
    {pages > 1 && <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-muted-foreground">Roles page {safePage + 1} of {pages}</span><Button disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Previous roles</Button><Button disabled={safePage + 1 >= pages} onClick={() => setPage(safePage + 1)}>Next roles</Button></div>}
  </div></Disclosure>;
}

export function OpenReqNextSteps({ open, rows, onClose, onSelect }: { open: boolean; rows: OpenReqRow[]; onClose: () => void; onSelect: (reqId: string) => void }) {
  const [category, setCategory] = useState<'operational' | 'coverage'>('operational');
  // A phone chooses which roles are listed in the View sheet, not a tab.
  const phone = useIsMobile();
  const [page, setPage] = useState(0);
  const steps = useMemo(() => open ? buildOpenReqNextSteps(rows) : [], [open, rows]);
  const selected = steps.filter(step => step.category === category);
  const pages = Math.max(1, Math.ceil(selected.length / 20));
  const safePage = Math.min(page, pages - 1);
  return <GlassDrawer open={open} onClose={onClose} title="Next useful steps" subtitle="Open req status" description="Supported investigation signals, separated from work needed to improve the data." size="lg">
    <Segmented ariaLabel="Next step category" value={category} onChange={value => { setCategory(value); setPage(0); }} options={[{ value: 'operational', label: `Hiring conversations · ${steps.filter(step => step.category === 'operational').length}` }, { value: 'coverage', label: `Data checks · ${steps.filter(step => step.category === 'coverage').length}` }]} className="flex flex-wrap" />
    <Disclosure summary="Why these steps, in this order?"><div className="space-y-3 text-sm text-muted-foreground"><p>Stage-aging checks come first, ordered by excess calendar days over their comparable historical median. Movement checks follow, ordered by weekday business days without recorded movement. Application count and a stable ID break ties. Calendar and business-day delays are not treated as the same measure.</p><p>Data checks are grouped by shared cause rather than repeating the same fix for every role. These suggestions rebuild from the current loaded view; a resolved signal disappears after its source update is loaded. This is not an assigned task system or a ranking of predicted hiring impact.</p><p>Required feedback, scheduling readiness, interviewer capacity and approval blockers are not inferred from stage names or missing dates.</p></div></Disclosure>
    <p className="text-xs text-muted-foreground">Follows {phone ? 'what View › Show lists, the search' : 'the selected portfolio tab, search'} and scope. Refresh evidence before acting on old records. No individual is blamed or assigned work automatically.</p>
    {selected.slice(safePage * 20, safePage * 20 + 20).map(step => <article key={step.id} className="rounded-2xl border border-border bg-background/20 p-4 space-y-3">
      <Badge tone={category === 'operational' ? 'warning' : 'neutral'}>{step.rows.length} {step.rows.length === 1 ? 'requisition' : 'requisitions'}</Badge>
      {step.rows.length === 1 && <Button variant="ghost" className="flex h-auto max-w-full whitespace-normal break-words text-left" onClick={() => onSelect(step.rows[0].req.req_id)}>{step.rows[0].req.req_title} · <ReqNumberText req={step.rows[0].req} /></Button>}
      <PanelTitle>{step.title}</PanelTitle>
      <p className="text-sm leading-relaxed text-muted-foreground">{step.rows.length > 1 ? 'Example from the first affected role: ' : ''}{step.evidence[0]}</p>
      <p className="text-sm font-medium text-foreground">{step.action}</p>
      {/* A single-role card already names its role under the badge; the list
          would only repeat it. */}
      {step.rows.length > 1 && <AffectedRoles rows={step.rows} onSelect={onSelect} />}
    </article>)}
    {!selected.length && <section className="rounded-2xl border border-border/70 bg-background/30 p-6"><EmptyStateTitle>{category === 'operational' ? 'No supported hiring-conversation signals in this view' : 'No data-check signals in this view'}</EmptyStateTitle><p className="text-sm text-muted-foreground">This does not mean every source capability is available or every role will fill on time. Review data coverage and the underlying requisitions.</p></section>}
    {pages > 1 && <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-muted-foreground">Page {safePage + 1} of {pages}</p><div className="flex gap-2"><Button disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Previous steps</Button><Button disabled={safePage + 1 >= pages} onClick={() => setPage(safePage + 1)}>Next steps</Button></div></div>}
  </GlassDrawer>;
}
