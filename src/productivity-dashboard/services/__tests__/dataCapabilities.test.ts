/**
 * What the loaded data can measure decides which pages show (owner
 * 2026-10-25: a feature the data cannot support is hidden).
 */
import { measureDataCapabilities, pageDataGap, ALL_CAPABILITIES } from '../dataCapabilities';
import { EventType, type Event } from '../../types/entities';
import type { StageMappingConfig } from '../../types/config';

const mapping: StageMappingConfig = { mappings: [
  { atsStage: 'Phone Screen', canonicalStage: 'SCREEN' as any },
  { atsStage: 'Onsite', canonicalStage: 'ONSITE' as any },
  { atsStage: 'Applied', canonicalStage: 'APPLIED' as any },
] } as any;
const ev = (candidate: string, type: EventType, to: string | null, day: number): Event => ({
  event_id: `${candidate}-${type}-${day}`, candidate_id: candidate, req_id: 'R1', event_type: type, from_stage: null, to_stage: to, actor_user_id: 'system', event_at: new Date(Date.UTC(2026, 0, day)), metadata_json: null,
});

describe('measureDataCapabilities', () => {
  it('reads an import with current stages only as having neither interviews nor a stage history', () => {
    const events = [ev('A', EventType.STAGE_CHANGE, 'Applied', 1), ev('A', EventType.STAGE_CHANGE, 'Onsite', 9), ev('B', EventType.STAGE_CHANGE, 'Phone Screen', 4)];
    expect(measureDataCapabilities(events, mapping)).toEqual({ interviews: false, stageHistory: false });
  });

  it('sees a stage history once one application enters two interview steps', () => {
    const events = [ev('A', EventType.STAGE_CHANGE, 'Phone Screen', 2), ev('A', EventType.STAGE_CHANGE, 'Onsite', 9)];
    expect(measureDataCapabilities(events, mapping).stageHistory).toBe(true);
  });

  it('sees interviews from any interview or scorecard record', () => {
    expect(measureDataCapabilities([ev('A', EventType.FEEDBACK_SUBMITTED, null, 3)], mapping).interviews).toBe(true);
    expect(measureDataCapabilities([ev('A', EventType.INTERVIEW_COMPLETED, null, 3)], mapping).interviews).toBe(true);
  });

  it('hides nothing before any data has loaded', () => {
    expect(measureDataCapabilities([], mapping)).toEqual(ALL_CAPABILITIES);
  });
});

describe('pageDataGap', () => {
  it('names what a page needs that the data lacks, and nothing for pages that need neither', () => {
    const none = { interviews: false, stageHistory: false };
    expect(pageDataGap('diagnose:interview-calendar', none)?.title).toBe('This page needs interview records');
    expect(pageDataGap('plan:forecasting', none)?.title).toBe('This page needs a stage history');
    expect(pageDataGap('tab:open-req-status', none)).toBeNull();
    expect(pageDataGap('diagnose:interview-calendar', ALL_CAPABILITIES)).toBeNull();
  });
});
