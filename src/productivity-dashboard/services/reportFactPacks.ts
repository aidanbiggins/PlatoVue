/**
 * "So what?" fact packs for the Interviewers and Sourcers reports.
 *
 * The copilot only reads what is here — it computes nothing — so each pack
 * carries the numbers the screen shows, in the words the screen uses, plus
 * the report's own caveats. People are employees, not candidates; their
 * names pass through the masking provider so privacy mode holds. No
 * candidate is named. Juicebox outreach on the Sourcers pack carries counts
 * only: no email and no Juicebox user key.
 */

import type { PageFactPack } from '../types/soWhatTypes';
import type { MetricFilters } from '../types';
import type { OutreachSummary } from '../types/outreach';
import type { InterviewerLoadReport, InterviewerRow } from './interviewerLoadService';
import type { SourcerReport, SourcerRow } from './sourcerReportService';
import { OUTREACH_LABELS } from './outreachService';
import { collectKeyPaths } from './soWhatScrubber';

type Mask = (v: string, k: 'name') => string;

const pct = (n: number | null | undefined) => (n == null ? null : Math.round(n * 100));
const one = (n: number | null | undefined) => (n == null ? null : Math.round(n * 10) / 10);
const day = (d: Date) => d.toISOString().slice(0, 10);

function quality(sample: number): PageFactPack['data_quality'] {
  if (sample >= 50) return 'HIGH';
  if (sample >= 10) return 'MEDIUM';
  if (sample > 0) return 'LOW';
  return 'INSUFFICIENT';
}

function filterContext(filters: MetricFilters | undefined, period: { start: Date; end: Date }): PageFactPack['filter_context'] {
  return {
    date_range: { start: day(period.start), end: day(period.end) },
    recruiters: filters?.recruiterIds,
    functions: filters?.functions,
  };
}

// ── Interviewers ────────────────────────────────────────────────────────

function interviewerSummary(r: InterviewerRow, mask: Mask) {
  return {
    name: mask(r.name, 'name'),
    hiring_manager: r.isHiringManager,
    interviews_in_range: r.volume.period.interviews,
    interviews_last_7d: r.volume.last7.interviews,
    hours_in_range: r.volume.period.hours,
    // The part of hours_in_range that is estimated (no booked length), and the interviews with no known length.
    hours_estimated_in_range: r.volume.period.hoursEstimated,
    interviews_length_unknown_in_range: r.volume.period.hoursUnknown,
    share_of_org_pct: pct(r.volume.period.share),
    booked_next_14d_hours: r.booked.next14.hours,
    budget_hours_per_week: r.capacity.budgetHours,
    budget_used_pct: pct(r.capacity.usedPct),
    hours_last_4_weeks: r.capacity.hours4,
    hours_estimated_last_4_weeks: r.capacity.hours4Estimated,
    // Interviews in the four weeks with no known length, left out of hours_last_4_weeks; budget_used_pct is null when all of them are.
    interviews_length_unknown_last_4_weeks: r.capacity.hours4Unknown,
    scorecards_owed: r.quality.owed,
    scorecards_submitted: r.quality.submitted,
    scorecard_completion_pct: pct(r.quality.completionRate),
    scorecard_latency_median_hours: one(r.quality.latencyMedianHours),
    scorecards_over_48h_pct: pct(r.quality.overBadPct),
    skew_vs_panel_pts: r.quality.skew == null ? null : Math.round(r.quality.skew * 100),
    calibration_pct: pct(r.quality.calibration),
    days_since_last_interview: r.capacity.daysSinceLast,
    kits_active: r.capacity.kitsActive,
  };
}

/** An interview held in the window or the last week, one booked ahead, or a scorecard owed: the report's own rule for a row, before hosted sittings. */
const hasInterviewLoad = (r: InterviewerRow) =>
  r.volume.period.interviews > 0 || r.volume.last7.interviews > 0 || r.booked.next28.interviews > 0 || r.quality.owed > 0;

