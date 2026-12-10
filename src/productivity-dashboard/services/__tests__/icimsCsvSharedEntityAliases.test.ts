// normalizeColumnName — entity-aware alias precedence
//
// Some headers mean different things on different files: "Start Date" opens
// a req but is a hire date on a candidates file; "Status" is a req status or
// a candidate stage; "ID" is a req, event, or user id. The entity being
// parsed is checked first; without an entity the legacy first-match order of
// COLUMN_ALIASES applies.

import { normalizeColumnName, COLUMN_ALIASES } from '../icimsCsvShared';

describe('normalizeColumnName — entity precedence', () => {
  describe('Start Date', () => {
    it('is opened_at on a requisition file', () => {
      expect(normalizeColumnName('Start Date', undefined, 'requisition')).toBe('opened_at');
    });

    it('is the first day on a candidate file (owner 2026-10-25: a start date is not the hire)', () => {
      expect(normalizeColumnName('Start Date', undefined, 'candidate')).toBe('planned_start_at');
    });

    it('survives header noise (BOM, case, whitespace, punctuation)', () => {
      expect(normalizeColumnName('﻿  START-DATE ', undefined, 'candidate')).toBe('planned_start_at');
      expect(normalizeColumnName('start date', undefined, 'requisition')).toBe('opened_at');
    });
  });

  describe('Status', () => {
    it('is status on a requisition file', () => {
      expect(normalizeColumnName('Status', undefined, 'requisition')).toBe('status');
    });

    it('is current_stage on a candidate file', () => {
      expect(normalizeColumnName('Status', undefined, 'candidate')).toBe('current_stage');
    });
  });

  describe('ID', () => {
    it('is req_id on a requisition file', () => {
      expect(normalizeColumnName('ID', undefined, 'requisition')).toBe('req_id');
    });

    it('is event_id on an event file', () => {
      expect(normalizeColumnName('ID', undefined, 'event')).toBe('event_id');
    });

    it('is user_id on a user file', () => {
      expect(normalizeColumnName('ID', undefined, 'user')).toBe('user_id');
    });
  });

  describe('no entity (legacy first-match)', () => {
    it('Start Date resolves to opened_at (first alias owner in COLUMN_ALIASES)', () => {
      expect(normalizeColumnName('Start Date')).toBe('opened_at');
      expect(normalizeColumnName('Start Date', undefined, undefined)).toBe('opened_at');
    });

    it('Status resolves to status', () => {
      expect(normalizeColumnName('Status')).toBe('status');
    });

    it('ID resolves to req_id', () => {
      expect(normalizeColumnName('ID')).toBe('req_id');
    });

    it('matches the first key in COLUMN_ALIASES order that owns the alias', () => {
      const firstOwner = (alias: string) =>
        Object.keys(COLUMN_ALIASES).find((k) => k === alias || COLUMN_ALIASES[k].includes(alias));
      expect(normalizeColumnName('Start Date')).toBe(firstOwner('start_date'));
      expect(normalizeColumnName('Status')).toBe(firstOwner('status'));
      expect(normalizeColumnName('ID')).toBe(firstOwner('id'));
    });
  });

  describe('entity does not change unambiguous headers', () => {
    it('resolves columns that belong to another entity when the header is unambiguous', () => {
      // 'hire_date' only belongs to hired_at; a requisition parse still finds it
      expect(normalizeColumnName('Hire Date', undefined, 'requisition')).toBe('hired_at');
      // 'requisition_id' only belongs to req_id; a candidate parse still finds it
      expect(normalizeColumnName('Requisition ID', undefined, 'candidate')).toBe('req_id');
    });

    it('returns the normalized header when nothing matches', () => {
      expect(normalizeColumnName('Totally Unknown Column', undefined, 'candidate')).toBe('totally_unknown_column');
    });
  });

  describe('terminal timestamp columns', () => {
    it('resolves the company-rejection date columns', () => {
      for (const h of ['Rejection Date', 'Date Rejected', 'Rejected At', 'Rejected Date']) {
        expect(normalizeColumnName(h, undefined, 'candidate')).toBe('rejected_at');
      }
    });

    it('resolves the candidate-withdrawal date columns', () => {
      for (const h of ['Withdrawn Date', 'Withdrawal Date', 'Date Withdrawn', 'Withdrew At']) {
        expect(normalizeColumnName(h, undefined, 'candidate')).toBe('withdrawn_at');
      }
    });

    it('resolves the offer-decline date columns (the candidate declined)', () => {
      for (const h of ['Offer Declined Date', 'Declined Date', 'Date Declined', 'Offer Decline Date']) {
        expect(normalizeColumnName(h, undefined, 'candidate')).toBe('offer_declined_at');
      }
    });

    it('leaves the iCIMS offer-decline stage column alone (it drives event synthesis)', () => {
      expect(normalizeColumnName('last_offer_offer_declined_rejected', undefined, 'candidate'))
        .toBe('last_offer_offer_declined_rejected');
    });
  });

  describe('past-tense date columns (symmetric with the "date_x" forms)', () => {
    it('resolves "Opened Date" on a requisition file', () => {
      for (const h of ['Opened Date', 'Open Date', 'Date Opened']) {
        expect(normalizeColumnName(h, undefined, 'requisition')).toBe('opened_at');
      }
    });

    it('resolves "Applied Date" on a candidate file', () => {
      for (const h of ['Applied Date', 'Application Date', 'Date Applied']) {
        expect(normalizeColumnName(h, undefined, 'candidate')).toBe('applied_at');
      }
    });

    it('resolves "Hired Date" on a candidate file', () => {
      for (const h of ['Hired Date', 'Hire Date', 'Date Hired']) {
        expect(normalizeColumnName(h, undefined, 'candidate')).toBe('hired_at');
      }
    });

    it('resolves "Closed Date" on a requisition file', () => {
      for (const h of ['Closed Date', 'Close Date', 'Date Closed']) {
        expect(normalizeColumnName(h, undefined, 'requisition')).toBe('closed_at');
      }
    });

    it('resolves the offer date columns on a candidate file', () => {
      for (const h of ['Offer Date', 'Offer Extended Date', 'Date Offered']) {
        expect(normalizeColumnName(h, undefined, 'candidate')).toBe('offer_extended_at');
      }
      for (const h of ['Offer Accepted Date', 'Acceptance Date', 'Date Accepted']) {
        expect(normalizeColumnName(h, undefined, 'candidate')).toBe('offer_accepted_at');
      }
    });
  });

  describe('custom aliases win over entity precedence', () => {
    it('uses the user mapping first', () => {
      const custom = { customAliases: { hired_at: ['Start Date'] } } as any;
      expect(normalizeColumnName('Start Date', custom, 'requisition')).toBe('hired_at');
    });
  });
});
