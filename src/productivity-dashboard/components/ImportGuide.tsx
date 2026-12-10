// Import Guide Component - Comprehensive data requirements guide
// Shows what data enables which features

import React, { useState, useEffect } from 'react';
import { Check, Copy } from 'lucide-react';
import { GlassModal, Button, Segmented } from './common';
import { PanelTitle, LabelTitle } from './v2/HeadingsV2';
import { trackEvent } from '../services/analyticsService';
import { useClipboardFeedback } from '../hooks/useClipboardFeedback';

interface ImportGuideProps {
  open?: boolean;
  onClose: () => void;
}

type TabType = 'requirements' | 'icims' | 'greenhouse' | 'lever' | 'generic';

export function ImportGuide({ open = true, onClose }: ImportGuideProps) {
  const [activeTab, setActiveTab] = useState<TabType>('requirements');

  useEffect(() => {
    if (!open) return;
    trackEvent('import_guide', { tab: 'requirements' });
  }, [open]);

  const handleTabChange = (tab: TabType) => {
    setActiveTab(tab);
    trackEvent('import_guide', { tab });
  };

  return (
    <GlassModal
      open={open}
      title="Data import guide"
      description="What to export from your ATS, and what each column unlocks."
      size="lg"
      align="top"
      onClose={onClose}
      footer={<Button onClick={onClose} fullWidthOnMobile>Close</Button>}
    >
      {/* Source tabs */}
      <div className="-mt-1 overflow-x-auto">
        <Segmented
          ariaLabel="ATS"
          value={activeTab}
          onChange={handleTabChange}
          options={[
            { value: 'requirements', label: 'What do I need?' },
            { value: 'icims', label: 'iCIMS' },
            { value: 'greenhouse', label: 'Greenhouse' },
            { value: 'lever', label: 'Lever' },
            { value: 'generic', label: 'Other ATS' },
          ]}
        />
      </div>

      {activeTab === 'requirements' && <RequirementsTab />}
      {activeTab === 'icims' && <ICIMSTab />}
      {activeTab === 'greenhouse' && <GreenhouseTab />}
      {activeTab === 'lever' && <LeverTab />}
      {activeTab === 'generic' && <GenericTab />}
    </GlassModal>
  );
}

/** One file the import takes: what it is, the columns it needs, and what it unlocks. */
const IMPORT_FILES: ReadonlyArray<{ name: string; need: string; columns: string; unlocks: string }> = [
  {
    name: '1. Jobs',
    need: 'Required (or the applications file on its own)',
    columns: 'Job ID, Job name, Status (Open / Closed / On hold), Open date, Close date, Recruiter, Hiring manager, Department. Optional: Requisition ID (shown as the req number), Openings remaining, Office, Level.',
    unlocks: 'Open reqs, req age, workload per recruiter and hiring manager, Leader View.',
  },
  {
    name: '2. Applications',
    need: 'Required for anything about candidates',
    columns: 'Application ID and Job ID on every row. Then: Stage, Status (Active / Rejected / Hired), Application date, Source, Rejection date, Rejection reason, Offer date, Offer accepted date, Hire date, Start date. Optional: Candidate ID, Credited to / Sourcer, Candidate name.',
    unlocks: 'Hires, offers and accept rate, time to fill, sources, Starts, current pipeline by stage.',
  },
  {
    name: '3. Stage history',
    need: 'Optional, and the biggest upgrade',
    columns: 'One row per stage an application entered: Application ID, Stage, Date entered. Optional: Date exited, Job ID.',
    unlocks: 'Bottlenecks, Velocity, Quality, Forecasting, On-Track and the Hiring Blueprint, time in each stage, and pace alerts. Without it those pages are hidden, since they cannot be measured from current stages alone.',
  },
  {
    name: '4. Users',
    need: 'Optional',
    columns: 'Name (as the other files spell it) or User ID, Email, Role, Status (Active / Disabled), Created date.',
    unlocks: 'Departed people leave the people lists; recruiter credit stops at the day someone joined.',
  },
];