export function buildInterviewerFactPack(
  report: InterviewerLoadReport,
  view: string,
  selected: InterviewerRow | null,
  mask: Mask,
  filters?: MetricFilters
): PageFactPack {
  const o = report.org;
  const f = report.fairness;
  const trend = f.giniTrend.filter(t => t.gini !== null);
  // Interviewers: people with interview load in the window. Someone on the
  // page only for a hosted sitting (a lunch, a walk-out) is not one.
  const interviewers = report.interviewers.filter(hasInterviewLoad);
  const byInterviews = [...interviewers].sort((a, b) => b.volume.period.interviews - a.volume.period.interviews);
  const withOwed = interviewers.filter(r => r.quality.owed >= 3 && r.quality.latencyMedianHours != null);
  const chaseByPerson = new Map<string, { name: string; owed: number; escalate: number }>();
  for (const c of report.chase) {
    const e = chaseByPerson.get(c.interviewerId) ?? { name: mask(c.interviewerName, 'name'), owed: 0, escalate: 0 };
    e.owed++; if (c.escalate) e.escalate++;
    chaseByPerson.set(c.interviewerId, e);
  }
  const data = {
    window: { start: day(report.period.start), end: day(report.period.end), days: report.period.days, note: 'Volume, hours, scorecards, concentration, fragility and the chase list are measured over the window; booked load looks four weeks ahead from today; budget use is the trailing four weeks. Hours are booked slot lengths plus estimates: an interview held with no booked length is counted at the interviewer\'s own median booked length for that stage, else the org\'s median. The *_estimated_* keys are the estimated part; never present it as measured. The *_length_unknown_* keys count interviews with no length to go by: they are left out of the hours, never counted as 0 h. Booked hours ahead are booked slots only.' },
    view,
    org: {
      interviews_in_range: o.interviews.period,
      interviews_last_7d: o.interviews.last7,
      interviewer_hours_in_range: o.hours.period,
      interviewer_hours_estimated_in_range: o.hoursEstimated.period,
      interviewer_hours_last_7d: o.hours.last7,
      interviewer_hours_estimated_last_7d: o.hoursEstimated.last7,
      // Interviewer-interviews with no known length (no booked length, nothing booked at the stage to estimate from): counted, left out of hours.
      interviews_length_unknown_in_range: o.hoursUnknown.period,
      interviews_length_unknown_last_7d: o.hoursUnknown.last7,
      interviews_recorded_by_scorecard_only: o.recordedByScorecard.period,
      active_interviewers: o.activeInterviewers,
      top_10pct_share_pct: pct(f.top10Share),
      gini: one(f.gini),
      gini_12_weeks_ago: trend.length >= 2 ? one(trend[0].gini) : null,
      gini_latest_week: trend.length >= 2 ? one(trend[trend.length - 1].gini) : null,
      scorecard_completion_pct: pct(o.scorecardCompletion),
      scorecard_latency_median_hours: one(o.latencyMedianHours),
      scorecards_over_48h_pct: pct(o.overBadPct),
      booked_next_14d_hours: o.bookedNext14Hours,
      booked_next_28d_hours: o.bookedNext28Hours,
      over_budget_this_week: o.overBudgetThisWeek,
      fragile_open_reqs: o.fragileReqs,
      default_budget_hours: { individual_contributor: report.config.budgetHoursIc, hiring_manager: report.config.budgetHoursHm },
    },
    by_function: f.byFunction.map(b => ({ function: b.fn, interviews: b.interviews, interviewers: b.interviewers, top_10pct_share_pct: pct(b.top10Share) })),
    heaviest_interviewers: byInterviews.slice(0, 5).map(r => interviewerSummary(r, mask)),
    slowest_scorecards: [...withOwed].sort((a, b) => (b.quality.latencyMedianHours ?? 0) - (a.quality.latencyMedianHours ?? 0)).slice(0, 5).map(r => ({
      name: mask(r.name, 'name'), scorecard_latency_median_hours: one(r.quality.latencyMedianHours), scorecards_over_48h_pct: pct(r.quality.overBadPct), scorecards_owed: r.quality.owed, scorecards_submitted: r.quality.submitted,
    })),
    over_budget_this_week: report.overBudget.map(a => ({
      name: mask(a.name, 'name'), booked_hours: a.bookedHours, budget_hours: a.budgetHours,
      alternates: a.alternates.map(x => ({ name: mask(x.name, 'name'), booked_hours: x.bookedHours, shared_kits: x.sharedKits })),
    })),
    fragile_panels: report.fragility.filter(p => p.fragile).slice(0, 8).map(p => ({
      req: p.reqTitle, kits: p.kits.filter(k => k.activeInterviewers < report.config.kitActiveMinInterviews).map(k => ({ kit: k.kit, active_interviewers: k.activeInterviewers })),
    })),
    scorecards_to_chase: {
      total: report.chase.length,
      people: chaseByPerson.size,
      past_72h: report.chase.filter(c => c.escalate).length,
      top_owers: [...chaseByPerson.values()].sort((a, b) => b.owed - a.owed).slice(0, 5),
    },
    selected_interviewer: selected ? interviewerSummary(selected, mask) : null,
    reschedules: reschedulesBlock(report, mask),
    caveats: report.caveats,
  };
  return {
    page_id: 'diagnose-interviewers',
    page_label: 'Interviewers',
    generated_at: new Date().toISOString(),
    data,
    valid_key_paths: collectKeyPaths(data),
    filter_context: filterContext(filters, report.period),
    data_quality: quality(o.interviews.period),
    sample_sizes: { interviews: o.interviews.period, interviewers: interviewers.length, scorecards_owed: interviewers.reduce((s, r) => s + r.quality.owed, 0) },
  };
}

