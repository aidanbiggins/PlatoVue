// Filter Bar Component - V2 Design with Full Functionality

import React, { useState, useMemo, useCallback, useId } from 'react';
import { endOfDay, endOfWeek, format, isSameDay, parseISO, startOfDay, startOfWeek, subDays, subWeeks, subYears, startOfYear, differenceInDays } from 'date-fns';
import { CalendarDays, ChevronDown, Filter, Lock, SlidersHorizontal } from 'lucide-react';
import {
  MetricFilters,
  User,
  Requisition,
  Candidate,
  UserRole,
  UNSPECIFIED_FILTER_VALUE,
  UNSPECIFIED_FILTER_LABEL,
  dimensionFilterValue,
  matchesDimensionFilter,
} from '../../types';
import type { DataDateRange } from '../../types/metrics';
import { isPlaceholderRecruiterId } from '../../services/enrichment/selectors';
import { sourceChannelOf, sourceChannelOptions } from '../../services/sourceFilter';
import { useMask } from '../../contexts/DataMaskingContext';
import { lastDaysRange } from '../../../shared/presetRange';
import { useIsMobile } from '../../hooks/useIsMobile';
import { useDataWindowStart, useMemberAccess } from '../../hooks/dashboardContextObject';
import { lockedKeys } from '../../services/memberAccessService';
import { Button } from 'components/ui/button';
import { cn } from '../../../lib/utils';
import { Button as KitButton } from './controls/Button';
import { Chip } from './controls/Chip';
import { Input } from './controls/Input';
import { SelectPopover } from './controls/SelectPopover';
import { CHIP_IDLE, CHIP_SELECTED, FIELD_LABEL } from './controls/controlStyles';
import { GlassDrawer } from './overlay/GlassDrawer';


export interface FilterBarProps {
  filters: MetricFilters;
  requisitions: Requisition[];
  /** Every candidate (unfiltered), for the Source channel options and counts. */
  candidates?: Candidate[];
  users: User[];
  onChange: (filters: Partial<MetricFilters>) => void;
  dataDateRange?: DataDateRange;
  currentInventory?: boolean;
  /**
   * The page keeps its own time window (the interview calendar's week): the
   * date range row is hidden and the folded bar names the window with this.
   */
  windowLabel?: string;
  hiringManagerControl?: React.ReactNode;
  hiringManagerSummary?: string;
  hiringManagerActive?: boolean;
  reviewQueuesControl?: React.ReactNode;
  reviewQueuesIncluded?: boolean;
  onClearAll?: () => void;
  /**
   * Controlled open/closed state. Omit and the bar keeps its own — the shell
   * passes it so the mobile app bar's filter button and the bar's own header
   * drive one state, not two.
   */
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
}

/** `days`: a window back from today; -2 = this week so far; -3 = last full week (Monday to Sunday); -1 = year to date; 0 = every recorded date. */
const THIS_WEEK_DAYS = -2;
const LAST_WEEK_DAYS = -3;
const datePresets = [
  { label: 'This week', days: THIS_WEEK_DAYS },
  { label: 'Last week', days: LAST_WEEK_DAYS },
  { label: '30d', days: 30 },
  { label: '60d', days: 60 },
  { label: '90d', days: 90 },
  { label: '6mo', days: 180 },
  { label: 'YTD', days: -1 },
  { label: 'All', days: 0 },
];

/** The window a fresh dashboard opens on (defaultFilters in useDashboardContext:
 *  the last 90 days). The phone sheet's Reset goes back to it. */
const DEFAULT_PRESET = datePresets.find(p => p.label === '90d') ?? { label: '90d', days: 90 };

/** The first date the data reaches, for the "All" preset; five years back when nothing is known. */
function earliestDataDate(ddr: DataDateRange | undefined, end: Date): Date {
  const candidates = [ddr?.earliestHire, ddr?.earliestOffer].filter((d): d is Date => d instanceof Date);
  if (candidates.length === 0) return subYears(end, 5);
  return new Date(Math.min(...candidates.map(d => d.getTime())));
}

/** The previous full week, Monday to Sunday, as whole days. */
function lastWeekRange(today: Date): { start: Date; end: Date } {
  const lastWeek = subWeeks(today, 1);
  return {
    start: startOfDay(startOfWeek(lastWeek, { weekStartsOn: 1 })),
    end: endOfDay(endOfWeek(lastWeek, { weekStartsOn: 1 })),
  };
}

/** Where a preset's window ends: today, except for last week, which ended on Sunday. */
function presetEnd(preset: { days: number }, today: Date): Date {
  return preset.days === LAST_WEEK_DAYS ? lastWeekRange(today).end : today;
}

/** With an admin data window, "All" starts where the loaded data starts. */
function presetStart(preset: { days: number }, end: Date, ddr: DataDateRange | undefined, windowStart: Date | null): Date {
  if (preset.days === THIS_WEEK_DAYS) return startOfWeek(end);
  // `end` is already last week's Sunday (presetEnd), so its own week's Monday.
  if (preset.days === LAST_WEEK_DAYS) return startOfDay(startOfWeek(end, { weekStartsOn: 1 }));
  if (preset.days === -1) return startOfYear(end);
  if (preset.days === 0) return windowStart ?? earliestDataDate(ddr, end);
  // The one builder the server jobs share, so a nightly number and this screen measure the same days.
  return lastDaysRange(preset.days, end).startDate;
}