function RequirementsTab() {
  return (
    <div>
      <p className="text-sm text-muted-foreground mb-4">
        You do not need an API connection. Export up to four files from your ATS and drop them in together; the file names tell PlatoVue which is which
        (&ldquo;jobs&rdquo;, &ldquo;applications&rdquo; or &ldquo;candidates&rdquo;, &ldquo;stage history&rdquo;, &ldquo;users&rdquo;). Pick your ATS above for exact menu steps.
      </p>

      <div className="space-y-3 mb-4">
        {IMPORT_FILES.map(file => (
          <div key={file.name} className="rounded-lg border border-border/50 bg-muted/30 p-3 space-y-1.5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <LabelTitle>{file.name}</LabelTitle>
              <span className="text-xs text-muted-foreground">{file.need}</span>
            </div>
            <p className="text-sm text-foreground">{file.columns}</p>
            <p className="text-sm text-muted-foreground"><span className="font-medium text-foreground">Unlocks:</span> {file.unlocks}</p>
          </div>
        ))}
      </div>

      <LabelTitle className="mb-2">Good to know</LabelTitle>
      <ul className="mb-4 list-disc list-inside space-y-1.5 text-sm text-foreground">
        <li><strong>Application ID matters.</strong> One row is one application. A file with no Application ID column is refused with a message that names the column to add, rather than imported half-empty.</li>
        <li><strong>Start date is the first day, not the hire.</strong> The hire is the Hire date column, else the Offer accepted date. A hire with only a start date is dated by it, and the import summary says how many.</li>
        <li><strong>Interviews and scorecards</strong> are not read from files yet, so the Interview Calendar, Interviewers, HM friction, Capacity and the hiring runway forecast are hidden for imported data.</li>
        <li><strong>Uploading again.</strong> Choose <em>Replace my data</em> for a full export (anything deleted in the ATS goes away) or <em>Add and update</em> for a partial one.</li>
        <li><strong>Candidate names</strong> are optional. When a name column is present, the importer asks whether to keep the names in the protected name store; they are never sent to AI. Email and phone columns are ignored.</li>
        <li>Columns PlatoVue does not recognize are shown to you to map or skip; nothing is guessed.</li>
      </ul>
    </div>
  );
}

const RECOPS_CLIPBOARD_TEXT = `Hi! I need a Recruiting Workflow Search export from iCIMS. Can you set this up?

HOW TO EXPORT:
1. Go to Search > Recruiting Workflow Search
2. Set date range (last 12 months is ideal)
3. Click "Modify Columns" and add the columns below
4. Search, then Export > Excel

REQUIRED COLUMNS (dashboard won't work without these):
- Job : Requisition ID
- Person : System ID

CORE COLUMNS (enables recruiter metrics, TTF, filtering):
- Hire/Rehire Date
- Recruiter : Full Name: First Last
- Hiring Manager : Full Name: First Last
- Job : Job Title and Job Code
- Job : Date Opened
- Job : Status
- Job : Department

SOURCE DETECTION (add any that match your sources):
- Last Resume Submissions: LinkedIn
- Last Resume Submissions: Employee Referral
- Last Resume Submissions: Indeed Apply
- Last Resume Submissions: Recruiter
- Last Resume Submissions: External Portal
- Last Resume Submissions: Internal Portal
- Last Resume Submissions: Vendor Portal

INTERVIEW STAGES (add all that exist in your workflow):
- Last Interview: Phone Screen Staffing
- Last Interview: Phone Screen Hiring Manager
- Last Interview: 1st Round Interview
- Last Interview: 2nd Round Interview
- Last Interview: Final Interview
- Last Interview: Decision Pending

OFFER PIPELINE:
- Last Offer: Offer Routed for Approval
- Last Offer: Offer Details Complete
- Last Offer: Received Signed Offer Letter
- Last Offer: Offer Declined/Rejected
- Last Offer: Offer Rescinded

HIRED / ONBOARDING:
- Last Hired: Closed Requisition
- Last Hired: Begin Onboarding - U.S. (Portal)
- Last Hired: Begin Onboarding - International
- Last Hired: Onboarding Completed

REJECTIONS & WITHDRAWALS:
- Last Interview: Interviewed; Not Selected
- Last Interview: Phone Screen Staffing; Not Selected
- Last Interview: Candidate Withdrew
- Last Resume Submissions: Candidate Withdrew

NICE-TO-HAVE:
- Job : Office Location
- Job : Business Unit
- Person : Full Name: First Last (optional; you choose at import whether names are stored)

TIP: If in doubt, select ALL columns that start with "Last Resume Submissions:", "Last Interview:", "Last Offer:", and "Last Hired:". The tool will figure out the rest.`;

