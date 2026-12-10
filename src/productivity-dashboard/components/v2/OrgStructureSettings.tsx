import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw, Upload } from 'lucide-react';
import { useDashboard } from '../../hooks/useDashboardContext';
import { useOrgStructure } from '../../hooks/useOrgStructure';
import { useDataMasking } from '../../contexts/DataMaskingContext';
import { ORG_COLUMN_LABELS, orgMatchIds, reviewOrgRows, suggestOrgColumns } from '../../services/orgStructureParser';
import { readOrgWorkbook } from '../../services/orgWorkbookService';
import { orgReviewAccounts } from '../../services/orgReviewAccounts';
import { matchOrgIdentities } from '../../services/orgIdentityMatching';
import type { OrgColumnKey, OrgColumnMapping, OrgStructurePayload } from '../../types/orgStructure';
import { Button, Checkbox, Disclosure, Input, Notice, Select, SelectPopover } from '../common/controls';
import { GlassDrawer } from '../common/overlay/GlassDrawer';
import { LabelTitle } from './HeadingsV2';
import { PERSON_LINE_ATTR, personLineProps, useReportingLinesOn } from './common/personLine';
import { SettingsSection } from './SettingsSection';

/** A name inside a sentence, wrapped only when it carries the reporting-line marker, so the sentence's text stays one node otherwise. */
const withLine = (line: ReturnType<typeof personLineProps>, text: string): React.ReactNode => (line[PERSON_LINE_ATTR] ? <span {...line}>{text}</span> : text);

