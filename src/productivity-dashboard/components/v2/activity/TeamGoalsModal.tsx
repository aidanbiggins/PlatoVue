/**
 * The goals editor (admins; anyone with demo goals, which stay in this
 * browser). A weekly target per person per measure, optional weighted
 * targets, over whole weeks of a calendar quarter, half or a custom span,
 * applied from a chosen Monday so earlier weeks keep the goal they had. The
 * team's goal is the sum of its people's, shown under the grid as it is
 * typed. Every save is a new revision of everyone's goals; the table under
 * "Earlier goals" lists them all.
 *
 * Stale guard (as OpenReqTargetEditor): the editor reads the goals again when
 * it opens and remembers the revision it saw. When another save lands while
 * it is open, Save is locked until it is reopened; the server refuses a stale
 * save as well (40001).
 *
 * Unsaved edits: every way out (X, Escape, a backdrop tap, Back, a pull-down,
 * Cancel) asks "Discard goal changes?" once anything differs from what the
 * editor opened with.
 *
 * On a phone the editor takes the whole screen. People are cards with their
 * measures side by side, and the search box and the team's goal stay pinned
 * above the list while it scrolls. With the keyboard up or the phone on its
 * side only the team's goal stays pinned, on one line, and the field being
 * typed into is kept clear of it. Return on a goal field moves to the next.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../../../contexts/AuthContext';
import { useTeamGoals } from '../../../hooks/useTeamGoals';
import {
  dayKey, formatGoalNumber, GOAL_LABEL_MAX, GOAL_TARGET_MAX, mondaysBetween, parseDayKey, periodPresets,
  revisionInForce, snapToMonday, snapToSunday, weeksInSpan,
} from '../../../services/teamGoals';
import type { GoalPeriod, TeamGoalRevision } from '../../../services/teamGoals';
import { TEAM_GOALS_MESSAGES } from '../../../services/teamGoalsStore';
import type { SaveTeamGoalsInput } from '../../../services/teamGoalsStore';
import { getOrgMemberEmails } from '../../../services/organizationService';
import { GOAL_MEASURES } from '../../../types/teamGoalTypes';
import type { GoalMeasure } from '../../../types/teamGoalTypes';
import { ConfirmDialog, GlassModal, useDiscardGuard, useKeyboardInset, useSheetMode, useShortScreen } from '../../common/overlay';
import { Button, Disclosure, Field, Input, Notice, Segmented, Select } from '../../common/controls';
import { DataTableV2, type DataTableColumn, type SortDirection } from '../table';
import { personLineProps, useReportingLinesOn } from '../common/personLine';

type PeriodChoice = 'thisQuarter' | 'nextQuarter' | 'thisHalf' | 'nextHalf' | 'custom';
type EntryUnit = 'week' | 'period';
type WeightedMeasure = Exclude<GoalMeasure, 'outreach'>;

export const GOAL_MEASURE_LABELS: Record<GoalMeasure, string> = {
  outreach: 'Outreach',
  screens: 'Screens',
  hm_screens: 'HM screens',
  full_loops: 'Full loops',
  offers: 'Offers',
  hires: 'Hires',
};

/** The sentence under the grid that a bad entry's field points to. */
const INVALID_MESSAGE_ID = 'team-goals-invalid';

const WEIGHTED_MEASURES =GOAL_MEASURES.filter((m): m is WeightedMeasure => m !== 'outreach');

const blankTexts = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map(k => [k, ''])) as Record<K, string>;