/** Interview reschedules over the tracked weeks of the window; organizer and interviewer names masked. Null weeks are untracked, never 0. */
function reschedulesBlock(report: InterviewerLoadReport, mask: Mask) {
  const r = report.reschedules;
  if (!r) return null;
  const t = r.totals;
  const person = (b: { key: string; label: string; booked: number; rescheduled: number; rate: number | null }) => ({
    name: b.key ? mask(b.label, 'name') : b.label, booked: b.booked, moved_or_rebooked: b.rescheduled, rate_pct: pct(b.rate),
  });
  return {
    moves_tracked_since: day(r.movesTrackedSince),
    rebookings_tracked_since: r.rebooksTrackedSince ? day(r.rebooksTrackedSince) : null,
    interviews_booked: t.booked,
    moved_or_rebooked: t.rescheduled,
    reschedule_rate_pct: pct(t.rate),
    moves: t.moves,
    rebooked: r.rebooksTrackedSince ? t.rebooked : null,
    // Null, never 0, while a moved interview in the window has no recorded answer.
    moved_after_an_interviewer_declined: t.afterDecline,
    moved_interviews_with_no_decline_record: t.afterDeclineUnknown,
    untracked_interviews_in_window: r.untracked,
    by_week: r.weeks.filter(w => w.tracked).map(w => ({ week_of: day(w.weekStart), booked: w.booked, moved_or_rebooked: w.rescheduled, rate_pct: pct(w.rate) })),
    by_scheduled_by: r.by.scheduler.slice(0, 6).map(person),
    by_interview: r.by.step.slice(0, 6).map(b => ({ interview: b.label, booked: b.booked, moved_or_rebooked: b.rescheduled, rate_pct: pct(b.rate) })),
  };
}

// ── Sourcers ────────────────────────────────────────────────────────────

function sourcerSummary(s: SourcerRow, mask: Mask) {
  return {
    name: mask(s.name, 'name'),
    added: s.added,
    prospects: s.prospectUnknown === s.added ? null : s.prospects,
    reqs: s.reqs,
    functions: s.functions,
    share_of_sourced_pct: pct(s.share),
    screened_pct: pct(s.funnel.added > 0 ? s.funnel.screened / s.funnel.added : null),
    to_hiring_manager_pct: pct(s.funnel.added > 0 ? s.funnel.submitted / s.funnel.added : null),
    hired: s.funnel.hired,
    yield_pct: pct(s.funnel.added > 0 ? s.funnel.hired / s.funnel.added : null),
    inbound_on_same_reqs: { added: s.inbound.added, hired: s.inbound.hired, yield_pct: pct(s.inbound.added > 0 ? s.inbound.hired / s.inbound.added : null) },
    sourced_no_credit_on_same_reqs: s.uncredited ? { added: s.uncredited.added, hired: s.uncredited.hired } : null,
    referrals_on_same_reqs: s.referrals ? { added: s.referrals.added, hired: s.referrals.hired } : null,
    hires_in_range_any_add_date: s.hiresInRange,
    median_days_to_first_screen: s.medianDaysToScreen,
    waiting_for_a_screen: s.unscreened,
    screens_sat: s.screensSat,
  };
}

