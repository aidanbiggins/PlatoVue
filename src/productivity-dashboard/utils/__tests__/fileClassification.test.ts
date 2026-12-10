import { classifyFileName, classifyFiles } from '../fileClassification';

describe('fileClassification', () => {
  describe('classifyFileName', () => {
    // --- EXISTING PATTERNS (should pass with current logic) ---

    describe('requisitions patterns', () => {
      it('classifies "req" keyword', () => {
        expect(classifyFileName('Req_Export_2026.csv')).toBe('requisitions');
      });

      it('classifies "job" keyword', () => {
        expect(classifyFileName('Job_export_1_5_2026_8_55_AM.xls')).toBe('requisitions');
      });

      it('classifies "universal" keyword', () => {
        expect(classifyFileName('Universal_Application_Report.xlsx')).toBe('requisitions');
      });
    });

    describe('candidates patterns', () => {
      it('classifies "cand" keyword', () => {
        expect(classifyFileName('Candidates_export.csv')).toBe('candidates');
      });

      it('classifies "applicant" keyword', () => {
        expect(classifyFileName('Applicant_data_2026.xlsx')).toBe('candidates');
      });
    });

    describe('events patterns', () => {
      it('classifies "event" keyword', () => {
        expect(classifyFileName('Event_log_march.csv')).toBe('events');
      });

      it('classifies "activity" keyword', () => {
        expect(classifyFileName('Activity_export.xlsx')).toBe('events');
      });

      it('classifies "history" keyword', () => {
        expect(classifyFileName('Candidate_history.csv')).toBe('events');
      });
    });

    describe('users patterns', () => {
      it('classifies "user" keyword', () => {
        expect(classifyFileName('User_directory.csv')).toBe('users');
      });

      it('classifies "recruiter" keyword', () => {
        expect(classifyFileName('Recruiter_list.xlsx')).toBe('users');
      });

      it('classifies "team" keyword', () => {
        expect(classifyFileName('Team_roster.csv')).toBe('users');
      });
    });

    describe('unrecognized files', () => {
      it('returns null for unrecognized patterns', () => {
        expect(classifyFileName('random_data.csv')).toBeNull();
      });
    });

    // --- BUG: MISSING PATTERNS (these SHOULD be classified but currently are not) ---
    // These tests reproduce the reported bug where Submittal files are silently dropped.

    describe('BUG: missing patterns from excelParser.ts', () => {
      it('should classify "submittal" as candidates (Bullhorn submittal export)', () => {
        // Example timestamped export name: Submittal_export_1_5_2026_9_00_AM.xls
        // Currently DROPPED — "submittal" not in filename classifier
        expect(classifyFileName('Submittal_export_1_5_2026_9_00_AM.xls')).toBe('candidates');
      });

      it('should classify "position" as requisitions', () => {
        expect(classifyFileName('Position_export.xlsx')).toBe('requisitions');
      });

      it('should classify "opening" as requisitions', () => {
        expect(classifyFileName('Job_Opening_Report.csv')).toBe('requisitions');
      });

      it('should classify "vacancy" as requisitions', () => {
        expect(classifyFileName('Vacancy_list_2026.xlsx')).toBe('requisitions');
      });

      it('should classify "talent" as candidates', () => {
        expect(classifyFileName('Talent_pipeline.csv')).toBe('candidates');
      });

      it('should classify "action" as events', () => {
        expect(classifyFileName('Action_log_export.csv')).toBe('events');
      });

      it('should classify "log" as events', () => {
        expect(classifyFileName('Workflow_log.xlsx')).toBe('events');
      });

      it('should classify "employee" as users', () => {
        expect(classifyFileName('Employee_directory.csv')).toBe('users');
      });

      it('should classify "staff" as users', () => {
        expect(classifyFileName('Staff_list.xlsx')).toBe('users');
      });
    });
  });

  describe('classifyFiles', () => {
    it('classifies the user-reported Bullhorn 3-file set correctly', () => {
      // This is the exact scenario reported by the user:
      // - Job_export → Requisitions
      // - Person_export → Candidates (currently happens)
      // - Submittal_export → DROPPED (this is the bug)
      const files = [
        'Job_export_1_5_2026_8_55_AM.xls',
        'Person_export_3_3_2026_1_47_PM.xls',
        'Submittal_export_1_5_2026_9_00_AM.xls',
      ];

      const result = classifyFiles(files);

      // All 3 files should be classified — none dropped
      expect(result.requisitions).toBe('Job_export_1_5_2026_8_55_AM.xls');
      // Submittal is the iCIMS universal report with candidate data
      expect(result.candidates).toBe('Submittal_export_1_5_2026_9_00_AM.xls');
      // Person_export is a 9-row recruiter directory — should be users, not candidates
      expect(result.users).toBe('Person_export_3_3_2026_1_47_PM.xls');
    });

    it('does not silently drop files with unrecognized patterns', () => {
      const files = [
        'Job_export.xls',
        'Submittal_export.xls',
      ];

      const result = classifyFiles(files);
      expect(result.requisitions).toBe('Job_export.xls');
      expect(result.candidates).toBe('Submittal_export.xls');
    });

    it('handles standard file naming (no conflicts)', () => {
      const files = [
        'Requisitions_2026.csv',
        'Candidates_2026.csv',
        'Events_2026.csv',
        'Users_2026.csv',
      ];

      const result = classifyFiles(files);
      expect(result.requisitions).toBe('Requisitions_2026.csv');
      expect(result.candidates).toBe('Candidates_2026.csv');
      expect(result.events).toBe('Events_2026.csv');
      expect(result.users).toBe('Users_2026.csv');
    });

    describe('BUG: person + submittal conflict', () => {
      it('should not let person and submittal both fight for candidates slot', () => {
        // When both "person" and "submittal" files are present,
        // "submittal" should go to candidates (it has candidate application data)
        // "person" should go to users (it is a recruiter directory)
        //
        // Currently: person → candidates, submittal → DROPPED
        // After fix: submittal → candidates, person → users
        const files = [
          'Person_export.xls',
          'Submittal_export.xls',
        ];

        const result = classifyFiles(files);
        expect(result.candidates).toBe('Submittal_export.xls');
        expect(result.users).toBe('Person_export.xls');
      });
    });
  });
});
