/**
 * Open req status, as the app draws it: OpenReqPortfolio over three of the
 * example roles, the one that needs a look first (one on a phone, with the
 * pipeline open). A stage box opens its own drawer (the app's); "View full
 * stage details" and a role's other numbers open what is behind them: To
 * fill the role's openings, the role the applications in play.
 */
import React, { useMemo } from 'react';
import { OpenReqPortfolio } from '../../../productivity-dashboard/components/v2/OpenReqPortfolio';
import { useEvidence } from '../../../productivity-dashboard/components/v2/evidence/EvidenceProvider';
import { PIPELINE_STAGES, type PipelineStage } from '../../../productivity-dashboard/services/openReqPipelineEvidence';
import { evidenceLookup, evidenceRowOf, evidenceSection } from '../../../productivity-dashboard/services/evidenceRows';
import { startDayOf } from '../../../productivity-dashboard/services/startDay';
import { retainedOpenings } from '../../../productivity-dashboard/services/openReqStatusService';
import { useIsMobile } from '../../../productivity-dashboard/hooks/useIsMobile';
import type { DetailView } from '../../../productivity-dashboard/components/v2/OpenReqDetail';
import { LandingDemoProvider, useDemoModel } from './LandingDemoProvider';
import type { DemoModel } from './demoModel';
import { stageWaitingRequest, waitingSection } from './stageWaiting';

const identity = (name: string) => name;
const day = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const shortDay = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

function Portfolio({ model }: { model: DemoModel }) {
  const { openEvidence } = useEvidence();
  const build = model.openReqs();
  const phone = useIsMobile(640);
  // The role that needs a look leads: a phone shows it alone, a wide screen three.
  const rows = build.heroRows.slice(0, phone ? 1 : 3);
  const lookup = useMemo(() => evidenceLookup(model.store.requisitions, model.store.users), [model]);
  const rowById = useMemo(() => new Map(build.inventory.map(row => [row.req.req_id, row])), [build]);

  const onStage = (id: string, stage: PipelineStage) => {
    const row = rowById.get(id);
    if (!row) return;
    const found = build.pipelineEvidence(row).stages.find(item => item.key === stage);
    if (found) openEvidence(stageWaitingRequest(found, row.req.req_title, lookup));
  };

  const onSelect = (id: string, section: DetailView) => {
    const row = rowById.get(id);
    if (!row) return;
    const evidence = build.pipelineEvidence(row);
    if (section === 'openings') {
      // To fill and Pending starts open the role's openings: each opening the
      // ATS records, open or filled, and the accepted offers filling them.
      const accepted = evidence.accepted;
      const openings = retainedOpenings(row.req, model.now) ?? [];
      const filled = openings.filter(opening => opening.state === 'assigned').length;
      const still = openings.filter(opening => opening.state === 'open').length;
      openEvidence({
        title: `${row.req.req_title} · Openings`,
        description: `${filled} of ${openings.length} ${openings.length === 1 ? 'opening' : 'openings'} filled${still ? `, ${still} still to fill` : ''}.`,
        summary: (
          <ul className="space-y-1 text-sm">
            {openings.map((opening, index) => (
              <li key={opening.id} className="flex items-baseline justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 px-3 py-2">
                <span className="text-foreground">Opening {index + 1}</span>
                <span className={opening.state === 'open' ? 'text-warning' : 'text-success'}>
                  {opening.state === 'open' ? `Open since ${opening.openedAt ? shortDay(opening.openedAt) : 'N/A'}` : opening.state === 'assigned' ? `Filled${opening.applicationId && model.candidateNames.get(`gh-app-${opening.applicationId}`) ? ` · ${model.candidateNames.get(`gh-app-${opening.applicationId}`)}` : ''}` : 'Closed'}
                </span>
              </li>
            ))}
          </ul>
        ),
        sections: accepted.length ? [{
          ...evidenceSection('accepted', 'Accepted offers', accepted.map(journey => ({
            ...evidenceRowOf(journey.candidate, lookup, { at: startDayOf(journey.plannedStart), stage: 'Offer accepted' }),
            measure: { value: journey.acceptedAt ? journey.acceptedAt.getTime() : null, text: journey.acceptedAt ? day(journey.acceptedAt) : 'N/A' },
          })), 'Starts on', 'hire'),
          measureHeader: 'Accepted on',
        }] : [],
      });
      return;
    }
    const stages = evidence.stages.filter(stage => stage.key !== 'Other' && stage.current.length > 0);
    const total = stages.reduce((sum, stage) => sum + stage.current.length, 0);
    openEvidence({
      title: `${row.req.req_title} · ${total.toLocaleString()} still in the running`,
      description: `People still in the running for ${row.req.req_title}, by step. Longest wait first.`,
      sections: PIPELINE_STAGES.map(stage => stages.find(item => item.key === stage.key)).filter((stage): stage is NonNullable<typeof stage> => !!stage).map(stage => waitingSection(stage.key, stage.label, stage.current, lookup)),
    });
  };

  return (
    <OpenReqPortfolio
      rows={rows}
      cutoff={model.now}
      users={model.userNames}
      mask={identity}
      evidenceFor={build.pipelineEvidence}
      visibleStages={build.pipelineEvidence.visibleStages}
      onSelect={onSelect}
      onStage={onStage}
    />
  );
}

export default function OpenReqsDemo() {
  const model = useDemoModel();
  return <LandingDemoProvider model={model}><Portfolio model={model} /></LandingDemoProvider>;
}
