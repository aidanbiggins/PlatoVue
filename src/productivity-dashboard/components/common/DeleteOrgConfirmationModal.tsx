// Delete-organization confirmation.
// A yes/no decision behind a type-to-confirm gate, so it uses the shared
// `ConfirmDialog` shell (see overlay/README.md). The gate lives in the body and
// drives `confirmDisabled`; the shell owns backdrop, z-index, focus trap,
// Escape and the footer buttons.

import React, { useId, useState } from 'react';
import { Database, XCircle } from 'lucide-react';
import { ClearProgress } from '../../services/dbService';
import { ConfirmDialog } from './overlay/ConfirmDialog';
import { LabelTitle } from '../v2/HeadingsV2';
import { Input, VERBATIM_INPUT_PROPS } from './controls';

interface DeleteOrgConfirmationModalProps {
    isOpen: boolean;
    orgName: string;
    onConfirm: () => void;
    onCancel: () => void;
    isDeleting: boolean;
    deleteProgress?: ClearProgress | null;
    error?: string | null;
}

function formatNumber(num: number): string {
    return num.toLocaleString();
}

export function DeleteOrgConfirmationModal({
    isOpen,
    orgName,
    onConfirm,
    onCancel,
    isDeleting,
    deleteProgress,
    error
}: DeleteOrgConfirmationModalProps) {
    const [confirmText, setConfirmText] = useState('');
    const confirmInputId = useId();

    const totalSteps = deleteProgress?.totalSteps ?? 11;
    const progressPercent = deleteProgress
        ? ((deleteProgress.step - 1) / totalSteps) * 100 +
          (deleteProgress.status === 'complete' ? (100 / totalSteps) : Math.min((100 / totalSteps) - 1, deleteProgress.rowsDeleted / 100))
        : 0;

    const isConfirmed = confirmText === orgName;
    const isTimeout = error?.toLowerCase().includes('timeout');

    const title = error
        ? 'Deletion Failed'
        : isDeleting
        ? 'Deleting Organization...'
        : 'Delete Organization?';

    return (
        <ConfirmDialog
            open={isOpen}
            title={title}
            tone="danger"
            busy={isDeleting && !error}
            confirmDisabled={!error && !isConfirmed}
            confirmLabel={error ? 'Retry' : 'Delete Organization'}
            cancelLabel={error ? 'Close' : 'Cancel'}
            onConfirm={onConfirm}
            onCancel={onCancel}
        >
            {error ? (
                <div className="text-center">
                    <div className="flex items-center justify-center w-16 h-16 mx-auto mb-4 rounded-full bg-destructive/10">
                        <XCircle className="w-8 h-8 text-destructive" aria-hidden="true" />
                    </div>
                    <LabelTitle className="mb-3">
                        {isTimeout ? 'Database Operation Timed Out' : 'Failed to Delete Organization'}
                    </LabelTitle>
                    <p className="text-sm text-muted-foreground mb-4">
                        {isTimeout ? (
                            <>
                                The database didn't respond in time. This can happen with slow connections or large datasets.
                                <br /><br />
                                Try again, or contact support if the issue persists.
                            </>
                        ) : (
                            'An error occurred while deleting the organization. Some data may have already been removed.'
                        )}
                    </p>
                    <div className="p-3 rounded-lg bg-destructive/10 border border-destructive/20">
                        <p className="text-xs text-destructive font-mono break-all">{error}</p>
                    </div>
                </div>
            ) : isDeleting && deleteProgress ? (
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
                            <div className="absolute inset-0 flex items-center justify-center text-destructive">
                                <Database className="w-6 h-6" aria-hidden="true" />
                            </div>
                        </div>
                    </div>

                    {/* Step indicator */}
                    <div className="mb-2 text-sm text-muted-foreground">
                        Step {deleteProgress.step} of {deleteProgress.totalSteps}
                    </div>

                    {/* Table name */}
                    <LabelTitle className="mb-2">Deleting {deleteProgress.table}</LabelTitle>

                    {/* Rows deleted counter */}
                    <div className="tabular-nums text-3xl font-semibold text-destructive">
                        {formatNumber(deleteProgress.rowsDeleted)}
                    </div>
                    <div className="text-sm text-muted-foreground">
                        rows deleted
                    </div>

                    {/* Step progress dots */}
                    <div className="flex justify-center gap-1.5 mt-4 flex-wrap max-w-[200px] mx-auto">
                        {Array.from({ length: totalSteps }, (_, i) => i + 1).map((step) => (
                            <div
                                key={step}
                                className={`w-2 h-2 rounded-full transition-colors ${
                                    step < deleteProgress.step
                                        ? 'bg-success'
                                        : step === deleteProgress.step
                                        ? 'bg-destructive'
                                        : 'bg-muted'
                                }`}
                            />
                        ))}
                    </div>
                </div>
            ) : (
                <div className="space-y-4">
                    <p className="text-sm font-semibold text-destructive">This action cannot be undone.</p>
                    <p className="text-sm text-foreground">
                        You are about to <strong>permanently delete</strong> the organization{' '}
                        <strong>{orgName}</strong> and all of its data, including requisitions,
                        candidates, events, snapshots, settings, and AI keys.
                    </p>
                    <div className="space-y-2">
                        <label htmlFor={confirmInputId} className="block text-sm text-muted-foreground">
                            Type <strong className="text-foreground">{orgName}</strong> to confirm:
                        </label>
                        {/* The kit field (16px on a phone, so focus does not zoom
                            the page), typed exactly: the keyboard must not
                            capitalise or "correct" the organization's name. */}
                        <Input
                            id={confirmInputId}
                            type="text"
                            value={confirmText}
                            onChange={(e) => setConfirmText(e.target.value)}
                            placeholder={orgName}
                            autoComplete="off"
                            {...VERBATIM_INPUT_PROPS}
                            autoFocus
                        />
                    </div>
                </div>
            )}
        </ConfirmDialog>
    );
}
