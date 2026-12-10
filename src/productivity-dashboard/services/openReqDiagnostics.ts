import type { Candidate, Event, Requisition } from '../types/entities';
import type { OperationalStageBaseline } from './openReqStageBaselines';
import type { OpenReqRow, OperationalSignal, StageAgingEvidence } from './openReqStatusService';
import { currentOperationalStageEntry, isOperationalSignal, validOperationalDate } from './openReqStatusService';
import { openReqStageLabel } from './openReqScan';
import { formatUTCDate } from '../types/onTrackPlanTypes';
import { calendarDays } from '../../shared/calendarDays';

export function reportedRequisitionAge(req: Requisition, cutoff: Date): number | null {
  const opened = validOperationalDate(req.opened_at, cutoff);
  if (!opened) return null;
  return calendarDays(cutoff, opened);
}

export function summarizeReportedAge(rows: OpenReqRow[], cutoff: Date) {
  const unique = [...new Map(rows.filter(row => row.condition !== 'Paused').map(row => [row.req.req_id, row])).values()];
  const ages = unique.map(row => reportedRequisitionAge(row.req, cutoff)).filter((age): age is number => age !== null).sort((first, second) => first - second);
  const middle = Math.floor(ages.length / 2);
  return { eligible: ages.length, total: unique.length, median: ages.length ? ages.length % 2 ? ages[middle] : (ages[middle - 1] + ages[middle]) / 2 : null };
}

export function activeSourceMix(applications: Candidate[]) {
  const seen = new Set<string>();
  const sources = new Map<string, number>();
  for (const application of applications) {
    const key = JSON.stringify([application.req_id, application.candidate_id]);
    if (seen.has(key)) continue;
    seen.add(key);
    const source = typeof application.source === 'string' && application.source.trim() ? application.source.trim() : 'Unknown';
    sources.set(source, (sources.get(source) || 0) + 1);
  }
  return [...sources].map(([source, count]) => ({ source, count, share: seen.size ? count / seen.size : 0 })).sort((first, second) => second.count - first.count || first.source.localeCompare(second.source));
}

type BaselineLookup = (req: Requisition, stage: string) => OperationalStageBaseline | null;

/** The event history a build read its stage ages from; passed so a finding can carry each application's age. */
export interface StageAgeHistory {
  events: Event[];
  cutoff: Date;
}

export function addStageAgeSignals(rows: OpenReqRow[], buildLookup: () => BaselineLookup, configuredRatio = 1.5, history?: StageAgeHistory): OpenReqRow[] {
  const ratio = Number.isFinite(configuredRatio) && configuredRatio > 1 ? configuredRatio : 1.5;
  let lookup: BaselineLookup | undefined;
  // Findings whose applications get their ages once every row is read: one
  // pass over the events for the few applications in flagged stages.
  const pending: { evidence: StageAgingEvidence; applications: Candidate[] }[] = [];
  const result = rows.map((row): OpenReqRow => {
    if (row.condition === 'Paused') return row;
    const signals: OperationalSignal[] = [];
    for (const stage of row.stages) {
      if (stage.canonical === 'Unmapped' || stage.count === 0 || stage.knownAgeCount !== stage.count || stage.medianAge === null) continue;
      lookup ??= buildLookup();
      const baseline = lookup(row.req, stage.name);
      if (!baseline || baseline.sampleSize < 30 || baseline.medianDays <= 0 || !Number.isFinite(baseline.medianDays) || stage.medianAge <= baseline.medianDays * ratio) continue;
      const stageAging: StageAgingEvidence = {
        stage: stage.name, medianAge: stage.medianAge, oldestAge: stage.oldestAge, usualDays: baseline.medianDays, ratio,
        cohort: baseline.cohort, sampleSize: baseline.sampleSize, periodStart: baseline.periodStart, periodEnd: baseline.periodEnd,
      };
      if (history) pending.push({ evidence: stageAging, applications: row.applications });
      signals.push({
        id: `stage-aging:${stage.name}`, title: `${openReqStageLabel(stage.name)}: longer than the historical comparison`, count: stage.count,
        excessDays: stage.medianAge - baseline.medianDays,
        detail: `Median current age ${stage.medianAge} days versus ${baseline.medianDays.toFixed(1)} days historically (${(stage.medianAge / baseline.medianDays).toFixed(1)}×; investigation threshold ${ratio}×). ${stage.count} applications with known ages; oldest ${stage.oldestAge ?? 'unknown'} days. ${baseline.cohort}; ${baseline.sampleSize} completed intervals, ${formatUTCDate(new Date(baseline.periodStart))} through ${formatUTCDate(new Date(baseline.periodEnd))}. Active waiting times and completed intervals are different populations, not a forecast or proof of fault.`,
        action: 'Review the stage evidence with the hiring team and agree the next step. No individual owner is inferred.',
        stageAging,
      });
    }
    return signals.length ? { ...row, signals: [...row.signals, ...signals], condition: 'Needs attention' } : row;
  });
  if (history && pending.length) attachStageAges(pending, history);
  return result;
}

