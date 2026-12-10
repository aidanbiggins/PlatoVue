import { capacityPlanVerdict } from '../capacityPlanVerdict';
import type { HoursCapacityVerdict } from '../../../../services/capacityRebalancerService';
import type { RebalanceRecommendation } from '../../../../types/capacityTypes';

const base: HoursCapacityVerdict = {
  kind: 'balanced',
  recruiterCount: 3,
  totalWorkloadHours: 90,
  totalCapacityHours: 120,
  teamUtilization: 0.75,
  spareHours: 30,
  overageHours: 0,
  weeklyCapacityHours: 40,
  impliedHeadcount: 3,
  overloaded: [],
  available: [],
};
const mask = (n: string) => `masked(${n})`;

describe('capacityPlanVerdict: hours verdict -> Plan status', () => {
  it('balanced -> on track, with the spare hours', () => {
    const v = capacityPlanVerdict(base, { totalReqs: 12, mask });
    expect(v.status).toBe('on-track');
    expect(v.statusLabel).toBeUndefined();
    expect(v.headline).toBe('The team can carry the open reqs, with 30 h/wk spare.');
    expect(v.trust).toBe('Modelled hours: 3 recruiters at 40 h/wk each, 12 open reqs.');
    expect(v.next.map(n => n.to)).toEqual(['/plan/forecast', '/plan/hiring-blueprint']);
  });

  it('moves -> at risk "Moves needed", top move masked, most-overloaded recruiter carried to Scenarios', () => {
    const verdict: HoursCapacityVerdict = {
      ...base,
      kind: 'moves',
      overloaded: [
        { recruiterId: 'r1', recruiterName: 'Ann', totalHours: 44, capacityHours: 40 },
        { recruiterId: 'r2', recruiterName: 'Bo', totalHours: 52, capacityHours: 40 },
      ],
      available: [{ recruiterId: 'r3', recruiterName: 'Cy', totalHours: 10, capacityHours: 40 }],
    };
    const topMove = {
      reqId: 'q1', reqTitle: 'Staff Engineer', fromRecruiterId: 'r2', fromRecruiterName: 'Bo',
      toRecruiterId: 'r3', toRecruiterName: 'Cy', demandImpact: 6.4,
    } as RebalanceRecommendation;
    const v = capacityPlanVerdict(verdict, { totalReqs: 12, topMove, mask });
    expect(v.status).toBe('at-risk');
    expect(v.statusLabel).toBe('Moves needed');
    expect(v.headline).toBe('2 recruiters are over capacity and 1 has room, so moving reqs can close the gap.');
    expect(v.detail).toBe('Top move: Staff Engineer from masked(Bo) to masked(Cy), about 6 h/wk.');
    expect(v.next).toEqual([
      { label: 'What if masked(Bo) leaves?', to: '/plan/scenarios?scenario=recruiter_leaves&recruiter_id=r2' },
    ]);
  });

  it('over_capacity -> off track "Over capacity", implied headcount only when above the team', () => {
    const verdict: HoursCapacityVerdict = {
      ...base,
      kind: 'over_capacity',
      totalWorkloadHours: 172,
      totalCapacityHours: 120,
      spareHours: 0,
      overageHours: 52,
      impliedHeadcount: 5,
      overloaded: [{ recruiterId: 'r1', recruiterName: 'Ann', totalHours: 80, capacityHours: 40 }],
    };
    const v = capacityPlanVerdict(verdict, { totalReqs: 12, mask });
    expect(v.status).toBe('off-track');
    expect(v.statusLabel).toBe('Over capacity');
    expect(v.headline).toBe('The open reqs need 172 h/wk, but the team has 120.');
    expect(v.detail).toBe('That is work for about 5 recruiters at 40 h/wk; you have 3.');
    expect(v.next.map(n => n.to)).toEqual(['/plan/scenarios?scenario=spin_up_team', '/plan/forecast']);

    const noHeadcount = capacityPlanVerdict({ ...verdict, impliedHeadcount: 3 }, { totalReqs: 12, mask });
    expect(noHeadcount.detail).toBeUndefined();
  });

  it('unavailable -> not enough data, no numbers, no links', () => {
    const v = capacityPlanVerdict({ ...base, kind: 'unavailable', recruiterCount: 0 }, { totalReqs: null, mask });
    expect(v.status).toBe('unknown');
    expect(v.trust).toBeUndefined();
    expect(v.headline).not.toMatch(/\d/);
    expect(v.next).toEqual([]);
  });

  it('the moves are on this page, so the moves verdict does not link to itself', () => {
    const v = capacityPlanVerdict({ ...base, kind: 'moves', overloaded: [], available: [] }, { totalReqs: 1, mask });
    expect(v.next.map(n => n.to)).not.toContain('/plan/capacity');
    expect(JSON.stringify(v.next)).not.toMatch(/rebalancer/i);
  });
});
