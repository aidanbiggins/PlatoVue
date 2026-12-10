import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { StageSuggestionsPanel } from '../StageSuggestionsPanel';
import { CanonicalStage } from '../../../types';

const inventory = [
  { stage: 'Team Screen', candidatesNow: 4, eventsSeen: 9, current: null },
  { stage: 'Offer', candidatesNow: 1, eventsSeen: 2, current: CanonicalStage.OFFER },
  { stage: 'HOLD', candidatesNow: 3, eventsSeen: 0, current: null },
];
const suggestions = [
  { stage: 'Team Screen', canonical: CanonicalStage.ONSITE, confidence: 'high' as const, reason: 'Interview loop step.' },
  { stage: 'Offer', canonical: CanonicalStage.OFFER, confidence: 'high' as const, reason: 'Already right.' },
  { stage: 'HOLD', canonical: null, confidence: 'low' as const, reason: 'Not a step.' },
];

describe('StageSuggestionsPanel', () => {
  it('pre-selects only proposals that change something and applies them', () => {
    const onApply = jest.fn();
    render(<StageSuggestionsPanel suggestions={suggestions} inventory={inventory} unanswered={['Mystery']} onApply={onApply} onDismiss={jest.fn()} />);
    expect(screen.getByText(/1 change proposed/)).toBeTruthy();
    expect(screen.getByText(/1 already right/)).toBeTruthy();
    expect(screen.getByText(/1 not pipeline steps/)).toBeTruthy();
    expect(screen.getByText(/No proposal for: Mystery/)).toBeTruthy();
    // Only the row that changes something gets a checkbox.
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    expect(screen.queryByLabelText('Canonical stage for HOLD')).toBeNull();
    fireEvent.click(screen.getByText('Apply 1 change'));
    expect(onApply).toHaveBeenCalledWith([{ stage: 'Team Screen', canonical: CanonicalStage.ONSITE }]);
  });

  it('lets the reviewer override a proposal before applying', () => {
    const onApply = jest.fn();
    render(<StageSuggestionsPanel suggestions={suggestions} inventory={inventory} unanswered={[]} onApply={onApply} onDismiss={jest.fn()} />);
    fireEvent.change(screen.getByLabelText('Canonical stage for Team Screen'), { target: { value: CanonicalStage.HM_SCREEN } });
    fireEvent.click(screen.getByText('Apply 1 change'));
    expect(onApply).toHaveBeenCalledWith([{ stage: 'Team Screen', canonical: CanonicalStage.HM_SCREEN }]);
  });

  it('shows the confirmed and unmapped groups on request', () => {
    render(<StageSuggestionsPanel suggestions={suggestions} inventory={inventory} unanswered={[]} onApply={jest.fn()} onDismiss={jest.fn()} />);
    expect(screen.queryByText('Already right.')).toBeNull();
    fireEvent.click(screen.getByText(/Show the 1 already-right mapping/));
    expect(screen.getByText('Already right.')).toBeTruthy();
    fireEvent.click(screen.getByText(/Show the 1 left unmapped/));
    expect(screen.getByText('Not a step.')).toBeTruthy();
  });
});
