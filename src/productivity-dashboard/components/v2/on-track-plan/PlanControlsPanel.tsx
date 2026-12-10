import React, { useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import { LabelTitle, TinyLabel } from '../HeadingsV2';
import type { PlanOverrides } from '../../../types/onTrackPlanTypes';
import { ON_TRACK_PLAN_CONSTANTS, STAGE_KEY_MAP, toUTCDateOnly } from '../../../types/onTrackPlanTypes';
import type { User } from '../../../types/entities';
import { UserRole } from '../../../types/entities';
import { makeActionableRecruiterFilter } from '../../../services/enrichment/selectors';
import { useMask } from '../../../contexts/DataMaskingContext';
import type { CohortBenchmark } from '../../../types/forecastingTypes';
import { NA } from '../format';
import { Badge, Button, Field, Input, Select, Slider, FIELD_LABEL } from '../../common/controls';

const OVERRIDE_STAGES = ['Screen', 'HM Screen', 'Onsite', 'Offer'] as const;
const DAY_MIN = 0;
const DAY_MAX = 365;
const SLIDER_STEP_MS = 7 * 86400000; // 7-day step

interface PlanControlsPanelProps {
  overrides: PlanOverrides;
  onOverridesChange: (overrides: PlanOverrides) => void;
  currentTargetDate: Date | null;
  currentRecruiterId: string;
  users: User[];
  computedBenchmark: CohortBenchmark | null;
}

function dateToInputValue(d: Date | null | undefined): string {
  if (!d) return '';
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseInputDate(value: string): Date | null {
  if (!value) return null;
  const [y, m, d] = value.split('-').map(Number);
  if (!y || !m || !d) return null;
  return toUTCDateOnly(new Date(Date.UTC(y, m - 1, d)));
}

export function PlanControlsPanel({
  overrides,
  onOverridesChange,
  currentTargetDate,
  currentRecruiterId,
  users,
  computedBenchmark,
}: PlanControlsPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const stageFieldId = useId();
  const panelId = `${stageFieldId}-panel`;

  const hasOverrides =
    overrides.targetStartDate !== undefined ||
    overrides.recruiterId !== undefined ||
    Boolean(overrides.conversionRateOverrides && Object.keys(overrides.conversionRateOverrides).length > 0) ||
    Boolean(overrides.stageDurationOverrides && Object.keys(overrides.stageDurationOverrides).length > 0);

  const effectiveTargetDate = overrides.targetStartDate !== undefined
    ? overrides.targetStartDate
    : currentTargetDate;

  const effectiveRecruiterId = overrides.recruiterId !== undefined
    ? overrides.recruiterId
    : currentRecruiterId;

  const handleDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const parsed = parseInputDate(e.target.value);
    if (e.target.value === '' && currentTargetDate === null) {
      // No change — clearing an already-null date
      const { targetStartDate: _, ...rest } = overrides;
      onOverridesChange(rest);
    } else if (parsed && currentTargetDate && parsed.getTime() === currentTargetDate.getTime()) {
      // Reset to original — remove override
      const { targetStartDate: _, ...rest } = overrides;
      onOverridesChange(rest);
    } else {
      onOverridesChange({ ...overrides, targetStartDate: parsed });
    }
  };

  const handleRecruiterChange = (val: string) => {
    if (val === currentRecruiterId) {
      // Reset to original — remove override
      const { recruiterId: _, ...rest } = overrides;
      onOverridesChange(rest);
    } else {
      onOverridesChange({ ...overrides, recruiterId: val });
    }
  };

  const handleSliderChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const ms = Number(e.target.value);
    const sliderDate = toUTCDateOnly(new Date(ms));
    if (currentTargetDate && sliderDate.getTime() === currentTargetDate.getTime()) {
      const { targetStartDate: _, ...rest } = overrides;
      onOverridesChange(rest);
    } else {
      onOverridesChange({ ...overrides, targetStartDate: sliderDate });
    }
  };

  // Slider range: today to today + 365 days
  const sliderBounds = useMemo(() => {
    const today = toUTCDateOnly(new Date()).getTime();
    return { min: today, max: today + 365 * 86400000 };
  }, []);

  // People lists drop departed and placeholder users (the app's one rule),
  // and every name follows the masking toggle. The req's current recruiter
  // stays listed even if departed: the field shows who owns the req now, and
  // without the row it would read "Unassigned".
  const { mask } = useMask();
  const recruiterOptions = useMemo(() => {
    const actionable = makeActionableRecruiterFilter(users);
    return users
      .filter(u => (u.role === UserRole.Recruiter || u.role === UserRole.Sourcer)
        && (actionable(u.user_id) || u.user_id === currentRecruiterId))
      .map(u => ({ value: u.user_id, label: u.name ? mask(u.name, 'name') : mask(u.user_id, 'id') }));
  }, [users, mask, currentRecruiterId]);

  const handleReset = () => {
    onOverridesChange({});
  };

  const handleConversionOverride = (stageKey: string, value: string) => {
    const next = { ...(overrides.conversionRateOverrides ?? {}) };
    if (value === '') {
      delete next[stageKey];
    } else {
      const pct = Number(value);
      if (Number.isFinite(pct)) {
        next[stageKey] = Math.min(1, Math.max(ON_TRACK_PLAN_CONSTANTS.MIN_CONVERSION_RATE, pct / 100));
      }
    }
    onOverridesChange({
      ...overrides,
      conversionRateOverrides: Object.keys(next).length > 0 ? next : undefined,
    });
  };

  const handleDurationOverride = (
    stageKey: string,
    field: 'medianDays' | 'p75Days',
    value: string
  ) => {
    const next = { ...(overrides.stageDurationOverrides ?? {}) };
    const current = { ...(next[stageKey] ?? {}) };

    if (value === '') {
      delete current[field];
    } else {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) {
        current[field] = Math.min(DAY_MAX, Math.max(DAY_MIN, Math.round(parsed)));
      }
    }

    if (current.medianDays === undefined && current.p75Days === undefined) {
      delete next[stageKey];
    } else {
      next[stageKey] = current;
    }

    onOverridesChange({
      ...overrides,
      stageDurationOverrides: Object.keys(next).length > 0 ? next : undefined,
    });
  };

  const getStageDuration = (stageKey: string) => computedBenchmark?.stageDurations.find(s => s.stage === stageKey);

  return (
    <div className="glass-panel p-4">
      <Button
        variant="ghost"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        aria-controls={panelId}
        className="w-full justify-between px-0"
      >
        <span className="flex items-center gap-2">
          <LabelTitle>Adjust assumptions</LabelTitle>
          {hasOverrides && !expanded && (
            <Badge tone="warning">Overrides active</Badge>
          )}
        </span>
        {expanded
          ? <ChevronUp className="w-4 h-4 text-muted-foreground" />
          : <ChevronDown className="w-4 h-4 text-muted-foreground" />
        }
      </Button>

      {expanded && (
        <div id={panelId} className="mt-3 space-y-3">
          <div className="flex flex-col md:flex-row gap-4">
            {/* Target Start Date */}
            <div className="flex-1">
              <Field label="Target Start Date" htmlFor="otp-target-date">
                <Input
                  id="otp-target-date"
                  type="date"
                  value={dateToInputValue(effectiveTargetDate)}
                  onChange={handleDateChange}
                />
              </Field>
              {overrides.targetStartDate !== undefined && (
                <p className="text-xs text-warning mt-1">Override active</p>
              )}
              {effectiveTargetDate && (
                <div className="mt-2">
                  <div className="flex items-center gap-3">
                    <Slider
                      min={sliderBounds.min}
                      max={sliderBounds.max}
                      step={SLIDER_STEP_MS}
                      value={effectiveTargetDate.getTime()}
                      onChange={handleSliderChange}
                      className="flex-1 min-w-0"
                      aria-label="Target start date slider"
                      aria-valuetext={dateToInputValue(effectiveTargetDate)}
                    />
                    <span className="text-sm tabular-nums text-muted-foreground w-24 text-right shrink-0">
                      {dateToInputValue(effectiveTargetDate)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Recruiter */}
            <div className="flex-1">
              {/* Select's trigger is a button, so its name comes from
                  `labelledBy` — a <label for> would not reach it. */}
              <label
                id="otp-recruiter-label"
                htmlFor="otp-recruiter"
                className={`${FIELD_LABEL} mb-1.5`}
              >
                Assigned Recruiter
              </label>
              <Select
                id="otp-recruiter"
                value={effectiveRecruiterId}
                onChange={handleRecruiterChange}
                options={recruiterOptions}
                placeholder="Unassigned"
                labelledBy="otp-recruiter-label"
                allowEmpty
              />
              {overrides.recruiterId !== undefined && (
                <p className="text-xs text-warning mt-1">Override active</p>
              )}
            </div>
          </div>

          {/* Stage overrides */}
          <div className="pt-2 border-t border-border/50">
            <TinyLabel className="mb-2">Assumption overrides</TinyLabel>
            <div className="space-y-2">
              {OVERRIDE_STAGES.map((label) => {
                const stageKey = STAGE_KEY_MAP[label];
                const baseRate = computedBenchmark?.stageConversionRates?.[stageKey];
                const baseDuration = getStageDuration(stageKey);
                const conversionOverride = overrides.conversionRateOverrides?.[stageKey];
                const durationOverride = overrides.stageDurationOverrides?.[stageKey];
                const stageNameId = `${stageFieldId}-${stageKey}-name`;
                const convInputId = `${stageFieldId}-${stageKey}-conv`;
                const p50InputId = `${stageFieldId}-${stageKey}-p50`;
                const p75InputId = `${stageFieldId}-${stageKey}-p75`;

                return (
                  // One row per stage on a phone too: the stage name above its
                  // three fields side by side, not twelve fields in a column.
                  <div
                    key={stageKey}
                    className="grid grid-cols-3 md:grid-cols-[120px_1fr_1fr_1fr] gap-2 items-center"
                  >
                    <span id={stageNameId} className="col-span-3 md:col-span-1 text-sm font-medium">{label}</span>

                    <div>
                      <label
                        htmlFor={convInputId}
                        id={`${convInputId}-label`}
                        className={`${FIELD_LABEL} mb-1`}
                      >
                        Conv %
                      </label>
                      <Input
                        id={convInputId}
                        aria-labelledby={`${stageNameId} ${convInputId}-label`}
                        type="number"
                        min={1}
                        max={100}
                        step={1}
                        value={conversionOverride !== undefined ? Math.round(conversionOverride * 100) : ''}
                        onChange={(e) => handleConversionOverride(stageKey, e.target.value)}
                        placeholder={baseRate !== undefined ? `${Math.round(baseRate * 100)}` : NA}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={p50InputId}
                        id={`${p50InputId}-label`}
                        className={`${FIELD_LABEL} mb-1`}
                      >
                        P50 Days
                      </label>
                      <Input
                        id={p50InputId}
                        aria-labelledby={`${stageNameId} ${p50InputId}-label`}
                        type="number"
                        min={DAY_MIN}
                        max={DAY_MAX}
                        step={1}
                        value={durationOverride?.medianDays ?? ''}
                        onChange={(e) => handleDurationOverride(stageKey, 'medianDays', e.target.value)}
                        placeholder={baseDuration && baseDuration.medianDays !== null ? `${Math.round(baseDuration.medianDays)}` : NA}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor={p75InputId}
                        id={`${p75InputId}-label`}
                        className={`${FIELD_LABEL} mb-1`}
                      >
                        P75 Days
                      </label>
                      <Input
                        id={p75InputId}
                        aria-labelledby={`${stageNameId} ${p75InputId}-label`}
                        type="number"
                        min={DAY_MIN}
                        max={DAY_MAX}
                        step={1}
                        value={durationOverride?.p75Days ?? ''}
                        onChange={(e) => handleDurationOverride(stageKey, 'p75Days', e.target.value)}
                        placeholder={baseDuration && baseDuration.p75Days !== null ? `${Math.round(baseDuration.p75Days)}` : NA}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Reset button */}
          {hasOverrides && (
            <div className="flex justify-end">
              <Button variant="ghost" icon={RotateCcw} onClick={handleReset}>
                Reset all
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
