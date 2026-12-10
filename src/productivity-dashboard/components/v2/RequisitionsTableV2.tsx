import React, { useState } from 'react';
import { ChevronDown, MoreHorizontal } from 'lucide-react';
import { SortableHeaderV2 } from './table';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../../components/ui/table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../components/ui/dropdown-menu';
import { Button } from '../../../components/ui/button';
import type { RequisitionV2 } from './types';
import { SectionHeaderV2 } from './SectionHeaderV2';
import { NA } from './format';

interface RequisitionsTableV2Props {
  requisitions: RequisitionV2[];
  recruiters?: Array<{ id: string; name: string }>;
}

const priorityConfig = {
  critical: { bg: 'bg-destructive-subtle', text: 'text-destructive', label: 'Critical' },
  high: { bg: 'bg-warning-subtle', text: 'text-warning', label: 'High' },
  medium: { bg: 'bg-info-subtle', text: 'text-info', label: 'Medium' },
  low: { bg: 'bg-muted/50', text: 'text-muted-foreground', label: 'Low' },
};

const statusConfig = {
  open: { dot: 'bg-info', label: 'Open' },
  sourcing: { dot: 'bg-accent', label: 'Sourcing' },
  screening: { dot: 'bg-warning', label: 'Screening' },
  interviewing: { dot: 'bg-info', label: 'Interviewing' },
  offer: { dot: 'bg-success', label: 'Offer' },
  closed: { dot: 'bg-muted-foreground', label: 'Closed' },
  'on-hold': { dot: 'bg-destructive', label: 'On Hold' },
};

function getHealthColor(score: number | null): string {
  if (score === null) return 'text-muted-foreground';
  if (score >= 80) return 'text-success';
  if (score >= 60) return 'text-warning';
  return 'text-destructive';
}

export function RequisitionsTableV2({ requisitions, recruiters = [] }: RequisitionsTableV2Props) {
  const [sortField, setSortField] = useState<keyof RequisitionV2>('daysOpen');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  const handleSort = (field: keyof RequisitionV2) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('desc');
    }
  };

  const sortedRequisitions = [...requisitions].sort((a, b) => {
    if (sortField === 'healthScore') {
      const aNum = a.healthScore ?? -1;
      const bNum = b.healthScore ?? -1;
      return sortDirection === 'asc' ? aNum - bNum : bNum - aNum;
    }

    const aValue = a[sortField];
    const bValue = b[sortField];

    if (typeof aValue === 'number' && typeof bValue === 'number') {
      return sortDirection === 'asc' ? aValue - bValue : bValue - aValue;
    }

    const aStr = String(aValue || '');
    const bStr = String(bValue || '');
    return sortDirection === 'asc' ? aStr.localeCompare(bStr) : bStr.localeCompare(aStr);
  });

  return (
    <div className="glass-panel">
      {/* Header */}
      <div className="px-4 pt-3">
        <SectionHeaderV2
          title="Open Requisitions"
          subtitle={`${requisitions.length} total`}
          actions={(
            <Button variant="outline" size="sm" className="text-xs gap-2 bg-transparent border-border">
              <span>All Statuses</span>
              <ChevronDown className="w-3.5 h-3.5" />
            </Button>
          )}
        />
      </div>

      {/* Table */}
      <div className="overflow-x-auto scroll-fade-x">
        <Table>
          <TableHeader className="border-b border-border">
            <TableRow className="border-border hover:bg-transparent">
              <SortableHeaderV2
                column="title"
                label="Requisition"
                sortColumn={sortField}
                sortDirection={sortDirection}
                onSort={(col) => handleSort(col as keyof RequisitionV2)}
              />
              <TableHead className="px-4 py-3 text-xs font-medium text-muted-foreground hidden sm:table-cell">
                Priority
              </TableHead>
              <TableHead className="px-4 py-3 text-xs font-medium text-muted-foreground hidden md:table-cell">
                Status
              </TableHead>
              <TableHead className="px-4 py-3 text-xs font-medium text-muted-foreground hidden lg:table-cell">
                Recruiter
              </TableHead>
              <SortableHeaderV2
                column="daysOpen"
                label="Days open"
                sortColumn={sortField}
                sortDirection={sortDirection}
                onSort={(col) => handleSort(col as keyof RequisitionV2)}
                align="right"
              />
              <SortableHeaderV2
                column="healthScore"
                label="Health"
                sortColumn={sortField}
                sortDirection={sortDirection}
                onSort={(col) => handleSort(col as keyof RequisitionV2)}
                align="right"
                className="hidden sm:table-cell"
              />
              <TableHead className="w-[40px]" />
            </TableRow>
          </TableHeader>
          <TableBody className="divide-y divide-border/50">
            {sortedRequisitions.map((req) => {
              const recruiter = recruiters.find(r => r.id === req.assignedRecruiter);
              const priority = priorityConfig[req.priority] || priorityConfig.medium;
              const status = statusConfig[req.status] || statusConfig.open;

              return (
                <TableRow
                  key={req.id}
                  className="border-border/50 hover:bg-muted/30 transition-colors cursor-pointer"
                >
                  <TableCell className="px-4 py-3">
                    <div>
                      <p className="text-sm font-medium text-foreground line-clamp-1">{req.title}</p>
                      <p className="text-xs text-muted-foreground">{req.department} <span className="hidden sm:inline">&middot; {req.location}</span></p>
                      {/* Mobile-only: show priority inline */}
                      <div className="flex items-center gap-2 mt-1 sm:hidden">
                        <span className={`inline-flex px-1.5 py-0.5 rounded text-micro font-semibold uppercase ${priority.bg} ${priority.text}`}>
                          {priority.label}
                        </span>
                        <span className={`w-1.5 h-1.5 rounded-full ${status.dot}`} />
                        <span className="text-micro text-muted-foreground">{status.label}</span>
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="px-4 py-3 hidden sm:table-cell">
                    <span className={`inline-flex px-2 py-0.5 rounded text-caption font-semibold uppercase ${priority.bg} ${priority.text}`}>
                      {priority.label}
                    </span>
                  </TableCell>
                  <TableCell className="px-4 py-3 hidden md:table-cell">
                    <div className="flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full ${status.dot}`} />
                      <span className="text-sm text-foreground">{status.label}</span>
                    </div>
                  </TableCell>
                  <TableCell className="px-4 py-3 hidden lg:table-cell max-w-[160px]">
                    <span className="text-sm text-foreground truncate block" title={recruiter?.name || 'Unassigned'}>{recruiter?.name || 'Unassigned'}</span>
                  </TableCell>
                  <TableCell className="px-4 py-3 text-right">
                    <span className={`tabular-nums text-xs sm:text-sm ${req.daysOpen > 90 ? 'text-destructive' : req.daysOpen > 60 ? 'text-warning' : 'text-foreground'}`}>
                      {req.daysOpen}
                    </span>
                  </TableCell>
                  <TableCell className="px-4 py-3 text-right hidden sm:table-cell">
                    <span className={`tabular-nums text-sm font-medium ${getHealthColor(req.healthScore)}`}>
                      {req.healthScore === null ? NA : `${req.healthScore}%`}
                    </span>
                  </TableCell>
                  <TableCell className="px-4 py-3">
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="sm" className="h-8 w-8 p-0 min-w-[44px] min-h-[44px]">
                          <MoreHorizontal className="w-4 h-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem>View Details</DropdownMenuItem>
                        <DropdownMenuItem>Edit Requisition</DropdownMenuItem>
                        <DropdownMenuItem>Change Recruiter</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
