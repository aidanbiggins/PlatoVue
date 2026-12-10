/**
 * SpinUpTeamFormV2
 *
 * Parameter form for the Spin Up Team scenario.
 * V2 version using Tailwind tokens and mobile-friendly styling.
 */

import React, { useId, useState } from 'react';
import { Play } from 'lucide-react';
import { SpinUpTeamParams } from '../../../../types/scenarioTypes';
import { Button, Field, FIELD_LABEL, Input, Select, SelectPopover } from '../../../common/controls';
import { useMask } from '../../../../contexts/DataMaskingContext';
import type { ScopeOption } from './HiringFreezeFormV2';

interface SpinUpTeamFormV2Props {
  recruiters: Array<{ recruiter_id: string; name: string }>;
  hiringManagers: Array<{ hm_id: string; name: string }>;
  /**
   * Functions on this dataset's requisitions (req.function): the field time
   * to fill is matched on, and the one Hiring blueprint's Function lists.
   */
  functions: ScopeOption[];
  /** Levels that exist on this dataset's requisitions. */
  levels: ScopeOption[];
  /** From a link (Hiring blueprint's "Model a team of these"); shows and runs only while the list holds it. */
  defaultFunction?: string;
  defaultLevel?: string;
  onSubmit: (params: SpinUpTeamParams) => void;
  isRunning: boolean;
}

const LOCATION_TYPES: Array<'Remote' | 'Hybrid' | 'Onsite'> = ['Remote', 'Hybrid', 'Onsite'];

/** Whether a value can be used: on the list, or typed when the data has no list. */
function onList(options: ScopeOption[], value: string): boolean {
  return options.length === 0 || options.some((o) => o.value === value);
}

