// Where the keyboard goes when the evidence drawer hands over.
//
// A drill-down starts on a real element — a stage cell, a KPI tile, a table
// row. A footer action ("View full stage details") closes the drawer and opens
// the next overlay, whose focus trap remembers whatever holds focus the moment
// it mounts. Unless the trigger holds focus again by then, closing that second
// overlay drops the keyboard on <body>.

import React, { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { EvidenceProvider, useEvidence } from '../EvidenceProvider';
import { DataMaskingProvider } from '../../../../contexts/DataMaskingContext';
import { useIsMobile } from '../../../../hooks/useIsMobile';
import type { EvidenceSectionSpec } from '../../../../types/evidence';

jest.mock('../../../../hooks/useIsMobile', () => ({ useIsMobile: jest.fn() }));

const sections: EvidenceSectionSpec[] = [{
  key: 'onsite', label: 'Onsite', shape: 'people', dateHeader: 'Entered on',
  rows: [{
    candidateId: 'gh-app-1', atsCandidateId: '1', name: null,
    reqId: 'req-1', reqNumber: 'JR100', reqTitle: 'Staff Engineer',
    currentStage: 'ONSITE', reason: null, at: new Date(2026, 8, 2),
    recruiterName: 'Rita Recruiter', hiringManagerName: 'Hal Manager',
  }],
}];

const ACTION = 'View full stage details';

/** The number the user clicked: a stage cell that opens the shared drawer. */
function StageCell({ onSelect }: { onSelect: () => void }) {
  const { openEvidence } = useEvidence();
  return (
    <button
      type="button"
      onClick={() => openEvidence({ title: 'Onsite', sections, actions: [{ label: ACTION, onSelect }] })}
    >
      Onsite 4
    </button>
  );
}

function Harness({ onSelect }: { onSelect: () => void }) {
  const [removed, setRemoved] = useState(false);
  return (
    <DataMaskingProvider>
      <EvidenceProvider>
        {!removed && <StageCell onSelect={onSelect} />}
        <button type="button" onClick={() => setRemoved(true)}>Remove the cell</button>
      </EvidenceProvider>
    </DataMaskingProvider>
  );
}

/** Let the trap's frame and the overlay's enter/exit timers run. */
const settle = (ms = 400) => act(() => { jest.advanceTimersByTime(ms); });

const openFromCell = (): HTMLElement => {
  const cell = screen.getByRole('button', { name: 'Onsite 4' });
  cell.focus();
  fireEvent.click(cell);
  settle();
  return cell;
};

beforeEach(() => {
  jest.useFakeTimers();
  (useIsMobile as jest.Mock).mockReturnValue(false);
});

afterEach(() => {
  jest.useRealTimers();
});

it('hands focus back to the trigger before a footer action runs', () => {
  const focusedWhenSelected: (Element | null)[] = [];
  render(<Harness onSelect={() => focusedWhenSelected.push(document.activeElement)} />);

  const cell = openFromCell();
  // The drawer has taken the keyboard, so this is a real hand-back.
  expect(document.activeElement).not.toBe(cell);

  fireEvent.click(screen.getByRole('button', { name: ACTION }));

  // The next overlay's trap reads document.activeElement on mount: it must see
  // the cell, not the footer button that is on its way out.
  expect(focusedWhenSelected).toEqual([cell]);
});

it('runs the action without throwing when the trigger has left the DOM', () => {
  const onSelect = jest.fn();
  render(<Harness onSelect={onSelect} />);

  openFromCell();
  fireEvent.click(screen.getByRole('button', { name: 'Remove the cell' }));
  expect(screen.queryByRole('button', { name: 'Onsite 4' })).toBeNull();

  expect(() => fireEvent.click(screen.getByRole('button', { name: ACTION }))).not.toThrow();
  expect(onSelect).toHaveBeenCalledTimes(1);
});

it('returns focus to the trigger on a plain close', () => {
  render(<Harness onSelect={() => {}} />);

  const cell = openFromCell();
  expect(document.activeElement).not.toBe(cell);

  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  settle();

  expect(document.activeElement).toBe(cell);
});