function ICIMSTab() {
  const { copy, copied, error } = useClipboardFeedback();

  const handleCopyForRecOps = () => {
    void copy(RECOPS_CLIPBOARD_TEXT);
  };

  return (
    <div>
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2 mb-4">
        <PanelTitle>Exporting from iCIMS</PanelTitle>
        <Button
          icon={copied ? Check : Copy}
          onClick={handleCopyForRecOps}
          fullWidthOnMobile
        >
          {copied ? 'Copied' : 'Copy column list'}
        </Button>
      </div>

      {error && <p role="alert" className="mb-4 text-sm text-destructive">{error}</p>}
      <span role="status" className="sr-only">{copied ? 'Column list copied to clipboard' : ''}</span>

      <div className="p-3 rounded-lg bg-success/10 border border-success/30 text-foreground mb-4">
        <strong>Best Method: Recruiting Workflow Search</strong><br />
        This single export contains jobs AND candidates together &mdash; one file does it all.
      </div>

      <div className="rounded-lg border border-border/50 bg-muted/30 p-4 mb-4">
        <LabelTitle className="mb-2">Step-by-Step: Recruiting Workflow Export</LabelTitle>
        <ol className="mb-0 list-decimal list-inside space-y-2 text-foreground">
          <li>
            Go to <strong>Search &gt; Recruiting Workflow Search</strong>
          </li>
          <li>
            Set your date range and any filters (e.g., specific recruiters or departments)
          </li>
          <li>
            Click <strong>Modify Columns</strong> and add the columns below. Use the tier guide to decide how many to include.
          </li>
          <li>
            Click <strong>Search</strong>, then <strong>Export &gt; Excel</strong>
          </li>
          <li>
            Drop the exported file into PlatoVue
          </li>
        </ol>
      </div>

      {/* Tier 1: Required */}
      <div className="rounded-lg border border-border/50 bg-muted/30 p-4 mb-4 border-l-4 border-l-destructive">
        <LabelTitle className="mb-1 text-destructive">TIER 1 &mdash; Required</LabelTitle>
        <p className="text-xs text-muted-foreground mb-3">Dashboard won't load without these.</p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          <div className="p-2 rounded bg-destructive/10 text-sm">
            <code className="text-accent">Job : Requisition ID</code>
            <span className="text-muted-foreground ml-2">&mdash; Unique job identifier</span>
          </div>
          <div className="p-2 rounded bg-destructive/10 text-sm">
            <code className="text-accent">Person : System ID</code>
            <span className="text-muted-foreground ml-2">&mdash; Unique candidate identifier</span>
          </div>
        </div>
      </div>

      {/* Tier 2: Core */}
      <div className="rounded-lg border border-border/50 bg-muted/30 p-4 mb-4 border-l-4 border-l-success">
        <LabelTitle className="mb-1 text-success">TIER 2 &mdash; Core (Enables 80% of Features)</LabelTitle>
        <p className="text-xs text-muted-foreground mb-3">Recruiter metrics, TTF, hiring manager analytics, and filtering.</p>
        <div className="space-y-1.5 text-sm">
          <div className="flex flex-col md:flex-row md:items-center gap-1 p-2 rounded bg-success/10">
            <code className="text-accent shrink-0">Hire/Rehire Date</code>
            <span className="text-muted-foreground">&mdash; Time-to-fill, hire counts, close date</span>
          </div>
          <div className="flex flex-col md:flex-row md:items-center gap-1 p-2 rounded bg-success/10">
            <code className="text-accent shrink-0">Recruiter : Full Name: First Last</code>
            <span className="text-muted-foreground">&mdash; Recruiter metrics, workload analysis</span>
          </div>
          <div className="flex flex-col md:flex-row md:items-center gap-1 p-2 rounded bg-success/10">
            <code className="text-accent shrink-0">Hiring Manager : Full Name: First Last</code>
            <span className="text-muted-foreground">&mdash; HM latency, friction analysis</span>
          </div>
          <div className="flex flex-col md:flex-row md:items-center gap-1 p-2 rounded bg-success/10">
            <code className="text-accent shrink-0">Job : Job Title and Job Code</code>
            <span className="text-muted-foreground">&mdash; Job names, function/level inference</span>
          </div>
          <div className="flex flex-col md:flex-row md:items-center gap-1 p-2 rounded bg-success/10">
            <code className="text-accent shrink-0">Job : Date Opened</code>
            <span className="text-muted-foreground">&mdash; Time filtering, TTF start date</span>
          </div>
          <div className="flex flex-col md:flex-row md:items-center gap-1 p-2 rounded bg-success/10">
            <code className="text-accent shrink-0">Job : Status</code>
            <span className="text-muted-foreground">&mdash; Open / Closed / On Hold filtering</span>
          </div>
          <div className="flex flex-col md:flex-row md:items-center gap-1 p-2 rounded bg-success/10">
            <code className="text-accent shrink-0">Job : Department</code>
            <span className="text-muted-foreground">&mdash; Department-level breakdown</span>
          </div>
        </div>
      </div>

      {/* Tier 3: Full Power */}
      <div className="rounded-lg border border-border/50 bg-muted/30 p-4 mb-4 border-l-4 border-l-primary">
        <LabelTitle className="mb-1 text-primary">TIER 3 &mdash; Full Power (Enables All Analytics)</LabelTitle>
        <p className="text-xs text-muted-foreground mb-3">
          These timestamp columns are the secret to iCIMS. Each one records when a candidate hit a stage &mdash; giving you precise velocity, funnel, and offer analytics.
        </p>

        {/* Source Detection */}
        <div className="mb-4">
          <LabelTitle className="mb-2">Source Detection &amp; Applied Date</LabelTitle>
          <p className="text-xs text-muted-foreground mb-2">
            Add any <code className="text-accent">Last Resume Submissions:</code> columns that match your sources. The earliest date becomes the applied date; the column name identifies the source.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-sm">
            <div className="p-1.5 rounded bg-accent/10"><code className="text-accent text-xs">Last Resume Submissions: LinkedIn</code></div>
            <div className="p-1.5 rounded bg-accent/10"><code className="text-accent text-xs">Last Resume Submissions: Employee Referral</code></div>
            <div className="p-1.5 rounded bg-accent/10"><code className="text-accent text-xs">Last Resume Submissions: Indeed Apply</code></div>
            <div className="p-1.5 rounded bg-accent/10"><code className="text-accent text-xs">Last Resume Submissions: Recruiter</code></div>
            <div className="p-1.5 rounded bg-accent/10"><code className="text-accent text-xs">Last Resume Submissions: External Portal</code></div>
            <div className="p-1.5 rounded bg-accent/10"><code className="text-accent text-xs">Last Resume Submissions: Internal Portal</code></div>
            <div className="p-1.5 rounded bg-accent/10"><code className="text-accent text-xs">Last Resume Submissions: Vendor Portal</code></div>
          </div>
        </div>

        {/* Interview Stages */}
        <div className="mb-4">
          <LabelTitle className="mb-2">Interview Stages</LabelTitle>
          <p className="text-xs text-muted-foreground mb-2">
            Add all <code className="text-accent">Last Interview:</code> columns that exist in your workflow. These drive stage velocity, funnel analysis, and HM latency.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted">
                  <th className="px-3 py-1.5 text-left text-xs font-medium text-muted-foreground uppercase">iCIMS Column</th>
                  <th className="px-3 py-1.5 text-left text-xs font-medium text-muted-foreground uppercase">Stage</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-border"><td className="px-3 py-1.5 text-foreground"><code className="text-xs">Last Interview: Phone Screen Staffing</code></td><td className="px-3 py-1.5 text-muted-foreground">Screen</td></tr>
                <tr className="border-b border-border"><td className="px-3 py-1.5 text-foreground"><code className="text-xs">Last Interview: Phone Screen Hiring Manager</code></td><td className="px-3 py-1.5 text-muted-foreground">HM Screen</td></tr>
                <tr className="border-b border-border"><td className="px-3 py-1.5 text-foreground"><code className="text-xs">Last Interview: 1st Round Interview</code></td><td className="px-3 py-1.5 text-muted-foreground">HM Screen</td></tr>
                <tr className="border-b border-border"><td className="px-3 py-1.5 text-foreground"><code className="text-xs">Last Interview: 2nd Round Interview</code></td><td className="px-3 py-1.5 text-muted-foreground">Onsite</td></tr>
                <tr className="border-b border-border"><td className="px-3 py-1.5 text-foreground"><code className="text-xs">Last Interview: Final Interview</code></td><td className="px-3 py-1.5 text-muted-foreground">Final</td></tr>
                <tr className="border-b border-border"><td className="px-3 py-1.5 text-foreground"><code className="text-xs">Last Interview: Decision Pending</code></td><td className="px-3 py-1.5 text-muted-foreground">Final</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Offer Pipeline */}
        <div className="mb-4">
          <LabelTitle className="mb-2">Offer Pipeline</LabelTitle>
          <p className="text-xs text-muted-foreground mb-2">
            These power offer analytics, acceptance rates, and time-to-offer.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border bg-muted">
                  <th className="px-3 py-1.5 text-left text-xs font-medium text-muted-foreground uppercase">iCIMS Column</th>
                  <th className="px-3 py-1.5 text-left text-xs font-medium text-muted-foreground uppercase">What It Captures</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-border"><td className="px-3 py-1.5 text-foreground"><code className="text-xs">Last Offer: Offer Routed for Approval</code></td><td className="px-3 py-1.5 text-muted-foreground">Offer extended date</td></tr>
                <tr className="border-b border-border"><td className="px-3 py-1.5 text-foreground"><code className="text-xs">Last Offer: Offer Details Complete</code></td><td className="px-3 py-1.5 text-muted-foreground">Offer finalized</td></tr>
                <tr className="border-b border-border"><td className="px-3 py-1.5 text-foreground"><code className="text-xs">Last Offer: Received Signed Offer Letter</code></td><td className="px-3 py-1.5 text-muted-foreground">Offer accepted date</td></tr>
                <tr className="border-b border-border"><td className="px-3 py-1.5 text-foreground"><code className="text-xs">Last Offer: Offer Declined/Rejected</code></td><td className="px-3 py-1.5 text-muted-foreground">Candidate declined offer</td></tr>
                <tr className="border-b border-border"><td className="px-3 py-1.5 text-foreground"><code className="text-xs">Last Offer: Offer Rescinded</code></td><td className="px-3 py-1.5 text-muted-foreground">Company rescinded offer</td></tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Hired / Onboarding */}
        <div className="mb-4">
          <LabelTitle className="mb-2">Hired / Onboarding</LabelTitle>
          <p className="text-xs text-muted-foreground mb-2">
            Backup hire detection when <code className="text-accent">Hire/Rehire Date</code> is empty.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-sm">
            <div className="p-1.5 rounded bg-accent/10"><code className="text-accent text-xs">Last Hired: Closed Requisition</code></div>
            <div className="p-1.5 rounded bg-accent/10"><code className="text-accent text-xs">Last Hired: Begin Onboarding - U.S. (Portal)</code></div>
            <div className="p-1.5 rounded bg-accent/10"><code className="text-accent text-xs">Last Hired: Begin Onboarding - International</code></div>
            <div className="p-1.5 rounded bg-accent/10"><code className="text-accent text-xs">Last Hired: Onboarding Completed</code></div>
          </div>
        </div>

        {/* Terminal Outcomes */}
        <div>
          <LabelTitle className="mb-2">Rejections &amp; Withdrawals</LabelTitle>
          <p className="text-xs text-muted-foreground mb-2">
            These enable rejection/withdrawal tracking and disposition analytics.
          </p>
          <div className="grid grid-cols-1 gap-1.5 text-sm">
            <div className="p-1.5 rounded bg-destructive/5"><code className="text-accent text-xs">Last Interview: Interviewed; Not Selected</code> <span className="text-muted-foreground">&mdash; Company rejected candidate</span></div>
            <div className="p-1.5 rounded bg-destructive/5"><code className="text-accent text-xs">Last Interview: Phone Screen Staffing; Not Selected</code> <span className="text-muted-foreground">&mdash; Rejected at screen</span></div>
            <div className="p-1.5 rounded bg-destructive/5"><code className="text-accent text-xs">Last Interview: Candidate Withdrew</code> <span className="text-muted-foreground">&mdash; Candidate withdrew (post-interview)</span></div>
            <div className="p-1.5 rounded bg-destructive/5"><code className="text-accent text-xs">Last Resume Submissions: Candidate Withdrew</code> <span className="text-muted-foreground">&mdash; Candidate withdrew (pre-interview)</span></div>
          </div>
        </div>
      </div>

      {/* Tier 4: Nice-to-Have */}
      <div className="rounded-lg border border-border/50 bg-muted/30 p-4 mb-4 border-l-4 border-l-border">
        <LabelTitle className="mb-1 text-muted-foreground">TIER 4 &mdash; Nice-to-Have</LabelTitle>
        <p className="text-xs text-muted-foreground mb-3">Enrichment data for deeper slicing.</p>
        <div className="space-y-1.5 text-sm">
          <div className="flex flex-col md:flex-row md:items-center gap-1 p-2 rounded bg-muted/50">
            <code className="text-accent shrink-0">Job : Office Location</code>
            <span className="text-muted-foreground">&mdash; Location analysis, remote/hybrid detection</span>
          </div>
          <div className="flex flex-col md:flex-row md:items-center gap-1 p-2 rounded bg-muted/50">
            <code className="text-accent shrink-0">Job : Business Unit</code>
            <span className="text-muted-foreground">&mdash; Business unit rollups</span>
          </div>
          <div className="flex flex-col md:flex-row md:items-center gap-1 p-2 rounded bg-muted/50">
            <code className="text-accent shrink-0">Person : Full Name: First Last</code>
            <span className="text-muted-foreground">&mdash; Optional. At import you choose to store names in the protected name store or leave them out; email and phone columns are ignored</span>
          </div>
        </div>
      </div>

      {/* Pro Tip */}
      <div className="p-3 rounded-lg bg-accent/10 border border-accent/30 text-foreground mb-4">
        <strong>Pro Tip:</strong> In "Modify Columns", select <strong>ALL</strong> columns that start
        with <code className="text-accent">Last Resume Submissions:</code>,{' '}
        <code className="text-accent">Last Interview:</code>,{' '}
        <code className="text-accent">Last Offer:</code>, and{' '}
        <code className="text-accent">Last Hired:</code>.
        Even if your workflow uses different stage names than listed above, PlatoVue auto-detects the
        stage from the column name.
      </div>

      {/* Common Issues */}
      <div className="p-3 rounded-lg bg-warning/10 border border-warning/30 text-foreground">
        <strong>Common iCIMS Issues:</strong>
        <ul className="mb-0 text-sm list-disc list-inside mt-1">
          <li><code className="text-accent">Job : Requisition ID</code> must be filled on every row; rows without it are skipped</li>
          <li>Add <code className="text-accent">Job : Status</code> so closed jobs read as closed (a hire alone closes a job only under the <em>Hired: Closed Requisition</em> status)</li>
          <li>Add a Source column; the source is read from it, not guessed from other columns</li>
          <li>We use the earliest <code className="text-accent">Last Resume Submissions:</code> date as the applied date</li>
          <li>Don't see stage columns? Your iCIMS admin may have customized workflow names. Include ALL <code className="text-accent">Last</code> columns</li>
          <li>Date formats vary &mdash; we handle MM/DD/YYYY, YYYY-MM-DD, and ISO formats</li>
        </ul>
      </div>
    </div>
  );
}

