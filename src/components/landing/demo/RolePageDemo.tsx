/**
 * One role's page, as the app draws its parts: the outcome line (accepted
 * offer, openings, the offer still out), the pipeline at a glance (each
 * stage's box and the pass-through rate to the next stage shown, with the
 * role page's health and gap rules), the weekly activity chart, and every
 * interview by candidate, each opening the app's visit drawer.
 */
import React, { useMemo, useState } from 'react';
import { RoleOutcomeCallout } from '../../../productivity-dashboard/components/v2/role-page/RoleOutcomeCallout';
import { RoleInterviewsByCandidate } from '../../../productivity-dashboard/components/v2/role-page/RoleInterviewsByCandidate';
import { OpenReqActivityChart } from '../../../productivity-dashboard/components/v2/OpenReqActivityChart';
import { InterviewDetailDrawer } from '../../../productivity-dashboard/components/v2/interview-calendar/InterviewDetailDrawer';
import { CandidateNamesScope } from '../../../productivity-dashboard/components/v2/common/CandidateLabel';
import { PanelTitle } from '../../../productivity-dashboard/components/v2/HeadingsV2';
import { PipelineCells, PipelineLegend } from '../../../productivity-dashboard/components/v2/OpenReqPipelineIntelligence';
import { Disclosure } from '../../../productivity-dashboard/components/common/controls/Disclosure';
import { useEvidence } from '../../../productivity-dashboard/components/v2/evidence/EvidenceProvider';
import { evidenceLookup } from '../../../productivity-dashboard/services/evidenceRows';
import { openReqPipelineHealth, pipelineNotAssessed } from '../../../productivity-dashboard/services/openReqPipelineHealth';
import { stageWaitingRequest } from './stageWaiting';
import type { CalendarVisit } from '../../../productivity-dashboard/services/interviewCalendarService';
import { LandingDemoProvider, useDemoModel } from './LandingDemoProvider';
import { Reveal } from './Reveal';
import { useIsMobile } from '../../../productivity-dashboard/hooks/useIsMobile';
import type { DemoModel } from './demoModel';

/** The phone's interview cards (MobileCardList's rows), cut below whole ones. */
const PHONE_CARDS = { selector: 'ul.divide-y > li', min: 2 };

function RolePage({ model }: { model: DemoModel }) {
  const role = model.role();
  const { now, store, config } = model;
  const [selected, setSelected] = useState<CalendarVisit | null>(null);
  const narrow = useIsMobile(768);
  const candidateIds = useMemo(() => [...new Set(role.interviews.map(iv => iv.candidateId))], [role.interviews]);
  const { openEvidence } = useEvidence();
  const lookup = useMemo(() => evidenceLookup(store.requisitions, store.users), [store]);
  const paused = role.row.condition === 'Paused';
  return (
    <div className="space-y-4">
      <RoleOutcomeCallout
        req={role.req}
        outcome={role.outcome}
        candidates={store.candidates}
        requisitions={store.requisitions}
        users={store.users}
        stageMapping={config.stageMapping}
        today={now}
      />
      {/* The role page's "Pipeline at a glance": the same cells, rules and key. "View full stage details" opens who is waiting there. */}
      <section aria-label="Pipeline at a glance" className="space-y-3">
        <PanelTitle className="border-b border-border/50 pb-2">Pipeline at a glance</PanelTitle>
        <PipelineCells
          evidence={role.evidence}
          metric="current"
          labelled
          roleTitle={role.req.req_title}
          health={openReqPipelineHealth(role.evidence.projection, role.row.remaining, paused)}
          assessGaps={!pipelineNotAssessed(role.row.remaining, paused)}
          onSelect={key => {
            const stage = role.evidence.stages.find(item => item.key === key);
            if (stage) openEvidence(stageWaitingRequest(stage, role.req.req_title, lookup));
          }}
        />
        <Disclosure variant="inline" size="sm" summary="How to read the cells"><PipelineLegend /></Disclosure>
      </section>
      <OpenReqActivityChart evidence={role.evidence} cutoff={now} openedAt={role.req.opened_at} />
      {/* The list sits on the frame itself: its table is the card, so there is no card inside a card. */}
      <section aria-label="Interviews for this role" className="space-y-3">
        <PanelTitle className="border-b border-border/50 pb-2">Interviews for this role</PanelTitle>
        <CandidateNamesScope candidateIds={candidateIds} notice={false}>
          {/* On a phone the list is cards: at least two whole ones show, the next peeking under the fade. */}
          <Reveal height={narrow ? 300 : 520} whole={narrow ? PHONE_CARDS : undefined} label={`Show all ${candidateIds.length} candidates`}>
          <RoleInterviewsByCandidate
            interviews={role.interviews}
            candidateById={role.candidateById}
            now={now}
            config={role.calendar.config}
            onOpenInterview={iv => setSelected(role.visits.find(visit => visit.interviews.some(item => item.eventId === iv.eventId)) ?? null)}
            caption="Interviews for this role"
          />
          </Reveal>
          <InterviewDetailDrawer visit={selected} now={now} config={role.calendar.config} historyNote={null} onClose={() => setSelected(null)} />
        </CandidateNamesScope>
      </section>
    </div>
  );
}

export default function RolePageDemo() {
  const model = useDemoModel();
  return <LandingDemoProvider model={model}><RolePage model={model} /></LandingDemoProvider>;
}
