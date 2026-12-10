import React from 'react';
import { render, screen, within } from '@testing-library/react';
import { EvidenceDrawer } from '../evidence/EvidenceDrawer';
import { DataMaskingProvider } from '../../../contexts/DataMaskingContext';
import { evidenceLookup, requisitionEvidenceSection } from '../../../services/evidenceRows';
import type { EvidenceRow } from '../../../types/evidence';
import type { Requisition } from '../../../types/entities';

jest.mock('../../../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

const requisitions = ['filled', 'empty'].map(reqId => ({ req_id: reqId, req_number: `JR-${reqId}`, req_title: `Role ${reqId}` } as Requisition));
const lookup = evidenceLookup(requisitions, []);
const rows: EvidenceRow[] = Array.from({ length: 1636 }, (_, index) => ({
  candidateId: `candidate-${index}`, atsCandidateId: null, name: null,
  reqId: 'filled', reqNumber: 'JR-filled', reqTitle: 'Role filled',
  currentStage: null, reason: null, at: null, recruiterName: null, hiringManagerName: null,
}));

it('counts requisitions in summary totals, not the 1,636 candidate records attached to one role', () => {
  const filled = requisitionEvidenceSection('filled', 'Filled requisitions', ['filled'], lookup, rows);
  const empty = requisitionEvidenceSection('unfilled', 'Unfilled requisitions', ['empty'], lookup, []);
  render(<DataMaskingProvider><EvidenceDrawer open title="Fill Rate" sections={[filled, empty]} onClose={() => {}} /></DataMaskingProvider>);
  expect(screen.getByRole('link', { name: 'Jump to Filled requisitions: 1 recorded' })).not.toBeNull();
  expect(screen.getByRole('link', { name: 'Jump to Unfilled requisitions: 1 recorded' })).not.toBeNull();
  expect(screen.getByText('Filled requisitions (1)')).not.toBeNull();
  expect(screen.getByText('1 requisition · 1,636 candidate records, not hires')).not.toBeNull();
  const tables = screen.getAllByRole('table');
  expect(within(tables[0]).getByRole('columnheader', { name: /^Candidate records,/ })).not.toBeNull();
  expect(within(tables[0]).getByText('1,636')).not.toBeNull();
  expect(within(tables[1]).getByText('JR-empty · Role empty')).not.toBeNull();
  expect(within(tables[1]).getByText('0')).not.toBeNull();
  expect(screen.queryByText('Nothing recorded')).toBeNull();
});

it('deduplicates requisition IDs and excludes unrelated candidate records', () => {
  const spec = requisitionEvidenceSection('empty', 'Unfilled requisitions', ['empty', 'empty'], lookup, rows);
  expect(spec.requisitions).toEqual([{ reqId: 'empty', reqNumber: 'JR-empty', reqTitle: 'Role empty' }]);
  expect(spec.rows).toHaveLength(0);
  expect(spec.countHeader).toBe('Candidate records');
});
