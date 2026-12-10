/**
 * jobFolderStatus.test.ts — Bug reproduction: "Closed (Filled)" reqs appear as zombies
 *
 * Reported: Req 2024-00001 has Job Folder "Closed (Filled)" in the spreadsheet
 * but PlatoVue classifies it as an open zombie req.
 *
 * Root causes:
 * 1. "Job Folder" column not mapped as alias for `status`
 * 2. "Closed (Filled)" doesn't match RequisitionStatus.Closed (exact match only)
 * 3. iCIMS enrichment doesn't copy `status` from Job export to parsed reqs
 */
import { parseRequisitions, importCsvData } from '../csvParser';
import { RequisitionStatus } from '../../types';

// ===== HELPERS =====

/** Quote a CSV field if it contains commas, quotes, or newlines */
function q(field: string): string {
  if (field.includes(',') || field.includes('"') || field.includes('\n')) {
    return `"${field.replace(/"/g, '""')}"`;
  }
  return field;
}

/** Build a CSV string from headers + rows */
function csv(headers: string[], rows: string[][]): string {
  return [headers.map(q).join(','), ...rows.map(r => r.map(q).join(','))].join('\n');
}

/** Minimal iCIMS universal CSV (submittal-style) */
function icimsUniversalCsv(rows: Record<string, string>[]): string {
  const defaults: Record<string, string> = {
    'Person : System ID': '',
    'Job : Requisition ID': '',
    'Bin': '',
    'Status': '',
    'Source': '',
    'Source Name': '',
    'Application Date': '',
    'Hire/Rehire Date': '',
    'Last Resume Submissions: Recruiter': '',
    'Last Interview: Phone Screen Hiring Manager': '',
  };
  const headers = Object.keys({ ...defaults, ...rows[0] });
  const lines = rows.map(r => {
    const merged = { ...defaults, ...r };
    return headers.map(h => q(merged[h] ?? '')).join(',');
  });
  return [headers.map(q).join(','), ...lines].join('\n');
}

/** Minimal iCIMS Job export CSV (req metadata with Job Folder) */
function jobExportCsv(rows: Record<string, string>[]): string {
  const defaults: Record<string, string> = {
    'Requisition ID': '',
    'First Open (Approved)': '',
    'Job Folder': '',
    'Recruiter : System ID': '',
    'Job Title and Job Code': '',
    'Function': '',
    'Business Unit': '',
    'Hiring Manager : System ID': '',
    'Career Portal Locations : Location': '',
  };
  const headers = Object.keys({ ...defaults, ...rows[0] });
  const lines = rows.map(r => {
    const merged = { ...defaults, ...r };
    return headers.map(h => q(merged[h] ?? '')).join(',');
  });
  return [headers.map(q).join(','), ...lines].join('\n');
}

// ===== BUG REPRODUCTIONS =====