/** Check if a preset date window overlaps with the data date range */
function hasDataInWindow(start: Date, end: Date, ddr: DataDateRange): boolean {
  // Check hires overlap
  if (ddr.earliestHire && ddr.latestHire) {
    if (ddr.latestHire >= start && ddr.earliestHire <= end) return true;
  }
  // Check offers overlap
  if (ddr.earliestOffer && ddr.latestOffer) {
    if (ddr.latestOffer >= start && ddr.earliestOffer <= end) return true;
  }
  return false;
}

/** Display label for a dimension filter value (the Unspecified sentinel reads
 *  as "Unspecified", never as the raw sentinel string or "null"). */
function dimensionLabel(value: string): string {
  return value === UNSPECIFIED_FILTER_VALUE ? UNSPECIFIED_FILTER_LABEL : value;
}

/** Distinct selectable values for one requisition dimension, sorted, with the
 *  Unspecified sentinel last when any req is missing that value. */
function dimensionOptionValues(
  requisitions: Requisition[],
  getter: (r: Requisition) => string | null | undefined
): string[] {
  const values = new Set<string>();
  let hasUnspecified = false;
  for (const r of requisitions) {
    const v = dimensionFilterValue(getter(r));
    if (v === UNSPECIFIED_FILTER_VALUE) {
      hasUnspecified = true;
    } else {
      values.add(v);
    }
  }
  const sorted = Array.from(values).sort();
  if (hasUnspecified) sorted.push(UNSPECIFIED_FILTER_VALUE);
  return sorted;
}

/**
 * Display name for a person in the filter lists.
 *
 * Data cannot lie: whatever the ATS stored is what the user sees, trimmed.
 * The ids parsers and ATS pulls emit when nobody is known (`gh-recruiter-
 * unknown` and friends) read "Unassigned". This used to hash any lowercase or
 * underscored value into a fabricated "Sarah Chen"-style name, so a leader
 * filtering by recruiter was picking from invented people.
 */
export function formatDisplayName(value: string | null | undefined): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed || isPlaceholderRecruiterId(trimmed)) return 'Unassigned';
  return trimmed;
}

/**
 * The filter bar names real recruiters and hiring managers, so it obeys data
 * masking like every other surface that prints a person. "Unassigned" is not a
 * person, so it is never pseudonymised.
 */
function maskPerson(mask: (value: string, type?: 'name' | 'email' | 'id') => string, display: string): string {
  return display === 'Unassigned' ? display : mask(display, 'name');
}

/** What an option's count counts: requisitions, or for Source, candidates. */
const REQ_UNIT = { one: 'req', other: 'reqs' };
const CANDIDATE_UNIT = { one: 'candidate', other: 'candidates' };

/** One dimension's multi-select. A thin adapter over the shared
 *  `SelectPopover`: it owns only the ordering rule (options with matches
 *  first, Unspecified last, alphabetical within each group) and the
 *  `field` → `onToggle` wiring. Declared at module scope so its identity is
 *  stable across FilterBar renders (a nested definition remounts on every
 *  render and would reset `open`, closing the popover after each pick). */
/** The master filters an admin locked for this member: no picker, and their chips cannot be removed. */
function useLockedFilterKeys(): ReadonlySet<string> {
  const lock = useMemberAccess()?.lockedFilters;
  return useMemo(() => new Set<string>(lockedKeys(lock)), [lock]);
}

function FilterDropdown({
  label,
  field,
  options,
  selectedValues,
  countsMap,
  onToggle,
  displayFn = (v: string) => v
}: {
  label: string;
  field: keyof MetricFilters;
  options: Array<{ value: string; label: string }>;
  selectedValues: string[];
  countsMap: Map<string, number>;
  onToggle: (field: keyof MetricFilters, value: string) => void;
  displayFn?: (value: string) => string;
}) {
  const lockedFields = useLockedFilterKeys();
  const ordered = useMemo(
    () =>
      [...options]
        .sort((a, b) => {
          const countA = countsMap.get(a.value) || 0;
          const countB = countsMap.get(b.value) || 0;
          // Items with matches first, then zeros
          if (countA > 0 && countB === 0) return -1;
          if (countA === 0 && countB > 0) return 1;
          // Unspecified is a real cohort but never the headline one — pin it last
          if (a.value === UNSPECIFIED_FILTER_VALUE) return 1;
          if (b.value === UNSPECIFIED_FILTER_VALUE) return -1;
          // Within each group, sort alphabetically
          return a.label.localeCompare(b.label);
        })
        .map((option) => ({ ...option, count: countsMap.get(option.value) || 0 })),
    [options, countsMap]
  );

  const handleToggle = useCallback(
    (value: string) => onToggle(field, value),
    [field, onToggle]
  );

  // Set by an admin for this member: not theirs to change.
  if (lockedFields.has(field)) return null;
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted-foreground">
        {label}
      </span>
      {/* The label above names the list, so the trigger says only "All". */}
      <SelectPopover
        label={label}
        emptyText="All"
        options={ordered}
        selectedValues={selectedValues}
        onToggle={handleToggle}
        displayValue={displayFn}
        countUnit={field === 'sources' ? CANDIDATE_UNIT : REQ_UNIT}
      />
    </div>
  );
}

