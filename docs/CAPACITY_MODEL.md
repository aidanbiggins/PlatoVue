# The capacity model (one model, one verdict)

Capacity is **hours per recruiter per week**. `lifecycleWorkloadService.analyzeWorkload()`
is the only model that decides who is over capacity; `weeklyCapacityHours` (40) is the
per-recruiter capacity. `capacityRebalancerService.computeHoursCapacityVerdict()` turns its
output into the single verdict every surface renders:

- **balanced** — no recruiter carries more hours than their capacity.
- **moves** — some recruiters are over, others have room, and the team is under 100%.
- **over_capacity** — the team is at or over 100%, or nobody has room. Only here do the
  hire / reduce-demand / outsource actions appear, and the implied headcount
  (`ceil(hours / 40)`) is shown only when it exceeds the current headcount.
- **unavailable** — hours are not measurable for this data. Say so; never borrow another
  model's verdict.

Surfaces reading this model: **Capacity tab** (`CapacityTabV2` → `TeamWorkloadSummaryV2`,
`RecruiterWorkloadTableV2`, and `RebalanceRecommendationsV2`, which takes the verdict kind for its
empty-state wording), **Rebalancer** (`CapacityRebalancerTabV2` — the Suggested Moves only; the
tiles and the recruiter table live on Capacity), and the Command Center
**Team Capacity panel** (`TeamCapacityPanelV2`, fed hours via
`createTeamCapacityFromWorkload`).

The stage-throughput engine (`computeRecruiterUtilization` / `simulateMoveImpact`) is a
**ranking** engine only: pass `suggestReassignments(input, { hoursLoad })` and it can only
score moves between recruiters the hours verdict already classified. It never decides
whether anyone is over capacity.

**One move engine.** `planRebalanceMoves(analysis, input)` in `capacityRebalancerService` is the only
place a req move is suggested: hours verdict → `suggestReassignments` inside that verdict's sets.
The Capacity tab and the Rebalancer both call it, so they cannot disagree. Capacity shows the
moves in its decision workflow (accept / reject / defer, CSV, meeting pack) through
`suggestionToRecommendation`, which carries the hours-model numbers (each recruiter's utilization,
the req's weekly hours), never the ranker's throughput figures. `rebalanceOptimizer.ts` (the old
greedy engine Capacity used) is no longer called by either page; only the legacy
`capacityFitEngine` still imports it.

**One presentation of the status.** Capacity and the Rebalancer name and colour the five
`getWorkloadStatus` states through `components/v2/workloadStatusTone.ts` (the model's own
labels; critical destructive, overloaded warning, available and underutilized success, balanced neutral; the
under-50% group is labelled "Has room", because grey read as an inactive recruiter). The Capacity table used to colour utilization with its own
1.2 / 1.0 / 0.5 ramp; it now reads the status like everything else on both screens.

**Known threshold drift — for the owner to align.** Two display bands exist over the one
model: `getWorkloadStatus` (types/workloadTypes) at 1.2 / 1.0 / 0.8 / 0.5, and
`TeamCapacityPanelV2` at 100 / 85 / 60 / 30 %. `TeamCapacityPanelV2` therefore calls
86–100 % "stretched" (warning) where the model calls it "balanced", and it filters to
`getActiveRecruiters`, which the Rebalancer does not. These are display bands, not separate
models — the underlying hours are the same.
