// Pipeline Benchmark Configuration Modal (V2)
// Allows users to edit target benchmarks and load historical defaults

import React, { useState, useEffect, useId } from 'react';
import { RotateCcw, Database, Check, Info, Pencil, Settings, TrendingUp } from 'lucide-react';
import { GlassModal, Button, Badge, FIELD_LABEL } from '../common';
import { LabelTitle } from '../v2/HeadingsV2';
import { NumberInput } from '../common/controls';
import {
  PipelineBenchmarkConfig,
  StageBenchmark,
  DEFAULT_PIPELINE_BENCHMARKS,
  HistoricalBenchmarkResult
} from '../../types/pipelineTypes';
import { CanonicalStage } from '../../types/entities';

interface BenchmarkConfigModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentConfig: PipelineBenchmarkConfig;
  historicalBenchmarks: HistoricalBenchmarkResult | null;
  onSave: (config: PipelineBenchmarkConfig) => void;
  /**
   * Suggest targets from the history. Gets the targets in the modal now,
   * unsaved edits included: where the history measures nothing, those are the
   * ones the suggestion keeps.
   */
  onLoadHistorical: (current: PipelineBenchmarkConfig) => void;
  isLoadingHistorical?: boolean;
}

const STAGE_ORDER = [
  CanonicalStage.SCREEN,
  CanonicalStage.HM_SCREEN,
  CanonicalStage.ONSITE,
  CanonicalStage.OFFER
];

const STAGE_NAMES: Record<CanonicalStage, string> = {
  [CanonicalStage.LEAD]: 'Lead',
  [CanonicalStage.APPLIED]: 'Applied',
  [CanonicalStage.SCREEN]: 'Screen',
  [CanonicalStage.HM_SCREEN]: 'HM Screen',
  [CanonicalStage.ONSITE]: 'Onsite',
  [CanonicalStage.FINAL]: 'Final',
  [CanonicalStage.OFFER]: 'Offer',
  [CanonicalStage.HIRED]: 'Hired',
  [CanonicalStage.REJECTED]: 'Rejected',
  [CanonicalStage.WITHDREW]: 'Withdrew'
};

