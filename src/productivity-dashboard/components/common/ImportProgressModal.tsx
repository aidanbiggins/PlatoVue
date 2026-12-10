// Import progress.
// Uses the centered `GlassModal` shell at `sm` (see overlay/README.md). The
// import cannot be cancelled once it starts — the modal never had a close
// button, a backdrop-click handler or an Escape handler — so it renders with
// `hideClose` and a no-op `onClose`; it disappears when the import finishes.

import React from 'react';
import { Upload, User, Briefcase, Users, CalendarDays, Check, Zap, Database } from 'lucide-react';
import { ImportProgress } from '../../services/dbService';
import { GlassModal } from './overlay/GlassModal';
import { useRetainedOverlayValue } from './overlay/useRetainedOverlayValue';
import { LabelTitle } from '../v2/HeadingsV2';

interface ImportProgressModalProps {
    isOpen: boolean;
    progress: ImportProgress | null;
}

// Format number with commas
function formatNumber(num: number): string {
    return num.toLocaleString();
}

const TABLE_ICONS: Record<string, React.ReactNode> = {
    Users: <User className="w-8 h-8" aria-hidden="true" />,
    Requisitions: <Briefcase className="w-8 h-8" aria-hidden="true" />,
    Candidates: <Users className="w-8 h-8" aria-hidden="true" />,
    Events: <CalendarDays className="w-8 h-8" aria-hidden="true" />,
    Generating: <Zap className="w-8 h-8" aria-hidden="true" />,
    Saving: <Database className="w-8 h-8" aria-hidden="true" />,
};

/** The import owns its own lifecycle; there is nothing for the user to close. */
const noop = () => {};