const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : null);

/**
 * The Juicebox outreach a Sourcers view shows: the window's totals, how
 * people were put into outreach, and the busiest people, names masked.
 * Counts only; no email, no Juicebox user key, no sync error text.
 */
function outreachBlock(summary: OutreachSummary, mask: Mask) {
  const t = summary.totals;
  const weeks = summary.weeks.map(w => w.weekStart);
  const nameOf = (p: OutreachSummary['people'][number]) => (
    p.kind === 'no_owner' ? OUTREACH_LABELS.noOwner : p.name ? mask(p.name, 'name') : OUTREACH_LABELS.notMatched
  );
  return {
    status: summary.status.kind === 'ready' ? 'ok' : summary.status.kind,
    as_of: summary.asOf ? summary.asOf.toISOString() : null,
    // The shown week read longest ago, when the last sync did not read it: its replies are as of read_at, not as_of.
    oldest_week_read: summary.oldestRead ? { week_start: summary.oldestRead.weekStart, read_at: summary.oldestRead.at.toISOString() } : null,
    weeks: {
      first_week: weeks[0] ?? null,
      last_week: weeks[weeks.length - 1] ?? null,
      complete_weeks: weeks.length,
      not_synced_weeks: summary.coverage.notSyncedWeeks,
      capped_weeks: summary.coverage.truncatedWeeks,
      note: 'Weeks run Monday to Sunday in UTC. This week is still running and is left out. A week not synced is unknown, not zero; a capped week passed Juicebox\'s 100-row limit and may be incomplete.',
    },
    totals: t ? {
      put_into_outreach: t.contacted,
      replied_so_far: t.replied,
      reply_rate_so_far_pct: share(t.replied, t.contacted),
      positive_replies_so_far: t.interested,
      scheduling_so_far: t.scheduling,
    } : null,
    by_enrolled_by: t ? {
      by_a_person: t.byEnrolledBy.recruiter,
      by_an_agent_approved: t.byEnrolledBy.agent_approved,
      by_an_agent_no_one_approving: t.byEnrolledBy.agent_auto,
      no_one_approving_share_pct: share(t.byEnrolledBy.agent_auto, t.contacted),
    } : null,
    still_in_sequences: t ? t.stillRunning : null,
    // Put into outreach is final once a week ends, so it alone is compared, and only when every week before was synced.
    prior_weeks: t && summary.prior ? { weeks: weeks.length, put_into_outreach: summary.prior.contacted } : null,
    people: [...summary.people]
      .filter(p => p.totals.contacted > 0)
      .sort((a, b) => b.totals.contacted - a.totals.contacted)
      .slice(0, 8)
      .map(p => ({
        name: nameOf(p),
        matched_to_platovue_person: p.kind === 'matched',
        put_into_outreach: p.totals.contacted,
        replied_so_far: p.totals.replied,
        positive_replies_so_far: p.totals.interested,
        by_agents_no_one_approving: p.totals.byEnrolledBy.agent_auto,
      })),
    filters_not_narrowing: summary.scope.notNarrowedBy,
    not_linked: 'Juicebox counts people put into outreach per person per week. They are not linked to Greenhouse candidates, reqs or sourcer credit, so there is no rate between the two. An agent\'s lead counts for the person who approved it or, when no one did, for the owner of the agent\'s project. Replies are so far: people still in sequences have not answered yet.',
  };
}

