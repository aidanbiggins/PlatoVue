// Clear-all-data confirmation.
// A yes/no decision, so it uses the shared `ConfirmDialog` shell (see
// overlay/README.md "which shell for what"). The body switches between the
// warning, the live delete progress and the failure detail; the shell owns the
// backdrop, z-index, focus trap, Escape and the footer buttons.

import React from 'react';
import { Calendar, Users, Briefcase, User, Database, XCircle } from 'lucide-react';
import { ClearProgress } from '../../services/dbService';
import { ConfirmDialog } from './overlay/ConfirmDialog';
import { LabelTitle } from '../v2/HeadingsV2';

interface ClearDataConfirmationModalProps {
    isOpen: boolean;
    onConfirm: () => void;
    onCancel: () => void;
    isClearing: boolean;
    clearProgress?: ClearProgress | null;
    error?: string | null;
}

// Format number with commas
function formatNumber(num: number): string {
    return num.toLocaleString();
}

const TABLE_ICONS: Record<string, React.ReactNode> = {
    Events: <Calendar className="w-6 h-6" aria-hidden="true" />,
    Candidates: <Users className="w-6 h-6" aria-hidden="true" />,
    Requisitions: <Briefcase className="w-6 h-6" aria-hidden="true" />,
    Users: <User className="w-6 h-6" aria-hidden="true" />,
};

export function ClearDataConfirmationModal({
    isOpen,
    onConfirm,
    onCancel,
    isClearing,
    clearProgress,
    error
}: ClearDataConfirmationModalProps) {
    // Calculate progress percentage based on step (each step is 25%)
    const progressPercent = clearProgress
        ? ((clearProgress.step - 1) / clearProgress.totalSteps) * 100 +
          (clearProgress.status === 'complete' ? 25 : Math.min(24, clearProgress.rowsDeleted / 100))
        : 0;

    const getTableIcon = (table: string) =>
        TABLE_ICONS[table] ?? <Database className="w-6 h-6" aria-hidden="true" />;

    // Check if error is a timeout
    const isTimeout = error?.toLowerCase().includes('timeout');

    const title = error
        ? 'Clear Failed'
        : isClearing
        ? 'Clearing Data...'
        : 'Clear All Data?';

    return (
        <ConfirmDialog
            open={isOpen}
            title={title}
            tone="danger"
            busy={isClearing && !error}
            confirmLabel={error ? 'Retry' : 'Yes, Clear Everything'}
            cancelLabel={error ? 'Close' : 'Cancel'}
            onConfirm={onConfirm}
            onCancel={onCancel}
        >
            {error ? (
                // Error state
                <div className="text-center">
                    <div className="flex items-center justify-center w-16 h-16 mx-auto mb-4 rounded-full bg-destructive/10">
                        <XCircle className="w-8 h-8 text-destructive" aria-hidden="true" />
                    </div>
                    <LabelTitle className="mb-3">
                        {isTimeout ? 'Database Operation Timed Out' : 'Failed to Clear Data'}
                    </LabelTitle>
                    <p className="text-sm text-muted-foreground mb-4">
                        {isTimeout ? (
                            <>
                                The database didn't respond in time. This can happen with slow connections or large datasets.
                                <br /><br />
                                Try again, or contact support if the issue persists.
                            </>
                        ) : (
                            error
                        )}
                    </p>
                    <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/20">
                        <p className="text-xs text-destructive font-mono break-all">{error}</p>
                    </div>
                </div>
            ) : isClearing && clearProgress ? (
                // Progress UI
                <div className="text-center">
                    {/* Progress ring */}
                    <div className="mb-4">
                        <div className="relative w-20 h-20 mx-auto">
                            <svg width="80" height="80" viewBox="0 0 80 80" className="rotate-[-90deg]" aria-hidden="true">
                                <circle
                                    cx="40"
                                    cy="40"
                                    r="35"
                                    fill="none"
                                    className="stroke-muted/30"
                                    strokeWidth="6"
                                />
                                <circle
                                    cx="40"
                                    cy="40"
                                    r="35"
                                    fill="none"
                                    className="stroke-destructive"
                                    strokeWidth="6"
                                    strokeLinecap="round"
                                    strokeDasharray={`${progressPercent * 2.2} 220`}
                                    style={{ transition: 'stroke-dasharray 0.3s ease' }}
                                />
                            </svg>
                            {/* Center icon */}
                            <div className="absolute inset-0 flex items-center justify-center text-destructive">
                                {getTableIcon(clearProgress.table)}
                            </div>
                        </div>
                    </div>

                    {/* Step indicator */}
                    <div className="mb-2 text-sm text-muted-foreground">
                        Step {clearProgress.step} of {clearProgress.totalSteps}
                    </div>

                    {/* Table name */}
                    <LabelTitle className="mb-2">Deleting {clearProgress.table}</LabelTitle>

                    {/* Rows deleted counter */}
                    <div className="tabular-nums text-3xl font-semibold text-destructive">
                        {formatNumber(clearProgress.rowsDeleted)}
                    </div>
                    <div className="text-sm text-muted-foreground">
                        rows deleted
                    </div>

                    {/* Step progress dots */}
                    <div className="flex justify-center gap-2 mt-4">
                        {[1, 2, 3, 4].map((step) => (
                            <div
                                key={step}
                                className={`w-2 h-2 rounded-full transition-colors ${
                                    step < clearProgress.step
                                        ? 'bg-success'
                                        : step === clearProgress.step
                                        ? 'bg-destructive'
                                        : 'bg-muted'
                                }`}
                            />
                        ))}
                    </div>
                </div>
            ) : (
                // Confirmation UI
                <div className="space-y-4">
                    <p className="text-sm font-semibold text-destructive">This action cannot be undone.</p>
                    <p className="text-sm text-foreground">
                        You are about to <strong>permanently delete</strong> all Requisitions, Candidates, Events, and User data from the database.
                    </p>
                    <p className="text-xs text-muted-foreground">
                        After clearing, you will need to re-import your CSV files or load the demo data again.
                    </p>
                </div>
            )}
        </ConfirmDialog>
    );
}
