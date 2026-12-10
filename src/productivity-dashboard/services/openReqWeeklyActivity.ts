import { startOfWeek, subWeeks, addWeeks, addDays, format } from 'date-fns';
import type { ApplicationJourney, ReqPipelineEvidence } from './openReqPipelineEvidence';
import { STAGE_COLORS, STATUS_COLORS } from '../chartColors';

export function openReqWeeklyActivity(evidence: ReqPipelineEvidence, cutoff: Date, weeks: number, openedAt?: Date | null) {
  const lastWeek = startOfWeek(cutoff);
  const earliest = subWeeks(lastWeek, weeks - 1);
  const series = evidence.stages.filter(stage => stage.key !== 'Other' && (!evidence.visibleStageKeys || evidence.visibleStageKeys.includes(stage.key))).map(stage => ({ key: stage.key as string, label: stage.label, color: STAGE_COLORS[stage.key], visits: stage.ever.map(journey => ({ journey, at: journey.reached.get(stage.key)?.first })) }));
  series.push({ key: 'accepted', label: 'Accepted', color: STAGE_COLORS.HIRED, visits: evidence.accepted.map(journey => ({ journey, at: journey.acceptedAt })) });
  // Candidate outcomes, not stages: the candidate said no to an offer, or left before one.
  series.push({ key: 'declined', label: 'Declined', color: STATUS_COLORS.critical, visits: (evidence.declined || []).map(journey => ({ journey, at: journey.declinedAt })) });
  series.push({ key: 'withdrew', label: 'Withdrew', color: STAGE_COLORS.WITHDRAWN, visits: (evidence.withdrew || []).map(journey => ({ journey, at: journey.withdrewAt })) });
  let firstActivity = openedAt && Number.isFinite(openedAt.getTime()) && openedAt <= cutoff ? openedAt : null;
  for (const item of series) for (const { at } of item.visits) {
    if (at && Number.isFinite(at.getTime()) && at <= cutoff && (!firstActivity || at < firstActivity)) firstActivity = at;
  }
  const start = firstActivity && firstActivity > earliest ? startOfWeek(firstActivity) : earliest;
  const rows: { key: string; label: string; endLabel: string; partial: boolean; counts: Record<string, number>; people: Record<string, ApplicationJourney[]> }[] = [];
  for (let week = start; week <= lastWeek; week = addWeeks(week, 1)) {
    // The week's last counted day: the seventh day, or the cutoff itself for
    // the current partial week. A drilldown must not name days it cannot count.
    const last = addDays(week, 6);
    rows.push({ key: format(week, 'yyyy-MM-dd'), label: format(week, 'MMM d'), endLabel: format(last > cutoff ? cutoff : last, 'MMM d'), partial: week.getTime() === lastWeek.getTime(), counts: Object.fromEntries(series.map(item => [item.key, 0])), people: Object.fromEntries(series.map(item => [item.key, []])) });
  }
  const byWeek = new Map(rows.map(row => [row.key, row]));
  let undated = 0;
  for (const item of series) {
    const seen = new Set<string>();
    for (const { journey, at } of item.visits) {
      const identity = JSON.stringify([journey.candidate.req_id, journey.candidate.candidate_id]);
      if (seen.has(identity)) continue;
      seen.add(identity);
      if (!at || !Number.isFinite(at.getTime())) { undated++; continue; }
      if (at > cutoff) continue;
      const row = byWeek.get(format(startOfWeek(at), 'yyyy-MM-dd'));
      if (!row) continue;
      row.counts[item.key]++;
      row.people[item.key].push(journey);
    }
  }
  return { series: series.map(({ key, label, color }) => ({ key, label, color })), rows, undated };
}
