/**
 * Shared canonical field definitions for column mapping UI.
 * Used by both ColumnMappingDrawer (upload flow) and ColumnMappingSettingsV2 (settings page).
 */

export interface FieldDef {
  key: string;
  description: string;
}

export interface FieldGroup {
  label: string;
  fields: FieldDef[];
}

export const FIELD_GROUPS: FieldGroup[] = [
  {
    label: 'Requisitions',
    fields: [
      { key: 'req_id', description: 'Requisition / job ID' },
      { key: 'req_title', description: 'Job title' },
      { key: 'function', description: 'Department or business function' },
      { key: 'job_family', description: 'Job category or family' },
      { key: 'level', description: 'Job level / grade / band' },
      { key: 'location_type', description: 'Remote, hybrid, or onsite' },
      { key: 'location_region', description: 'Geographic region' },
      { key: 'location_city', description: 'City or office location' },
      { key: 'opened_at', description: 'Date requisition opened' },
      { key: 'closed_at', description: 'Date requisition closed / filled' },
      { key: 'status', description: 'Requisition status' },
      { key: 'hiring_manager_id', description: 'Hiring manager name or ID' },
      { key: 'recruiter_id', description: 'Assigned recruiter or TA owner' },
      { key: 'headcount_type', description: 'New or backfill' },
      { key: 'priority', description: 'Requisition priority / urgency' },
      { key: 'business_unit', description: 'Business unit or division' },
    ],
  },
  {
    label: 'Candidates',
    fields: [
      { key: 'candidate_id', description: 'Candidate / person ID' },
      { key: 'candidate_name', description: 'Candidate full name' },
      { key: 'candidate_email', description: 'Candidate email address' },
      { key: 'candidate_phone', description: 'Candidate phone number' },
      { key: 'source', description: 'Candidate source / origin' },
      { key: 'current_stage', description: 'Current pipeline stage' },
      { key: 'current_stage_entered_at', description: 'Date entered current stage' },
      { key: 'disposition', description: 'Candidate outcome / final status' },
      { key: 'applied_at', description: 'Application date' },
      { key: 'first_contacted_at', description: 'Date of first contact' },
      { key: 'hired_at', description: 'Hire / start date' },
      { key: 'offer_extended_at', description: 'Date offer was extended' },
      { key: 'offer_accepted_at', description: 'Date offer was accepted' },
    ],
  },
  {
    label: 'Events',
    fields: [
      { key: 'event_id', description: 'Event / activity ID' },
      { key: 'event_type', description: 'Event type or action' },
      { key: 'event_at', description: 'Event timestamp' },
      { key: 'actor_user_id', description: 'Who performed the action' },
      { key: 'from_stage', description: 'Previous stage' },
      { key: 'to_stage', description: 'New stage' },
    ],
  },
  {
    label: 'Users',
    fields: [
      { key: 'user_id', description: 'User / employee ID' },
      { key: 'name', description: 'Full name' },
      { key: 'role', description: 'User role' },
      { key: 'team', description: 'Team or department' },
      { key: 'manager_user_id', description: 'Manager / reports-to ID' },
      { key: 'email', description: 'Email address' },
    ],
  },
];

/** Flat list of all canonical field keys */
export const ALL_CANONICAL_FIELDS = FIELD_GROUPS.flatMap(g => g.fields.map(f => f.key));