/**
 * Each flagged stage's waiting applications with their ages, read the way the
 * inventory read them (the verified current-stage entry), so the dots on the
 * chart are the applications behind the median. Unknown stays null, never 0.
 * Applications are named by position in the row's list, so a finding carries
 * no application id into a shared payload.
 */
function attachStageAges(pending: { evidence: StageAgingEvidence; applications: Candidate[] }[], { events, cutoff }: StageAgeHistory) {
  const members = pending.map(({ evidence, applications }) => applications.flatMap((candidate, index) => (candidate.current_stage || 'Unknown stage') === evidence.stage ? [{ candidate, index }] : []));
  const wanted = new Set(members.flatMap(list => list.map(member => member.candidate.candidate_id)));
  const eventsByApplication = new Map<string, Event[]>();
  for (const event of events) {
    if (!wanted.has(event.candidate_id)) continue;
    const bucket = eventsByApplication.get(event.candidate_id);
    if (bucket) bucket.push(event); else eventsByApplication.set(event.candidate_id, [event]);
  }
  pending.forEach(({ evidence }, at) => {
    evidence.applications = members[at].map(({ candidate, index }) => {
      const entered = currentOperationalStageEntry(candidate, eventsByApplication.get(candidate.candidate_id) || [], cutoff);
      return { index, age: entered ? calendarDays(cutoff, entered) : null, enteredAt: entered ? entered.toISOString() : null };
    });
  });
}

/**
 * One plain sentence for a role's next conversation (OD-48), from the numbers
 * the signal already carries. The signal's own detail keeps the method and
 * its caveats; null when the signal has no plain form.
 */
export function operationalSignalSummary(row: OpenReqRow, signal: OperationalSignal): string | null {
  if (signal.id === 'no-movement') {
    return row.movementBusinessDays === null ? null : `No application has a recorded stage move in ${row.movementBusinessDays} weekdays.`;
  }
  if (signal.id.startsWith('stage-aging:') && signal.excessDays !== undefined) {
    const stage = row.stages.find(item => `stage-aging:${item.name}` === signal.id);
    if (!stage || stage.medianAge === null) return null;
    const usual = stage.medianAge - signal.excessDays;
    if (!(usual > 0)) return null;
    return `Applications in ${openReqStageLabel(stage.name)} have waited a median ${stage.medianAge} days, about ${(stage.medianAge / usual).toFixed(1)}× the usual ${usual.toFixed(1)} days.`;
  }
  return null;
}

/**
 * A signal's action split for the plain view: the first sentence is the ask;
 * any sentence after it is a caveat ("This does not establish fault.") that
 * sits with the method in the disclosure.
 */
export function splitSignalAction(action: string): { ask: string; caveat: string } {
  const end = action.indexOf('. ');
  if (end < 0) return { ask: action, caveat: '' };
  return { ask: action.slice(0, end + 1), caveat: action.slice(end + 2).trim() };
}

export interface OpenReqNextStep {
  id: string;
  category: 'operational' | 'coverage';
  title: string;
  action: string;
  rows: OpenReqRow[];
  evidence: string[];
  rankDays: number;
  rankGroup: number;
  affected: number;
}

export function buildOpenReqNextSteps(rows: OpenReqRow[]): OpenReqNextStep[] {
  const steps = new Map<string, OpenReqNextStep>();
  const uniqueRows = new Map(rows.map(row => [row.req.req_id, row]));
  for (const row of uniqueRows.values()) {
    const seenSignals = new Set<string>();
    for (const signal of row.signals) {
      if (seenSignals.has(signal.id)) continue;
      seenSignals.add(signal.id);
      const operational = isOperationalSignal(signal);
      if (operational && row.condition === 'Paused') continue;
      const key = operational ? JSON.stringify([row.req.req_id, signal.id]) : signal.id;
      const previous = steps.get(key);
      if (previous) { previous.rows.push(row); previous.affected += signal.count ?? 0; continue; }
      steps.set(key, { id: key, category: operational ? 'operational' : 'coverage', title: signal.title, action: signal.action, rows: [row], evidence: [signal.detail], rankGroup: signal.id.startsWith('stage-aging:') ? 0 : operational ? 1 : 2, rankDays: signal.excessDays ?? (signal.id === 'no-movement' ? row.movementBusinessDays ?? 0 : 0), affected: signal.count ?? 0 });
    }
  }
  return [...steps.values()].sort((first, second) => first.rankGroup - second.rankGroup || second.rankDays - first.rankDays || second.affected - first.affected || first.id.localeCompare(second.id));
}
