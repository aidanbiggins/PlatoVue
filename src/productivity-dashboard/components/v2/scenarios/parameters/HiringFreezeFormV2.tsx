/**
 * HiringFreezeFormV2
 *
 * Parameter form for the Hiring Freeze scenario.
 * V2 version using Tailwind tokens and mobile-friendly styling.
 */

import React, { useContext, useId, useMemo, useState } from 'react';
import { Play, Info } from 'lucide-react';
import { HiringFreezeParams } from '../../../../types/scenarioTypes';
import { Button, Chip, Field, Input, Select } from '../../../common/controls';
import { DashboardContext } from '../../../../hooks/dashboardContextObject';
import { ReqSearchCombobox } from '../../on-track-plan/ReqSearchCombobox';
import { useMask } from '../../../../contexts/DataMaskingContext';
import { ownReqNumber, reqHeading } from '../../../../services/reqDisplay';
import type { Requisition } from '../../../../types/entities';

/** A scope value that exists in the dataset, with how many open reqs carry it. */
export interface ScopeOption {
  value: string;
  openReqCount: number;
}

interface HiringFreezeFormV2Props {
  /** Job families on OPEN reqs in this dataset (the 'FUNCTION' scope filters req.job_family). */
  jobFamilies: ScopeOption[];
  /** Levels on OPEN reqs in this dataset. */
  levels: ScopeOption[];
  onSubmit: (params: HiringFreezeParams) => void;
  isRunning: boolean;
}

function scopeOptions(options: ScopeOption[]) {
  return options.map((o) => ({
    value: o.value,
    label: o.value,
    hint: `${o.openReqCount} open ${o.openReqCount === 1 ? 'req' : 'reqs'}`,
  }));
}

const CANDIDATE_ACTIONS: Array<{
  value: 'HOLD' | 'REJECT_SOFT' | 'WITHDRAW';
  label: string;
  description: string;
}> = [
  { value: 'HOLD', label: 'Hold in place', description: 'Keep candidates where they are in the process' },
  { value: 'REJECT_SOFT', label: 'Soft reject', description: 'Reject with a "timing is not right" message' },
  // The company rejects candidates; only a candidate withdraws. The stored
  // value stays WITHDRAW for compatibility; the wording tells the truth.
  { value: 'WITHDRAW', label: 'Reject and close out', description: 'Reject candidates outright and close their applications' },
];

const SCOPE_TYPES: Array<{ value: 'ALL' | 'FUNCTION' | 'LEVEL' | 'SPECIFIC_REQS'; label: string }> = [
  { value: 'ALL', label: 'All open requisitions' },
  // The stored value stays FUNCTION for compatibility; the scope filters open
  // reqs by job family, and the wording says so.
  { value: 'FUNCTION', label: 'Specific job family' },
  { value: 'LEVEL', label: 'Specific level' },
  { value: 'SPECIFIC_REQS', label: 'Specific requisitions' },
];

