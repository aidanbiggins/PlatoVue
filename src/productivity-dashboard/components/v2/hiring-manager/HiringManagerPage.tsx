/**
 * HiringManagerPage — one hiring manager, at /diagnose/hiring-managers/<id>.
 *
 * The id comes from the address (routes/entityPaths hiringManagerPath); the
 * page never reads or writes the master Hiring managers filter, so a reload
 * or a shared link opens the same person. The sidebar keeps Hiring managers
 * lit. Top to bottom: Back (to the page that opened it); the header (their
 * name, on a phone too, then one line of labeled facts: the departments of
 * their open roles, and how many there are, with any on hold named apart);
 * what to do first (Needs a move, Close to offer,
 * Waiting on them); then what is happening (Their roles, Results in the
 * period, Their interviewing). Live panels read the scoped Open Req build
 * (useEntityBrief) and the Hiring managers page's rollup (useHmWaiting);
 * results read the outcome rules (useHmOutcomes). Every name links to its
 * page and every number opens its rows.
 *
 * Not shown: an id that is a placeholder ("gh-hm-unknown") or that no user
 * and no requisition in the loaded data carries says the person is not
 * found; a member whose admin fixed filters that none of this person's roles
 * fall inside is told they have no access, and sees nothing else.
 */
import React, { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDashboard } from '../../../hooks/useDashboardContext';
import { useMemberAccess } from '../../../hooks/dashboardContextObject';
import { useEntityBrief } from '../../../hooks/useEntityBrief';
import { useMetricsReadiness } from '../../../hooks/useMetricsReadiness';
import { useMask } from '../../../contexts/DataMaskingContext';
import { hasLockedFilters } from '../../../services/memberAccessRules';
import { openReqManagerIds } from '../../../services/openReqStatusService';
import { requisitionEvidence } from '../../../services/outcomeEvidence';
import { getPathFromTab } from '../../../routes/routes';
import { linkablePersonId } from '../../../routes/entityPaths';
import { productivityReportOf } from '../../../types/recruiterProductivityTypes';
import { HIRING_MANAGER_PAGE_HELP } from '../../../help/pageHelp/entities';
import { SubViewHeader } from '../SubViewHeader';
import { useEvidence } from '../evidence';
import { formatDate, formatDateRange } from '../format';
import { EntityLink } from '../common/EntityLink';
import { InAppLink } from '../common/InAppLink';
import { CloseToOfferPanel, NeedsAMovePanel } from '../entity';
import { useBriefEvidence } from '../entity/useBriefEvidence';
import { EntityBack, EntityLoading, EntityNoAccess, EntityNotFound, EntityPageShell, reqInLock } from '../entity/EntityPageShell';
import { departmentsOf, hiringRoleRows, scorecardsOwedBy, splitOnHold } from './hmPageScope';
import { useHmWaiting } from './useHmWaiting';
import { useHmOutcomes } from './useHmOutcomes';
import { HmWaitingPanel } from './HmWaitingPanel';
import { HmRolesPanel } from './HmRolesPanel';
import { HmResultsPanel } from './HmResultsPanel';
import { HmInterviewingPanel } from './HmInterviewingPanel';

const HIRING_MANAGERS_PATH = getPathFromTab('hiring-managers');
const BACK_FALLBACK = { label: 'Back to Hiring managers', to: HIRING_MANAGERS_PATH };
/** One labeled header fact: 44px tall on a phone, the line's height from md up. */
const FACT = 'inline-flex max-w-full items-center gap-1.5 min-h-11 md:min-h-0';

export default function HiringManagerPage({ hmId }: { hmId: string }) {
  const { state, storeWithReviewQueues } = useDashboard();
  // The store Open Req Status reads: review queues kept, the source filter applied.
  const store = storeWithReviewQueues ?? state.dataStore;
  const { mask } = useMask();
  const navigate = useNavigate();
  const lock = useMemberAccess()?.lockedFilters;

  const user = useMemo(() => store.users.find(item => item.user_id === hmId) ?? null, [store.users, hmId]);
  // Every requisition they are a hiring manager on (a role can have several), any status.
  const reqs = useMemo(
    () => store.requisitions.filter(req => req.hiring_manager_id === hmId || openReqManagerIds(req).ids.includes(hmId)),
    [store.requisitions, hmId],
  );
  const loading = state.isLoading && !store.requisitions.length;
  const known = linkablePersonId(hmId) && (!!user || reqs.length > 0);
  const lockedOut = hasLockedFilters(lock) && !reqs.some(req => reqInLock(req, lock));
  const name = user?.name ? mask(user.name, 'name') : 'Unnamed hiring manager';

  const back = <EntityBack fallback={BACK_FALLBACK} />;
  if (loading) return <EntityPageShell back={back}><EntityLoading /></EntityPageShell>;
  if (!known) {
    return (
      <EntityPageShell back={back}>
        <EntityNotFound
          title="Hiring manager not found"
          description="No hiring manager with this id is in the loaded data. They may belong to another workspace, or the link may be incomplete."
          action={{ label: 'Go to Hiring managers', onClick: () => navigate(HIRING_MANAGERS_PATH) }}
        />
      </EntityPageShell>
    );
  }
  if (lockedOut) return <EntityPageShell back={back}><EntityNoAccess title="You don't have access to this hiring manager" /></EntityPageShell>;

  return (
    <EntityPageShell back={back}>
      <HiringManagerBody hmId={hmId} name={name} />
    </EntityPageShell>
  );
}

