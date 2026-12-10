import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { RecruiterLeavesFormV2 } from '../RecruiterLeavesFormV2';
import { DataMaskingProvider } from '../../../../../contexts/DataMaskingContext';

/**
 * The recruiter picker used to list "Recruiter 1 ... Recruiter 52", almost all
 * of them "0% utilized". These tests pin the fix:
 *   - real names (masked only when the user turns privacy mode on),
 *   - a measured utilization to one decimal,
 *   - "—" when the capacity model measured nothing (never 0%),
 *   - keyboard operation of the replacement select.
 */

const ROSTER = [
  { recruiter_id: 'r1', name: 'Dana Lee', demand_hours: 24.5, utilization: 0.816, open_req_count: 6 },
  { recruiter_id: 'r2', name: 'Sam Patel', demand_hours: 0, utilization: null, open_req_count: 0 },
];

function renderForm(masked: boolean) {
  window.localStorage.setItem('dataMaskingEnabled', String(masked));
  return render(
    <DataMaskingProvider>
      <RecruiterLeavesFormV2 recruiters={ROSTER} onSubmit={jest.fn()} isRunning={false} />
    </DataMaskingProvider>
  );
}

function openPicker() {
  fireEvent.click(screen.getByLabelText('Departing recruiter'));
}

afterEach(() => {
  window.localStorage.clear();
});

describe('RecruiterLeavesFormV2 roster', () => {
  test('lists real recruiter names when privacy mode is off', () => {
    renderForm(false);
    openPicker();

    expect(screen.getByText('Dana Lee')).toBeTruthy();
    expect(screen.getByText('Sam Patel')).toBeTruthy();
    expect(screen.queryByText(/^Recruiter \d+$/)).toBeNull();
  });

  test('pseudonymizes names when privacy mode is on', () => {
    renderForm(true);
    openPicker();

    expect(screen.queryByText('Dana Lee')).toBeNull();
    expect(screen.getAllByText(/^Person_\d{5}$/).length).toBe(2);
  });

  test('shows measured utilization to one decimal', () => {
    renderForm(false);
    openPicker();

    expect(screen.getByText('81.6% utilized | 6 open reqs')).toBeTruthy();
  });

  test('renders an unmeasured utilization as a dash, never 0%', () => {
    renderForm(false);
    openPicker();

    expect(screen.getByText('— utilization not measured (no open reqs)')).toBeTruthy();
    expect(screen.queryByText(/0(\.0)?% utilized/)).toBeNull();
  });

  test('an owner of open reqs with no modelled workload never reads "no open reqs"', () => {
    window.localStorage.setItem('dataMaskingEnabled', 'false');
    render(
      <DataMaskingProvider>
        <RecruiterLeavesFormV2
          recruiters={[
            { recruiter_id: 'r3', name: 'Ari Moss', demand_hours: 0, utilization: null, open_req_count: 1 },
          ]}
          defaultRecruiterId="r3"
          onSubmit={jest.fn()}
          isRunning={false}
        />
      </DataMaskingProvider>
    );

    // Field hint for the selected recruiter.
    expect(screen.getByText('Current workload: 1 open req · workload not modelled')).toBeTruthy();

    openPicker();
    expect(screen.getByText('1 open req · workload not modelled')).toBeTruthy();
    expect(screen.queryByText(/no open reqs/)).toBeNull();
  });

  test('the picker is keyboard operable', () => {
    renderForm(false);
    const trigger = screen.getByLabelText('Departing recruiter');

    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(trigger, { key: 'Enter' });

    // Second option selected, list closed, trigger shows the choice.
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.textContent).toContain('Sam Patel');

    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  test('empty roster explains itself instead of showing an empty picker', () => {
    render(
      <DataMaskingProvider>
        <RecruiterLeavesFormV2 recruiters={[]} onSubmit={jest.fn()} isRunning={false} />
      </DataMaskingProvider>
    );

    expect(screen.getByText('No active recruiter owns an open requisition in this dataset.')).toBeTruthy();
  });

  test('says why Run scenario is off, beside it, while it is off', () => {
    renderForm(false);
    const run = screen.getByRole('button', { name: /run scenario/i }) as HTMLButtonElement;
    expect(run.disabled).toBe(true);
    expect(screen.getByText('Pick a departing recruiter to run.')).toBeTruthy();
    expect(run.getAttribute('aria-describedby')).toBe('recruiter-leaves-run-reason');
  });
});