export function BenchmarkConfigModal({
  isOpen,
  onClose,
  currentConfig,
  historicalBenchmarks,
  onSave,
  onLoadHistorical,
  isLoadingHistorical
}: BenchmarkConfigModalProps) {
  const [editedConfig, setEditedConfig] = useState<PipelineBenchmarkConfig>(currentConfig);
  const fieldId = useId();
  const [showHistoricalPreview, setShowHistoricalPreview] = useState(false);

  // Reset edited config when modal opens
  useEffect(() => {
    if (isOpen) {
      setEditedConfig(currentConfig);
      setShowHistoricalPreview(false);
    }
  }, [isOpen, currentConfig]);

  const handleStageChange = (
    stage: CanonicalStage,
    field: keyof StageBenchmark,
    value: number
  ) => {
    setEditedConfig(prev => ({
      ...prev,
      stages: prev.stages.map(s =>
        s.stage === stage ? { ...s, [field]: value } : s
      )
    }));
  };

  const handleTotalTTFChange = (value: number) => {
    setEditedConfig(prev => ({
      ...prev,
      targetTotalTTF: value
    }));
  };

  const handleLoadDefaults = () => {
    setEditedConfig({
      ...DEFAULT_PIPELINE_BENCHMARKS,
      lastUpdated: new Date(),
      source: 'default'
    });
  };

  const handleApplyHistorical = () => {
    if (historicalBenchmarks) {
      setEditedConfig({
        ...historicalBenchmarks.benchmarks,
        lastUpdated: new Date(),
        source: 'historical'
      });
      setShowHistoricalPreview(false);
    }
  };

  const handleSave = () => {
    onSave({
      ...editedConfig,
      lastUpdated: new Date(),
      source: 'manual'
    });
    onClose();
  };

  const calculateTotalTargetDays = () => {
    return editedConfig.stages.reduce((sum, s) => sum + s.targetDays, 0);
  };

  return (
    <GlassModal
      open={isOpen}
      title="Configure pipeline benchmarks"
      description="Target SLAs for each stage of the hiring process."
      size="lg"
      align="top"
      onClose={onClose}
      footer={
        <>
          <div className="flex items-center gap-1 text-xs text-muted-foreground md:mr-auto">
            {editedConfig.source === 'historical' && <Database className="w-3.5 h-3.5" aria-hidden="true" />}
            {editedConfig.source === 'manual' && <Pencil className="w-3.5 h-3.5" aria-hidden="true" />}
            {editedConfig.source === 'default' && <Settings className="w-3.5 h-3.5" aria-hidden="true" />}
            Source: {editedConfig.source}
            {editedConfig.lastUpdated && (
              <> · Last updated {new Date(editedConfig.lastUpdated).toLocaleDateString()}</>
            )}
          </div>
          <Button onClick={onClose} fullWidthOnMobile>Cancel</Button>
          <Button variant="primary" icon={Check} onClick={handleSave} fullWidthOnMobile>
            Save benchmarks
          </Button>
        </>
      }
    >
      {/* Quick actions */}
      <div className="flex flex-col md:flex-row flex-wrap gap-2">
        <Button size="sm" icon={RotateCcw} onClick={handleLoadDefaults} fullWidthOnMobile>
          Reset to defaults
        </Button>
        <Button
          size="sm"
          variant="primary"
          icon={Database}
          loading={isLoadingHistorical}
          onClick={() => {
            // Always a fresh run: an earlier suggestion kept the targets as
            // they were then, and Apply would put those back.
            onLoadHistorical(editedConfig);
            setShowHistoricalPreview(true);
          }}
          fullWidthOnMobile
        >
          {isLoadingHistorical ? 'Calculating…' : 'Load from historical data'}
        </Button>
      </div>

      {/* Historical Preview */}
      {showHistoricalPreview && historicalBenchmarks && (
        <div className="p-4 rounded-lg bg-primary/10 border border-primary/20">
          <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3">
            <div>
              <div className="font-medium text-foreground flex items-center gap-1.5">
                <TrendingUp className="w-4 h-4" aria-hidden="true" />
                Historical benchmarks available
              </div>
              <div className="text-sm text-muted-foreground mt-1">
                Based on {historicalBenchmarks.sampleSize} closed requisitions
                <Badge
                  className="ml-2"
                  tone={
                    historicalBenchmarks.confidence === 'high' ? 'success' :
                    historicalBenchmarks.confidence === 'medium' ? 'warning' : 'destructive'
                  }
                >
                  {historicalBenchmarks.confidence} confidence
                </Badge>
              </div>
              {historicalBenchmarks.notes.map((note, i) => (
                <div key={i} className="text-xs text-muted-foreground mt-1">{note}</div>
              ))}
            </div>
            <div className="flex gap-2 flex-shrink-0">
              <Button size="sm" variant="primary" onClick={handleApplyHistorical}>
                Apply
              </Button>
              <Button size="sm" onClick={() => setShowHistoricalPreview(false)}>
                Cancel
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Total TTF Target */}
      <div>
        <label
          htmlFor={`${fieldId}-total-ttf`}
          className={`${FIELD_LABEL} mb-1.5`}
        >
          Target Total Time-to-Fill
        </label>
        <div className="max-w-[200px]">
          <NumberInput
            id={`${fieldId}-total-ttf`}
            value={editedConfig.targetTotalTTF}
            onValueChange={handleTotalTTFChange}
            min={1}
            trailingSlot={<span className="pr-2 text-xs text-muted-foreground">days</span>}
            className="pr-14"
          />
        </div>
        <div className="text-xs text-muted-foreground mt-1">
          Sum of stage targets: {calculateTotalTargetDays()} days
        </div>
      </div>

      {/* Stage Configuration - Desktop Table */}
      <div className="hidden md:block">
        <div className="rounded-lg border border-border/50 overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/30">
                <th className="text-left px-4 py-3 text-micro font-semibold text-muted-foreground uppercase tracking-wider">Stage</th>
                <th className="text-center px-4 py-3 text-micro font-semibold text-muted-foreground uppercase tracking-wider w-28">
                  <div>Target Days</div>
                  <div className="font-normal normal-case tracking-normal">SLA target</div>
                </th>
                <th className="text-center px-4 py-3 text-micro font-semibold text-muted-foreground uppercase tracking-wider w-28">
                  <div>Max Days</div>
                  <div className="font-normal normal-case tracking-normal">Red flag</div>
                </th>
                <th className="text-center px-4 py-3 text-micro font-semibold text-muted-foreground uppercase tracking-wider w-28">
                  <div>Target Pass %</div>
                  <div className="font-normal normal-case tracking-normal">Conversion</div>
                </th>
                <th className="text-center px-4 py-3 text-micro font-semibold text-muted-foreground uppercase tracking-wider w-28">
                  <div>Min Pass %</div>
                  <div className="font-normal normal-case tracking-normal">Red flag</div>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {STAGE_ORDER.map(stageKey => {
                const stage = editedConfig.stages.find(s => s.stage === stageKey);
                if (!stage) return null;

                return (
                  <tr key={stageKey} className="hover:bg-muted/20 transition-colors">
                    <td className="px-4 py-3 font-medium text-foreground">{STAGE_NAMES[stageKey]}</td>
                    <td className="px-4 py-3">
                      <NumberInput
                        className="text-center tabular-nums"
                        value={stage.targetDays}
                        aria-label={`${STAGE_NAMES[stageKey]} Target days`}
                        onValueChange={(days) => handleStageChange(stageKey, 'targetDays', days)}
                        min={1}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <NumberInput
                        className="text-center tabular-nums"
                        value={stage.maxDays}
                        aria-label={`${STAGE_NAMES[stageKey]} Max days`}
                        onValueChange={(days) => handleStageChange(stageKey, 'maxDays', days)}
                        min={1}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <NumberInput
                        className="text-center tabular-nums"
                        value={Math.round(stage.targetPassRate * 100)}
                        aria-label={`${STAGE_NAMES[stageKey]} Target pass percent`}
                        onValueChange={(pct) => handleStageChange(stageKey, 'targetPassRate', pct / 100)}
                        min={0}
                        max={100}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <NumberInput
                        className="text-center tabular-nums"
                        value={Math.round(stage.minPassRate * 100)}
                        aria-label={`${STAGE_NAMES[stageKey]} Min pass percent`}
                        onValueChange={(pct) => handleStageChange(stageKey, 'minPassRate', pct / 100)}
                        min={0}
                        max={100}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Stage Configuration - Mobile Cards */}
      <div className="md:hidden space-y-3">
        {STAGE_ORDER.map(stageKey => {
          const stage = editedConfig.stages.find(s => s.stage === stageKey);
          if (!stage) return null;

          return (
            <div key={stageKey} className="rounded-lg border border-border/50 bg-muted/30 p-4">
              <div className="font-medium text-foreground mb-3">{STAGE_NAMES[stageKey]}</div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor={`${fieldId}-m-${stageKey}-targetDays`} className={`${FIELD_LABEL} mb-1`}>Target Days</label>
                  <NumberInput
                    className="text-center tabular-nums"
                    value={stage.targetDays}
                    id={`${fieldId}-m-${stageKey}-targetDays`}
                    onValueChange={(days) => handleStageChange(stageKey, 'targetDays', days)}
                    min={1}
                  />
                </div>
                <div>
                  <label htmlFor={`${fieldId}-m-${stageKey}-maxDays`} className={`${FIELD_LABEL} mb-1`}>Max Days</label>
                  <NumberInput
                    className="text-center tabular-nums"
                    value={stage.maxDays}
                    id={`${fieldId}-m-${stageKey}-maxDays`}
                    onValueChange={(days) => handleStageChange(stageKey, 'maxDays', days)}
                    min={1}
                  />
                </div>
                <div>
                  <label htmlFor={`${fieldId}-m-${stageKey}-targetPassRate`} className={`${FIELD_LABEL} mb-1`}>Target Pass %</label>
                  <NumberInput
                    className="text-center tabular-nums"
                    value={Math.round(stage.targetPassRate * 100)}
                    id={`${fieldId}-m-${stageKey}-targetPassRate`}
                    onValueChange={(pct) => handleStageChange(stageKey, 'targetPassRate', pct / 100)}
                    min={0}
                    max={100}
                  />
                </div>
                <div>
                  <label htmlFor={`${fieldId}-m-${stageKey}-minPassRate`} className={`${FIELD_LABEL} mb-1`}>Min Pass %</label>
                  <NumberInput
                    className="text-center tabular-nums"
                    value={Math.round(stage.minPassRate * 100)}
                    id={`${fieldId}-m-${stageKey}-minPassRate`}
                    onValueChange={(pct) => handleStageChange(stageKey, 'minPassRate', pct / 100)}
                    min={0}
                    max={100}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Info Box */}
      <div className="p-4 rounded-lg bg-muted/30 border border-border">
        <div className="flex items-start gap-2">
          <Info className="w-4 h-4 text-muted-foreground mt-0.5 flex-shrink-0" />
          <div>
            <LabelTitle>How benchmarks work</LabelTitle>
            <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
              <li><span className="text-foreground font-medium">Target</span>: Your ideal SLA - performance at or better than this is "On Track"</li>
              <li><span className="text-foreground font-medium">Max/Min</span>: Red flag thresholds - exceeding these marks performance as "Critical"</li>
              <li>Benchmarks can be filtered by function/level when viewing reports</li>
            </ul>
          </div>
        </div>
      </div>
    </GlassModal>
  );
}

export default BenchmarkConfigModal;
