/**
 * Scorecards to chase, grouped by who owes them. Groups collapse (all
 * closed by default: on a large tenant this is hundreds of rows), and the
 * list filters by text and to the escalations alone. Which recruiters'
 * roles it covers is the master Recruiters filter's job (it scopes the reqs
 * by owner before the report is built), so the list has no picker of its
 * own. Every row carries the role, the recruiter and the link into the ATS
 * record. Names open their pages: the person's in the group's header (the
 * header's toggle lies under it), each row's role and recruiter.
 */
import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
import { EmptyStateV2 } from '../EmptyStateV2';
import { LabelTitle } from '../HeadingsV2';
import { Badge, Button, Chip, Input } from '../../common/controls';
import { NA } from '../format';
import type { ChaseItem, InterviewerLoadConfig } from '../../../services/interviewerLoadService';
import { candidateRowLabel } from '../../../services/atsLinks';
import { CandidateLabel, CandidateNamesScope } from '../common/CandidateLabel';
import { useIsMobile } from '../../../hooks/useIsMobile';
import { EntityLink } from '../common/EntityLink';

type Mask = (v: string, k: 'name') => string;
const overdue = (h: number) => (h >= 48 ? `${Math.round(h / 24)}d` : `${Math.round(h)}h`);

interface Group { interviewerId: string; name: string; items: ChaseItem[]; escalate: number }

export function groupChase(chase: ChaseItem[]): Group[] {
  const byInterviewer = new Map<string, ChaseItem[]>();
  for (const c of chase) {
    const list = byInterviewer.get(c.interviewerId); if (list) list.push(c); else byInterviewer.set(c.interviewerId, [c]);
  }
  return [...byInterviewer.values()]
    .map(items => ({ interviewerId: items[0].interviewerId, name: items[0].interviewerName, items: [...items].sort((a, b) => b.hoursOverdue - a.hoursOverdue), escalate: items.filter(i => i.escalate).length }))
    .sort((a, b) => b.items.length - a.items.length || b.items[0].hoursOverdue - a.items[0].hoursOverdue);
}

