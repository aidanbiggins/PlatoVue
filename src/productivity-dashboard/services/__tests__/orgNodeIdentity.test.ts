// Saved org-chart ids after the chart is re-published. 2026-10-12: a
// re-exported chart with more people renumbered every node below them, so a
// Funnel report saved with "21_Odile_Whitfield" no longer found her ("23_Odile_Whitfield").
import { orgNodeDisplayName, orgNodeNameKey, resolveOrgNodeId } from '../orgNodeIdentity';
import { groupHiringManagerIds, healPipelineReviewSpec, parsePipelineReviewSpec, pipelineReviewSearch, resolveGroupLeaders } from '../pipelineReviewService';
import type { OrgStructureNode, OrgStructurePayload } from '../../types/orgStructure';

const node = (id: string, name: string, parentId: string | null = null): OrgStructureNode => ({
  id, parentId, name, title: null, location: null, employeeId: null, email: null, kind: 'person',
} as OrgStructureNode);

// The chart as published on Oct 12: rows renumbered, one leader gone, placeholder namesakes.
const republished: OrgStructurePayload = {
  schemaVersion: 2,
  asOf: '2026-10-12',
  sourceName: 'chart.xlsx',
  nodes: [
    node('0_Priya_Vance', 'Priya Vance'),
    node('23_Odile_Whitfield', 'Odile Whitfield', '0_Priya_Vance'),
    node('50_Ada_Lee', 'Ada Lee', '23_Odile_Whitfield'),
    node('20_Desmond_Okafor', 'Desmond Okafor', '0_Priya_Vance'),
    node('90_Contractor_(Unfilled)', 'Contractor (Unfilled)', '23_Odile_Whitfield'),
    node('91_Contractor_(Unfilled)', 'Contractor (Unfilled)', '20_Desmond_Okafor'),
  ],
  matches: { '23_Odile_Whitfield': 'gh-hm-1', '50_Ada_Lee': ['gh-hm-2'], '20_Desmond_Okafor': 'gh-hm-3' },
};

describe('resolveOrgNodeId', () => {
  it('keeps an id the chart still holds', () => {
    expect(resolveOrgNodeId(republished.nodes, '23_Odile_Whitfield')).toBe('23_Odile_Whitfield');
  });

  it('finds a renumbered leader by the name in their id', () => {
    expect(resolveOrgNodeId(republished.nodes, '21_Odile_Whitfield')).toBe('23_Odile_Whitfield');
    expect(resolveOrgNodeId(republished.nodes, '19_Desmond_Okafor')).toBe('20_Desmond_Okafor');
  });

  it('never guesses: a leader who left, or a name two nodes share, resolves to nothing', () => {
    expect(resolveOrgNodeId(republished.nodes, '18_Wendell_Tisdale')).toBeNull();
    expect(resolveOrgNodeId(republished.nodes, '9_Contractor_(Unfilled)')).toBeNull();
  });

  it('reads a name back out of an id', () => {
    expect(orgNodeNameKey('21_Odile_Whitfield')).toBe('Odile_Whitfield');
    expect(orgNodeNameKey('no-row-prefix')).toBe('no-row-prefix');
    expect(orgNodeDisplayName('18_Wendell_Tisdale')).toBe('Wendell Tisdale');
  });
});

describe('a Funnel report saved before the chart was re-published', () => {
  const link = new URLSearchParams('group=Northstar:21_Odile_Whitfield&group=GAMMA Engineering:19_Desmond_Okafor,18_Wendell_Tisdale&cols=screens,hires&weeks=12');

  it('heals its link: renumbered leaders get their current ids, a leader who left stays named', () => {
    const healed = healPipelineReviewSpec(parsePipelineReviewSpec(link), republished);
    expect(healed.groups.map(g => g.rootIds)).toEqual([['23_Odile_Whitfield'], ['20_Desmond_Okafor', '18_Wendell_Tisdale']]);
    expect(pipelineReviewSearch(healed).getAll('group')).toEqual(['Northstar:23_Odile_Whitfield', 'GAMMA Engineering:20_Desmond_Okafor,18_Wendell_Tisdale']);
  });

  it('returns the same spec when nothing needs healing, so the page does not loop', () => {
    const spec = parsePipelineReviewSpec(new URLSearchParams('group=Northstar:23_Odile_Whitfield'));
    expect(healPipelineReviewSpec(spec, republished)).toBe(spec);
    expect(healPipelineReviewSpec(spec, null)).toBe(spec);
  });

  it("counts a renumbered leader's whole team, even before the link is healed", () => {
    const group = { label: 'Northstar', rootIds: ['21_Odile_Whitfield', '18_Wendell_Tisdale'] };
    const { found, missing } = resolveGroupLeaders(group, republished);
    expect(found.map(f => f.id)).toEqual(['23_Odile_Whitfield']);
    expect(missing).toEqual(['18_Wendell_Tisdale']);
    expect(groupHiringManagerIds(group, republished).sort()).toEqual(['gh-hm-1', 'gh-hm-2']);
  });
});