export function buildSourcerFactPack(
  report: SourcerReport,
  view: string,
  selected: SourcerRow | null,
  mask: Mask,
  filters?: MetricFilters,
  /** The outreach the view on screen shows (the Outreach view's, or the chosen sourcer's); omit when it shows none. */
  outreach?: OutreachSummary | null,
): PageFactPack {
  const o = report.org;
  const funnel = (f: SourcerReport['org']['sourcedFunnel']) => ({
    added: f.added, screened: f.screened, to_hiring_manager: f.submitted, onsite: f.onsite, offer: f.offered, hired: f.hired,
    screened_pct: pct(f.added > 0 ? f.screened / f.added : null), yield_pct: pct(f.added > 0 ? f.hired / f.added : null),
  });
  const uncovered = report.coverage.filter(c => c.sourcedInRange === 0);
  const u = o.uncreditedSourced;
  const data = {
    window: { start: day(report.period.start), end: day(report.period.end), days: report.period.days, note: 'Sourced = an application credited to someone in Greenhouse whose channel is a sourcing one (Greenhouse source type Prospecting, a source named for sourcing, or a prospect with no other channel named); Added = the day it was created. A credit on a job-board, career-site, agency or internal application is the person who loaded or moved it, not sourcing: those are inbound. Inbound = applicants on the same reqs, same window, that are not sourced, not on a sourcing channel with no credit, and not referrals, credited or not. Referrals are their own group, whoever is credited: a referral a recruiter loaded is still a referral, not sourced. Sourced, no sourcer credit = a sourcing channel but no one credited: its own group, credited to no one.' },
    view,
    org: {
      sourced_added: o.added,
      prospects: o.prospects,
      sourcers: o.sourcers,
      sourced_hires_in_range: o.sourcedHiresInRange,
      median_days_to_first_screen: o.medianDaysToScreen,
      open_reqs: o.openReqs,
      open_reqs_no_application_credited_to_a_sourcer: o.uncoveredOpenReqs,
    },
    sourced_funnel: funnel(o.sourcedFunnel),
    inbound_funnel_same_reqs: funnel(o.inboundFunnel),
    sourced_no_sourcer_credit: u ? {
      added: u.count,
      reached_screen: u.screened,
      funnel_same_reqs: funnel(u.sameReqsFunnel),
      top_req_owners: u.byReqOwner.slice(0, 5).map(r => ({ recruiter: r.recruiterName ? mask(r.recruiterName, 'name') : null, added: r.count })),
    } : null,
    sourcers: report.sourcers.slice(0, 8).map(s => sourcerSummary(s, mask)),
    uncovered_open_reqs: uncovered.slice(0, 8).map(c => ({
      req: c.reqTitle, function: c.fn, recruiter: c.recruiterName ? mask(c.recruiterName, 'name') : null,
      inbound_in_range: c.inboundInRange, sourced_no_credit_in_range: c.uncreditedInRange ?? null,
      last_sourced: c.lastSourcedAt ? day(c.lastSourcedAt) : null,
    })),
    selected_sourcer: selected ? {
      ...sourcerSummary(selected, mask),
      by_req: selected.byReq.slice(0, 8).map(r => ({ req: r.reqTitle, open: r.open, added: r.added, screened: r.screened, hired: r.hired, last_added: day(r.lastAddedAt) })),
      by_week: report.weeks.map((w, i) => ({
        week_of: day(w), added: selected.byWeek[i],
        // The running week is not a drop; the model is told to read it as in progress.
        ...(w.getTime() + 7 * 86400000 > report.period.end.getTime() ? { week_in_progress: true } : {}),
      })),
    } : null,
    ...(outreach ? { outreach: outreachBlock(outreach, mask) } : {}),
    caveats: report.caveats,
  };
  return {
    page_id: 'diagnose-sourcers',
    page_label: 'Sourcers',
    generated_at: new Date().toISOString(),
    data,
    valid_key_paths: collectKeyPaths(data),
    filter_context: filterContext(filters, report.period),
    data_quality: quality(o.added),
    sample_sizes: {
      sourced_added: o.added, sourcers: o.sourcers, inbound_added: o.inboundFunnel.added,
      ...(u ? { sourced_no_sourcer_credit: u.count } : {}),
      ...(outreach?.totals ? { put_into_outreach: outreach.totals.contacted } : {}),
    },
  };
}
