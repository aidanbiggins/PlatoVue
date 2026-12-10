// PII Warning Modal Component
// A decision the user has to make before import continues, so it uses the
// centered GlassModal shell (see overlay/README.md "which shell for what"),
// not a drawer. Name kept for its callers.

import React, { useState } from 'react';
import {
  ShieldAlert,
  ShieldCheck,
  User,
  Mail,
  Phone,
  ChevronDown,
  ChevronUp,
  Loader2,
} from 'lucide-react';
import { PIIDetectionResult, PIIField } from '../../services/piiService';
import { GlassModal } from './overlay/GlassModal';
import { BUTTON } from './buttonStyles';
import { TinyLabel } from '../v2/HeadingsV2';

interface PIIWarningDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  detectionResult: PIIDetectionResult;
  onAnonymize: () => void;
  onImportAsIs: () => void;
  isProcessing?: boolean;
}

const PII_TYPE_ICONS: Record<string, React.ReactNode> = {
  name: <User className="w-3.5 h-3.5" />,
  email: <Mail className="w-3.5 h-3.5" />,
  phone: <Phone className="w-3.5 h-3.5" />,
};

export function PIIWarningDrawer({
  isOpen,
  onClose,
  detectionResult,
  onAnonymize,
  onImportAsIs,
  isProcessing = false,
}: PIIWarningDrawerProps) {
  const [showDetails, setShowDetails] = useState(false);
  const { candidateCount, detectedFields, sampleData } = detectionResult;

  return (
    <GlassModal
      open={isOpen}
      title="Personal information found"
      size="sm"
      onClose={isProcessing ? () => {} : onClose}
      hideClose={isProcessing}
      description={`${candidateCount.toLocaleString()} candidates affected`}
      icon={
        <div className="flex items-center justify-center w-10 h-10 rounded-lg bg-destructive/10 text-destructive">
          <ShieldAlert className="w-5 h-5" aria-hidden="true" />
        </div>
      }
      footer={
        <div className="w-full space-y-2">
          <button
            type="button"
            className={`${BUTTON.primary} w-full`}
            onClick={onImportAsIs}
            disabled={isProcessing}
          >
            {isProcessing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                Processing...
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                Store names
              </>
            )}
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              className={`${BUTTON.secondary} flex-1`}
              onClick={onClose}
              disabled={isProcessing}
            >
              Cancel
            </button>
            <button
              type="button"
              className={`${BUTTON.secondary} flex-1`}
              onClick={onAnonymize}
              disabled={isProcessing}
            >
              Leave names out
            </button>
          </div>
        </div>
      }
    >
      <p className="text-sm text-foreground leading-relaxed">
        <strong>{candidateCount.toLocaleString()}</strong> candidate names found. Stored names go
        to the protected name store, encrypted, and are shown only to accounts an admin has
        granted View candidate names. Email addresses and phone numbers are never imported.
        Names left out are not recoverable from this import.
      </p>

      <div>
        <TinyLabel className="mb-2">Detected</TinyLabel>
        <div className="flex flex-wrap gap-1.5">
          {detectedFields.map((field, idx) => (
            <PIIBadge key={idx} field={field} />
          ))}
        </div>
      </div>

      <div className="p-3 rounded-lg bg-muted/30 border-l-4 border-success">
        <div className="flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-success mt-0.5 shrink-0" aria-hidden="true" />
          <div className="text-sm">
            <span className="font-medium text-success">Stored names</span>
            <span className="text-muted-foreground">
              {' '}
              are encrypted apart from your recruiting data and shown only to accounts an admin has granted.{' '}
            </span>
            <span className="text-foreground">
              Metrics, dates and recruiter data are the same either way.
            </span>
          </div>
        </div>
      </div>

      <div>
        <button
          type="button"
          className={`${BUTTON.secondary} w-full justify-between`}
          onClick={() => setShowDetails(!showDetails)}
          aria-expanded={showDetails}
        >
          <span>View sample data</span>
          {showDetails ? (
            <ChevronUp className="w-4 h-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="w-4 h-4" aria-hidden="true" />
          )}
        </button>

        {showDetails && sampleData.length > 0 && (
          <div className="mt-2 rounded-lg border border-border overflow-hidden">
            <div className="divide-y divide-border/50">
              {sampleData.slice(0, 4).map((sample, idx) => (
                <div key={idx} className="px-3 py-2 text-xs">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded text-micro font-medium bg-primary/20 text-primary uppercase">
                      {sample.type}
                    </span>
                    <span className="text-muted-foreground tabular-nums">{sample.field}</span>
                  </div>
                  <div className="text-foreground tabular-nums truncate">{sample.value}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </GlassModal>
  );
}

// Compact badge for PII type
function PIIBadge({ field }: { field: PIIField }) {
  const icon = PII_TYPE_ICONS[field.type] || PII_TYPE_ICONS.name;

  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full bg-muted border border-border text-xs">
      <span className="text-primary">{icon}</span>
      <span className="text-foreground">{field.description.split(' ')[0]}</span>
      <span className="inline-flex items-center justify-center min-w-[20px] px-1 py-0.5 rounded-full text-micro font-medium bg-primary text-primary-foreground">
        {field.count > 999 ? '999+' : field.count}
      </span>
    </span>
  );
}

export default PIIWarningDrawer;