function GreenhouseTab() {
  return (
    <div>
      <PanelTitle className="mb-2">Greenhouse without the API</PanelTitle>
      <p className="text-sm text-muted-foreground mb-4">
        If your Greenhouse admin or IT team will not create an API key, these exports give PlatoVue the same jobs and applications.
        Report Builder needs at least Job Admin access; Export to Excel gives an .xlsx, which PlatoVue reads as is.
      </p>

      <ol className="mb-4 list-decimal list-inside space-y-3 text-foreground">
        <li>
          <strong>Jobs file.</strong> Reports &gt; Build a report &gt; <strong>Jobs</strong> (or start from the <em>Job summary</em> template).
          Add: Job ID, Job name, Requisition ID, Status, Open date, Close date, Department, Offices, Hiring managers, Recruiter.
          Run it over all jobs, open and closed, then Export to Excel. Name the file with &ldquo;jobs&rdquo; in it.
        </li>
        <li>
          <strong>Applications file.</strong> Reports &gt; Build a report &gt; <strong>Applications</strong> (or <em>Candidates</em>).
          Add: <strong>Application ID</strong>, <strong>Job ID</strong>, Candidate ID, Stage, Status, Application date, Source, Credited to,
          Rejection date, Rejection reason, Offer date, Offer resolved / accepted date, Start date. Name it with &ldquo;applications&rdquo; in it.
          The standard <em>Essential candidate report</em> has no Application ID column, so use Report Builder.
        </li>
        <li>
          <strong>Stage history (optional, Plus and Pro plans).</strong> Greenhouse&rsquo;s own reports keep only the last stage change.
          The full history is the BI Connector table <code className="text-accent">application_stages</code>
          (application_id, stage_name, entered_on, exited_on): ask whoever owns your data warehouse to export it as a CSV named &ldquo;stage history&rdquo;.
        </li>
        <li>
          <strong>Users (optional).</strong> The <em>User summary</em> report: Name, Email, Status. Disabled users then leave the people lists.
        </li>
      </ol>

      <div className="p-3 rounded-lg bg-warning/10 border border-warning/30 text-foreground text-sm">
        Report names and columns follow Greenhouse&rsquo;s help center and can differ by plan. If a column PlatoVue needs is missing,
        the import says which one instead of guessing.
      </div>
    </div>
  );
}

