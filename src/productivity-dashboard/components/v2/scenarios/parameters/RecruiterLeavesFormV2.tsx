/**
 * RecruiterLeavesFormV2
 *
 * Parameter form for the Recruiter Leaves scenario.
 * V2 version using Tailwind tokens and mobile-friendly styling.
 */

import React, { useId, useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { Play, AlertTriangle, Info } from 'lucide-react';
import { RecruiterLeavesParams } from '../../../../types/scenarioTypes';
import { Radio } from '../../../../../components/ui/toggles';
import { Button, Field, FIELD_LABEL, Input, Select } from '../../../common/controls';
import { useMask } from '../../../../contexts/DataMaskingContext';
import { NA } from '../../format';
import { calendarDays } from '../../../../../shared/calendarDays';
import { PERSON_LINE_ATTR, usePersonLine } from '../../common/personLine';

export interface ScenarioRecruiterOption {
  recruiter_id: string;
  /** Real name — masked here by useMask, exactly like every other V2 tab. */
  name: string;
  /** Modelled weekly hours from the lifecycle workload model. */
  demand_hours: number;
  /** null when the workload model measured no load for them. */
  utilization: number | null;
  open_req_count: number;
}

interface RecruiterLeavesFormV2Props {
  recruiters: ScenarioRecruiterOption[];
  defaultRecruiterId?: string;
  onSubmit: (params: RecruiterLeavesParams) => void;
  isRunning: boolean;
}

/**
 * Utilization line for one recruiter. An unmeasured utilization reads "–" with
 * the reason — never "0% utilized", which said "idle" about people who simply
 * carry no open req.
 */
function utilizationHint(recruiter: ScenarioRecruiterOption): string {
  const reqs = `${recruiter.open_req_count} open ${recruiter.open_req_count === 1 ? 'req' : 'reqs'}`;
  if (recruiter.utilization === null) {
    return recruiter.open_req_count > 0
      ? `${reqs} · workload not modelled`
      : `${NA} utilization not measured (no open reqs)`;
  }
  return `${(recruiter.utilization * 100).toFixed(1)}% utilized | ${reqs}`;
}

const REASSIGNMENT_STRATEGIES: Array<{
  value: 'OPTIMIZE_FIT' | 'BALANCE_LOAD' | 'MANUAL';
  label: string;
  description: string;
}> = [
  {
    value: 'OPTIMIZE_FIT',
    label: 'Optimize for fit',
    description: 'Assign reqs to recruiters with best historical fit scores',
  },
  {
    value: 'BALANCE_LOAD',
    label: 'Balance load',
    description: 'Distribute evenly based on current utilization',
  },
  // MANUAL is intentionally absent: the engine supports it, but there is no
  // per-req assignment UI, so picking it silently ran Balance Load instead.
];

export function RecruiterLeavesFormV2({
  recruiters,
  defaultRecruiterId,
  onSubmit,
  isRunning,
}: RecruiterLeavesFormV2Props) {
  const [recruiterId, setRecruiterId] = useState(defaultRecruiterId || '');
  const [departureDate, setDepartureDate] = useState(() => {
    const date = new Date();
    date.setDate(date.getDate() + 14); // Default 14 days from now
    return format(date, 'yyyy-MM-dd');
  });
  const [reassignmentStrategy, setReassignmentStrategy] = useState<
    'OPTIMIZE_FIT' | 'BALANCE_LOAD' | 'MANUAL'
  >('OPTIMIZE_FIT');

  const fieldId = useId();
  const recruiterSelectId = `${fieldId}-recruiter`;
  const recruiterLabelId = `${fieldId}-recruiter-label`;
  const departureDateId = `${fieldId}-departure-date`;
  const strategyLabelId = `${fieldId}-strategy-label`;

  const { mask } = useMask();
  const selectedRecruiter = recruiters.find((r) => r.recruiter_id === recruiterId);
  const selectedLine = usePersonLine(selectedRecruiter?.recruiter_id);
  const recruiterOptions = useMemo(
    () =>
      recruiters.map((r) => ({
        value: r.recruiter_id,
        label: mask(r.name),
        hint: utilizationHint(r),
      })),
    [recruiters, mask]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    if (!recruiterId || !Number.isFinite(daysUntilDeparture) || daysUntilDeparture <= 0 || isRunning) return;

    const params: RecruiterLeavesParams = {
      recruiter_id: recruiterId,
      departure_date: parseISO(departureDate),
      reassignment_strategy: reassignmentStrategy,
    };

    onSubmit(params);
  };

  // Calculate days until departure
  const daysUntilDeparture = departureDate
    ? calendarDays(parseISO(departureDate), new Date())
    : 0;

  // Why Run scenario is off (never while a run is in flight).
  const runBlockedReason = isRunning
    ? null
    : !recruiterId
      ? 'Pick a departing recruiter to run.'
      : !Number.isFinite(daysUntilDeparture) || daysUntilDeparture <= 0
        ? 'Pick a departure date after today.'
        : null;

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Recruiter Selection */}
        <Field
          label={<span id={recruiterLabelId}>Departing recruiter</span>}
          htmlFor={recruiters.length === 0 ? undefined : recruiterSelectId}
          hint={
            selectedRecruiter
              ? selectedRecruiter.utilization === null
                ? selectedRecruiter.open_req_count > 0
                  ? `Current workload: ${selectedRecruiter.open_req_count} open ${
                      selectedRecruiter.open_req_count === 1 ? 'req' : 'reqs'
                    } · workload not modelled`
                  : `Current workload: ${NA} (no open reqs)`
                : `Current workload: ${selectedRecruiter.demand_hours.toFixed(1)} hours/week`
              // Who the list is: the Capacity roster (scenarioContextBuilder).
              : recruiters.length > 0
                ? `${recruiters.length.toLocaleString()} active recruiters who own an open req, as Capacity counts them`
                : undefined
          }
        >
          {recruiters.length === 0 ? (
            <p className="text-sm text-muted-foreground mb-0 min-h-[44px] flex items-center">
              No active recruiter owns an open requisition in this dataset.
            </p>
          ) : (
            <Select
              id={recruiterSelectId}
              labelledBy={recruiterLabelId}
              value={recruiterId}
              onChange={setRecruiterId}
              options={recruiterOptions}
              placeholder="Select recruiter..."
            />
          )}
        </Field>

        {/* Departure Date */}
        <Field
          label="Departure date"
          htmlFor={departureDateId}
          hint={
            daysUntilDeparture > 0
              ? `${daysUntilDeparture.toLocaleString()} days from now`
              : 'Select a future date'
          }
        >
          <Input
            id={departureDateId}
            type="date"
            value={departureDate}
            onChange={(e) => setDepartureDate(e.target.value)}
            min={format(new Date(), 'yyyy-MM-dd')}
            required
          />
        </Field>
      </div>

      {/* Reassignment Strategy */}
      <div>
        <span id={strategyLabelId} className={`${FIELD_LABEL} mb-2`}>
          Reassignment strategy
        </span>
        <div className="space-y-2" role="radiogroup" aria-labelledby={strategyLabelId}>
          {REASSIGNMENT_STRATEGIES.map((strategy) => (
            <div
              key={strategy.value}
              className={`p-3 rounded-lg border cursor-pointer transition-colors ${
                reassignmentStrategy === strategy.value
                  ? 'border-accent bg-accent/10'
                  : 'border-border bg-muted/30 hover:bg-muted/50'
              }`}
              onClick={() => setReassignmentStrategy(strategy.value)}
            >
              <div className="flex items-center gap-3">
                <Radio
                  checked={reassignmentStrategy === strategy.value}
                  onChange={() => setReassignmentStrategy(strategy.value)}
                  name="strategy"
                  aria-label={strategy.label}
                />
                <div>
                  <strong className="text-foreground">{strategy.label}</strong>
                  <p className="mb-0 text-muted-foreground text-sm">{strategy.description}</p>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Warning for short timeline */}
      {daysUntilDeparture > 0 && daysUntilDeparture < 7 && (
        <div className="p-3 rounded-lg bg-warning/10 text-warning flex items-start">
          <AlertTriangle size={16} className="mr-2 mt-0.5 shrink-0" />
          <div>
            <strong>Short timeline:</strong> Only {daysUntilDeparture.toLocaleString()} days until
            departure.
            Consider extending the date for smoother knowledge transfer.
          </div>
        </div>
      )}

      {/* Selected recruiter preview */}
      {selectedRecruiter && (
        <div className="p-3 rounded-lg bg-primary/10 text-primary flex items-start">
          <Info size={16} className="mr-2 mt-0.5 shrink-0" />
          <div>
            <strong>Impact preview:</strong> {selectedLine[PERSON_LINE_ATTR] ? <span {...selectedLine}>{mask(selectedRecruiter.name)}</span> : mask(selectedRecruiter.name)}&apos;s{' '}
            {selectedRecruiter.open_req_count.toLocaleString()} open{' '}
            {selectedRecruiter.open_req_count === 1 ? 'req' : 'reqs'}
            {selectedRecruiter.utilization !== null
              ? ` (${selectedRecruiter.demand_hours.toFixed(1)} hours/week)`
              : ''}{' '}
            will be redistributed among {(recruiters.length - 1).toLocaleString()} remaining
            recruiters.
          </div>
        </div>
      )}

      <div className="pt-2 flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
        <Button
          type="submit"
          variant="primary"
          icon={Play}
          loading={isRunning}
          fullWidthOnMobile
          disabled={isRunning || !recruiterId || !Number.isFinite(daysUntilDeparture) || daysUntilDeparture <= 0}
          aria-describedby={runBlockedReason ? 'recruiter-leaves-run-reason' : undefined}
        >
          {isRunning ? 'Running…' : 'Run scenario'}
        </Button>
        {/* Why Run is off, beside it, only while it is off. */}
        {runBlockedReason && (
          <p id="recruiter-leaves-run-reason" className="text-xs text-muted-foreground">{runBlockedReason}</p>
        )}
      </div>
    </form>
  );
}

export default RecruiterLeavesFormV2;