export function HiringFreezeFormV2({
  jobFamilies,
  levels,
  onSubmit,
  isRunning,
}: HiringFreezeFormV2Props) {
  const [freezeWeeks, setFreezeWeeks] = useState('4');
  const validFreezeWeeks = Number.isInteger(Number(freezeWeeks)) && Number(freezeWeeks) >= 1 && Number(freezeWeeks) <= 26;
  // The range error waits until the user leaves the field (or tries to run).
  const [freezeWeeksChecked, setFreezeWeeksChecked] = useState(false);
  const [candidateAction, setCandidateAction] = useState<'HOLD' | 'REJECT_SOFT' | 'WITHDRAW'>('HOLD');
  const [scopeType, setScopeType] = useState<'ALL' | 'FUNCTION' | 'LEVEL' | 'SPECIFIC_REQS'>('ALL');
  const [scopeFilterValue, setScopeFilterValue] = useState('');

  // Specific requisitions are picked, not typed: the open reqs of this
  // dataset, searched by title, ID, recruiter and hiring manager. The chosen
  // ids are stored in scopeFilterValue, comma-joined, as the scenario expects.
  const dashboard = useContext(DashboardContext);
  const { mask } = useMask();
  const storeReqs = dashboard?.state.dataStore.requisitions;
  const storeUsers = dashboard?.state.dataStore.users;
  const openReqs = useMemo<Requisition[]>(
    () => (storeReqs ?? []).filter(req => {
      if (req.closed_at) return false;
      const status = (req.status || '').toLowerCase();
      return !(status.includes('closed') || status === 'filled');
    }),
    [storeReqs],
  );
  const pickedIds = useMemo(() => scopeFilterValue.split(',').map(id => id.trim()).filter(Boolean), [scopeFilterValue]);
  const reqById = useMemo(() => new Map(openReqs.map(req => [req.req_id, req])), [openReqs]);
  const unpickedReqs = useMemo(() => openReqs.filter(req => !pickedIds.includes(req.req_id)), [openReqs, pickedIds]);
  const emptyHealth = useMemo(() => new Map(), []);
  const canPickReqs = openReqs.length > 0 && !!storeUsers;

  const fieldId = useId();
  const freezeWeeksId = `${fieldId}-freeze-weeks`;
  const candidateActionId = `${fieldId}-candidate-action`;
  const scopeTypeId = `${fieldId}-scope-type`;
  const scopeFilterId = `${fieldId}-scope-filter`;
  const candidateActionLabelId = `${fieldId}-candidate-action-label`;
  const scopeTypeLabelId = `${fieldId}-scope-type-label`;
  const scopeFilterLabelId = `${fieldId}-scope-filter-label`;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFreezeWeeksChecked(true);
    if (!validFreezeWeeks || isRunning || (scopeType !== 'ALL' && !scopeFilterValue.trim())) return;

    const params: HiringFreezeParams = {
      freeze_weeks: Number(freezeWeeks),
      candidate_action: candidateAction,
      scope: {
        type: scopeType,
        ...(scopeType !== 'ALL' && scopeFilterValue && { filter_value: scopeFilterValue }),
      },
    };

    onSubmit(params);
  };

  const scopeFilterLabel =
    scopeType === 'FUNCTION' ? 'Job family' : scopeType === 'LEVEL' ? 'Level' : canPickReqs ? 'Requisitions' : 'Requisition IDs';

  // The scope filter is a picker when the dataset offers values, a free-text
  // box for req ids, and an explanation when the dimension is not recorded.
  const scopeFilterHasControl =
    scopeType === 'SPECIFIC_REQS' ||
    (scopeType === 'FUNCTION' && jobFamilies.length > 0) ||
    (scopeType === 'LEVEL' && levels.length > 0);

  // Why Run scenario is off (never while a run is in flight), in the
  // recruiter-leaves form's wording.
  const runBlockedReason = isRunning
    ? null
    : !validFreezeWeeks
      ? 'Enter a freeze length from 1 to 26 weeks to run.'
      : scopeType !== 'ALL' && !scopeFilterValue.trim()
        ? !scopeFilterHasControl
          ? 'Choose another scope to run.'
          : scopeType === 'SPECIFIC_REQS'
            ? canPickReqs ? 'Pick at least one requisition to run.' : 'Enter requisition IDs to run.'
            : `Pick a ${scopeFilterLabel.toLowerCase()} to run.`
        : null;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Freeze Duration */}
        <Field
          label="Freeze duration (weeks)"
          htmlFor={freezeWeeksId}
          hint="Duration of hiring freeze (1-26 weeks)"
          error={validFreezeWeeks || !freezeWeeksChecked ? undefined : 'Enter a whole number from 1 to 26.'}
        >
          <Input
            id={freezeWeeksId}
            type="number"
            value={freezeWeeks}
            onChange={(event) => setFreezeWeeks(event.target.value)}
            onBlur={() => setFreezeWeeksChecked(true)}
            min={1}
            max={26}
          />
        </Field>

        {/* Candidate Action */}
        <Field
          label={<span id={candidateActionLabelId}>Candidate action</span>}
          htmlFor={candidateActionId}
          hint={CANDIDATE_ACTIONS.find((a) => a.value === candidateAction)?.description}
        >
          <Select
            id={candidateActionId}
            labelledBy={candidateActionLabelId}
            value={candidateAction}
            onChange={(v) => setCandidateAction(v as 'HOLD' | 'REJECT_SOFT' | 'WITHDRAW')}
            options={CANDIDATE_ACTIONS.map((action) => ({
              value: action.value,
              label: action.label,
              hint: action.description,
            }))}
          />
        </Field>

        {/* Scope Type */}
        <Field label={<span id={scopeTypeLabelId}>Scope</span>} htmlFor={scopeTypeId}>
          <Select
            id={scopeTypeId}
            labelledBy={scopeTypeLabelId}
            value={scopeType}
            onChange={(v) => {
              setScopeType(v as typeof scopeType);
              setScopeFilterValue('');
            }}
            options={SCOPE_TYPES.map((scope) => ({ value: scope.value, label: scope.label }))}
          />
        </Field>

        {/* Scope Filter Value */}
        {scopeType !== 'ALL' && (
          <Field
            label={<span id={scopeFilterLabelId}>{scopeFilterLabel}</span>}
            htmlFor={scopeFilterHasControl && !(scopeType === 'SPECIFIC_REQS' && canPickReqs) ? scopeFilterId : undefined}
          >
            {scopeType === 'FUNCTION' ? (
              jobFamilies.length === 0 ? (
                <p className="text-sm text-muted-foreground mb-0 min-h-[44px] flex items-center">
                  No job family is recorded on your open requisitions.
                </p>
              ) : (
                <Select
                  id={scopeFilterId}
                  labelledBy={scopeFilterLabelId}
                  value={scopeFilterValue}
                  onChange={setScopeFilterValue}
                  options={scopeOptions(jobFamilies)}
                  placeholder="Select job family..."
                />
              )
            ) : scopeType === 'LEVEL' ? (
              levels.length === 0 ? (
                <p className="text-sm text-muted-foreground mb-0 min-h-[44px] flex items-center">
                  No level is recorded on your open requisitions.
                </p>
              ) : (
                <Select
                  id={scopeFilterId}
                  labelledBy={scopeFilterLabelId}
                  value={scopeFilterValue}
                  onChange={setScopeFilterValue}
                  options={scopeOptions(levels)}
                  placeholder="Select level..."
                />
              )
            ) : canPickReqs ? (
              <div className="space-y-2">
                <ReqSearchCombobox
                  compact
                  placeholder="Search by title, ID, recruiter or HM…"
                  reqs={unpickedReqs}
                  healthMap={emptyHealth}
                  selectedReqId={null}
                  onSelect={(reqId) => setScopeFilterValue([...pickedIds, reqId].join(','))}
                  onClear={() => undefined}
                  users={storeUsers!}
                />
                {pickedIds.length > 0 && (
                  <ul className="flex flex-wrap gap-2" aria-label="Requisitions in the freeze">
                    {pickedIds.map(id => {
                      const req = reqById.get(id);
                      const name = req ? (ownReqNumber(req) ?? req.req_title) : id;
                      return (
                        <li key={id}>
                          <Chip
                            onRemove={() => setScopeFilterValue(pickedIds.filter(p => p !== id).join(','))}
                            removeLabel={`Remove ${req ? reqHeading(req) : id}`}
                            title={req ? reqHeading(req) : id}
                          >
                            {mask(name)}
                          </Chip>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : (
              <Input
                id={scopeFilterId}
                type="text"
                value={scopeFilterValue}
                onChange={(e) => setScopeFilterValue(e.target.value)}
                placeholder="REQ-001, REQ-002, ..."
              />
            )}
          </Field>
        )}
      </div>

      {/* Impact Preview */}
      <div className="p-3 rounded-lg bg-primary/10 text-primary flex items-start text-sm">
        <Info size={16} className="mr-2 mt-0.5 shrink-0" />
        <div>
          <span className="font-semibold">Impact preview:</span> A {freezeWeeks}-week freeze,
          handling candidates as selected above, will affect{' '}
          {scopeType === 'ALL'
            ? 'all open requisitions'
            : scopeFilterValue
              ? scopeType === 'SPECIFIC_REQS' && canPickReqs
                ? `${pickedIds.length} chosen ${pickedIds.length === 1 ? 'requisition' : 'requisitions'}`
                : `open requisitions matching "${scopeFilterValue}"`
              : 'the requisitions you scope'}
          . Expect candidates to cool off the longer they wait.
        </div>
      </div>

      <div className="pt-2 flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
        <Button
          type="submit"
          variant="primary"
          icon={Play}
          loading={isRunning}
          fullWidthOnMobile
          disabled={isRunning || !validFreezeWeeks || (scopeType !== 'ALL' && !scopeFilterValue.trim())}
          aria-describedby={runBlockedReason ? 'hiring-freeze-run-reason' : undefined}
        >
          {isRunning ? 'Running...' : 'Run scenario'}
        </Button>
        {/* Why Run is off, beside it, only while it is off. */}
        {runBlockedReason && (
          <p id="hiring-freeze-run-reason" className="text-xs text-muted-foreground">{runBlockedReason}</p>
        )}
      </div>
    </form>
  );
}

export default HiringFreezeFormV2;
