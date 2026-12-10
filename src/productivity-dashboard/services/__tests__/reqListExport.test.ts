/**
 * The recruiter requisitions CSV: a req with no opened date has an unknown
 * age, written blank, never 0.
 */

import { exportReqListCSV } from '../exportService';
import type { Requisition } from '../../types/entities';

jest.mock('file-saver', () => ({ saveAs: jest.fn() }));
const { saveAs } = require('file-saver');

function readBlob(blob: Blob): Promise<string> {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(blob);
  });
}

function row(reqId: string, ageInDays: number | null) {
  return {
    req: { req_id: reqId, req_title: `Role ${reqId}`, status: 'Open', recruiter_id: 'rec-1' } as unknown as Requisition,
    candidateCount: 2,
    stageDistribution: {},
    lastActivityAt: null,
    lastActivityType: null,
    complexityScore: 1,
    isStalled: false,
    ageInDays,
    hmName: 'HM',
    delayContributor: 'None' as const,
    delayDays: 0,
  };
}

it('writes a blank age for a req with no opened date and the real age otherwise', async () => {
  exportReqListCSV([row('R_KNOWN', 0), row('R_UNKNOWN', null)]);
  const text = (await readBlob(saveAs.mock.calls[0][0])).replace(/^﻿/, '');
  const [header, known, unknown] = text.split('\n').map(line => line.split(','));
  const age = header.indexOf('Age (Days)');
  expect(known[age]).toBe('0');
  expect(unknown[age]).toBe('');
});