export function OrgStructureSettings() {
  const structure = useOrgStructure();
  const { mask } = useDataMasking();
  const linesOn = useReportingLinesOn();
  const { state, rawDataStore } = useDashboard();
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<OrgColumnMapping>(suggestOrgColumns([]));
  const [matches, setMatches] = useState<Record<string, string[]>>({});
  const [sourceName, setSourceName] = useState('');
  const [asOf, setAsOf] = useState('');
  const [query, setQuery] = useState('');
  const [unmatchedOnly, setUnmatchedOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const fileGeneration = useRef(0);
  const fileController = useRef<AbortController | null>(null);
  const invalidateFile = useCallback(() => { fileGeneration.current++; fileController.current?.abort(); }, []);
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    fileGeneration.current++;
    setRows([]); setMatches({}); setError(null); setNotice(null); setConfirmed(false); setBusy(false); setPublishOpen(false);
    return invalidateFile;
  }, [structure.orgId, invalidateFile]);
  const review = useMemo(() => reviewOrgRows(rows, mapping), [rows, mapping]);
  const visibleNodes = useMemo(() => rows.length ? review.nodes : structure.version?.payload.nodes || [], [rows.length, review.nodes, structure.version]);
  const byId = useMemo(() => new Map(visibleNodes.map(node => [node.id, node])), [visibleNodes]);
  const loadedReqs = (rawDataStore ?? state.dataStore).requisitions;
  const managerUsers = useMemo(() => orgReviewAccounts(state.dataStore.users, loadedReqs), [state.dataStore.users, loadedReqs]);
  const managerOptions = useMemo(() => [...new Map(managerUsers.map(user => [user.user_id, { value: user.user_id, label: mask(user.name || user.user_id), hint: user.user_id }])).values()].sort((first, second) => first.label.localeCompare(second.label)), [managerUsers, mask]);
  const matchReview = useMemo(() => matchOrgIdentities(review.nodes, managerUsers, matches), [review.nodes, managerUsers, matches]);
  const activeMatches = useMemo<Record<string, string[]>>(() => rows.length ? matchReview.matches : Object.fromEntries(Object.entries(structure.version?.payload.matches || {}).map(([nodeId, accountIds]) => [nodeId, orgMatchIds(accountIds)])), [rows.length, matchReview.matches, structure.version]);
  const accountOwners = useMemo(() => new Map(Object.entries(activeMatches).flatMap(([nodeId, accountIds]) => accountIds.map(accountId => [accountId, nodeId] as const))), [activeMatches]);
  const accountOptions = useMemo(() => managerOptions.map(option => ({ value: option.value, label: `${option.label} · ${option.hint}` })), [managerOptions]);
  const filtered = visibleNodes.filter(node => (!unmatchedOnly || (node.kind === 'person' && !activeMatches[node.id])) && `${node.kind === 'person' ? mask(node.name) : node.name} ${node.title || ''} ${node.id}`.toLowerCase().includes(query.toLowerCase()));
  const safePage = Math.min(page, Math.max(0, Math.ceil(filtered.length / 20) - 1));
  useEffect(() => { setPage(0); }, [query, rows, mapping, unmatchedOnly]);
  useEffect(() => { setConfirmed(false); }, [matchReview]);
  const validAsOf = /^\d{4}-\d{2}-\d{2}$/.test(asOf) && Number.isFinite(Date.parse(asOf)) && new Date(asOf).toISOString().slice(0, 10) === asOf;
  const publishBlockers = [
    ...(!validAsOf ? ['Choose the export as-of date. Unmatched people do not prevent publishing.'] : []),
    ...review.errors,
    ...(structure.loading ? ['Wait for the current published version to load.'] : []),
    ...(structure.error ? [structure.error] : []),
  ];

  const chooseFile = async (file?: File) => {
    if (!file) return;
    fileController.current?.abort();
    const controller = new AbortController();
    fileController.current = controller;
    const generation = ++fileGeneration.current;
    setError(null); setNotice(null); setRows([]); setMatches({}); setConfirmed(false); setBusy(true); setPublishOpen(false);
    try {
      const { headers: columns, rows: imported } = await readOrgWorkbook(file, controller.signal);
      if (generation !== fileGeneration.current) return;
      setHeaders(columns); setMapping(suggestOrgColumns(columns)); setRows(imported); setSourceName(file.name); setAsOf('');
    } catch (failure) {
      if (generation === fileGeneration.current) setError(failure instanceof Error ? failure.message : 'Could not read this file.');
    } finally {
      if (generation === fileGeneration.current) { setBusy(false); if (fileRef.current) fileRef.current.value = ''; }
      if (fileController.current === controller) fileController.current = null;
    }
  };

  const publish = async () => {
    if (structure.saving || !rows.length) return;
    if (!validAsOf) { setError('Choose the export date beside Publish, or use today if this export is current.'); document.getElementById('org-publish-as-of')?.focus(); return; }
    if (publishBlockers.length) { setError(publishBlockers[0]); return; }
    if (!confirmed) { setError('Confirm that you reviewed this authorized export before publishing.'); document.getElementById('org-publish-confirmed')?.focus(); return; }
    setError(null); setNotice(null);
    const payload: OrgStructurePayload = { schemaVersion: 2, asOf, sourceName, nodes: review.nodes, matches: matchReview.matches };
    try {
      const saved = await structure.save(payload);
      setRows([]); setMatches({}); setConfirmed(false); setPublishOpen(false);
      setNotice(`Version ${saved.revision} published. Every workspace member can use this reporting structure.`);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not publish the structure.'); }
  };

  return <fieldset disabled={structure.saving} className="min-w-0 space-y-6">
    <SettingsSection
      headingId="org-structure-heading"
      title="Reporting structure"
      actions={<Button variant="primary" icon={Upload} onClick={() => fileRef.current?.click()} disabled={busy || structure.saving}>{busy ? 'Reading structure…' : 'Upload org structure'}</Button>}
    >
      <div className="space-y-3">
        {structure.loading && <p role="status" className="text-sm text-muted-foreground">Loading the published structure…</p>}
        {/* A failed load carries its own way back. */}
        {structure.error && <Notice tone="danger" compact action={<Button size="sm" variant="secondary" onClick={() => void structure.reload()} disabled={structure.loading || structure.saving}>Reload published structure</Button>}>{structure.error}</Notice>}
        {structure.version && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground">Published version {structure.version.revision} · Export as of {structure.version.payload.asOf} · {structure.version.payload.nodes.length.toLocaleString()} chart entries · {Object.keys(structure.version.payload.matches).length} matched identities</p>
            <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => void structure.reload()} disabled={structure.loading || structure.saving}>Reload</Button>
          </div>
        )}
        {!structure.loading && !structure.error && !structure.version && <p className="text-sm text-muted-foreground">No structure published yet. Your existing recruiting data will not be replaced.</p>}
        <input ref={fileRef} id="org-structure-file" aria-label="Upload organization structure" type="file" accept=".csv,.xlsx,.xls" className="sr-only" disabled={busy || structure.saving} onChange={event => void chooseFile(event.target.files?.[0])} />
        {/* What the upload takes; what the tree is for, and that publishing
            changes no one's access, are in the page's help. */}
        <p className="text-xs leading-relaxed text-muted-foreground">CSV or Excel · Up to 5 MB / 25,000 entries · No photos, candidate names, compensation or raw file storage.</p>
      </div>
    </SettingsSection>
    {error && <Notice tone="danger">{error}</Notice>}
    {notice && <Notice tone="success">{notice}</Notice>}
    {rows.length > 0 && <SettingsSection headingId="org-map-heading" title="1. Check the import" description={<span className="break-words">{sourceName} · {rows.length.toLocaleString()} entries</span>} actions={<div className="space-y-2"><label htmlFor="org-as-of" className="block text-sm font-medium text-foreground">Export as-of date</label><Input id="org-as-of" type="date" value={asOf} onChange={event => { setAsOf(event.target.value); setConfirmed(false); }} /></div>}>
      <div className="space-y-5">
      <Disclosure key={sourceName} defaultOpen={review.errors.length > 0} summary={`Review column mapping${review.errors.length === 0 ? ' · columns recognized' : ''}`}><p className="mb-3 text-xs text-muted-foreground">Only mapped fields are retained. Reports-to values must reference node IDs, not names.</p>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {(Object.entries(ORG_COLUMN_LABELS) as [OrgColumnKey, string][]).map(([key, label]) => <div key={key} className="space-y-2"><label id={`org-column-${key}-label`} className="text-sm font-medium text-foreground">{label}</label><Select id={`org-column-${key}`} labelledBy={`org-column-${key}-label`} allowEmpty value={mapping[key]} onChange={value => { setMapping(current => ({ ...current, [key]: value })); setMatches({}); setConfirmed(false); }} options={headers.map(header => ({ value: header, label: header }))} placeholder="Not supplied" /></div>)}
      </div></Disclosure>
      {review.errors.map(message => <p key={message} role="alert" className="text-sm text-destructive">{message}</p>)}
      {review.warnings.map(message => <p key={message} className="text-sm text-muted-foreground">{message}</p>)}
      </div>
    </SettingsSection>}
    {visibleNodes.length > 0 && <SettingsSection headingId="org-review-heading" title={rows.length ? '2. Review account matches' : 'Published reporting structure'} actions={<Input aria-label="Search org structure" placeholder="Find a person, role or node…" value={query} onChange={event => setQuery(event.target.value)} className="sm:w-72" />}>
      <div className="space-y-4">
      {rows.length > 0 && <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/20 bg-brand/5 p-4"><div><p role="status" className="text-sm text-foreground">{matchReview.automatic.toLocaleString()} automatically matched · {Object.values(matchReview.matches).reduce((count, accounts) => count + accounts.length, 0).toLocaleString()} Greenhouse accounts linked · {matchReview.unresolved.toLocaleString()} people unmatched</p></div><Checkbox id="org-unmatched-only" checked={unmatchedOnly} onCheckedChange={next => setUnmatchedOnly(next === true)} label="Show unmatched people only" /><Button variant="primary" disabled={structure.saving || busy} onClick={() => setPublishOpen(true)}>Review & publish</Button></div>}
      {filtered.length === 0 && <p className="py-4 text-sm text-muted-foreground">No entries match this view.</p>}
      <div className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60">{filtered.slice(safePage * 20, safePage * 20 + 20).map(node => <article key={node.id} className="p-4 grid gap-3 md:grid-cols-[1fr_1.1fr]">
        <div className="min-w-0"><LabelTitle className="break-words" {...personLineProps(node.kind === 'person' ? activeMatches[node.id] : null, linesOn)}>{node.kind === 'person' ? mask(node.name) : node.name}</LabelTitle><p className="mt-1 text-xs text-muted-foreground break-words">{node.title || (node.kind === 'vacancy' ? 'Chart position · not a verified open requisition' : 'Title not supplied')}{node.location ? ` · ${node.location}` : ''}</p><p className="mt-2 text-xs text-muted-foreground break-words">Reports to: {node.parentId ? withLine(personLineProps(byId.get(node.parentId)?.kind === 'person' ? activeMatches[node.parentId] : null, linesOn), mask(byId.get(node.parentId)?.name || 'Unresolved')) : 'Root of this export'}</p></div>
        <div className="min-w-0">{rows.length && node.kind === 'person' ? <><SelectPopover maxVisibleOptions={100} disabled={structure.saving} ariaLabel={`Greenhouse accounts for ${mask(node.name)}`} label={`Greenhouse accounts for ${mask(node.name)}`} selectedValues={activeMatches[node.id] || []} displayValue={accountId => managerOptions.find(option => option.value === accountId)?.label || accountId} onToggle={accountId => { if (structure.saving) return; const current = activeMatches[node.id] || []; setMatches(previous => ({ ...previous, [node.id]: current.includes(accountId) ? current.filter(value => value !== accountId) : [...current, accountId] })); setConfirmed(false); }} options={accountOptions.filter(option => !accountOwners.has(option.value) || accountOwners.get(option.value) === node.id)} className="w-full" />{matchReview.reasons[node.id] && <p className="mt-2 text-xs text-muted-foreground">{matchReview.reasons[node.id]} · {activeMatches[node.id]?.length || 0} account{activeMatches[node.id]?.length === 1 ? '' : 's'} linked</p>}{matchReview.unmatchedReasons[node.id] && <Disclosure variant="inline" size="sm" className="mt-2 text-muted-foreground" summary="Why this person is unmatched"><p>{matchReview.unmatchedReasons[node.id]}</p></Disclosure>}</> : <p className="text-xs text-muted-foreground">{activeMatches[node.id]?.length ? `Matched: ${activeMatches[node.id].map(accountId => managerOptions.find(option => option.value === accountId)?.label || accountId).join(', ')}` : node.kind === 'person' ? 'Not matched to Greenhouse' : 'Position / unresolved label · no person match'}</p>}</div>
      </article>)}</div>
      <div className="flex flex-wrap items-center justify-between gap-3"><p className="text-xs text-muted-foreground">{filtered.length.toLocaleString()} matching entries · Page {safePage + 1} of {Math.max(1, Math.ceil(filtered.length / 20))}</p><div className="flex gap-2"><Button variant="secondary" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>Previous</Button><Button variant="secondary" disabled={(safePage + 1) * 20 >= filtered.length} onClick={() => setPage(safePage + 1)}>Next</Button></div></div>
      </div>
    </SettingsSection>}
    <GlassDrawer open={publishOpen && rows.length > 0} onClose={() => { if (!structure.saving) setPublishOpen(false); }} title="Publish your reporting structure" subtitle="Org structure · Final review" description="Connect this reporting tree to your workspace, without changing anyone’s access." size="md" footer={<div className="w-full space-y-3">
      <div className="space-y-2"><label htmlFor="org-publish-as-of" className="text-sm font-medium text-foreground">Confirm export as-of date</label><div className="flex flex-wrap items-center gap-2"><Input id="org-publish-as-of" type="date" value={asOf} disabled={structure.saving} onChange={event => { setAsOf(event.target.value); setError(null); }} className="min-w-0 flex-1" /><Button variant="secondary" disabled={structure.saving} onClick={() => { const today = new Date(); setAsOf(`${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`); setError(null); }}>Use today</Button></div>{!validAsOf && <p className="text-xs text-muted-foreground">Date needed to publish. Use today only if this export represents the current organization.</p>}</div>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap justify-end gap-3"><Button variant="secondary" disabled={structure.saving} onClick={() => setPublishOpen(false)}>Back to review</Button><Button variant="primary" disabled={structure.saving} onClick={() => void publish()}>{structure.saving ? 'Publishing…' : 'Publish structure'}</Button></div>
    </div>}>
      {publishBlockers.length > 0 && <section className="rounded-xl border border-border p-4 space-y-2"><LabelTitle>Before publishing</LabelTitle>{publishBlockers.map(message => <p key={message} className="text-sm text-muted-foreground">{message}</p>)}{structure.error && <Button variant="secondary" onClick={() => void structure.reload()} disabled={structure.loading || structure.saving}>Retry loading published version</Button>}</section>}
      <div className="rounded-2xl border border-border/70 bg-background/30 p-4 space-y-3">
          <p className="break-words text-sm font-medium text-foreground">{sourceName}</p>
        <p className="text-sm text-muted-foreground">Export as of {asOf || 'Date required'} · {review.nodes.length.toLocaleString()} chart entries</p>
        <p className="text-sm text-foreground">{Object.keys(matchReview.matches).length.toLocaleString()} {Object.keys(matchReview.matches).length === 1 ? 'person' : 'people'} connected to {Object.values(matchReview.matches).reduce((count, accounts) => count + accounts.length, 0).toLocaleString()} Greenhouse accounts</p>
        <p className="text-sm text-muted-foreground">{matchReview.unresolved.toLocaleString()} people remain unmatched. This does not block publishing. They and their reporting relationships stay in the tree; requisitions owned by their unlinked accounts cannot be assigned through this hierarchy. Matched people below them still count in the reporting chain.</p>
      </div>
      <div className="space-y-3 text-sm text-muted-foreground"><p>This creates a new version; previous versions are retained. Chart vacancies are not verified open requisitions.</p><p>Unique exact-name accounts are grouped together, ignoring trailing leave or contractor labels such as (On Leave), [C] and (C); work-email matches take priority. Names stay as written in the chart. Duplicate chart names and conflicting emails remain unmatched unless reviewed.</p></div>
      <label className="flex items-start gap-3 rounded-xl border border-brand/20 bg-brand/5 p-4 text-sm leading-relaxed text-foreground"><input id="org-publish-confirmed" type="checkbox" disabled={structure.saving} className="mt-1 h-4 w-4 shrink-0" checked={confirmed} onChange={event => { setConfirmed(event.target.checked); setError(null); }} />I reviewed the mapped fields, reporting relationships and identity matches. This export is authorized for this workspace.</label>
    </GlassDrawer>
  </fieldset>;
}
