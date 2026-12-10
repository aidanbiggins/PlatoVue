// Data Drill-Down Modal Component
// Shows actual candidate/requisition data when clicking on KPI numbers.
// Document-like content (a record list), so it uses the centered `GlassModal`
// shell at `lg` with `align="top"` (see overlay/README.md).
//
// Legacy V1 only. V2 opens every number's rows in the shared evidence drawer
// (useEvidence().openEvidence, docs/evidence-drill-down.md): this modal's
// fixed seven-column table could not be read on a phone, and its records were
// re-filtered here rather than being the count's own rows. The evidence audit
// refuses an import of it from V2.

import React, { useState, useMemo } from 'react';
import { format, isWithinInterval } from 'date-fns';
import { ChevronsLeft, ChevronsRight, Download } from 'lucide-react';
import { Candidate, Requisition, User } from '../../types';
import { MetricFilters } from '../../types/metrics';
import { reqDisplayId } from '../../services/reqDisplay';
import { GlassModal } from './overlay/GlassModal';
import { GreenhouseReqLink } from './GreenhouseReqLink';
import { CandidateLabel, CandidateNamesScope } from '../v2/common/CandidateLabel';
import { candidateRowLabel } from '../../services/atsLinks';
import { BUTTON } from './buttonStyles';
import { Disclosure } from './controls';
import { SortableHeaderV2 } from '../v2/table/SortableHeaderV2';
import { NA } from '../v2/format';
import { calendarDays } from '../../../shared/calendarDays';

// Types of drill-down views
export type DrillDownType =
    | 'hires'
    | 'weightedHires'
    | 'offers'
    | 'offerAcceptRate'
    | 'medianTTF'
    | 'screens'
    | 'submittals'
    | 'openReqs'
    | 'stalledReqs'
    | 'zombieReqs'
    | 'pipelineStage'
    | 'pipelineCoverage'
    | 'hmFriction';

interface DrillDownRecord {
    id: string;
    candidateId?: string;
    /** Greenhouse's person id, for the link back to the application. Never shown. */
    atsCandidateId?: string | null;
    /** What the Req ID column prints: the company's number, else the internal key. */
    reqId: string;
    /** Internal requisition key, for the Greenhouse job link. Never shown. */
    reqKey?: string;
    reqNumber?: string | null;
    reqTitle: string;
    level?: string;
    recruiter?: string;
    hiringManager?: string;
    source?: string;
    date?: Date;
    stage?: string;
    complexityScore?: number;
    levelWeight?: number;
    hmWeight?: number;
    status?: string;
    ageInDays?: number;
    daysToFill?: number;
    openDate?: Date;
    hireDate?: Date;
    candidateCount?: number;
    coverageStatus?: string;
    feedbackDays?: number;
    decisionDays?: number;
    reqCount?: number;
    loopCount?: number;
}

interface DataDrillDownModalProps {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    type: DrillDownType;
    records: DrillDownRecord[];
    formula?: string;
    totalValue?: string | number;
}

