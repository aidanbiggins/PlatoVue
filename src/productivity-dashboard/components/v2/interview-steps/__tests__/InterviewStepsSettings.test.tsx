/**
 * Interview steps and Greenhouse › Interview names both touch interview
 * stages. This page points at where the other lives; which one wins is in the
 * page's help.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { InterviewStepsSettings } from '../InterviewStepsSettings';
import { SETTINGS_ARTICLES } from '../../../../help/guides/settings';

jest.mock('../useInterviewSteps', () => ({
  useInterviewSteps: () => ({ rows: [], needsAnswer: [], save: jest.fn(), canEdit: false, decidedBy: undefined }),
}));
jest.mock('../../../../hooks/useDashboardContext', () => ({
  useDashboard: () => ({ rawDataStore: null, state: { dataStore: { requisitions: [], users: [], candidates: [], events: [], config: {} } } }),
}));
jest.mock('../../evidence', () => ({ useEvidence: () => ({ openEvidence: jest.fn(), closeEvidence: jest.fn() }) }));

it('points at the Greenhouse pins; the help says its answer wins for interview counts', () => {
  render(<InterviewStepsSettings />);
  expect(screen.getByText(/Settings › Greenhouse › Interview names/)).toBeTruthy();
  expect(screen.queryByText(/Your answer here wins over a pin/)).toBeNull();
  const article = SETTINGS_ARTICLES.find(a => a.id === 'settings-interview-steps');
  const help = (article?.sections ?? []).flatMap(s => [...(s.paragraphs ?? []), ...(s.bullets ?? [])]).join('\n');
  expect(help).toMatch(/Your answer here wins over a pin for interview counts, interview hours and scorecard times/);
  expect(help).toMatch(/Settings › Greenhouse › Interview names/);
});
