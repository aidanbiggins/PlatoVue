// CSV/Excel Upload Component

import React, { useState, useCallback, useRef, useEffect } from 'react';
import { BookOpen, Building2, ClipboardCopy, FileSpreadsheet, Sparkles, UploadCloud, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { Badge, Button, Disclosure, IconButton, Notice } from './common/controls';
import { InAppLink } from './v2/common/InAppLink';
import { PageTitle } from './v2/HeadingsV2';
import type { SettingsSubView } from './v2/settingsNav';
import { EmptyStateV2 } from './v2/EmptyStateV2';
import { QUIET_DISABLED, SettingsSection } from './v2/SettingsSection';
import { buildExampleDataCsv } from '../utils/exampleData';
import { FILE_ACCEPT } from '../utils/excelParser';
import { readImportFiles } from '../utils/readImportFiles';
import { ImportGuide } from './ImportGuide';
import { useDashboard } from '../hooks/useDashboardContext';
import { ClearDataConfirmationModal } from './common/ClearDataConfirmationModal';
import { ImportProgressModal } from './common/ImportProgressModal';
import { PIIWarningDrawer } from './common/PIIWarningDrawer';
import { UltimateDemoModal } from './common/UltimateDemoModal';
import { ImportProgress, ClearProgress } from '../services/dbService';
import { detectUnmappedHeaders } from '../services/csvParser';
import type { ColumnMappingPreview } from '../services/csvParser';
import { isICIMSFormat } from '../services/icimsParser';
import type { ColumnMappingConfig } from '../types/config';
import type { CsvImportOptions } from '../hooks/useDataLifecycle';
import { detectPII, PIIDetectionResult } from '../services/piiService';
import { classifyFiles } from '../utils/fileClassification';
import { ColumnMappingDrawer } from './v2/ColumnMappingDrawer';
import { ImportSummaryCard } from './v2/ImportSummaryCard';
import type { ImportSummary } from '../types/resilientImportTypes';
import { useAuth } from '../../contexts/AuthContext';
import { supabase } from '../../lib/supabase';
import { trackEvent } from '../services/analyticsService';
import { OrgSwitcher, CreateOrgModal } from './OrgSwitcher';
import { createOrganization } from '../services/organizationService';
import { UltimateDemoBundle, DemoCandidate } from '../types/demoTypes';
import { Requisition, Event, User } from '../types/entities';

// CSV conversion helpers for Ultimate Demo bundle
function formatDateForCSV(date: Date | null | undefined): string {
  if (!date) return '';
  // Use toISOString() for proper UTC timestamp (not local time with misleading 'Z')
  return date.toISOString();
}

function escapeCSV(value: string | null | undefined): string {
  if (value == null) return '';
  const str = String(value);
  // Escape quotes and wrap in quotes if contains comma, quote, or newline
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function convertRequisitionsToCSV(requisitions: Requisition[]): string {
  const headers = [
    'req_id', 'req_title', 'function', 'job_family', 'level', 'location_type',
    'location_region', 'location_city', 'comp_band_min', 'comp_band_max',
    'opened_at', 'closed_at', 'status', 'hiring_manager_id', 'recruiter_id',
    'business_unit', 'headcount_type', 'priority', 'candidate_slate_required', 'search_firm_used'
  ];

  const rows = requisitions.map(r => [
    escapeCSV(r.req_id),
    escapeCSV(r.req_title),
    escapeCSV(r.function),
    escapeCSV(r.job_family),
    escapeCSV(r.level),
    escapeCSV(r.location_type),
    escapeCSV(r.location_region),
    escapeCSV(r.location_city),
    r.comp_band_min?.toString() || '',
    r.comp_band_max?.toString() || '',
    formatDateForCSV(r.opened_at),
    formatDateForCSV(r.closed_at),
    escapeCSV(r.status),
    escapeCSV(r.hiring_manager_id),
    escapeCSV(r.recruiter_id),
    escapeCSV(r.business_unit),
    escapeCSV(r.headcount_type),
    escapeCSV(r.priority),
    r.candidate_slate_required ? 'true' : 'false',
    r.search_firm_used ? 'true' : 'false'
  ].join(','));

  return [headers.join(','), ...rows].join('\n');
}

function convertCandidatesToCSV(candidates: DemoCandidate[]): string {
  // Demo candidates carry no name, email or phone: the CSV has no such columns.
  const headers = [
    'candidate_id',
    'req_id', 'source', 'applied_at', 'first_contacted_at', 'current_stage',
    'current_stage_entered_at', 'disposition', 'hired_at', 'rejected_at', 'withdrawn_at',
    'offer_extended_at', 'offer_accepted_at', 'sourced_by_id', 'is_prospect'
  ];

  const rows = candidates.map(c => [
    escapeCSV(c.candidate_id),
    escapeCSV(c.req_id),
    escapeCSV(c.source),
    formatDateForCSV(c.applied_at),
    formatDateForCSV(c.first_contacted_at),
    escapeCSV(c.current_stage),
    formatDateForCSV(c.current_stage_entered_at),
    escapeCSV(c.disposition),
    formatDateForCSV(c.hired_at),
    formatDateForCSV(c.rejected_at),
    formatDateForCSV(c.withdrawn_at),
    formatDateForCSV(c.offer_extended_at),
    formatDateForCSV(c.offer_accepted_at),
    escapeCSV(c.sourced_by_id),
    c.is_prospect ? 'true' : ''
  ].join(','));

  return [headers.join(','), ...rows].join('\n');
}

function convertEventsToCSV(events: Event[]): string {
  const headers = [
    'event_id', 'candidate_id', 'req_id', 'event_type',
    'from_stage', 'to_stage', 'actor_user_id', 'event_at', 'metadata_json'
  ];

  const rows = events.map(e => [
    escapeCSV(e.event_id),
    escapeCSV(e.candidate_id),
    escapeCSV(e.req_id),
    escapeCSV(e.event_type),
    escapeCSV(e.from_stage),
    escapeCSV(e.to_stage),
    escapeCSV(e.actor_user_id),
    formatDateForCSV(e.event_at),
    escapeCSV(e.metadata_json)
  ].join(','));

  return [headers.join(','), ...rows].join('\n');
}

function convertUsersToCSV(users: User[]): string {
  const headers = ['user_id', 'name', 'role', 'team', 'manager_user_id', 'email'];

  const rows = users.map(u => [
    escapeCSV(u.user_id),
    escapeCSV(u.name),
    escapeCSV(u.role),
    escapeCSV(u.team),
    escapeCSV(u.manager_user_id),
    escapeCSV(u.email)
  ].join(','));

  return [headers.join(','), ...rows].join('\n');
}

/**
 * Lightweight candidate extraction for PII detection only.
 * Parses just the candidate-containing CSV and extracts PII-relevant fields
 * using common header patterns. Much faster than full importCsvData pipeline
 * which also runs iCIMS detection, stage normalization, event generation, etc.
 */
export function extractCandidatesForPII(
  reqCsv: string,
  candCsv?: string,
  columnMapping?: ColumnMappingConfig
): Array<{ candidate_id: string; candidate_name?: string; email?: string; phone?: string }> {
  const Papa = require('papaparse');

  const tryParse = (csv: string | undefined): Array<{ candidate_id: string; candidate_name?: string; email?: string; phone?: string }> => {
    if (!csv) return [];
    const parsed = Papa.parse(csv, { header: true, skipEmptyLines: true });
    if (!parsed.data?.length) return [];

    const rawHeaders: string[] = parsed.meta.fields || [];
    // Strip BOM from first header (Excel UTF-8 exports prepend \uFEFF)
    const lowerHeaders = rawHeaders.map((h: string, i: number) => {
      let clean = h.toLowerCase().trim();
      if (i === 0) clean = clean.replace(/^\uFEFF/, '');
      return clean;
    });

    // Find a header matching any of the given patterns (exact match or substring)
    const findHeader = (patterns: string[]): string | null => {
      for (const p of patterns) {
        const idx = lowerHeaders.findIndex((h: string) => h === p || h.includes(p));
        if (idx >= 0) return rawHeaders[idx];
      }
      return null;
    };

    const mappedHeader = (fields: string[]): string | null => {
      for (const field of fields) {
        const aliases = columnMapping?.customAliases?.[field] || [];
        const match = rawHeaders.find(header => aliases.some(alias => alias.trim().toLowerCase() === header.replace(/^\uFEFF/, '').trim().toLowerCase()));
        if (match) return match;
      }
      return null;
    };

    const nameCol = mappedHeader(['candidate_name']) || findHeader([
      'candidate_name', 'candidate name', 'candidate_name', 'person name', 'person_name',
      'applicant name', 'applicant_name', 'full name', 'full_name', 'fullname', 'name',
    ]);
    const emailCol = mappedHeader(['candidate_email', 'email']) || findHeader([
      'email', 'e-mail', 'e_mail', 'email_address', 'emailaddress',
      'candidate_email', 'candidate email', 'person email', 'person_email',
      'applicant email', 'applicant_email',
    ]);
    const phoneCol = mappedHeader(['candidate_phone', 'phone']) || findHeader([
      'phone', 'phone_number', 'phone number', 'phonenumber',
      'mobile', 'mobile_phone', 'mobile phone', 'cell', 'cell_phone',
      'telephone', 'candidate_phone', 'candidate phone',
      'person phone', 'person_phone', 'applicant phone', 'applicant_phone',
    ]);
    const idCol = findHeader([
      'candidate_id', 'candidate id', 'person id', 'person_id',
      'applicant id', 'applicant_id', 'person id (system id)',
    ]);

    // No PII-like columns found → no candidates in this CSV
    if (!nameCol && !emailCol && !phoneCol) return [];

    return parsed.data.map((row: any, i: number) => ({
      candidate_id: idCol ? (row[idCol] || `row-${i}`) : `row-${i}`,
      candidate_name: nameCol ? row[nameCol] : undefined,
      email: emailCol ? row[emailCol] : undefined,
      phone: phoneCol ? row[phoneCol] : undefined,
    }));
  };

  // Try explicit candidates file first
  const fromCand = tryParse(candCsv);
  if (fromCand.length > 0) return fromCand;

  // Fall back to req file (may be iCIMS universal with candidate columns)
  return tryParse(reqCsv);
}

type ImportMode = 'replace' | 'add';

const IMPORT_MODES: ReadonlyArray<{ value: ImportMode; label: string; detail: string }> = [
  { value: 'replace', label: 'Replace my data', detail: 'Use for a full export. Deletes the data imported before, so anything removed in your ATS goes away too.' },
  { value: 'add', label: 'Add and update', detail: 'Use for a partial export. Adds new rows and updates matching ones; nothing is deleted.' },
];

interface CSVUploadProps {
  onUpload: (
    requisitionsCsv: string,
    candidatesCsv: string,
    eventsCsv: string,
    usersCsv: string,
    isDemo?: boolean,
    onProgress?: (progress: ImportProgress) => void,
    shouldAnonymize?: boolean,
    columnMappingOverride?: ColumnMappingConfig,
    importOptions?: CsvImportOptions
  ) => Promise<{ success: boolean; errors: string[]; summary?: ImportSummary }>;
  isLoading: boolean;
  /**
   * `page` (default) is the first-run screen: centred, with its own workspace
   * switcher and the sample data in plain view. `settings` sits inside the
   * Settings frame, which owns the width; the sidebar names the workspace.
   */
  variant?: 'page' | 'settings';
  /**
   * First-run screen only: opens Settings → Greenhouse. The page has
   * no sidebar, so without it a Greenhouse customer cannot reach the connect
   * form until some data exists.
   */
  onConnectGreenhouse?: () => void;
  /**
   * Settings only: opens another settings page by name (Greenhouse, the three
   * mapping pages). The first-run screen has no settings rail.
   */
  onOpenSettings?: (id: SettingsSubView) => void;
  /** Settings only: whether Greenhouse is connected; null while unknown. Hides the "Using Greenhouse?" line once it is. */
  greenhouseConnected?: boolean | null;
}

interface FileState {
  requisitions: File | null;
  candidates: File | null;
  events: File | null;
  users: File | null;
}

type FileSlot = keyof FileState;
const FILE_SLOTS: FileSlot[] = ['requisitions', 'candidates', 'events', 'users'];
/** Where a picked file will go. A Universal report takes the requisitions slot. */
const SLOT_LABELS: Record<FileSlot, string> = {
  requisitions: 'Requisitions or universal',
  candidates: 'Candidates',
  events: 'Events',
  users: 'Users',
};

/** "840 KB", "2.4 MB". */
function readableFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString()} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Plain-text steps a Greenhouse Site Admin follows; the same ones the Greenhouse
// settings page and the Start guide give.
const GREENHOUSE_ADMIN_STEPS = [
  'Steps to connect PlatoVue to Greenhouse (a Greenhouse Site Admin creates the credential):',
  '1. In Greenhouse, go to Configure > Dev Center > API Credential Management.',
  '2. Create new API credentials. Choose Harvest V3 (OAuth) and the partner Custom.',
  '3. Copy the Client ID and the client secret. Greenhouse shows the secret once.',
  '4. Send both to the person setting up PlatoVue. They paste them in PlatoVue under Settings > Greenhouse. PlatoVue tests the credential and starts the first sync.',
].join('\n');

/** Why example data did not load, as sample_data_failed reports it. Never the error text. */
export type SampleDataErrorClass =
  | 'permission'
  | 'ats_check'
  | 'already_has_data'
  | 'org_changed'
  | 'persist'
  | 'worker'
  | 'pii_prompt'
  | 'exception';

// Phrases from the import's own messages (useDataLifecycle, dbService,
// useDashboardContext). Specific checks come first: a bounded query's
// timeout carries its label ("ATS connection check timeout after …").
const SAMPLE_DATA_ERROR_RULES: ReadonlyArray<[RegExp, SampleDataErrorClass]> = [
  [/only organization admins|permission error|unauthorized/i, 'permission'],
  [/ATS connection|connected to Greenhouse/i, 'ats_check'],
  [/already has data|existing data check|switching between demo and real data/i, 'already_has_data'],
  [/organization changed/i, 'org_changed'],
  [/activity history could not be completed/i, 'worker'],
  [/failed to upsert|timeout after|supabase execution skipped/i, 'persist'],
];

/** The fixed class for an example-data failure message; anything unnamed is 'exception'. */
export function classifySampleDataError(message: string): SampleDataErrorClass {
  return SAMPLE_DATA_ERROR_RULES.find(([pattern]) => pattern.test(message))?.[1] ?? 'exception';
}

export function CSVUpload({ onUpload: onUploadProp, isLoading, variant = 'page', onConnectGreenhouse, onOpenSettings, greenhouseConnected = null }: CSVUploadProps) {
  // Funnel events wrap the one import callback: every path (files, PII and
  // mapping resumes, demos) goes through here. Only counts and classes are sent.
  const demoKindRef = useRef<'basic' | 'full'>('basic');
  // Replace or add, chosen on the form when the organization already has
  // imported data; read here so every resume path (PII, mapping) carries it.
  const importModeRef = useRef<ImportMode | null>(null);
  const onUpload = useCallback<CSVUploadProps['onUpload']>(async (req, cand, event, user, isDemo, onProgress, shouldAnonymize, mappingOverride) => {
    if (!isDemo) trackEvent('csv_import_started', { file_count: [req, cand, event, user].filter(Boolean).length });
    try {
      const options = isDemo ? undefined : { replace: importModeRef.current === 'replace' };
      const result = await onUploadProp(req, cand, event, user, isDemo, onProgress, shouldAnonymize, mappingOverride, options);
      if (isDemo) {
        if (result.success) trackEvent('sample_data_loaded', { demo: demoKindRef.current });
        else trackEvent('sample_data_failed', { demo: demoKindRef.current, error_class: classifySampleDataError(result.errors[0] ?? '') });
      } else if (result.success) {
        trackEvent('csv_import_succeeded', { file_count: [req, cand, event, user].filter(Boolean).length });
      } else {
        trackEvent('csv_import_failed', { error_class: 'import_rejected', error_count: result.errors.length });
      }
      return result;
    } catch (error) {
      if (isDemo) trackEvent('sample_data_failed', { demo: demoKindRef.current, error_class: classifySampleDataError(error instanceof Error ? error.message : '') });
      else trackEvent('csv_import_failed', { error_class: 'exception' });
      throw error;
    }
  }, [onUploadProp]);

  const { clearPersistedData, canImportData, state, rawDataStore, updateConfig } = useDashboard();
  const config = state.dataStore.config;
  const { currentOrg, refreshMemberships, supabaseUser, userRole, session } = useAuth();
  // Ask each time (owner 2026-10-25): an organization with imported data says
  // whether this file replaces it or adds to it. Never offered where Greenhouse
  // syncs, since replacing would delete the synced rows.
  const [importMode, setImportMode] = useState<ImportMode | null>(null);
  importModeRef.current = importMode;
  const asksImportMode = greenhouseConnected !== true && (rawDataStore ?? state.dataStore).requisitions.length > 0;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const fileReadAbortRef = useRef<AbortController | null>(null);
  const [files, setFiles] = useState<FileState>({
    requisitions: null,
    candidates: null,
    events: null,
    users: null
  });
  const [errors, setErrors] = useState<string[]>([]);
  // Which action raised the errors: example data shows them in its own card on
  // the first-run screen, files under the upload form.
  const [errorSource, setErrorSource] = useState<'demo' | 'file'>('file');
  const showErrors = useCallback((source: 'demo' | 'file', messages: string[]) => {
    setErrorSource(source);
    setErrors(messages);
  }, []);
  const [uploading, setUploading] = useState(false);
  // The required-file line turns into an error only after an Import press.
  const [attempted, setAttempted] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [clearProgress, setClearProgress] = useState<ClearProgress | null>(null);
  const [clearError, setClearError] = useState<string | null>(null);
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null);
  const [showCreateOrgModal, setShowCreateOrgModal] = useState(false);
  const [importSummary, setImportSummary] = useState<ImportSummary | null>(null);

  // PII Detection state
  const [showPIIWarning, setShowPIIWarning] = useState(false);
  const [piiDetectionResult, setPiiDetectionResult] = useState<PIIDetectionResult | null>(null);
  const [pendingCsvData, setPendingCsvData] = useState<{ req: string; cand: string; event: string; user: string } | null>(null);
  const [pendingDemoData, setPendingDemoData] = useState<{ req: string; cand: string; event: string; user: string } | null>(null);
  const [isProcessingPII, setIsProcessingPII] = useState(false);

  // Column mapping state
  const [showColumnMapping, setShowColumnMapping] = useState(false);
  const [columnMappingPreview, setColumnMappingPreview] = useState<ColumnMappingPreview | null>(null);
  const [columnMappingSampleRow, setColumnMappingSampleRow] = useState<Record<string, string>>({});
  const [pendingColumnMapping, setPendingColumnMapping] = useState<ColumnMappingConfig | undefined>();

  // Ultimate Demo state
  const [showUltimateDemoModal, setShowUltimateDemoModal] = useState(false);

  useEffect(() => {
    setFiles({ requisitions: null, candidates: null, events: null, users: null });
    setPendingCsvData(null);
    setPendingDemoData(null);
    setShowColumnMapping(false);
    setShowPIIWarning(false);
    setPiiDetectionResult(null);
    setColumnMappingSampleRow({});
    setColumnMappingPreview(null);
    setPendingColumnMapping(undefined);
    setImportSummary(null);
    setErrors([]);
    setAttempted(false);
    setUploading(false);
    setImportProgress(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    return () => {
      fileReadAbortRef.current?.abort();
      fileReadAbortRef.current = null;
    };
  }, [currentOrg?.id]);
  const [, setUltimateDemoBundle] = useState<UltimateDemoBundle | null>(null);

  const handleCreateOrg = async (name: string) => {
    if (!supabaseUser?.id) throw new Error('Not authenticated');
    if (!session) throw new Error('Session expired. Please log in again.');
    await createOrganization({ name }, supabaseUser.id);
    await refreshMemberships();
  };

  // Sort picked or dropped files into their slots by name. A file the names
  // do not place fills the requisitions slot only when it is empty.
  const addFiles = useCallback((fileArray: File[]) => {
    if (fileArray.length === 0) return;
    const filesByName = new Map(fileArray.map(f => [f.name, f]));
    const classified = classifyFiles(fileArray.map(f => f.name));

    setFiles(prev => {
      const next = { ...prev };

      if (classified.requisitions) {
        next.requisitions = filesByName.get(classified.requisitions) ?? null;
      }
      if (classified.candidates) {
        next.candidates = filesByName.get(classified.candidates) ?? null;
      }
      if (classified.events) {
        next.events = filesByName.get(classified.events) ?? null;
      }
      if (classified.users) {
        next.users = filesByName.get(classified.users) ?? null;
      }

      if (classified.unclassified.length > 0 && !next.requisitions) {
        next.requisitions = filesByName.get(classified.unclassified[0]) ?? null;
      }

      return next;
    });
    setErrors([]);
  }, []);

  const removeFile = (slot: FileSlot) => {
    setFiles(prev => ({ ...prev, [slot]: null }));
  };

  // Check if user has an org and can import
  const embedded = variant === 'settings';
  const hasNoOrg = !currentOrg;
  const isMemberOnly = userRole === 'member';

  // The first-run screen counts once per mount; Settings reuses this component.
  const firstRunTracked = useRef(false);
  useEffect(() => {
    if (embedded || hasNoOrg || firstRunTracked.current) return;
    firstRunTracked.current = true;
    trackEvent('first_run_shown', { role: isMemberOnly ? 'member' : 'admin', greenhouse_offered: !!onConnectGreenhouse && !isMemberOnly });
  }, [embedded, hasNoOrg, isMemberOnly, onConnectGreenhouse]);

  const [stepsCopy, setStepsCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyGreenhouseSteps = async () => {
    try {
      await navigator.clipboard.writeText(GREENHOUSE_ADMIN_STEPS);
      setStepsCopy('copied');
      trackEvent('gh_steps_copied');
    } catch {
      setStepsCopy('failed');
    }
  };

  const handleSubmit = useCallback(async (e: React.FormEvent) => {
    e.preventDefault();
    if (fileReadAbortRef.current) return;

    // Relaxed validation: Only Requisitions (which can be the Universal file) is strictly required at submit time
    // Logic inside importCsvData will determine if it's a valid Universal file or missing sub-files
    if ((!files.requisitions && !files.candidates) || (asksImportMode && !importMode)) {
      setAttempted(true);
      return;
    }

    const controller = new AbortController();
    fileReadAbortRef.current = controller;
    setUploading(true);
    setErrors([]);
    setImportSummary(null);
    setImportProgress(null);

    try {
      performance.mark('ingest-start');
      console.time('[Ingest] TOTAL');

      let reqCsv: string = '';
      let candCsv: string | undefined;
      let eventCsv: string | undefined;
      let userCsv: string | undefined;

      console.time('[Ingest] 1-file-read');
      const importedFiles = await readImportFiles(files, controller.signal);
      if (controller.signal.aborted) return;
      reqCsv = importedFiles.requisitions || '';
      candCsv = importedFiles.candidates;
      eventCsv = importedFiles.events;
      userCsv = importedFiles.users;
      // One export on its own ("Candidate Report", "Submittal_export") is the
      // whole import: it is read as the one-row-per-application file.
      if (!reqCsv && candCsv) {
        reqCsv = candCsv;
        candCsv = undefined;
      }

      // Smart reclassification: if the "candidates" file is actually a universal iCIMS report
      // (has both req IDs and person IDs), swap it into the requisitions slot.
      // The original req report (if any) moves to the candidates slot for enrichment in importCsvData.
      if (candCsv && candCsv.length > 100) {
        const Papa = require('papaparse');
        const candPreview = Papa.parse(candCsv, { preview: 1, header: true });
        const candHeaders: string[] = candPreview.meta.fields || [];
        if (isICIMSFormat(candHeaders)) {
          console.log('[CSVUpload] Candidates file detected as iCIMS universal format — swapping with requisitions slot');
          const originalReqCsv = reqCsv;
          reqCsv = candCsv;
          candCsv = originalReqCsv; // Req report moves to candidates slot for enrichment
        }
      }

      console.timeEnd('[Ingest] 1-file-read');

      const { preview, sampleRow } = detectUnmappedHeaders(reqCsv, config.columnMapping);
      setPendingColumnMapping(undefined);
      if (preview.unmapped.length > 0) {
        setPendingCsvData({ req: reqCsv, cand: candCsv || '', event: eventCsv || '', user: userCsv || '' });
        setColumnMappingPreview(preview);
        setColumnMappingSampleRow(sampleRow);
        setShowColumnMapping(true);
        setUploading(false);
        return;
      }

      // Lightweight PII check: extract candidate fields without full parse pipeline
      console.time('[Ingest] 2-pii-check');
      const candidatesForPII = extractCandidatesForPII(reqCsv, candCsv, config.columnMapping);

      if (candidatesForPII.length > 0) {
        const piiResult = detectPII(candidatesForPII);

        if (piiResult.hasPII) {
          // Store CSV data and show PII warning modal
          setPendingCsvData({ req: reqCsv, cand: candCsv || '', event: eventCsv || '', user: userCsv || '' });
          setPiiDetectionResult(piiResult);
          setShowPIIWarning(true);
          setUploading(false);
          return; // Stop here - user must decide
        }
      }

      console.timeEnd('[Ingest] 2-pii-check');

      // All columns recognized, proceed with import
      const result = await onUpload(
        reqCsv,
        candCsv || '',  // csvParser expects string, empty string handled as empty
        eventCsv || '',
        userCsv || '',
        false, // isDemo
        (progress) => { if (!controller.signal.aborted) setImportProgress(progress); }
      );

      if (controller.signal.aborted) return;
      if (result.success && result.summary) {
        setImportSummary(result.summary);
      } else if (!result.success) {
        showErrors('file', result.errors);
      }
    } catch (error) {
      if (!controller.signal.aborted) showErrors('file', [error instanceof Error ? error.message : 'Unknown error during upload']);
    } finally {
      if (fileReadAbortRef.current === controller) {
        fileReadAbortRef.current = null;
        setUploading(false);
        setImportProgress(null);
      }
    }
  }, [files, onUpload, config.columnMapping, asksImportMode, importMode, showErrors]);

  const handleLoadDemo = useCallback(async () => {
    demoKindRef.current = 'basic';
    setUploading(true);
    setErrors([]);
    setImportSummary(null);
    setImportProgress(null);
    // A failure from the import itself is counted by onUpload; one before it here.
    let reachedUpload = false;

    try {
      // Tallowbrook, the landing's example company, as of the visitor's clock,
      // with ids of its own for this load (see utils/exampleData).
      const sampleData = buildExampleDataCsv(new Date());

      // Lightweight PII check on demo candidates
      const candidatesForPII = extractCandidatesForPII(sampleData.requisitions, sampleData.candidates);

      if (candidatesForPII.length > 0) {
        const piiResult = detectPII(candidatesForPII);

        if (piiResult.hasPII) {
          // Store demo data and show PII warning modal
          setPendingDemoData({
            req: sampleData.requisitions,
            cand: sampleData.candidates,
            event: sampleData.events,
            user: sampleData.users
          });
          setPiiDetectionResult(piiResult);
          setShowPIIWarning(true);
          setUploading(false);
          // Example data has no names, so this prompt means the load stopped short.
          trackEvent('sample_data_failed', { demo: 'basic', error_class: 'pii_prompt' });
          return;
        }
      }

      // No PII detected, proceed with import
      reachedUpload = true;
      const result = await onUpload(
        sampleData.requisitions,
        sampleData.candidates,
        sampleData.events,
        sampleData.users,
        true, // isDemo
        (progress) => setImportProgress(progress)
      );

      if (result.success && result.summary) {
        setImportSummary(result.summary);
      } else if (!result.success) {
        showErrors('demo', result.errors);
      }
    } catch (error) {
      if (!reachedUpload) trackEvent('sample_data_failed', { demo: 'basic', error_class: 'exception' });
      showErrors('demo', [error instanceof Error ? error.message : 'Error loading demo data']);
    } finally {
      setUploading(false);
      setImportProgress(null);
    }
  }, [onUpload, showErrors]);

  // Ultimate Demo handler
  const handleLoadUltimateDemo = useCallback(async (bundle: UltimateDemoBundle) => {
    setShowUltimateDemoModal(false);
    demoKindRef.current = 'full';

    // Guard: refuse to load demo data into an org connected to a real ATS.
    // Mixing demo records with Greenhouse-backfilled data silently pollutes
    // every dashboard query. gh_integrations is the strongest "this is a real
    // tenant" signal we have at the moment.
    if (currentOrg?.id && supabase) {
      let integration: unknown = null;
      try {
        ({ data: integration } = await supabase
          .from('gh_integrations')
          .select('id')
          .eq('organization_id', currentOrg.id)
          .maybeSingle());
      } catch {
        trackEvent('sample_data_failed', { demo: 'full', error_class: 'ats_check' });
        showErrors('demo', ['Cannot check the ATS connection. Demo import was stopped without changing any data.']);
        return;
      }
      if (integration) {
        trackEvent('sample_data_failed', { demo: 'full', error_class: 'ats_check' });
        showErrors('demo', [
          `Demo data is blocked because "${currentOrg.name}" is connected to Greenhouse. ` +
            `Loading demo records here would mix synthetic candidates into your real pipeline ` +
            `and break dashboard metrics. Disconnect the Greenhouse integration first if you ` +
            `really want demo data in this org, or switch to a different org.`,
        ]);
        return;
      }
    }

    setUploading(true);
    setErrors([]);
    setImportSummary(null);
    setImportProgress(null);
    let reachedUpload = false;

    try {
      // Convert bundle to CSV format for import
      const reqCsv = convertRequisitionsToCSV(bundle.requisitions);
      const candCsv = convertCandidatesToCSV(bundle.candidates);
      const eventCsv = convertEventsToCSV(bundle.events);
      const userCsv = convertUsersToCSV(bundle.users);

      // Demo candidates carry no name, email or phone, so there is no PII to
      // detect and nothing for the PII drawer to decide.
      reachedUpload = true;
      const result = await onUpload(
        reqCsv,
        candCsv,
        eventCsv,
        userCsv,
        true, // isDemo
        (progress) => setImportProgress(progress)
      );

      if (result.success && result.summary) {
        setImportSummary(result.summary);
      } else if (!result.success) {
        showErrors('demo', result.errors);
      }
    } catch (error) {
      if (!reachedUpload) trackEvent('sample_data_failed', { demo: 'full', error_class: 'exception' });
      showErrors('demo', [error instanceof Error ? error.message : 'Error loading Ultimate Demo']);
    } finally {
      setUploading(false);
      setImportProgress(null);
      setUltimateDemoBundle(null);
    }
  }, [onUpload, currentOrg, showErrors]);

  const handleClearDataConfirm = async () => {
    setIsClearing(true);
    setClearProgress(null);
    setClearError(null);
    try {
      const result = await clearPersistedData((progress) => {
        setClearProgress(progress);
      });
      if (!result.success) {
        // Keep modal open to show error
        setClearError(result.error || 'Failed to clear database');
      } else {
        setShowClearConfirm(false);
      }
    } catch (err) {
      // Catch any unexpected errors (e.g., timeouts)
      const message = err instanceof Error ? err.message : 'Unknown error clearing data';
      setClearError(message);
    } finally {
      setIsClearing(false);
      setClearProgress(null);
    }
  };

  // PII Modal handlers
  const handlePIIClose = () => {
    setShowPIIWarning(false);
    setPendingCsvData(null);
    setPendingDemoData(null);
    setPendingColumnMapping(undefined);
    setIsProcessingPII(false);
  };

  const handleAnonymize = async () => {
    const data = pendingCsvData || pendingDemoData;
    if (!data) return;

    const isDemo = !!pendingDemoData;
    setIsProcessingPII(true);
    setImportSummary(null);
    setImportProgress(null);

    try {
      const result = await onUpload(
        data.req,
        data.cand,
        data.event,
        data.user,
        isDemo,
        (progress) => setImportProgress(progress),
        false, // leave names out
        pendingColumnMapping
      );

      if (result.success && result.summary) {
        setImportSummary(result.summary);
      } else if (!result.success) {
        showErrors(isDemo ? 'demo' : 'file', result.errors);
      }
      handlePIIClose();
    } catch (error) {
      showErrors(isDemo ? 'demo' : 'file', [error instanceof Error ? error.message : 'Unknown error during import']);
      handlePIIClose();
    } finally {
      setIsProcessingPII(false);
      setImportProgress(null);
    }
  };

  // Column mapping drawer handlers
  const handleColumnMappingConfirm = useCallback(async (
    newMappings: Record<string, string>,
    rememberMappings: boolean
  ) => {
    const data = pendingCsvData;
    if (!data) return;

    setShowColumnMapping(false);
    setUploading(true);
    setImportSummary(null);
    setImportProgress(null);
    let waitingForPrivacyChoice = false;

    try {
      // Build updated column mapping config
      const existingAliases: Record<string, string[]> = { ...(config.columnMapping?.customAliases || {}) };

      for (const [canonical, rawHeader] of Object.entries(newMappings)) {
        const existing = existingAliases[canonical] || [];
        if (!existing.includes(rawHeader)) {
          existingAliases[canonical] = [...existing, rawHeader];
        }
      }

      const overrideMapping: ColumnMappingConfig = {
        customAliases: existingAliases,
        lastImportHeaders: config.columnMapping?.lastImportHeaders,
      };

      // Persist to config if remembering
      if (rememberMappings) {
        const saved = await updateConfig({
          ...config,
          columnMapping: overrideMapping,
          lastUpdated: new Date(),
          lastUpdatedBy: 'user',
        });
        if (!saved.saved) {
          throw new Error(saved.error || 'Could not save your column mappings. The import has not started. Please try again.');
        }
      }

      const candidatesForPII = extractCandidatesForPII(data.req, data.cand, overrideMapping);
      const piiResult = candidatesForPII.length ? detectPII(candidatesForPII) : null;
      if (piiResult?.hasPII) {
        waitingForPrivacyChoice = true;
        setPendingColumnMapping(overrideMapping);
        setPiiDetectionResult(piiResult);
        setShowPIIWarning(true);
        return;
      }

      // Resume import with the override
      const result = await onUpload(
        data.req,
        data.cand,
        data.event,
        data.user,
        false, // isDemo
        (progress) => setImportProgress(progress),
        false, // shouldAnonymize
        overrideMapping
      );

      if (result.success && result.summary) {
        setImportSummary(result.summary);
      } else if (!result.success) {
        showErrors('file', result.errors);
      }
    } catch (error) {
      showErrors('file', [error instanceof Error ? error.message : 'Unknown error during import']);
      handlePIIClose();
    } finally {
      setUploading(false);
      setImportProgress(null);
      if (!waitingForPrivacyChoice) setPendingCsvData(null);
    }
  }, [pendingCsvData, config, onUpload, updateConfig, showErrors]);

  const handleColumnMappingCancel = useCallback(() => {
    setShowColumnMapping(false);
    setPendingCsvData(null);
    setPendingColumnMapping(undefined);
  }, []);

  const handleImportAsIs = async () => {
    const data = pendingCsvData || pendingDemoData;
    if (!data) return;

    const isDemo = !!pendingDemoData;
    setIsProcessingPII(true);
    setImportSummary(null);
    setImportProgress(null);

    try {
      const result = await onUpload(
        data.req,
        data.cand,
        data.event,
        data.user,
        isDemo,
        (progress) => setImportProgress(progress),
        true, // store names
        pendingColumnMapping
      );

      if (result.success && result.summary) {
        setImportSummary(result.summary);
      } else if (!result.success) {
        showErrors(isDemo ? 'demo' : 'file', result.errors);
      }
      handlePIIClose();
    } catch (error) {
      showErrors(isDemo ? 'demo' : 'file', [error instanceof Error ? error.message : 'Unknown error during import']);
    } finally {
      setIsProcessingPII(false);
      setImportProgress(null);
    }
  };

  const busy = uploading || isLoading;
  // A workspace with no rows yet: the settings page offers the same three
  // ways in as the first-run screen, sample data unfolded.
  const workspaceEmpty = (rawDataStore ?? state.dataStore).requisitions.length === 0;
  const selected = FILE_SLOTS.filter(slot => files[slot]).map(slot => ({ slot, file: files[slot] as File }));
  const missingRequired = !files.requisitions && !files.candidates;
  const showRequiredError = attempted && missingRequired;
  // Example-data errors sit under its button on the first-run screen; Settings
  // has no such card, so there they stay with the upload form.
  const errorsInExampleCard = !embedded && !isMemberOnly && errorSource === 'demo';
  const errorList = (
    <ul className="list-disc space-y-1 pl-5">
      {errors.map((err, i) => (
        <li key={i}>{err}</li>
      ))}
    </ul>
  );

  const onDrag = (event: React.DragEvent<HTMLDivElement>, over: boolean) => {
    event.preventDefault();
    event.stopPropagation();
    // Moving between the zone's own children fires dragleave: not a leave.
    if (!over && event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
    if (!busy) setDragging(over);
  };

  const onDrop = (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    if (busy) return;
    addFiles(Array.from(event.dataTransfer?.files ?? []));
  };

  // What each loader actually builds (ultimateDemoGenerator, utils/exampleData).
  const fullDemoLine = 'Named recruiters and hiring managers with set traits and planted patterns to find; the next step shows its size before it loads.';
  const basicDemoLine = 'Tallowbrook, a made-up company: 38 roles (6 open), 902 candidates and 4 recruiters, loaded at once.';
  // The first-run screen keeps its recovery tool; in Settings, clearing
  // data lives in Organization → Danger zone.
  const clearButton = (
    <Button
      variant="ghost"
      className="text-destructive hover:bg-destructive/10 hover:text-destructive"
      onClick={() => setShowClearConfirm(true)}
      disabled={busy}
    >
      Clear database
    </Button>
  );
  const sampleButtons = (
    <div className="flex flex-col sm:flex-row flex-wrap gap-2">
      <div className="flex flex-col gap-1">
        <Button
          variant="secondary"
          icon={Sparkles}
          onClick={() => setShowUltimateDemoModal(true)}
          disabled={busy}
          data-testid="load-ultimate-demo-btn"
          title={fullDemoLine}
        >
          Load full demo
        </Button>
        <span className="text-xs text-muted-foreground sm:max-w-[16rem]">{fullDemoLine}</span>
      </div>
      <div className="flex flex-col gap-1">
        <Button
          variant="secondary"
          onClick={handleLoadDemo}
          loading={uploading}
          disabled={isLoading}
          title={basicDemoLine}
        >
          {uploading ? 'Loading…' : 'Load basic demo'}
        </Button>
        <span className="text-xs text-muted-foreground sm:max-w-[16rem]">{basicDemoLine}</span>
      </div>
    </div>
  );
  const sampleIntro = 'Explore every page before importing your own data: load a sample workspace built from synthetic records.';
  const mappingLink = (id: SettingsSubView, label: string) => (
    <InAppLink tone="primary" onClick={() => onOpenSettings?.(id)}>{label}</InAppLink>
  );

  return (
    <div className={embedded ? 'space-y-6' : 'max-w-4xl mx-auto py-8 px-4 space-y-6'}>
      <ImportGuide open={showGuide} onClose={() => setShowGuide(false)} />

      {/* Workspace context: on the first-run screen there is no sidebar, so
          the switcher lives here. In Settings the sidebar already says it. */}
      {!embedded && (
        <div className="flex justify-between items-center">
          <OrgSwitcher onCreateOrg={() => setShowCreateOrgModal(true)} />
        </div>
      )}

      {/* The first-run screen says what this is and which way in to take. */}
      {!embedded && !hasNoOrg && (
        <header data-testid="first-run-heading">
          <PageTitle>Bring your recruiting data in</PageTitle>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            PlatoVue reads your reqs, candidates and interviews and shows where hiring is stuck.
            {/* Members cannot import, so the ways in are not theirs to take. */}
            {!isMemberOnly && ' '}
            {!isMemberOnly && (onConnectGreenhouse
              ? 'See it with example data first, connect Greenhouse if you use it, or upload a CSV.'
              : 'See it with example data first, or upload a CSV.')}
          </p>
        </header>
      )}

      {/* No Organization — block import, guide user to create */}
      {hasNoOrg && (
        <EmptyStateV2
          className="glass-panel px-6"
          icon={Building2}
          title="Welcome to PlatoVue"
          description="Create an organization to start importing your recruiting data."
          actions={(
            <Button variant="primary" onClick={() => setShowCreateOrgModal(true)}>
              Create organization
            </Button>
          )}
        />
      )}

      {/* Member-Only Warning */}
      {!hasNoOrg && isMemberOnly && (
        <Notice tone="warning" title="View-only access">
          You are a member of <strong className="font-medium text-foreground">{currentOrg?.name}</strong>.
          Only organization admins can import data. Contact your admin if you need to upload data.
        </Notice>
      )}

      {/* One click to see the product: the basic demo, with the full one a link away.
          Members cannot import, so they see the View-only notice instead. */}
      {!embedded && !hasNoOrg && !isMemberOnly && (
        <SettingsSection
          title="See it with example data"
          description="Look around every page first. This is example data; you can clear it and connect your own later."
          data-testid="example-data-card"
        >
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-4">
            <Button
              variant="primary"
              icon={Sparkles}
              onClick={handleLoadDemo}
              loading={uploading}
              disabled={isLoading}
              fullWidthOnMobile
              className="shrink-0"
              data-testid="load-example-data-btn"
            >
              {uploading ? 'Loading…' : 'See it with example data'}
            </Button>
            <InAppLink tone="primary" onClick={() => setShowUltimateDemoModal(true)}>
              Or load the full demo
            </InAppLink>
          </div>
          {errorsInExampleCard && errors.length > 0 && (
            <div className="mt-4" data-testid="example-data-error">
              <Notice tone="danger" title="Example data did not load">
                {errorList}
              </Notice>
            </div>
          )}
        </SettingsSection>
      )}

      {!embedded && !hasNoOrg && !isMemberOnly && onConnectGreenhouse && (
        <SettingsSection
          title="Connect Greenhouse"
          description="Live sync with Greenhouse today. No API access? Import CSV or Excel report exports from Greenhouse or any other ATS."
          data-testid="connect-greenhouse-card"
        >
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <p className="text-sm text-muted-foreground">
              Use a Harvest v3 (OAuth) credential from Greenhouse. PlatoVue reads your jobs, candidates, interviews and offers, then stays in sync on its own every 10 minutes.
            </p>
            <Button variant="primary" onClick={onConnectGreenhouse} disabled={busy} fullWidthOnMobile className="shrink-0">
              Connect Greenhouse
            </Button>
          </div>
          <div className="mt-3 flex flex-col gap-2 md:flex-row md:items-center md:gap-4">
            <p className="text-sm text-muted-foreground">A Greenhouse Site Admin creates the credential.</p>
            <Button variant="secondary" icon={ClipboardCopy} onClick={copyGreenhouseSteps} fullWidthOnMobile data-testid="copy-gh-steps-btn">
              Send these steps to your Greenhouse admin
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground" role="status" data-testid="copy-gh-steps-status">
            {stepsCopy === 'copied' && 'Steps copied. Paste them into an email or message to your Greenhouse admin.'}
            {stepsCopy === 'failed' && 'Could not copy. The steps are in the Import guide under Greenhouse.'}
          </p>
        </SettingsSection>
      )}

      {/* Settings keeps the first-run screen's other way in: a live Greenhouse sync. */}
      {embedded && !hasNoOrg && !isMemberOnly && onOpenSettings && greenhouseConnected !== true && (
        <div data-testid="using-greenhouse-line">
          <Notice
            compact
            role="none"
            action={<InAppLink tone="primary" onClick={() => onOpenSettings('greenhouse-integration')}>Connect Greenhouse</InAppLink>}
          >
            Using Greenhouse with API access? Connect it instead and PlatoVue syncs every 10 minutes.
          </Notice>
        </div>
      )}

      {!hasNoOrg && (
        <SettingsSection
          title="Upload files"
          description={<>Import into <span className="text-foreground">{currentOrg?.name}</span>: jobs, applications, stage history and users files, or one applications export on its own.</>}
          actions={(
            <Button variant="secondary" icon={BookOpen} onClick={() => setShowGuide(true)}>
              Import guide
            </Button>
          )}
        >
          <form onSubmit={handleSubmit} noValidate>
            {/* One drop zone: click to pick, or drop files onto it. */}
            <div
              onDragEnter={(event) => onDrag(event, true)}
              onDragOver={(event) => onDrag(event, true)}
              onDragLeave={(event) => onDrag(event, false)}
              onDrop={onDrop}
              className={cn(
                'flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-8 text-center transition-colors',
                dragging ? 'border-brand bg-brand/5' : 'border-border bg-muted/20',
                busy && 'opacity-60',
              )}
            >
              <span className="flex size-10 items-center justify-center rounded-full bg-muted ring-8 ring-muted/40" aria-hidden="true">
                <UploadCloud className="size-5 text-muted-foreground" />
              </span>
              <div className="space-y-1">
                <p className="text-sm text-muted-foreground">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={busy}
                    className="inline-flex min-h-[44px] items-center rounded-md font-semibold text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed"
                  >
                    Choose files
                  </button>
                  <span className="hidden md:inline"> or drag and drop</span>
                </p>
                <p className="text-xs text-muted-foreground">CSV, XLS or XLSX · up to four files at once</p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                aria-label="Choose files to import"
                className="sr-only"
                accept={FILE_ACCEPT}
                multiple
                disabled={busy}
                onChange={(e) => {
                  const fileList = e.target.files;
                  if (!fileList) return;
                  addFiles(Array.from(fileList));
                  // Clear the picker so removing a file and picking it again works.
                  e.target.value = '';
                }}
              />
            </div>

            {/* What was picked, and where each file will go. */}
            {selected.length > 0 && (
              <ul aria-label="Selected files" className="mt-4 space-y-2">
                {selected.map(({ slot, file }) => (
                  <li key={slot} className="flex items-center gap-3 rounded-xl border border-border bg-background/30 p-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted" aria-hidden="true">
                      <FileSpreadsheet className="size-5 text-muted-foreground" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground" title={file.name}>{file.name}</p>
                      <p className="text-xs text-muted-foreground tabular-nums">{readableFileSize(file.size)}</p>
                    </div>
                    <Badge tone="neutral" className="hidden shrink-0 sm:inline-flex">{SLOT_LABELS[slot]}</Badge>
                    <IconButton aria-label={`Remove ${file.name}`} onClick={() => removeFile(slot)} disabled={busy}>
                      <X className="size-4" aria-hidden="true" />
                    </IconButton>
                  </li>
                ))}
              </ul>
            )}

            <p
              role={showRequiredError ? 'alert' : undefined}
              className={cn('mt-3 text-sm', showRequiredError ? 'text-destructive' : 'text-muted-foreground')}
            >
              {missingRequired
                ? 'A jobs file, or one export with a row per application, is required. Event and user files are optional.'
                : `${selected.length} ${selected.length === 1 ? 'file' : 'files'} ready to import.`}
            </p>

            {asksImportMode && (
              <fieldset className="mt-4">
                <legend className={cn('text-sm font-medium', attempted && !importMode ? 'text-destructive' : 'text-foreground')}>
                  This organization already has imported data. What should this import do?
                </legend>
                <div role="radiogroup" aria-label="Replace or add" className="mt-2 grid gap-3 md:grid-cols-2">
                  {IMPORT_MODES.map(mode => (
                    <label key={mode.value} className={cn('block cursor-pointer rounded-xl border p-3 space-y-1', importMode === mode.value ? 'border-primary/40 bg-primary/5' : 'border-border/50 bg-muted/20')}>
                      <span className="flex min-h-[44px] items-center gap-3">
                        <input type="radio" name="import-mode" checked={importMode === mode.value} disabled={busy} onChange={() => setImportMode(mode.value)} className="h-4 w-4 accent-primary" />
                        <span className="text-sm font-medium text-foreground">{mode.label}</span>
                      </span>
                      <span className="block text-xs text-muted-foreground">{mode.detail}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {/* Errors */}
            {!errorsInExampleCard && errors.length > 0 && (
              <Notice tone="danger" title="The import did not finish" className="mt-4">
                {errorList}
              </Notice>
            )}

            {/* Import Summary */}
            {importSummary && (
              <div className="mt-4">
                <ImportSummaryCard
                  summary={importSummary}
                  onDismiss={() => setImportSummary(null)}
                  liveEventCount={importSummary.pendingEventSynthesis ? (rawDataStore ?? state.dataStore).events.length : undefined}
                  liveCoverageMetrics={importSummary.pendingEventSynthesis ? (state.dataStore.coverageMetrics ?? null) : undefined}
                  liveRepairSuggestions={importSummary.pendingEventSynthesis ? (state.dataStore.repairSuggestions ?? []) : undefined}
                />
                {onOpenSettings && (
                  <p className="text-sm text-muted-foreground" data-testid="import-mapping-links">
                    Next, check how the import was read: {mappingLink('stage-mapping', 'Stage mapping')}, {mappingLink('status-mapping', 'Status mapping')} and {mappingLink('column-mapping', 'Column mapping')}.
                  </p>
                )}
              </div>
            )}

            {/* Submit */}
            <div className="mt-5 flex justify-end border-t border-border/60 pt-5">
              <Button
                type="submit"
                variant="primary"
                className={QUIET_DISABLED}
                loading={busy}
                disabled={!canImportData || hasNoOrg}
                fullWidthOnMobile
              >
                {busy ? 'Processing…' : 'Import data'}
              </Button>
            </div>
          </form>
        </SettingsSection>
      )}

      {/* Sample data: tucked away in Settings, in plain view on first run. */}
      {!hasNoOrg && (embedded ? (
        <section className="glass-panel px-4 md:px-6">
          <Disclosure variant="inline" summary={<span className="font-medium">Try it with sample data</span>} summaryClassName="min-h-14" defaultOpen={workspaceEmpty}>
            <div className="space-y-4 border-t border-border/60 pb-5 pt-4">
              <p className="text-sm text-muted-foreground">{sampleIntro}</p>
              {sampleButtons}
            </div>
          </Disclosure>
        </section>
      ) : (
        <div className="flex">{clearButton}</div>
      ))}

      {/* Clear Data Confirmation Modal */}
      <ClearDataConfirmationModal
        isOpen={showClearConfirm}
        onCancel={() => {
          setShowClearConfirm(false);
          setClearError(null);
        }}
        onConfirm={handleClearDataConfirm}
        isClearing={isClearing}
        clearProgress={clearProgress}
        error={clearError}
      />

      {/* Import Progress Modal */}
      <ImportProgressModal
        isOpen={(uploading || isProcessingPII) && importProgress !== null}
        progress={importProgress}
      />

      {/* PII Warning Drawer */}
      {piiDetectionResult && (
        <PIIWarningDrawer
          isOpen={showPIIWarning}
          onClose={handlePIIClose}
          detectionResult={piiDetectionResult}
          onAnonymize={handleAnonymize}
          onImportAsIs={handleImportAsIs}
          isProcessing={isProcessingPII}
        />
      )}

      {/* Column Mapping Drawer */}
      {columnMappingPreview && (
        <ColumnMappingDrawer
          isOpen={showColumnMapping}
          preview={columnMappingPreview}
          sampleRow={columnMappingSampleRow}
          onConfirm={handleColumnMappingConfirm}
          onCancel={handleColumnMappingCancel}
        />
      )}

      {/* Ultimate Demo Modal */}
      <UltimateDemoModal
        isOpen={showUltimateDemoModal}
        onClose={() => setShowUltimateDemoModal(false)}
        onLoadDemo={handleLoadUltimateDemo}
      />

      {/* Create Organization Modal */}
      <CreateOrgModal
        isOpen={showCreateOrgModal}
        onClose={() => setShowCreateOrgModal(false)}
        onCreate={handleCreateOrg}
      />
    </div>
  );
}