export function FilterBar({
  filters,
  requisitions,
  users,
  onChange,
  dataDateRange,
  currentInventory = false,
  windowLabel,
  hiringManagerControl,
  hiringManagerSummary,
  hiringManagerActive,
  reviewQueuesControl,
  reviewQueuesIncluded,
  onClearAll,
  expanded,
  onExpandedChange,
  candidates,
}: FilterBarProps) {
  const lockedFields = useLockedFilterKeys();
  const { mask } = useMask();
  const isMobile = useIsMobile();
  // The master range never starts before the admin data window (the provider
  // moves it there); the start date picker and "All" say so too.
  const windowStart = useDataWindowStart();
  const [internalExpanded, setInternalExpanded] = useState(false);
  const isExpanded = expanded ?? internalExpanded;
  // The unfolded panel's id, for the Filters toggle's aria-controls.
  const panelId = useId();
  const setIsExpanded = useCallback(
    (next: boolean) => {
      if (onExpandedChange) onExpandedChange(next);
      else setInternalExpanded(next);
    },
    [onExpandedChange]
  );
  // Read from the range itself, so a range set elsewhere (a page that keeps
  // its own, an address) names its preset too.
  const selectedPreset = useMemo<string | null>(() => {
    const { startDate, endDate } = filters.dateRange;
    if (isSameDay(startDate, startOfWeek(endDate)) && isSameDay(endDate, new Date())) return 'This week';
    const lastWeek = lastWeekRange(new Date());
    if (isSameDay(startDate, lastWeek.start) && isSameDay(endDate, lastWeek.end)) return 'Last week';
    if (isSameDay(startDate, startOfYear(endDate))) return 'YTD';
    const daysDiff = differenceInDays(endDate, startDate);
    const preset = datePresets.find(p => p.days > 0 && Math.abs(p.days - daysDiff) <= 2);
    if (preset) return preset.label;
    // A range from the start of the data window is "All".
    if (windowStart && startDate <= windowStart) return 'All';
    // A window that starts at or before the first recorded date is "All".
    if (dataDateRange && startDate <= earliestDataDate(dataDateRange, endDate)) return 'All';
    return null;
  }, [filters.dateRange, windowStart, dataDateRange]);

  // All possible values (for showing all options). Reqs with no value on a
  // dimension collapse onto the Unspecified sentinel rather than the string
  // "null" (which is what a leader used to see in the Function list) or being
  // dropped from the list entirely, which hid those reqs from every selection.
  const allFunctions = useMemo(
    () => dimensionOptionValues(requisitions, r => (r.function as string | null)),
    [requisitions]
  );
  const allBusinessUnits = useMemo(
    () => dimensionOptionValues(requisitions, r => r.business_unit),
    [requisitions]
  );
  // Source is a candidate attribute: the channel each person came through.
  const allSources = useMemo(() => sourceChannelOptions(candidates ?? []).map(o => o.value), [candidates]);
  const allCostCenters = useMemo(
    () => dimensionOptionValues(requisitions, r => r.cost_center ?? null),
    [requisitions]
  );
  const allJobFamilies = useMemo(
    () => dimensionOptionValues(requisitions, r => r.job_family),
    [requisitions]
  );
  const allLevels = useMemo(
    () => dimensionOptionValues(requisitions, r => r.level),
    [requisitions]
  );
  const allRegions = useMemo(
    () => dimensionOptionValues(requisitions, r => r.location_region),
    [requisitions]
  );

  // Get recruiters from users table, with fallback to extracting from requisitions
  const recruiters = useMemo(() => {
    const fromUsers = users.filter(u => u.role === 'Recruiter');
    if (fromUsers.length > 0) {
      // Ensure names are formatted properly even if coming from users table
      return fromUsers.map(u => ({
        ...u,
        name: maskPerson(mask, formatDisplayName(u.name || u.user_id))
      }));
    }

    const recruiterMap = new Map<string, User>();
    requisitions.forEach(r => {
      if (r.recruiter_id && !recruiterMap.has(r.recruiter_id)) {
        recruiterMap.set(r.recruiter_id, {
          user_id: r.recruiter_id,
          name: maskPerson(mask, formatDisplayName(r.recruiter_id)),
          role: UserRole.Recruiter,
          team: null,
          manager_user_id: null,
          email: null
        });
      }
    });
    return Array.from(recruiterMap.values());
  }, [users, requisitions, mask]);

  // Get hiring managers from users table, with fallback to extracting from requisitions
  const hiringManagers = useMemo(() => {
    const fromUsers = users.filter(u => u.role === 'HiringManager');
    if (fromUsers.length > 0) {
      // Ensure names are formatted properly even if coming from users table
      return fromUsers.map(u => ({
        ...u,
        name: maskPerson(mask, formatDisplayName(u.name || u.user_id))
      }));
    }

    const hmMap = new Map<string, User>();
    requisitions.forEach(r => {
      if (r.hiring_manager_id && !hmMap.has(r.hiring_manager_id)) {
        hmMap.set(r.hiring_manager_id, {
          user_id: r.hiring_manager_id,
          name: maskPerson(mask, formatDisplayName(r.hiring_manager_id)),
          role: UserRole.HiringManager,
          team: null,
          manager_user_id: null,
          email: null
        });
      }
    });
    return Array.from(hmMap.values());
  }, [users, requisitions, mask]);

  // Compute available options with counts based on current filter selections
  const optionCounts = useMemo(() => {
    const getFilteredReqs = (excludeField: string) => {
      return requisitions.filter(r => {
        if (excludeField !== 'recruiterIds' && filters.recruiterIds?.length) {
          if (!filters.recruiterIds.includes(r.recruiter_id || '')) return false;
        }
        if (excludeField !== 'functions' && !matchesDimensionFilter(r.function as string | null, filters.functions)) {
          return false;
        }
        if (excludeField !== 'businessUnits' && !matchesDimensionFilter(r.business_unit, filters.businessUnits)) {
          return false;
        }
        if (excludeField !== 'costCenters' && !matchesDimensionFilter(r.cost_center ?? null, filters.costCenters)) {
          return false;
        }
        if (excludeField !== 'jobFamilies' && !matchesDimensionFilter(r.job_family, filters.jobFamilies)) {
          return false;
        }
        if (excludeField !== 'levels' && !matchesDimensionFilter(r.level, filters.levels)) {
          return false;
        }
        if (excludeField !== 'regions' && !matchesDimensionFilter(r.location_region, filters.regions)) {
          return false;
        }
        if (excludeField !== 'hiringManagerIds' && filters.hiringManagerIds?.length) {
          if (!filters.hiringManagerIds.includes(r.hiring_manager_id || '')) return false;
        }
        return true;
      });
    };

    /** Counts by raw id — used for people dimensions, where a blank id is not
     *  a selectable option. */
    const countByField = <T extends string | undefined | null>(reqs: Requisition[], getter: (r: Requisition) => T): Map<string, number> => {
      const counts = new Map<string, number>();
      for (const r of reqs) {
        const val = getter(r);
        if (val) {
          counts.set(val, (counts.get(val) || 0) + 1);
        }
      }
      return counts;
    };

    /** Counts by dimension value, with missing values counted under the
     *  Unspecified sentinel so its option shows a real number. */
    const countByDimension = (reqs: Requisition[], getter: (r: Requisition) => string | null | undefined): Map<string, number> => {
      const counts = new Map<string, number>();
      for (const r of reqs) {
        const val = dimensionFilterValue(getter(r));
        counts.set(val, (counts.get(val) || 0) + 1);
      }
      return counts;
    };

    const recruiterReqs = getFilteredReqs('recruiterIds');
    const functionReqs = getFilteredReqs('functions');
    const businessUnitReqs = getFilteredReqs('businessUnits');
    const costCenterReqs = getFilteredReqs('costCenters');
    const jobFamilyReqs = getFilteredReqs('jobFamilies');
    const levelReqs = getFilteredReqs('levels');
    const regionReqs = getFilteredReqs('regions');
    const hmReqs = getFilteredReqs('hiringManagerIds');
    // Source counts candidates on the reqs the other filters keep.
    const sourceReqIds = new Set(getFilteredReqs('sources').map(r => r.req_id));
    const sources = new Map<string, number>();
    for (const c of candidates ?? []) {
      if (!sourceReqIds.has(c.req_id)) continue;
      const ch = sourceChannelOf(c);
      sources.set(ch, (sources.get(ch) || 0) + 1);
    }

    return {
      sources,
      recruiterIds: countByField(recruiterReqs, r => r.recruiter_id),
      functions: countByDimension(functionReqs, r => r.function as string | null),
      businessUnits: countByDimension(businessUnitReqs, r => r.business_unit),
      costCenters: countByDimension(costCenterReqs, r => r.cost_center ?? null),
      jobFamilies: countByDimension(jobFamilyReqs, r => r.job_family),
      levels: countByDimension(levelReqs, r => r.level),
      regions: countByDimension(regionReqs, r => r.location_region),
      hiringManagerIds: countByField(hmReqs, r => r.hiring_manager_id)
    };
  }, [requisitions, candidates, filters]);

  // Count active filters (excluding date range)
  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (filters.recruiterIds?.length) count += filters.recruiterIds.length;
    if (filters.functions?.length) count += filters.functions.length;
    if (filters.businessUnits?.length) count += filters.businessUnits.length;
    if (filters.costCenters?.length) count += filters.costCenters.length;
    if (filters.jobFamilies?.length) count += filters.jobFamilies.length;
    if (filters.levels?.length) count += filters.levels.length;
    if (filters.regions?.length) count += filters.regions.length;
    if (filters.sources?.length) count += filters.sources.length;
    if (hiringManagerControl) count += hiringManagerActive ? 1 : 0;
    else if (filters.hiringManagerIds?.length) count += filters.hiringManagerIds.length;
    return count + (reviewQueuesIncluded ? 1 : 0);
  }, [filters, hiringManagerControl, hiringManagerActive, reviewQueuesIncluded]);

  // Date preset handler
  const handleDatePreset = (preset: { label: string; days: number }) => {
    // End of today: a hire accepted later today falls inside the window, and
    // the window rolls forward with the day while the tab stays open.
    const end = presetEnd(preset, endOfDay(new Date()));
    const start = presetStart(preset, end, dataDateRange, windowStart);

    onChange({
      dateRange: { startDate: start, endDate: end }
    });
  };

  // Validate date is within a reasonable range (2000-2099)
  const isReasonableDate = (d: Date): boolean => {
    const year = d.getFullYear();
    return year >= 2000 && year <= 2099;
  };

  // Custom date change handler
  // A date input's value is a calendar day. new Date('2026-09-28') reads it
  // as midnight UTC, which west of Greenwich is the day before; read it as
  // the local day, from its start to its end.
  const handleStartDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newStart = startOfDay(parseISO(e.target.value));
    if (!isNaN(newStart.getTime()) && isReasonableDate(newStart)) {
      onChange({
        dateRange: { ...filters.dateRange, startDate: newStart }
      });
    }
  };

  const handleEndDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newEnd = endOfDay(parseISO(e.target.value));
    if (!isNaN(newEnd.getTime()) && isReasonableDate(newEnd)) {
      onChange({
        dateRange: { ...filters.dateRange, endDate: newEnd }
      });
    }
  };

  // Multi-select handlers
  const handleToggle = (field: keyof MetricFilters, value: string) => {
    const currentValues = (filters[field] as string[] | undefined) || [];
    const newValues = currentValues.includes(value)
      ? currentValues.filter(v => v !== value)
      : [...currentValues, value];

    onChange({ [field]: newValues.length > 0 ? newValues : undefined });
  };

  const clearFilterValue = (field: keyof MetricFilters, valueToRemove: string) => {
    const currentValues = filters[field] as string[] | undefined;
    if (currentValues) {
      const newValues = currentValues.filter(v => v !== valueToRemove);
      onChange({ [field]: newValues.length > 0 ? newValues : undefined });
    }
  };

  const clearedDimensions: Partial<MetricFilters> = {
    recruiterIds: undefined,
    functions: undefined,
    businessUnits: undefined,
    costCenters: undefined,
    jobFamilies: undefined,
    levels: undefined,
    regions: undefined,
    hiringManagerIds: undefined,
    sources: undefined,
  };

  const clearAllFilters = () => {
    if (onClearAll) { onClearAll(); return; }
    onChange(clearedDimensions);
  };

  // The phone sheet's Reset: every filter off and, where a reporting window
  // applies, the window back to the one the dashboard opens on. One change,
  // so the two never land as separate updates.
  const hasDateWindow = !currentInventory && !windowLabel;
  // Filters an admin locked for this member cannot be cleared: Clear all and
  // Reset count only the ones that can.
  // Counted the way activeFilterCount counts each dimension (the hiring
  // manager control counts as one), so the two never disagree.
  const lockedFilterCount = [...lockedFields].reduce((n, k) => {
    if (k === 'hiringManagerIds' && hiringManagerControl) return n + (hiringManagerActive ? 1 : 0);
    return n + ((filters as unknown as Record<string, string[] | undefined>)[k]?.length ?? 0);
  }, 0);
  const removableFilterCount = Math.max(0, activeFilterCount - lockedFilterCount);
  const canReset = removableFilterCount > 0 || (hasDateWindow && selectedPreset !== DEFAULT_PRESET.label);
  const resetFilters = () => {
    if (!hasDateWindow || onClearAll) {
      clearAllFilters();
      return;
    }
    const end = endOfDay(new Date());
    onChange({ ...clearedDimensions, dateRange: { startDate: presetStart(DEFAULT_PRESET, end, dataDateRange, windowStart), endDate: end } });
  };

  // ── "No data in window" banner ───────────────────────────────────
  // Shows when the selected date range has no hires or offers.
  // Clicking adjusts the date range to cover the full data span.
  const currentWindowHasData = useMemo(() => {
    if (!dataDateRange) return true; // no dataDateRange means we can't tell — don't show banner
    return hasDataInWindow(filters.dateRange.startDate, filters.dateRange.endDate, dataDateRange);
  }, [dataDateRange, filters.dateRange.startDate, filters.dateRange.endDate]);

  // The span a range can reach: the loaded data, from the window start at the
  // earliest (a hire on a role still open can be older than the window, but a
  // range cannot start there). Nothing to offer when it all lies before it.
  const dataSpan = useMemo(() => {
    if (!dataDateRange) return null;
    const earliest = dataDateRange.earliestHire ?? dataDateRange.earliestOffer;
    const latest = dataDateRange.latestHire ?? dataDateRange.latestOffer;
    if (!earliest || !latest) return null;
    if (windowStart && latest < windowStart) return null;
    return { earliest: windowStart && earliest < windowStart ? windowStart : earliest, latest };
  }, [dataDateRange, windowStart]);
  const dataSpanLabel = dataSpan ? `${format(dataSpan.earliest, 'MMM yyyy')}\u2013${format(dataSpan.latest, 'MMM yyyy')}` : null;

  const handleAdjustToDataRange = useCallback(() => {
    if (!dataSpan) return;
    const { earliest, latest } = dataSpan;
    // Expand by 7 days on each side so edge hires aren't clipped, never before the window.
    const start = windowStart && subDays(earliest, 7) < windowStart ? windowStart : subDays(earliest, 7);
    const end = endOfDay(new Date(Math.min(latest.getTime() + 7 * 86400000, Date.now())));
    onChange({ dateRange: { startDate: start, endDate: end } });
  }, [dataSpan, windowStart, onChange]);

  const noDataBanner = !currentInventory && !windowLabel && !currentWindowHasData && dataSpanLabel ? (
    <button
      type="button"
      onClick={handleAdjustToDataRange}
      className="w-full mt-2 px-4 py-2.5 rounded-md bg-warning/10 border border-warning/30 text-warning text-sm text-left hover:bg-warning/15 transition-colors min-h-[44px] flex items-center gap-2"
    >
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4 shrink-0">
        <path fillRule="evenodd" d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
      </svg>
      <span>
        No hires or offers in selected period. Data spans {dataSpanLabel} — click to adjust.
      </span>
    </button>
  ) : null;

  // The window in a few characters, for the phone's summary chip: the preset
  // name, or the two dates.
  const dateWindowLabel =
    selectedPreset ??
    `${format(filters.dateRange.startDate, 'MMM d')}–${format(filters.dateRange.endDate, 'MMM d')}`;

  // Every filter that is on, each removable: under the open bar, and in the
  // folded bar's header so a closed bar still says what the numbers cover.
  const activeChips = (
    <>
      {lockedFields.size > 0 && (
        <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" title="An admin in your organization set these filters for you; they cannot be removed">
          <Lock className="w-3 h-3" aria-hidden="true" />
          Set by your admin:
        </span>
      )}
      {(filters.recruiterIds || []).map((id) => (
        <Chip
          key={`rec-${id}`}
          onRemove={lockedFields.has('recruiterIds') ? undefined : () => clearFilterValue('recruiterIds', id)}
          removeLabel="Remove recruiter filter"
        >
          {recruiters.find(r => r.user_id === id)?.name || id}
        </Chip>
      ))}
      {(filters.functions || []).map((f) => (
        <Chip
          key={`fn-${f}`}
          onRemove={lockedFields.has('functions') ? undefined : () => clearFilterValue('functions', f)}
          removeLabel="Remove function filter"
        >
          {dimensionLabel(f)}
        </Chip>
      ))}
      {(filters.businessUnits || []).map((bu) => (
        <Chip
          key={`bu-${bu}`}
          onRemove={lockedFields.has('businessUnits') ? undefined : () => clearFilterValue('businessUnits', bu)}
          removeLabel="Remove business unit filter"
        >
          {dimensionLabel(bu)}
        </Chip>
      ))}
      {(filters.sources || []).map((s) => (
        <Chip
          key={`src-${s}`}
          onRemove={lockedFields.has('sources') ? undefined : () => clearFilterValue('sources', s)}
          removeLabel="Remove source filter"
        >
          {s}
        </Chip>
      ))}
      {(filters.costCenters || []).map((cc) => (
        <Chip
          key={`cc-${cc}`}
          onRemove={lockedFields.has('costCenters') ? undefined : () => clearFilterValue('costCenters', cc)}
          removeLabel="Remove cost center filter"
        >
          {dimensionLabel(cc)}
        </Chip>
      ))}
      {(filters.jobFamilies || []).map((jf) => (
        <Chip
          key={`jf-${jf}`}
          onRemove={lockedFields.has('jobFamilies') ? undefined : () => clearFilterValue('jobFamilies', jf)}
          removeLabel="Remove job family filter"
        >
          {dimensionLabel(jf)}
        </Chip>
      ))}
      {(filters.levels || []).map((l) => (
        <Chip
          key={`lvl-${l}`}
          onRemove={lockedFields.has('levels') ? undefined : () => clearFilterValue('levels', l)}
          removeLabel="Remove level filter"
        >
          {dimensionLabel(l)}
        </Chip>
      ))}
      {(filters.regions || []).map((r) => (
        <Chip
          key={`reg-${r}`}
          onRemove={lockedFields.has('regions') ? undefined : () => clearFilterValue('regions', r)}
          removeLabel="Remove region filter"
        >
          {dimensionLabel(r)}
        </Chip>
      ))}
      {hiringManagerControl && hiringManagerActive && <Chip onRemove={lockedFields.has('hiringManagerIds') ? undefined : () => onChange({ hiringManagerIds: undefined })} removeLabel="Remove hiring manager filter">{hiringManagerSummary}</Chip>}
      {!hiringManagerControl && (filters.hiringManagerIds || []).map((id) => (
        <Chip
          key={`hm-${id}`}
          onRemove={lockedFields.has('hiringManagerIds') ? undefined : () => clearFilterValue('hiringManagerIds', id)}
          removeLabel="Remove hiring manager filter"
        >
          {hiringManagers.find(hm => hm.user_id === id)?.name || id}
        </Chip>
      ))}
    </>
  );
  const rangeLabel = `${format(filters.dateRange.startDate, 'MMM d')} – ${format(filters.dateRange.endDate, 'MMM d, yyyy')}`;
  const windowSummary = currentInventory
    ? 'Current inventory'
    : windowLabel ?? (selectedPreset ? `${selectedPreset} · ${rangeLabel}` : rangeLabel);

  // The preset pills, shared by the desktop bar and the phone sheet; only
  // their layout differs.
  const renderPresetChips = (className: string) => datePresets.map((preset) => {
    // Compute whether this preset window has data
    let presetHasData = true; // default: all active if no dataDateRange
    if (dataDateRange && preset.days !== 0) {
      const end = presetEnd(preset, new Date());
      presetHasData = hasDataInWindow(presetStart(preset, end, dataDateRange, windowStart), end, dataDateRange);
    }
    return (
      <Chip
        key={preset.label}
        selected={selectedPreset === preset.label}
        onClick={() => handleDatePreset(preset)}
        title={!presetHasData ? 'No data in this window' : undefined}
        className={`${className} ${
          !presetHasData && selectedPreset !== preset.label ? 'opacity-40' : ''
        }`}
      >
        {preset.label}
      </Chip>
    );
  });

  // One picker per dimension, shared by the desktop bar and the phone sheet.
  const dimensionPickers = (
    <>
    {recruiters.length > 0 && (
      <FilterDropdown
        label="Recruiters"
        field="recruiterIds"
        options={recruiters.map(r => ({ value: r.user_id, label: r.name || r.user_id }))}
        selectedValues={filters.recruiterIds || []}
        countsMap={optionCounts.recruiterIds}
        onToggle={handleToggle}
        displayFn={(id) => recruiters.find(r => r.user_id === id)?.name || id}
      />
    )}

    {allFunctions.length > 0 && (
      <FilterDropdown
        label="Function"
        field="functions"
        options={allFunctions.map(f => ({ value: f, label: dimensionLabel(f) }))}
        selectedValues={filters.functions || []}
        countsMap={optionCounts.functions}
        onToggle={handleToggle}
        displayFn={dimensionLabel}
      />
    )}

    {allBusinessUnits.length > 0 && (
      <FilterDropdown
        label="Business unit"
        field="businessUnits"
        options={allBusinessUnits.map(bu => ({ value: bu, label: dimensionLabel(bu) }))}
        selectedValues={filters.businessUnits || []}
        countsMap={optionCounts.businessUnits}
        onToggle={handleToggle}
        displayFn={dimensionLabel}
      />
    )}

    {allSources.length > 0 && (
      <FilterDropdown
        label="Source"
        field="sources"
        options={allSources.map(s => ({ value: s, label: s }))}
        selectedValues={filters.sources || []}
        countsMap={optionCounts.sources}
        onToggle={handleToggle}
      />
    )}

    {allCostCenters.length > 0 && (
      <FilterDropdown
        label="Cost center"
        field="costCenters"
        options={allCostCenters.map(cc => ({ value: cc, label: dimensionLabel(cc) }))}
        selectedValues={filters.costCenters || []}
        countsMap={optionCounts.costCenters}
        onToggle={handleToggle}
        displayFn={dimensionLabel}
      />
    )}

    {allJobFamilies.length > 0 && (
      <FilterDropdown
        label="Job family"
        field="jobFamilies"
        options={allJobFamilies.map(jf => ({ value: jf, label: dimensionLabel(jf) }))}
        selectedValues={filters.jobFamilies || []}
        countsMap={optionCounts.jobFamilies}
        onToggle={handleToggle}
        displayFn={dimensionLabel}
      />
    )}

    {allLevels.length > 0 && (
      <FilterDropdown
        label="Level"
        field="levels"
        options={allLevels.map(l => ({ value: l, label: dimensionLabel(l) }))}
        selectedValues={filters.levels || []}
        countsMap={optionCounts.levels}
        onToggle={handleToggle}
        displayFn={dimensionLabel}
      />
    )}

    {allRegions.length > 0 && (
      <FilterDropdown
        label="Region"
        field="regions"
        options={allRegions.map(r => ({ value: r, label: dimensionLabel(r) }))}
        selectedValues={filters.regions || []}
        countsMap={optionCounts.regions}
        onToggle={handleToggle}
        displayFn={dimensionLabel}
      />
    )}

    {lockedFields.has('hiringManagerIds') ? null : hiringManagerControl || (hiringManagers.length > 0 && (
      <FilterDropdown
        label="Hiring managers"
        field="hiringManagerIds"
        options={hiringManagers.map(hm => ({ value: hm.user_id, label: hm.name || hm.user_id }))}
        selectedValues={filters.hiringManagerIds || []}
        countsMap={optionCounts.hiringManagerIds}
        onToggle={handleToggle}
        displayFn={(id) => hiringManagers.find(hm => hm.user_id === id)?.name || id}
      />
    ))}
    </>
  );

  // ── On a phone ──────────────────────────────────────────────────────
  // One summary chip (the window the numbers cover and how many filters are
  // on) that opens one sheet holding every filter, with a way out that shows
  // the result. The inline form it replaces was about 1,000px tall and had no
  // Done. Filters apply as they are picked; "Show results" only closes.
  if (isMobile) {
    const summaryLabel = currentInventory || windowLabel ? 'Filters' : dateWindowLabel;
    const SummaryIcon = currentInventory || windowLabel ? SlidersHorizontal : CalendarDays;
    const noDataInWindow = !!noDataBanner;
    return (
      <>
        <button
          type="button"
          onClick={() => setIsExpanded(true)}
          aria-haspopup="dialog"
          aria-expanded={isExpanded}
          aria-label={`Filters: ${windowSummary}${activeFilterCount > 0 ? `, ${activeFilterCount} active` : ''}${noDataInWindow ? ', no hires or offers in this period' : ''}. Change`}
          className="group inline-flex min-h-[44px] min-w-0 max-w-[60%] shrink-0 items-center rounded-full outline-none"
        >
          {/* The focus ring hugs the visible pill, not the 44px hit area,
              which fills the 48px app bar and would cut the ring off. */}
          <span
            className={cn(
              'inline-flex min-w-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium leading-none transition-colors group-focus-visible:ring-2 group-focus-visible:ring-ring/50',
              noDataInWindow ? 'border-warning/40 bg-warning/10 text-warning' : activeFilterCount > 0 ? CHIP_SELECTED : CHIP_IDLE,
            )}
            style={{ height: 32 }}
          >
            <SummaryIcon aria-hidden="true" className="shrink-0" style={{ width: 14, height: 14 }} />
            <span className="min-w-0 truncate tabular-nums">{summaryLabel}</span>
            {activeFilterCount > 0 && (
              <span className="shrink-0 tabular-nums" aria-hidden="true">· {activeFilterCount}</span>
            )}
          </span>
        </button>
        <GlassDrawer
          open={isExpanded}
          onClose={() => setIsExpanded(false)}
          title="Filters"
          description={windowSummary}
          size="sm"
          bodyClassName="space-y-6"
          footer={(
            <div className="flex w-full gap-2">
              <KitButton variant="secondary" className="flex-1" onClick={resetFilters} disabled={!canReset} aria-label={hasDateWindow ? `Reset filters and date range to ${DEFAULT_PRESET.label}` : 'Reset filters'}>
                Reset
              </KitButton>
              <KitButton variant="primary" className="flex-[2]" onClick={() => setIsExpanded(false)}>
                Show results
              </KitButton>
            </div>
          )}
        >
          {noDataBanner}
          {!currentInventory && !windowLabel && (
            <section aria-label="Date range" className="space-y-3">
              <span className={FIELD_LABEL}>Date range</span>
              <div className="grid grid-cols-4 gap-2">
                {renderPresetChips('min-w-[44px] justify-center px-2 whitespace-nowrap')}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="min-w-0 space-y-1">
                  <span className={FIELD_LABEL}>Start date</span>
                  <Input
                    type="date"
                    value={format(filters.dateRange.startDate, 'yyyy-MM-dd')}
                    min={windowStart ? format(windowStart, 'yyyy-MM-dd') : undefined}
                    onChange={handleStartDateChange}
                  />
                </label>
                <label className="min-w-0 space-y-1">
                  <span className={FIELD_LABEL}>End date</span>
                  <Input
                    type="date"
                    value={format(filters.dateRange.endDate, 'yyyy-MM-dd')}
                    onChange={handleEndDateChange}
                  />
                </label>
              </div>
              {windowStart && (
                <p className="text-xs text-muted-foreground">
                  Data starts {format(windowStart, 'MMM d, yyyy')} (admin data window)
                </p>
              )}
            </section>
          )}
          {currentInventory && <p className="text-xs text-muted-foreground">These filters narrow current requisitions. Reporting-period dates do not limit this inventory.</p>}
          {windowLabel && <p className="text-xs text-muted-foreground">The calendar's own week picker sets the dates.</p>}
          <section aria-label="Filter by" className="grid grid-cols-1 gap-3">
            {dimensionPickers}
          </section>
          {reviewQueuesControl}
          {activeFilterCount > (reviewQueuesIncluded ? 1 : 0) && (
            <div className="flex flex-wrap gap-1.5 border-t border-border pt-3">
              {activeChips}
            </div>
          )}
        </GlassDrawer>
      </>
    );
  }

  return (
    <div className="glass-panel transition-colors">
      {/* Header */}
      <div className="flex items-center justify-between p-3 border-b border-border">
        <button
          type="button"
          onClick={() => setIsExpanded(!isExpanded)}
          aria-expanded={isExpanded}
          aria-controls={panelId}
          className="-my-3 flex min-h-[44px] items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <Filter className="w-4 h-4" />
          <span>Filters</span>
          {activeFilterCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-md bg-muted text-foreground text-xs font-semibold tabular-nums">
              {activeFilterCount}
            </span>
          )}
          <ChevronDown className={`w-4 h-4 transition-transform ${isExpanded ? '' : '-rotate-90'}`} />
        </button>

        {!isExpanded && (
          <div className="ml-3 flex min-w-0 flex-1 flex-wrap items-center gap-1.5 border-l border-border pl-3">
            <button
              type="button"
              onClick={() => setIsExpanded(true)}
              className="-my-2 inline-flex min-h-[44px] items-center gap-1.5 rounded-md px-2 text-sm text-foreground hover:bg-muted/50 transition-colors"
              aria-label={currentInventory || windowLabel ? `Dates: ${windowSummary}, set on this page` : `Date range: ${windowSummary}. Change it`}
            >
              <CalendarDays className="w-4 h-4 text-muted-foreground" aria-hidden="true" />
              <span className="tabular-nums">
                {windowSummary}
                {/* A page that sets its own window says so in the chip, the
                    same words on every such page (calendar, Open req status,
                    Leader View), so the master range is never assumed. */}
                {(currentInventory || windowLabel) && <span className="text-muted-foreground"> · set on this page</span>}
              </span>
            </button>
            {activeChips}
          </div>
        )}

        {removableFilterCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={clearAllFilters}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Clear all
          </Button>
        )}
      </div>

      {/* Filter Content */}
      {isExpanded && (
        <div id={panelId} className="p-3 md:p-4 space-y-3">
          {/* Date Range Row - Stack on mobile */}
          {!currentInventory && !windowLabel && <div className="space-y-2 md:space-y-0 md:flex md:flex-wrap md:items-center md:gap-3">
            <span className="block text-xs font-medium text-muted-foreground">
              Date range
            </span>

            {/* Preset Buttons - Scrollable on mobile */}
            <div className="flex gap-1 overflow-x-auto">
              {renderPresetChips('shrink-0 px-2 md:px-3 whitespace-nowrap')}
            </div>

            {/* Custom Date Inputs - Stack on mobile */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <Input
                type="date"
                aria-label="Start date"
                className="w-auto"
                value={format(filters.dateRange.startDate, 'yyyy-MM-dd')}
                min={windowStart ? format(windowStart, 'yyyy-MM-dd') : undefined}
                onChange={handleStartDateChange}
              />
              <span className="text-muted-foreground text-xs text-center sm:text-left">to</span>
              <Input
                type="date"
                aria-label="End date"
                className="w-auto"
                value={format(filters.dateRange.endDate, 'yyyy-MM-dd')}
                onChange={handleEndDateChange}
              />
            </div>
            {windowStart && (
              <span className="block text-xs text-muted-foreground">
                Data starts {format(windowStart, 'MMM d, yyyy')} (admin data window)
              </span>
            )}
          </div>}
          {currentInventory && <p className="text-xs text-muted-foreground">These filters narrow current requisitions. Reporting-period dates do not limit this inventory.</p>}
          {windowLabel && <p className="text-xs text-muted-foreground">The calendar's own week picker sets the dates.</p>}
          {/* Dimensional Filters - Single column on mobile, expanding on larger screens */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-9 gap-2">
            {dimensionPickers}
          </div>

          {/* Active Filter Chips */}
          {reviewQueuesControl}
          {activeFilterCount > (reviewQueuesIncluded ? 1 : 0) && (
            <div className="flex flex-wrap gap-1.5 pt-2 border-t border-border">
              {activeChips}
            </div>
          )}
        </div>
      )}

      {/* No-data-in-window banner — visible on every tab when date range misses the data */}
      {noDataBanner}
    </div>
  );
}
