// rebalanceDecisionService — privacy mode for exports
//
// In 'anonymized' mode recruiter names are replaced with stable
// "Recruiter N" labels (same name → same label, numbered in first-seen
// order). 'normal' (and omitted) keeps real names. Applies to both the CSV
// rows and the clipboard agenda.

import {
  formatDecisionsForCSV,
  formatDecisionsForClipboard,
  exportDecisionsCSV,
  formatMeetingPack,
  snapshotRecommendation,
} from '../rebalanceDecisionService';
import { RebalanceDecision, RebalanceDecisionMetrics } from '../../types/rebalanceDecisionTypes';
import { RebalanceRecommendation } from '../../types/capacityTypes';

jest.mock('file-saver', () => ({ saveAs: jest.fn() }));

// ── Fixtures ────────────────────────────────────────────────────────────

function makeRec(overrides: Partial<RebalanceRecommendation> = {}): RebalanceRecommendation {
  return {
    reqId: 'REQ-100',
    reqTitle: 'Senior Backend Engineer',
    fromRecruiterId: 'rec-alice',
    fromRecruiterName: 'Alice Chen',
    fromUtilization: 1.28,
    toRecruiterId: 'rec-bob',
    toRecruiterName: 'Bob Kim',
    toUtilization: 0.72,
    rationale: 'Overloaded owner; receiver has capacity',
    fitScoreImprovement: 0.15,
    demandImpact: 14.2,
    rank: 1,
    ...overrides,
  };
}

function makeDecision(overrides: Partial<RebalanceDecision> = {}, rec: Partial<RebalanceRecommendation> = {}): RebalanceDecision {
  return {
    decision_id: 'dec_abc123',
    week_key: '2026-W08',
    recommendation: snapshotRecommendation(makeRec(rec)),
    status: 'PENDING',
    reason: null,
    shown_at: '2026-02-16T10:00:00.000Z',
    decided_at: null,
    projected_utilizations: { from_recruiter_util_after: 0.92, to_recruiter_util_after: 1.08 },
    owner: null,
    due_date: null,
    follow_through_status: null,
    follow_through_note: null,
    ...overrides,
  };
}

const WEEK = '2026-W08';

/** Three decisions across three recruiters; Alice appears twice, Bob twice. */
function threeDecisions(): RebalanceDecision[] {
  return [
    makeDecision({ decision_id: 'd1', status: 'ACCEPTED', decided_at: '2026-02-16T11:00:00.000Z' },
      { rank: 1, reqId: 'REQ-1', fromRecruiterName: 'Alice Chen', toRecruiterName: 'Bob Kim' }),
    makeDecision({ decision_id: 'd2', status: 'REJECTED', reason: 'Receiver is ramping' },
      { rank: 2, reqId: 'REQ-2', fromRecruiterName: 'Alice Chen', toRecruiterName: 'Carol Diaz', toRecruiterId: 'rec-carol' }),
    makeDecision({ decision_id: 'd3', status: 'PENDING' },
      { rank: 3, reqId: 'REQ-3', fromRecruiterName: 'Bob Kim', toRecruiterName: 'Alice Chen', fromRecruiterId: 'rec-bob', toRecruiterId: 'rec-alice' }),
  ];
}

const FROM_COL = 4; // 'From Recruiter'
const TO_COL = 6;   // 'To Recruiter'

// ── CSV ─────────────────────────────────────────────────────────────────

