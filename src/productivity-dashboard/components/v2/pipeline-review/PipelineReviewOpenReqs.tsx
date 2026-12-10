/**
 * PipelineReviewOpenReqs — a group's open roles, inside the app, with
 * everything Open Req Status does: stage boxes that open the applications
 * behind them, the pipeline metric switch, target starts, and the role
 * drawer (candidates, Greenhouse links, history). The login-free link keeps
 * its own number-only renderer (SharedOpenReqStatus); this one is for
 * signed-in members.
 */

import React, { useEffect, useId, useMemo, useState } from 'react';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useOrgStructure } from '../../../hooks/useOrgStructure';
import { useDataMasking } from '../../../contexts/DataMaskingContext';
import { useOpenReqTargets } from '../../../hooks/useOpenReqTargets';
import { buildOpenReqPipelineEvidence, openReqSortCount, PIPELINE_METRICS, PIPELINE_STAGES, type PipelineMetric, type PipelineStage } from '../../../services/openReqPipelineEvidence';
import { openReqSortChoices, selectOpenReqRows, type OpenReqSort } from '../../../services/openReqPresentation';
import { resolveReqTarget } from '../../../services/openReqTargets';
import { hiringRequisitions } from '../../../services/requisitionPurpose';
import type { OpenReqRow } from '../../../services/openReqStatusService';
import { useRetainedOverlayValue } from '../../common/overlay/useRetainedOverlayValue';
import { Segmented, Select } from '../../common/controls';
import { OpenReqPortfolio } from '../OpenReqPortfolio';
import { OpenReqDetail, type DetailView } from '../OpenReqDetail';
import { OpenReqTargetEditor } from '../OpenReqTargetEditor';
import { PipelineLegend, pipelineMetricDescription } from '../OpenReqPipelineIntelligence';
import { EmptyStateV2 } from '../EmptyStateV2';
import { ViewButton, ViewSheet, ViewSheetSection, ViewStateLine } from '../common/ViewSheet';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { openReqBoxesWords, openReqSortWords } from '../openReqWords';

export interface PipelineReviewOpenReqsProps {
  rows: OpenReqRow[];
  /** When the rows were assessed; pipeline evidence uses the same instant. */
  cutoff: Date;
  label: string;
}