export function SpinUpTeamFormV2({
  recruiters,
  hiringManagers,
  functions,
  levels,
  defaultFunction,
  defaultLevel,
  onSubmit,
  isRunning,
}: SpinUpTeamFormV2Props) {
  const { mask } = useMask();
  const [headcount, setHeadcount] = useState('5');
  // Defaults come from the dataset, never from a hard-coded role list: a
  // pre-set "Engineering / L4" matched nothing on tenants that use other names.
  // A function from a link with no level ("any level" on Hiring blueprint)
  // leaves the level to pick rather than taking the first one.
  const [roleFunction, setRoleFunction] = useState(defaultFunction || functions[0]?.value || '');
  const [level, setLevel] = useState(defaultLevel || (defaultFunction ? '' : levels[0]?.value || ''));
  // What runs is what the field shows: a value the list does not hold (from a
  // link, or dropped from the data since it was picked) leaves the field
  // empty and says so under it, so it never runs out of sight.
  const functionValue = onList(functions, roleFunction) ? roleFunction : '';
  const levelValue = onList(levels, level) ? level : '';
  const missingFunction = roleFunction && !functionValue ? roleFunction : null;
  const missingLevel = level && !levelValue ? level : null;
  const [locationType, setLocationType] = useState<'Remote' | 'Hybrid' | 'Onsite'>('Hybrid');
  const [targetDays, setTargetDays] = useState('60');
  const [hiringManagerId, setHiringManagerId] = useState<string>('');
  const [assignedRecruiterIds, setAssignedRecruiterIds] = useState<string[]>([]);
  const validHeadcount = Number.isInteger(Number(headcount)) && Number(headcount) >= 1 && Number(headcount) <= 20;
  const validTargetDays = Number.isInteger(Number(targetDays)) && Number(targetDays) >= 30 && Number(targetDays) <= 180;
  // A range error waits until the user leaves the field (or tries to run):
  // "3" on the way to "36" is not a mistake.
  const [checked, setChecked] = useState({ headcount: false, targetDays: false });

  const fieldId = useId();
  const headcountId = `${fieldId}-headcount`;
  const targetDaysId = `${fieldId}-target-days`;
  const functionId = `${fieldId}-function`;
  const levelId = `${fieldId}-level`;
  const locationTypeId = `${fieldId}-location-type`;
  const hiringManagerFieldId = `${fieldId}-hiring-manager`;
  const recruitersLabelId = `${fieldId}-recruiters-label`;
  const functionLabelId = `${fieldId}-function-label`;
  const levelLabelId = `${fieldId}-level-label`;
  const locationTypeLabelId = `${fieldId}-location-type-label`;
  const hiringManagerLabelId = `${fieldId}-hiring-manager-label`;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setChecked({ headcount: true, targetDays: true });
    if (!validHeadcount || !validTargetDays || !functionValue.trim() || !levelValue.trim() || isRunning) return;

    const params: SpinUpTeamParams = {
      headcount: Number(headcount),
      role_profile: {
        function: functionValue,
        level: levelValue,
        location_type: locationType,
      },
      target_days: Number(targetDays),
      ...(hiringManagerId && { hiring_manager_id: hiringManagerId }),
      ...(assignedRecruiterIds.length > 0 && { assigned_recruiter_ids: assignedRecruiterIds }),
    };

    onSubmit(params);
  };

  // Why Run scenario is off (never while a run is in flight), in the
  // recruiter-leaves form's wording.
  const runBlockedReason = isRunning
    ? null
    : !validHeadcount
      ? 'Enter a team size from 1 to 20 to run.'
      : !validTargetDays
        ? 'Enter a timeline from 30 to 180 days to run.'
        : !functionValue.trim()
          ? (functions.length === 0 ? 'Type a function to run.' : 'Pick a function to run.')
          : !levelValue.trim()
            ? (levels.length === 0 ? 'Type a level to run.' : 'Pick a level to run.')
            : null;

  const toggleRecruiter = (id: string) => {
    setAssignedRecruiterIds((prev) =>
      prev.includes(id) ? prev.filter((r) => r !== id) : [...prev, id]
    );
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Headcount */}
        <Field label="Team size" htmlFor={headcountId} hint="Number of hires needed (1-20)" error={validHeadcount || !checked.headcount ? undefined : 'Enter a whole number from 1 to 20.'}>
          <Input
            id={headcountId}
            type="number"
            value={headcount}
            onChange={(event) => setHeadcount(event.target.value)}
            onBlur={() => setChecked(prev => ({ ...prev, headcount: true }))}
            min={1}
            max={20}
          />
        </Field>

        {/* Target Days */}
        <Field
          label="Target timeline (days)"
          htmlFor={targetDaysId}
          hint="Days to complete hiring (30-180)"
          error={validTargetDays || !checked.targetDays ? undefined : 'Enter a whole number from 30 to 180.'}
        >
          <Input
            id={targetDaysId}
            type="number"
            value={targetDays}
            onChange={(event) => setTargetDays(event.target.value)}
            onBlur={() => setChecked(prev => ({ ...prev, targetDays: true }))}
            min={30}
            max={180}
          />
        </Field>

        {/* Function */}
        <Field
          label={<span id={functionLabelId}>Function</span>}
          htmlFor={functionId}
          hint={missingFunction ? `No req in your data has the function "${missingFunction}". Pick one from the list.` : undefined}
        >
          {functions.length === 0 ? (
            <Input
              id={functionId}
              type="text"
              value={roleFunction}
              onChange={(e) => setRoleFunction(e.target.value)}
              placeholder="No function recorded in your data"
            />
          ) : (
            <Select
              id={functionId}
              labelledBy={functionLabelId}
              value={functionValue}
              onChange={setRoleFunction}
              options={functions.map((f) => ({
                value: f.value,
                label: f.value,
                hint: `${f.openReqCount} open ${f.openReqCount === 1 ? 'req' : 'reqs'}`,
              }))}
              placeholder="Select function..."
            />
          )}
        </Field>

        {/* Level */}
        <Field
          label={<span id={levelLabelId}>Level</span>}
          htmlFor={levelId}
          hint={missingLevel ? `No req in your data has the level "${missingLevel}". Pick one from the list.` : undefined}
        >
          {levels.length === 0 ? (
            <Input
              id={levelId}
              type="text"
              value={level}
              onChange={(e) => setLevel(e.target.value)}
              placeholder="No level recorded in your data"
            />
          ) : (
            <Select
              id={levelId}
              labelledBy={levelLabelId}
              value={levelValue}
              onChange={setLevel}
              options={levels.map((l) => ({
                value: l.value,
                label: l.value,
                hint: `${l.openReqCount} open ${l.openReqCount === 1 ? 'req' : 'reqs'}`,
              }))}
              placeholder="Select level..."
            />
          )}
        </Field>

        {/* Location Type */}
        <Field label={<span id={locationTypeLabelId}>Location type</span>} htmlFor={locationTypeId}>
          <Select
            id={locationTypeId}
            labelledBy={locationTypeLabelId}
            value={locationType}
            onChange={(v) => setLocationType(v as 'Remote' | 'Hybrid' | 'Onsite')}
            options={LOCATION_TYPES.map((lt) => ({ value: lt, label: lt }))}
          />
        </Field>

        {/* Hiring Manager (optional) */}
        <Field
          label={<span id={hiringManagerLabelId}>Hiring manager (optional)</span>}
          htmlFor={hiringManagerFieldId}
        >
          <Select
            id={hiringManagerFieldId}
            labelledBy={hiringManagerLabelId}
            value={hiringManagerId}
            onChange={setHiringManagerId}
            options={hiringManagers.map((hm) => ({ value: hm.hm_id, label: mask(hm.name) }))}
            placeholder="Not specified"
            allowEmpty
          />
        </Field>
      </div>

      {/* Assigned Recruiters (optional) */}
      <div>
        <span id={recruitersLabelId} className={`${FIELD_LABEL} mb-2`}>
          Assigned recruiters (optional)
        </span>
        <div className="flex flex-wrap gap-2" role="group" aria-labelledby={recruitersLabelId}>
          <SelectPopover
            label="Recruiters"
            options={recruiters.map(recruiter => ({ value: recruiter.recruiter_id, label: mask(recruiter.name) }))}
            selectedValues={assignedRecruiterIds}
            onToggle={toggleRecruiter}
            displayValue={value => mask(recruiters.find(recruiter => recruiter.recruiter_id === value)?.name || value)}
            className="bg-muted/40"
          />
        </div>
      </div>

      <div className="pt-2 flex flex-col gap-2 md:flex-row md:items-center md:gap-3">
        <Button
          type="submit"
          variant="primary"
          icon={Play}
          loading={isRunning}
          fullWidthOnMobile
          disabled={isRunning || !functionValue.trim() || !levelValue.trim() || !validHeadcount || !validTargetDays}
          aria-describedby={runBlockedReason ? 'spin-up-team-run-reason' : undefined}
        >
          {isRunning ? 'Running…' : 'Run scenario'}
        </Button>
        {/* Why Run is off, beside it, only while it is off. */}
        {runBlockedReason && (
          <p id="spin-up-team-run-reason" className="text-xs text-muted-foreground">{runBlockedReason}</p>
        )}
      </div>
    </form>
  );
}

export default SpinUpTeamFormV2;
