/**
 * csvParser — user synthesis from requisition data
 *
 * When importing via multi-file mode (separate req + candidate CSVs) without
 * a users CSV, the parser should synthesize User objects from HM/recruiter IDs
 * found on requisitions. This prevents "No HM" on req cards.
 */
import { importCsvData } from '../csvParser';
import { UserRole } from '../../types';

// ===== HELPERS =====

/** Build a minimal requisition-only CSV string */
function reqCsv(rows: Record<string, string>[]): string {
  const defaults: Record<string, string> = {
    req_id: '',
    req_title: '',
    function: '',
    job_family: '',
    level: '',
    location_type: 'Remote',
    location_region: 'AMER',
    opened_at: '2025-06-01',
    status: 'Open',
    hiring_manager_id: '',
    recruiter_id: '',
  };
  const headers = Object.keys({ ...defaults, ...rows[0] });
  const lines = rows.map(r => {
    const merged = { ...defaults, ...r };
    return headers.map(h => merged[h] ?? '').join(',');
  });
  return [headers.join(','), ...lines].join('\n');
}

/** Build a minimal users CSV string */
function usersCsv(rows: Record<string, string>[]): string {
  const defaults: Record<string, string> = {
    user_id: '',
    name: '',
    role: 'Recruiter',
    team: '',
    email: '',
  };
  const headers = Object.keys({ ...defaults, ...rows[0] });
  const lines = rows.map(r => {
    const merged = { ...defaults, ...r };
    return headers.map(h => merged[h] ?? '').join(',');
  });
  return [headers.join(','), ...lines].join('\n');
}

// ===== TESTS =====