export function PipelineReviewOpenReqs({ rows, cutoff, label }: PipelineReviewOpenReqsProps) {
  const { state } = useDashboard();
  const structure = useOrgStructure();
  const { mask } = useDataMasking();
  const { dataStore } = state;
  const [sort, setSort] = useState<OpenReqSort>('priority');
  const [metric, setMetric] = useState<PipelineMetric>('current');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailView, setDetailView] = useState<DetailView>('overview');
  const [detailStage, setDetailStage] = useState<PipelineStage | undefined>();
  const [targetId, setTargetId] = useState<string | null>(null);
  useEffect(() => { setSelectedId(null); setDetailOpen(false); setTargetId(null); }, [structure.orgId]);
  // A phone (below 768): one View button per group's list (Boxes show with
  // its key, Sort by) and a line saying how it is set, in place of the
  // switch, the key row and the Sort by row. Each group keeps its own choice.
  const phone = useIsMobile();
  const [viewSheetOpen, setViewSheetOpen] = useState(false);
  const sheetId = useId();

  const hiringReqs = useMemo(() => hiringRequisitions(dataStore.requisitions, dataStore.config), [dataStore.requisitions, dataStore.config]);
  const pipelineEvidence = useMemo(
    () => buildOpenReqPipelineEvidence(dataStore.requisitions, dataStore.candidates, dataStore.events, dataStore.config, cutoff),
    [dataStore.requisitions, dataStore.candidates, dataStore.events, dataStore.config, cutoff],
  );
  const targets = useOpenReqTargets(structure.orgId, rows.map(row => row.req.req_id));
  // As on Open Req Status: no workspace, no shared targets (the source or SLA
  // target shows, read-only); with one, a row waits for the read.
  const sharedTargets = !!structure.orgId;
  const targetFor = (row: OpenReqRow) => !sharedTargets
    ? resolveReqTarget(row.req, dataStore.config, undefined)
    : targets.ready ? resolveReqTarget(row.req, dataStore.config, targets.values.get(row.req.req_id))
    : { date: null, source: targets.error ? 'Not loaded' as const : 'Loading' as const };
  const targetRow = rows.find(row => row.req.req_id === targetId) || null;
  const retainedTargetRow = useRetainedOverlayValue(targetRow);

  const visible = useMemo(() => selectOpenReqRows(rows, 'all', true, sort, (row, by) => openReqSortCount(pipelineEvidence(row), by, metric)), [rows, sort, pipelineEvidence, metric]);
  const users = useMemo(() => new Map(dataStore.users.map(user => [user.user_id, user.name])), [dataStore.users]);
  const selected = visible.find(row => row.req.req_id === selectedId);
  const selectRole = (id: string, view: DetailView = 'overview') => {
    setSelectedId(id); setDetailView(view); setDetailStage(undefined); setDetailOpen(true);
  };

  const active = rows.filter(row => row.condition !== 'Paused');
  const known = active.filter(row => row.remaining !== null);
  const attention = active.filter(row => row.condition === 'Needs attention').length;
  const sortChoices = openReqSortChoices(true, pipelineEvidence.visibleStages ?? PIPELINE_STAGES);
  const metricLabel = PIPELINE_METRICS.find(item => item.value === metric)?.label ?? metric;
  // Open req status's short words ("Most at HM screen first · boxes: added 7d"), the first one capitalised to start the line.
  const sortWords = openReqSortWords(sort, sortChoices.find(choice => choice.value === sort)?.label ?? 'Needs attention first');
  const viewState = [sortWords[0].toUpperCase() + sortWords.slice(1), openReqBoxesWords(metric, metricLabel)].filter(Boolean).join(' · ');

  return (
    <section className="glass-panel overflow-clip" aria-label={`${label}: open roles`}>
      {/* A phone's title row is the list's control row: the title wraps on the left and View stays at its right, at 360px too. */}
      <div className={phone ? 'flex items-start justify-between gap-3 border-b border-border px-4 py-3' : 'flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3'}>
        <div className={phone ? 'min-w-0 flex-1' : undefined}>
          <h3 className="text-sm font-semibold text-foreground">Open Req Status · {active.length.toLocaleString()} open {active.length === 1 ? 'role' : 'roles'}</h3>
          <p className="text-xs text-muted-foreground">
            {known.length ? `${known.reduce((sum, row) => sum + (row.remaining ?? 0), 0).toLocaleString()} openings to fill` : 'Openings to fill not settled in the ATS'}
            {' · '}{attention.toLocaleString()} need attention
            {rows.length > active.length ? ` · ${rows.length - active.length} on hold` : ''}
          </p>
        </div>
        {phone
          ? <ViewButton className="shrink-0 print:hidden" state={viewState} onClick={() => setViewSheetOpen(true)} />
          : <Segmented className="print:hidden" ariaLabel="Compare pipeline metrics" value={metric} onChange={value => setMetric(value as PipelineMetric)} options={PIPELINE_METRICS} />}
      </div>
      {phone
        ? <div className="border-b border-border px-3 pt-2 print:hidden"><ViewStateLine>{viewState}</ViewStateLine></div>
        : <div className="border-b border-border px-4 py-2.5 print:hidden">{metric === 'current' ? <PipelineLegend /> : <p className="text-xs text-muted-foreground">{pipelineMetricDescription[metric]}</p>}</div>}
      {visible.length ? (
        <OpenReqPortfolio
          rows={visible}
          cutoff={cutoff}
          users={users}
          mask={mask}
          onSelect={selectRole}
          sort={sort}
          onSort={setSort}
          evidenceFor={pipelineEvidence}
          visibleStages={pipelineEvidence.visibleStages}
          metric={metric}
          onStage={(id, stage) => { selectRole(id, 'pipeline'); setDetailStage(stage); }}
          targetFor={targetFor}
          onTarget={sharedTargets ? setTargetId : undefined}
          sortPicker={!phone}
        />
      ) : (
        <EmptyStateV2 className="px-5" title="No open roles in this group" />
      )}
      {phone && <ViewSheet open={viewSheetOpen} onClose={() => setViewSheetOpen(false)} subtitle={`${label}: open roles`}>
        <ViewSheetSection label="Sort by" labelId={`${sheetId}-sort`}>
          <Select id={`${sheetId}-sort-select`} labelledBy={`${sheetId}-sort`} value={sort} onChange={value => setSort(value as OpenReqSort)} options={sortChoices} />
        </ViewSheetSection>
        <ViewSheetSection label="Boxes show">
          <Segmented fill ariaLabel="Boxes show" value={metric} onChange={value => setMetric(value as PipelineMetric)} options={PIPELINE_METRICS} />
          {metric === 'current' ? <PipelineLegend strip className="pt-1" /> : <p className="text-xs leading-relaxed text-muted-foreground">{pipelineMetricDescription[metric]}</p>}
        </ViewSheetSection>
      </ViewSheet>}
      {selected && (
        <OpenReqDetail
          key={`${structure.orgId}:${selected.req.req_id}:${detailView}:${detailStage || ''}:${metric}`}
          target={targetFor(selected)}
          initialView={detailView}
          evidence={pipelineEvidence(selected)}
          initialStage={detailStage}
          initialMetric={metric}
          open={detailOpen}
          selected={selected}
          requisitions={hiringReqs}
          events={dataStore.events}
          cutoff={cutoff}
          onClose={() => setDetailOpen(false)}
          onAfterClose={() => setSelectedId(null)}
        />
      )}
      {retainedTargetRow && (
        <OpenReqTargetEditor
          key={retainedTargetRow.req.req_id}
          open={!!targetRow}
          title={retainedTargetRow.req.req_title}
          target={targetFor(retainedTargetRow)}
          version={targets.values.get(retainedTargetRow.req.req_id)}
          ready={targets.ready}
          loadError={targets.error}
          onReload={() => void targets.reload()}
          onSave={(revision, date) => targets.save(retainedTargetRow.req.req_id, revision, date)}
          onClose={() => setTargetId(null)}
        />
      )}
    </section>
  );
}

export default PipelineReviewOpenReqs;