export function DataDrillDownModal({
    isOpen,
    onClose,
    title,
    type,
    records,
    formula,
    totalValue
}: DataDrillDownModalProps) {
    const [sortColumn, setSortColumn] = useState<string>('date');
    const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');
    const [searchTerm, setSearchTerm] = useState('');
    const [page, setPage] = useState(0);
    const PAGE_SIZE = 50; // Show 50 rows at a time for performance

    // Filter records by search term
    const filteredRecords = useMemo(() => {
        if (!searchTerm.trim()) return records;
        const term = searchTerm.toLowerCase();
        return records.filter(r =>
            r.reqTitle?.toLowerCase().includes(term) ||
            (r.candidateId ? candidateRowLabel(null, r.candidateId).toLowerCase().includes(term) : false) ||
            r.candidateId?.toLowerCase().includes(term) ||
            r.reqId?.toLowerCase().includes(term) ||
            r.recruiter?.toLowerCase().includes(term) ||
            r.source?.toLowerCase().includes(term)
        );
    }, [records, searchTerm]);

    // Sort records
    const sortedRecords = useMemo(() => {
        return [...filteredRecords].sort((a, b) => {
            let aVal: any = (a as any)[sortColumn];
            let bVal: any = (b as any)[sortColumn];

            // Handle dates
            if (aVal instanceof Date && bVal instanceof Date) {
                return sortDirection === 'asc'
                    ? aVal.getTime() - bVal.getTime()
                    : bVal.getTime() - aVal.getTime();
            }

            // Handle nulls
            if (aVal == null) return 1;
            if (bVal == null) return -1;

            // Handle numbers
            if (typeof aVal === 'number' && typeof bVal === 'number') {
                return sortDirection === 'asc' ? aVal - bVal : bVal - aVal;
            }

            // Handle strings
            const strA = String(aVal).toLowerCase();
            const strB = String(bVal).toLowerCase();
            return sortDirection === 'asc'
                ? strA.localeCompare(strB)
                : strB.localeCompare(strA);
        });
    }, [filteredRecords, sortColumn, sortDirection]);

    const handleSort = (column: string) => {
        if (sortColumn === column) {
            setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
        } else {
            setSortColumn(column);
            setSortDirection('desc');
        }
        setPage(0); // Reset to first page on sort change
    };

    // Reset the page when the search changes, and when a different set of
    // records opens: page 2 of a 635-row drill-down is nowhere in a 4-row one
    // ("Showing 51-4 of 4 records").
    React.useEffect(() => {
        setPage(0);
    }, [searchTerm, records]);

    // Paginated records for display
    const paginatedRecords = useMemo(() => {
        return sortedRecords.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    }, [sortedRecords, page]);

    const totalPages = Math.ceil(sortedRecords.length / PAGE_SIZE);

    // Names resolve for the page on screen, never for every record.
    const visibleCandidateIds = useMemo(
        () => paginatedRecords.flatMap(r => (r.candidateId ? [r.candidateId] : [])),
        [paginatedRecords]
    );
    // The next page, fetched once this one has its names, so Next is instant.
    const nextPageCandidateIds = useMemo(
        () => sortedRecords.slice((page + 1) * PAGE_SIZE, (page + 2) * PAGE_SIZE).flatMap(r => (r.candidateId ? [r.candidateId] : [])),
        [sortedRecords, page, PAGE_SIZE],
    );

    const exportCSV = () => {
        const headers = getColumns(type).map(c => c.label);
        const rows = sortedRecords.map(r =>
            getColumns(type).map(c => {
                const val = (r as any)[c.key];
                if (val instanceof Date) return format(val, 'yyyy-MM-dd');
                return val ?? '';
            })
        );

        const csv = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
        const blob = new Blob([csv], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${title.replace(/\s+/g, '_').toLowerCase()}_export.csv`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const columns = getColumns(type);

    return (
        <GlassModal
            open={isOpen}
            title={title}
            size="xl"
            align="top"
            onClose={onClose}
            description={
                <span className="text-sm text-muted-foreground">
                    {totalValue !== undefined && String(totalValue) !== String(records.length) && (
                        <><span className="font-semibold tabular-nums text-foreground">{totalValue}</span>{' · '}</>
                    )}
                    <span className="font-semibold tabular-nums text-foreground">{records.length.toLocaleString()}</span>{' '}
                    {records.length === 1 ? 'record' : 'records'}
                </span>
            }
            bodyClassName="p-0 md:p-0 space-y-0"
            footer={
                <div className="flex flex-1 flex-wrap gap-2 justify-center md:justify-between items-center">
                    <span className="text-sm text-muted-foreground">
                        Showing {page * PAGE_SIZE + 1}-{Math.min((page + 1) * PAGE_SIZE, sortedRecords.length)} of {sortedRecords.length} records
                    </span>
                    {totalPages > 1 && (
                        <div className="inline-flex rounded-md mx-auto">
                            <button
                                type="button"
                                className="px-3 min-h-[44px] text-sm text-foreground border border-border rounded-l-md hover:bg-muted/50 disabled:opacity-50 disabled:pointer-events-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 outline-none"
                                disabled={page === 0}
                                onClick={() => setPage(0)}
                                aria-label="First page"
                            >
                                <ChevronsLeft className="h-4 w-4" aria-hidden="true" />
                            </button>
                            <button
                                type="button"
                                className="px-3 min-h-[44px] text-sm text-foreground border-y border-border hover:bg-muted/50 disabled:opacity-50 disabled:pointer-events-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 outline-none"
                                disabled={page === 0}
                                onClick={() => setPage(p => p - 1)}
                            >
                                Previous
                            </button>
                            <span className="px-3 min-h-[44px] flex items-center text-sm tabular-nums text-muted-foreground border-y border-border bg-muted/30">
                                {page + 1} / {totalPages}
                            </span>
                            <button
                                type="button"
                                className="px-3 min-h-[44px] text-sm text-foreground border-y border-border hover:bg-muted/50 disabled:opacity-50 disabled:pointer-events-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 outline-none"
                                disabled={page >= totalPages - 1}
                                onClick={() => setPage(p => p + 1)}
                            >
                                Next
                            </button>
                            <button
                                type="button"
                                className="px-3 min-h-[44px] text-sm text-foreground border border-border rounded-r-md hover:bg-muted/50 disabled:opacity-50 disabled:pointer-events-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 outline-none"
                                disabled={page >= totalPages - 1}
                                onClick={() => setPage(totalPages - 1)}
                                aria-label="Last page"
                            >
                                <ChevronsRight className="h-4 w-4" aria-hidden="true" />
                            </button>
                        </div>
                    )}
                    <button type="button" className={BUTTON.secondary} onClick={onClose}>
                        Close
                    </button>
                </div>
            }
        >
            {/* Search and Export */}
            <div className="flex flex-wrap gap-2 items-center p-3 border-b border-border">
                <input
                    type="text"
                    className="flex-1 min-w-0 px-3 min-h-[44px] text-sm bg-muted/30 border border-border rounded-md text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    aria-label="Search records"
                    placeholder="Search..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                />
                <button type="button" className={BUTTON.secondary} onClick={exportCSV}>
                    <Download className="h-4 w-4" aria-hidden="true" />
                    Export CSV
                </button>
            </div>

            {/* How the number is counted, for whoever asks: a formula in the
                open read as developer notes in front of the rows. */}
            {formula && (
                <div className="px-3 py-1 border-b border-border">
                    <Disclosure summary="How this is counted" size="sm" variant="inline">
                        <p className="pb-2 text-xs text-muted-foreground">
                            <code className="font-mono text-muted-foreground">{formula}</code>
                        </p>
                    </Disclosure>
                </div>
            )}

            {/* Data Table */}
            <div className="[&>p]:px-3 [&>p]:py-2">
            <CandidateNamesScope candidateIds={visibleCandidateIds} prefetchIds={nextPageCandidateIds}>
            <div className="overflow-x-auto">
                <table className="w-full mb-0 table-fixed">
                    <thead>
                        <tr className="bg-muted/30">
                            {columns.map(col => (
                                <SortableHeaderV2
                                    key={col.key}
                                    column={col.key}
                                    label={col.label}
                                    sortColumn={sortColumn}
                                    sortDirection={sortDirection}
                                    onSort={handleSort}
                                    className="px-2 py-2.5 border-b border-border"
                                />
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {paginatedRecords.length === 0 ? (
                            <tr>
                                <td colSpan={columns.length} className="text-center text-sm text-muted-foreground py-4">
                                    No records found
                                </td>
                            </tr>
                        ) : (
                            paginatedRecords.map((record, idx) => (
                                <tr key={record.id || idx} className="hover:bg-muted/30 transition-colors">
                                    {columns.map(col => (
                                        <td
                                            key={col.key}
                                            // The Req ID and Candidate cells carry a Greenhouse link, which
                                            // `truncate` would clip: those columns wrap instead.
                                            className={`text-left px-2 py-2 border-b border-border text-sm text-foreground max-w-[150px] ${(col.key === 'reqId' && record.reqKey) || (col.key === 'candidateId' && record.candidateId) ? 'align-top [overflow-wrap:anywhere]' : 'truncate'}`}
                                            title={col.key === 'candidateId' && record.candidateId ? candidateRowLabel(null, record.candidateId) : String((record as any)[col.key] ?? '')}
                                        >
                                            {formatCell((record as any)[col.key], col.key, record)}
                                        </td>
                                    ))}
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>
            </CandidateNamesScope>
            </div>
        </GlassModal>
    );
}


// Column definitions for each drill-down type
function getColumns(type: DrillDownType): { key: string; label: string }[] {
    switch (type) {
        case 'hires':
            return [
                { key: 'candidateId', label: 'Candidate' },
                { key: 'reqId', label: 'Req ID' },
                { key: 'reqTitle', label: 'Job title' },
                { key: 'source', label: 'Source' },
                { key: 'recruiter', label: 'Recruiter' },
                { key: 'date', label: 'Hire date' }
            ];
        case 'weightedHires':
            return [
                { key: 'candidateId', label: 'Candidate' },
                { key: 'reqTitle', label: 'Job title' },
                { key: 'level', label: 'Level' },
                { key: 'levelWeight', label: 'Level weight' },
                { key: 'hmWeight', label: 'HM weight' },
                { key: 'complexityScore', label: 'Total score' },
                { key: 'date', label: 'Hire date' }
            ];
        case 'offers':
            return [
                { key: 'candidateId', label: 'Candidate' },
                { key: 'reqId', label: 'Req ID' },
                { key: 'reqTitle', label: 'Job title' },
                { key: 'recruiter', label: 'Recruiter' },
                { key: 'status', label: 'Status' },
                { key: 'date', label: 'Offer date' }
            ];
        case 'offerAcceptRate':
            return [
                { key: 'candidateId', label: 'Candidate' },
                { key: 'reqTitle', label: 'Job title' },
                { key: 'recruiter', label: 'Recruiter' },
                { key: 'date', label: 'Offer date' },
                { key: 'status', label: 'Outcome' }
            ];
        case 'medianTTF':
            return [
                { key: 'candidateId', label: 'Candidate' },
                { key: 'reqTitle', label: 'Job title' },
                { key: 'recruiter', label: 'Recruiter' },
                { key: 'openDate', label: 'Req opened' },
                { key: 'hireDate', label: 'Hired' },
                { key: 'daysToFill', label: 'Days to fill' }
            ];
        case 'screens':
        case 'submittals':
            return [
                { key: 'candidateId', label: 'Candidate' },
                { key: 'reqId', label: 'Req ID' },
                { key: 'reqTitle', label: 'Job title' },
                { key: 'stage', label: 'Stage' },
                { key: 'recruiter', label: 'Recruiter' },
                { key: 'date', label: 'Date' }
            ];
        case 'openReqs':
        case 'stalledReqs':
        case 'zombieReqs':
            return [
                { key: 'reqId', label: 'Req ID' },
                { key: 'reqTitle', label: 'Job title' },
                { key: 'level', label: 'Level' },
                { key: 'recruiter', label: 'Recruiter' },
                { key: 'hiringManager', label: 'HM' },
                { key: 'ageInDays', label: 'Age' },
                { key: 'status', label: 'Status' }
            ];
        case 'pipelineStage':
            return [
                { key: 'candidateId', label: 'Candidate' },
                { key: 'reqId', label: 'Req ID' },
                { key: 'reqTitle', label: 'Job title' },
                { key: 'stage', label: 'Current stage' },
                { key: 'source', label: 'Source' },
                { key: 'recruiter', label: 'Recruiter' },
                { key: 'date', label: 'Stage entered' }
            ];
        case 'pipelineCoverage':
            return [
                { key: 'reqId', label: 'Req ID' },
                { key: 'reqTitle', label: 'Job title' },
                { key: 'candidateCount', label: 'Candidates' },
                { key: 'coverageStatus', label: 'Coverage' },
                { key: 'recruiter', label: 'Recruiter' },
                { key: 'hiringManager', label: 'HM' },
                { key: 'ageInDays', label: 'Age' }
            ];
        case 'hmFriction':
            return [
                { key: 'hiringManager', label: 'Hiring manager' },
                { key: 'reqCount', label: 'Open reqs' },
                { key: 'feedbackDays', label: 'Feedback (days)' },
                { key: 'decisionDays', label: 'Decision (days)' },
                { key: 'loopCount', label: 'Interviews' },
                { key: 'status', label: 'Severity' },
            ];
        default:
            return [
                { key: 'reqId', label: 'Req ID' },
                { key: 'reqTitle', label: 'Job title' }
            ];
    }
}

// Format cell values for display
function formatCell(value: any, key: string, record?: DrillDownRecord): React.ReactNode {
    if (value == null) return <span className="text-muted-foreground">—</span>;

    // A req row states a problem that is fixed in the ATS, so the Req ID opens
    // the Greenhouse job. Rows from a CSV import print the id alone.
    if (key === 'reqId' && record?.reqKey) {
        return <GreenhouseReqLink reqId={record.reqKey} reqNumber={record.reqNumber} label={String(value)} />;
    }
    // A candidate row is a person in the ATS: the label (a name only for
    // accounts allowed to see one) and the way back to the application.
    if (key === 'candidateId' && record?.candidateId) {
        return <CandidateLabel candidateId={record.candidateId} atsCandidateId={record.atsCandidateId} />;
    }

    if (value instanceof Date) {
        return format(value, 'MMM d, yyyy');
    }

    if (key === 'complexityScore' || key === 'levelWeight' || key === 'hmWeight') {
        return typeof value === 'number' ? value.toFixed(2) : value;
    }

    if (key === 'status') {
        const statusClasses = value === 'Accepted' ? 'bg-success/15 text-success' :
            value === 'Declined' ? 'bg-destructive/15 text-destructive' :
                value === 'Open' ? 'bg-primary/15 text-primary' : 'bg-muted text-muted-foreground';
        return <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold ${statusClasses}`}>{value}</span>;
    }

    if (key === 'ageInDays') {
        const color = value > 90 ? 'text-destructive font-bold' : value > 60 ? 'text-warning' : '';
        return <span className={color}>{value}d</span>;
    }

    if (key === 'daysToFill') {
        // Negative values indicate data quality issues (hired before req opened)
        if (value < 0) {
            return <span className="text-destructive font-bold" title="Data issue: Hired before req opened">{value}d</span>;
        }
        const color = value > 90 ? 'text-destructive font-bold' : value > 60 ? 'text-warning' : 'text-success';
        return <span className={color}>{value}d</span>;
    }

    if (key === 'openDate' || key === 'hireDate') {
        return value instanceof Date ? format(value, 'MMM d, yyyy') : <span className="text-muted-foreground">—</span>;
    }

    if (key === 'coverageStatus') {
        const statusClasses = value === 'Empty' ? 'bg-destructive/15 text-destructive' :
            value === 'Critical' ? 'bg-warning/15 text-warning' :
                value === 'Low' ? 'bg-warning/15 text-warning' : 'bg-success/15 text-success';
        return <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold ${statusClasses}`}>{value}</span>;
    }

    if (key === 'candidateCount') {
        const color = value === 0 ? 'text-red-500 font-bold' :
            value < 4 ? 'text-orange-500 font-semibold' :
                value < 8 ? 'text-yellow-500' : 'text-green-500';
        return <span className={color}>{value}</span>;
    }

    return String(value);
}

// Helper function to build drill-down records from raw data
export function buildHiresRecords(
    candidates: Candidate[],
    requisitions: Requisition[],
    users: User[],
    complexityScores?: Map<string, { totalScore: number; levelWeight: number; hmWeight: number }>,
    filter?: MetricFilters
): DrillDownRecord[] {
    const reqMap = new Map(requisitions.map(r => [r.req_id, r]));
    const userMap = new Map(users.map(u => [u.user_id, u.name]));

    return candidates
        .filter(c => c.hired_at && (!filter || isWithinInterval(c.hired_at, { start: filter.dateRange.startDate, end: filter.dateRange.endDate })))
        .map(c => {
            const req = reqMap.get(c.req_id);
            const complexity = complexityScores?.get(c.req_id);
            return {
                    id: c.candidate_id,
                candidateId: c.candidate_id,
            atsCandidateId: c.ats_candidate_id ?? null,
                reqId: req ? reqDisplayId(req) : c.req_id,
                reqKey: req?.req_id,
                reqNumber: req?.req_number ?? null,
                reqTitle: req?.req_title || NA,
                level: req?.level ?? undefined,
                recruiter: userMap.get(req?.recruiter_id || '') || req?.recruiter_id,
                hiringManager: userMap.get(req?.hiring_manager_id || '') || req?.hiring_manager_id,
                source: c.source,
                date: c.hired_at!,
                complexityScore: complexity?.totalScore,
                levelWeight: complexity?.levelWeight,
                hmWeight: complexity?.hmWeight
            };
        });
}

export function buildOffersRecords(
    candidates: Candidate[],
    requisitions: Requisition[],
    users: User[],
    filter?: MetricFilters
): DrillDownRecord[] {
    const reqMap = new Map(requisitions.map(r => [r.req_id, r]));
    const userMap = new Map(users.map(u => [u.user_id, u.name]));

    return candidates
        .filter(c => c.offer_extended_at && (!filter || isWithinInterval(c.offer_extended_at, { start: filter.dateRange.startDate, end: filter.dateRange.endDate })))
        .map(c => {
            const req = reqMap.get(c.req_id);
            return {
                    id: c.candidate_id,
                candidateId: c.candidate_id,
            atsCandidateId: c.ats_candidate_id ?? null,
                reqId: req ? reqDisplayId(req) : c.req_id,
                reqKey: req?.req_id,
                reqNumber: req?.req_number ?? null,
                reqTitle: req?.req_title || NA,
                recruiter: userMap.get(req?.recruiter_id || '') || req?.recruiter_id,
                date: c.offer_extended_at!,
                // Candidate declined (offer outcome) vs withdrew (left the process)
                status: c.offer_accepted_at ? 'Accepted' :
                    c.offer_declined_at ? 'Declined' :
                    c.disposition === 'Withdrawn' ? 'Withdrew' :
                    c.disposition === 'Rejected' ? 'Rejected' : 'Pending'
            };
        });
}

export function buildReqsRecords(
    requisitions: Requisition[],
    users: User[],
    stalledReqIds?: Set<string>
): DrillDownRecord[] {
    const userMap = new Map(users.map(u => [u.user_id, u.name]));
    const now = new Date();

    return requisitions
        .filter(r => r.opened_at)  // STRICT: only include reqs with opened_at
        .map(r => ({
            id: r.req_id,
            reqId: reqDisplayId(r),
            reqKey: r.req_id,
            reqNumber: r.req_number ?? null,
            reqTitle: r.req_title,
            level: r.level ?? undefined,
            recruiter: userMap.get(r.recruiter_id) || r.recruiter_id,
            hiringManager: userMap.get(r.hiring_manager_id) || r.hiring_manager_id,
            status: r.status,
            ageInDays: calendarDays(now, r.opened_at!),
            date: r.opened_at ?? undefined
        }));
}

export function buildTTFRecords(
    candidates: Candidate[],
    requisitions: Requisition[],
    users: User[],
    filter?: MetricFilters
): DrillDownRecord[] {
    const reqMap = new Map(requisitions.map(r => [r.req_id, r]));
    const userMap = new Map(users.map(u => [u.user_id, u.name]));

    return candidates
        .filter(c => c.hired_at && (!filter || isWithinInterval(c.hired_at, { start: filter.dateRange.startDate, end: filter.dateRange.endDate })))
        .map(c => {
            const req = reqMap.get(c.req_id);
            const openDate = req?.opened_at;
            const hireDate = c.hired_at!;
            // Same rule as the metric: a req re-opened after the candidate
            // applied has no measurable fill time. Shown, flagged, not counted.
            const reopened = !!openDate && !!c.applied_at && openDate > c.applied_at;
            const daysToFill = openDate && !reopened
                ? calendarDays(hireDate, openDate)
                : null;

            return {
                    id: c.candidate_id,
                candidateId: c.candidate_id,
            atsCandidateId: c.ats_candidate_id ?? null,
                reqId: req ? reqDisplayId(req) : c.req_id,
                reqKey: req?.req_id,
                reqNumber: req?.req_number ?? null,
                reqTitle: req?.req_title || NA,
                recruiter: userMap.get(req?.recruiter_id || '') || req?.recruiter_id,
                openDate: openDate ?? undefined,  // STRICT: convert null to undefined for type compat
                hireDate: hireDate,
                daysToFill: daysToFill ?? undefined,
                status: reopened ? 'Req re-opened after applied' : undefined,
                date: hireDate
            };
        })
        // Sort: valid positive TTF first (ascending), then invalid/negative at the end
        .sort((a, b) => {
            const aValid = (a.daysToFill ?? -1) >= 0;
            const bValid = (b.daysToFill ?? -1) >= 0;
            // If one is valid and one isn't, valid comes first
            if (aValid && !bValid) return -1;
            if (!aValid && bValid) return 1;
            // Otherwise sort by TTF value
            return (a.daysToFill ?? 0) - (b.daysToFill ?? 0);
        });
}

export function buildPipelineStageRecords(
    candidates: Candidate[],
    requisitions: Requisition[],
    users: User[]
): DrillDownRecord[] {
    const reqMap = new Map(requisitions.map(r => [r.req_id, r]));
    const userMap = new Map(users.map(u => [u.user_id, u.name]));

    return candidates.map(c => {
        const req = reqMap.get(c.req_id);
        return {
            id: c.candidate_id,
            candidateId: c.candidate_id,
            atsCandidateId: c.ats_candidate_id ?? null,
            reqId: req ? reqDisplayId(req) : c.req_id,
            reqKey: req?.req_id,
            reqNumber: req?.req_number ?? null,
            reqTitle: req?.req_title || NA,
            stage: c.current_stage || NA,
            source: c.source,
            recruiter: userMap.get(req?.recruiter_id || '') || req?.recruiter_id,
            date: c.current_stage_entered_at ?? c.applied_at ?? undefined
        };
    });
}

/**
 * Build pipeline coverage records - shows open reqs with their candidate counts
 * Sorted by candidate count ascending (reqs needing attention first)
 */
export function buildPipelineCoverageRecords(
    requisitions: Requisition[],
    candidates: Candidate[],
    users: User[],
    targetCandidatesPerReq: number = 8
): DrillDownRecord[] {
    const userMap = new Map(users.map(u => [u.user_id, u.name]));
    const now = new Date();

    // Count active candidates per req
    const candidateCountByReq = new Map<string, number>();
    for (const c of candidates) {
        // Only count active candidates (not hired, rejected, or withdrawn)
        if (!c.hired_at &&
            c.disposition !== 'Rejected' &&
            c.disposition !== 'Withdrawn') {
            candidateCountByReq.set(c.req_id, (candidateCountByReq.get(c.req_id) || 0) + 1);
        }
    }

    // Filter to open reqs only
    const openReqs = requisitions.filter(r => !r.closed_at && r.opened_at);

    return openReqs
        .map(r => {
            const count = candidateCountByReq.get(r.req_id) || 0;
            let coverageStatus: string;
            if (count === 0) {
                coverageStatus = 'Empty';
            } else if (count < targetCandidatesPerReq / 2) {
                coverageStatus = 'Critical';
            } else if (count < targetCandidatesPerReq) {
                coverageStatus = 'Low';
            } else {
                coverageStatus = 'Healthy';
            }

            return {
                id: r.req_id,
                reqId: reqDisplayId(r),
                reqKey: r.req_id,
                reqNumber: r.req_number ?? null,
                reqTitle: r.req_title,
                candidateCount: count,
                coverageStatus,
                recruiter: userMap.get(r.recruiter_id) || r.recruiter_id,
                hiringManager: userMap.get(r.hiring_manager_id) || r.hiring_manager_id,
                ageInDays: calendarDays(now, r.opened_at!),
                level: r.level ?? undefined,
                status: r.status
            };
        })
        // Sort by candidate count ascending (lowest first = needs attention)
        .sort((a, b) => (a.candidateCount ?? 0) - (b.candidateCount ?? 0));
}
