/**
 * InterviewStepsQuestion — the in-app question to an admin about interview
 * steps that aren't cleanly mapped (docs/interview-steps-2026-10-11.md, S3).
 *
 * For each step: its scorecards, whether it was ever booked, when it was last
 * seen and where it counts now; then the owner's three choices: count it as
 * its own step at a milestone, count it like another step, or ignore it.
 * Beside the choice, No scorecard marks a step that is not an interview (a
 * lunch, a meet and greet); it needs a place to count, so it waits while the
 * answer is Ignore or the step counts nowhere yet. Steps left unanswered keep
 * counting at Greenhouse's stage.
 */
import React, { useId, useState } from 'react';
import { GlassModal } from '../../common/overlay';
import { Button, Checkbox, Select } from '../../common/controls';
import type { InterviewStepRow } from '../../../services/interviewStepInventory';
import type { InterviewStepDecision } from '../../../types/config';
import { formatDate } from '../format';
import { IGNORE_CHOICE, choiceOptions, countsAtPhrase, decisionOf, noScorecardDecisionOf } from './stepChoice';
import { useInterviewSteps } from './useInterviewSteps';

interface Props {
  onClose: () => void;
  onOpenSettings: () => void;
}

/** Where the step's scorecards count now: Greenhouse's stage, and nowhere for a card with no stage. */
function nowLine(r: InterviewStepRow): string {
  if (!r.countsAt || r.countsAt === 'ignore' || r.cardsWithoutStage >= r.cards) return 'None of its scorecards count now: Greenhouse gives them no interview stage.';
  if (r.cardsWithoutStage === 0) return `Now it ${countsAtPhrase(r.countsAt)}, the stage Greenhouse places it.`;
  return `${r.cardsWithoutStage.toLocaleString()} of its scorecards have no stage in Greenhouse and count nowhere; the rest ${countsAtPhrase(r.countsAt).replace('counts', 'count')}.`;
}

function factsOf(r: InterviewStepRow): string {
  const cards = `${r.cards.toLocaleString()} scorecard${r.cards === 1 ? '' : 's'}`;
  const booked = r.bookings === 0 ? 'never booked in Greenhouse' : `booked ${r.bookings.toLocaleString()} time${r.bookings === 1 ? '' : 's'}`;
  const seen = r.lastSeen ? `last seen ${formatDate(r.lastSeen)}` : null;
  return [cards, booked, seen].filter(Boolean).join(' · ');
}

export function InterviewStepsQuestion({ onClose, onOpenSettings }: Props) {
  const { rows, needsAnswer, save, canEdit, decidedBy } = useInterviewSteps();
  // The steps asked about stay put while the admin answers, even as answers save.
  const [asked] = useState(() => needsAnswer);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [noScorecard, setNoScorecard] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const baseId = useId();
  // The answer a step would save: its choice, marked No scorecard when ticked
  // and it counts somewhere; ticked alone, where it counts now, marked.
  const answerOf = (r: InterviewStepRow): InterviewStepDecision | null => {
    const choice = choices[r.kit];
    const marked = noScorecard[r.kit] === true;
    if (!choice) return marked ? noScorecardDecisionOf(r, true, decidedBy) ?? null : null;
    const decision = decisionOf(choice, r, rows, decidedBy);
    return decision && marked && decision.milestone !== 'ignore' ? { ...decision, scorecard: false } : decision;
  };
  /** No scorecard needs a place to count: not Ignore, and a stage when nothing is chosen. */
  const canMark = (r: InterviewStepRow) => {
    const choice = choices[r.kit];
    if (choice === IGNORE_CHOICE) return false;
    if (choice) return decisionOf(choice, r, rows, decidedBy)?.milestone !== 'ignore';
    return Boolean(r.countsAt) && r.countsAt !== 'ignore';
  };
  const answered = asked.filter(r => choices[r.kit] || (noScorecard[r.kit] && canMark(r)));

  const submit = async () => {
    if (!canEdit || answered.length === 0) return;
    setSaving(true);
    setError(null);
    const changes: Record<string, InterviewStepDecision | null> = {};
    for (const r of answered) changes[r.kit] = answerOf(r);
    const result = await save(changes);
    setSaving(false);
    if (result.saved) onClose(); else setError(result.error ?? 'Your answers could not be saved.');
  };

  return (
    <GlassModal
      title="Where should these interview steps count?"
      subtitle="Interview steps"
      description="We're seeing some steps that haven't been cleanly mapped to your reporting. Until you answer, each counts at the stage Greenhouse places it."
      onClose={onClose}
      size="lg"
      align="top"
      fullScreenOnPhone
      footer={(
        <div className="flex w-full flex-col gap-3 md:flex-row md:items-center">
          <p className="text-sm text-muted-foreground grow">
            You can change this any time in{' '}
            <button type="button" className="underline underline-offset-2 text-primary min-h-[44px] md:min-h-0" onClick={onOpenSettings}>Settings › Interview steps</button>.
          </p>
          <div className="flex gap-2 w-full md:w-auto">
            <Button variant="ghost" className="w-full md:w-auto" onClick={onClose}>Later</Button>
            <Button variant="primary" className="w-full md:w-auto" onClick={() => { void submit(); }} disabled={!canEdit || saving || answered.length === 0}>
              {saving ? 'Saving…' : answered.length > 0 ? `Save ${answered.length} answer${answered.length === 1 ? '' : 's'}` : 'Save answers'}
            </Button>
          </div>
        </div>
      )}
    >
      <ul className="flex flex-col divide-y divide-border">
        {asked.map(r => {
          const labelId = `${baseId}-${r.kit}`;
          return (
            <li key={r.kit} className="flex flex-col gap-2 py-4 md:flex-row md:items-center md:gap-6">
              <div className="min-w-0 grow">
                <p id={labelId} className="text-sm font-medium text-foreground break-words">{r.label}</p>
                <p className="text-sm text-muted-foreground">{factsOf(r)}</p>
                <p className="text-sm text-muted-foreground">
                  {nowLine(r)}
                </p>
              </div>
              <div className="w-full md:w-72 shrink-0">
                <Select
                  id={`${labelId}-choice`}
                  labelledBy={labelId}
                  value={choices[r.kit] ?? ''}
                  onChange={value => setChoices(prev => ({ ...prev, [r.kit]: value }))}
                  options={choiceOptions(r, rows, { greenhouse: false })}
                  placeholder="Choose where it counts"
                  disabled={!canEdit || saving}
                />
                <Checkbox
                  id={`${labelId}-no-scorecard`}
                  label="No scorecard"
                  aria-label={`${r.label}: no scorecard`}
                  checked={noScorecard[r.kit] === true && canMark(r)}
                  onCheckedChange={checked => setNoScorecard(prev => ({ ...prev, [r.kit]: checked === true }))}
                  disabled={!canEdit || saving || !canMark(r)}
                />
              </div>
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
    </GlassModal>
  );
}