describe('Job Folder → status mapping', () => {

  describe('BUG: "Job Folder" column not recognized as status alias', () => {
    it('should map "Job Folder" column to status field', () => {
      const input = csv(
        ['Requisition ID', 'Job Folder', 'Job Title and Job Code'],
        [['REQ-001', 'Closed (Filled)', 'Engineer (J1001)']]
      );
      const result = parseRequisitions(input);
      // "Job Folder" should be recognized as the status column
      // and "Closed (Filled)" should map to RequisitionStatus.Closed
      expect(result.data[0].status).toBe(RequisitionStatus.Closed);
    });

    it('should map "Open (Approved)" to RequisitionStatus.Open', () => {
      const input = csv(
        ['Requisition ID', 'Job Folder', 'Job Title and Job Code'],
        [['REQ-001', 'Open (Approved)', 'Engineer (J1001)']]
      );
      const result = parseRequisitions(input);
      expect(result.data[0].status).toBe(RequisitionStatus.Open);
    });

    it('should map "Closed (Not Filled)" to RequisitionStatus.Canceled', () => {
      const input = csv(
        ['Requisition ID', 'Job Folder', 'Job Title and Job Code'],
        [['REQ-001', 'Closed (Not Filled)', 'Engineer (J1001)']]
      );
      const result = parseRequisitions(input);
      expect(result.data[0].status).toBe(RequisitionStatus.Canceled);
    });

    it('should map "Hold" to RequisitionStatus.OnHold', () => {
      const input = csv(
        ['Requisition ID', 'Job Folder', 'Job Title and Job Code'],
        [['REQ-001', 'Hold', 'Engineer (J1001)']]
      );
      const result = parseRequisitions(input);
      expect(result.data[0].status).toBe(RequisitionStatus.OnHold);
    });

    it('should map "Open (Approved-Agency)" to RequisitionStatus.Open', () => {
      const input = csv(
        ['Requisition ID', 'Job Folder', 'Job Title and Job Code'],
        [['REQ-001', 'Open (Approved-Agency)', 'Engineer (J1001)']]
      );
      const result = parseRequisitions(input);
      expect(result.data[0].status).toBe(RequisitionStatus.Open);
    });

    it('should map "Pending Approval" to RequisitionStatus.Open', () => {
      // Pending approval is a pre-open state; treat as open for tracking
      const input = csv(
        ['Requisition ID', 'Job Folder', 'Job Title and Job Code'],
        [['REQ-001', 'Pending Approval', 'Engineer (J1001)']]
      );
      const result = parseRequisitions(input);
      expect(result.data[0].status).toBe(RequisitionStatus.Open);
    });
  });

  describe('BUG: iCIMS enrichment should copy status from Job export', () => {
    it('should use Job Folder status when enriching iCIMS reqs', async () => {
      // Simulate the Bullhorn 3-file scenario:
      // - Submittal (universal) → primary req data (status inferred from hireDate)
      // - Job export → enrichment (has authoritative Job Folder)
      const universalData = icimsUniversalCsv([{
        'Person : System ID': '100002',
        'Job : Requisition ID': '2024-00001',
        'Bin': 'Resume Submissions',
        'Status': 'Candidate Withdrew',
        'Source': 'LinkedIn',
        'Application Date': '3/4/2024 10:00:00 AM',
        'Hire/Rehire Date': '',  // No hire → iCIMS parser will set status=Open
        'Last Resume Submissions: Recruiter': '3/4/2024 12:00:00 AM',
      }]);

      const jobData = jobExportCsv([{
        'Requisition ID': '2024-00001',
        'First Open (Approved)': '10/3/2023 8:00:00 AM',
        'Job Folder': 'Closed (Filled)',  // Authoritative: this req IS filled
        'Recruiter : System ID': '200001',
        'Job Title and Job Code': 'Analyst I (J1001)',
        'Function': 'Operations',
        'Business Unit': 'Fabrikam Holdings, Inc. (F100)',
        'Hiring Manager : System ID': '300001',
        'Career Portal Locations : Location': 'US-TX-Springfield',
      }]);

      const result = importCsvData(universalData, jobData);

      const req = result.requisitions.data.find(r => r.req_id === '2024-00001');
      expect(req).toBeDefined();
      // After enrichment, status should reflect Job Folder, not hireDate inference
      expect(req!.status).toBe(RequisitionStatus.Closed);
    });

    it('should NOT override iCIMS status when Job Folder says Open', () => {
      // If Job Folder says Open and iCIMS also says Open, keep Open
      const universalData = icimsUniversalCsv([{
        'Person : System ID': '100001',
        'Job : Requisition ID': 'REQ-OPEN',
        'Bin': 'Resume Submissions',
        'Status': 'Active',
        'Application Date': '1/15/2026 9:00:00 AM',
        'Last Resume Submissions: Recruiter': '1/15/2026 9:00:00 AM',
      }]);

      const jobData = jobExportCsv([{
        'Requisition ID': 'REQ-OPEN',
        'First Open (Approved)': '1/10/2026',
        'Job Folder': 'Open (Approved)',
        'Job Title and Job Code': 'Engineer (R2200)',
        'Hiring Manager : System ID': '1234',
      }]);

      const result = importCsvData(universalData, jobData);
      const req = result.requisitions.data.find(r => r.req_id === 'REQ-OPEN');
      expect(req).toBeDefined();
      expect(req!.status).toBe(RequisitionStatus.Open);
    });
  });

  describe('Resilience: unknown ATS status values', () => {
    // Users upload data from dozens of ATS systems. We need to absorb
    // whatever terminology they use and produce a valid RequisitionStatus.

    // --- Closed-ish terms ---
    it.each([
      ['Filled', RequisitionStatus.Closed],
      ['Completed', RequisitionStatus.Closed],
      ['Hired', RequisitionStatus.Closed],
      ['Position Filled', RequisitionStatus.Closed],
      ['Closed - Filled', RequisitionStatus.Closed],
      ['CLOSED', RequisitionStatus.Closed],
      ['Filled - Internal Transfer', RequisitionStatus.Closed],
    ])('"%s" → Closed', (rawStatus, expected) => {
      const input = csv(
        ['Requisition ID', 'status', 'Job Title'],
        [['REQ-001', rawStatus, 'Engineer']]
      );
      const result = parseRequisitions(input);
      expect(result.data[0].status).toBe(expected);
    });

    // --- Open-ish terms ---
    it.each([
      ['Active', RequisitionStatus.Open],
      ['Recruiting', RequisitionStatus.Open],
      ['Sourcing', RequisitionStatus.Open],
      ['Published', RequisitionStatus.Open],
      ['Posted', RequisitionStatus.Open],
      ['New', RequisitionStatus.Open],
      ['Draft', RequisitionStatus.Open],
      ['In Progress', RequisitionStatus.Open],
      ['Accepting Applications', RequisitionStatus.Open],
      ['Approved', RequisitionStatus.Open],
      ['OPEN', RequisitionStatus.Open],
    ])('"%s" → Open', (rawStatus, expected) => {
      const input = csv(
        ['Requisition ID', 'status', 'Job Title'],
        [['REQ-001', rawStatus, 'Engineer']]
      );
      const result = parseRequisitions(input);
      expect(result.data[0].status).toBe(expected);
    });

    // --- OnHold-ish terms ---
    it.each([
      ['On Hold', RequisitionStatus.OnHold],
      ['Frozen', RequisitionStatus.OnHold],
      ['Paused', RequisitionStatus.OnHold],
      ['Suspended', RequisitionStatus.OnHold],
    ])('"%s" → OnHold', (rawStatus, expected) => {
      const input = csv(
        ['Requisition ID', 'status', 'Job Title'],
        [['REQ-001', rawStatus, 'Engineer']]
      );
      const result = parseRequisitions(input);
      expect(result.data[0].status).toBe(expected);
    });

    // --- Canceled-ish terms ---
    it.each([
      ['Cancelled', RequisitionStatus.Canceled],
      ['Canceled', RequisitionStatus.Canceled],
      ['Withdrawn', RequisitionStatus.Canceled],
      ['Expired', RequisitionStatus.Canceled],
      ['Rejected', RequisitionStatus.Canceled],
    ])('"%s" → Canceled', (rawStatus, expected) => {
      const input = csv(
        ['Requisition ID', 'status', 'Job Title'],
        [['REQ-001', rawStatus, 'Engineer']]
      );
      const result = parseRequisitions(input);
      expect(result.data[0].status).toBe(expected);
    });

    // --- Truly unknown: default to Open so it's visible ---
    it('defaults completely unknown status to Open', () => {
      const input = csv(
        ['Requisition ID', 'status', 'Job Title'],
        [['REQ-001', 'xyzzy_gobbledygook', 'Engineer']]
      );
      const result = parseRequisitions(input);
      expect(result.data[0].status).toBe(RequisitionStatus.Open);
    });

    it('defaults empty status to Open', () => {
      const input = csv(
        ['Requisition ID', 'status', 'Job Title'],
        [['REQ-001', '', 'Engineer']]
      );
      const result = parseRequisitions(input);
      // Empty status should default to Open (visible, included in dashboard)
      expect(result.data[0].status).toBe(RequisitionStatus.Open);
    });
  });

  describe('CSV round-trip: comma-containing fields survive parsing', () => {
    it('should preserve business_unit, HM ID, and location through enrichment', () => {
      const universalData = icimsUniversalCsv([{
        'Person : System ID': '100001',
        'Job : Requisition ID': 'REQ-COMMA',
        'Bin': 'Resume Submissions',
        'Status': 'Active',
        'Application Date': '1/15/2026 9:00:00 AM',
        'Last Resume Submissions: Recruiter': '1/15/2026 9:00:00 AM',
      }]);

      const jobData = jobExportCsv([{
        'Requisition ID': 'REQ-COMMA',
        'First Open (Approved)': '1/10/2026',
        'Job Folder': 'Open (Approved)',
        'Job Title and Job Code': 'Engineer (J1001)',
        'Business Unit': 'Fabrikam Holdings, Inc. (F100)',
        'Hiring Manager : System ID': '300001',
        'Career Portal Locations : Location': 'US-TX-Springfield',
      }]);

      const result = importCsvData(universalData, jobData);
      const req = result.requisitions.data.find(r => r.req_id === 'REQ-COMMA');
      expect(req).toBeDefined();
      // Comma-containing business unit must survive CSV round-trip
      expect(req!.business_unit).toBe('Fabrikam Holdings, Inc. (F100)');
      expect(req!.hiring_manager_id).toBe('300001');
    });
  });

  describe('Closed reqs must not be zombies', () => {
    it('a "Closed (Filled)" req should have status Closed after full import', () => {
      // End-to-end: the exact scenario from the bug report
      // If status is Closed, reqHealthService will skip zombie assessment
      const universalData = icimsUniversalCsv([{
        'Person : System ID': '100002',
        'Job : Requisition ID': '2024-00001',
        'Bin': 'Resume Submissions',
        'Status': 'Candidate Withdrew',
        'Application Date': '3/4/2024 10:00:00 AM',
        'Hire/Rehire Date': '',
        'Last Resume Submissions: Recruiter': '3/4/2024 12:00:00 AM',
      }]);

      const jobData = jobExportCsv([{
        'Requisition ID': '2024-00001',
        'First Open (Approved)': '10/3/2023 8:00:00 AM',
        'Job Folder': 'Closed (Filled)',
        'Job Title and Job Code': 'Analyst I (J1001)',
        'Hiring Manager : System ID': '300001',
      }]);

      const result = importCsvData(universalData, jobData);
      const req = result.requisitions.data.find(r => r.req_id === '2024-00001');

      expect(req).toBeDefined();
      expect(req!.status).toBe(RequisitionStatus.Closed);
      // Should NOT be treated as an open req
      expect(req!.status).not.toBe(RequisitionStatus.Open);
    });
  });
});