export function ImportProgressModal({
    isOpen,
    progress: currentProgress
}: ImportProgressModalProps) {
    const progress = useRetainedOverlayValue(isOpen ? currentProgress : null);
    if (!progress) return null;

    // Calculate progress percentage
    const getProgressPercent = () => {
        if (progress.phase === 'parsing') {
            return progress.status === 'complete' ? 15 : 8;
        }
        if (progress.phase === 'persisting') {
            // Persist phase: 15% base + up to 45% based on step and row progress
            const stepBase = 15 + ((progress.step - 1) / progress.totalSteps) * 45;
            const stepProgress = progress.totalRows > 0
                ? (progress.rowsProcessed / progress.totalRows) * (45 / progress.totalSteps)
                : 0;
            return Math.min(60, stepBase + stepProgress);
        }
        // Synthesis phase: 60-100%
        if (progress.phase === 'synthesis') {
            if (progress.status === 'complete') return 100;
            if (progress.table === 'Generating') {
                // Compute sub-phase: 60-80%
                const pct = progress.totalRows > 0
                    ? (progress.rowsProcessed / progress.totalRows)
                    : 0;
                return 60 + pct * 20;
            }
            // Persist sub-phase: 80-100%
            const pct = progress.totalRows > 0
                ? (progress.rowsProcessed / progress.totalRows)
                : 0;
            return 80 + pct * 20;
        }
        return 0;
    };

    const computedPercent = getProgressPercent();
    const progressPercent = Number.isFinite(computedPercent) ? Math.max(0, Math.min(100, computedPercent)) : 0;

    const getPhaseColor = () => {
        if (progress.phase === 'parsing') return 'hsl(var(--info))';
        if (progress.phase === 'synthesis') return 'hsl(var(--warning))';
        return 'hsl(var(--success))';
    };

    const phaseColor = getPhaseColor();

    const getPhaseIcon = () => {
        if (progress.phase === 'parsing') return <Upload className="w-8 h-8" aria-hidden="true" />;
        return TABLE_ICONS[progress.table ?? ''] ?? <Briefcase className="w-8 h-8" aria-hidden="true" />;
    };

    const phaseIcon = getPhaseIcon();

    const getPhaseLabel = () => {
        if (progress.phase === 'parsing') return 'Phase 1 of 3';
        if (progress.phase === 'persisting') return `Phase 2 of 3 • Step ${progress.step} of ${progress.totalSteps}`;
        return `Phase 3 of 3 • ${progress.table === 'Generating' ? 'Computing' : 'Persisting'}`;
    };

    const getActionLabel = () => {
        if (progress.phase === 'parsing') return 'Processing CSV';
        if (progress.phase === 'persisting') return `Saving ${progress.table}`;
        if (progress.phase === 'synthesis') {
            if (progress.status === 'complete') return 'Events Complete';
            if (progress.table === 'Generating') return 'Generating Events';
            return 'Saving Events';
        }
        return '';
    };

    const getStatsLabel = () => {
        if (progress.phase === 'synthesis' && progress.table === 'Generating') {
            return 'candidates';
        }
        if (progress.phase === 'synthesis' && progress.table === 'Saving') {
            return 'chunks';
        }
        return 'rows';
    };

    const showStats = (
        (progress.phase === 'persisting' || progress.phase === 'synthesis') &&
        progress.totalRows > 0 &&
        progress.status !== 'complete'
    );

    return (
        <GlassModal
            open={isOpen}
            title="Importing Data"
            size="sm"
            hideClose
            onClose={noop}
            icon={<Upload className="w-5 h-5" style={{ color: phaseColor }} aria-hidden="true" />}
        >
            {/* Single live region for import status (always mounted while the modal is open) */}
            <div role="status" aria-live="polite" className="sr-only" data-testid="import-progress-status">
                {`${getPhaseLabel()} — ${getActionLabel()}`}
            </div>

            <div className="text-center">
                {/* Progress ring */}
                <div className="mb-4">
                    <div className="relative w-[100px] h-[100px] mx-auto"
                        role="progressbar" aria-label="Import progress" aria-valuemin={0} aria-valuemax={100}
                        aria-valuenow={Math.round(progressPercent)} aria-valuetext={`${Math.round(progressPercent)}% — ${getActionLabel()}`}>
                        <svg width="100" height="100" viewBox="0 0 100 100" aria-hidden="true">
                            <circle
                                cx="50"
                                cy="50"
                                r="42"
                                fill="none"
                                className="stroke-border"
                                strokeWidth="8"
                            />
                            <circle
                                cx="50"
                                cy="50"
                                r="42"
                                fill="none"
                                stroke={phaseColor}
                                strokeWidth="8"
                                strokeLinecap="round"
                                strokeDasharray={`${progressPercent * 2.64} 264`}
                                transform="rotate(-90 50 50)"
                                style={{ transition: 'stroke-dasharray 0.3s ease' }}
                            />
                        </svg>
                        {/* Center icon */}
                        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ color: phaseColor }}>
                            {phaseIcon}
                        </div>
                    </div>
                </div>

                {/* Phase indicator */}
                <div className="mb-2 text-sm text-muted-foreground">
                    {getPhaseLabel()}
                </div>

                {/* Current action */}
                <LabelTitle className="mb-3">{getActionLabel()}</LabelTitle>

                {/* Progress stats */}
                {showStats && (
                    <>
                        <div
                            className="tabular-nums text-3xl font-semibold"
                            style={{ color: phaseColor }}
                        >
                            {formatNumber(progress.rowsProcessed)}
                        </div>
                        <div className="text-sm text-muted-foreground">
                            of {formatNumber(progress.totalRows)} {getStatsLabel()}
                        </div>
                    </>
                )}

                {progress.phase === 'parsing' && (
                    <div className="text-sm text-muted-foreground">
                        {progress.status === 'complete'
                            ? `Parsed ${formatNumber(progress.rowsProcessed)} records`
                            : 'Reading and parsing CSV data...'}
                    </div>
                )}

                {/* Step progress indicators */}
                {progress.phase === 'persisting' && (
                    <div className="flex justify-center gap-3 mt-4">
                        {['Users', 'Requisitions', 'Candidates', 'Events'].map((table, idx) => {
                            const stepNum = idx + 1;
                            const isComplete = stepNum < progress.step ||
                                (stepNum === progress.step && progress.status === 'complete');
                            const isCurrent = stepNum === progress.step && progress.status !== 'complete';

                            return (
                                <div
                                    key={table}
                                    className="text-center"
                                    style={{ opacity: isComplete || isCurrent ? 1 : 0.4 }}
                                >
                                    <div
                                        className="flex items-center justify-center mx-auto mb-1 rounded-full transition-colors duration-300"
                                        style={{
                                            width: 32,
                                            height: 32,
                                            backgroundColor: isComplete
                                                ? 'hsl(var(--success))'
                                                : isCurrent
                                                ? 'hsl(var(--success) / 0.2)'
                                                : 'hsl(var(--muted))',
                                            border: isCurrent ? '2px solid hsl(var(--success))' : 'none',
                                        }}
                                    >
                                        {isComplete ? (
                                            <Check className="w-4 h-4 text-success-foreground" aria-hidden="true" />
                                        ) : (
                                            <span
                                                className="text-xs"
                                                style={{
                                                    color: isCurrent ? 'hsl(var(--success))' : 'hsl(var(--muted-foreground))',
                                                }}
                                            >
                                                {stepNum}
                                            </span>
                                        )}
                                    </div>
                                    <div
                                        className="text-micro whitespace-nowrap"
                                        style={{
                                            color: isComplete
                                                ? 'hsl(var(--success))'
                                                : isCurrent
                                                ? 'hsl(var(--foreground))'
                                                : 'hsl(var(--muted-foreground))',
                                        }}
                                    >
                                        {table}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </GlassModal>
    );
}