const dayLabel = (key: string, year = true) => {
  const date = parseDayKey(key);
  return date ? date.toLocaleDateString('en-US', year ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric' }) : key;
};

const spanLabel = (from: string, to: string | null) => (to ? `${dayLabel(from, false)} – ${dayLabel(to)}` : `From ${dayLabel(from)}`);

const round2 = (value: number) => Math.round(value * 100) / 100;

/** '' → null (no goal); a number → itself; anything else → NaN (shown as an error). */
function parseTarget(text: string): number | null {
  const trimmed = text.trim().replace(/,/g, '');
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : NaN;
}

const textOf = (value: number | null) => (value === null ? '' : String(round2(value)));

interface FieldState { perWeek: number | null; error: string | null; hint: string | null }

function fieldState(text: string, unit: EntryUnit, weeks: number | null): FieldState {
  const value = parseTarget(text);
  if (value === null) return { perWeek: null, error: null, hint: 'Blank = no goal set' };
  if (Number.isNaN(value) || value < 0) return { perWeek: null, error: 'Enter a number, or leave blank for no goal.', hint: null };
  if (unit === 'period' && !weeks) return { perWeek: null, error: 'Choose the weeks first.', hint: null };
  const perWeek = unit === 'week' ? value : round2(value / (weeks as number));
  if (perWeek > GOAL_TARGET_MAX) return { perWeek: null, error: `At most ${GOAL_TARGET_MAX.toLocaleString('en-US')} a week.`, hint: null };
  const hint = unit === 'week'
    ? (weeks ? `= ${formatGoalNumber(perWeek * weeks)} over ${weeks} week${weeks === 1 ? '' : 's'}` : null)
    : `= ${formatGoalNumber(perWeek)} a week`;
  return { perWeek, error: null, hint };
}

/** Someone the grid sets goals for. */
export interface GoalPerson {
  userId: string;
  /** As shown (masked). */
  name: string;
  /** "Recruiter", "Sourcer", "Not in this view". */
  role: string;
}

type Texts = Record<string, Record<GoalMeasure, string>>;

interface FormValues {
  period: PeriodChoice;
  customFrom: string;
  customTo: string;
  label: string;
  appliesFrom: string;
  unit: EntryUnit;
  raw: Texts;
  weighted: Texts;
}

/** What a save would send, as a string to compare: the unsaved-edits check. */
const formSnapshot = (values: FormValues) => JSON.stringify(values);

/** One grid row: a person, or the team total under them. */
interface GridRow { person: GoalPerson; total?: boolean }

const targetsCell = (revision: TeamGoalRevision, measure: GoalMeasure) => {
  const { raw, weighted } = revision.targets[measure];
  if (raw === null && weighted === null) return '–';
  const rawText = raw === null ? '–' : formatGoalNumber(raw);
  return weighted === null ? rawText : `${rawText} · weighted ${formatGoalNumber(weighted)}`;
};

export interface TeamGoalsModalProps {
  open: boolean;
  /** The people the page shows. People with a goal in force who are not among them are added, so a save keeps their goals. */
  people: GoalPerson[];
  /** A name for someone not in the view (masked). */
  nameOf: (userId: string) => string;
  onClose: () => void;
  onAfterClose?: () => void;
}

export function TeamGoalsModal({ open, people, nameOf, onClose, onAfterClose }: TeamGoalsModalProps) {
  const goals = useTeamGoals();
  const { user, currentOrg } = useAuth();
  const { reload, local } = goals;

  const [today, setToday] = useState(() => new Date());
  const presets = useMemo(() => periodPresets(today), [today]);
  const thisMonday = dayKey(snapToMonday(today));

  const [base, setBase] = useState<number | null>(null);
  /** The revision this editor just saved: not "someone else's change" while it closes. */
  const [savedRevision, setSavedRevision] = useState<number | null>(null);
  const [reloaded, setReloaded] = useState(false);
  const [period, setPeriod] = useState<PeriodChoice>('thisQuarter');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [label, setLabel] = useState('');
  const [appliesFrom, setAppliesFrom] = useState('');
  const [unit, setUnit] = useState<EntryUnit>('week');
  const [raw, setRaw] = useState<Texts>({});
  const [weighted, setWeighted] = useState<Texts>({});
  const [basis, setBasis] = useState<'raw' | 'weighted'>('raw');
  const [search, setSearch] = useState('');
  const [fillMeasure, setFillMeasure] = useState<GoalMeasure>('screens');
  const [fillText, setFillText] = useState('');
  const [gridSort, setGridSort] = useState<{ column: string; direction: SortDirection }>({ column: 'name', direction: 'asc' });
  /** Everyone the grid lists: the board, and anyone with a goal in force who is not on it. */
  const [roster, setRoster] = useState<GoalPerson[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const [emails, setEmails] = useState<Map<string, string>>(() => new Map());
  const [sort, setSort] = useState<{ column: string; direction: SortDirection }>({ column: 'revision', direction: 'desc' });
  /** The form as it was filled on opening; anything else is an unsaved edit. */
  const [baseline, setBaseline] = useState<string | null>(null);
  const phone = useSheetMode();
  const keyboard = useKeyboardInset(phone && open);
  const shortScreen = useShortScreen();
  // With the keyboard up or the phone on its side the sheet is a strip a
  // card or two tall. A pinned search box and a wrapping totals line would
  // cover the field being typed into, so only the totals stay pinned then,
  // on one line, and the search scrolls with the cards.
  const cramped = phone && (keyboard.bottom > 0 || shortScreen);
  const pinnedRef = useRef<HTMLDivElement | null>(null);
  const linesOn = useReportingLinesOn();

  /** Scroll a goal field clear of the pinned bar above it and the sheet's bottom edge. */
  const reveal = useCallback((field: HTMLElement) => {
    let scroller = field.parentElement;
    while (scroller && !/(auto|scroll)/.test(window.getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
    if (!scroller) return;
    const view = scroller.getBoundingClientRect();
    const top = Math.max(view.top, pinnedRef.current?.getBoundingClientRect().bottom ?? view.top) + 8;
    const bottom = view.bottom - 8;
    const box = field.getBoundingClientRect();
    if (box.top < top) scroller.scrollTop -= top - box.top;
    else if (box.bottom > bottom) scroller.scrollTop += Math.min(box.bottom - bottom, box.top - top);
  }, []);
  // The keyboard rising (or the bar collapsing) moves the field after the
  // browser has scrolled it into view; put it back in sight.
  useEffect(() => {
    if (!phone) return undefined;
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !active.hasAttribute('data-goal-input')) return undefined;
    const frame = window.requestAnimationFrame(() => reveal(active));
    return () => window.cancelAnimationFrame(frame);
  }, [phone, keyboard.height, cramped, reveal]);

  const span: GoalPeriod | null = useMemo(() => {
    if (period !== 'custom') return presets[period];
    if (!customFrom || !customTo || customTo <= customFrom) return null;
    return { label: '', from: customFrom, to: customTo, weeks: weeksInSpan(customFrom, customTo) ?? 0 };
  }, [period, presets, customFrom, customTo]);
  const mondays = useMemo(() => (span ? mondaysBetween(span.from, span.to) : []), [span]);
  const defaultAppliesFrom = (next: GoalPeriod | null) => {
    if (!next) return '';
    if (thisMonday > next.to) return next.from;
    return thisMonday > next.from ? thisMonday : next.from;
  };
  const weeks = span && appliesFrom ? weeksInSpan(appliesFrom, span.to) : null;

  // Each opening reads the goals again and starts from what is saved now.
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setToday(new Date());
    setBase(null);
    setBaseline(null);
    setSavedRevision(null);
    setReloaded(false);
    setError('');
    setConfirmClear(false);
    void reload().finally(() => { if (alive) setReloaded(true); });
    return () => { alive = false; };
  }, [open, reload]);

  // Who saved each revision: admins can read the member list (migration 056).
  useEffect(() => {
    if (!open || local || !currentOrg?.id) return undefined;
    let alive = true;
    void getOrgMemberEmails(currentOrg.id).then(map => { if (alive) setEmails(map); }).catch(() => undefined);
    return () => { alive = false; };
  }, [open, local, currentOrg?.id]);

  // Once the fresh read lands, remember its revision and fill the form from the goal in force.
  useEffect(() => {
    if (!open || !reloaded || base !== null || goals.status !== 'ready') return;
    const start = defaultAppliesFrom(presets.thisQuarter);
    const inForce = revisionInForce(goals.revisions, start);
    setBase(goals.latest?.revision ?? 0);
    setPeriod('thisQuarter');
    setCustomFrom('');
    setCustomTo('');
    setLabel(presets.thisQuarter.label);
    setAppliesFrom(start);
    setUnit('week');
    setBasis('raw');
    setSearch('');
    setFillText('');
    const listed = new Set(people.map(p => p.userId));
    const extra = [...(inForce?.people.keys() ?? [])].filter(id => !listed.has(id))
      .map(id => ({ userId: id, name: nameOf(id), role: 'Not in this view' }));
    const everyone = [...people, ...extra];
    setRoster(everyone);
    const textsOf = (kind: 'raw' | 'weighted'): Texts => Object.fromEntries(everyone.map(p => {
      const targets = inForce?.people.get(p.userId);
      return [p.userId, Object.fromEntries(GOAL_MEASURES.map(m => [m, kind === 'weighted' && m === 'outreach' ? '' : textOf(targets?.[m][kind] ?? null)]))];
    })) as Texts;
    const rawTexts = textsOf('raw');
    const weightedTexts = textsOf('weighted');
    setRaw(rawTexts);
    setWeighted(weightedTexts);
    setBaseline(formSnapshot({
      period: 'thisQuarter', customFrom: '', customTo: '', label: presets.thisQuarter.label,
      appliesFrom: start, unit: 'week', raw: rawTexts, weighted: weightedTexts,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, reloaded, base, goals.status, goals.revisions, goals.latest, presets]);

  const choosePeriod = (next: PeriodChoice) => {
    setPeriod(next);
    if (next === 'custom') {
      setLabel('');
      setAppliesFrom(customFrom && customTo > customFrom ? defaultAppliesFrom({ label: '', from: customFrom, to: customTo, weeks: 0 }) : '');
    } else {
      setLabel(presets[next].label);
      setAppliesFrom(defaultAppliesFrom(presets[next]));
    }
  };
  const chooseCustom = (from: string, to: string) => {
    setCustomFrom(from);
    setCustomTo(to);
    setAppliesFrom(from && to > from ? defaultAppliesFrom({ label: '', from, to, weeks: 0 }) : '');
  };
  const snapped = (value: string, to: 'monday' | 'sunday') => {
    const date = parseDayKey(value);
    return date ? dayKey(to === 'monday' ? snapToMonday(date) : snapToSunday(date)) : '';
  };

  const switchUnit = (next: EntryUnit) => {
    if (next === unit || !weeks) { setUnit(next); return; }
    const convert = (text: string) => {
      const value = parseTarget(text);
      if (value === null || Number.isNaN(value)) return text;
      return textOf(next === 'period' ? value * weeks : value / weeks);
    };
    const convertAll = (prev: Texts): Texts => Object.fromEntries(Object.entries(prev).map(([id, byMeasure]) =>
      [id, Object.fromEntries(GOAL_MEASURES.map(m => [m, convert(byMeasure[m])]))])) as Texts;
    setRaw(convertAll);
    setWeighted(convertAll);
    setUnit(next);
  };

  const stateOf = (texts: Texts, id: string, m: GoalMeasure) => fieldState(texts[id]?.[m] ?? '', unit, weeks);
  const errors = roster.reduce((n, p) => n + GOAL_MEASURES.filter(m =>
    stateOf(raw, p.userId, m).error !== null || (m !== 'outreach' && stateOf(weighted, p.userId, m).error !== null)).length, 0);
  const invalid = errors > 0;
  /** The team's weekly goal as typed: the sum of everyone's, null when no one has one. */
  const teamWeekly = (texts: Texts, m: GoalMeasure): number | null => {
    let total: number | null = null;
    for (const p of roster) {
      const perWeek = stateOf(texts, p.userId, m).perWeek;
      if (perWeek !== null) total = (total ?? 0) + perWeek;
    }
    return total;
  };
  const labelTooLong = label.trim().length > GOAL_LABEL_MAX;

  const current = useMemo(
    () => formSnapshot({ period, customFrom, customTo, label, appliesFrom, unit, raw, weighted }),
    [period, customFrom, customTo, label, appliesFrom, unit, raw, weighted],
  );
  const dirty = baseline !== null && current !== baseline;
  const guard = useDiscardGuard({
    dirty,
    onDiscard: onClose,
    title: 'Discard goal changes?',
    message: 'The goals you typed have not been saved.',
  });
  const requestClose = () => { if (!saving) guard.requestClose(); };

  const latestRevision = goals.latest?.revision ?? 0;
  const changed = base !== null && latestRevision !== base && latestRevision !== savedRevision;
  const ready = base !== null && goals.status === 'ready';
  // An untouched save would only add an empty revision, so Save waits for a change.
  const canSave = ready && !changed && !saving && !invalid && !labelTooLong && !!span && !!appliesFrom && mondays.includes(appliesFrom) && dirty;
  /** Why Save is grey for a bad entry: said under the grid, and again beside Save where the eye is. */
  const invalidSentence = `${errors} ${errors === 1 ? 'entry is' : 'entries are'} not a number. Fix ${errors === 1 ? 'it' : 'them'} or leave blank for no goal.`;

  const save = async () => {
    if (!canSave || !span || base === null) return;
    const input: SaveTeamGoalsInput = {
      expectedRevision: base,
      effectiveFrom: appliesFrom,
      effectiveTo: span.to,
      label: label.trim() || null,
      goals: Object.fromEntries(roster.map(p => [p.userId, Object.fromEntries(GOAL_MEASURES.map(m => [m, {
        weekly_target: stateOf(raw, p.userId, m).perWeek,
        weekly_weighted_target: m === 'outreach' ? null : stateOf(weighted, p.userId, m).perWeek,
      }]))])),
    };
    setSaving(true);
    setError('');
    // The store publishes this save's revision (base + 1) before the save
    // resolves: expect it now, so it never reads as someone else's change.
    setSavedRevision(base + 1);
    try {
      setSavedRevision(await goals.save(input));
      onClose();
    } catch (failure) {
      setSavedRevision(null);
      setError(failure instanceof Error ? failure.message : TEAM_GOALS_MESSAGES.saveFailed);
    } finally {
      setSaving(false);
    }
  };

  const clear = async () => {
    if (base === null) return;
    setSaving(true);
    setError('');
    setSavedRevision(base + 1);
    try {
      setSavedRevision(await goals.clearFrom(thisMonday, base));
      setConfirmClear(false);
      onClose();
    } catch (failure) {
      setSavedRevision(null);
      setConfirmClear(false);
      setError(failure instanceof Error ? failure.message : TEAM_GOALS_MESSAGES.saveFailed);
    } finally {
      setSaving(false);
    }
  };

  const userId = user?.id ?? null;
  const savedBy = useCallback((revision: TeamGoalRevision) => {
    if (revision.updatedBy === 'this-browser') return 'This browser';
    if (userId && revision.updatedBy === userId) return 'You';
    return emails.get(revision.updatedBy) ?? 'An admin';
  }, [userId, emails]);

  const columns: DataTableColumn<TeamGoalRevision>[] = [
    { key: 'revision', header: 'Revision', sortable: true, align: 'right', render: r => r.revision },
    { key: 'span', header: 'Weeks', sortable: true, render: r => spanLabel(r.effectiveFrom, r.effectiveTo) },
    { key: 'label', header: 'Label', sortable: true, render: r => r.label ?? '–' },
    { key: 'people', header: 'People', sortable: true, align: 'right', title: 'People with a goal in the revision; the targets are their sum', render: r => r.peopleCounted },
    { key: 'savedBy', header: 'Saved by', sortable: true, render: savedBy },
    { key: 'savedAt', header: 'Saved at', sortable: true, render: r => new Date(r.updatedAt).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) },
    ...GOAL_MEASURES.map((m): DataTableColumn<TeamGoalRevision> => ({
      key: m, header: GOAL_MEASURE_LABELS[m], sortable: true, align: 'right', render: r => targetsCell(r, m),
    })),
  ];

  const sortedRevisions = useMemo(() => {
    const value = (r: TeamGoalRevision): string | number | null => {
      switch (sort.column) {
        case 'span': return r.effectiveFrom;
        case 'label': return r.label;
        // What the column shows ("You", an email), not the user id behind it.
        case 'savedBy': return savedBy(r);
        case 'savedAt': return Date.parse(r.updatedAt);
        case 'revision': return r.revision;
        case 'people': return r.peopleCounted;
        default: return r.targets[sort.column as GoalMeasure]?.raw ?? null;
      }
    };
    const direction = sort.direction === 'asc' ? 1 : -1;
    return [...goals.revisions].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      // Blanks sort last in both directions.
      if (va === null || vb === null) return va === vb ? b.revision - a.revision : va === null ? 1 : -1;
      const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb));
      return cmp !== 0 ? cmp * direction : b.revision - a.revision;
    });
  }, [goals.revisions, sort, savedBy]);

  const periodOptions = [
    { value: 'thisQuarter', label: `This quarter (${presets.thisQuarter.label})`, hint: spanLabel(presets.thisQuarter.from, presets.thisQuarter.to) },
    { value: 'nextQuarter', label: `Next quarter (${presets.nextQuarter.label})`, hint: spanLabel(presets.nextQuarter.from, presets.nextQuarter.to) },
    { value: 'thisHalf', label: `This half (${presets.thisHalf.label})`, hint: spanLabel(presets.thisHalf.from, presets.thisHalf.to) },
    { value: 'nextHalf', label: `Next half (${presets.nextHalf.label})`, hint: spanLabel(presets.nextHalf.from, presets.nextHalf.to) },
    { value: 'custom', label: 'Custom weeks' },
  ];
  const mondayOptions = mondays.map(m => ({ value: m, label: `Week of ${dayLabel(m)}` }));

  // ── The grid ──────────────────────────────────────────
  const texts = basis === 'raw' ? raw : weighted;
  const setTexts = basis === 'raw' ? setRaw : setWeighted;
  const gridMeasures = basis === 'raw' ? GOAL_MEASURES : WEIGHTED_MEASURES;
  const needle = search.trim().toLowerCase();
  const shown = needle ? roster.filter(p => p.name.toLowerCase().includes(needle)) : roster;
  const sortedShown = useMemo(() => {
    const direction = gridSort.direction === 'asc' ? 1 : -1;
    if (gridSort.column === 'name') return [...shown].sort((a, b) => direction * a.name.localeCompare(b.name, undefined, { numeric: true }));
    const m = gridSort.column as GoalMeasure;
    const value = (p: GoalPerson) => { const v = parseTarget(texts[p.userId]?.[m] ?? ''); return v === null || Number.isNaN(v) ? null : v; };
    return [...shown].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      if (va === null || vb === null) return va === vb ? a.name.localeCompare(b.name, undefined, { numeric: true }) : va === null ? 1 : -1;
      return va !== vb ? direction * (va - vb) : a.name.localeCompare(b.name, undefined, { numeric: true });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, gridSort, texts]);
  const unitWord = unit === 'week' ? 'a week' : 'for the weeks';
  const kindWord = basis === 'weighted' ? 'weighted ' : '';

  const fillState = fieldState(fillText, unit, weeks);
  const fill = () => {
    // Blank clears the column; anything else must be a number.
    if (fillText.trim() && fillState.error) return;
    const ids = new Set(shown.map(p => p.userId));
    setTexts(prev => Object.fromEntries(Object.entries(prev).map(([id, byMeasure]) =>
      [id, ids.has(id) ? { ...byMeasure, [fillMeasure]: fillText.trim() } : byMeasure])) as Texts);
  };

  /** The team's goal for a measure in the unit being typed, '–' when no one has one. */
  const totalText = (m: GoalMeasure) => {
    const total = teamWeekly(texts, m);
    const shownTotal = total === null ? null : unit === 'week' ? total : total * (weeks ?? 0);
    return shownTotal === null ? '–' : formatGoalNumber(shownTotal);
  };
  const lastPerson = sortedShown[sortedShown.length - 1];
  const lastMeasure = gridMeasures[gridMeasures.length - 1];
  const goalInput = (person: GoalPerson, m: GoalMeasure, className: string) => {
    const state = stateOf(texts, person.userId, m);
    const last = person === lastPerson && m === lastMeasure;
    return (
      <Input
        id={`person-goal-${basis}-${person.userId}-${m}`}
        data-goal-input=""
        type="text"
        inputMode="decimal"
        enterKeyHint={last ? 'done' : 'next'}
        aria-label={`${person.name}: ${kindWord}${GOAL_MEASURE_LABELS[m].toLowerCase()} ${unitWord}`}
        aria-invalid={state.error ? true : undefined}
        aria-describedby={state.error ? INVALID_MESSAGE_ID : undefined}
        title={state.error ?? undefined}
        // Blank means no goal; the dash says so before anything is typed.
        placeholder="–"
        className={`${className} ${state.error ? 'border-destructive' : ''}`}
        value={texts[person.userId]?.[m] ?? ''}
        disabled={!ready || saving}
        onChange={event => {
          const next = event.target.value;
          setTexts(prev => ({ ...prev, [person.userId]: { ...(prev[person.userId] ?? blankTexts(GOAL_MEASURES)), [m]: next } }));
        }}
        onFocus={phone ? event => {
          const field = event.currentTarget;
          window.requestAnimationFrame(() => reveal(field));
        } : undefined}
        onKeyDown={event => {
          // Return goes to the next goal, as the key's label says; on the
          // last one it closes the keyboard.
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          const field = event.currentTarget;
          const scope = field.closest('[role="dialog"]') ?? document;
          const fields = Array.from(scope.querySelectorAll<HTMLInputElement>('input[data-goal-input]:not(:disabled)'));
          const next = fields[fields.indexOf(field) + 1];
          if (next) next.focus();
          else field.blur();
        }}
      />
    );
  };

  const gridColumns: DataTableColumn<GridRow>[] = [
    {
      key: 'name',
      header: 'Person',
      sortable: true,
      width: '200px',
      render: r => (r.total
        ? <span className="text-sm font-medium text-foreground">Team goal</span>
        : (
          <span className="block min-w-0">
            <span className="block truncate text-foreground">{r.person.name}</span>
            {r.person.role !== 'Recruiter' && <span className="block text-xs text-muted-foreground">{r.person.role}</span>}
          </span>
        )),
    },
    ...gridMeasures.map((m): DataTableColumn<GridRow> => ({
      key: m,
      header: GOAL_MEASURE_LABELS[m],
      sortable: true,
      align: 'right',
      title: `${basis === 'weighted' ? 'Weighted ' : ''}${GOAL_MEASURE_LABELS[m].toLowerCase()} ${unitWord}; blank = no goal`,
      render: r => (r.total
        ? <span className="tabular-nums text-foreground" data-testid={`team-goal-total-${m}`}>{totalText(m)}</span>
        : goalInput(r.person, m, 'ml-auto w-20 text-right tabular-nums')),
    })),
  ];

  /** The team's goal per measure, as it is typed (the pinned line). */
  const totalsLineFor = (testIdPrefix: string) => (
    <div className={`flex gap-x-3 text-xs ${cramped ? 'overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden' : 'flex-wrap gap-y-0.5'}`}>
      <span className="text-muted-foreground">{`Team ${kindWord}goal ${unitWord}:`}</span>
      {gridMeasures.map(m => (
        <span key={m} className="whitespace-nowrap">
          <span className="text-muted-foreground">{GOAL_MEASURE_LABELS[m]} </span>
          <span className="tabular-nums text-foreground" data-testid={`${testIdPrefix}-${m}`}>{totalText(m)}</span>
        </span>
      ))}
    </div>
  );
  const totalsLine = totalsLineFor('team-goal-total');

  // Nothing saved means nothing to clear.
  const canClear = ready && !changed && !saving && goals.latest !== null;
  const saveButton = (
    <Button variant="primary" className="w-full md:w-auto" disabled={!canSave} onClick={() => void save()}>
      {saving ? 'Saving…' : local ? 'Save in this browser' : 'Save for everyone'}
    </Button>
  );
  const cancelButton = <Button variant="ghost" className="w-full md:w-auto" disabled={saving} onClick={requestClose}>Cancel</Button>;
  // Left of Cancel and Save: why Save is grey for a bad entry, or that nothing has changed yet.
  const footerStatus = (
    <p className={`text-xs md:self-center ${invalid ? 'text-destructive' : 'text-muted-foreground'}`} aria-live="polite" data-testid="team-goals-footer-status">
      {invalid ? invalidSentence : ready && !dirty ? 'Nothing changed yet' : ''}
    </p>
  );
  // A phone gets one row, Cancel and Save; the destructive Clear moves to the
  // end of the form, out of the thumb's way.
  const footer = phone ? (
    <>
      {footerStatus}
      {cancelButton}
      {saveButton}
    </>
  ) : (
    <div className="flex w-full flex-col-reverse gap-2 md:flex-row md:items-center md:justify-between">
      <Button variant="danger" className="w-full md:w-auto" disabled={!canClear} onClick={() => setConfirmClear(true)}>
        Clear goals from this week
      </Button>
      <div className="flex flex-col-reverse gap-2 md:flex-row">
        {footerStatus}
        {cancelButton}
        {saveButton}
      </div>
    </div>
  );

  return (
    <>
      <GlassModal
        open={open}
        title="Goals"
        description="Weekly targets for each person. The team's goal is their sum. Every save is kept as a revision."
        size="xl"
        fullScreenOnPhone
        onClose={requestClose}
        onAfterClose={onAfterClose}
        footer={footer}
      >
        <div className="space-y-4">
          {local && <Notice tone="neutral">Demo goals, saved in this browser only.</Notice>}
          {goals.status === 'error' && goals.message && (
            <Notice tone="danger" action={<Button size="sm" variant="secondary" onClick={() => { setReloaded(false); void reload().finally(() => setReloaded(true)); }}>Retry</Button>}>
              {goals.message}
            </Notice>
          )}
          {base === null && goals.status !== 'error' && <p className="text-sm text-muted-foreground" role="status">Loading the latest goals…</p>}
          {(changed || error) && (
            <Notice tone="danger" role="alert">{changed ? TEAM_GOALS_MESSAGES.stale : error}</Notice>
          )}
          {base !== null && (
            <p className="text-xs text-muted-foreground">
              {goals.latest ? `Revision ${goals.latest.revision} · Saved ${new Date(goals.latest.updatedAt).toLocaleString()}` : 'No goals saved yet.'}
            </p>
          )}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <Field htmlFor="team-goal-period" label="Period">
              <Select id="team-goal-period" value={period} onChange={value => choosePeriod(value as PeriodChoice)} options={periodOptions} disabled={!ready || saving} />
            </Field>
            <Field htmlFor="team-goal-label" label="Label" hint="Shown in the page header, e.g. Q4 2026." error={labelTooLong ? `At most ${GOAL_LABEL_MAX} characters.` : null}>
              <Input id="team-goal-label" value={label} maxLength={GOAL_LABEL_MAX + 10} onChange={event => setLabel(event.target.value)} disabled={!ready || saving} />
            </Field>
          </div>

          {period === 'custom' && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Field htmlFor="team-goal-from" label="First week (snaps to its Monday)">
                <Input id="team-goal-from" type="date" min="2000-01-01" max="2200-12-31" value={customFrom} disabled={!ready || saving}
                  onChange={event => chooseCustom(snapped(event.target.value, 'monday'), customTo)} />
              </Field>
              <Field htmlFor="team-goal-to" label="Last week (snaps to its Sunday)">
                <Input id="team-goal-to" type="date" min="2000-01-01" max="2200-12-31" value={customTo} disabled={!ready || saving}
                  onChange={event => chooseCustom(customFrom, snapped(event.target.value, 'sunday'))} />
              </Field>
            </div>
          )}

          <Field htmlFor="team-goal-applies" label="Applies from" hint="Earlier weeks keep the goal they had.">
            <Select id="team-goal-applies" value={appliesFrom} onChange={setAppliesFrom} options={mondayOptions}
              placeholder={span ? 'Choose a week' : 'Choose the weeks first'} disabled={!ready || saving || mondays.length === 0} />
          </Field>

          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <p className="text-sm text-foreground">
              {span && weeks ? `${weeks} week${weeks === 1 ? '' : 's'}: ${spanLabel(appliesFrom, span.to)}` : 'Choose the weeks the goals cover.'}
            </p>
            <Segmented<EntryUnit>
              ariaLabel="Enter goals"
              value={unit}
              onChange={switchUnit}
              options={[{ value: 'week', label: 'Per week' }, { value: 'period', label: 'For the weeks' }]}
              className="w-full md:w-auto"
              fill
            />
          </div>

          <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
            <Segmented<'raw' | 'weighted'>
              ariaLabel="Which goals"
              value={basis}
              onChange={setBasis}
              options={[{ value: 'raw', label: 'Goals' }, { value: 'weighted', label: 'Weighted goals (optional)' }]}
              className="w-full md:w-auto"
              fill
            />
          </div>
          {basis === 'weighted' && (
            <p className="text-xs text-muted-foreground">Weighted counts carry each role's complexity score. Outreach has no role, so it has no weighted goal.</p>
          )}

          <div className="flex flex-col gap-2 rounded-md border border-border/60 p-3 md:flex-row md:items-end">
            <Field htmlFor="goal-fill-measure" label="Set for everyone shown" className="md:w-48">
              <Select
                id="goal-fill-measure"
                value={gridMeasures.includes(fillMeasure) ? fillMeasure : gridMeasures[0]}
                onChange={value => setFillMeasure(value as GoalMeasure)}
                options={gridMeasures.map(m => ({ value: m, label: GOAL_MEASURE_LABELS[m] }))}
                disabled={!ready || saving}
              />
            </Field>
            <Field htmlFor="goal-fill-value" label={`Each, ${unitWord}`} error={fillText.trim() ? fillState.error : null} className="md:w-40">
              <Input id="goal-fill-value" type="text" inputMode="decimal" placeholder="Blank clears" value={fillText} disabled={!ready || saving}
                onChange={event => setFillText(event.target.value)} />
            </Field>
            <Button variant="secondary" className="w-full md:w-auto" disabled={!ready || saving || (!!fillText.trim() && !!fillState.error) || shown.length === 0} onClick={fill}>
              {`Apply to ${shown.length} ${shown.length === 1 ? 'person' : 'people'}`}
            </Button>
          </div>

          {phone ? (
            <>
              {/* Pinned while the cards scroll: who to find, and what the team
                  adds up to. When cramped the search stays in the same place in
                  the tree (so typing in it keeps focus as the keyboard rises)
                  but scrolls away, and the totals alone are pinned on one line. */}
              <div
                ref={cramped ? undefined : pinnedRef}
                data-testid="team-goal-search-bar"
                className={cramped ? undefined : 'sticky -top-3 z-10 -mx-4 space-y-2 border-b border-border/60 bg-background/90 px-4 py-2 backdrop-blur-xl'}
              >
                <Input aria-label="Find a person" placeholder="Find a person" type="search" enterKeyHint="search" value={search} onChange={event => setSearch(event.target.value)} />
                {!cramped && totalsLine}
              </div>
              {cramped && (
                <div ref={pinnedRef} data-testid="team-goal-pinned" className="sticky -top-3 z-10 -mx-4 border-b border-border/60 bg-background/90 px-4 py-1.5 backdrop-blur-xl">
                  {totalsLine}
                </div>
              )}
              {sortedShown.length === 0 ? (
                <p className="p-3 text-sm text-muted-foreground">{needle ? 'No one matches.' : 'No recruiter or sourcer is on the board.'}</p>
              ) : (
                <ul className="space-y-2" aria-label="Goals by person">
                  {sortedShown.map(person => (
                    <li key={person.userId} className="rounded-xl border border-border/60 bg-muted/20 p-3">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="min-w-0 truncate text-sm font-medium text-foreground" {...personLineProps(person.userId, linesOn)}>{person.name}</span>
                        {person.role !== 'Recruiter' && <span className="shrink-0 text-xs text-muted-foreground">{person.role}</span>}
                      </div>
                      <div className="mt-2 grid grid-cols-3 gap-2">
                        {gridMeasures.map(m => (
                          <div key={m} className="min-w-0">
                            <span aria-hidden="true" className="block truncate text-xs text-muted-foreground">{GOAL_MEASURE_LABELS[m]}</span>
                            {goalInput(person, m, 'mt-1 w-full text-right tabular-nums')}
                          </div>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          ) : (
          <>
          {/* Pinned while the grid scrolls, as on a phone: who to find, and
              what each measure adds up to for the team, so 78 rows of boxes
              never lose their column names. */}
          <div data-testid="team-goal-search-bar" className="sticky -top-3 z-10 -mx-4 space-y-2 border-b border-border/60 bg-background/90 px-4 py-2 backdrop-blur-xl md:-top-6 md:-mx-6 md:px-6">
            <div className="w-full md:w-64">
              <Input aria-label="Find a person" placeholder="Find a person" value={search} onChange={event => setSearch(event.target.value)} />
            </div>
            {totalsLineFor('team-goal-bar-total')}
          </div>
          <DataTableV2<GridRow>
            columns={gridColumns}
            data={sortedShown.map(person => ({ person }))}
            keyExtractor={r => (r.total ? 'team-total' : r.person.userId)}
            rowLabel={r => (r.total ? 'Team goal' : r.person.name)}
            sortColumn={gridSort.column}
            sortDirection={gridSort.direction}
            onSort={(column, direction) => setGridSort({ column, direction })}
            footerRows={[{ person: { userId: 'team-total', name: 'Team goal', role: '' }, total: true }]}
            noEvidence="Goals are entered by an admin, not counted from records; the team goal is the sum of everyone's."
            density="compact"
            minWidth={basis === 'raw' ? '760px' : '660px'}
            fixedLayout={false}
            mobileCards={{ titleKey: 'name', primaryKeys: gridMeasures as unknown as string[], disclosureLabel: 'All goals' }}
            emptyState={<p className="p-3 text-sm text-muted-foreground">{needle ? 'No one matches.' : 'No recruiter or sourcer is on the board.'}</p>}
          />
          </>
          )}
          {invalid && <p id={INVALID_MESSAGE_ID} className="text-xs text-destructive" role="alert">{invalidSentence}</p>}

          {goals.revisions.length > 0 && (
            <Disclosure summary={`Earlier goals (${goals.revisions.length} revision${goals.revisions.length === 1 ? '' : 's'})`}>
              <DataTableV2
                columns={columns}
                data={sortedRevisions}
                keyExtractor={r => String(r.revision)}
                sortColumn={sort.column}
                sortDirection={sort.direction}
                onSort={(column, direction) => setSort({ column, direction })}
                noEvidence="Each row is a saved revision of everyone's goals, entered by an admin; the targets shown are the team's sums. Nothing here is counted from records."
                density="compact"
                minWidth="900px"
                mobileCards={{ titleKey: 'revision', subtitleKey: 'span', badgeKey: 'label', primaryKeys: ['screens', 'hires'], disclosureLabel: 'All targets' }}
              />
            </Disclosure>
          )}

          {phone && (
            <Button variant="ghost" className="w-full text-destructive hover:text-destructive" disabled={!canClear} onClick={() => setConfirmClear(true)}>
              Clear goals from this week
            </Button>
          )}
        </div>
      </GlassModal>

      {guard.dialog}

      <ConfirmDialog
        open={confirmClear}
        title="Clear everyone's goals from this week?"
        confirmLabel="Clear goals"
        tone="danger"
        busy={saving}
        onConfirm={() => void clear()}
        onCancel={() => setConfirmClear(false)}
      >
        {`This saves a new revision with no goals from the week of ${dayLabel(thisMonday)} on. Earlier weeks keep the goal they had, and every revision stays in the history.`}
      </ConfirmDialog>
    </>
  );
}
