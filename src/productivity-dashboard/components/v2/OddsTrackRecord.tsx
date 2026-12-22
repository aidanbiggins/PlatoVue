/**
 * How past fill odds turned out, inside the drawer an odds figure opens: for
 * each colour, the chance the app gave beside how often those roles filled,
 * drawn to one 0-100% scale, and the past roles behind each count. The
 * colours themselves are unchanged (owner decision 2026-12-22).
 */

import React, { useEffect, useState } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { Disclosure } from '../common/controls';
import { OverlayEntityLink } from './OverlayEntityLink';
import { useEvidence } from './evidence';
import { loadOddsTrackRecord, oddsToneRecords, type OddsToneRecord } from '../../services/oddsTrackRecordService';
import { PIPELINE_STAGES } from '../../services/openReqPipelineEvidence';
import type { EvidenceLookup } from '../../services/evidenceRows';
import type { OddsTone, StoredOddsTrackRecord } from '../../types/oddsTrackRecord';

const WORDS: Record<'role' | 'stage', Record<OddsTone, string>> = {
  role: { success: 'Enough if rates hold', warning: 'Pipeline at risk', danger: 'More pipeline needed' },
  stage: { success: 'Green stage', warning: 'Orange stage', danger: 'Red stage' },
};
const FILL: Record<OddsTone, string> = { success: 'bg-success', warning: 'bg-warning', danger: 'bg-destructive' };
const percent = (value: number) => `${Math.round(value * 100)}%`;
const dayLabel = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

function Bar({ label, value, fill }: { label: string; value: number; fill: string }) {
  return <span className="grid grid-cols-[4.5rem_minmax(0,1fr)_2.75rem] items-center gap-2 text-xs">
    <span className="text-muted-foreground">{label}</span>
    <span aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-muted"><span className={`block h-full rounded-full ${fill}`} style={{ width: percent(value) }} /></span>
    <span className="text-right font-medium tabular-nums text-foreground">{percent(value)}</span>
  </span>;
}

function ToneRecord({ record, box, current, lookup }: { record: OddsToneRecord; box: 'role' | 'stage'; current: boolean; lookup: EvidenceLookup }) {
  const { closeEvidence } = useEvidence();
  const name = WORDS[box][record.tone];
  if (record.said === null || record.happened === null) {
    return <li className="py-2 text-sm text-muted-foreground">{name}: none in the past year.</li>;
  }
  return <li className={`rounded-lg px-3 py-2 ${current ? 'bg-muted/50 ring-1 ring-border' : ''}`}>
    <p className="flex flex-wrap items-center justify-between gap-x-3 text-sm text-foreground">
      <span className="flex items-center gap-2 font-medium"><span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-full ${FILL[record.tone]}`} />{name}{current && <span className="font-normal text-muted-foreground">now</span>}</span>
    </p>
    <div className="mt-1.5 space-y-1">
      <Bar label="We said" value={record.said} fill="bg-muted-foreground/50" />
      <Bar label="Filled" value={record.happened} fill={FILL[record.tone]} />
    </div>
    <Disclosure variant="inline" size="sm" className="mt-1" summary={<span className="text-xs text-muted-foreground">{record.filled.toLocaleString()} of {record.past.length.toLocaleString()} filled from those people</span>} // caption-ok: a figure, the count that opens its roles
    >
      <ul className="max-h-64 divide-y divide-border overflow-y-auto text-xs">
        {record.past.map(item => {
          const title = lookup.reqById.get(item.req_id)?.req_title;
          const stage = item.stage ? PIPELINE_STAGES.find(known => known.key === item.stage)?.label ?? item.stage : null;
          return <li key={`${item.req_id}|${item.stage ?? ''}`} className="flex items-center justify-between gap-3 py-1.5">
            <span className="min-w-0">
              <span className="block truncate text-foreground">{title ? <OverlayEntityLink kind="role" id={item.req_id} onLeave={closeEvidence}>{title}</OverlayEntityLink> : 'A role outside your view'}</span>
              <span className="block text-muted-foreground">{stage ? `${stage} · ` : ''}{dayLabel(item.day)}</span>
            </span>
            <span className="shrink-0 text-right tabular-nums"><span className="text-muted-foreground">said {percent(item.odds)} · </span><span className={item.filled ? 'font-medium text-success' : 'text-foreground'}>{item.filled ? 'Filled' : 'Not filled'}</span></span>
          </li>;
        })}
      </ul>
    </Disclosure>
  </li>;
}

export function OddsTrackRecord({ box, tone, lookup }: { box: 'role' | 'stage'; /** The colour on screen now; its line is marked. */ tone?: OddsTone | 'neutral'; lookup: EvidenceLookup }) {
  const orgId = useAuth()?.currentOrg?.id ?? null;
  const [loaded, setLoaded] = useState<{ orgId: string; record: StoredOddsTrackRecord | null; failed: boolean } | null>(null);
  useEffect(() => {
    if (!orgId) return undefined;
    let live = true;
    loadOddsTrackRecord(orgId).then(
      record => { if (live) setLoaded({ orgId, record, failed: false }); },
      () => { if (live) setLoaded({ orgId, record: null, failed: true }); },
    );
    return () => { live = false; };
  }, [orgId]);
  // A page with no signed-in organization (the landing's example, a shared link) has no record to show.
  if (!orgId) return null;
  const ready = loaded?.orgId === orgId ? loaded : null;
  const record = ready?.record ?? null;
  const past = record ? record[box].past.length : 0;
  const what = box === 'role' ? 'roles' : 'stages';
  return <section aria-label="How past estimates turned out" className="mt-3 border-t border-border pt-3">
    <h3 className="text-sm font-semibold text-foreground">How past estimates turned out</h3>
    {!ready ? <p role="status" className="mt-1 text-sm text-muted-foreground">Loading past estimates…</p>
      : ready.failed ? <p className="mt-1 text-sm text-muted-foreground">Past estimates could not be read just now.</p> // caption-ok: state, the read failed
        : !record || past < record.minimum ? <p className="mt-1 text-sm text-muted-foreground">Not checked yet{record ? `: ${past.toLocaleString()} of the ${record.minimum.toLocaleString()} past ${what} needed` : ''}.</p> // caption-ok: state, not checked yet and how far off
          : <>
            <ul className="mt-2 space-y-1">{oddsToneRecords(record[box]).map(item => <ToneRecord key={item.tone} record={item} box={box} current={item.tone === tone} lookup={lookup} />)}</ul>
            <p className="mt-2 text-xs text-muted-foreground">{past.toLocaleString()} past {what} since {dayLabel(record.days[0])}, as of {dayLabel(record.as_of)}.{record[box].unresolved ? ` ${record[box].unresolved.toLocaleString()} more have no outcome yet.` : ''}</p>{/* caption-ok: scope, how many and since when */}
          </>}
  </section>;
}