/** `config` says when a scorecard is chased (chaseAfterHours), as the report counted it. */
export function ChaseList({ chase, config, mask }: { chase: ChaseItem[]; config: Pick<InterviewerLoadConfig, 'chaseAfterHours'>; mask: Mask }) {
  const [query, setQuery] = useState('');
  const [escalateOnly, setEscalateOnly] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  // A phone gives the search its own row, then Escalate only with Expand all.
  const isMobile = useIsMobile();

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return chase.filter(c => {
      if (escalateOnly && !c.escalate) return false;
      if (!q) return true;
      return [c.interviewerName, c.reqTitle, c.kit ?? '', c.recruiterName ?? '', candidateRowLabel(null, c.candidateId)].join(' ').toLowerCase().includes(q);
    });
  }, [chase, query, escalateOnly]);
  const groups = useMemo(() => groupChase(filtered), [filtered]);
  // Only the rows on screen are resolved: groups are collapsed by default.
  const visibleCandidateIds = useMemo(
    () => groups.filter(g => expanded.has(g.interviewerId)).flatMap(g => g.items.map(i => i.candidateId)),
    [groups, expanded],
  );
  const filtering = query.trim() !== '' || escalateOnly;
  const allOpen = groups.length > 0 && groups.every(g => expanded.has(g.interviewerId));

  const toggle = (id: string) => setExpanded(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });

  const search = <Input leadingIcon={Search} value={query} onChange={e => setQuery(e.target.value)} placeholder="Interviewer, role, kit, recruiter or candidate" aria-label="Filter scorecards to chase" wrapperClassName={isMobile ? undefined : 'md:w-80'} />;
  const escalateChip = <Chip selected={escalateOnly} onClick={() => setEscalateOnly(v => !v)} className={isMobile ? 'shrink-0 whitespace-nowrap' : undefined}>Escalate only</Chip>;
  const expandAll = (
    <Button variant="ghost" size="sm" onClick={() => setExpanded(allOpen ? new Set() : new Set(groups.map(g => g.interviewerId)))} disabled={groups.length === 0} className={isMobile ? 'shrink-0' : undefined}>
      {allOpen ? 'Collapse all' : 'Expand all'}
    </Button>
  );

  return (
    <section>
      <LabelTitle className="mb-3 pb-2 border-b border-border/50">
        Scorecards to chase ({filtered.length}{filtering ? ` of ${chase.length}` : ''}, {groups.length} {groups.length === 1 ? 'person' : 'people'})
      </LabelTitle>
      {chase.length === 0 ? <EmptyStateV2 size="sm" tone="success" title="Nothing to chase" description={`No scorecard is more than ${config.chaseAfterHours} hours overdue.`} /> : (
        <>
          {isMobile ? (
            <div className="mb-3 space-y-2">
              {search}
              <div className="flex items-center gap-2">
                {escalateChip}
                {expandAll}
              </div>
            </div>
          ) : (
          <div className="flex flex-col gap-2 md:flex-row md:items-center mb-3">
            {search}
            <div className="flex flex-wrap items-center gap-2">
              {escalateChip}
              {expandAll}
            </div>
          </div>
          )}
          {groups.length === 0 ? <p className="text-sm text-muted-foreground">Nothing matches these filters.</p> : (
            <CandidateNamesScope candidateIds={visibleCandidateIds}>
            <ul className="space-y-2">
              {groups.map(g => {
                const open = expanded.has(g.interviewerId);
                const panelId = `chase-${g.interviewerId}`;
                const owedLine = `${g.items.length} ${g.items.length === 1 ? 'scorecard' : 'scorecards'} owed · oldest ${overdue(g.items[0].hoursOverdue)} overdue`;
                return (
                  <li key={g.interviewerId} className="glass-panel">
                    <div className="relative">
                      {/* The toggle lies under the header line, so the name above it opens their page. */}
                      <button
                        type="button"
                        className="absolute inset-0 w-full rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring/50 hover:bg-muted/30 transition-colors"
                        aria-expanded={open}
                        aria-controls={panelId}
                        aria-label={`${mask(g.name, 'name')}: ${owedLine}${g.escalate > 0 ? `, ${g.escalate} to escalate` : ''}`}
                        onClick={() => toggle(g.interviewerId)}
                      />
                      <div className="pointer-events-none relative min-h-[44px] px-3 py-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                        {open ? <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" /> : <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" aria-hidden="true" />}
                        <span className="pointer-events-auto text-sm font-medium text-foreground"><EntityLink kind="interviewer" id={g.interviewerId} from="Interviewers">{mask(g.name, 'name')}</EntityLink></span>
                        <span className="text-xs text-muted-foreground tabular-nums" aria-hidden="true">{owedLine}</span>
                        {g.escalate > 0 && <Badge tone="destructive" aria-hidden="true">{g.escalate} to escalate</Badge>}
                      </div>
                    </div>
                    {open && (
                      <ul id={panelId} className="divide-y divide-border/40 px-3 pb-2">
                        {g.items.map(c => (
                          <li key={`${c.candidateId}-${c.endedAt.toISOString()}`} className="py-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-sm">
                            <span className="text-foreground"><EntityLink kind="role" id={c.reqId} from="Interviewers">{c.reqTitle}</EntityLink></span>
                            <span className="text-xs text-muted-foreground">{c.kit ?? 'Interview'} · recruiter {c.recruiterName ? <EntityLink kind="recruiter" id={c.recruiterId} from="Interviewers">{mask(c.recruiterName, 'name')}</EntityLink> : NA}</span>
                            <CandidateLabel candidateId={c.candidateId} atsCandidateId={c.atsCandidateId} className="text-xs" />
                            <span className="ml-auto tabular-nums text-xs text-muted-foreground" title={`Interview ended ${c.endedAt.toLocaleString()}`}>{overdue(c.hoursOverdue)} overdue</span>
                            {c.escalate && <Badge tone="destructive">Escalate</Badge>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
            </CandidateNamesScope>
          )}
        </>
      )}
    </section>
  );
}