describe('csvParser — user synthesis from requisition data', () => {
  it('should synthesize users when no users CSV is provided (bug reproduction)', () => {
    const csv = reqCsv([{
      req_id: 'REQ-001',
      req_title: 'Software Engineer',
      hiring_manager_id: '4417',
      recruiter_id: '1234',
    }]);

    const result = importCsvData(csv);

    // Bug: users.data was empty → "No HM" on req cards
    expect(result.users.data.length).toBeGreaterThan(0);
  });

  it('should create HM user with namespaced ID and role-prefixed display name', () => {
    const csv = reqCsv([{
      req_id: 'REQ-001',
      req_title: 'Software Engineer',
      hiring_manager_id: '4417',
    }]);

    const result = importCsvData(csv);
    const hmUser = result.users.data.find(u => u.user_id === 'hm-4417');

    expect(hmUser).toBeDefined();
    expect(hmUser!.name).toBe('HM-4417');
    expect(hmUser!.role).toBe(UserRole.HiringManager);

    // Requisition reference rewritten to match
    expect(result.requisitions.data[0].hiring_manager_id).toBe('hm-4417');
  });

  it('should create Recruiter user with namespaced ID', () => {
    const csv = reqCsv([{
      req_id: 'REQ-001',
      req_title: 'Software Engineer',
      recruiter_id: '1234',
    }]);

    const result = importCsvData(csv);
    const recUser = result.users.data.find(u => u.user_id === 'rec-1234');

    expect(recUser).toBeDefined();
    expect(recUser!.name).toBe('Recruiter-1234');
    expect(recUser!.role).toBe(UserRole.Recruiter);

    // Requisition reference rewritten to match
    expect(result.requisitions.data[0].recruiter_id).toBe('rec-1234');
  });

  it('should create two distinct users when same raw ID is both HM and recruiter', () => {
    const csv = reqCsv([{
      req_id: 'REQ-001',
      req_title: 'Software Engineer',
      hiring_manager_id: '4417',
      recruiter_id: '4417',
    }]);

    const result = importCsvData(csv);

    const hmUser = result.users.data.find(u => u.user_id === 'hm-4417');
    const recUser = result.users.data.find(u => u.user_id === 'rec-4417');

    expect(hmUser).toBeDefined();
    expect(recUser).toBeDefined();
    expect(hmUser!.role).toBe(UserRole.HiringManager);
    expect(recUser!.role).toBe(UserRole.Recruiter);

    // Two distinct users, no collision
    expect(result.users.data.filter(u => u.user_id.includes('4417'))).toHaveLength(2);
  });

  it('should deduplicate users within the same role across reqs', () => {
    const csv = reqCsv([
      { req_id: 'REQ-001', req_title: 'Engineer', hiring_manager_id: '4417' },
      { req_id: 'REQ-002', req_title: 'Designer', hiring_manager_id: '4417' },
    ]);

    const result = importCsvData(csv);
    const hmUsers = result.users.data.filter(u => u.user_id === 'hm-4417');

    expect(hmUsers).toHaveLength(1);

    // Both reqs rewritten
    expect(result.requisitions.data[0].hiring_manager_id).toBe('hm-4417');
    expect(result.requisitions.data[1].hiring_manager_id).toBe('hm-4417');
  });

  it('should preserve proper name format for name-like IDs', () => {
    const csv = reqCsv([{
      req_id: 'REQ-001',
      req_title: 'Software Engineer',
      hiring_manager_id: 'Jane Smith',
    }]);

    const result = importCsvData(csv);
    const hmUser = result.users.data.find(u => u.user_id === 'hm-Jane Smith');

    expect(hmUser).toBeDefined();
    // Proper name should be kept as-is, not prefixed with "HM-"
    expect(hmUser!.name).toBe('Jane Smith');
  });

  it('should not double-namespace already-namespaced IDs', () => {
    const csv = reqCsv([{
      req_id: 'REQ-001',
      req_title: 'Software Engineer',
      hiring_manager_id: 'hm-42',
    }]);

    const result = importCsvData(csv);

    // Should stay hm-42, NOT become hm-hm-42
    expect(result.requisitions.data[0].hiring_manager_id).toBe('hm-42');
    const hmUser = result.users.data.find(u => u.user_id === 'hm-42');
    expect(hmUser).toBeDefined();
  });

  it('should re-namespace a wrong-prefix ID in an HM field (rec- in HM slot)', () => {
    const csv = reqCsv([{
      req_id: 'REQ-001',
      req_title: 'Software Engineer',
      hiring_manager_id: 'rec-123',
    }]);

    const result = importCsvData(csv);

    // rec-123 in an HM field must become hm-rec-123, not stay rec-123
    expect(result.requisitions.data[0].hiring_manager_id).toBe('hm-rec-123');
    const hmUser = result.users.data.find(u => u.user_id === 'hm-rec-123');
    expect(hmUser).toBeDefined();
    expect(hmUser!.role).toBe(UserRole.HiringManager);
  });

  it('should re-namespace a wrong-prefix ID in a recruiter field (hm- in recruiter slot)', () => {
    const csv = reqCsv([{
      req_id: 'REQ-001',
      req_title: 'Software Engineer',
      recruiter_id: 'hm-456',
    }]);

    const result = importCsvData(csv);

    // hm-456 in a recruiter field must become rec-hm-456, not stay hm-456
    expect(result.requisitions.data[0].recruiter_id).toBe('rec-hm-456');
    const recUser = result.users.data.find(u => u.user_id === 'rec-hm-456');
    expect(recUser).toBeDefined();
    expect(recUser!.role).toBe(UserRole.Recruiter);
  });

  it('should NOT synthesize users when users CSV IS provided', () => {
    const reqData = reqCsv([{
      req_id: 'REQ-001',
      req_title: 'Software Engineer',
      hiring_manager_id: '4417',
    }]);

    const usersData = usersCsv([{
      user_id: 'user-1',
      name: 'Provided User',
      role: 'HiringManager',
    }]);

    const result = importCsvData(reqData, undefined, undefined, usersData);

    // Users from file, not synthesized
    expect(result.users.data.find(u => u.user_id === 'user-1')).toBeDefined();
    expect(result.users.data.find(u => u.user_id === 'hm-4417')).toBeUndefined();

    // Requisition's hiring_manager_id should NOT be rewritten
    expect(result.requisitions.data[0].hiring_manager_id).toBe('4417');
  });
});
