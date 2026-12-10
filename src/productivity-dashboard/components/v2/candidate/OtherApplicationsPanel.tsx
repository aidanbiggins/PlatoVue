/**
 * The same person's other applications in the loaded data (the same ATS
 * person id, services/candidateStoryService otherApplications), each opening
 * its own page: the role, when they applied, and where it stands. The whole
 * row opens the application. A role whose title another one here shares
 * (this page's role included) carries its req number under the title, so
 * look-alike rows say which is which (entity/needsAMove applicationNotes).
 */
import React, { useMemo, useState } from 'react';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { DataTableV2, type DataTableColumn } from '../table/DataTableV2';
import type { SortDirection } from '../table/SortableHeaderV2';
import { NA } from '../format';
import { applicationNotes, type ApplicationNoteInput } from '../entity/needsAMove';
import { ReqNumber } from '../entity/ApplicationNote';
import { CANDIDATE_PANEL_HELP } from '../../../help/pageHelp/entities';
import { candidatePath } from '../../../routes/entityPaths';
import { candidateOutcomeOf } from '../../../services/roleInterviewsService';
import type { Candidate, Requisition } from '../../../types/entities';
import { outcomeText } from '../role-page/RoleInterviewsByCandidate';
import { dayText } from './candidateWords';

interface Row { key: string; order: number; application: Candidate; role: string; stands: string }

const roleTitle = (application: Candidate, req: Requisition | undefined): string => (req ? req.req_title || req.req_id : application.req_id);

export function OtherApplicationsPanel({ current, applications, reqById, onOpen }: {
  /** This page's application: a title it shares makes the others show their req number. */
  current: Candidate;
  applications: Candidate[];
  reqById: (reqId: string) => Requisition | undefined;
  /** Opens a page, naming this one for its Back. */
  onOpen: (path: string) => void;
}) {
  const [sort, setSort] = useState<{ column: string; direction: SortDirection }>({ column: 'applied', direction: 'desc' });
  const rows = useMemo<Row[]>(() => applications.map((application, order) => (
    { key: application.candidate_id, order, application, role: roleTitle(application, reqById(application.req_id)), stands: outcomeText(candidateOutcomeOf(application)).text }
  )), [applications, reqById]);
  // Only the req number: every row is the same person, so no row says "also on".
  const notes = useMemo(() => applicationNotes([current, ...applications].map((application): ApplicationNoteInput => {
    const req = reqById(application.req_id);
    return { candidateId: application.candidate_id, atsCandidateId: null, reqId: application.req_id, title: roleTitle(application, req), reqNumber: req?.req_number?.trim() || null };
  })), [current, applications, reqById]);
  const sorted = useMemo(() => {
    const direction = sort.direction === 'asc' ? 1 : -1;
    if (sort.column === 'applied') {
      // The service's order is latest application first, undated last.
      return direction === -1 ? rows : [...rows].sort((a, b) => {
        const at = a.application.applied_at ? a.application.applied_at.getTime() : null;
        const bt = b.application.applied_at ? b.application.applied_at.getTime() : null;
        if (at === null || bt === null) return at === bt ? a.order - b.order : at === null ? 1 : -1;
        return at - bt || a.order - b.order;
      });
    }
    const text = (row: Row) => (sort.column === 'role' ? row.role : row.stands);
    return [...rows].sort((a, b) => direction * text(a).localeCompare(text(b)) || a.order - b.order);
  }, [rows, sort]);

  const columns: DataTableColumn<Row>[] = [
    {
      key: 'role', header: 'Role', sortable: true, width: '45%',
      // Plain text: the row opens this application; its own page links the role.
      render: row => (
        <>
          <span>{row.role}</span>
          <ReqNumber note={notes.get(row.application.candidate_id)} />
        </>
      ),
    },
    { key: 'applied', header: 'Applied', sortable: true, width: '20%', render: row => <span className="tabular-nums">{row.application.applied_at ? dayText(row.application.applied_at) : NA}</span> },
    { key: 'stands', header: 'Where it stands', sortable: true, width: '35%', render: row => row.stands },
  ];

  return (
    <section className="glass-panel p-4" aria-label="Other applications">
      <SectionHeaderV2 title="Other applications" help={CANDIDATE_PANEL_HELP.otherApplications} />
      <DataTableV2
        columns={columns}
        data={sorted}
        keyExtractor={row => row.key}
        sortColumn={sort.column}
        sortDirection={sort.direction}
        onSort={(column, direction) => setSort({ column, direction })}
        onRowClick={row => { const path = candidatePath(row.application.candidate_id); if (path) onOpen(path); }}
        rowLabel={row => {
          const reqNumber = notes.get(row.application.candidate_id)?.reqNumber;
          return `${row.role}${reqNumber ? ` ${reqNumber}` : ''}, ${row.stands}. Open this application`;
        }}
        density="compact"
        mobileCards={{ titleKey: 'role', primaryKeys: ['applied', 'stands'], mobilePageSize: 10, titleOpensRow: true }}
        caption="The same person's other applications"
      />
    </section>
  );
}

export default OtherApplicationsPanel;