describe('formatDecisionsForCSV — privacy mode', () => {
  it('keeps real names in normal mode', () => {
    const { headers, rows } = formatDecisionsForCSV(threeDecisions(), 'normal');
    expect(headers[FROM_COL]).toBe('From Recruiter');
    expect(headers[TO_COL]).toBe('To Recruiter');
    expect(rows.map((r) => [r[FROM_COL], r[TO_COL]])).toEqual([
      ['Alice Chen', 'Bob Kim'],
      ['Alice Chen', 'Carol Diaz'],
      ['Bob Kim', 'Alice Chen'],
    ]);
  });

  it('keeps real names when privacy mode is omitted', () => {
    const { rows } = formatDecisionsForCSV(threeDecisions());
    expect(rows[0][FROM_COL]).toBe('Alice Chen');
    expect(rows[0][TO_COL]).toBe('Bob Kim');
  });

  it('replaces names with stable Recruiter N labels in anonymized mode', () => {
    const { rows } = formatDecisionsForCSV(threeDecisions(), 'anonymized');
    // Labels are assigned in first-seen order: Alice=1, Bob=2, Carol=3
    expect(rows.map((r) => [r[FROM_COL], r[TO_COL]])).toEqual([
      ['Recruiter 1', 'Recruiter 2'],
      ['Recruiter 1', 'Recruiter 3'],
      ['Recruiter 2', 'Recruiter 1'],
    ]);
  });

  it('never leaks a real name into any anonymized cell for the name columns', () => {
    const { rows } = formatDecisionsForCSV(threeDecisions(), 'anonymized');
    const names = rows.flatMap((r) => [String(r[FROM_COL]), String(r[TO_COL])]);
    for (const n of names) {
      expect(n).toMatch(/^Recruiter \d+$/);
      expect(n).not.toMatch(/Alice|Bob|Carol/);
    }
  });

  it('same name always maps to the same label within one export', () => {
    const { rows } = formatDecisionsForCSV(threeDecisions(), 'anonymized');
    const aliceLabels = new Set([rows[0][FROM_COL], rows[1][FROM_COL], rows[2][TO_COL]]);
    expect(aliceLabels.size).toBe(1);
    const bobLabels = new Set([rows[0][TO_COL], rows[2][FROM_COL]]);
    expect(bobLabels.size).toBe(1);
    expect(aliceLabels).not.toEqual(bobLabels);
  });

  it('labels restart from 1 on each call (no cross-export state)', () => {
    const a = formatDecisionsForCSV(threeDecisions().slice(2), 'anonymized'); // Bob first
    const b = formatDecisionsForCSV(threeDecisions().slice(0, 1), 'anonymized'); // Alice first
    expect(a.rows[0][FROM_COL]).toBe('Recruiter 1'); // Bob
    expect(b.rows[0][FROM_COL]).toBe('Recruiter 1'); // Alice
  });

  it('does not alter non-name columns in anonymized mode', () => {
    const normal = formatDecisionsForCSV(threeDecisions(), 'normal');
    const anon = formatDecisionsForCSV(threeDecisions(), 'anonymized');
    expect(anon.headers).toEqual(normal.headers);
    normal.rows.forEach((row, i) => {
      row.forEach((cell, col) => {
        if (col === FROM_COL || col === TO_COL) return;
        expect(anon.rows[i][col]).toEqual(cell);
      });
    });
  });
});

// ── Clipboard ───────────────────────────────────────────────────────────

describe('formatDecisionsForClipboard — privacy mode', () => {
  it('keeps real names in normal mode', () => {
    const text = formatDecisionsForClipboard(threeDecisions(), WEEK, 'normal');
    expect(text).toContain('Move: Alice Chen (128%) -> Bob Kim (72%)');
    expect(text).toContain('Move: Alice Chen (128%) -> Carol Diaz (72%)');
    expect(text).toContain('Move: Bob Kim (128%) -> Alice Chen (72%)');
    expect(text).not.toMatch(/Recruiter \d+/);
  });

  it('keeps real names when privacy mode is omitted', () => {
    const text = formatDecisionsForClipboard(threeDecisions(), WEEK);
    expect(text).toContain('Alice Chen');
    expect(text).not.toMatch(/Recruiter \d+/);
  });

  it('replaces names with Recruiter N labels in anonymized mode', () => {
    const text = formatDecisionsForClipboard(threeDecisions(), WEEK, 'anonymized');
    expect(text).not.toContain('Alice');
    expect(text).not.toContain('Bob');
    expect(text).not.toContain('Carol');
    expect(text).toMatch(/Move: Recruiter \d+ \(128%\) -> Recruiter \d+ \(72%\)/);
  });

  it('uses the same label for the same recruiter across sections', () => {
    const text = formatDecisionsForClipboard(threeDecisions(), WEEK, 'anonymized');
    const moves = text.split('\n').filter((l) => l.trim().startsWith('Move:'));
    expect(moves).toHaveLength(3);

    const parse = (line: string) => {
      const m = line.match(/Move: (Recruiter \d+) \(\d+%\) -> (Recruiter \d+) \(\d+%\)/);
      return m ? [m[1], m[2]] : null;
    };
    // Section order is ACCEPTED, REJECTED, DEFERRED, PENDING:
    //   d1 (accepted): Alice -> Bob
    //   d2 (rejected): Alice -> Carol
    //   d3 (pending):  Bob -> Alice
    const [acc, rej, pen] = moves.map(parse) as string[][];
    const alice = acc[0];
    const bob = acc[1];
    expect(rej[0]).toBe(alice);
    expect(pen[1]).toBe(alice);
    expect(pen[0]).toBe(bob);
    expect(rej[1]).not.toBe(alice);
    expect(rej[1]).not.toBe(bob);
  });

  it('still includes the non-name content (req, reason, summary)', () => {
    const text = formatDecisionsForClipboard(threeDecisions(), WEEK, 'anonymized');
    expect(text).toContain(`REBALANCE DECISIONS - ${WEEK}`);
    expect(text).toContain('[REQ-1] Senior Backend Engineer');
    expect(text).toContain('Reason: Receiver is ramping');
    expect(text).toContain('SUMMARY:');
  });
});