function LeverTab() {
  return (
    <div>
      <PanelTitle className="mb-4">Exporting from Lever</PanelTitle>

      <div className="rounded-lg border border-border/50 bg-muted/30 p-4 mb-4">
        <LabelTitle className="mb-2">Recommended: Data Export</LabelTitle>
        <ol className="mb-0 list-decimal list-inside space-y-2 text-foreground">
          <li>Go to <strong>Visual Insights &gt; Exports</strong> (Super Admins, or users they grant export access). Under Advanced data options choose <strong>All results</strong>, or the export stops at 50 rows</li>
          <li>Export <strong>Opportunities</strong> (this includes candidates + postings)</li>
          <li>Include fields:
            <ul className="text-sm list-disc list-inside ml-4 mt-1">
              <li>Opportunity ID (each row&rsquo;s key), Posting ID</li>
              <li>Posting Title, Posting State</li>
              <li>Candidate Name (optional), Stage, Origin (source)</li>
              <li>Created At, Stage Changed At</li>
              <li>Owner (recruiter), Hiring Manager</li>
              <li>Archived Reason (for rejections)</li>
            </ul>
          </li>
        </ol>
      </div>

      <LabelTitle className="mb-3">Lever Column Mapping</LabelTitle>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-muted">
              <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground uppercase">Lever Column</th>
              <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground uppercase">Maps To</th>
            </tr>
          </thead>
          <tbody>
            <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">Posting ID, Requisition ID</td><td className="px-3 py-2"><code className="text-accent">req_id</code></td></tr>
            <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">Posting Title</td><td className="px-3 py-2"><code className="text-accent">req_title</code></td></tr>
            <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">Posting Created At</td><td className="px-3 py-2"><code className="text-accent">opened_at</code></td></tr>
            <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">Posting State</td><td className="px-3 py-2"><code className="text-accent">status</code></td></tr>
            <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">Owner</td><td className="px-3 py-2"><code className="text-accent">recruiter_id</code></td></tr>
            <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">Hiring Manager</td><td className="px-3 py-2"><code className="text-accent">hiring_manager_id</code></td></tr>
            <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">Opportunity ID</td><td className="px-3 py-2"><code className="text-accent">application_id</code></td></tr>
            <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">Opportunity Created At</td><td className="px-3 py-2"><code className="text-accent">applied_at</code></td></tr>
            <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">Stage</td><td className="px-3 py-2"><code className="text-accent">current_stage</code></td></tr>
            <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">Stage Changed At</td><td className="px-3 py-2"><code className="text-accent">current_stage_entered_at</code></td></tr>
            <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">Origin, Source</td><td className="px-3 py-2"><code className="text-accent">source</code></td></tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

function GenericTab() {
  return (
    <div>
      <PanelTitle className="mb-4">Any ATS / Custom Export</PanelTitle>

      <p className="text-muted-foreground mb-4">
        PlatoVue works with any ATS that can export to CSV or Excel. Here's how to prepare your data.
      </p>

      <div className="rounded-lg border border-border/50 bg-muted/30 p-4 mb-4">
        <LabelTitle className="mb-2">Option 1: Single Combined File (Recommended)</LabelTitle>
        <p className="text-sm text-muted-foreground mb-2">
          One row per candidate-job combination. Include job info repeated for each candidate.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted">
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground uppercase">Column Name</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground uppercase">Example Value</th>
                <th className="px-3 py-2 text-left text-xs font-medium text-muted-foreground uppercase">Required?</th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">job_id, req_id</td><td className="px-3 py-2 text-muted-foreground">REQ-2024-001</td><td className="px-3 py-2 text-destructive font-medium">Yes</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">job_title, title</td><td className="px-3 py-2 text-muted-foreground">Senior Engineer</td><td className="px-3 py-2 text-foreground">Recommended</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">open_date, opened_at</td><td className="px-3 py-2 text-muted-foreground">2024-01-15</td><td className="px-3 py-2 text-foreground">For time to fill and req age</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">status, job_status</td><td className="px-3 py-2 text-muted-foreground">Open</td><td className="px-3 py-2 text-foreground">Recommended</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">close_date, closed_at</td><td className="px-3 py-2 text-muted-foreground">2024-03-01</td><td className="px-3 py-2 text-foreground">Recommended</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">openings_remaining</td><td className="px-3 py-2 text-muted-foreground">2</td><td className="px-3 py-2 text-foreground">For the runway (openings still to fill)</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">recruiter, recruiter_name</td><td className="px-3 py-2 text-muted-foreground">Jane Smith</td><td className="px-3 py-2 text-foreground">Recommended</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">hiring_manager, hiring_manager_name</td><td className="px-3 py-2 text-muted-foreground">Bob Johnson</td><td className="px-3 py-2 text-foreground">For HM metrics</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">application_id (else candidate_id)</td><td className="px-3 py-2 text-muted-foreground">APP-12345</td><td className="px-3 py-2 text-destructive font-medium">Yes</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">candidate_name</td><td className="px-3 py-2 text-muted-foreground">Alice Williams</td><td className="px-3 py-2 text-foreground">Optional &mdash; stored in the protected name store or left out, your choice at import</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">applied_at, application_date</td><td className="px-3 py-2 text-muted-foreground">2024-01-20</td><td className="px-3 py-2 text-foreground">Recommended</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">current_stage, stage</td><td className="px-3 py-2 text-muted-foreground">Onsite Interview</td><td className="px-3 py-2 text-foreground">Recommended</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">disposition, candidate_status (or Status beside Stage)</td><td className="px-3 py-2 text-muted-foreground">Active, Rejected, Hired, Withdrawn</td><td className="px-3 py-2 text-foreground">Recommended</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">stage_entered_at, stage_date</td><td className="px-3 py-2 text-muted-foreground">2024-02-10</td><td className="px-3 py-2 text-foreground">For current-stage age</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">source</td><td className="px-3 py-2 text-muted-foreground">LinkedIn, Referral</td><td className="px-3 py-2 text-foreground">For source analysis</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">rejection_date, rejection_reason</td><td className="px-3 py-2 text-muted-foreground">2024-02-20, Not a fit</td><td className="px-3 py-2 text-foreground">For exits (a reason like &ldquo;declined offer&rdquo; counts as the candidate&rsquo;s)</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">offer_date, offer_accepted_date</td><td className="px-3 py-2 text-muted-foreground">2024-03-01</td><td className="px-3 py-2 text-foreground">For offers and accept rate</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">hire_date, hired_at</td><td className="px-3 py-2 text-muted-foreground">2024-03-04</td><td className="px-3 py-2 text-foreground">For hires and time to fill</td></tr>
              <tr className="border-b border-border"><td className="px-3 py-2 text-foreground">start_date</td><td className="px-3 py-2 text-muted-foreground">2024-03-18</td><td className="px-3 py-2 text-foreground">First day (Starts); dates a hire only when there is no hire or acceptance date</td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-lg border border-border/50 bg-muted/30 p-4 mb-4">
        <LabelTitle className="mb-2">Option 2: Separate Files</LabelTitle>
        <p className="text-sm text-muted-foreground mb-2">
          If your ATS exports jobs and candidates separately, that works too.
          Just make sure the Job ID matches between files.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-3 rounded bg-success/10">
            <strong className="text-foreground">jobs.csv / requisitions.csv</strong>
            <ul className="text-sm mb-0 mt-2 list-disc list-inside text-foreground">
              <li>job_id (unique identifier)</li>
              <li>title, open_date, status</li>
              <li>recruiter, hiring_manager</li>
              <li>close_date, department</li>
            </ul>
          </div>
          <div className="p-3 rounded bg-accent/10">
            <strong className="text-foreground">candidates.csv / applications.csv</strong>
            <ul className="text-sm mb-0 mt-2 list-disc list-inside text-foreground">
              <li>application_id, job_id (must match!)</li>
              <li>name (optional), applied_at, current_stage</li>
              <li>source, hire_date, start_date</li>
              <li>stage_entered_at, rejection_date</li>
            </ul>
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-border/50 bg-muted/30 p-4 mb-4">
        <LabelTitle className="mb-2">Option 3: Add a stage history file</LabelTitle>
        <p className="text-sm text-muted-foreground">
          One row per stage an application entered, with columns <code className="text-accent">application_id</code>, <code className="text-accent">stage</code> and
          {' '}<code className="text-accent">entered_at</code> (optionally <code className="text-accent">exited_at</code> and <code className="text-accent">job_id</code>).
          Put &ldquo;stage history&rdquo; in the file name. It turns on pace alerts, stage conversion, time in stage and the hiring runway forecast.
        </p>
      </div>

      <div className="p-3 rounded-lg bg-accent/10 border border-accent/30 text-foreground mb-4">
        <strong>Date Formats We Support:</strong>
        <ul className="text-sm mb-0 list-disc list-inside mt-1">
          <li>ISO: 2024-01-15 or 2024-01-15T10:30:00Z</li>
          <li>US: 01/15/2024 or 1/15/2024</li>
          <li>With time: 2024-01-15 10:30:00</li>
        </ul>
      </div>

      <div className="p-3 rounded-lg bg-warning/10 border border-warning/30 text-foreground">
        <strong>Common Issues:</strong>
        <ul className="text-sm mb-0 list-disc list-inside mt-1">
          <li><strong>IDs don't match</strong> - Make sure job_id in candidates file exactly matches job_id in jobs file</li>
          <li><strong>One person, several jobs</strong> - include application_id so each application keeps its own row</li>
          <li><strong>Missing dates</strong> - open_date is critical for time-based filtering</li>
          <li><strong>Status values</strong> - Use "Open", "Closed", "On Hold", or "Canceled"</li>
        </ul>
      </div>
    </div>
  );
}

export default ImportGuide;