/** The page once the person is known and inside the member's access: every panel's data is read here. */
function HiringManagerBody({ hmId, name }: { hmId: string; name: string }) {
  const { state, storeWithReviewQueues } = useDashboard();
  const store = storeWithReviewQueues ?? state.dataStore;
  const { filters } = state;
  const lock = useMemberAccess()?.lockedFilters ?? null;
  const { openEvidence } = useEvidence();

  const entity = useEntityBrief({ kind: 'hm', id: hmId });
  const waiting = useHmWaiting(hmId);
  const results = useHmOutcomes(hmId);
  // The pages these links open go Back to this person, by name.
  const evidence = useBriefEvidence(entity.cutoff, name);

  const roles = useMemo(() => (entity.rows ? hiringRoleRows(entity.rows, store.config) : null), [entity.rows, store.config]);
  const departments = useMemo(() => (roles ? departmentsOf(roles) : []), [roles]);
  // Open roles as Open req status counts them: on-hold roles are named beside the count, not in it.
  const counted = useMemo(() => (roles ? splitOnHold(roles) : null), [roles]);

  // Their own owed scorecards, from the metrics Worker's follow-ups.
  const readiness = useMetricsReadiness(state);
  const followUps = productivityReportOf(state)?.followUps?.scorecards ?? null;
  const reqById = useMemo(() => new Map(store.requisitions.map(req => [req.req_id, req])), [store.requisitions]);
  const owed = useMemo(
    () => (readiness.ready && followUps ? scorecardsOwedBy(followUps.owedRows ?? [], hmId, reqById, lock) : null),
    [readiness.ready, followUps, hmId, reqById, lock],
  );

  const rangeLabel = filters.dateRange ? formatDateRange(filters.dateRange.startDate, filters.dateRange.endDate) : 'the selected period';
  const asOfLabel = formatDate(waiting.asOfDate);

  const openRoles = () => {
    if (!counted) return;
    openEvidence(requisitionEvidence({
      title: 'Open roles',
      subtitle: 'Hiring manager',
      description: `The open roles where ${name} is a hiring manager, in your filters, with the candidates in play on each.`,
      label: 'Open roles',
      reqIds: counted.open.map(row => row.req.req_id),
      candidates: counted.open.flatMap(row => row.applications),
      lookup: evidence.lookup,
    }));
  };
  const openOnHold = () => {
    if (!counted) return;
    openEvidence(requisitionEvidence({
      title: 'On hold',
      subtitle: 'Hiring manager',
      description: `The roles where ${name} is a hiring manager that are on hold (paused in the ATS), in your filters, with the candidates on each. They are not counted as open roles.`,
      label: 'On hold',
      reqIds: counted.onHold.map(row => row.req.req_id),
      candidates: counted.onHold.flatMap(row => row.applications),
      lookup: evidence.lookup,
    }));
  };

  const openCount = counted?.open.length ?? 0;
  const onHoldCount = counted?.onHold.length ?? 0;
  // Each fact labeled, as the candidate header labels its own.
  const facts = (
    <dl className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
      {departments.length > 0 && (
        <div className={FACT}>
          <dt className="text-muted-foreground">{departments.length === 1 ? 'Department' : 'Departments'}</dt>
          <dd className="flex min-w-0 flex-wrap items-center gap-x-3">
            {departments.map(department => (
              <EntityLink key={department} kind="department" id={department} from={name}>{department}</EntityLink>
            ))}
          </dd>
        </div>
      )}
      {counted && (
        <div className={FACT}>
          <dt className="text-muted-foreground">Open roles</dt>
          <dd className="flex min-w-0 flex-wrap items-center gap-x-3">
            <InAppLink onClick={openRoles} aria-label={`${openCount} open roles: open them`} className="tabular-nums max-md:min-w-[44px]">
              {openCount.toLocaleString()}
            </InAppLink>
            {onHoldCount > 0 && (
              <InAppLink onClick={openOnHold} aria-label={`${onHoldCount} on hold, not counted: open them`}>
                {/* One span, so the number and its words share one underline. */}
                <span><span className="tabular-nums">+{onHoldCount.toLocaleString()}</span>&nbsp;on hold</span>
              </InAppLink>
            )}
          </dd>
        </div>
      )}
    </dl>
  );

  return (
    <>
      {/* The name is the title; the guide is the Hiring managers article (a name never becomes an address). */}
      {/* On a phone the name stays on screen, on the row with the ? and ⋯. */}
      <SubViewHeader title={name} navId="entity:hiring-manager" helpContent={HIRING_MANAGER_PAGE_HELP} guideArticle="page-hiring-managers" notice={facts} titleOnPhone />
      {/* Their own name reads as plain text in every row: this is their page. */}
      <NeedsAMovePanel brief={entity} from={name} self={hmId} />
      <CloseToOfferPanel brief={entity} from={name} self={hmId} />
      <HmWaitingPanel waiting={waiting} name={name} lookup={evidence.lookup} rangeLabel={rangeLabel} asOfLabel={asOfLabel} />
      <HmRolesPanel
        rows={roles}
        build={entity.build}
        cutoff={entity.cutoff}
        userName={evidence.userName}
        lookup={evidence.lookup}
        from={name}
        onOpenRoles={openRoles}
        onOpenOnHold={openOnHold}
      />
      <HmResultsPanel results={results} name={name} lookup={evidence.lookup} rangeLabel={rangeLabel} />
      <HmInterviewingPanel
        hmId={hmId}
        owed={owed}
        interviewersRecorded={followUps?.interviewerMetadataAvailable ?? true}
        candidateById={evidence.candidateById}
        lookup={evidence.lookup}
        name={name}
        rangeLabel={rangeLabel}
        from={name}
      />
    </>
  );
}
