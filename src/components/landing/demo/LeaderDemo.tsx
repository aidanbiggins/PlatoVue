/**
 * The Leader view, as a leader opens it from a shared link: LeaderViewReport
 * over the pack `buildLiveLeaderPack` makes (the /share/:token path), with
 * the shared page's own role-level drill-downs. In the landing's compact
 * presentation it ends after every open role.
 */
import React from 'react';
import { LeaderViewReport } from '../../../productivity-dashboard/components/v2/leader/LeaderViewReport';
import { LandingDemoProvider, useDemoModel } from './LandingDemoProvider';

export default function LeaderDemo() {
  const model = useDemoModel();
  return (
    <LandingDemoProvider model={model}>
      <LeaderViewReport pack={model.leader()} />
    </LandingDemoProvider>
  );
}