// ── Downloaded file ─────────────────────────────────────────────────────
//
// The CSV the user actually receives goes through exportDecisionsCSV. The
// privacy mode has to survive that hop: an anonymized export that writes the
// real names into the downloaded file leaks exactly what the toggle promised
// to hide.

describe('exportDecisionsCSV — privacy mode reaches the file', () => {
  // jsdom's Blob has no .text(), so read it the way a browser would.
  const readBlob = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });

  const savedBlob = (): Blob => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { saveAs } = require('file-saver');
    expect((saveAs as jest.Mock).mock.calls.length).toBe(1);
    return (saveAs as jest.Mock).mock.calls[0][0] as Blob;
  };

  it('writes Recruiter N labels, not real names, in anonymized mode', async () => {
    exportDecisionsCSV(threeDecisions(), WEEK, 'anonymized');
    const text = await readBlob(savedBlob());
    expect(text).not.toContain('Alice Chen');
    expect(text).not.toContain('Bob Kim');
    expect(text).not.toContain('Carol Diaz');
    expect(text).toContain('Recruiter 1');
    expect(text).toContain('Recruiter 2');
    expect(text).toContain('Recruiter 3');
  });

  it('writes real names in normal mode', async () => {
    exportDecisionsCSV(threeDecisions(), WEEK, 'normal');
    const text = await readBlob(savedBlob());
    expect(text).toContain('Alice Chen');
    expect(text).toContain('Bob Kim');
  });

  it('writes real names when privacy mode is omitted', async () => {
    exportDecisionsCSV(threeDecisions(), WEEK);
    const text = await readBlob(savedBlob());
    expect(text).toContain('Alice Chen');
  });
});

// ── Balance direction ───────────────────────────────────────────────────
//
// "Balance improvement: -14%" reads as an improvement. Direction belongs in
// the words, not in a minus sign the reader has to notice.

describe('formatMeetingPack — balance direction', () => {
  const options = (metrics: RebalanceDecisionMetrics) => ({
    includeStatuses: ['ACCEPTED' as const, 'REJECTED' as const, 'DEFERRED' as const, 'PENDING' as const],
    privacyMode: 'normal' as const,
    context: { metrics },
  });

  const metricsWith = (baseline: number, projected: number): RebalanceDecisionMetrics => ({
    percent_decided: null,
    percent_accepted: null,
    median_time_to_decision_hours: null,
    median_predicted_vs_realized_delta: null,
    spread_baseline_stddev: baseline,
    spread_projected_stddev: projected,
    sample_sizes: { total_shown: 3, total_decided: 2, total_accepted: 1, realized_pairs: 0 },
  });

  it('says the balance worsens when the spread grows', () => {
    const text = formatMeetingPack(threeDecisions(), WEEK, options(metricsWith(0.5, 0.57)));
    expect(text).toContain('Balance worsens 14%');
    expect(text).not.toContain('-14%');
    expect(text).not.toContain('Balance improvement');
  });

  it('says the balance improves when the spread shrinks', () => {
    const text = formatMeetingPack(threeDecisions(), WEEK, options(metricsWith(0.5, 0.43)));
    expect(text).toContain('Balance improves 14%');
  });

  it('says unchanged when the spread does not move', () => {
    const text = formatMeetingPack(threeDecisions(), WEEK, options(metricsWith(0.5, 0.5)));
    expect(text).toContain('Balance unchanged');
  });
});
