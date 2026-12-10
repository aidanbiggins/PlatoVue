'use client';

/**
 * Shared furniture for the Productivity page: how a person is named, how a
 * section is headed, and the cells every list on the page uses.
 *
 * Names are masked here so a table, a drawer and a pack sentence can never
 * disagree about what a person is called.
 */

import React, { useMemo } from 'react';
import { useMask } from '../../../contexts/DataMaskingContext';
import { CandidateLabel } from '../common/CandidateLabel';
import type { User } from '../../../types/entities';
import { SectionHeaderV2 } from '../SectionHeaderV2';
import { NA } from '../format';

/** Masked display name for a user id, or an em dash; the id when the user is not loaded. */
export function useUserLabel(users: User[]): (id: string | null | undefined) => string {
  const { mask } = useMask();
  return useMemo(() => {
    const byId = new Map(users.map((u) => [u.user_id, u]));
    return (id: string | null | undefined): string => {
      if (!id) return NA;
      const u = byId.get(id);
      if (!u?.name) return id;
      return mask(u.name, 'name');
    };
  }, [users, mask]);
}

/**
 * One section shell: the standard header rule, an optional Signal sentence
 * and actions on the right.
 */
export function SectionShell({
  id,
  title,
  signal,
  note,
  action,
  children,
}: {
  id: string;
  title: string;
  signal?: React.ReactNode;
  /** One muted line explaining a limit of the data. Optional. */
  note?: string | null;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="glass-panel p-4 md:p-5" aria-labelledby={`${id}-title`}>
      <SectionHeaderV2 titleId={`${id}-title`} title={title} actions={action} />
      {signal && <p className="text-sm text-foreground">{signal}</p>}
      {note && <p className="mt-1 text-xs text-muted-foreground">{note}</p>}
      <div className={signal || note ? 'mt-3' : undefined}>{children}</div>
    </section>
  );
}

/**
 * The one candidate cell on this page. The label, the mask and the ATS link
 * come from CandidateLabel; the list that owns the table wraps its rows in a
 * CandidateNamesScope so names resolve once per table, not per row.
 */
export function CandidateCell({ candidateId, atsCandidateId }: { candidateId: string; atsCandidateId: string | null }) {
  return <CandidateLabel candidateId={candidateId} atsCandidateId={atsCandidateId} className="min-w-0 text-foreground" />;
}

/** Req identity for a table cell: the company number over the title. */
export function ReqCell({ number, title, id }: { number: string | null; title: string | null; id: string }) {
  return (
    <span className="block min-w-0">
      <span className="block truncate text-foreground">{number ?? id}</span>
      <span className="block truncate text-xs text-muted-foreground">{title ?? ''}</span>
    </span>
  );
}

/** Days, or an em dash when there is nothing to measure. */
export function daysCell(value: number | null | undefined): React.ReactNode {
  if (value == null) return <span className="text-muted-foreground">{NA}</span>;
  return <span className="tabular-nums">{value}d</span>;
}
