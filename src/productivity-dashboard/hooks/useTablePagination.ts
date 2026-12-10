import { useState } from 'react';
import { useIsMobile } from './useIsMobile';
import { sameView } from './keptReport';

/**
 * Pages a table's rows. By default any new list of rows starts on page 1.
 * A table whose rows are rebuilt by a background refresh (a Greenhouse sync
 * every 10 minutes) passes `resetOn`: what the reader changes (sort, search,
 * view). Only a change there, or an empty list, goes back to page 1; newer
 * rows keep the reader on their page (clamped to the last one).
 */
export function useTablePagination<Row>(rows: Row[], pageSize = 25, resetOn?: readonly unknown[]) {
  const isMobile = useIsMobile();
  const owner = resetOn ?? [rows];
  const [paging, setPaging] = useState({ owner, page: 0 });
  const kept = sameView(paging.owner, owner) && rows.length > 0;
  // Adjusted during render (React's "state from the previous render" pattern):
  // the reset lands before paint, and the guard makes it settle in one pass.
  if (!kept && (paging.page !== 0 || !sameView(paging.owner, owner))) setPaging({ owner, page: 0 });
  const page = Math.min(kept ? paging.page : 0, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
  const pagination = !isMobile && rows.length > pageSize ? {
    page, pageSize, totalItems: rows.length,
    onPageChange: (nextPage: number) => setPaging({ owner, page: Math.max(0, nextPage) }),
  } : undefined;
  return { pageRows: isMobile ? rows : rows.slice(page * pageSize, (page + 1) * pageSize), pagination };
}
